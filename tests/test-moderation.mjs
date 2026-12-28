// Teste de moderação do criador: Guardião, ocorrências, invisível, ADM.
// Uso: node tests/test-moderation.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import WebSocket from 'ws';

const PORT = 3211;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = '/tmp/playvoice-moderation-data';
fs.rmSync(DATA, { recursive: true, force: true });

let pass = 0;
let fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (extra ? ' :: ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}
async function register(name, handle, email) {
  const r1 = await api('/api/account/register', {
    method: 'POST',
    body: { name, handle, email, password: 'senha123', avatarColor: '#8B5CF6' },
  });
  const r2 = await api('/api/account/verify', {
    method: 'POST',
    body: { challengeId: r1.data.challengeId, code: r1.data.mailCode },
  });
  return r2.data;
}
class Client {
  constructor(name) { this.name = name; this.events = []; this.waiters = []; }
  connect(token) {
    return new Promise((resolve) => {
      this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
      this.ws.on('open', () => {
        this.ws.send(JSON.stringify({ event: 'auth:identify', payload: { token } }));
      });
      this.ws.on('message', (raw) => {
        const pkt = JSON.parse(raw.toString());
        this.events.push(pkt);
        this.waiters = this.waiters.filter((w) => !w(pkt));
        if (pkt.event === 'sync:snapshot') resolve(pkt.payload);
      });
    });
  }
  send(event, payload) { this.ws.send(JSON.stringify({ event, payload })); }
  waitFor(event, timeout = 4000, pred = () => true) {
    const found = this.events.find((e) => e.event === event && pred(e.payload));
    if (found) return Promise.resolve(found.payload);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), timeout);
      this.waiters.push((pkt) => {
        if (pkt.event === event && pred(pkt.payload)) {
          clearTimeout(timer);
          resolve(pkt.payload);
          return true;
        }
        return false;
      });
    });
  }
  clear() { this.events = []; }
  close() { try { this.ws.close(); } catch {} }
}

const server = spawn('node', ['--import', 'tsx', 'server.ts'], {
  cwd: '/home/hatch/workspace/playvoice',
  env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), DATA_DIR: DATA },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', (d) => process.stderr.write('[server] ' + d));

