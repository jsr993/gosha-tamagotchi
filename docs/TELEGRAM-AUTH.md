# ТЗ: единый вход через Telegram — сайт и Mini App открывают один аккаунт

Передай этот файл своей нейросети целиком. Подход уже проверен на «Гоше»: один человек входит через сайт и через Mini App своего бота и видит тех же питомцев с тем же прогрессом.

Рабочий пример: [сайт](https://jsr993.github.io/gosha-tamagotchi/) · [код](https://github.com/jsr993/gosha-tamagotchi) — `supabase/functions/telegram-auth/index.ts`, `app.js`, `backend/*.sql`.

## Результат

- **Ключ игрока — Telegram user id** (число, например `155216765`). Других способов определить человека нет.
- **Mini App:** при открытии из бота вход проходит сам, без кнопки и без перехода на другие страницы.
- **Сайт в обычном браузере:** кнопка «Войти через Telegram» → всплывающее окно Telegram → подтверждение → вход.
- Оба способа выдают **одну и ту же сессию Supabase для одного Telegram id**. Прогресс хранится в Supabase, не в браузере.
- Не нужны токен бота, Client Secret, свой сервер, сборка сайта.

## Схема

```
Mini App:  Telegram.WebApp.initData ─┐
                                     ├─► Edge Function telegram-auth ─► проверка подписи Telegram
Сайт:      Telegram Login → id_token ┘        │
                                              ├─► найти/создать пользователя по telegram_id
                                              └─► вернуть token_hash
Браузер:   supabase.auth.verifyOtp({ token_hash, type: 'email' }) ─► сессия ─► RPC с RLS
```

## Не делай так (это и есть причина дублей и сбоев)

| Подход | Почему нельзя |
|---|---|
| Провайдер Supabase **Custom OIDC `custom:telegram`** + `signInWithOAuth` | Supabase сохраняет только `sub`. У Telegram `sub` — не user id, он свой для каждого бота, а claim `id` Supabase отбрасывает. Сайт и Mini App создают **двух разных пользователей**. |
| `signInWithOAuth` / любой редирект на oauth.telegram.org **внутри Mini App** | Встроенный браузер Telegram теряет возврат (PKCE), вход «не приходит». |
| Доверять `initDataUnsafe` или имени/нику из клиента | Подделывается за секунду. Проверять только подписанный `initData` на сервере. |
| Склеивать аккаунты по `username` | Ник можно сменить или передать. Только Telegram id. |
| Токен бота, Client Secret, `service_role` в коде сайта | Это секреты. В браузере — только Project URL и publishable key. |
| Анонимный вход, localStorage как хранилище прогресса | Прогресс не переносится между устройствами и каналами. |
| Старый iframe-виджет Telegram (`data-auth-url`, hash по bot token) | Устарел и требует токен бота на сервере. |

## Что подставить

| Значение | Где взять | Пример «Гоши» |
|---|---|---|
| `BOT_ID` | BotFather → Login Widget → **Client ID** (это id бота) | `9259410416` |
| `SITE_URL` | Адрес приложения, **со слешем в конце** | `https://jsr993.github.io/gosha-tamagotchi/` |
| `SITE_ORIGIN` | Только домен, без пути | `https://jsr993.github.io` |
| `PROJECT_REF` | Supabase → Project URL | `clnsdysixmtxkkraxqll` |
| `EMAIL_DOMAIN` | Любой домен, писем туда не будет | `noreply.jsr993.github.io` |

## 1. BotFather

Бот → **Bot Settings → Login Widget**:

- **Redirect URIs:** `SITE_URL` — ровно как в адресной строке, со слешем. Без него окно Telegram пишет `redirect_uri required`.
- **Trusted Origins:** `SITE_ORIGIN`.
- **Advanced → алгоритм подписи:** оставить `RS256` (или `ES256`). С `EdDSA`/`ES256K` Telegram не отдаёт `id`.
- Client Secret не нужен — никуда не вставлять.

Кнопка меню: `/setmenubutton` → `SITE_URL`.

## 2. Supabase: база

Бесплатный проект. Обязательные правила:

- Таблицы игры с владельцем `owner uuid references auth.users(id)`, **RLS включён**, клиенту — только `select` своих строк.
- Все изменения прогресса — через одну RPC `security definer` (у нас `pet_visit`), которая берёт владельца из `auth.uid()`, а не из параметров.
- Функция поиска игрока по Telegram id, доступная **только `service_role`**:

```sql
create or replace function public.telegram_user_lookup(p_telegram_id text, p_username text default null)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from auth.users where raw_app_meta_data->>'telegram_id' = p_telegram_id
  order by created_at limit 1;
$$;
revoke all on function public.telegram_user_lookup(text, text) from public, anon, authenticated;
grant execute on function public.telegram_user_lookup(text, text) to service_role;
```

(Вариант «Гоши» дополнительно один раз подхватывает старые аккаунты провайдера `custom:telegram` по нику — в новом проекте это не нужно.)

- Authentication → Providers: **Email включён** (по умолчанию). Custom OIDC-провайдер Telegram **не создавать**.
- Для аналитики — представление в отдельной схеме `admin` (не открыта в API): ник, имя, `telegram_id`, дата регистрации, последний вход, питомцы. Пример — `backend/telegram.sql`.

## 3. Supabase: Edge Function `telegram-auth`

Деплой с **`verify_jwt = false`** (игрок ещё не вошёл). CORS: разрешить `SITE_ORIGIN`, методы `POST, OPTIONS`, заголовки `authorization, x-client-info, apikey, content-type`.

**Контракт:** `POST { initData }` или `POST { idToken }` → `200 { token_hash }` | `401 { error }` | `500 { error, detail }`.

**Проверка `initData` (Mini App)** — без токена бота, по Ed25519 «Validating data for Third-Party Use»:

1. Разобрать строку `a=b&c=d`, значения через `decodeURIComponent` (не `URLSearchParams`: он портит `+`).
2. Достать `signature` (base64url), удалить `signature` и `hash`.
3. Строка проверки: `` `${BOT_ID}:WebAppData\n` `` + пары `key=value`, отсортированные по ключу, через `\n`.
4. `crypto.subtle.verify('Ed25519', …)` с публичным ключом Telegram (production, hex): `e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d`.
5. `auth_date` не старше 24 часов. Игрок — `JSON.parse(user)`, нужен `user.id`.

**Проверка `idToken` (сайт):**

1. JWT: заголовок `alg` = `RS256` или `ES256`, ключ по `kid` из `https://oauth.telegram.org/.well-known/jwks.json` (кешировать, при незнакомом `kid` перечитать).
2. `iss === 'https://oauth.telegram.org'`, `aud` — ровно `BOT_ID`, `exp` не истёк, `iat` не старше 10 минут.
3. Claim **`id`** обязателен — это Telegram user id. Нет `id` → ошибка (не запрошен scope `profile`).

**Аккаунт:**

- `telegramId = String(user.id)`; `email = telegram-${telegramId}@${EMAIL_DOMAIN}` — служебный, уникален на человека.
- `telegram_user_lookup(telegramId)` → если найден: `auth.admin.updateUserById` (обновить `user_metadata`: имя, ник, фото; если нет email — проставить служебный с `email_confirm: true`). Если нет: `auth.admin.createUser({ email, email_confirm: true, app_metadata: { telegram_id }, user_metadata })`.
- `telegram_id` хранить в **`app_metadata`** (клиент не может его менять).
- `auth.admin.generateLink({ type: 'magiclink', email })` → вернуть `properties.hashed_token` как `token_hash`. Письмо не отправляется.

## 4. Сайт (клиент)

В `<head>`, до кода приложения:

```html
<script defer src="https://telegram.org/js/telegram-web-app.js"></script>
<script defer src="https://oauth.telegram.org/js/telegram-login.js?6"></script>
<script defer src="vendor/supabase.js"></script>
```

Логика:

```js
const tg = window.Telegram?.WebApp;
const tgUser = tg?.initData ? tg.initDataUnsafe?.user : null; // только чтобы понять, что мы в Mini App

async function telegramSignIn(credentials) {          // { initData } или { idToken }
  const { data, error } = await client.functions.invoke('telegram-auth', { body: credentials });
  if (error) throw error;
  const { error: otpError } = await client.auth.verifyOtp({ token_hash: data.token_hash, type: 'email' });
  if (otpError) throw otpError;
}

// Mini App: входим сами, если сессии нет или она другого человека
if (tgUser) {
  tg.ready(); tg.expand();
  const { data: { session } } = await client.auth.getSession();
  if (String(session?.user?.app_metadata?.telegram_id ?? '') !== String(tgUser.id))
    await telegramSignIn({ initData: tg.initData });
}

// Сайт: кнопка «Войти через Telegram» — popup, без редиректа
loginButton.onclick = () => window.Telegram.Login.auth({ client_id: BOT_ID, lang: 'ru' }, r => {
  if (r?.id_token) telegramSignIn({ idToken: r.id_token });
});
```

- Всё остальное — через `client.auth.onAuthStateChange`: есть сессия → загрузить прогресс RPC, нет → показать кнопку (внутри Mini App вместо кнопки — «Входим через Telegram…»).
- Сессию без `app_metadata.telegram_id` (вход старым способом) — `signOut()` и попросить войти заново.
- `config.js`: только `url`, `publishableKey`, `telegramBotId`.
- Не отдавать заголовок `Cross-Origin-Opener-Policy: same-origin`: он ломает popup Telegram Login. GitHub Pages и Netlify по умолчанию его не ставят.

## 5. Приёмка

1. **Mini App → сайт.** Открыть бота → Mini App → завести питомца, покормить. Открыть `SITE_URL` в обычном браузере → «Войти через Telegram» → тот же питомец и те же шкалы.
2. **Сайт → Mini App.** Второй человек начинает с сайта, потом открывает Mini App — тот же аккаунт.
3. **База:** в `admin.players` по одной строке на человека, у каждой заполнен `telegram_id`. Дублей нет.
4. **Подделка:** `POST` в функцию с выдуманным `initData` → `401 bad_signature`.
5. **Чужие данные:** игрок А не видит питомцев игрока Б (RLS).
6. В коде сайта нет токена бота, Client Secret и `service_role`.

## Если не работает

| Симптом | Причина |
|---|---|
| Окно Telegram: `redirect_uri required` | `SITE_URL` не добавлен в Redirect URIs, или нет слеша в конце |
| В Mini App вечно «Входим…» / ошибка входа | Функция задеплоена с `verify_jwt = true`, или неверный `BOT_ID`, или CORS не пускает `SITE_ORIGIN` |
| `no_profile_scope` | В BotFather выбран EdDSA/ES256K — вернуть RS256 |
| Сайт и Mini App открывают разных пользователей | Остался провайдер `custom:telegram`/`signInWithOAuth`, или аккаунт ищется не по `app_metadata.telegram_id` |
| `verifyOtp` падает | В Supabase выключен провайдер Email |
