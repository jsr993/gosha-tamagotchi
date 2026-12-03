import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const root = fileURLToPath(new URL('../', import.meta.url));
const webRoot = existsSync(path.join(root, 'web/index.html')) ? path.join(root, 'web') : root;
const port = Number(process.env.PORT || 4173);
const databaseDir = process.env.GOSHA_DB_DIR || path.join(root, '.local', 'postgres');
await mkdir(databaseDir, { recursive: true });
const db = new PGlite(databaseDir);
const schema = await db.query("select to_regclass('public.player_pets') is not null as ready");
if (!schema.rows[0].ready) {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.user_id'',true),'''')::uuid';`);
  await db.exec(await readFile(path.join(root, 'backend/setup.sql'), 'utf8'));
}
await db.exec(await readFile(path.join(root, 'backend/gosha.sql'), 'utf8'));

const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.wav':'audio/wav'};
function json(res, status, body) {
  res.writeHead(status, {'Content-Type':'application/json', 'Cache-Control':'no-store'});
  res.end(JSON.stringify(body));
}
async function visit(req, res) {
  if (req.headers.origin !== 'http://' + req.headers.host || !req.headers['content-type']?.startsWith('application/json')) {
    return json(res, 403, {message:'forbidden'});
  }
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 4096) return json(res, 413, {message:'payload_too_large'});
  }
  const body = JSON.parse(raw);
  let token = req.headers.cookie?.match(/(?:^|; )gosha_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!token) {
    token = randomBytes(32).toString('hex');
    res.setHeader('Set-Cookie', 'gosha_session=' + token + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000');
  }
  const owner = createHash('sha256').update(token).digest('hex').slice(0,32);
  const pet = await db.transaction(async tx => {
    await tx.query('insert into auth.users(id) values($1) on conflict do nothing',[owner]);
    await tx.query("select set_config('request.user_id',$1,true)",[owner]);
    await tx.exec('set local role authenticated');
    const {p_action, p_rev=null, p_request=null, p_species=null, p_name=null} = body;
    const result = await tx.query('select public.pet_visit($1,$2,$3,$4,$5) as pet',[p_action,p_species,p_name,p_rev,p_request]);
    return result.rows[0].pet;
  });
  json(res, 200, pet);
}

const server = http.createServer(async (req,res) => {
  try {
    if (!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host)) return json(res,403,{message:'forbidden'});
    const pathname = new URL(req.url,'http://localhost').pathname;
    if (req.method === 'POST' && pathname === '/api/visit') return await visit(req,res);
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res,405,{message:'method'});
    const file = pathname === '/' ? 'index.html' : pathname.slice(1);
    const publicFile = /^(index\.html|dog\.html|app\.js|stage\.js|sound\.js|config\.js|styles\.css|assets\/audio\/[\w-]+\.wav|(?:assets|vendor|legacy)\/[\w.-]+)$/.test(file);
    if (!publicFile) return json(res,404,{message:'missing'});
    let data = await readFile(path.join(webRoot,file));
    if (file === 'config.js') data = Buffer.concat([data,Buffer.from('\nwindow.goshaLocalServer = true;')]);
    res.writeHead(200,{'Content-Type':types[path.extname(file)] || 'application/octet-stream','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
    res.end(req.method==='HEAD' ? undefined : data);
  } catch (error) {
    json(res,error.code==='ENOENT'?404:400,{message:error.message});
  }
});
server.listen(port,'127.0.0.1',()=>console.log('Гоша · http://127.0.0.1:'+port));
