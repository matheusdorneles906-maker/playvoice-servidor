// Recuperação de senha por código guardado — para TODAS as contas.
// Uso: node tests/test-recovery.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const PORT = 3201;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = '/tmp/playvoice-recovery-test-data';
fs.rmSync(DATA, { recursive: true, force: true });
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra ? ' :: ' + extra : '')); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function register(name, handle, email, password = 'senha123') {
  const r1 = await api('/api/account/register', { method: 'POST', body: { name, handle, email, password } });
  if (!r1.data.challengeId) return r1;
  return api('/api/account/verify', { method: 'POST', body: { challengeId: r1.data.challengeId, code: r1.data.mailCode } });
}
async function login(email, password) {
  const r1 = await api('/api/account/login', { method: 'POST', body: { email, password } });
  if (!r1.data.challengeId) return r1;
  return api('/api/account/verify', { method: 'POST', body: { challengeId: r1.data.challengeId, code: r1.data.mailCode } });
}

const server = spawn('npx', ['tsx', 'server.ts'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), DATA_DIR: DATA },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
try {
  let health = null;
  for (let i = 0; i < 40 && !health; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) health = await r.json(); } catch {}
    if (!health) await sleep(500);
  }
  check('health 2.0.8', health?.version === '2.0.8', JSON.stringify(health));

  // Usuária comum (não criadora) também recebe código ao criar conta
  const ana = await register('Ana Clara', 'aninha', 'ana@teste.com');
  check('conta comum criada', ana.status === 200 && Boolean(ana.data.token));
  check('conta comum recebe código de recuperação', /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(ana.data.recoveryCode || ''), ana.data.recoveryCode);
  const code1 = ana.data.recoveryCode;
  const anaToken = ana.data.token;

  const st = await api('/api/account/recovery-code', { token: anaToken });
  check('status diz que tem código', st.data.hasRecoveryCode === true);

  // Código errado / e-mail errado: erro genérico
  const wrong = await api('/api/account/recover-password', { method: 'POST', body: { email: 'ana@teste.com', recoveryCode: 'AAAA-BBBB-CCCC-DDDD', newPassword: 'novaSenha1' } });
  check('código errado recusado', wrong.status === 401 && /não confere/.test(wrong.data.error || ''), JSON.stringify(wrong.data));
  const wrongEmail = await api('/api/account/recover-password', { method: 'POST', body: { email: 'ninguem@teste.com', recoveryCode: code1, newPassword: 'novaSenha1' } });
  check('e-mail errado mesmo erro genérico', wrongEmail.status === 401 && wrongEmail.data.error === wrong.data.error);

  // Código certo (sem hífens/minúsculas também vale): troca a senha
  const rec = await api('/api/account/recover-password', { method: 'POST', body: { email: 'ana@teste.com', recoveryCode: code1.replace(/-/g, '').toLowerCase(), newPassword: 'novaSenha1' } });
  check('recuperação com código certo', rec.status === 200 && Boolean(rec.data.recoveryCode), JSON.stringify(rec.data));
  const code2 = rec.data.recoveryCode;
  check('gera código novo diferente', code2 && code2 !== code1);

  const oldSession = await api('/api/account/session', { token: anaToken });
  check('sessões antigas revogadas', oldSession.status === 401);
  const oldLogin = await login('ana@teste.com', 'senha123');
  check('senha velha recusada', oldLogin.status === 401);
  const newLogin = await login('ana@teste.com', 'novaSenha1');
  check('senha nova entra', newLogin.status === 200 && Boolean(newLogin.data.token));
  check('login não mostra código de novo', !newLogin.data.recoveryCode);

  // Uso único: código antigo reutilizado recusado
  const reuse = await api('/api/account/recover-password', { method: 'POST', body: { email: 'ana@teste.com', recoveryCode: code1, newPassword: 'outraSenha1' } });
  check('código reutilizado recusado', reuse.status === 401);

  // Logado gera código novo (confirmando senha) e invalida o anterior
  const badGen = await api('/api/account/recovery-code', { method: 'POST', token: newLogin.data.token, body: { password: 'errada123' } });
  check('gerar código exige senha certa', badGen.status === 401);
  const gen = await api('/api/account/recovery-code', { method: 'POST', token: newLogin.data.token, body: { password: 'novaSenha1' } });
  check('logado gera código novo', gen.status === 200 && Boolean(gen.data.recoveryCode));
  const oldCode2 = await api('/api/account/recover-password', { method: 'POST', body: { email: 'ana@teste.com', recoveryCode: code2, newPassword: 'terceira1' } });
  check('código anterior invalidado', oldCode2.status === 401);
  const rec2 = await api('/api/account/recover-password', { method: 'POST', body: { email: 'ana@teste.com', recoveryCode: gen.data.recoveryCode, newPassword: 'terceira1' } });
  check('código gerado logado funciona', rec2.status === 200);
  const finalLogin = await login('ana@teste.com', 'terceira1');
  check('login final com senha recuperada', finalLogin.status === 200);
} finally {
  server.kill('SIGTERM');
}
console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
