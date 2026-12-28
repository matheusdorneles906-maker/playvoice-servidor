// Login com Google com Google mockado (sem rede externa).
// Uso: node tests/test-google.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';

const PORT = 3211;
const MOCK = 3212;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = '/tmp/playvoice-google-test-data';
fs.rmSync(DATA, { recursive: true, force: true });

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra ? ' :: ' + extra : '')); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Google falso: code -> perfil conforme o code usado no teste
const profiles = {
  'code-novo': { sub: 'g-novo', email: 'novo@gmail.com', email_verified: true, name: 'Novo Gamer', picture: 'https://example.com/foto.png' },
  'code-existente': { sub: 'g-existente', email: 'existente@gmail.com', email_verified: true, name: 'Existente', picture: 'https://example.com/e.png' },
  'code-sem-verificar': { sub: 'g-x', email: 'x@gmail.com', email_verified: false, name: 'X' },
  'code-criador': { sub: 'g-criador', email: 'criador@gmail.com', email_verified: true, name: 'Matheus Theus', picture: 'https://example.com/c.png' },
  'code-outro': { sub: 'g-outro', email: 'outro@gmail.com', email_verified: true, name: 'Outro' },
};
let lastCode = '';
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/token') {
      const params = new URLSearchParams(body);
      lastCode = params.get('code') || '';
      if (params.get('client_secret') !== 'segredo-teste') { res.statusCode = 401; return res.end('{}'); }
      return res.end(JSON.stringify({ access_token: 'tok-' + lastCode }));
    }
    if (req.url === '/userinfo') {
      const code = String(req.headers.authorization || '').replace('Bearer tok-', '');
      const profile = profiles[code];
      if (!profile) { res.statusCode = 401; return res.end('{}'); }
      return res.end(JSON.stringify(profile));
    }
    res.statusCode = 404; res.end('{}');
  });
});
await new Promise((r) => mock.listen(MOCK, r));

