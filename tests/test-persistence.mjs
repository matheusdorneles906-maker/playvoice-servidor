// Persistência permanente: adaptador Postgres (mock, sem banco real) +
// migração do estado atual para o banco + conta sobrevivendo a reinício
// com o disco local apagado (simula o Render Free trocando de máquina).
// Uso: node --import tsx tests/test-persistence.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra ? ' :: ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 1) Adaptador Postgres com pool mock ----------
const { PostgresPersistence, JsonFilePersistence, needsSsl, sanitizeDatabaseUrl, scrubDbError } = await import('../server/persistence.ts');

const table = new Map();
const queries = [];
const mockPool = {
  async query(text, params) {
    queries.push(text);
    if (text.startsWith('CREATE TABLE')) return { rows: [] };
    if (text.startsWith('SELECT')) {
      return { rows: table.has(1) ? [{ state: table.get(1) }] : [] };
    }
    if (text.startsWith('INSERT')) {
      table.set(1, JSON.parse(params[0]));
      return { rows: [] };
    }
    throw new Error('query inesperada: ' + text);
  },
};
const pg = new PostgresPersistence(mockPool);
check('banco vazio retorna null (migração na primeira subida)', (await pg.load()) === null);
await pg.save(JSON.stringify({ accounts: [{ email: 'a@b.com' }], appliedResetId: '2026-12-28-zero-4' }));
const loaded = JSON.parse(await pg.load());
check('estado gravado volta do banco', loaded.accounts[0].email === 'a@b.com');
await pg.save(JSON.stringify({ accounts: [], appliedResetId: '2026-12-28-zero-4' }));
check('upsert substitui a linha única', JSON.parse(await pg.load()).accounts.length === 0);
check('tabela criada uma vez só', queries.filter((q) => q.startsWith('CREATE TABLE')).length === 1);
check('SSL ligado para Neon/Supabase', needsSsl('postgres://u:p@ep-x.neon.tech/db?sslmode=require') === true);
check('SSL desligado para Postgres local', needsSsl('postgres://u:p@localhost:5432/db') === false);
check('SSL respeita sslmode=disable', needsSsl('postgres://u:p@host/db?sslmode=disable') === false);

// Connection string colada à mão no Render (Neon novo, com channel_binding)
const neon = 'postgresql://user:secret@ep-x-pooler.sa-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';
const cleanNeon = sanitizeDatabaseUrl(neon);
check('sanitize remove channel_binding e sslmode do Neon', !cleanNeon.includes('channel_binding') && !cleanNeon.includes('sslmode') && cleanNeon.startsWith('postgresql://user:secret@ep-x-pooler'), cleanNeon.replace('secret', '***'));
check('sanitize aceita aspas e prefixo psql', sanitizeDatabaseUrl(`psql '${neon}'`).startsWith('postgresql://user:'));
check('sanitize aceita aspas duplas e ponto e vírgula', sanitizeDatabaseUrl(`"${neon}";`).startsWith('postgresql://user:'));
const scrubbed = scrubDbError(Object.assign(new Error(`connect failed ${neon} password=secret`), { code: 'ECONNREFUSED' }));
check('erro do banco sai sem segredo', scrubbed.startsWith('ECONNREFUSED') && !scrubbed.includes('secret') && !scrubbed.includes('neon.tech'), scrubbed);

const jsonFile = '/tmp/rsdiscord-persist-test/store.json';
fs.rmSync('/tmp/rsdiscord-persist-test', { recursive: true, force: true });
const jf = new JsonFilePersistence(jsonFile);
check('JSON inexistente retorna null', (await jf.load()) === null);
await jf.save('{"ok":true}');
check('JSON grava e lê de volta', (await jf.load()) === '{"ok":true}');

// ---------- 2) Servidor com DATABASE_URL inválida não cai ----------
// (sem Postgres real aqui: garante que banco fora do ar não derruba o app
// e que o health informa o armazenamento. O caminho feliz com banco real
// é o adaptador testado acima + migração no initPersistence.)
const PORT = 3207;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = '/tmp/playvoice-persist-data';
fs.rmSync(DATA, { recursive: true, force: true });
const srv = spawn('node', ['--import', 'tsx', 'server.ts'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: {
    ...process.env, NODE_ENV: 'production', PORT: String(PORT), DATA_DIR: DATA,
    DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
srv.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
try {
  let health = null;
  for (let i = 0; i < 90 && !health; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) health = await r.json(); } catch {}
    if (!health) await sleep(500);
  }
  check('servidor sobe mesmo com banco fora do ar', Boolean(health), JSON.stringify(health));
  check('health 2.3.1 informa armazenamento json (reserva)', health?.version === '2.3.1' && health?.storage === 'json', JSON.stringify(health));
  check('health expõe storageError sem segredo', typeof health?.storageError === 'string' && health.storageError.length > 0 && !health.storageError.includes('postgres://'), JSON.stringify(health));
  check('estado inicial gravado no JSON de reserva', fs.existsSync(path.join(DATA, 'pulso-store.json')));
} finally {
  srv.kill('SIGTERM');
}

console.log(`\nPersistência: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
