// Единый вход через Telegram. Аккаунт игрока всегда определяется по Telegram user id:
// - внутри Mini App — подписанный initData (Ed25519, публичный ключ Telegram + id бота);
// - на сайте — id_token из библиотеки Telegram Login (RS256/ES256, ключи JWKS Telegram, claim `id`).
// Функция выдаёт одноразовый token_hash; браузер обменивает его на сессию Supabase (auth.verifyOtp).
// Ни токен бота, ни Client Secret не нужны.
import { createClient } from "npm:@supabase/supabase-js@2";

const BOT_ID = "9259410416";
const TELEGRAM_PUBLIC_KEY = "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d";
const OIDC_ISSUER = "https://oauth.telegram.org";
const MAX_AGE_SECONDS = 24 * 60 * 60;
const ORIGINS = ["https://jsr993.github.io"];

type TelegramUser = { id: number | string; first_name?: string; last_name?: string; username?: string; photo_url?: string };

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function reply(req: Request, status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json" },
  });
}

const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((b) => parseInt(b, 16)));
function base64url(s: string) {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function verifyInitData(initData: string) {
  const params = new Map<string, string>();
  for (const part of initData.split("&")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    params.set(decodeURIComponent(part.slice(0, i)), decodeURIComponent(part.slice(i + 1)));
  }
  const signature = params.get("signature");
  if (!signature) throw new Error("no_signature");
  params.delete("signature");
  params.delete("hash");
  const check = `${BOT_ID}:WebAppData\n` +
    [...params.keys()].sort().map((k) => `${k}=${params.get(k)}`).join("\n");
  const key = await crypto.subtle.importKey("raw", hex(TELEGRAM_PUBLIC_KEY), { name: "Ed25519" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("Ed25519", key, base64url(signature), new TextEncoder().encode(check));
  if (!ok) throw new Error("bad_signature");
  const authDate = Number(params.get("auth_date"));
  if (!authDate || Date.now() / 1000 - authDate > MAX_AGE_SECONDS) throw new Error("expired");
  const user = JSON.parse(params.get("user") ?? "null");
  if (!user?.id) throw new Error("no_user");
  return user as TelegramUser;
}

const b64json = (s: string) => JSON.parse(new TextDecoder().decode(base64url(s)));
let jwks: { keys: JsonWebKey[] & { kid?: string }[] } | null = null;

async function verifyIdToken(idToken: string): Promise<TelegramUser> {
  const [h, p, s] = idToken.split(".");
  if (!h || !p || !s) throw new Error("bad_token");
  const header = b64json(h), claims = b64json(p);
  const algs: Record<string, [AlgorithmIdentifier | RsaHashedImportParams | EcKeyImportParams, AlgorithmIdentifier | EcdsaParams]> = {
    RS256: [{ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, { name: "RSASSA-PKCS1-v1_5" }],
    ES256: [{ name: "ECDSA", namedCurve: "P-256" }, { name: "ECDSA", hash: "SHA-256" }],
  };
  const alg = algs[header.alg];
  if (!alg) throw new Error("unsupported_alg");
  for (const refresh of [false, true]) {
    if (!jwks || refresh) jwks = await (await fetch(`${OIDC_ISSUER}/.well-known/jwks.json`)).json();
    const jwk = jwks!.keys.find((k: { kid?: string }) => k.kid === header.kid);
    if (!jwk) continue;
    const key = await crypto.subtle.importKey("jwk", jwk, alg[0], false, ["verify"]);
    const ok = await crypto.subtle.verify(alg[1], key, base64url(s), new TextEncoder().encode(`${h}.${p}`));
    if (!ok) throw new Error("bad_signature");
    const aud = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud)];
    const now = Date.now() / 1000;
    if (claims.iss !== OIDC_ISSUER || !aud.includes(BOT_ID) || aud.length !== 1) throw new Error("bad_claims");
    if (!(claims.exp > now - 60) || !(claims.iat > now - 600)) throw new Error("expired");
    if (!claims.id) throw new Error("no_profile_scope");
    return {
      id: claims.id,
      first_name: claims.given_name ?? claims.name,
      last_name: claims.given_name ? claims.family_name : undefined,
      username: claims.preferred_username,
      photo_url: claims.picture,
    };
  }
  throw new Error("unknown_key");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return reply(req, 405, { error: "method" });

  let tg;
  try {
    const { initData, idToken } = await req.json();
    if (typeof initData === "string" && initData.length <= 4096) tg = await verifyInitData(initData);
    else if (typeof idToken === "string" && idToken.length <= 8192) tg = await verifyIdToken(idToken);
    else throw new Error("no_credentials");
  } catch (error) {
    return reply(req, 401, { error: (error as Error).message });
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const telegramId = String(tg.id);
  const email = `telegram-${telegramId}@noreply.jsr993.github.io`;
  const name = [tg.first_name, tg.last_name].filter(Boolean).join(" ") || tg.username || "Игрок";
  const profile = { name, preferred_username: tg.username ?? null, telegram_id: telegramId, picture: tg.photo_url ?? null };

  // Тот же человек: по Telegram id, а при первом входе из Mini App — его прежний веб-аккаунт по нику.
  const { data: found, error: lookupError } = await admin.rpc("telegram_user_lookup", {
    p_telegram_id: telegramId,
    p_username: tg.username ?? null,
  });
  if (lookupError) return reply(req, 500, { error: "lookup_failed", detail: lookupError.message });

  if (found) {
    const { data: current } = await admin.auth.admin.getUserById(found);
    const { error } = await admin.auth.admin.updateUserById(found, {
      ...(current?.user?.email ? {} : { email, email_confirm: true }),
      app_metadata: { telegram_id: telegramId },
      user_metadata: profile,
    });
    if (error) return reply(req, 500, { error: "update_failed", detail: error.message });
  } else {
    const { error } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      app_metadata: { telegram_id: telegramId },
      user_metadata: profile,
    });
    if (error) return reply(req, 500, { error: "create_failed", detail: error.message });
  }

  const { data: user } = found ? await admin.auth.admin.getUserById(found) : { data: null };
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: user?.user?.email ?? email,
  });
  if (linkError) return reply(req, 500, { error: "link_failed", detail: linkError.message });
  return reply(req, 200, { token_hash: link.properties.hashed_token });
});
