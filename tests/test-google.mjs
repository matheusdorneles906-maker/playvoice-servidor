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
async function startFlow() {
  const res = await fetch(BASE + '/api/auth/google/start', { redirect: 'manual' });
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
  check('health 2.4.0', health?.version === '2.4.0', JSON.stringify(health));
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