try {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) break; } catch {}
    await sleep(500);
  }
  const health = (await api('/api/health')).data;
  check('health 2.2.0', health.version === '2.2.0', JSON.stringify(health));

  // Contas: criador, ADM futuro, comum, outro comum
  const dono = await register('Matheus', 'theus', 'theus@teste.com');
  const claim = await api('/api/owner/claim', {
    method: 'POST', token: dono.token, body: { name: 'Matheus', handle: 'theus' },
  });
  check('criador reivindicado', claim.data.ok === true, JSON.stringify(claim.data));
  const adm = await register('Ana Souza', 'anaadm', 'ana@teste.com');
  const comum = await register('Carlos Comum', 'carlos', 'carlos@teste.com');
  const outro = await register('Bia Outra', 'bia', 'bia@teste.com');

  // Servidor do comum (criador NÃO é dono nem membro)
  const srvRes = await api('/api/servers', {
    method: 'POST', token: comum.token,
    body: { name: 'Servidor do Carlos', description: 'teste', iconColor: '#22C55E', isPublic: true },
  });
  const srv = srvRes.data.server;
  check('servidor do comum criado', Boolean(srv?.id), JSON.stringify(srvRes.data));
  const textChan = srv.channels.find((c) => c.type === 'text');
  const voiceChan = srv.channels.find((c) => c.type === 'voice');

  // Sala de voz trancada: privada + senha + limite 1
  const lockedRes = await api(`/api/servers/${srv.id}/channels`, {
    method: 'POST', token: comum.token,
    body: { name: 'Sala Trancada', type: 'voice', isPrivate: true, password: 'segredo', userLimit: 1 },
  });
  const lockedChan = lockedRes.data.channel;
  check('sala trancada criada com cadeado', lockedChan?.hasPassword === true && lockedChan?.isPrivate === true,
    JSON.stringify(lockedChan));

  // Outro entra no servidor público
  await api('/api/servers/join-public', { method: 'POST', token: outro.token, body: { serverId: srv.id } });

  const cDono = new Client('dono');
  const cComum = new Client('comum');
  const cOutro = new Client('outro');
  await cDono.connect(dono.token);
  await cComum.connect(comum.token);
  await cOutro.connect(outro.token);

  // --- Guardião ativado pelo criador em servidor que não é dele ---
  const guardOn = await api('/api/owner/guard', {
    method: 'POST', token: dono.token, body: { serverId: srv.id, enabled: true },
  });
  check('criador ativa Guardião em qualquer servidor', guardOn.data.ok && guardOn.data.guard.enabled,
    JSON.stringify(guardOn.data));
  const guardDenied = await api('/api/owner/guard', {
    method: 'POST', token: comum.token, body: { serverId: srv.id, enabled: false },
  });
  check('comum não usa endpoint do criador p/ Guardião', guardDenied.status === 403);

  // Palavrão no chat: apaga, avisa na sala, ocorrência + aviso ao criador
  cDono.clear(); cComum.clear(); cOutro.clear();
  cComum.send('message:create', { channelId: textChan.id, content: 'que porra é essa mano' });
  const incidentEvt = await cDono.waitFor('moderation:incident');
  check('criador recebe ocorrência em tempo real', Boolean(incidentEvt?.id), JSON.stringify(incidentEvt));
  check('ocorrência tem quem/onde/trecho',
    incidentEvt?.userHandle === 'carlos' && incidentEvt?.channelId === textChan.id &&
    incidentEvt?.excerpt.includes('porra'));
  const warnMsg = await cOutro.waitFor('message:created', 4000, (p) => p.isBot && p.content.includes('Guardião'));
  check('Guardião avisa na sala', Boolean(warnMsg));
  const leaked = cOutro.events.some((e) => e.event === 'message:created' && (e.payload.content || '').includes('porra'));
  check('mensagem com palavrão NÃO aparece na sala', !leaked);
  const toast = await cComum.waitFor('error:toast', 4000, (p) => (p.message || '').includes('Guardião'));
  check('autor é avisado que foi apagado', Boolean(toast));
  const notifMain = cDono.events.some((e) => e.event === 'notification:created' && e.payload.kind === 'moderation');
  check('ocorrência NÃO vira notificação no app principal', !notifMain);

  // Variações: leetspeak e separadores; palavra inocente passa
  cDono.clear(); cOutro.clear();
  cOutro.send('message:create', { channelId: textChan.id, content: 'c@r@lho que lag' });
  const inc2 = await cDono.waitFor('moderation:incident', 4000, (p) => p.userHandle === 'bia');
  check('leetspeak detectado (c@r@lho)', Boolean(inc2));
  cOutro.send('message:create', { channelId: textChan.id, content: 'comprei um computador novo, bora jogar' });
  const cleanMsg = await cComum.waitFor('message:created', 4000, (p) => (p.content || '').includes('computador'));
  check('palavra inocente passa (computador)', Boolean(cleanMsg));

  // Lista de ocorrências: só criador
  const incList = await api('/api/owner/incidents', { token: dono.token });
  check('lista de ocorrências do criador', incList.data.incidents.length >= 2 && incList.data.open >= 2,
    JSON.stringify(incList.data).slice(0, 200));
  const incDenied = await api('/api/owner/incidents', { token: comum.token });
  check('comum não vê ocorrências', incDenied.status === 403);
  const resolved = await api(`/api/owner/incidents/${incList.data.incidents[0].id}/resolve`, {
    method: 'POST', token: dono.token,
  });
  check('criador resolve ocorrência', resolved.data.ok === true);

  // --- Invisível em sala trancada e lotada ---
  // Comum (dono do servidor) ocupa a sala trancada (limite 1)
  cComum.send('voice:join', { channelId: lockedChan.id, muted: false });
  await cComum.waitFor('voice:updated', 4000, (p) => p.channelId === lockedChan.id && p.participants.length === 1);
  // Outro (membro, sem senha, sala lotada) é recusado
  cOutro.clear();
  cOutro.send('voice:join', { channelId: lockedChan.id, muted: false });
  const deniedToast = await cOutro.waitFor('error:toast', 3000);
  check('sala trancada recusa quem não tem permissão', Boolean(deniedToast), JSON.stringify(deniedToast));
  // Comum comum tentando invisível: não é criador, entra visível/recusado
  // Criador entra invisível mesmo trancada+lotada
  cComum.clear(); cDono.clear();
  cDono.send('voice:join', { channelId: lockedChan.id, invisible: true, muted: true });
  const peers = await cDono.waitFor('voice:peers', 4000, (p) => p.channelId === lockedChan.id);
  check('criador invisível entra na sala trancada/lotada', Boolean(peers) && peers.peerIds.includes(comum.user.id),
    JSON.stringify(peers));
  const donoView = await cDono.waitFor('voice:updated', 4000,
    (p) => p.channelId === lockedChan.id && p.participants.some((x) => x.userId === dono.user.id && x.hidden));
  check('criador se vê oculto na lista dele', Boolean(donoView));
  await sleep(600);
  const comumSawOwner = cComum.events.some((e) =>
    (e.event === 'voice:updated' && e.payload.participants?.some((x) => x.userId === dono.user.id)) ||
    (e.event === 'notification:created' && (e.payload.body || '').includes('Matheus')));
  check('quem está na sala NÃO vê nem é avisado do invisível', !comumSawOwner,
    JSON.stringify(cComum.events).slice(0, 300));
  // Snapshot de outro usuário também não mostra o oculto
  const snapOutro = (await api('/api/bootstrap', { token: outro.token })).data;
  const snapParts = snapOutro.voiceByChannel[lockedChan.id] || [];
  check('snapshot não mostra participante oculto', !snapParts.some((x) => x.userId === dono.user.id));
  // Chat da sala trancada visível pro criador (invisível), negado pro comum de fora
  const ownerMsgs = await api(`/api/owner/channels/${textChan.id}/messages`, { token: dono.token });
  check('criador vê chat de qualquer sala', ownerMsgs.status === 200 && Array.isArray(ownerMsgs.data.messages));
  const comumMsgs = await api(`/api/owner/channels/${textChan.id}/messages`, { token: outro.token });
  check('comum não vê chat invisível', comumMsgs.status === 403);
  // Aparecer: agora o comum vê
  cComum.clear();
  cDono.send('voice:state', { hidden: false, muted: true });
  const appeared = await cComum.waitFor('voice:updated', 4000,
    (p) => p.channelId === lockedChan.id && p.participants.some((x) => x.userId === dono.user.id && !x.hidden));
  check('criador aparece quando quer', Boolean(appeared));
  // Ficar invisível de novo: some da lista do comum, sem voice:left
  cComum.clear();
  cDono.send('voice:state', { hidden: true, muted: true });
  const vanished = await cComum.waitFor('voice:updated', 4000,
    (p) => p.channelId === lockedChan.id && !p.participants.some((x) => x.userId === dono.user.id));
  check('criador some da lista ao ficar invisível', Boolean(vanished));
  check('sem voice:left ao ficar invisível', !cComum.events.some((e) => e.event === 'voice:left'));
  // Sair invisível: ninguém avisado
  cComum.clear();
  cDono.send('voice:leave', { channelId: lockedChan.id });
  await sleep(600);
  check('sair invisível não avisa ninguém',
    !cComum.events.some((e) => e.event === 'voice:left' || e.event === 'voice:updated'));

  // --- Promover ADM: só criador ---
  const promoteDenied = await api('/api/owner/admin', {
    method: 'POST', token: comum.token, body: { userId: comum.user.id, isAdmin: true },
  });
  check('comum não se promove a ADM', promoteDenied.status === 403);
  const promote = await api('/api/owner/admin', {
    method: 'POST', token: dono.token, body: { handle: 'anaadm', isAdmin: true },
  });
  check('criador promove ADM pelo @', promote.data.ok && promote.data.user.isAdmin === true,
    JSON.stringify(promote.data));
  const admStatus = await api('/api/admin/status', { token: adm.token });
  check('ADM NÃO acessa o app Admin (só criador)', admStatus.data.isAdmin === true && admStatus.data.canAccessAdmin === false);
  const admUsers = await api('/api/owner/users', { token: adm.token });
  check('ADM é recusado na lista do painel Admin', admUsers.status === 403);
  const comumStatus = await api('/api/admin/status', { token: comum.token });
  check('comum não acessa o painel Admin', comumStatus.data.canAccessAdmin === false);

  // ADM bane comum, não bane criador/si mesmo/outro ADM
  const banComum = await api('/api/owner/ban', {
    method: 'POST', token: adm.token, body: { userId: outro.user.id, reason: 'palavrão na sala' },
  });
  check('ADM bane conta comum', banComum.data.ok === true, JSON.stringify(banComum.data));
  const banDono = await api('/api/owner/ban', {
    method: 'POST', token: adm.token, body: { userId: dono.user.id },
  });
  check('ADM NÃO bane o criador', banDono.status === 400, JSON.stringify(banDono.data));
  const banSelf = await api('/api/owner/ban', {
    method: 'POST', token: adm.token, body: { userId: adm.user.id },
  });
  check('ADM NÃO bane a si mesmo', banSelf.status === 400);
  // segundo ADM p/ testar ADM x ADM
  const adm2 = await register('Rafa Lima', 'rafaadm', 'rafa@teste.com');
  await api('/api/owner/admin', { method: 'POST', token: dono.token, body: { userId: adm2.user.id, isAdmin: true } });
  const banAdm = await api('/api/owner/ban', {
    method: 'POST', token: adm.token, body: { userId: adm2.user.id },
  });
  check('ADM NÃO bane outro ADM', banAdm.status === 403, JSON.stringify(banAdm.data));
  // ADM não dá verificado nem promove
  const admVerify = await api('/api/owner/verified', {
    method: 'POST', token: adm.token, body: { userId: comum.user.id, verified: true },
  });
  check('ADM não dá verificado', admVerify.status === 403);
  const admPromote = await api('/api/owner/admin', {
    method: 'POST', token: adm.token, body: { userId: comum.user.id, isAdmin: true },
  });
  check('ADM não promove ADM', admPromote.status === 403);
  const admIncidents = await api('/api/owner/incidents', { token: adm.token });
  check('ADM não vê ocorrências (só criador)', admIncidents.status === 403);
  const admRooms = await api('/api/owner/rooms', { token: adm.token });
  check('ADM não entra invisível (salas só criador)', admRooms.status === 403);
  // ADM desbane
  const unban = await api('/api/owner/unban', {
    method: 'POST', token: adm.token, body: { userId: outro.user.id },
  });
  check('ADM desbane conta comum', unban.data.ok === true);
  // Selo ADM visível no perfil público
  const snap = (await api('/api/bootstrap', { token: comum.token })).data;
  const admProfile = snap.users.find((u) => u.id === adm.user.id);
  check('selo ADM no perfil (isAdmin)', admProfile?.isAdmin === true);
  // Criador rebaixa ADM
  const demote = await api('/api/owner/admin', {
    method: 'POST', token: dono.token, body: { userId: adm.user.id, isAdmin: false },
  });
  check('criador tira ADM', demote.data.ok && demote.data.user.isAdmin === false);
  const admStatus2 = await api('/api/admin/status', { token: adm.token });
  check('ex-ADM continua sem acesso ao painel', admStatus2.data.canAccessAdmin === false);

  // Salas p/ criador: trancada aparece com cadeado e Guardião
  const rooms = await api('/api/owner/rooms', { token: dono.token });
  const roomSrv = rooms.data.rooms.find((r) => r.serverId === srv.id);
  const lockedInfo = roomSrv?.channels.find((c) => c.id === lockedChan.id);
  check('salas do criador mostram trancada + Guardião',
    lockedInfo?.hasPassword === true && lockedInfo?.isPrivate === true && roomSrv?.guard?.enabled === true,
    JSON.stringify(lockedInfo));

  cDono.close(); cComum.close(); cOutro.close();
} finally {
  server.kill('SIGTERM');
}
console.log(`\nModeração: ${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
