// Reset único "começar do zero" (2026-12-28-zero-4): store antigo com
// contas/servidores/mensagens é zerado uma vez; o boot seguinte NÃO
// apaga de novo e o fluxo novo (conta -> reivindicar criador no Admin
// -> dar o próprio verificado) funciona. Uso: node tests/test-reset.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 3201;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = '/tmp/playvoice-reset-data';
fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });

// Store ANTIGO simulado: conta de criador reivindicado, servidor próprio,
// mensagens, amigos, banido — com appliedResetId do reset anterior.
const oldState = {
  servers: [{
    id: 'srv_antigo', name: 'Servidor Antigo', initials: 'SA', iconUrl: '', iconColor: '#000',
    description: '', ownerId: 'usr_velho', isPublic: true, createdAt: 1, roles: [],
    bots: [{ id: 'bot_dj', name: 'DJ', prefix: '/', description: '', avatarColor: '#000', enabled: true, type: 'music', commands: [] }],
    channels: [{ id: 'ch_antigo', serverId: 'srv_antigo', name: 'geral', type: 'text', category: 'Canais de Texto', topic: '', position: 0 }],
    memberRoleIds: { usr_velho: [] }, invites: [], bannedUserIds: ['usr_banido'],
  }],
  users: [
    { id: 'usr_velho', name: 'Matheus Velho', handle: 'matheusvelho', avatarColor: '#8B5CF6', status: 'online', verified: true, isOwner: true },
    { id: 'usr_banido', name: 'Banido', handle: 'banido', avatarColor: '#000', status: 'offline', banned: true },
  ],
  accounts: [{ id: 'acc_velha', userId: 'usr_velho', email: 'velho@teste.com', passwordHash: 'x', salt: 'y', createdAt: 1, preferences: {} }],
  sessions: [{ tokenHash: 'abc', accountId: 'acc_velha', userId: 'usr_velho', createdAt: 1, expiresAt: Date.now() + 999999 }],
  messagesByChannel: { ch_antigo: [{ id: 'msg1', channelId: 'ch_antigo', serverId: 'srv_antigo', authorId: 'usr_velho', authorName: 'Matheus Velho', authorColor: '#000', content: 'oi', createdAt: 1, reactions: [] }] },
  listeningByServer: {}, notifications: [], friendships: { usr_velho: ['usr_banido'] },
  friendRequests: [], dmThreads: [], blockedByUser: {}, reports: [],
  activityByUser: {}, channelPasswords: {}, ownerUserId: 'usr_velho',
  botsOptionalMigrated: true, demoProfilesRemoved: true, appliedResetId: '2026-12-28-zero-3',
};
fs.writeFileSync(path.join(DATA, 'pulso-store.json'), JSON.stringify(oldState, null, 2));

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
  check('servidor sobe na 2.3.0', health?.version === '2.3.0', JSON.stringify(health));

  const saved = JSON.parse(fs.readFileSync(path.join(DATA, 'pulso-store.json'), 'utf8'));
  check('reset gravou o resetId', saved.appliedResetId === '2026-12-28-zero-4');
  check('contas antigas apagadas', saved.accounts.length === 0 && saved.users.length === 0 && saved.sessions.length === 0);
  check('criador NÃO reivindicado', !saved.ownerUserId);
  check('servidor/mensagem antigos apagados', !saved.servers.some((s) => s.id === 'srv_antigo') && Object.keys(saved.messagesByChannel).length === 0);
  check('sem bot forçado e sem perfil de exemplo', saved.servers.every((s) => (s.bots || []).length === 0) && saved.users.length === 0);
  check('amigos/banidos zerados', Object.keys(saved.friendships).length === 0 && saved.servers.every((s) => !(s.bannedUserIds || []).length));

  const oldLogin = await api('/api/account/login', { method: 'POST', body: { email: 'velho@teste.com', password: 'senha123' } });
  check('login da conta antiga recusado', oldLogin.status !== 200);

  // Fluxo novo completo
  const owner = await register('Matheus', 'matheus', 'matheus@novo.com');
  check('conta nova cadastra', owner.status === 200 && Boolean(owner.data.token), JSON.stringify(owner.data));
  check('conta nova nasce sem verificado e sem criador', !owner.data.user?.verified && !owner.data.user?.isOwner);
  check('conta nova recebe código de recuperação', /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(owner.data.recoveryCode || ''));
  const token = owner.data.token, ownerId = owner.data.user.id;
  const status = await api('/api/admin/status', { token });
  check('Admin: criador livre pra reivindicar', status.data.claimed === false);
  const claim = await api('/api/owner/claim', { method: 'POST', token, body: { name: 'Matheus', handle: 'matheus' } });
  check('reivindica criador no Admin', claim.status === 200 && claim.data.user?.isOwner === true);
  const claimAgain = await api('/api/owner/claim', { method: 'POST', token, body: { name: 'Matheus', handle: 'matheus' } });
  check('função de reivindicar bloqueia depois', claimAgain.status === 409);
  const seal = await api('/api/owner/verified', { method: 'POST', token, body: { userId: ownerId, verified: true } });
  check('dá o próprio verificado pelo Admin', seal.status === 200 && seal.data.user?.verified === true);

  await sleep(900);
  server.kill('SIGTERM');
  await sleep(600);

  // Segundo boot: reset NÃO roda de novo
  server = startServer();
  const health2 = await waitHealth();
  check('segundo boot sobe (2.3.0)', health2?.version === '2.3.0');
  const session = await api('/api/account/session', { token });
  check('conta nova continua logada após reinício (sem novo reset)', session.status === 200, JSON.stringify(session.data));
  const status2 = await api('/api/admin/status', { token });
  check('criador continua reivindicado após reinício', status2.data.claimed === true && status2.data.isOwner === true);
  const saved2 = JSON.parse(fs.readFileSync(path.join(DATA, 'pulso-store.json'), 'utf8'));
  check('dados novos preservados no disco', saved2.accounts.length === 1 && saved2.ownerUserId === ownerId && saved2.appliedResetId === '2026-12-28-zero-4');
} catch (err) {
  fail++;
  console.log('FAIL  exceção: ' + (err?.stack || err));
} finally {
  server.kill('SIGTERM');
  await sleep(400);
  console.log(`\nResultado reset: ${pass} ok, ${fail} falhas`);
  process.exit(fail ? 1 : 0);
}
