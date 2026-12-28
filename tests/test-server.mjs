// Teste do servidor PLAYVOICE 2.0 em modo produção local, com 2 clientes.
// Uso: node tests/test-server.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import WebSocket from 'ws';

const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = '/tmp/playvoice-test-data';
fs.rmSync(DATA, { recursive: true, force: true });

let pass = 0;
let fail = 0;
function check(name, cond, extra = '') {
  if (cond) {
    pass++;
    console.log('  ok  ' + name);
  } else {
    fail++;
    console.log('FAIL  ' + name + (extra ? ' :: ' + extra : ''));
  }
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
  if (!r1.data.challengeId) return r1;
  const r2 = await api('/api/account/verify', {
    method: 'POST',
    body: { challengeId: r1.data.challengeId, code: r1.data.mailCode },
  });
  return r2;
}

class Client {
  constructor(name) {
    this.name = name;
    this.events = [];
    this.waiters = [];
  }
  connect(token) {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
      this.ws.on('open', () => {
        this.send('auth:identify', { token });
        resolve();
      });
      this.ws.on('error', reject);
      this.ws.on('message', (raw) => {
        const pkt = JSON.parse(raw.toString());
        this.events.push(pkt);
        this.waiters = this.waiters.filter((w) => {
          if (w.event === pkt.event) {
            w.resolve(pkt.payload);
            return false;
          }
          return true;
        });
      });
    });
  }
  send(event, payload) {
    this.ws.send(JSON.stringify({ event, payload }));
  }
  waitFor(event, timeout = 6000) {
    const existing = this.events.find((e) => e.event === event);
    if (existing) return Promise.resolve(existing.payload);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.name}: timeout esperando ${event}`)), timeout);
      this.waiters.push({
        event,
        resolve: (payload) => {
          clearTimeout(timer);
          resolve(payload);
        },
      });
    });
  }
  clear() {
    this.events = [];
  }
  close() {
    this.ws?.close();
  }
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
    try {
      const r = await fetch(BASE + '/api/health');
      if (r.ok) health = await r.json();
    } catch {}
    if (!health) await sleep(500);
  }
  check('health responde', Boolean(health?.ok), JSON.stringify(health));
  check('health é PlayVoice 2.0', health?.app === 'playvoice' && health?.version === '2.4.0');

  // Criador: primeira conta (Matheus) nasce criador verificado
  const owner = await register('Matheus', 'matheus', 'matheus@teste.com');
  check('conta do Matheus cadastra', owner.status === 200 && Boolean(owner.data.token), JSON.stringify(owner.data));
  check('nada automático: nasce SEM verificado', !owner.data.user?.verified);
  check('nada automático: nasce SEM cargo de criador', !owner.data.user?.isOwner);
  const ownerToken = owner.data.token;
  const ownerId = owner.data.user.id;

  // Nome repetido recusado (sem copiar nome dos outros)
  const dupName = await api('/api/account/register', {
    method: 'POST',
    body: { name: 'mátheus', handle: 'outro', email: 'copia@teste.com', password: 'senha123' },
  });
  check('nome repetido recusado', dupName.status === 409, JSON.stringify(dupName.data));
  const dupHandle = await api('/api/account/register', {
    method: 'POST',
    body: { name: 'Outro Nome', handle: 'MATHEUS', email: 'copia2@teste.com', password: 'senha123' },
  });
  check('@usuário repetido recusado', dupHandle.status === 409);
  const impersonate = await api('/api/account/register', {
    method: 'POST',
    body: { name: 'Matheus Oficial', handle: 'matheusoficial', email: 'fake@teste.com', password: 'senha123' },
  });
  check('imitar o criador recusado', impersonate.status === 403, JSON.stringify(impersonate.data));

  const friend = await register('Ana Clara Souza', 'aninha', 'ana@teste.com');
  check('segunda conta cadastra', friend.status === 200 && Boolean(friend.data.token));
  check('segunda conta não nasce verificada', !friend.data.user?.verified);
  const friendToken = friend.data.token;
  const friendId = friend.data.user.id;

  // CRIADOR reivindicado no Admin: vincula só pra ele e BLOQUEIA a função
  const statusBefore = await api('/api/admin/status', { token: ownerToken });
  check('antes de reivindicar: sem criador', statusBefore.data.claimed === false && statusBefore.data.isOwner === false);
  const claimWrong = await api('/api/owner/claim', { method: 'POST', token: ownerToken, body: { name: 'Outro Nome', handle: 'outro' } });
  check('reivindicar com nome diferente da conta recusado', claimWrong.status === 400);
  const claim = await api('/api/owner/claim', { method: 'POST', token: ownerToken, body: { name: 'Matheus', handle: 'matheus' } });
  check('reivindicar criador pelo Admin funciona', claim.status === 200 && claim.data.user?.isOwner === true, JSON.stringify(claim.data));
  check('reivindicar NÃO dá verificado automático', claim.data.user?.verified === false);
  const claimAgain = await api('/api/owner/claim', { method: 'POST', token: friendToken, body: { name: 'Ana Clara Souza', handle: 'aninha' } });
  check('segunda conta tentando reivindicar = bloqueado', claimAgain.status === 409);
  const claimSelfAgain = await api('/api/owner/claim', { method: 'POST', token: ownerToken, body: { name: 'Matheus', handle: 'matheus' } });
  check('função bloqueada até pro criador', claimSelfAgain.status === 409);
  const selfSeal = await api('/api/owner/verified', { method: 'POST', token: ownerToken, body: { userId: ownerId, verified: true } });
  check('ele se dá o verificado pelo Admin', selfSeal.status === 200 && selfSeal.data.user?.verified === true);

  // Verificado: usuário comum NÃO concede; criador concede
  const commonTry = await api('/api/owner/verified', {
    method: 'POST',
    token: friendToken,
    body: { userId: friendId, verified: true },
  });
  check('usuário comum não concede verificado', commonTry.status === 403);
  const grant = await api('/api/owner/verified', {
    method: 'POST',
    token: ownerToken,
    body: { userId: friendId, verified: true },
  });
  check('criador concede verificado', grant.status === 200 && grant.data.user?.verified === true);
  const ownerList = await api('/api/owner/users?q=aninha', { token: ownerToken });
  check('painel do criador lista e mostra selo', ownerList.data.users?.[0]?.verified === true);
  const commonList = await api('/api/owner/users', { token: friendToken });
  check('painel do criador bloqueado p/ comum', commonList.status === 403);

  // Bootstrap personalizado
  const boot = await api('/api/bootstrap', { token: ownerToken });
  check('bootstrap traz servidores do criador', boot.data.servers?.length >= 3);
  check('sem perfis de exemplo sem conta', !(boot.data.users || []).some((u) => ['anfitriao', 'anaclara', 'rafa', 'brunox'].includes(u.handle)));
  const demoSearch = await api('/api/owner/users?q=anaclara', { token: ownerToken });
  check('Admin não lista demo @anaclara', (demoSearch.data.users || []).length === 0);
  const demoFriend = await api('/api/friends/request', { method: 'POST', token: ownerToken, body: { handleOrId: '@brunox' } });
  check('não dá pra adicionar demo como amigo', demoFriend.status === 404);
  check('bootstrap traz servidores públicos p/ descobrir', Array.isArray(boot.data.publicServers));

  // Amigos
  const fr = await api('/api/friends/request', {
    method: 'POST',
    token: ownerToken,
    body: { handleOrId: '@aninha' },
  });
  check('pedido de amizade enviado', fr.status === 200);
  const bootFriend = await api('/api/bootstrap', { token: friendToken });
  const requestId = bootFriend.data.friendRequests?.find((r) => r.toUserId === friendId)?.id;
  check('pedido aparece p/ quem recebeu', Boolean(requestId));
  const accept = await api('/api/friends/respond', {
    method: 'POST',
    token: friendToken,
    body: { requestId, accept: true },
  });
  check('amizade aceita', accept.status === 200 && accept.data.friendIds?.includes(ownerId));

  // Servidor + canal com senha
  const srv = await api('/api/servers', {
    method: 'POST',
    token: ownerToken,
    body: { name: 'Squad Teste', description: 'teste', iconColor: '#8B5CF6', isPublic: false },
  });
  check('servidor criado', srv.status === 200 && Boolean(srv.data.server?.id));
  const serverId = srv.data.server.id;
  const inviteCode = srv.data.server.invites[0].code;
  const join = await api('/api/servers/join', {
    method: 'POST',
    token: friendToken,
    body: { code: inviteCode },
  });
  check('amigo entra por convite', join.status === 200);
  const chan = await api(`/api/servers/${serverId}/channels`, {
    method: 'POST',
    token: ownerToken,
    body: { name: 'secreta', type: 'text', topic: 'só squad', isPrivate: false, password: '1234' },
  });
  check('canal com senha criado', chan.status === 200 && chan.data.channel?.hasPassword === true);
  const chanId = chan.data.channel.id;
  const wrongPass = await api(`/api/channels/${chanId}/access`, {
    method: 'POST',
    token: friendToken,
    body: { password: 'errada' },
  });
  check('senha errada recusada', wrongPass.status === 401);
  const rightPass = await api(`/api/channels/${chanId}/access`, {
    method: 'POST',
    token: friendToken,
    body: { password: '1234' },
  });
  check('senha certa libera', rightPass.status === 200);

  // WebSocket: 2 clientes, chat, DM, chamada, voz
  const a = new Client('criador');
  const b = new Client('amiga');
  await a.connect(ownerToken);
  await b.connect(friendToken);
  await a.waitFor('sync:snapshot');
  await b.waitFor('sync:snapshot');
  check('2 clientes conectam no WebSocket', true);

  a.clear();
  b.clear();
  a.send('message:create', { channelId: chanId, content: 'oi squad 🔥' });
  const msgB = await b.waitFor('message:created');
  check('chat chega no outro cliente', msgB.content === 'oi squad 🔥');
  a.send('message:create', { channelId: chanId, content: '', sticker: '🏆' });
  await sleep(400);
  const stickerMsg = b.events.filter((e) => e.event === 'message:created').pop();
  check('figurinha chega', stickerMsg?.payload?.sticker === '🏆');

  b.clear();
  a.send('dm:create', { toUserId: friendId, content: 'bora jogar hoje?' });
  const dm = await b.waitFor('dm:message');
  check('DM chega', dm.message?.content === 'bora jogar hoje?');
  b.send('dm:react', { toUserId: ownerId, messageId: dm.message.id, emoji: '🔥' });
  const dmReact = await a.waitFor('dm:updated');
  check('reação na DM volta', dmReact.message?.reactions?.[0]?.emoji === '🔥');

  // Chamada: criador liga, amiga aceita (entra na sala de voz da chamada)
  b.clear();
  a.clear();
  a.send('call:invite', { toUserIds: [friendId] });
  const incoming = await b.waitFor('call:incoming');
  check('chamada recebida', Boolean(incoming.call?.id) && incoming.fromUser?.id === ownerId);
  const started = await a.waitFor('call:started');
  check('chamada iniciada p/ quem ligou', started.id === incoming.call.id);
  a.send('voice:join', { channelId: started.channelId, muted: false });
  await sleep(300);
  b.send('voice:join', { channelId: started.channelId, muted: false });
  const peers = await b.waitFor('voice:peers');
  check('sinalização de voz lista o outro participante', peers.peerIds?.includes(ownerId));
  b.send('call:end', { callId: started.id });
  await sleep(300);
  check('encerrar chamada não quebra', true);

  // Voz em canal do servidor + limite
  const voiceChan = srv.data.server.channels.find((c) => c.type === 'voice');
  a.clear();
  b.clear();
  a.send('voice:join', { channelId: voiceChan.id, muted: false });
  await sleep(300);
  b.send('voice:join', { channelId: voiceChan.id, muted: true });
  const voicePeers = await b.waitFor('voice:peers');
  check('voz do servidor sinaliza pares', voicePeers.peerIds?.includes(ownerId));
  a.send('rtc:offer', { toUserId: friendId, channelId: voiceChan.id, sdp: { type: 'offer', sdp: 'fake' } });
  const offer = await b.waitFor('rtc:offer');
  check('oferta WebRTC é repassada', offer.fromUserId === ownerId);

  // Vídeo + tela: estado é transmitido pros outros participantes
  b.clear();
  a.send('voice:state', { cameraOn: true, screenSharing: false });
  await sleep(300);
  let upd = b.events.filter((e) => e.event === 'voice:updated').pop();
  check('câmera ligada aparece pros outros', upd?.payload?.participants?.find((x) => x.userId === ownerId)?.cameraOn === true);
  b.clear();
  a.send('voice:state', { cameraOn: false, screenSharing: true });
  await sleep(300);
  upd = b.events.filter((e) => e.event === 'voice:updated').pop();
  const me = upd?.payload?.participants?.find((x) => x.userId === ownerId);
  check('compartilhando tela aparece pros outros', me?.screenSharing === true && me?.cameraOn === false);
  b.clear();
  a.send('voice:state', { cameraOn: false, screenSharing: false });
  await sleep(300);
  upd = b.events.filter((e) => e.event === 'voice:updated').pop();
  check('desligar vídeo/tela limpa o estado', upd?.payload?.participants?.find((x) => x.userId === ownerId)?.screenSharing === false);

  a.close();
  b.close();

  // Segurança / conta
  const stats = await api('/api/profile/stats', { token: ownerToken });
  check('estatísticas reais', stats.data.servers >= 1 && stats.data.friends >= 1);

  // Foto de capa do perfil (galeria): enviar, outro ver, trocar, remover
  const capa1 = 'data:image/jpeg;base64,' + Buffer.from('capa-um').toString('base64');
  const capa2 = 'data:image/png;base64,' + Buffer.from('capa-dois').toString('base64');
  const setCapa = await api('/api/profile', {
    method: 'POST', token: ownerToken,
    body: { name: 'Matheus', handle: 'matheus', bio: 'criador', bannerUrl: capa1 },
  });
  check('salvar foto de capa', setCapa.status === 200 && setCapa.data.user?.bannerUrl === capa1, JSON.stringify(setCapa.data).slice(0,200));
  const bootCapa = await api('/api/bootstrap', { token: friendToken });
  check('outro usuário vê a capa no perfil', bootCapa.data.users?.find((u) => u.id === ownerId)?.bannerUrl === capa1);
  const trocaCapa = await api('/api/profile', {
    method: 'POST', token: ownerToken,
    body: { name: 'Matheus', handle: 'matheus', bio: 'criador', bannerUrl: capa2 },
  });
  check('trocar foto de capa', trocaCapa.status === 200 && trocaCapa.data.user?.bannerUrl === capa2);
  const semCapa = await api('/api/profile', {
    method: 'POST', token: ownerToken,
    body: { name: 'Matheus', handle: 'matheus', bio: 'criador', removeBanner: true },
  });
  check('remover foto de capa', semCapa.status === 200 && !semCapa.data.user?.bannerUrl);
  const capaInvalida = await api('/api/profile', {
    method: 'POST', token: ownerToken,
    body: { name: 'Matheus', handle: 'matheus', bio: 'criador', bannerUrl: 'javascript:alert(1)' },
  });
  check('capa inválida não entra', capaInvalida.status === 200 && !capaInvalida.data.user?.bannerUrl);
  const sessions = await api('/api/account/sessions', { token: ownerToken });
  check('sessões listadas', sessions.data.sessions?.length >= 1);
  const report = await api('/api/reports', {
    method: 'POST',
    token: friendToken,
    body: { targetUserId: ownerId, reason: 'teste de denúncia' },
  });
  check('denúncia registrada', report.status === 200);
  const block = await api(`/api/users/${ownerId}/block`, {
    method: 'POST',
    token: friendToken,
    body: { block: true },
  });
  check('bloquear funciona', block.status === 200 && block.data.blockedUserIds?.includes(ownerId));
  const unblock = await api(`/api/users/${ownerId}/block`, {
    method: 'POST',
    token: friendToken,
    body: { block: false },
  });
  check('desbloquear funciona', unblock.status === 200);

  // Editar servidor / sair / excluir
  const editSrv = await api(`/api/servers/${serverId}`, {
    method: 'PATCH',
    token: ownerToken,
    body: { name: 'Squad Teste 2', isPublic: true },
  });
  check('editar servidor', editSrv.status === 200 && editSrv.data.server?.isPublic === true);
  const leave = await api(`/api/servers/${serverId}/leave`, { method: 'POST', token: friendToken });
  check('sair do servidor', leave.status === 200);
  const del = await api(`/api/servers/${serverId}`, { method: 'DELETE', token: ownerToken });
  check('criador exclui servidor', del.status === 200);

  // ADMIN (app separado): verificado + banir/desbanir, só o criador
  const takeSeal = await api('/api/owner/verified', { method: 'POST', token: ownerToken, body: { userId: friendId, verified: false } });
  check('criador tira verificado', takeSeal.status === 200 && takeSeal.data.user?.verified === false);
  const ownSealOff = await api('/api/owner/verified', { method: 'POST', token: ownerToken, body: { userId: ownerId, verified: false } });
  check('criador tira o próprio selo pelo Admin', ownSealOff.data.user?.verified === false);
  const ownSealOn = await api('/api/owner/verified', { method: 'POST', token: ownerToken, body: { userId: ownerId, verified: true } });
  check('criador recoloca o próprio selo pelo Admin', ownSealOn.data.user?.verified === true);
  const commonBan = await api('/api/owner/ban', { method: 'POST', token: friendToken, body: { userId: ownerId } });
  check('usuário comum não bane ninguém', commonBan.status === 403);
  const commonUnban = await api('/api/owner/unban', { method: 'POST', token: friendToken, body: { userId: friendId } });
  check('usuário comum não desbane', commonUnban.status === 403);
  const selfBan = await api('/api/owner/ban', { method: 'POST', token: ownerToken, body: { userId: ownerId } });
  check('criador não bane a si mesmo', selfBan.status === 400);

  const c = new Client('amiga-ban');
  await c.connect(friendToken);
  await c.waitFor('sync:snapshot');
  c.clear();
  const ban = await api('/api/owner/ban', { method: 'POST', token: ownerToken, body: { userId: friendId, reason: 'spam no chat' } });
  check('criador bane conta com motivo', ban.status === 200 && ban.data.user?.banned === true);
  const bannedEvt = await c.waitFor('account:banned');
  check('conexão em tempo real derrubada no ban', /banida/.test(bannedEvt.error || ''));
  await sleep(300);
  check('socket fechado pelo servidor', c.ws.readyState !== 1);
  const deadSession = await api('/api/account/session', { token: friendToken });
  check('sessão revogada no ban', deadSession.status === 401 || deadSession.status === 403);
  const bannedLogin = await api('/api/account/login', { method: 'POST', body: { email: 'ana@teste.com', password: 'senha123' } });
  check('login de banido recusado com mensagem clara', bannedLogin.status === 403 && /banida/.test(bannedLogin.data.error || ''));
  const adminList = await api('/api/owner/users?q=aninha', { token: ownerToken });
  check('admin lista banido com motivo/online/data', adminList.data.users?.[0]?.banned === true && adminList.data.users?.[0]?.banReason === 'spam no chat' && adminList.data.users?.[0]?.online === false && Boolean(adminList.data.users?.[0]?.createdAt));

  const unban = await api('/api/owner/unban', { method: 'POST', token: ownerToken, body: { userId: friendId } });
  check('criador desbane conta', unban.status === 200 && unban.data.user?.banned === false);
  const relogin1 = await api('/api/account/login', { method: 'POST', body: { email: 'ana@teste.com', password: 'senha123' } });
  const relogin2 = await api('/api/account/verify', { method: 'POST', body: { challengeId: relogin1.data.challengeId, code: relogin1.data.mailCode } });
  check('desbanido consegue entrar de novo', relogin2.status === 200 && Boolean(relogin2.data.token));

  // BOTS OPCIONAIS: nenhum bot entra sozinho; só se a pessoa adicionar
  const boot2 = await api('/api/bootstrap', { token: ownerToken });
  const allServers = [...(boot2.data.servers || []), ...(boot2.data.publicServers || [])];
  check('servidores existentes sem bot forçado', allServers.length >= 3 && allServers.every((x) => (x.bots || []).length === 0), JSON.stringify(allServers.map((x) => x.bots?.length)));
  check('sem canal automático comandos-bot', allServers.every((x) => !(x.channels || []).some((c) => c.name === 'comandos-bot')));
  const srvBots = await api('/api/servers', { method: 'POST', token: ownerToken, body: { name: 'Sem Bot FC', isPublic: false } });
  check('servidor novo nasce SEM bots', srvBots.status === 200 && (srvBots.data.server?.bots || []).length === 0);
  const srvBotsId = srvBots.data.server.id;
  const srvBotsChan = srvBots.data.server.channels.find((c) => c.type === 'text');
  const addPreset = await api(`/api/servers/${srvBotsId}/bots`, { method: 'POST', token: ownerToken, body: { preset: 'games' } });
  check('dono adiciona bot pronto se quiser (Juiz)', addPreset.status === 200 && addPreset.data.bot?.name === 'Juiz' && addPreset.data.bot?.id !== 'bot_juiz');
  const addPresetDup = await api(`/api/servers/${srvBotsId}/bots`, { method: 'POST', token: ownerToken, body: { preset: 'games' } });
  check('mesmo bot pronto não duplica', addPresetDup.status === 409);
  const d = new Client('criador-bots');
  await d.connect(ownerToken);
  await d.waitFor('sync:snapshot');
  d.clear();
  d.send('message:create', { channelId: srvBotsChan.id, content: '/dado d6' });
  await sleep(700);
  const botReply = d.events.filter((e) => e.event === 'message:created').map((e) => e.payload).find((m) => m.isBot);
  check('bot adicionado de propósito responde comando', Boolean(botReply), JSON.stringify(d.events.map((e) => e.event)));
  const delPreset = await api(`/api/servers/${srvBotsId}/bots/${addPreset.data.bot.id}`, { method: 'DELETE', token: ownerToken });
  check('dono remove o bot quando não quer mais', delPreset.status === 200);
  d.clear();
  d.send('message:create', { channelId: srvBotsChan.id, content: '/dado d6' });
  await sleep(700);
  const noReply = d.events.filter((e) => e.event === 'message:created').map((e) => e.payload).filter((m) => m.isBot);
  check('sem bot no servidor, comando não gera resposta de bot', noReply.length === 0);
  d.close();
} catch (err) {
  fail++;
  console.log('FAIL  exceção: ' + (err?.stack || err));
} finally {
  server.kill('SIGTERM');
  await sleep(400);
  console.log(`\nResultado: ${pass} ok, ${fail} falhas`);
  process.exit(fail ? 1 : 0);
}
