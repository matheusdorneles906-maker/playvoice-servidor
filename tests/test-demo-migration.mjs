// Migração: perfis de exemplo sem conta somem, contas reais ficam.
// Simula dados antigos (demo anfitriao/anaclara/rafa/brunox + extra sem conta)
// por cima de contas reais — inclusive uma conta REAL @anaclara, que NÃO
// pode ser apagada. Uso: node tests/test-demo-migration.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 3200;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = '/tmp/playvoice-migration-data';
fs.rmSync(DATA, { recursive: true, force: true });

let pass = 0;
let fail = 0;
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
    try {
      const r = await fetch(BASE + '/api/health');
      if (r.ok) return r.json();
    } catch {}
    await sleep(500);
  }
  return null;
}

let server = startServer();
try {
  const health = await waitHealth();
  check('servidor novo sobe (2.0.3)', health?.version === '2.0.3', JSON.stringify(health));

  const owner = await register('Matheus', 'matheus', 'matheus@mig.com');
  const ownerToken = owner.data.token;
  const ownerId = owner.data.user.id;
  await api('/api/owner/claim', { method: 'POST', token: ownerToken, body: { name: 'Matheus', handle: 'matheus' } });
  await api('/api/owner/verified', { method: 'POST', token: ownerToken, body: { userId: ownerId, verified: true } });
  // Conta REAL com o mesmo @ de um perfil de exemplo antigo
  const realAna = await register('Ana Clara Real', 'anaclara', 'ana.real@mig.com');
  check('conta real @anaclara cadastra (sem demo bloqueando o @)', realAna.status === 200, JSON.stringify(realAna.data));
  const realAnaId = realAna.data.user.id;

  const listBefore = await api('/api/owner/users', { token: ownerToken });
  check('servidor novo: Admin só lista contas reais', listBefore.data.users?.length === 2 && listBefore.data.users.every((u) => u.hasAccount));
  const bootBefore = await api('/api/bootstrap', { token: ownerToken });
  check('servidor novo: nenhum perfil de exemplo no snapshot',
    !(bootBefore.data.users || []).some((u) => ['anfitriao', 'rafa', 'brunox'].includes(u.handle)));

  await sleep(900); // espera o save agendado gravar as contas
  server.kill('SIGTERM');
  await sleep(600);

  // Injeta dados antigos de produção: demo sem conta + referências
  const file = path.join(DATA, 'pulso-store.json');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  check('dados antigos simulados têm as 2 contas reais', state.accounts.length === 2);
  const demo = [
    { id: 'usr_host', name: 'Anfitrião do Squad', handle: 'anfitriao', avatarColor: '#4F7CFF', status: 'online' },
    { id: 'usr_ana', name: 'Ana Clara', handle: 'anaclara', avatarColor: '#22C55E', status: 'offline', banned: true },
    { id: 'usr_rafael', name: 'Rafael', handle: 'rafa', avatarColor: '#F59E0B', status: 'offline' },
    { id: 'usr_bruno', name: 'Bruno', handle: 'brunox', avatarColor: '#8B5CF6', status: 'offline' },
    { id: 'usr_extra', name: 'Exemplo Extra', handle: 'exemploextra', avatarColor: '#000000', status: 'offline' },
  ];
  state.users.push(...demo);
  delete state.demoProfilesRemoved;
  const squad = state.servers.find((x) => x.id === 'srv_squad');
  squad.ownerId = 'usr_host';
  squad.memberRoleIds['usr_host'] = [squad.roles[0].id];
  squad.memberRoleIds['usr_ana'] = [squad.roles[1].id];
  squad.invites[0].createdBy = 'usr_host';
  state.messagesByChannel['ch_squad_geral'] = [
    { id: 'msg_demo', channelId: 'ch_squad_geral', serverId: 'srv_squad', authorId: 'usr_ana', authorName: 'Ana Clara', authorColor: '#22C55E', content: 'mensagem de exemplo', createdAt: Date.now() - 1000, reactions: [] },
    { id: 'msg_real', channelId: 'ch_squad_geral', serverId: 'srv_squad', authorId: ownerId, authorName: 'Matheus', authorColor: '#8B5CF6', content: 'mensagem de verdade', createdAt: Date.now(), reactions: [{ emoji: '🔥', userIds: ['usr_ana', ownerId] }], replyToId: 'msg_demo', replyPreview: { id: 'msg_demo', authorName: 'Ana Clara', content: 'mensagem de exemplo' } },
  ];
  state.friendships[ownerId] = ['usr_ana'];
  state.dmThreads.push({ id: 'dm_demo', participantIds: [ownerId, 'usr_ana'], messages: [] });
  state.notifications.push({ id: 'ntf_demo', serverId: 'srv_squad', channelId: 'ch_squad_geral', kind: 'message', title: 'Nova mensagem em #geral', body: 'Ana Clara perguntou sobre a ranqueada das 21h.', createdAt: Date.now(), readBy: [] });
  fs.writeFileSync(file, JSON.stringify(state, null, 2));

  server = startServer();
  const health2 = await waitHealth();
  check('servidor migrado sobe (2.0.3)', health2?.version === '2.0.3');

  const list = await api('/api/owner/users', { token: ownerToken });
  const handles = (list.data.users || []).map((u) => u.handle).sort();
  check('Admin lista só as 2 contas reais', JSON.stringify(handles) === JSON.stringify(['anaclara', 'matheus']), JSON.stringify(handles));
  check('conta real @anaclara preservada (não era o demo)', list.data.users?.some((u) => u.id === realAnaId && u.hasAccount && !u.banned));
  check('criador preservado com selo', list.data.users?.some((u) => u.id === ownerId && u.isOwner && u.verified));
  for (const q of ['anfitriao', 'rafa', 'brunox', 'exemploextra']) {
    const r = await api(`/api/owner/users?q=${q}`, { token: ownerToken });
    check(`busca @${q} não encontra demo`, (r.data.users || []).length === 0);
  }

  const boot = await api('/api/bootstrap', { token: ownerToken });
  const demoIds = demo.map((d) => d.id);
  check('snapshot sem perfis demo', !(boot.data.users || []).some((u) => demoIds.includes(u.id)));
  const squadAfter = (boot.data.servers || []).find((x) => x.id === 'srv_squad');
  check('servidor de exemplo passou pro criador real', squadAfter?.ownerId === ownerId);
  check('membros sem demo', !Object.keys(squadAfter?.memberRoleIds || {}).some((id) => demoIds.includes(id)));
  const msgs = boot.data.messagesByChannel?.['ch_squad_geral'] || [];
  check('mensagem demo saiu, mensagem real ficou', msgs.length === 1 && msgs[0].id === 'msg_real');
  check('reação/resposta ao demo limpas sem quebrar', !msgs[0]?.replyPreview && JSON.stringify(msgs[0]?.reactions?.[0]?.userIds) === JSON.stringify([ownerId]));
  check('amigos sem demo', !(boot.data.friendIds || []).some((id) => demoIds.includes(id)));
  check('notificação demo saiu', !(boot.data.notifications || []).some((n) => n.id === 'ntf_demo'));

  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  check('dados salvos sem perfis demo', !saved.users.some((u) => demoIds.includes(u.id)) && saved.demoProfilesRemoved === true);
  check('contas reais salvas intactas', saved.accounts.length === 2 && saved.ownerUserId === ownerId);
} catch (err) {
  fail++;
  console.log('FAIL  exceção: ' + (err?.stack || err));
} finally {
  server.kill('SIGTERM');
  await sleep(400);
  console.log(`\nResultado migração: ${pass} ok, ${fail} falhas`);
  process.exit(fail ? 1 : 0);
}
