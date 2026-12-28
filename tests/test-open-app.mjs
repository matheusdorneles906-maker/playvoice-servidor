// Botão "Entrar na minha conta" do Admin + conta salva permanente:
// conta -> reivindica criador -> sessão continua válida (fechar/reabrir)
// -> ticket abre o RS Discord logado -> ticket reutilizado/expirado e
// não-criador recusados. Uso: node tests/test-open-app.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 3209;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = '/tmp/playvoice-openapp-data';
fs.rmSync(DATA, { recursive: true, force: true });

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra ? ' :: ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(pathname, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + pathname, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function register(name, handle, email) {
  const r1 = await api('/api/account/register', { method: 'POST', body: { name, handle, email, password: 'senha123' } });
  return api('/api/account/verify', { method: 'POST', body: { challengeId: r1.data.challengeId, code: r1.data.mailCode } });
}
function startServer() {
  const srv = spawn('node', ['--import', 'tsx', 'server.ts'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), DATA_DIR: DATA },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  srv.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
  return srv;
}
async function waitHealth() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return r.json(); } catch {}
    await sleep(500);
  }
  return null;
}

let server = startServer();
try {
  const health = await waitHealth();
  check('servidor 2.4.0 no ar', health?.version === '2.4.0', JSON.stringify(health));

  const dono = await register('Matheus', 'theus', 'dono@teste.com');
  check('conta criada com código de recuperação', Boolean(dono.data.token && dono.data.recoveryCode));
  const claim = await api('/api/owner/claim', { method: 'POST', token: dono.data.token, body: { name: 'Matheus', handle: 'theus' } });
  check('criador reivindicado pelo Admin', claim.data.ok === true, JSON.stringify(claim.data));

  // Conta salva permanente: sessão longa guardada no aparelho
  const sess = await api('/api/account/session', { token: dono.data.token });
  check('sessão salva continua válida (fechar/reabrir o Admin)', sess.status === 200 && sess.data.user?.id === dono.data.user.id);
  await sleep(600); // espera a gravação do store
  const saved = JSON.parse(fs.readFileSync(path.join(DATA, 'pulso-store.json'), 'utf8'));
  const mySession = saved.sessions.find((s) => s.userId === dono.data.user.id);
  const years = (mySession.expiresAt - Date.now()) / (365 * 24 * 60 * 60 * 1000);
  check('sessão é longa (anos, não dias)', years > 5, `anos=${years.toFixed(1)}`);

  // Botão do Admin gera ticket; RS Discord troca por sessão logada
  const t1 = await api('/api/admin/open-app-ticket', { method: 'POST', token: dono.data.token });
  check('Admin gera ticket de entrada', t1.status === 200 && /^[0-9a-f]{64}$/.test(t1.data.ticket || ''));
  const login1 = await api('/api/account/login-ticket', { method: 'POST', body: { ticket: t1.data.ticket } });
  check('RS Discord entra logado com o ticket', login1.status === 200 && login1.data.user?.id === dono.data.user.id && Boolean(login1.data.token));
  const sess2 = await api('/api/account/session', { token: login1.data.token });
  check('sessão nova do app principal é válida e do criador', sess2.status === 200 && sess2.data.user?.isOwner === true);
  const reuse = await api('/api/account/login-ticket', { method: 'POST', body: { ticket: t1.data.ticket } });
  check('ticket reutilizado é recusado (uso único)', reuse.status === 401);
  const wrong = await api('/api/account/login-ticket', { method: 'POST', body: { ticket: 'a'.repeat(64) } });
  check('ticket inventado é recusado', wrong.status === 401);

  // Quem não é criador não gera ticket
  const amigo = await register('Amigo', 'amigo', 'amigo@teste.com');
  const tAmigo = await api('/api/admin/open-app-ticket', { method: 'POST', token: amigo.data.token });
  check('não-criador não gera ticket', tAmigo.status === 403);
  const tSemLogin = await api('/api/admin/open-app-ticket', { method: 'POST' });
  check('sem login não gera ticket', tSemLogin.status === 403);

  // Ticket expirado: gera, envelhece no store, reinicia e tenta usar
  const t2 = await api('/api/admin/open-app-ticket', { method: 'POST', token: dono.data.token });
  await sleep(600); // espera o scheduleSave gravar
  server.kill('SIGTERM');
  await sleep(800);
  const storeFile = path.join(DATA, 'pulso-store.json');
  const state = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
  for (const t of state.loginTickets) t.expiresAt = Date.now() - 1000;
  fs.writeFileSync(storeFile, JSON.stringify(state, null, 2));
  server = startServer();
  await waitHealth();
  const expired = await api('/api/account/login-ticket', { method: 'POST', body: { ticket: t2.data.ticket } });
  check('ticket expirado é recusado', expired.status === 401, JSON.stringify(expired.data));
  const sess3 = await api('/api/account/session', { token: dono.data.token });
  check('conta do criador sobrevive ao reinício do servidor', sess3.status === 200 && sess3.data.user?.isOwner === true);
} finally {
  server.kill('SIGTERM');
}

console.log(`\nEntrar na minha conta: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