const server = spawn('npx', ['tsx', 'server.ts'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: {
    ...process.env, NODE_ENV: 'production', PORT: String(PORT), DATA_DIR: DATA,
    GOOGLE_CLIENT_ID: 'cliente-teste', GOOGLE_CLIENT_SECRET: 'segredo-teste',
    GOOGLE_TOKEN_URL: `http://127.0.0.1:${MOCK}/token`,
    GOOGLE_USERINFO_URL: `http://127.0.0.1:${MOCK}/userinfo`,
    GOOGLE_AUTHORIZE_URL: `http://127.0.0.1:${MOCK}/authorize`,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stderr.on('data', (d) => process.stderr.write('[server] ' + d));

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

// Inicia o fluxo e devolve {state, cookie} como o navegador faria
async function startFlow(dest) {
  const res = await fetch(BASE + '/api/auth/google/start' + (dest ? '?dest=' + dest : ''), { redirect: 'manual' });
  const location = res.headers.get('location') || '';
  const state = new URL(location).searchParams.get('state');
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  return { status: res.status, location, state, cookie };
}
async function callback(code, state, cookie) {
  const res = await fetch(`${BASE}/api/auth/google/callback?code=${code}&state=${state}`, {
    headers: cookie ? { Cookie: cookie } : {},
  });
  return { status: res.status, html: await res.text() };
}

try {
  let health = null;
  for (let i = 0; i < 40 && !health; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) health = await r.json(); } catch {}
    if (!health) await sleep(500);
  }
  check('health 2.4.1', health?.version === '2.4.1', JSON.stringify(health));
  const status = await api('/api/auth/google/status');
  check('status configurado', status.data.configured === true);

  // Conta existente por e-mail/senha (para vincular depois)
  const reg = await api('/api/account/register', { method: 'POST', body: { name: 'Existente', handle: 'existente', email: 'existente@gmail.com', password: 'senha123' } });
  const regOk = await api('/api/account/verify', { method: 'POST', body: { challengeId: reg.data.challengeId, code: reg.data.mailCode } });
  check('conta existente criada', Boolean(regOk.data.token && regOk.data.recoveryCode));
  const recoveryOriginal = regOk.data.recoveryCode;

  // State inválido recusado
  const bad = await callback('code-novo', 'state-inventado', '');
  check('state inválido recusado', bad.status === 400 && !bad.html.includes('rsdiscord://'), bad.html.slice(0, 120));

  // Conta nova pelo Google -> completar nome/@
  const f1 = await startFlow();
  check('start redireciona pro Google com state', f1.status === 302 && f1.location.includes('/authorize') && Boolean(f1.state));
  const cb1 = await callback('code-novo', f1.state, f1.cookie);
  const setupToken = (cb1.html.match(/googleSetup=([0-9a-f]+)/) || [])[1];
  check('conta nova volta com googleSetup', cb1.status === 200 && Boolean(setupToken), cb1.html.slice(0, 160));
  const setupInfo = await api(`/api/auth/google/setup?token=${setupToken}`);
  check('setup sugere nome/@', setupInfo.data.name === 'Novo Gamer' && setupInfo.data.suggestedHandle === 'novogamer', JSON.stringify(setupInfo.data));
  const complete = await api('/api/auth/google/complete', { method: 'POST', body: { token: setupToken, name: 'Novo Gamer', handle: 'novogamer' } });
  check('completa @ e recebe código de recuperação', Boolean(complete.data.token && complete.data.recoveryCode && complete.data.user?.handle === 'novogamer'), JSON.stringify(complete.data).slice(0, 200));
  const reuse = await api('/api/auth/google/complete', { method: 'POST', body: { token: setupToken, name: 'Outro', handle: 'outro' } });
  check('setup reutilizado recusado', reuse.status === 401);

  // Entrar de novo pelo Google (mesma conta nova) -> ticket direto
  const f2 = await startFlow();
  const cb2 = await callback('code-novo', f2.state, f2.cookie);
  const ticket = (cb2.html.match(/ticket=([0-9a-f]+)/) || [])[1];
  check('segunda entrada volta com ticket', Boolean(ticket), cb2.html.slice(0, 160));
  const viaTicket = await api('/api/account/login-ticket', { method: 'POST', body: { ticket } });
  check('ticket entra na mesma conta', viaTicket.data.user?.handle === 'novogamer');

  // Conta existente mesmo e-mail: vincula sem duplicar, senha/código intactos
  const f3 = await startFlow();
  const cb3 = await callback('code-existente', f3.state, f3.cookie);
  const ticket3 = (cb3.html.match(/ticket=([0-9a-f]+)/) || [])[1];
  const viaTicket3 = await api('/api/account/login-ticket', { method: 'POST', body: { ticket: ticket3 } });
  check('existente entra sem duplicar', viaTicket3.data.user?.id === regOk.data.user.id, JSON.stringify(viaTicket3.data).slice(0, 160));
  const loginSenha = await api('/api/account/login', { method: 'POST', body: { email: 'existente@gmail.com', password: 'senha123' } });
  check('senha antiga continua valendo', Boolean(loginSenha.data.challengeId));
  const recover = await api('/api/account/recover-password', { method: 'POST', body: { email: 'existente@gmail.com', recoveryCode: recoveryOriginal, newPassword: 'outrasenha1' } });
  check('código de recuperação original continua valendo', Boolean(recover.data.recoveryCode));

  // ---- Admin com Google: conta nova sem criador -> completa e reivindica
  const fa1 = await startFlow('admin');
  const cba1 = await callback('code-criador', fa1.state, fa1.cookie);
  const setupAdmin = (cba1.html.match(/googleSetup=([0-9a-f]+)/) || [])[1];
  check('Admin sem criador: conta nova volta pro Admin completar', cba1.html.includes('rsdiscordadmin://entrar?googleSetup=') && Boolean(setupAdmin), cba1.html.slice(0, 200));
  const completeAdmin = await api('/api/auth/google/complete', { method: 'POST', body: { token: setupAdmin, name: 'Matheus Theus', handle: 'matheustheus' } });
  check('conta do criador criada pelo Google no Admin', Boolean(completeAdmin.data.token && completeAdmin.data.recoveryCode), JSON.stringify(completeAdmin.data).slice(0, 200));
  const claim = await api('/api/owner/claim', { method: 'POST', token: completeAdmin.data.token, body: { name: 'Matheus Theus', handle: 'matheustheus' } });
  check('reivindica criador vinculado ao Google', claim.data.claimed === true && claim.data.user?.isOwner === true, JSON.stringify(claim.data).slice(0, 200));

  // Criador entra no Admin pelo Google -> ticket do Admin
  const fa2 = await startFlow('admin');
  const cba2 = await callback('code-criador', fa2.state, fa2.cookie);
  const ticketAdmin = (cba2.html.match(/ticket=([0-9a-f]+)/) || [])[1];
  check('criador volta pro Admin com ticket', cba2.html.includes('rsdiscordadmin://entrar?ticket=') && Boolean(ticketAdmin), cba2.html.slice(0, 200));
  const viaTicketAdmin = await api('/api/account/login-ticket', { method: 'POST', body: { ticket: ticketAdmin } });
  const adminStatus = await api('/api/admin/status', { token: viaTicketAdmin.data.token });
  check('sessão do Admin é do criador (canAccessAdmin)', adminStatus.data.canAccessAdmin === true && adminStatus.data.isOwner === true, JSON.stringify(adminStatus.data).slice(0, 200));

  // Conta comum recusada no Admin pelo Google (sem ticket)
  const fa3 = await startFlow('admin');
  const cba3 = await callback('code-existente', fa3.state, fa3.cookie);
  check('conta comum recusada no Admin pelo Google', cba3.status === 403 && !cba3.html.includes('rsdiscordadmin://') && !cba3.html.includes('ticket='), cba3.html.slice(0, 200));

  // ADM promovido também recusado no Admin pelo Google
  const promote = await api('/api/owner/admin', { method: 'POST', token: viaTicketAdmin.data.token, body: { userId: regOk.data.user.id, isAdmin: true } });
  check('criador promove ADM', promote.data.ok === true, JSON.stringify(promote.data).slice(0, 160));
  const fa4 = await startFlow('admin');
  const cba4 = await callback('code-existente', fa4.state, fa4.cookie);
  check('ADM recusado no Admin pelo Google', cba4.status === 403 && cba4.html.includes('ADM') && !cba4.html.includes('ticket='), cba4.html.slice(0, 200));

  // Conta nova pelo Admin com criador já reivindicado: recusada, não nasce
  const fa5 = await startFlow('admin');
  const cba5 = await callback('code-outro', fa5.state, fa5.cookie);
  check('conta nova pelo Admin recusada com criador reivindicado', cba5.status === 403 && !cba5.html.includes('googleSetup='), cba5.html.slice(0, 200));

  // Destino inválido cai no app principal
  const fa6 = await startFlow('qualquercoisa');
  const cba6 = await callback('code-novo', fa6.state, fa6.cookie);
  check('destino inválido volta pro RS Discord', cba6.html.includes('rsdiscord://entrar?ticket=') && !cba6.html.includes('rsdiscordadmin://'), cba6.html.slice(0, 200));

  // E-mail não verificado recusado
  const f4 = await startFlow();
  const cb4 = await callback('code-sem-verificar', f4.state, f4.cookie);
  check('e-mail não verificado recusado', cb4.status === 403 && !cb4.html.includes('rsdiscord://'));
} finally {
  server.kill('SIGTERM');
  mock.close();
}
console.log(`\nGoogle: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
