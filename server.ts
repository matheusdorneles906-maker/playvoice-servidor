import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  AppSnapshot,
  CallInfo,
  Channel,
  ChatMessage,
  ListeningRoomState,
  GuardAction,
  MemberStatus,
  ModerationIncident,
  NotificationItem,
  PermissionKey,
  Role,
  ServerBot,
  ServerData,
  PublicServerSummary,
  SpotifyTrack,
  UserProfile,
  VoiceParticipant,
} from './shared/types.ts';
import { processBotCommand } from './server/bots.ts';
import { detectProfanity } from './server/moderation.ts';
import {
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MS,
  LOGIN_TICKET_TTL_MS,
  SESSION_TTL_MS,
  createSessionToken,
  generateRecoveryCode,
  verifyRecoveryCode,
  deleteOtpChallenge,
  getOtpChallenge,
  hashPassword,
  isValidEmail,
  normalizeEmail,
  refreshOtpChallenge,
  saveOtpChallenge,
  sha256Hex,
  verifyOtpHash,
  verifyPassword,
} from './server/auth.ts';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSpotifySession,
  extractSpotifyTrackId,
  getRedirectUri,
  getSpotifySession,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSpotifySession,
} from './server/oauthHelpers.ts';
import { createDefaultRoles, createOptionalBot, makeId, store } from './server/store.ts';

dotenv.config();

const SPOTIFY_AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_SCOPE = [
  'user-read-email',
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'streaming',
].join(' ');

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '3mb' }));
app.use(cookieParser());

// CORS: o APK roda de uma origem local segura e chama este servidor.
// Ecoa a origem (necessário p/ cookies do Spotify) sem expor nada na tela.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

interface SocketClient {
  ws: WebSocket;
  userId: string;
  voiceChannelId: string | null;
}

const clients = new Map<string, Set<SocketClient>>(); // userId -> active sockets
const voiceByChannel = new Map<string, Map<string, VoiceParticipant>>(); // channelId -> userId -> participant

function getOnlineUserIds(): string[] {
  // Quem está invisível não aparece online para os outros
  return Array.from(clients.keys()).filter((id) => {
    const u = store.state.users.find((x) => x.id === id);
    return u && u.status !== 'invisible';
  });
}

// Participantes visíveis para quem está olhando: quem está oculto
// (criador invisível) só aparece para si mesmo — imposto no servidor.
function visibleParticipants(channelId: string, viewerId?: string): VoiceParticipant[] {
  const room = voiceByChannel.get(channelId);
  if (!room) return [];
  return Array.from(room.values()).filter((x) => !x.hidden || x.userId === viewerId);
}

function getVoiceSnapshot(viewerId?: string): Record<string, VoiceParticipant[]> {
  const out: Record<string, VoiceParticipant[]> = {};
  for (const chId of voiceByChannel.keys()) {
    out[chId] = visibleParticipants(chId, viewerId);
  }
  return out;
}

// voice:updated é montado por destinatário (lista filtrada p/ cada um).
function broadcastVoiceUpdated(channelId: string): void {
  for (const socketSet of clients.values()) {
    for (const client of socketSet) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      client.ws.send(
        JSON.stringify({
          event: 'voice:updated',
          payload: { channelId, participants: visibleParticipants(channelId, client.userId) },
        }),
      );
    }
  }
}

// ---------- RS DISCORD 2.0: privacidade, acesso e sanitização ----------
const channelAccess = new Set<string>(); // `${userId}:${channelId}` liberado por senha nesta sessão do servidor
const calls = new Map<string, CallInfo & { invited: Set<string>; participants: Set<string> }>();

function isMember(srv: ServerData, userId: string): boolean {
  return srv.ownerId === userId || Boolean(srv.memberRoleIds[userId]);
}

function canAccessChannel(userId: string, srv: ServerData, ch: Channel): boolean {
  if (!isMember(srv, userId)) return false;
  if (srv.ownerId === userId || store.hasPermission(srv, userId, 'admin')) return true;
  if (ch.isPrivate && !(ch.allowedUserIds || []).includes(userId)) return false;
  if (store.state.channelPasswords[ch.id] && !channelAccess.has(`${userId}:${ch.id}`)) return false;
  return true;
}

function sanitizeChannel(ch: Channel): Channel {
  return { ...ch, hasPassword: Boolean(store.state.channelPasswords[ch.id]) };
}

function sanitizeServer(srv: ServerData): ServerData {
  return { ...srv, channels: srv.channels.map(sanitizeChannel) };
}

function sanitizeUser(u: UserProfile, viewerId?: string): UserProfile {
  const out: UserProfile = { ...u };
  if (out.status === 'invisible' && out.id !== viewerId) out.status = 'offline';
  // Ban é assunto de quem modera (criador no Admin; ADM dentro do RS Discord):
  // o povo não vê quem está banido nem o motivo
  if (!viewerId || (!isOwnerAccount(viewerId) && !isAdminAccount(viewerId))) {
    delete out.banned;
    delete out.banReason;
    delete out.bannedAt;
  }
  return out;
}

function isBannedAccount(userId: string): boolean {
  const u = store.state.users.find((x) => x.id === userId);
  return Boolean(u?.banned) && !isOwnerAccount(userId);
}

function bannedMessage(u: UserProfile): string {
  return u.banReason
    ? `Sua conta foi banida do RS Discord. Motivo: ${u.banReason}`
    : 'Sua conta foi banida do RS Discord.';
}

// Derruba na hora: avisa, tira da voz, fecha os sockets e some da presença
function disconnectUserNow(userId: string, reason: string): void {
  for (const channelId of Array.from(voiceByChannel.keys())) {
    removeFromVoice(userId, channelId);
  }
  const set = clients.get(userId);
  if (set) {
    for (const client of Array.from(set)) {
      try {
        client.ws.send(JSON.stringify({ event: 'account:banned', payload: { error: reason } }));
      } catch {}
      try {
        client.ws.close(4003, 'conta banida');
      } catch {}
    }
    clients.delete(userId);
  }
  const user = store.state.users.find((u) => u.id === userId);
  if (user) {
    user.status = 'offline';
    broadcast('presence:updated', { onlineUserIds: getOnlineUserIds(), user: sanitizeUser(user) });
    broadcast('user:updated', sanitizeUser(user));
  }
}

function publicSummary(srv: ServerData): PublicServerSummary {
  return {
    id: srv.id,
    name: srv.name,
    initials: srv.initials,
    iconUrl: srv.iconUrl,
    iconColor: srv.iconColor,
    description: srv.description,
    coverUrl: srv.coverUrl,
    memberCount: Object.keys(srv.memberRoleIds).length,
  };
}

function getSnapshot(viewerId?: string): AppSnapshot {
  const myServers = viewerId
    ? store.state.servers.filter((srv) => isMember(srv, viewerId))
    : store.state.servers;
  const messagesByChannel: Record<string, ChatMessage[]> = {};
  for (const srv of myServers) {
    for (const ch of srv.channels) {
      if (ch.type !== 'text') continue;
      messagesByChannel[ch.id] =
        viewerId && !canAccessChannel(viewerId, srv, ch)
          ? []
          : store.state.messagesByChannel[ch.id] || [];
    }
  }
  const listeningByServer: Record<string, ListeningRoomState> = {};
  for (const srv of myServers) {
    if (store.state.listeningByServer[srv.id]) {
      listeningByServer[srv.id] = store.state.listeningByServer[srv.id];
    }
  }
  return {
    servers: myServers.map(sanitizeServer),
    users: store.state.users.filter((u) => hasRealAccount(u.id)).map((u) => sanitizeUser(u, viewerId)),
    messagesByChannel,
    voiceByChannel: getVoiceSnapshot(viewerId),
    listeningByServer,
    notifications: store.state.notifications
      .filter((n) => !n.targetUserId || n.targetUserId === viewerId)
      .slice(-80),
    onlineUserIds: getOnlineUserIds(),
    friendIds: viewerId ? (store.state.friendships[viewerId] || []).filter((id) => hasRealAccount(id)) : [],
    friendRequests: viewerId
      ? store.state.friendRequests.filter(
          (r) => r.toUserId === viewerId || r.fromUserId === viewerId,
        )
      : [],
    dmThreads: viewerId
      ? store.state.dmThreads.filter((t) => t.participantIds.includes(viewerId))
      : [],
    blockedUserIds: viewerId ? store.state.blockedByUser[viewerId] || [] : [],
    publicServers: store.state.servers
      .filter((srv) => srv.isPublic && (!viewerId || !isMember(srv, viewerId)))
      .map(publicSummary),
    activity: viewerId ? store.state.activityByUser[viewerId] || [] : [],
  };
}

function broadcastToServerMembers(srv: ServerData, event: string, payload: unknown): void {
  broadcast(event, payload, (c) => isMember(srv, c.userId));
}

function broadcastServerUpdated(srv: ServerData): void {
  broadcastToServerMembers(srv, 'server:updated', sanitizeServer(srv));
}

// Anti-spam simples: janela deslizante por usuário+ação
const rateBuckets = new Map<string, number[]>();
function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now);
  rateBuckets.set(key, list);
  return list.length > max;
}

function broadcast(event: string, payload: unknown, filterFn?: (c: SocketClient) => boolean): void {
  const encoded = JSON.stringify({ event, payload });
  for (const socketSet of clients.values()) {
    for (const client of socketSet) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (filterFn && !filterFn(client)) continue;
      client.ws.send(encoded);
    }
  }
}

function sendToUser(userId: string, event: string, payload: unknown): void {
  const socketSet = clients.get(userId);
  if (!socketSet) return;
  const encoded = JSON.stringify({ event, payload });
  for (const client of socketSet) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(encoded);
    }
  }
}

function pushNotification(item: Omit<NotificationItem, 'id' | 'createdAt' | 'readBy'>): NotificationItem {
  const full: NotificationItem = {
    ...item,
    id: makeId('ntf'),
    createdAt: Date.now(),
    readBy: [],
  };
  store.state.notifications.push(full);
  if (store.state.notifications.length > 150) {
    store.state.notifications = store.state.notifications.slice(-150);
  }
  store.scheduleSave();
  if (full.targetUserId) {
    sendToUser(full.targetUserId, 'notification:created', full);
  } else if (full.serverId) {
    const srv = store.state.servers.find((x) => x.id === full.serverId);
    if (srv) broadcastToServerMembers(srv, 'notification:created', full);
    else broadcast('notification:created', full);
  } else {
    broadcast('notification:created', full);
  }
  return full;
}

// ---------- Bot Guardião: palavrão -> ocorrência + aviso ao criador ----------
function guardBotFor(srv: ServerData, channelId: string): ServerBot | undefined {
  return srv.bots.find(
    (b) =>
      b.type === 'moderation' &&
      b.enabled &&
      (!b.guardChannelIds || b.guardChannelIds.length === 0 || b.guardChannelIds.includes(channelId)),
  );
}

function recordModerationIncident(
  srv: ServerData,
  ch: Channel,
  author: UserProfile,
  content: string,
  matched: string,
  action: GuardAction,
): ModerationIncident {
  const incident: ModerationIncident = {
    id: makeId('inc'),
    serverId: srv.id,
    serverName: srv.name,
    channelId: ch.id,
    channelName: ch.name,
    userId: author.id,
    userName: author.name,
    userHandle: author.handle,
    excerpt: content.slice(0, 240),
    matched,
    action,
    createdAt: Date.now(),
  };
  store.state.moderationIncidents = [...(store.state.moderationIncidents || []), incident].slice(-300);
  store.scheduleSave();
  // Notificação de palavrão é pelo app ADMIN (pedido do criador):
  // evento em tempo real pra ele + lista de ocorrências no Admin.
  // Não entra nas notificações do app principal.
  const ownerId = store.state.ownerUserId;
  if (ownerId && ownerId !== author.id) {
    sendToUser(ownerId, 'moderation:incident', incident);
  }
  return incident;
}

function guardWarnInRoom(srv: ServerData, ch: Channel, bot: ServerBot, author: UserProfile): void {
  const warning: ChatMessage = {
    id: makeId('msg'),
    channelId: ch.id,
    serverId: srv.id,
    authorId: bot.id,
    authorName: bot.name,
    authorColor: bot.avatarColor,
    isBot: true,
    content: `🛡️ Guardião: @${author.handle}, sem palavrão na sala, por favor. A ocorrência foi registrada para o criador.`,
    createdAt: Date.now(),
    reactions: [],
  };
  const list = (store.state.messagesByChannel[ch.id] ??= []);
  list.push(warning);
  if (list.length > 250) store.state.messagesByChannel[ch.id] = list.slice(-250);
  store.scheduleSave();
  broadcast('message:created', warning, (c) => canAccessChannel(c.userId, srv, ch) || isOwnerAccount(c.userId));
}

function getOrCreateListeningRoom(serverId: string): ListeningRoomState {
  let room = store.state.listeningByServer[serverId];
  if (!room) {
    room = {
      serverId,
      currentTrack: null,
      queue: [],
      isPlaying: false,
      positionMs: 0,
      updatedAt: Date.now(),
      hostUserId: null,
    };
    store.state.listeningByServer[serverId] = room;
  }
  return room;
}

function safeColor(input: unknown, fallback = '#71717A'): string {
  if (typeof input !== 'string') return fallback;
  return /^#[0-9a-fA-F]{6}$/.test(input.trim()) ? input.trim() : fallback;
}

function safeUrl(input: unknown): string | undefined {
  if (typeof input !== 'string' || !input.trim()) return undefined;
  const trimmed = input.trim();
  if (trimmed.startsWith('/src/assets/')) return trimmed;
  if (/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed) && trimmed.length < 900000) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function cleanText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, maxLen);
}

function extractBearerToken(req: express.Request): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    return token || undefined;
  }
  return undefined;
}

function getRequestUser(req: express.Request): UserProfile | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const resolved = store.findSessionByToken(token);
  if (!resolved || isBannedAccount(resolved.user.id)) return null;
  return resolved.user;
}

function findServerAndChannel(channelId: string): { srv: ServerData; ch: Channel } | null {
  for (const srv of store.state.servers) {
    const ch = srv.channels.find((c) => c.id === channelId);
    if (ch) return { srv, ch };
  }
  return null;
}

function removeFromVoice(userId: string, channelId: string): void {
  const room = voiceByChannel.get(channelId);
  if (!room) return;
  const wasHidden = Boolean(room.get(userId)?.hidden);
  if (room.delete(userId)) {
    if (room.size === 0) voiceByChannel.delete(channelId);
    if (wasHidden) {
      // Saiu invisível: ninguém é avisado; só ele mesmo recebe a confirmação
      sendToUser(userId, 'voice:left', { channelId, userId });
      sendToUser(userId, 'voice:updated', {
        channelId,
        participants: visibleParticipants(channelId, userId),
      });
    } else {
      broadcast('voice:left', { channelId, userId });
      broadcastVoiceUpdated(channelId);
    }
  }
}


// ---------- Nomes únicos + criador/verificado (RS DISCORD 2.0) ----------
function normalizeNameKey(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}
function normalizeHandleKey(value: string): string {
  return normalizeNameKey(value).replace(/\s+/g, '');
}
// Sem copiar nome dos outros: nome de exibição E @usuário são únicos
// (sem diferenciar maiúsculas, acentos ou espaços).
function findNameClash(
  name: string,
  handle: string,
  exceptUserId?: string,
): { field: 'name' | 'handle'; user: UserProfile } | null {
  const nameKey = normalizeNameKey(name);
  const handleKey = normalizeHandleKey(handle);
  for (const u of store.state.users) {
    if (exceptUserId && u.id === exceptUserId) continue;
    if (nameKey && normalizeNameKey(u.name) === nameKey) return { field: 'name', user: u };
    if (handleKey && normalizeHandleKey(u.handle) === handleKey) return { field: 'handle', user: u };
  }
  return null;
}
// Anti-imitação: ninguém se passa pelo criador ou pela equipe
function looksLikeImpersonation(name: string, handle: string): boolean {
  const nameKey = normalizeNameKey(name);
  const handleKey = normalizeHandleKey(handle);
  const owner = store.state.ownerUserId
    ? store.state.users.find((u) => u.id === store.state.ownerUserId)
    : undefined;
  const reserved = ['playvoice', 'rs discord', 'rsdiscord', 'dono', 'criador', 'criadora', 'oficial', 'admin', 'administrador', 'equipe', 'suporte'];
  if (owner) {
    reserved.push(normalizeNameKey(owner.name), normalizeHandleKey(owner.handle));
  }
  for (const word of reserved) {
    if (!word) continue;
    if (nameKey === word || nameKey.split(' ').includes(word)) return true;
    if (handleKey === word || handleKey.startsWith(word) || handleKey.endsWith(word)) return true;
  }
  return false;
}
// Só conta de verdade aparece: perfil sem conta cadastrada (exemplo/demo)
// não entra em lista, busca, membros, amigos nem Admin.
function hasRealAccount(userId: string): boolean {
  return store.state.accounts.some((a) => a.userId === userId);
}
function isOwnerAccount(userId: string): boolean {
  return Boolean(store.state.ownerUserId) && store.state.ownerUserId === userId;
}
// ADM promovido pelo criador pelo app Admin: as opções dele (banir/
// desbanir contas comuns) ficam DENTRO do RS Discord principal, no perfil
// da pessoa. ADM NÃO entra no app Admin (só o criador usa o Admin).
// Não dá verificado, não promove ADM, não entra invisível e nunca bane
// o criador, outro ADM ou a si mesmo (imposto no servidor).
function isAdminAccount(userId: string): boolean {
  if (isOwnerAccount(userId)) return false;
  const u = store.state.users.find((x) => x.id === userId);
  return Boolean(u?.isAdmin) && hasRealAccount(userId);
}
function canModerateAccounts(userId: string): boolean {
  return isOwnerAccount(userId) || isAdminAccount(userId);
}

// ---------- Spotify OAuth 2.0 Routes ----------

async function refreshSpotifyAccessToken(sessionId: string): Promise<string | null> {
  const session = getSpotifySession(sessionId);
  if (!session) return null;
  if (session.tokenExpiresAt > Date.now()) return session.accessToken;
  if (!session.refreshToken) return null;

  const clientId = process.env['SPOTIFY_CLIENT_ID'] || '';
  const clientSecret = process.env['SPOTIFY_CLIENT_SECRET'] || '';
  if (!clientId || !clientSecret) return null;

  try {
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const resp = await fetch(SPOTIFY_TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: session.refreshToken,
      }),
    });
    const data = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!resp.ok || !data.access_token) return null;
    saveSpotifySession(
      sessionId,
      data.access_token,
      data.refresh_token || session.refreshToken,
      data.expires_in || 3600,
    );
    return data.access_token;
  } catch {
    return null;
  }
}

app.get('/api/auth/url', (_req, res) => {
  const clientId = process.env['SPOTIFY_CLIENT_ID'];
  if (!clientId) {
    res.status(400).json({
      configured: false,
      error:
        'SPOTIFY_CLIENT_ID não configurado em Settings > Secrets. Você ainda pode colar links do Spotify para ouvir juntos.',
    });
    return;
  }

  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: SPOTIFY_SCOPE,
    state,
    show_dialog: 'true',
  });
  res.json({ configured: true, url: `${SPOTIFY_AUTHORIZE_URL}?${params.toString()}` });
});

app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, error || 'Estado OAuth inválido ou expirado'));
    return;
  }

  const clientId = process.env['SPOTIFY_CLIENT_ID'] || '';
  const clientSecret = process.env['SPOTIFY_CLIENT_SECRET'] || '';
  if (!clientId || !clientSecret) {
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Credenciais do Spotify não configuradas no servidor'));
    return;
  }

  try {
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const tokenResp = await fetch(SPOTIFY_TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: getRedirectUri('/auth/callback'),
      }),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'Falha ao trocar token');
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    saveSpotifySession(
      sessionId,
      tokenData.access_token,
      tokenData.refresh_token,
      tokenData.expires_in || 3600,
    );
    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('Spotify OAuth callback error:', err);
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Não foi possível concluir a conexão com o Spotify'));
  }
});

app.get('/api/auth/status', async (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const configured = Boolean(
    process.env['SPOTIFY_CLIENT_ID'] && process.env['SPOTIFY_CLIENT_SECRET'],
  );
  const accessToken = sid ? await refreshSpotifyAccessToken(sid) : null;
  res.json({
    configured,
    connected: Boolean(accessToken),
  });
});

app.post('/api/auth/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteSpotifySession(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

// Real Spotify Web API Proxy Routes
app.get('/api/spotify/me', async (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const token = sid ? await refreshSpotifyAccessToken(sid) : null;
  if (!token) {
    res.status(401).json({ error: 'Spotify não conectado' });
    return;
  }
  try {
    const resp = await fetch('https://api.spotify.com/v1/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      res.status(resp.status).json({ error: 'Erro ao consultar perfil no Spotify' });
      return;
    }
    const profile = (await resp.json()) as {
      display_name?: string;
      id?: string;
      product?: string;
      images?: { url: string }[];
    };
    res.json({
      id: profile.id,
      displayName: profile.display_name || profile.id,
      product: profile.product || 'free',
      imageUrl: profile.images?.[0]?.url,
    });
  } catch {
    res.status(500).json({ error: 'Falha ao acessar a API do Spotify' });
  }
});

app.get('/api/spotify/search', async (req, res) => {
  const q = cleanText(req.query['q'], 120);
  if (!q) {
    res.json({ tracks: [] });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const token = sid ? await refreshSpotifyAccessToken(sid) : null;
  if (!token) {
    res.status(401).json({ error: 'Conecte sua conta Spotify para buscar no catálogo oficial.' });
    return;
  }
  try {
    const url = `https://api.spotify.com/v1/search?type=track&limit=8&q=${encodeURIComponent(q)}`;
    const resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!resp.ok) {
      res.status(resp.status).json({ error: 'Erro ao buscar faixas no Spotify' });
      return;
    }
    const data = (await resp.json()) as {
      tracks?: {
        items?: {
          id: string;
          name: string;
          uri: string;
          duration_ms: number;
          external_urls?: { spotify?: string };
          artists?: { name: string }[];
          album?: { name?: string; images?: { url: string }[] };
        }[];
      };
    };
    const tracks: SpotifyTrack[] = (data.tracks?.items || []).map((t) => ({
      id: t.id,
      title: t.name,
      artist: (t.artists || []).map((a) => a.name).join(', '),
      album: t.album?.name,
      durationMs: t.duration_ms || 180000,
      coverUrl: t.album?.images?.[1]?.url || t.album?.images?.[0]?.url,
      spotifyUrl: t.external_urls?.spotify,
      spotifyUri: t.uri,
      addedBy: 'Spotify',
    }));
    res.json({ tracks });
  } catch {
    res.status(500).json({ error: 'Falha ao buscar músicas no Spotify' });
  }
});

app.get('/api/spotify/currently-playing', async (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const token = sid ? await refreshSpotifyAccessToken(sid) : null;
  if (!token) {
    res.status(401).json({ error: 'Spotify não conectado' });
    return;
  }
  try {
    const resp = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (resp.status === 204) {
      res.json({ track: null, isPlaying: false });
      return;
    }
    if (!resp.ok) {
      res.status(resp.status).json({ error: 'Erro ao ler reprodução atual' });
      return;
    }
    const data = (await resp.json()) as {
      is_playing?: boolean;
      progress_ms?: number;
      item?: {
        id: string;
        name: string;
        uri: string;
        duration_ms: number;
        external_urls?: { spotify?: string };
        artists?: { name: string }[];
        album?: { name?: string; images?: { url: string }[] };
      };
    };
    if (!data.item) {
      res.json({ track: null, isPlaying: false });
      return;
    }
    const track: SpotifyTrack = {
      id: data.item.id,
      title: data.item.name,
      artist: (data.item.artists || []).map((a) => a.name).join(', '),
      album: data.item.album?.name,
      durationMs: data.item.duration_ms || 180000,
      coverUrl: data.item.album?.images?.[0]?.url,
      spotifyUrl: data.item.external_urls?.spotify,
      spotifyUri: data.item.uri,
      addedBy: 'Spotify ao vivo',
    };
    res.json({
      track,
      isPlaying: Boolean(data.is_playing),
      positionMs: data.progress_ms || 0,
    });
  } catch {
    res.status(500).json({ error: 'Falha ao ler faixa atual do Spotify' });
  }
});

app.post('/api/spotify/player/play', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Origem não autorizada' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const token = sid ? await refreshSpotifyAccessToken(sid) : null;
  if (!token) {
    res.status(401).json({ error: 'Spotify não conectado' });
    return;
  }
  const uri = typeof req.body?.uri === 'string' ? req.body.uri : undefined;
  try {
    const body = uri ? JSON.stringify({ uris: [uri] }) : undefined;
    const resp = await fetch('https://api.spotify.com/v1/me/player/play', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body,
    });
    if (resp.status === 204 || resp.ok) {
      res.json({ ok: true });
      return;
    }
    res.status(resp.status).json({
      error: 'Abra o app do Spotify em um dispositivo ativo (conta Premium necessária).',
    });
  } catch {
    res.status(500).json({ error: 'Erro ao iniciar reprodução no Spotify' });
  }
});

app.put('/api/spotify/player/volume', async (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const token = sid ? await refreshSpotifyAccessToken(sid) : null;
  if (!token) {
    res.status(401).json({ error: 'Spotify não conectado' });
    return;
  }
  const volume = Math.max(0, Math.min(100, Number(req.body?.volumePercent) || 0));
  try {
    const resp = await fetch(
      `https://api.spotify.com/v1/me/player/volume?volume_percent=${volume}`,
      { method: 'PUT', headers: { Authorization: `Bearer ${token}` } },
    );
    if (resp.status === 204 || resp.ok) {
      res.json({ ok: true, volumePercent: volume });
      return;
    }
    res.status(resp.status).json({ error: 'Abra o Spotify em um dispositivo ativo (Premium).' });
  } catch {
    res.status(500).json({ error: 'Erro ao ajustar o volume no Spotify' });
  }
});

// ---------- Connectivity Health Check & Account Auth Routes ----------

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    app: 'playvoice',
    version: '2.4.1',
    storage: store.storageKind,
    // Só quando o banco externo falhou (mensagem sem segredo), para
    // diagnosticar a ligação do DATABASE_URL sem abrir os logs.
    ...(store.storageError ? { storageError: store.storageError } : {}),
    serverTime: Date.now(),
  });
});


// ---------- Login com Google (OAuth 2.0, authorization code) ----------
// Chaves só no Render (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET), nunca no
// GitHub nem no APK. Sem as chaves, o botão avisa que falta ligar a chave.
const GOOGLE_STATE_COOKIE = 'rs_google_state';
// sha256(state) -> { expira, destino } — destino validado no servidor:
// 'app' volta pro RS Discord, 'admin' volta pro RS Discord Admin.
type GoogleDest = 'app' | 'admin';
const googleStates = new Map<string, { expiresAt: number; dest: GoogleDest }>();
const GOOGLE_SETUP_TTL_MS = 15 * 60 * 1000;

function googleConfig() {
  const clientId = (process.env['GOOGLE_CLIENT_ID'] || '').trim();
  const clientSecret = (process.env['GOOGLE_CLIENT_SECRET'] || '').trim();
  return {
    clientId,
    clientSecret,
    configured: Boolean(clientId && clientSecret),
    authorizeUrl: process.env['GOOGLE_AUTHORIZE_URL'] || 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: process.env['GOOGLE_TOKEN_URL'] || 'https://oauth2.googleapis.com/token',
    userinfoUrl: process.env['GOOGLE_USERINFO_URL'] || 'https://openidconnect.googleapis.com/v1/userinfo',
  };
}

function googleRedirectUri(req: express.Request): string {
  if (process.env['GOOGLE_REDIRECT_URI']) return process.env['GOOGLE_REDIRECT_URI'];
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'playvoice-ths.onrender.com');
  const proto = String(req.headers['x-forwarded-proto'] || (host.startsWith('127.0.0.1') || host.startsWith('localhost') ? 'http' : 'https'));
  return `${proto}://${host}/api/auth/google/callback`;
}

function googleReturnPage(title: string, message: string, deepLink?: string, dest: GoogleDest = 'app'): string {
  const appName = dest === 'admin' ? 'RS Discord Admin' : 'RS Discord';
  const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safe(title)} — ${appName}</title>
<style>body{font-family:system-ui,sans-serif;background:#0B0D12;color:#E6E9F0;display:flex;min-height:100dvh;align-items:center;justify-content:center;margin:0;padding:24px;text-align:center}
.card{max-width:380px}h1{font-size:24px}p{color:#8B95A7;line-height:1.5}
a{display:inline-block;margin-top:16px;background:#fff;color:#000;font-weight:700;text-decoration:none;padding:14px 22px;border-radius:14px}</style></head>
<body><div class="card"><h1>${safe(title)}</h1><p>${safe(message)}</p>
${deepLink ? `<a href="${safe(deepLink)}">Abrir o ${appName}</a>
<script>setTimeout(function(){location.href=${JSON.stringify(deepLink)}},350)</script>` : ''}
</div></body></html>`;
}

function issueLoginTicket(userId: string, accountId: string): string {
  const now = Date.now();
  const { token, tokenHash } = createSessionToken();
  store.state.loginTickets = (store.state.loginTickets || []).filter(
    (t) => !t.usedAt && t.expiresAt > now && t.userId !== userId,
  );
  store.state.loginTickets.push({
    tokenHash, userId, accountId, createdAt: now, expiresAt: now + LOGIN_TICKET_TTL_MS,
  });
  store.scheduleSave();
  return token;
}

app.get('/api/auth/google/status', (_req, res) => {
  res.json({ configured: googleConfig().configured });
});

app.get('/api/auth/google/start', (req, res) => {
  const cfg = googleConfig();
  // Destino do retorno: só 'app' (padrão) ou 'admin', validado aqui —
  // qualquer outro valor cai no app principal.
  const dest: GoogleDest = req.query['dest'] === 'admin' ? 'admin' : 'app';
  if (!cfg.configured) {
    res.status(503).send(googleReturnPage(
      'Login com Google quase pronto',
      'Falta ligar a chave do Google no servidor. Volte ao app e entre com e-mail e senha por enquanto.',
      undefined, dest,
    ));
    return;
  }
  if (rateLimited(`google-start:${req.ip}`, 30, 10 * 60 * 1000)) {
    res.status(429).send(googleReturnPage('Muitas tentativas', 'Aguarde alguns minutos e tente de novo.', undefined, dest));
    return;
  }
  const now = Date.now();
  for (const [k, v] of googleStates) if (v.expiresAt <= now) googleStates.delete(k);
  const state = crypto.randomBytes(32).toString('hex');
  googleStates.set(sha256Hex(state), { expiresAt: now + 10 * 60 * 1000, dest });
  const secure = googleRedirectUri(req).startsWith('https://');
  res.cookie(GOOGLE_STATE_COOKIE, state, {
    httpOnly: true, secure, sameSite: 'lax', path: '/api/auth/google', maxAge: 10 * 60 * 1000,
  });
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: googleRedirectUri(req),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  res.redirect(`${cfg.authorizeUrl}?${params.toString()}`);
});

app.get('/api/auth/google/callback', async (req, res) => {
  let dest: GoogleDest = 'app';
  const fail = (status: number, message: string) =>
    res.status(status).send(googleReturnPage('Não deu para entrar com o Google', message, undefined, dest));
  const cfg = googleConfig();
  if (!cfg.configured) return fail(503, 'Falta ligar a chave do Google no servidor.');
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : '';
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : '';
  const cookieState = typeof req.cookies?.[GOOGLE_STATE_COOKIE] === 'string' ? req.cookies[GOOGLE_STATE_COOKIE] : '';
  const stateEntry = state ? googleStates.get(sha256Hex(state)) : undefined;
  if (state) googleStates.delete(sha256Hex(state)); // uso único
  res.clearCookie(GOOGLE_STATE_COOKIE, { path: '/api/auth/google' });
  if (stateEntry) dest = stateEntry.dest;
  if (typeof req.query['error'] === 'string') {
    return fail(400, 'Você cancelou a entrada com o Google. Volte ao app e tente de novo quando quiser.');
  }
  if (!code || !state || !stateEntry || stateEntry.expiresAt <= Date.now() || cookieState !== state) {
    return fail(400, 'Esse link de entrada expirou ou não confere. Volte ao app e toque em Entrar com o Google de novo.');
  }
  try {
    const tokenResp = await fetch(cfg.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: googleRedirectUri(req),
        grant_type: 'authorization_code',
      }),
    });
    const tokenData = (await tokenResp.json().catch(() => ({}))) as { access_token?: string };
    if (!tokenResp.ok || !tokenData.access_token) {
      return fail(502, 'O Google não confirmou a entrada. Tente de novo em alguns instantes.');
    }
    const profileResp = await fetch(cfg.userinfoUrl, {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile = (await profileResp.json().catch(() => ({}))) as {
      sub?: string; email?: string; email_verified?: boolean | string; name?: string; picture?: string;
    };
    const email = normalizeEmail(profile.email);
    const verified = profile.email_verified === true || profile.email_verified === 'true';
    if (!profileResp.ok || !profile.sub || !isValidEmail(email) || !verified) {
      return fail(403, 'Sua conta Google precisa ter um e-mail verificado para entrar no RS Discord.');
    }
    const now = Date.now();
    let account =
      store.state.accounts.find((a) => a.googleId === profile.sub) || store.findAccountByEmail(email);
    if (account) {
      const user = store.state.users.find((u) => u.id === account!.userId);
      if (!user) return fail(500, 'Conta não encontrada. Entre com e-mail e senha.');
      if (isBannedAccount(user.id)) return fail(403, bannedMessage(user));
      // Admin é SÓ do criador: conta comum/ADM é recusada aqui no servidor
      // (sem ticket), igual ao login por e-mail/senha. Sem criador ainda,
      // a conta dele entra para reivindicar — e bloqueia pra sempre.
      if (dest === 'admin' && store.state.ownerUserId && !isOwnerAccount(user.id)) {
        return fail(403, isAdminAccount(user.id)
          ? 'Você é ADM: suas opções de banir/desbanir ficam dentro do RS Discord, no perfil da pessoa. Este app Admin é só do criador.'
          : 'Esse app Admin é só do criador do RS Discord. Sua conta não tem acesso aqui — entre pelo RS Discord.');
      }
      // Vincula sem duplicar e sem apagar senha/código de recuperação.
      account.googleId = profile.sub;
      if (!user.avatarUrl && typeof profile.picture === 'string' && profile.picture.startsWith('https://')) {
        user.avatarUrl = profile.picture.slice(0, 500);
      }
      account.lastLoginAt = now;
      const ticket = issueLoginTicket(user.id, account.id);
      store.logActivity(user.id, 'login', dest === 'admin'
        ? 'Entrou no RS Discord Admin com o Google'
        : 'Entrou no RS Discord com o Google');
      return res.send(googleReturnPage(
        `Bem-vindo, ${user.name}!`,
        dest === 'admin' ? 'Voltando para o RS Discord Admin já logado…' : 'Voltando para o RS Discord já logado…',
        dest === 'admin' ? `rsdiscordadmin://entrar?ticket=${ticket}` : `rsdiscord://entrar?ticket=${ticket}`,
        dest,
      ));
    }
    // Conta nova pelo Admin só se ainda não houver criador: ele completa
    // nome/@ no Admin, a conta nasce vinculada ao Google dele e ele
    // reivindica o criador. Com criador já reivindicado, conta nova não
    // nasce pelo Admin (cria pelo RS Discord).
    if (dest === 'admin' && store.state.ownerUserId) {
      return fail(403, 'Esse app Admin é só do criador do RS Discord. Crie sua conta ou entre pelo RS Discord.');
    }
    // Conta nova: completa nome/@ no app e recebe código de recuperação.
    const { token: setupToken, tokenHash } = createSessionToken();
    store.state.googleSetups = (store.state.googleSetups || []).filter(
      (t) => !t.usedAt && t.expiresAt > now && t.email !== email,
    );
    store.state.googleSetups.push({
      tokenHash,
      googleId: profile.sub,
      email,
      name: cleanText(profile.name, 32),
      picture: typeof profile.picture === 'string' && profile.picture.startsWith('https://')
        ? profile.picture.slice(0, 500) : undefined,
      createdAt: now,
      expiresAt: now + GOOGLE_SETUP_TTL_MS,
    });
    store.scheduleSave();
    return res.send(googleReturnPage(
      'Quase lá!',
      dest === 'admin'
        ? 'Voltando para o RS Discord Admin para escolher seu nome e seu @ de criador…'
        : 'Voltando para o RS Discord para escolher seu nome e seu @…',
      dest === 'admin'
        ? `rsdiscordadmin://entrar?googleSetup=${setupToken}`
        : `rsdiscord://entrar?googleSetup=${setupToken}`,
      dest,
    ));
  } catch {
    return fail(502, 'Sem comunicação com o Google agora. Tente de novo em alguns instantes.');
  }
});

function findGoogleSetup(token: string) {
  if (!token) return undefined;
  const entry = (store.state.googleSetups || []).find((t) => t.tokenHash === sha256Hex(token));
  if (!entry || entry.usedAt || entry.expiresAt <= Date.now()) return undefined;
  return entry;
}

app.get('/api/auth/google/setup', (req, res) => {
  const entry = findGoogleSetup(typeof req.query['token'] === 'string' ? req.query['token'] : '');
  if (!entry) {
    res.status(401).json({ error: 'Esse link do Google expirou. Toque em Entrar com o Google de novo.' });
    return;
  }
  const suggestedHandle = entry.name.toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').slice(0, 20);
  res.json({ email: entry.email, name: entry.name, picture: entry.picture, suggestedHandle });
});

app.post('/api/auth/google/complete', (req, res) => {
  if (rateLimited(`google-complete:${req.ip}`, 20, 10 * 60 * 1000)) {
    res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
    return;
  }
  const entry = findGoogleSetup(typeof req.body?.token === 'string' ? req.body.token : '');
  if (!entry) {
    res.status(401).json({ error: 'Esse link do Google expirou. Toque em Entrar com o Google de novo.' });
    return;
  }
  const name = cleanText(req.body?.name, 32);
  const rawHandle = cleanText(req.body?.handle, 24).toLowerCase().replace(/[^a-z0-9_.-]/g, '');
  if (!name || name.length < 2) {
    res.status(400).json({ error: 'Informe um nome de exibição com pelo menos 2 caracteres.' });
    return;
  }
  const handle = rawHandle || name.toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').slice(0, 20) || 'jogador';
  if (store.findAccountByEmail(entry.email) || store.state.accounts.some((a) => a.googleId === entry.googleId)) {
    res.status(409).json({ error: 'Esse e-mail já possui conta. Toque em Entrar com o Google de novo para entrar nela.' });
    return;
  }
  const clash = findNameClash(name, handle);
  if (clash) {
    res.status(409).json({
      error: clash.field === 'name'
        ? `O nome "${name}" já está em uso. Nomes são únicos no RS Discord — escolha outro.`
        : 'O @usuário já está em uso. Escolha outro @.',
    });
    return;
  }
  if (looksLikeImpersonation(name, handle)) {
    res.status(403).json({ error: 'Esse nome imita o criador ou a equipe do RS Discord. Escolha um nome só seu.' });
    return;
  }
  const now = Date.now();
  entry.usedAt = now;
  const userId = makeId('usr');
  const user: UserProfile = {
    id: userId, name, handle, avatarColor: '#3F3F46',
    ...(entry.picture ? { avatarUrl: entry.picture } : {}),
    status: 'online', activity: 'Novo no RS Discord', bio: '',
    createdAt: now, verified: false, isOwner: false,
  };
  store.state.users.push(user);
  const primary = store.state.servers[0];
  if (primary && !primary.memberRoleIds[userId] && primary.ownerId !== userId) {
    const memberRole = primary.roles.find((r) => r.name === 'Membro') || primary.roles[primary.roles.length - 1];
    primary.memberRoleIds[userId] = memberRole ? [memberRole.id] : [];
    broadcastServerUpdated(primary);
  }
  const recovery = generateRecoveryCode();
  const account = {
    id: makeId('acc'), userId, email: entry.email,
    // Sem senha conhecida: hash de um segredo aleatório (entra pelo Google
    // ou troca a senha com o código de recuperação).
    passwordHash: hashPassword(crypto.randomBytes(32).toString('hex')),
    recoveryCodeHash: recovery.codeHash,
    googleId: entry.googleId,
    createdAt: now, lastLoginAt: now,
    preferences: { lastServerId: primary?.id, lastChannelId: primary?.channels[0]?.id, soundEnabled: true },
  };
  store.state.accounts.push(account);
  broadcast('user:updated', sanitizeUser(user));
  const { token, tokenHash } = createSessionToken();
  store.state.sessions.push({
    tokenHash, userId, accountId: account.id, createdAt: now, expiresAt: now + SESSION_TTL_MS,
  });
  store.scheduleSave();
  store.logActivity(userId, 'account', 'Conta criada no RS Discord com o Google');
  res.json({
    token, user, email: account.email, preferences: account.preferences,
    recoveryCode: recovery.code,
  });
});

app.post('/api/account/register', (req, res) => {
  if (rateLimited(`auth:${req.ip}`, 20, 10 * 60 * 1000)) {
    res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
    return;
  }
  const name = cleanText(req.body?.name, 32);
  const email = normalizeEmail(req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const rawHandle = cleanText(req.body?.handle, 24)
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '');

  if (!name || name.length < 2) {
    res.status(400).json({ error: 'Informe um nome de exibição com pelo menos 2 caracteres.' });
    return;
  }
  if (!isValidEmail(email)) {
    res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
    return;
  }
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'A senha precisa ter pelo menos 6 caracteres.' });
    return;
  }
  if (store.findAccountByEmail(email)) {
    res.status(409).json({ error: 'Este e-mail já possui conta. Use a aba Entrar.' });
    return;
  }
  const clash = findNameClash(name, cleanText(req.body?.handle, 24));
  if (clash) {
    res.status(409).json({
      error:
        clash.field === 'name'
          ? `O nome "${name}" já está em uso. Nomes são únicos no RS Discord — escolha outro.`
          : `O @usuário já está em uso. Escolha outro @.`,
    });
    return;
  }
  if (looksLikeImpersonation(name, cleanText(req.body?.handle, 24))) {
    res.status(403).json({
      error: 'Esse nome imita o criador ou a equipe do RS Discord. Escolha um nome só seu.',
    });
    return;
  }

  const handle =
    rawHandle ||
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 20) ||
    'jogador';

  const avatarColor = safeColor(req.body?.avatarColor, '#3F3F46');
  const { challenge, code } = saveOtpChallenge({
    purpose: 'register',
    email,
    pendingUser: {
      name,
      handle,
      passwordHash: hashPassword(password),
      avatarColor,
    },
  });

  res.json({
    challengeId: challenge.id,
    email,
    purpose: 'register',
    expiresAt: challenge.expiresAt,
    ttlMs: OTP_TTL_MS,
    mailCode: code, // Entregue imediatamente na cartinha estilo correio do app
  });
});

app.post('/api/account/login', (req, res) => {
  if (rateLimited(`auth:${req.ip}`, 30, 10 * 60 * 1000)) {
    res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
    return;
  }
  const email = normalizeEmail(req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!isValidEmail(email) || !password) {
    res.status(400).json({ error: 'Informe e-mail e senha válidos.' });
    return;
  }

  const account = store.findAccountByEmail(email);
  if (!account || !verifyPassword(password, account.passwordHash)) {
    res.status(401).json({ error: 'E-mail ou senha incorretos.' });
    return;
  }
  const loginUser = store.state.users.find((u) => u.id === account.userId);
  if (loginUser && isBannedAccount(loginUser.id)) {
    res.status(403).json({ error: bannedMessage(loginUser), banned: true });
    return;
  }

  const { challenge, code } = saveOtpChallenge({
    purpose: 'login',
    email,
    userId: account.userId,
    accountId: account.id,
  });

  res.json({
    challengeId: challenge.id,
    email,
    purpose: 'login',
    expiresAt: challenge.expiresAt,
    ttlMs: OTP_TTL_MS,
    mailCode: code, // Entregue imediatamente na cartinha estilo correio do app
  });
});

app.post('/api/account/resend', (req, res) => {
  const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
  const result = refreshOtpChallenge(challengeId);
  if ('error' in result) {
    res.status(result.retryAfterMs ? 429 : 400).json({
      error: result.error,
      retryAfterMs: result.retryAfterMs,
    });
    return;
  }
  res.json({
    challengeId: result.challenge.id,
    email: result.challenge.email,
    expiresAt: result.challenge.expiresAt,
    mailCode: result.code,
  });
});

app.post('/api/account/verify', (req, res) => {
  const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.replace(/\D/g, '').slice(0, 4) : '';
  if (!challengeId || code.length !== 4) {
    res.status(400).json({ error: 'Digite os 4 dígitos do código recebido na cartinha.' });
    return;
  }

  const challenge = getOtpChallenge(challengeId);
  if (!challenge) {
    res.status(400).json({ error: 'Código expirado ou inválido. Solicite um novo.' });
    return;
  }
  if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
    deleteOtpChallenge(challenge.id);
    res.status(429).json({ error: 'Limite de tentativas excedido. Solicite um novo código.' });
    return;
  }
  if (!verifyOtpHash(challenge.id, code, challenge.codeHash)) {
    challenge.attempts += 1;
    const left = OTP_MAX_ATTEMPTS - challenge.attempts;
    res.status(401).json({
      error: left > 0 ? `Código incorreto. Restam ${left} tentativas.` : 'Código incorreto. Solicite um novo código.',
    });
    return;
  }

  const now = Date.now();
  let recoveryCodeToShow: string | undefined;
  let user: UserProfile | undefined;
  let account = challenge.accountId
    ? store.state.accounts.find((a) => a.id === challenge.accountId)
    : store.findAccountByEmail(challenge.email);

  if (challenge.purpose === 'register' && challenge.pendingUser) {
    if (store.findAccountByEmail(challenge.email)) {
      deleteOtpChallenge(challenge.id);
      res.status(409).json({ error: 'Este e-mail já foi cadastrado.' });
      return;
    }
    // NADA automático: conta nova nasce comum, sem criador e sem verificado.
    // O CRIADOR é reivindicado depois, pelo app RS DISCORD ADMIN, e bloqueia.
    const userId = makeId('usr');
    user = {
      id: userId,
      name: challenge.pendingUser.name,
      handle: challenge.pendingUser.handle,
      avatarColor: challenge.pendingUser.avatarColor,
      status: 'online',
      activity: 'Novo no RS Discord',
      bio: '',
      createdAt: now,
      verified: false,
      isOwner: false,
    };
    store.state.users.push(user);

    const primary = store.state.servers[0];
    if (primary && !primary.memberRoleIds[userId] && primary.ownerId !== userId) {
      const memberRole =
        primary.roles.find((r) => r.name === 'Membro') || primary.roles[primary.roles.length - 1];
      primary.memberRoleIds[userId] = memberRole ? [memberRole.id] : [];
      broadcastServerUpdated(primary);
    }

    const recovery = generateRecoveryCode();
    recoveryCodeToShow = recovery.code;
    account = {
      id: makeId('acc'),
      userId,
      email: challenge.email,
      passwordHash: challenge.pendingUser.passwordHash,
      recoveryCodeHash: recovery.codeHash,
      createdAt: now,
      lastLoginAt: now,
      preferences: {
        lastServerId: primary?.id,
        lastChannelId: primary?.channels[0]?.id,
        soundEnabled: true,
      },
    };
    store.state.accounts.push(account);
    if (user) broadcast('user:updated', sanitizeUser(user));
  } else {
    user = store.state.users.find((u) => u.id === (challenge.userId || account?.userId));
    if (account) account.lastLoginAt = now;
  }

  deleteOtpChallenge(challenge.id);

  if (user && isBannedAccount(user.id)) {
    res.status(403).json({ error: bannedMessage(user), banned: true });
    return;
  }
  if (!user || !account) {
    res.status(500).json({ error: 'Não foi possível concluir a autenticação.' });
    return;
  }

  const { token, tokenHash } = createSessionToken();
  store.state.sessions.push({
    tokenHash,
    userId: user.id,
    accountId: account.id,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
  store.scheduleSave();
  store.logActivity(
    user.id,
    challenge.purpose === 'register' ? 'account' : 'login',
    challenge.purpose === 'register' ? 'Conta criada no RS Discord' : 'Entrou no RS Discord',
  );

  res.json({
    token,
    user,
    email: account.email,
    preferences: account.preferences || {},
    ...(recoveryCodeToShow ? { recoveryCode: recoveryCodeToShow } : {}),
  });
});

app.get('/api/account/session', (req, res) => {
  const token = extractBearerToken(req);
  const resolved = store.findSessionByToken(token);
  if (!resolved) {
    res.status(401).json({ error: 'Sessão não encontrada ou expirada.' });
    return;
  }
  if (isBannedAccount(resolved.user.id)) {
    store.revokeSessionToken(token);
    res.status(403).json({ error: bannedMessage(resolved.user), banned: true });
    return;
  }
  res.json({
    token,
    user: resolved.user,
    email: resolved.account.email,
    preferences: resolved.account.preferences || {},
  });
});

app.patch('/api/account/preferences', (req, res) => {
  const user = getRequestUser(req);
  if (!user) {
    res.status(401).json({ error: 'Sessão inválida.' });
    return;
  }
  const prefs = store.updateAccountPreferences(user.id, {
    lastServerId: typeof req.body?.lastServerId === 'string' ? req.body.lastServerId : undefined,
    lastChannelId: typeof req.body?.lastChannelId === 'string' ? req.body.lastChannelId : undefined,
    soundEnabled: typeof req.body?.soundEnabled === 'boolean' ? req.body.soundEnabled : undefined,
  });
  res.json({ preferences: prefs });
});

app.post('/api/account/logout', (req, res) => {
  const token = extractBearerToken(req);
  const resolved = store.findSessionByToken(token);
  if (resolved) {
    store.revokeSessionToken(token);
  }
  res.json({ ok: true });
});

// ---------- Core Pulso REST API ----------

app.get('/api/bootstrap', (req, res) => {
  const user = getRequestUser(req);
  if (!user) {
    res.status(401).json({ error: 'Faça login para carregar seus dados.' });
    return;
  }
  res.json(getSnapshot(user.id));
});

// Sessões da conta (segurança): listar e encerrar as outras
app.get('/api/account/sessions', (req, res) => {
  const token = extractBearerToken(req);
  const resolved = store.findSessionByToken(token);
  if (!resolved) {
    res.status(401).json({ error: 'Sessão inválida.' });
    return;
  }
  const currentHash = token ? sha256Hex(token) : '';
  res.json({
    sessions: store.state.sessions
      .filter((x) => x.userId === resolved.user.id)
      .map((x) => ({
        createdAt: x.createdAt,
        expiresAt: x.expiresAt,
        current: x.tokenHash === currentHash,
      })),
  });
});

app.post('/api/account/sessions/revoke-others', (req, res) => {
  const token = extractBearerToken(req);
  const resolved = store.findSessionByToken(token);
  if (!resolved || !token) {
    res.status(401).json({ error: 'Sessão inválida.' });
    return;
  }
  const currentHash = sha256Hex(token);
  const before = store.state.sessions.length;
  store.state.sessions = store.state.sessions.filter(
    (x) => x.userId !== resolved.user.id || x.tokenHash === currentHash,
  );
  store.scheduleSave();
  store.logActivity(resolved.user.id, 'security', 'Encerrou as outras sessões');
  res.json({ ok: true, revoked: before - store.state.sessions.length });
});

app.post('/api/account/password', (req, res) => {
  const user = getRequestUser(req);
  const account = user ? store.findAccountByUserId(user.id) : undefined;
  if (!user || !account) {
    res.status(401).json({ error: 'Sessão inválida.' });
    return;
  }
  const current = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const next = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (!verifyPassword(current, account.passwordHash)) {
    res.status(401).json({ error: 'Senha atual incorreta.' });
    return;
  }
  if (next.length < 6 || next.length > 128) {
    res.status(400).json({ error: 'A nova senha precisa ter pelo menos 6 caracteres.' });
    return;
  }
  account.passwordHash = hashPassword(next);
  store.scheduleSave();
  store.logActivity(user.id, 'security', 'Senha alterada');
  res.json({ ok: true });
});

// Código de recuperação: ver se já tem um (sem mostrar o código)
app.get('/api/account/recovery-code', (req, res) => {
  const user = getRequestUser(req);
  const account = user ? store.findAccountByUserId(user.id) : undefined;
  if (!user || !account) {
    res.status(401).json({ error: 'Sessão inválida.' });
    return;
  }
  res.json({ hasRecoveryCode: Boolean(account.recoveryCodeHash) });
});

// Logado, gerar código novo (confirma a senha; invalida o antigo)
app.post('/api/account/recovery-code', (req, res) => {
  const user = getRequestUser(req);
  const account = user ? store.findAccountByUserId(user.id) : undefined;
  if (!user || !account) {
    res.status(401).json({ error: 'Sessão inválida.' });
    return;
  }
  if (rateLimited(`recovery-new:${user.id}`, 10, 60 * 60 * 1000)) {
    res.status(429).json({ error: 'Muitas tentativas. Aguarde um pouco.' });
    return;
  }
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!verifyPassword(password, account.passwordHash)) {
    res.status(401).json({ error: 'Senha incorreta. Confirme sua senha para gerar o código.' });
    return;
  }
  const recovery = generateRecoveryCode();
  account.recoveryCodeHash = recovery.codeHash;
  store.scheduleSave();
  store.logActivity(user.id, 'security', 'Gerou um novo código de recuperação');
  res.json({ ok: true, recoveryCode: recovery.code });
});

// Esqueci minha senha: e-mail + código de recuperação guardado + nova senha.
// Sem e-mail real no sistema — não fingimos envio de e-mail.
app.post('/api/account/recover-password', (req, res) => {
  const email = normalizeEmail(req.body?.email);
  if (
    rateLimited(`recover:${req.ip}`, 15, 15 * 60 * 1000) ||
    rateLimited(`recover:${req.ip}:${email}`, 5, 15 * 60 * 1000)
  ) {
    res.status(429).json({ error: 'Muitas tentativas de recuperação. Aguarde alguns minutos e tente de novo.' });
    return;
  }
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (!isValidEmail(email) || !req.body?.recoveryCode) {
    res.status(400).json({ error: 'Informe seu e-mail e o código de recuperação que você guardou.' });
    return;
  }
  if (newPassword.length < 6 || newPassword.length > 128) {
    res.status(400).json({ error: 'A nova senha precisa ter pelo menos 6 caracteres.' });
    return;
  }
  const account = store.findAccountByEmail(email);
  // Erro genérico: não revela se foi o e-mail ou o código que não conferiu
  if (!account || !verifyRecoveryCode(req.body.recoveryCode, account.recoveryCodeHash)) {
    res.status(401).json({
      error: 'E-mail ou código de recuperação não confere. Confira os dois e tente de novo.',
    });
    return;
  }
  const user = store.state.users.find((u) => u.id === account.userId);
  if (user && isBannedAccount(user.id)) {
    res.status(403).json({ error: bannedMessage(user), banned: true });
    return;
  }
  // Código de uso único: troca a senha e já gera um código novo
  const recovery = generateRecoveryCode();
  account.passwordHash = hashPassword(newPassword);
  account.recoveryCodeHash = recovery.codeHash;
  // Revoga todas as sessões antigas e derruba conexões abertas
  store.state.sessions = store.state.sessions.filter((x) => x.userId !== account.userId);
  const socketSet = clients.get(account.userId);
  if (socketSet) {
    for (const client of Array.from(socketSet)) {
      try { client.ws.close(4001, 'senha recuperada'); } catch {}
    }
    clients.delete(account.userId);
  }
  store.scheduleSave();
  store.logActivity(account.userId, 'security', 'Senha recuperada com código de recuperação');
  res.json({ ok: true, recoveryCode: recovery.code });
});

// Estatísticas reais de participação + histórico
app.get('/api/profile/stats', (req, res) => {
  const user = getRequestUser(req);
  if (!user) {
    res.status(401).json({ error: 'Sessão inválida.' });
    return;
  }
  const account = store.findAccountByUserId(user.id);
  let messages = 0;
  for (const list of Object.values(store.state.messagesByChannel)) {
    messages += list.filter((m) => m.authorId === user.id).length;
  }
  for (const t of store.state.dmThreads) {
    messages += t.messages.filter((m) => m.authorId === user.id).length;
  }
  res.json({
    joinedAt: user.createdAt || account?.createdAt || null,
    servers: store.state.servers.filter((srv) => isMember(srv, user.id)).length,
    friends: (store.state.friendships[user.id] || []).length,
    messages,
    activity: store.state.activityByUser[user.id] || [],
  });
});

app.post('/api/profile', (req, res) => {
  const user = getRequestUser(req);
  if (!user) {
    res.status(401).json({ error: 'Faça login para atualizar seu perfil.' });
    return;
  }
  const name = cleanText(req.body?.name, 32);
  if (!name) {
    res.status(400).json({ error: 'Informe um nome de exibição válido.' });
    return;
  }
  const handle =
    cleanText(req.body?.handle, 24)
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '') || user.handle;
  const avatarColor = safeColor(req.body?.avatarColor, user.avatarColor);
  const avatarUrl = safeUrl(req.body?.avatarUrl);
  const bannerUrl = safeUrl(req.body?.bannerUrl);
  // Status/atividade são presença interna: só mudam se vierem no corpo
  // (a tela de perfil limpa não envia mais esses campos).
  const status: MemberStatus = ['online', 'playing', 'idle', 'dnd', 'offline', 'invisible'].includes(
    req.body?.status,
  )
    ? req.body.status
    : user.status;
  const activity =
    typeof req.body?.activity === 'string'
      ? cleanText(req.body.activity, 60) || undefined
      : user.activity;

  // Nome e @usuário únicos (sem copiar nome dos outros)
  const clash = findNameClash(name, handle, user.id);
  if (clash) {
    res.status(409).json({
      error:
        clash.field === 'name'
          ? `O nome "${name}" já está em uso. Nomes são únicos no RS Discord — escolha outro.`
          : 'Esse @usuário já está em uso. Escolha outro @.',
    });
    return;
  }
  if (!isOwnerAccount(user.id) && looksLikeImpersonation(name, handle)) {
    res.status(403).json({
      error: 'Esse nome imita o criador ou a equipe do RS Discord. Escolha um nome só seu.',
    });
    return;
  }
  user.name = name;
  user.handle = handle;
  user.avatarColor = avatarColor;
  if (req.body?.removeAvatar) user.avatarUrl = undefined;
  else if (avatarUrl) user.avatarUrl = avatarUrl;
  if (req.body?.removeBanner) user.bannerUrl = undefined;
  else if (bannerUrl) user.bannerUrl = bannerUrl;
  user.status = status;
  user.activity = activity;
  if (typeof req.body?.bio === 'string') user.bio = cleanText(req.body.bio, 180);
  if (typeof req.body?.bannerColor === 'string') {
    user.bannerColor = safeColor(req.body.bannerColor, user.bannerColor || '#52525B');
  }
  if (!user.createdAt) {
    user.createdAt = store.findAccountByUserId(user.id)?.createdAt || Date.now();
  }

  store.scheduleSave();
  broadcast('user:updated', sanitizeUser(user));
  sendToUser(user.id, 'user:updated', user);
  broadcast('presence:updated', { onlineUserIds: getOnlineUserIds(), user: sanitizeUser(user) });
  res.json({ user });
});

app.post('/api/servers', (req, res) => {
  const user = getRequestUser(req);
  if (!user) {
    res.status(401).json({ error: 'Sessão de usuário não identificada.' });
    return;
  }
  const name = cleanText(req.body?.name, 48);
  if (!name) {
    res.status(400).json({ error: 'Informe um nome para o servidor.' });
    return;
  }
  const id = makeId('srv');
  const roles = createDefaultRoles();
  const initials = name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  const generalCh: Channel = {
    id: makeId('ch'),
    serverId: id,
    name: 'geral',
    type: 'text',
    category: 'Canais de Texto',
    topic: `Chat principal de ${name}`,
    position: 0,
  };
  const voiceCh: Channel = {
    id: makeId('ch'),
    serverId: id,
    name: 'Voz Geral',
    type: 'voice',
    category: 'Canais de Voz',
    topic: 'Chamada de voz WebRTC.',
    position: 0,
    userLimit: 10,
  };

  const srv: ServerData = {
    id,
    name,
    initials: initials || 'SV',
    iconColor: safeColor(req.body?.iconColor, '#71717A'),
    iconUrl: safeUrl(req.body?.iconUrl),
    coverUrl: safeUrl(req.body?.coverUrl),
    isPublic: Boolean(req.body?.isPublic),
    bannedUserIds: [],
    description: cleanText(req.body?.description, 160) || undefined,
    ownerId: user.id,
    createdAt: Date.now(),
    roles,
    channels: [generalCh, voiceCh],
    bots: [], // servidor novo nasce SEM bot; só entra se o dono adicionar
    memberRoleIds: {
      [user.id]: [roles[0].id],
    },
    invites: [
      {
        code: crypto.randomBytes(3).toString('hex').toUpperCase(),
        serverId: id,
        createdBy: user.id,
        createdAt: Date.now(),
        uses: 0,
      },
    ],
  };

  store.state.servers.push(srv);
  store.state.messagesByChannel[generalCh.id] = [
    {
      id: makeId('msg'),
      channelId: generalCh.id,
      serverId: id,
      authorId: user.id,
      authorName: user.name,
      authorColor: user.avatarColor,
      content: `Servidor **${name}** criado por ${user.name}. Convide amigos usando o código \`${srv.invites[0].code}\`.`,
      createdAt: Date.now(),
      reactions: [],
    },
  ];
  store.state.listeningByServer[id] = {
    serverId: id,
    currentTrack: null,
    queue: [],
    isPlaying: false,
    positionMs: 0,
    updatedAt: Date.now(),
    hostUserId: null,
  };
  store.scheduleSave();
  store.logActivity(user.id, 'server', `Criou o servidor ${name}`);
  sendToUser(user.id, 'server:created', sanitizeServer(srv));
  sendToUser(user.id, 'messages:seeded', {
    channelId: generalCh.id,
    messages: store.state.messagesByChannel[generalCh.id],
  });
  res.json({ server: sanitizeServer(srv) });
});

app.post('/api/servers/join', (req, res) => {
  const user = getRequestUser(req);
  if (!user) {
    res.status(401).json({ error: 'Sessão de usuário não identificada.' });
    return;
  }
  const code = cleanText(req.body?.code, 20).toUpperCase();
  const srv = store.state.servers.find((s) => s.invites.some((inv) => inv.code.toUpperCase() === code));
  if (!srv) {
    res.status(404).json({ error: 'Código de convite não encontrado.' });
    return;
  }
  if ((srv.bannedUserIds || []).includes(user.id)) {
    res.status(403).json({ error: 'Você foi removido deste servidor.' });
    return;
  }
  const invite = srv.invites.find((inv) => inv.code.toUpperCase() === code);
  if (invite) invite.uses += 1;
  if (!srv.memberRoleIds[user.id]) {
    const defaultRole = srv.roles.find((r) => r.name === 'Membro') || srv.roles[srv.roles.length - 1];
    srv.memberRoleIds[user.id] = defaultRole ? [defaultRole.id] : [];
  }
  store.scheduleSave();
  store.logActivity(user.id, 'server', `Entrou no servidor ${srv.name}`);
  broadcastServerUpdated(srv);
  sendToUser(user.id, 'sync:snapshot', getSnapshot(user.id));
  pushNotification({
    serverId: srv.id,
    kind: 'server',
    title: `Novo membro em ${srv.name}`,
    body: `${user.name} entrou pelo convite ${code}.`,
  });
  res.json({ server: sanitizeServer(srv) });
});

app.post('/api/servers/:serverId/invites', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((s) => s.id === req.params.serverId);
  if (!user || !srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  if (!store.hasPermission(srv, user.id, 'create_invites')) {
    res.status(403).json({ error: 'Seu cargo não tem permissão para criar convites.' });
    return;
  }
  const invite = {
    code: crypto.randomBytes(3).toString('hex').toUpperCase(),
    serverId: srv.id,
    createdBy: user.id,
    createdAt: Date.now(),
    uses: 0,
  };
  srv.invites.push(invite);
  store.scheduleSave();
  broadcastServerUpdated(srv);
  res.json({ invite });
});

app.post('/api/servers/:serverId/channels', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((s) => s.id === req.params.serverId);
  if (!user || !srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  if (!store.hasPermission(srv, user.id, 'manage_channels')) {
    res.status(403).json({ error: 'Seu cargo não tem permissão para gerenciar canais.' });
    return;
  }
  const type = req.body?.type === 'voice' ? 'voice' : 'text';
  const rawName = cleanText(req.body?.name, 40);
  if (!rawName) {
    res.status(400).json({ error: 'Informe um nome para o canal.' });
    return;
  }
  const name =
    type === 'text'
      ? rawName
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-|-$/g, '') || 'novo-canal'
      : rawName;

  const ch: Channel = {
    id: makeId('ch'),
    serverId: srv.id,
    name,
    type,
    category: type === 'voice' ? 'Canais de Voz' : 'Canais de Texto',
    topic: cleanText(req.body?.topic, 140) || undefined,
    position: srv.channels.filter((c) => c.type === type).length,
    userLimit: Math.min(99, Math.max(0, Number(req.body?.userLimit) || 0)) || undefined,
    isPrivate: Boolean(req.body?.isPrivate),
    allowedUserIds: Array.isArray(req.body?.allowedUserIds)
      ? req.body.allowedUserIds.filter((x: unknown) => typeof x === 'string').slice(0, 50)
      : [user.id],
  };
  const channelPassword = cleanText(req.body?.password, 64);
  if (channelPassword) {
    store.state.channelPasswords[ch.id] = sha256Hex(`${ch.id}:${channelPassword}`);
    channelAccess.add(`${user.id}:${ch.id}`);
  }
  srv.channels.push(ch);
  if (type === 'text') store.state.messagesByChannel[ch.id] = [];
  store.scheduleSave();
  broadcastServerUpdated(srv);
  res.json({ channel: sanitizeChannel(ch) });
});

app.delete('/api/servers/:serverId/channels/:channelId', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((s) => s.id === req.params.serverId);
  if (!user || !srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  if (!store.hasPermission(srv, user.id, 'manage_channels')) {
    res.status(403).json({ error: 'Seu cargo não tem permissão para excluir canais.' });
    return;
  }
  if (srv.channels.length <= 1) {
    res.status(400).json({ error: 'O servidor precisa manter pelo menos um canal.' });
    return;
  }
  srv.channels = srv.channels.filter((c) => c.id !== req.params.channelId);
  delete store.state.messagesByChannel[req.params.channelId];
  voiceByChannel.delete(req.params.channelId);
  store.scheduleSave();
  broadcastServerUpdated(srv);
  res.json({ ok: true });
});

app.post('/api/servers/:serverId/roles', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((s) => s.id === req.params.serverId);
  if (!user || !srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  if (!store.hasPermission(srv, user.id, 'manage_roles')) {
    res.status(403).json({ error: 'Seu cargo não tem permissão para gerenciar cargos.' });
    return;
  }
  const name = cleanText(req.body?.name, 32);
  if (!name) {
    res.status(400).json({ error: 'Informe um nome para o cargo.' });
    return;
  }
  const allowedPerms: PermissionKey[] = [
    'admin',
    'manage_channels',
    'manage_roles',
    'manage_bots',
    'send_messages',
    'connect_voice',
    'mute_members',
    'pin_messages',
    'create_invites',
  ];
  const permissions: PermissionKey[] = Array.isArray(req.body?.permissions)
    ? req.body.permissions.filter((p: unknown): p is PermissionKey =>
        typeof p === 'string' && allowedPerms.includes(p as PermissionKey),
      )
    : ['send_messages', 'connect_voice'];

  const role: Role = {
    id: makeId('role'),
    name,
    color: safeColor(req.body?.color, '#71717A'),
    position: Math.min(95, Math.max(1, Number(req.body?.position) || 40)),
    hoist: Boolean(req.body?.hoist ?? true),
    permissions,
  };
  srv.roles.push(role);
  store.scheduleSave();
  broadcastServerUpdated(srv);
  res.json({ role });
});

app.patch('/api/servers/:serverId/roles/:roleId', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((s) => s.id === req.params.serverId);
  if (!user || !srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  if (!store.hasPermission(srv, user.id, 'manage_roles')) {
    res.status(403).json({ error: 'Seu cargo não tem permissão para editar cargos.' });
    return;
  }
  const role = srv.roles.find((r) => r.id === req.params.roleId);
  if (!role) {
    res.status(404).json({ error: 'Cargo não encontrado.' });
    return;
  }
  if (typeof req.body?.name === 'string' && req.body.name.trim()) {
    role.name = cleanText(req.body.name, 32);
  }
  if (typeof req.body?.color === 'string') {
    role.color = safeColor(req.body.color, role.color);
  }
  if (typeof req.body?.hoist === 'boolean') {
    role.hoist = req.body.hoist;
  }
  if (Array.isArray(req.body?.permissions)) {
    const allowedPerms: PermissionKey[] = [
      'admin',
      'manage_channels',
      'manage_roles',
      'manage_bots',
      'send_messages',
      'connect_voice',
      'mute_members',
      'pin_messages',
      'create_invites',
    ];
    role.permissions = req.body.permissions.filter((p: unknown): p is PermissionKey =>
      typeof p === 'string' && allowedPerms.includes(p as PermissionKey),
    );
  }
  store.scheduleSave();
  broadcastServerUpdated(srv);
  res.json({ role });
});

app.delete('/api/servers/:serverId/roles/:roleId', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((s) => s.id === req.params.serverId);
  if (!user || !srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  if (!store.hasPermission(srv, user.id, 'manage_roles')) {
    res.status(403).json({ error: 'Sem permissão para excluir cargos.' });
    return;
  }
  srv.roles = srv.roles.filter((r) => r.id !== req.params.roleId);
  for (const uid of Object.keys(srv.memberRoleIds)) {
    srv.memberRoleIds[uid] = (srv.memberRoleIds[uid] || []).filter((id) => id !== req.params.roleId);
  }
  store.scheduleSave();
  broadcastServerUpdated(srv);
  res.json({ ok: true });
});

app.post('/api/servers/:serverId/members/:memberId/roles', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((s) => s.id === req.params.serverId);
  if (!user || !srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  if (!store.hasPermission(srv, user.id, 'manage_roles')) {
    res.status(403).json({ error: 'Seu cargo não tem permissão para alterar cargos de membros.' });
    return;
  }
  const roleId = typeof req.body?.roleId === 'string' ? req.body.roleId : '';
  const assign = Boolean(req.body?.assign);
  if (!srv.roles.some((r) => r.id === roleId)) {
    res.status(404).json({ error: 'Cargo inválido.' });
    return;
  }
  const current = new Set(srv.memberRoleIds[req.params.memberId] || []);
  if (assign) current.add(roleId);
  else current.delete(roleId);
  srv.memberRoleIds[req.params.memberId] = Array.from(current);
  store.scheduleSave();
  broadcastServerUpdated(srv);
  const roleName = srv.roles.find((r) => r.id === roleId)?.name || 'cargo';
  const targetUser = store.state.users.find((u) => u.id === req.params.memberId);
  if (targetUser && assign) {
    pushNotification({
      targetUserId: targetUser.id,
      serverId: srv.id,
      kind: 'role',
      title: `Novo cargo em ${srv.name}`,
      body: `${user.name} atribuiu o cargo "${roleName}" a você.`,
    });
  }
  res.json({ ok: true, roleIds: srv.memberRoleIds[req.params.memberId] });
});

app.post('/api/servers/:serverId/bots', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((s) => s.id === req.params.serverId);
  if (!user || !srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  if (!store.hasPermission(srv, user.id, 'manage_bots')) {
    res.status(403).json({ error: 'Seu cargo não tem permissão para gerenciar bots.' });
    return;
  }
  // Bot pronto (DJ/Juiz/Guardião) só entra se a pessoa adicionar de propósito
  const presetType = cleanText(req.body?.preset, 20);
  if (presetType) {
    const preset = createOptionalBot(presetType as ServerBot['type']);
    if (!preset) {
      res.status(400).json({ error: 'Bot não encontrado no catálogo.' });
      return;
    }
    if (srv.bots.some((b) => b.type === preset.type)) {
      res.status(409).json({ error: `O bot ${preset.name} já está neste servidor.` });
      return;
    }
    srv.bots.push(preset);
    store.scheduleSave();
    broadcastServerUpdated(srv);
    res.json({ bot: preset });
    return;
  }
  const name = cleanText(req.body?.name, 28);
  const commandName = cleanText(req.body?.commandName, 20)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const responseTemplate = cleanText(req.body?.responseTemplate, 300);
  if (!name || !commandName) {
    res.status(400).json({ error: 'Informe o nome do bot e pelo menos um comando.' });
    return;
  }
  const bot: ServerBot = {
    id: makeId('bot'),
    name,
    prefix: cleanText(req.body?.prefix, 1) || '/',
    description: cleanText(req.body?.description, 120) || 'Bot personalizado do servidor.',
    avatarColor: safeColor(req.body?.avatarColor, '#22C55E'),
    enabled: true,
    type: 'custom',
    commands: [
      {
        name: commandName,
        description: cleanText(req.body?.commandDescription, 80) || 'Comando personalizado',
        responseTemplate:
          responseTemplate || 'Olá {usuario}! Comando executado em {servidor}.',
      },
    ],
  };
  srv.bots.push(bot);
  store.scheduleSave();
  broadcastServerUpdated(srv);
  res.json({ bot });
});

app.patch('/api/servers/:serverId/bots/:botId', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((s) => s.id === req.params.serverId);
  if (!user || !srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  if (!store.hasPermission(srv, user.id, 'manage_bots')) {
    res.status(403).json({ error: 'Seu cargo não tem permissão para gerenciar bots.' });
    return;
  }
  const bot = srv.bots.find((b) => b.id === req.params.botId);
  if (!bot) {
    res.status(404).json({ error: 'Bot não encontrado.' });
    return;
  }
  if (typeof req.body?.enabled === 'boolean') {
    bot.enabled = req.body.enabled;
  }
  if (bot.type === 'moderation') {
    const actions: GuardAction[] = ['delete_warn', 'warn', 'delete', 'record'];
    if (actions.includes(req.body?.guardAction)) bot.guardAction = req.body.guardAction;
    if (Array.isArray(req.body?.guardChannelIds)) {
      bot.guardChannelIds = req.body.guardChannelIds
        .filter((x: unknown) => typeof x === 'string')
        .slice(0, 100);
    }
  }
  if (req.body?.addCommand && typeof req.body.addCommand.name === 'string') {
    const cmdName = cleanText(req.body.addCommand.name, 20)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    if (cmdName) {
      bot.commands.push({
        name: cmdName,
        description: cleanText(req.body.addCommand.description, 80) || 'Comando personalizado',
        responseTemplate:
          cleanText(req.body.addCommand.responseTemplate, 300) ||
          'Comando executado por {usuario}!',
      });
    }
  }
  store.scheduleSave();
  broadcastServerUpdated(srv);
  res.json({ bot });
});

app.delete('/api/servers/:serverId/bots/:botId', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((s) => s.id === req.params.serverId);
  if (!user || !srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  if (!store.hasPermission(srv, user.id, 'manage_bots')) {
    res.status(403).json({ error: 'Sem permissão para remover bots.' });
    return;
  }
  srv.bots = srv.bots.filter((b) => b.id !== req.params.botId);
  store.scheduleSave();
  broadcastServerUpdated(srv);
  res.json({ ok: true });
});


// ---------- RS DISCORD 2.0: servidores, canais, amigos, segurança ----------
app.post('/api/servers/join-public', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((x) => x.id === req.body?.serverId);
  if (!user || !srv || !srv.isPublic) {
    res.status(404).json({ error: 'Servidor público não encontrado.' });
    return;
  }
  if ((srv.bannedUserIds || []).includes(user.id)) {
    res.status(403).json({ error: 'Você foi removido deste servidor.' });
    return;
  }
  if (!srv.memberRoleIds[user.id]) {
    const role = srv.roles.find((r) => r.name === 'Membro') || srv.roles[srv.roles.length - 1];
    srv.memberRoleIds[user.id] = role ? [role.id] : [];
  }
  store.scheduleSave();
  store.logActivity(user.id, 'server', `Entrou no servidor público ${srv.name}`);
  broadcastServerUpdated(srv);
  sendToUser(user.id, 'sync:snapshot', getSnapshot(user.id));
  pushNotification({
    serverId: srv.id,
    kind: 'server',
    title: `Novo membro em ${srv.name}`,
    body: `${user.name} entrou no servidor público.`,
  });
  res.json({ server: sanitizeServer(srv) });
});

app.patch('/api/servers/:serverId', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((x) => x.id === req.params.serverId);
  if (!user || !srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  if (srv.ownerId !== user.id && !store.hasPermission(srv, user.id, 'admin')) {
    res.status(403).json({ error: 'Só o criador ou um administrador pode editar o servidor.' });
    return;
  }
  if (typeof req.body?.name === 'string' && req.body.name.trim()) {
    srv.name = cleanText(req.body.name, 48);
    srv.initials =
      srv.name.split(/\s+/).map((w) => w[0]).join('').toUpperCase().slice(0, 2) || srv.initials;
  }
  if (typeof req.body?.description === 'string') {
    srv.description = cleanText(req.body.description, 160) || undefined;
  }
  if (typeof req.body?.iconColor === 'string') srv.iconColor = safeColor(req.body.iconColor, srv.iconColor);
  if (req.body?.removeIcon) srv.iconUrl = undefined;
  else if (req.body?.iconUrl) srv.iconUrl = safeUrl(req.body.iconUrl);
  if (req.body?.removeCover) srv.coverUrl = undefined;
  else if (req.body?.coverUrl) srv.coverUrl = safeUrl(req.body.coverUrl);
  if (typeof req.body?.isPublic === 'boolean') srv.isPublic = req.body.isPublic;
  store.scheduleSave();
  broadcastServerUpdated(srv);
  res.json({ server: sanitizeServer(srv) });
});

app.delete('/api/servers/:serverId', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((x) => x.id === req.params.serverId);
  if (!user || !srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  if (srv.ownerId !== user.id) {
    res.status(403).json({ error: 'Só o criador pode excluir o servidor.' });
    return;
  }
  const memberIds = Object.keys(srv.memberRoleIds);
  for (const ch of srv.channels) {
    delete store.state.messagesByChannel[ch.id];
    delete store.state.channelPasswords[ch.id];
    voiceByChannel.delete(ch.id);
  }
  delete store.state.listeningByServer[srv.id];
  store.state.servers = store.state.servers.filter((x) => x.id !== srv.id);
  store.scheduleSave();
  store.logActivity(user.id, 'server', `Excluiu o servidor ${srv.name}`);
  for (const mid of memberIds) sendToUser(mid, 'server:deleted', { serverId: srv.id });
  res.json({ ok: true });
});

app.post('/api/servers/:serverId/leave', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((x) => x.id === req.params.serverId);
  if (!user || !srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  if (srv.ownerId === user.id) {
    res.status(400).json({ error: 'O criador não pode sair: exclua o servidor ou continue nele.' });
    return;
  }
  delete srv.memberRoleIds[user.id];
  store.scheduleSave();
  store.logActivity(user.id, 'server', `Saiu do servidor ${srv.name}`);
  broadcastServerUpdated(srv);
  sendToUser(user.id, 'server:deleted', { serverId: srv.id });
  res.json({ ok: true });
});

app.post('/api/servers/:serverId/kick', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((x) => x.id === req.params.serverId);
  const memberId = typeof req.body?.memberId === 'string' ? req.body.memberId : '';
  if (!user || !srv || !memberId) {
    res.status(404).json({ error: 'Servidor ou membro não encontrado.' });
    return;
  }
  if (srv.ownerId !== user.id && !store.hasPermission(srv, user.id, 'admin')) {
    res.status(403).json({ error: 'Só o criador ou um administrador pode remover membros.' });
    return;
  }
  if (memberId === srv.ownerId || memberId === user.id) {
    res.status(400).json({ error: 'Esse membro não pode ser removido.' });
    return;
  }
  delete srv.memberRoleIds[memberId];
  if (req.body?.ban) {
    srv.bannedUserIds = Array.from(new Set([...(srv.bannedUserIds || []), memberId]));
  }
  store.scheduleSave();
  broadcastServerUpdated(srv);
  sendToUser(memberId, 'server:deleted', { serverId: srv.id });
  pushNotification({
    targetUserId: memberId,
    kind: 'server',
    title: `Você saiu de ${srv.name}`,
    body: `${user.name} removeu você do servidor.`,
  });
  res.json({ ok: true });
});

app.patch('/api/servers/:serverId/channels/:channelId', (req, res) => {
  const user = getRequestUser(req);
  const srv = store.state.servers.find((x) => x.id === req.params.serverId);
  const ch = srv?.channels.find((c) => c.id === req.params.channelId);
  if (!user || !srv || !ch) {
    res.status(404).json({ error: 'Canal não encontrado.' });
    return;
  }
  if (!store.hasPermission(srv, user.id, 'manage_channels')) {
    res.status(403).json({ error: 'Sem permissão para editar canais.' });
    return;
  }
  if (typeof req.body?.name === 'string' && req.body.name.trim()) {
    ch.name = cleanText(req.body.name, 40);
  }
  if (typeof req.body?.topic === 'string') ch.topic = cleanText(req.body.topic, 140) || undefined;
  if (req.body?.userLimit !== undefined) {
    ch.userLimit = Math.min(99, Math.max(0, Number(req.body.userLimit) || 0)) || undefined;
  }
  if (typeof req.body?.isPrivate === 'boolean') ch.isPrivate = req.body.isPrivate;
  if (Array.isArray(req.body?.allowedUserIds)) {
    ch.allowedUserIds = req.body.allowedUserIds
      .filter((x: unknown) => typeof x === 'string')
      .slice(0, 50);
  }
  if (req.body?.removePassword) {
    delete store.state.channelPasswords[ch.id];
  } else if (typeof req.body?.password === 'string' && req.body.password.trim()) {
    store.state.channelPasswords[ch.id] = sha256Hex(`${ch.id}:${req.body.password.trim()}`);
    channelAccess.add(`${user.id}:${ch.id}`);
  }
  store.scheduleSave();
  broadcastServerUpdated(srv);
  res.json({ channel: sanitizeChannel(ch) });
});

app.post('/api/channels/:channelId/access', (req, res) => {
  const user = getRequestUser(req);
  const found = findServerAndChannel(req.params.channelId);
  if (!user || !found) {
    res.status(404).json({ error: 'Canal não encontrado.' });
    return;
  }
  if (rateLimited(`chanpass:${user.id}`, 10, 5 * 60 * 1000)) {
    res.status(429).json({ error: 'Muitas tentativas de senha. Aguarde.' });
    return;
  }
  if (isOwnerAccount(user.id)) {
    res.json({ ok: true, messages: store.state.messagesByChannel[found.ch.id] || [] });
    return;
  }
  const expected = store.state.channelPasswords[found.ch.id];
  if (!expected) {
    res.json({ ok: true, messages: store.state.messagesByChannel[found.ch.id] || [] });
    return;
  }
  const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
  if (sha256Hex(`${found.ch.id}:${password}`) !== expected) {
    res.status(401).json({ error: 'Senha da sala incorreta.' });
    return;
  }
  channelAccess.add(`${user.id}:${found.ch.id}`);
  res.json({ ok: true, messages: store.state.messagesByChannel[found.ch.id] || [] });
});

// Amigos
function areFriends(a: string, b: string): boolean {
  return (store.state.friendships[a] || []).includes(b);
}
function socialSnapshot(userId: string) {
  return {
    friendIds: store.state.friendships[userId] || [],
    friendRequests: store.state.friendRequests.filter(
      (r) => r.toUserId === userId || r.fromUserId === userId,
    ),
    blockedUserIds: store.state.blockedByUser[userId] || [],
  };
}
function sendSocial(userId: string): void {
  sendToUser(userId, 'social:updated', socialSnapshot(userId));
}

app.post('/api/friends/request', (req, res) => {
  const user = getRequestUser(req);
  if (!user) {
    res.status(401).json({ error: 'Sessão inválida.' });
    return;
  }
  if (rateLimited(`friend:${user.id}`, 20, 10 * 60 * 1000)) {
    res.status(429).json({ error: 'Muitos pedidos seguidos. Aguarde um pouco.' });
    return;
  }
  const raw = cleanText(req.body?.handleOrId, 40).replace(/^@/, '').toLowerCase();
  const target = store.state.users.find(
    (u) => hasRealAccount(u.id) && (u.id === raw || u.handle.toLowerCase() === raw),
  );
  if (!target) {
    res.status(404).json({ error: 'Jogador não encontrado. Confira o @usuário.' });
    return;
  }
  if (target.id === user.id) {
    res.status(400).json({ error: 'Você não pode adicionar a si mesmo.' });
    return;
  }
  if ((store.state.blockedByUser[target.id] || []).includes(user.id)) {
    res.status(403).json({ error: 'Não foi possível enviar o pedido.' });
    return;
  }
  if (areFriends(user.id, target.id)) {
    res.status(409).json({ error: 'Vocês já são amigos.' });
    return;
  }
  if (
    store.state.friendRequests.some(
      (r) =>
        (r.fromUserId === user.id && r.toUserId === target.id) ||
        (r.fromUserId === target.id && r.toUserId === user.id),
    )
  ) {
    res.status(409).json({ error: 'Já existe um pedido pendente entre vocês.' });
    return;
  }
  const request = { id: makeId('fr'), fromUserId: user.id, toUserId: target.id, createdAt: Date.now() };
  store.state.friendRequests.push(request);
  store.scheduleSave();
  sendSocial(user.id);
  sendSocial(target.id);
  pushNotification({
    targetUserId: target.id,
    kind: 'friend',
    title: 'Pedido de amizade',
    body: `${user.name} (@${user.handle}) quer ser seu amigo.`,
  });
  res.json({ ok: true, request });
});

app.post('/api/friends/respond', (req, res) => {
  const user = getRequestUser(req);
  const request = store.state.friendRequests.find((r) => r.id === req.body?.requestId);
  if (!user || !request || request.toUserId !== user.id) {
    res.status(404).json({ error: 'Pedido não encontrado.' });
    return;
  }
  store.state.friendRequests = store.state.friendRequests.filter((r) => r.id !== request.id);
  const other = store.state.users.find((u) => u.id === request.fromUserId);
  if (req.body?.accept && other) {
    const mine = new Set(store.state.friendships[user.id] || []);
    mine.add(other.id);
    store.state.friendships[user.id] = Array.from(mine);
    const theirs = new Set(store.state.friendships[other.id] || []);
    theirs.add(user.id);
    store.state.friendships[other.id] = Array.from(theirs);
    store.logActivity(user.id, 'friend', `Agora é amigo de ${other.name}`);
    store.logActivity(other.id, 'friend', `Agora é amigo de ${user.name}`);
    pushNotification({
      targetUserId: other.id,
      kind: 'friend',
      title: 'Pedido aceito!',
      body: `${user.name} aceitou seu pedido de amizade.`,
    });
  }
  store.scheduleSave();
  sendSocial(user.id);
  if (other) sendSocial(other.id);
  res.json({ ok: true, ...socialSnapshot(user.id) });
});

app.delete('/api/friends/:userId', (req, res) => {
  const user = getRequestUser(req);
  if (!user) {
    res.status(401).json({ error: 'Sessão inválida.' });
    return;
  }
  store.state.friendships[user.id] = (store.state.friendships[user.id] || []).filter(
    (id) => id !== req.params.userId,
  );
  store.state.friendships[req.params.userId] = (
    store.state.friendships[req.params.userId] || []
  ).filter((id) => id !== user.id);
  store.scheduleSave();
  sendSocial(user.id);
  sendSocial(req.params.userId);
  res.json({ ok: true });
});

app.post('/api/users/:userId/block', (req, res) => {
  const user = getRequestUser(req);
  const target = store.state.users.find((u) => u.id === req.params.userId);
  if (!user || !target || target.id === user.id) {
    res.status(404).json({ error: 'Jogador não encontrado.' });
    return;
  }
  const list = new Set(store.state.blockedByUser[user.id] || []);
  const block = req.body?.block !== false;
  if (block) {
    list.add(target.id);
    store.state.friendships[user.id] = (store.state.friendships[user.id] || []).filter(
      (id) => id !== target.id,
    );
    store.state.friendships[target.id] = (store.state.friendships[target.id] || []).filter(
      (id) => id !== user.id,
    );
    store.state.friendRequests = store.state.friendRequests.filter(
      (r) =>
        !(r.fromUserId === user.id && r.toUserId === target.id) &&
        !(r.fromUserId === target.id && r.toUserId === user.id),
    );
  } else {
    list.delete(target.id);
  }
  store.state.blockedByUser[user.id] = Array.from(list);
  store.scheduleSave();
  sendSocial(user.id);
  sendSocial(target.id);
  res.json({ ok: true, blockedUserIds: Array.from(list) });
});

app.post('/api/reports', (req, res) => {
  const user = getRequestUser(req);
  const target = store.state.users.find((u) => u.id === req.body?.targetUserId);
  const reason = cleanText(req.body?.reason, 300);
  if (!user || !target || !reason) {
    res.status(400).json({ error: 'Informe quem e o motivo da denúncia.' });
    return;
  }
  if (rateLimited(`report:${user.id}`, 10, 60 * 60 * 1000)) {
    res.status(429).json({ error: 'Muitas denúncias seguidas. Aguarde.' });
    return;
  }
  store.state.reports.push({
    id: makeId('rep'),
    reporterId: user.id,
    targetUserId: target.id,
    reason,
    context: cleanText(req.body?.context, 200) || undefined,
    createdAt: Date.now(),
  });
  store.scheduleSave();
  res.json({ ok: true });
});



// ---------- Botão "Entrar na minha conta" do Admin ----------
// O criador, já logado no RS Discord Admin, aperta o botão e o RS Discord
// abre automaticamente já logado na conta dele. O Admin pede um ticket de
// uso único (5 minutos, só o hash fica guardado) e abre o app pelo link
// rsdiscord://entrar?ticket=...; o app troca o ticket por uma sessão nova.
app.post('/api/admin/open-app-ticket', (req, res) => {
  const user = getRequestUser(req);
  if (!user || !isOwnerAccount(user.id)) {
    res.status(403).json({ error: 'Esse botão é só do criador do RS Discord.' });
    return;
  }
  if (rateLimited(`open-app:${user.id}`, 30, 10 * 60 * 1000)) {
    res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
    return;
  }
  const account = store.findAccountByUserId(user.id);
  if (!account) {
    res.status(404).json({ error: 'Conta não encontrada.' });
    return;
  }
  const now = Date.now();
  const { token: ticket, tokenHash } = createSessionToken();
  store.state.loginTickets = (store.state.loginTickets || []).filter(
    (t) => !t.usedAt && t.expiresAt > now && t.userId !== user.id,
  );
  store.state.loginTickets.push({
    tokenHash,
    userId: user.id,
    accountId: account.id,
    createdAt: now,
    expiresAt: now + LOGIN_TICKET_TTL_MS,
  });
  store.scheduleSave();
  res.json({ ok: true, ticket, expiresAt: now + LOGIN_TICKET_TTL_MS });
});

app.post('/api/account/login-ticket', (req, res) => {
  if (rateLimited(`login-ticket:${req.ip}`, 20, 10 * 60 * 1000)) {
    res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
    return;
  }
  const ticket = typeof req.body?.ticket === 'string' ? req.body.ticket.trim() : '';
  const now = Date.now();
  const entry = ticket
    ? (store.state.loginTickets || []).find((t) => t.tokenHash === sha256Hex(ticket))
    : undefined;
  if (!entry || entry.usedAt || entry.expiresAt <= now) {
    res.status(401).json({
      error: 'Esse link de entrada expirou ou já foi usado. Abra o Admin e aperte o botão de novo.',
    });
    return;
  }
  const user = store.state.users.find((u) => u.id === entry.userId);
  const account = store.state.accounts.find((a) => a.id === entry.accountId);
  if (!user || !account) {
    res.status(401).json({ error: 'Conta não encontrada. Entre com e-mail e senha.' });
    return;
  }
  if (isBannedAccount(user.id)) {
    res.status(403).json({ error: bannedMessage(user), banned: true });
    return;
  }
  entry.usedAt = now; // uso único
  account.lastLoginAt = now;
  const { token, tokenHash } = createSessionToken();
  store.state.sessions.push({
    tokenHash,
    userId: user.id,
    accountId: account.id,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
  store.scheduleSave();
  store.logActivity(user.id, 'login', 'Entrou no RS Discord pelo botão do Admin');
  res.json({ token, user, email: account.email, preferences: account.preferences || {} });
});

// ---------- CRIADOR reivindicado pelo app ADMIN (nada automático) ----------
// Sem criador ainda: quem entrar no Admin com a conta dele reivindica colocando
// o nome/@ de criador e confirmando. Ao reivindicar, BLOQUEIA pra sempre.
app.get('/api/admin/status', (req, res) => {
  const user = getRequestUser(req);
  if (!user) {
    res.status(401).json({ error: 'Faça login para continuar.' });
    return;
  }
  res.json({
    claimed: Boolean(store.state.ownerUserId),
    isOwner: isOwnerAccount(user.id),
    isAdmin: isAdminAccount(user.id),
    canAccessAdmin: isOwnerAccount(user.id), // app Admin é só do criador; ADM age dentro do RS Discord
    user: {
      id: user.id, name: user.name, handle: user.handle,
      verified: Boolean(user.verified), isOwner: isOwnerAccount(user.id),
      isAdmin: isAdminAccount(user.id),
    },
  });
});

app.post('/api/owner/claim', (req, res) => {
  const user = getRequestUser(req);
  if (!user) {
    res.status(401).json({ error: 'Faça login para continuar.' });
    return;
  }
  if (store.state.ownerUserId) {
    res.status(409).json({
      error: isOwnerAccount(user.id)
        ? 'Você já é o criador do RS Discord. Essa função está bloqueada.'
        : 'O criador do RS Discord já foi reivindicado. Essa função está bloqueada.',
      claimed: true,
    });
    return;
  }
  // Ele coloca/confirma o nome dele de criador: precisa ser o nome/@ da conta logada
  const name = cleanText(req.body?.name, 32);
  const handle = cleanText(req.body?.handle, 24);
  if (normalizeNameKey(name) !== normalizeNameKey(user.name) || normalizeHandleKey(handle) !== normalizeHandleKey(user.handle)) {
    res.status(400).json({ error: 'Confira seu nome e @usuário de criador: eles precisam ser os da sua conta.' });
    return;
  }
  store.state.ownerUserId = user.id;
  user.isOwner = true;
  // Verificado NÃO vem junto: ele se dá o selo depois, pelo Admin.
  // Servidores de exemplo passam para o criador de verdade
  for (const srv of store.state.servers) {
    if (srv.ownerId === 'usr_host' || srv.ownerId === '') {
      srv.ownerId = user.id;
      const founder = srv.roles[0];
      srv.memberRoleIds[user.id] = founder ? [founder.id] : [];
      delete srv.memberRoleIds['usr_host'];
      broadcastServerUpdated(srv);
    }
  }
  store.scheduleSave();
  store.logActivity(user.id, 'owner', 'Reivindicou o cargo de CRIADOR pelo app Admin');
  broadcast('user:updated', sanitizeUser(user));
  sendToUser(user.id, 'user:updated', user);
  res.json({
    ok: true,
    claimed: true,
    user: { id: user.id, name: user.name, handle: user.handle, verified: Boolean(user.verified), isOwner: true },
  });
});

// Painel do criador: SÓ o criador coloca/tirar verificado (admin de servidor NÃO pode)
app.get('/api/owner/users', (req, res) => {
  const user = getRequestUser(req);
  if (!user || !isOwnerAccount(user.id)) {
    res.status(403).json({ error: 'Esse painel é só do criador do RS Discord. ADM usa as opções dentro do RS Discord.' });
    return;
  }
  const q = normalizeNameKey(cleanText(req.query['q'], 40));
  // Estatísticas reais p/ o perfil no Admin (mesma conta do /api/profile/stats)
  const messageCounts = new Map<string, number>();
  for (const list of Object.values(store.state.messagesByChannel)) {
    for (const m of list) messageCounts.set(m.authorId, (messageCounts.get(m.authorId) || 0) + 1);
  }
  for (const t of store.state.dmThreads) {
    for (const m of t.messages) messageCounts.set(m.authorId, (messageCounts.get(m.authorId) || 0) + 1);
  }
  const users = store.state.users
    .filter((u) => hasRealAccount(u.id))
    .filter((u) => !q || normalizeNameKey(u.name).includes(q) || normalizeHandleKey(u.handle).includes(q.replace(/\s+/g, '')))
    .sort((a, b) => Number(isOwnerAccount(b.id)) - Number(isOwnerAccount(a.id)) || Number(isAdminAccount(b.id)) - Number(isAdminAccount(a.id)) || (a.createdAt || 0) - (b.createdAt || 0))
    .slice(0, 200)
    .map((u) => ({
      id: u.id, name: u.name, handle: u.handle, avatarUrl: u.avatarUrl,
      avatarColor: u.avatarColor, verified: Boolean(u.verified), isOwner: isOwnerAccount(u.id),
      isAdmin: isAdminAccount(u.id),
      banned: isBannedAccount(u.id), banReason: u.banReason, bannedAt: u.bannedAt,
      online: clients.has(u.id), status: u.status, createdAt: u.createdAt || null,
      bio: u.bio || '', activity: u.activity || '', bannerColor: u.bannerColor,
      stats: {
        servers: store.state.servers.filter((srv) => isMember(srv, u.id)).length,
        friends: (store.state.friendships[u.id] || []).length,
        messages: messageCounts.get(u.id) || 0,
      },
      hasAccount: Boolean(store.findAccountByUserId(u.id)),
    }));
  res.json({ users });
});

app.post('/api/owner/verified', (req, res) => {
  const user = getRequestUser(req);
  if (!user || !isOwnerAccount(user.id)) {
    res.status(403).json({ error: 'Só o criador do RS Discord pode conceder o selo de verificado.' });
    return;
  }
  const target = store.state.users.find(
    (u) =>
      hasRealAccount(u.id) &&
      (u.id === req.body?.userId ||
        normalizeHandleKey(u.handle) === normalizeHandleKey(cleanText(req.body?.handle, 40))),
  );
  if (!target) {
    res.status(404).json({ error: 'Jogador não encontrado.' });
    return;
  }
  const verified = Boolean(req.body?.verified);
  target.verified = verified;
  store.scheduleSave();
  store.logActivity(user.id, 'owner', `${verified ? 'Verificou' : 'Removeu o verificado de'} ${target.name}`);
  broadcast('user:updated', sanitizeUser(target));
  sendToUser(target.id, 'user:updated', target);
  if (verified && target.id !== user.id) {
    pushNotification({
      targetUserId: target.id,
      kind: 'server',
      title: 'Você foi verificado! ✔',
      body: 'O criador do RS Discord colocou o selo azul no seu perfil.',
    });
  }
  res.json({ ok: true, user: { id: target.id, name: target.name, handle: target.handle, verified: target.verified } });
});

// Banir/desbanir conta: criador (Admin ou RS Discord) ou ADM promovido
// (só dentro do RS Discord, no perfil da pessoa).
// ADM não bane o criador, outro ADM nem a si mesmo — imposto aqui.
function resolveOwnerTarget(req: express.Request): { user: UserProfile; target: UserProfile } | { error: string; status: number } {
  const user = getRequestUser(req);
  if (!user || !canModerateAccounts(user.id)) {
    return { error: 'Só o criador ou um ADM do RS Discord pode fazer isso.', status: 403 };
  }
  const target = store.state.users.find(
    (u) =>
      hasRealAccount(u.id) &&
      (u.id === req.body?.userId ||
        normalizeHandleKey(u.handle) === normalizeHandleKey(cleanText(req.body?.handle, 40))),
  );
  if (!target) return { error: 'Jogador não encontrado.', status: 404 };
  return { user, target };
}

app.post('/api/owner/ban', (req, res) => {
  const resolved = resolveOwnerTarget(req);
  if ('error' in resolved) {
    res.status(resolved.status).json({ error: resolved.error });
    return;
  }
  const { user, target } = resolved;
  if (isOwnerAccount(target.id)) {
    res.status(400).json({ error: 'Ninguém pode banir o criador do RS Discord.' });
    return;
  }
  if (target.id === user.id) {
    res.status(400).json({ error: 'Você não pode banir a si mesmo.' });
    return;
  }
  if (!isOwnerAccount(user.id) && isAdminAccount(target.id)) {
    res.status(403).json({ error: 'ADM não pode banir outro ADM. Só o criador pode.' });
    return;
  }
  const reason = cleanText(req.body?.reason, 200) || undefined;
  target.banned = true;
  target.isAdmin = false; // banido perde o cargo de ADM
  target.banReason = reason;
  target.bannedAt = Date.now();
  // Revoga todas as sessões e derruba a conexão em tempo real na hora
  store.state.sessions = store.state.sessions.filter((s) => s.userId !== target.id);
  store.scheduleSave();
  store.logActivity(user.id, 'owner', `Baniu a conta de ${target.name}${reason ? ` (${reason})` : ''}`);
  disconnectUserNow(target.id, bannedMessage(target));
  res.json({ ok: true, user: { id: target.id, name: target.name, handle: target.handle, banned: true, banReason: reason } });
});

app.post('/api/owner/unban', (req, res) => {
  const resolved = resolveOwnerTarget(req);
  if ('error' in resolved) {
    res.status(resolved.status).json({ error: resolved.error });
    return;
  }
  const { user, target } = resolved;
  if (target.id === user.id) {
    res.status(400).json({ error: 'Você não pode desbanir a si mesmo.' });
    return;
  }
  if (!isOwnerAccount(user.id) && isAdminAccount(target.id)) {
    res.status(403).json({ error: 'ADM não pode desbanir outro ADM. Só o criador pode.' });
    return;
  }
  target.banned = false;
  delete target.banReason;
  delete target.bannedAt;
  store.scheduleSave();
  store.logActivity(user.id, 'owner', `Desbaniu a conta de ${target.name}`);
  broadcast('user:updated', sanitizeUser(target));
  res.json({ ok: true, user: { id: target.id, name: target.name, handle: target.handle, banned: false } });
});

// Promover/rebaixar ADM: SÓ o criador, buscando pelo @ no app Admin.
app.post('/api/owner/admin', (req, res) => {
  const user = getRequestUser(req);
  if (!user || !isOwnerAccount(user.id)) {
    res.status(403).json({ error: 'Só o criador do RS Discord pode colocar ou tirar ADM.' });
    return;
  }
  const target = store.state.users.find(
    (u) =>
      hasRealAccount(u.id) &&
      (u.id === req.body?.userId ||
        normalizeHandleKey(u.handle) === normalizeHandleKey(cleanText(req.body?.handle, 40))),
  );
  if (!target) {
    res.status(404).json({ error: 'Jogador não encontrado. Confira o @usuário.' });
    return;
  }
  if (target.id === user.id || isOwnerAccount(target.id)) {
    res.status(400).json({ error: 'Você já é o criador — não precisa de cargo de ADM.' });
    return;
  }
  const makeAdmin = Boolean(req.body?.isAdmin);
  if (makeAdmin && isBannedAccount(target.id)) {
    res.status(400).json({ error: 'Conta banida não pode virar ADM. Desbana primeiro.' });
    return;
  }
  target.isAdmin = makeAdmin;
  store.scheduleSave();
  store.logActivity(user.id, 'owner', `${makeAdmin ? 'Promoveu a ADM' : 'Removeu o ADM de'} ${target.name}`);
  broadcast('user:updated', sanitizeUser(target));
  sendToUser(target.id, 'user:updated', target);
  pushNotification({
    targetUserId: target.id,
    kind: 'server',
    title: makeAdmin ? '🛡️ Você virou ADM do RS Discord!' : 'Cargo de ADM removido',
    body: makeAdmin
      ? 'O criador te promoveu a ADM. Suas opções de banir e desbanir contas comuns ficam no perfil da pessoa, dentro do RS Discord.'
      : 'O criador removeu seu cargo de ADM do RS Discord.',
  });
  res.json({
    ok: true,
    user: { id: target.id, name: target.name, handle: target.handle, isAdmin: makeAdmin },
  });
});

// Ocorrências do Guardião: só o criador lista/resolve.
app.get('/api/owner/incidents', (req, res) => {
  const user = getRequestUser(req);
  if (!user || !isOwnerAccount(user.id)) {
    res.status(403).json({ error: 'Só o criador do RS Discord vê as ocorrências do Guardião.' });
    return;
  }
  const incidents = [...(store.state.moderationIncidents || [])].slice(-200).reverse();
  res.json({ incidents, open: incidents.filter((i) => !i.resolvedAt).length });
});

app.post('/api/owner/incidents/:incidentId/resolve', (req, res) => {
  const user = getRequestUser(req);
  if (!user || !isOwnerAccount(user.id)) {
    res.status(403).json({ error: 'Só o criador do RS Discord pode resolver ocorrências.' });
    return;
  }
  const incident = (store.state.moderationIncidents || []).find(
    (i) => i.id === req.params.incidentId,
  );
  if (!incident) {
    res.status(404).json({ error: 'Ocorrência não encontrada.' });
    return;
  }
  incident.resolvedAt = Date.now();
  store.scheduleSave();
  res.json({ ok: true, incident });
});

// Todas as salas (inclusive trancadas) para o criador moderar/entrar invisível.
app.get('/api/owner/rooms', (req, res) => {
  const user = getRequestUser(req);
  if (!user || !isOwnerAccount(user.id)) {
    res.status(403).json({ error: 'Só o criador do RS Discord vê todas as salas.' });
    return;
  }
  const rooms = store.state.servers.map((srv) => {
    const guard = srv.bots.find((b) => b.type === 'moderation');
    return {
      serverId: srv.id,
      serverName: srv.name,
      ownerId: srv.ownerId,
      guard: guard
        ? {
            botId: guard.id,
            enabled: guard.enabled,
            guardAction: guard.guardAction || 'delete_warn',
            guardChannelIds: guard.guardChannelIds || [],
          }
        : null,
      channels: srv.channels.map((ch) => ({
        id: ch.id,
        name: ch.name,
        type: ch.type,
        isPrivate: Boolean(ch.isPrivate),
        hasPassword: Boolean(store.state.channelPasswords[ch.id]),
        userLimit: ch.userLimit || null,
        participants:
          ch.type === 'voice'
            ? visibleParticipants(ch.id, user.id).map((x) => ({
                userId: x.userId, name: x.name, hidden: Boolean(x.hidden),
              }))
            : [],
        guardWatching: Boolean(guardBotFor(srv, ch.id)),
      })),
    };
  });
  res.json({ rooms });
});

// Criador ativa/desativa o Guardião em qualquer servidor/sala para moderação
// (dono do servidor também ativa o dele em Configurações > Bots).
app.post('/api/owner/guard', (req, res) => {
  const user = getRequestUser(req);
  if (!user || !isOwnerAccount(user.id)) {
    res.status(403).json({ error: 'Só o criador pode ativar o Guardião em qualquer sala.' });
    return;
  }
  const srv = store.state.servers.find((x) => x.id === req.body?.serverId);
  if (!srv) {
    res.status(404).json({ error: 'Servidor não encontrado.' });
    return;
  }
  const enabled = req.body?.enabled !== false;
  const channelId = cleanText(req.body?.channelId, 60);
  const actions: GuardAction[] = ['delete_warn', 'warn', 'delete', 'record'];
  let guard = srv.bots.find((b) => b.type === 'moderation');
  if (!guard) {
    if (!enabled) {
      res.json({ ok: true, guard: null });
      return;
    }
    guard = createOptionalBot('moderation') || undefined;
    if (!guard) {
      res.status(500).json({ error: 'Não consegui criar o bot Guardião.' });
      return;
    }
    if (channelId) guard.guardChannelIds = [channelId];
    srv.bots.push(guard);
  }
  if (actions.includes(req.body?.guardAction)) guard.guardAction = req.body.guardAction;
  if (channelId) {
    const allIds = srv.channels.map((c) => c.id);
    const watching =
      !guard.guardChannelIds || guard.guardChannelIds.length === 0
        ? new Set(allIds)
        : new Set(guard.guardChannelIds);
    if (enabled) watching.add(channelId);
    else watching.delete(channelId);
    guard.guardChannelIds = Array.from(watching);
    guard.enabled = watching.size > 0;
  } else {
    guard.enabled = enabled;
    if (enabled && guard.guardChannelIds && guard.guardChannelIds.length === 0) {
      guard.guardChannelIds = undefined; // volta a vigiar todas
    }
  }
  store.scheduleSave();
  broadcastServerUpdated(srv);
  res.json({
    ok: true,
    guard: {
      botId: guard.id,
      enabled: guard.enabled,
      guardAction: guard.guardAction || 'delete_warn',
      guardChannelIds: guard.guardChannelIds || [],
    },
  });
});

// Chat de qualquer sala (inclusive trancada) para o criador ver invisível.
app.get('/api/owner/channels/:channelId/messages', (req, res) => {
  const user = getRequestUser(req);
  if (!user || !isOwnerAccount(user.id)) {
    res.status(403).json({ error: 'Só o criador do RS Discord pode ver o chat invisível.' });
    return;
  }
  const found = findServerAndChannel(req.params.channelId);
  if (!found) {
    res.status(404).json({ error: 'Sala não encontrada.' });
    return;
  }
  res.json({
    serverName: found.srv.name,
    channel: sanitizeChannel(found.ch),
    messages: store.state.messagesByChannel[found.ch.id] || [],
  });
});

app.post('/api/notifications/read', (req, res) => {
  const user = getRequestUser(req);
  if (!user) {
    res.status(401).json({ error: 'Usuário não identificado.' });
    return;
  }
  const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
  for (const n of store.state.notifications) {
    if (ids.length === 0 || ids.includes(n.id)) {
      if (!n.readBy.includes(user.id)) n.readBy.push(user.id);
    }
  }
  store.scheduleSave();
  sendToUser(user.id, 'notifications:read', { userId: user.id, ids });
  res.json({ ok: true });
});

// ---------- WebSocket Real-Time Hub (Chat, Presence, Bots, Spotify Sync, WebRTC Signaling) ----------

function applyListeningUpdate(serverId: string, updater: (room: ListeningRoomState) => void): ListeningRoomState {
  const room = getOrCreateListeningRoom(serverId);
  updater(room);
  room.updatedAt = Date.now();
  store.scheduleSave();
  const srv = store.state.servers.find((x) => x.id === serverId);
  if (srv) broadcastToServerMembers(srv, 'spotify:updated', room);
  else broadcast('spotify:updated', room);
  return room;
}

wss.on('connection', (ws) => {
  let socketClient: SocketClient | null = null;

  ws.on('message', (raw) => {
    let msg: { event?: string; payload?: Record<string, unknown> };
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const event = msg.event;
    const payload = msg.payload || {};

    if (event === 'auth:identify') {
      const token = typeof payload['token'] === 'string' ? payload['token'] : '';
      const resolved = store.findSessionByToken(token);
      if (!resolved) {
        ws.send(JSON.stringify({ event: 'auth:invalid', payload: { error: 'Sessão inválida ou expirada.' } }));
        return;
      }
      const user = resolved.user;
      if (isBannedAccount(user.id)) {
        ws.send(JSON.stringify({ event: 'account:banned', payload: { error: bannedMessage(user) } }));
        ws.close(4003, 'conta banida');
        return;
      }
      const userId = user.id;
      socketClient = { ws, userId, voiceChannelId: null };
      let set = clients.get(userId);
      if (!set) {
        set = new Set();
        clients.set(userId, set);
      }
      set.add(socketClient);
      if (user.status === 'offline') {
        user.status = 'online';
        store.scheduleSave();
      }
      ws.send(JSON.stringify({ event: 'sync:snapshot', payload: getSnapshot(userId) }));
      broadcast('presence:updated', { onlineUserIds: getOnlineUserIds(), user: sanitizeUser(user) });
      return;
    }

    if (!socketClient) return;
    const currentUser = store.state.users.find((u) => u.id === socketClient!.userId);
    if (!currentUser) return;

    // Presence / status update
    if (event === 'presence:status') {
      const status = payload['status'];
      if (['online', 'playing', 'idle', 'dnd', 'offline', 'invisible'].includes(String(status))) {
        currentUser.status = status as MemberStatus;
      }
      if (typeof payload['activity'] === 'string') {
        currentUser.activity = cleanText(payload['activity'], 60) || undefined;
      }
      store.scheduleSave();
      broadcast('user:updated', sanitizeUser(currentUser));
      sendToUser(currentUser.id, 'user:updated', currentUser);
      broadcast('presence:updated', {
        onlineUserIds: getOnlineUserIds(),
        user: sanitizeUser(currentUser),
      });
      return;
    }

    // Typing indicator
    if (event === 'typing:start') {
      const channelId = typeof payload['channelId'] === 'string' ? payload['channelId'] : '';
      if (!channelId) return;
      broadcast(
        'typing:update',
        { channelId, userId: currentUser.id, userName: currentUser.name, at: Date.now() },
        (c) => c.userId !== currentUser.id,
      );
      return;
    }

    // Send chat message (+ mentions + bot commands!)
    if (event === 'message:create') {
      const channelId = typeof payload['channelId'] === 'string' ? payload['channelId'] : '';
      const content = cleanText(payload['content'], 2000);
      const imageUrl = safeUrl(payload['imageUrl']);
      const sticker = cleanText(payload['sticker'], 8) || undefined;
      const found = findServerAndChannel(channelId);
      if (!found || found.ch.type !== 'text' || (!content && !imageUrl && !sticker)) return;
      if (rateLimited(`msg:${currentUser.id}`, 15, 10000)) {
        ws.send(JSON.stringify({ event: 'error:toast', payload: { message: 'Você está enviando rápido demais. Aguarde um instante.' } }));
        return;
      }
      if (!canAccessChannel(currentUser.id, found.srv, found.ch)) {
        ws.send(JSON.stringify({ event: 'error:toast', payload: { message: 'Esta sala é privada ou protegida por senha.' } }));
        return;
      }
      const { srv, ch } = found;
      if (!store.hasPermission(srv, currentUser.id, 'send_messages')) {
        ws.send(
          JSON.stringify({
            event: 'error:toast',
            payload: { message: 'Seu cargo não tem permissão para enviar mensagens neste servidor.' },
          }),
        );
        return;
      }

      // Bot Guardião cuidando da sala: palavrão apaga/avisa + ocorrência
      const guardBot = content && !isOwnerAccount(currentUser.id) ? guardBotFor(srv, ch.id) : undefined;
      const guardHit = guardBot ? detectProfanity(content) : null;
      const guardAction: GuardAction = guardBot?.guardAction || 'delete_warn';
      if (guardBot && guardHit && (guardAction === 'delete' || guardAction === 'delete_warn')) {
        recordModerationIncident(srv, ch, currentUser, content, guardHit.matched, guardAction);
        if (guardAction === 'delete_warn') guardWarnInRoom(srv, ch, guardBot, currentUser);
        ws.send(
          JSON.stringify({
            event: 'error:toast',
            payload: { message: '🛡️ O Guardião apagou sua mensagem por palavrão e avisou o criador.' },
          }),
        );
        return;
      }

      const mentions = store.state.users
        .filter((u) => content.toLowerCase().includes(`@${u.handle.toLowerCase()}`) || content.toLowerCase().includes(`@${u.name.toLowerCase()}`))
        .map((u) => u.id);

      let replyPreview: ChatMessage['replyPreview'];
      const replyToId = typeof payload['replyToId'] === 'string' ? payload['replyToId'] : undefined;
      if (replyToId) {
        const list = store.state.messagesByChannel[channelId] || [];
        const orig = list.find((m) => m.id === replyToId);
        if (orig) {
          replyPreview = {
            id: orig.id,
            authorName: orig.authorName,
            content: (orig.content || orig.embed?.title || 'Mensagem').slice(0, 90),
          };
        }
      }

      const authorColor = store.getMemberTopColor(srv, currentUser.id, currentUser.avatarColor);
      const message: ChatMessage = {
        id:
          typeof payload['clientTempId'] === 'string' && /^msg_[a-zA-Z0-9_-]+$/.test(payload['clientTempId'])
            ? payload['clientTempId']
            : makeId('msg'),
        channelId,
        serverId: srv.id,
        authorId: currentUser.id,
        authorName: currentUser.name,
        authorColor,
        authorAvatarUrl: currentUser.avatarUrl,
        content,
        createdAt: Date.now(),
        replyToId,
        replyPreview,
        reactions: [],
        mentions,
        imageUrl,
        sticker,
      };

      const list = (store.state.messagesByChannel[channelId] ??= []);
      if (!list.some((m) => m.id === message.id)) {
        list.push(message);
        if (list.length > 250) store.state.messagesByChannel[channelId] = list.slice(-250);
        store.scheduleSave();
        broadcast(
          'message:created',
          message,
          (c) => canAccessChannel(c.userId, srv, ch) || isOwnerAccount(c.userId),
        );
        if (guardBot && guardHit) {
          recordModerationIncident(srv, ch, currentUser, content, guardHit.matched, guardAction);
          if (guardAction === 'warn') guardWarnInRoom(srv, ch, guardBot, currentUser);
        }
      }

      // Real-time push notifications for @mentions
      for (const mentionedId of mentions) {
        if (mentionedId === currentUser.id) continue;
        pushNotification({
          targetUserId: mentionedId,
          serverId: srv.id,
          channelId: ch.id,
          kind: 'mention',
          title: `${currentUser.name} mencionou você em #${ch.name}`,
          body: content.slice(0, 120),
        });
      }

      // Bot command processing
      const botRes = processBotCommand({
        server: srv,
        channelId,
        author: currentUser,
        rawContent: content,
        users: store.state.users,
        onAddTrack: (track, playNow) => {
          applyListeningUpdate(srv.id, (room) => {
            if (playNow || !room.currentTrack) {
              if (room.currentTrack) room.queue.unshift(room.currentTrack);
              room.currentTrack = track;
              room.positionMs = 0;
              room.isPlaying = true;
              room.hostUserId = currentUser.id;
            } else {
              room.queue.push(track);
            }
          });
        },
        onSkipTrack: () => {
          let next: SpotifyTrack | null = null;
          applyListeningUpdate(srv.id, (room) => {
            next = room.queue.shift() || null;
            room.currentTrack = next;
            room.positionMs = 0;
            room.isPlaying = Boolean(next);
          });
          return next;
        },
        onTogglePause: () => {
          let playing = false;
          applyListeningUpdate(srv.id, (room) => {
            room.isPlaying = !room.isPlaying;
            playing = room.isPlaying;
          });
          return playing;
        },
        onClearChannel: (count) => {
          const chMsgs = store.state.messagesByChannel[channelId] || [];
          const removed = chMsgs.splice(Math.max(0, chMsgs.length - count), count);
          store.scheduleSave();
          broadcast(
            'messages:bulk_deleted',
            { channelId, ids: removed.map((m) => m.id) },
            (c) => canAccessChannel(c.userId, srv, ch),
          );
        },
      });

      if (botRes?.botMessage) {
        list.push(botRes.botMessage);
        store.scheduleSave();
        broadcast(
          'message:created',
          botRes.botMessage,
          (c) => canAccessChannel(c.userId, srv, ch) || isOwnerAccount(c.userId),
        );
      }
      if (botRes?.notification) {
        pushNotification({
          serverId: srv.id,
          channelId: ch.id,
          kind: botRes.notification.kind,
          title: botRes.notification.title,
          body: botRes.notification.body,
        });
      }
      return;
    }

    if (event === 'message:edit') {
      const channelId = typeof payload['channelId'] === 'string' ? payload['channelId'] : '';
      const messageId = typeof payload['messageId'] === 'string' ? payload['messageId'] : '';
      const content = cleanText(payload['content'], 2000);
      const list = store.state.messagesByChannel[channelId];
      const msgObj = list?.find((m) => m.id === messageId);
      if (!msgObj || !content || msgObj.authorId !== currentUser.id) return;
      const editFound = findServerAndChannel(channelId);
      const editBot =
        editFound && !isOwnerAccount(currentUser.id)
          ? guardBotFor(editFound.srv, editFound.ch.id)
          : undefined;
      const editHit = editBot ? detectProfanity(content) : null;
      if (editFound && editBot && editHit) {
        const action: GuardAction = editBot.guardAction || 'delete_warn';
        recordModerationIncident(editFound.srv, editFound.ch, currentUser, content, editHit.matched, action);
        if (action === 'delete' || action === 'delete_warn') {
          store.state.messagesByChannel[channelId] = (list || []).filter((m) => m.id !== messageId);
          store.scheduleSave();
          broadcast(
            'message:deleted',
            { channelId, messageId },
            (c) => isMember(editFound.srv, c.userId) || isOwnerAccount(c.userId),
          );
          if (action === 'delete_warn') guardWarnInRoom(editFound.srv, editFound.ch, editBot, currentUser);
          ws.send(
            JSON.stringify({
              event: 'error:toast',
              payload: { message: '🛡️ O Guardião apagou sua mensagem por palavrão e avisou o criador.' },
            }),
          );
          return;
        }
        if (action === 'warn') guardWarnInRoom(editFound.srv, editFound.ch, editBot, currentUser);
      }
      msgObj.content = content;
      msgObj.editedAt = Date.now();
      store.scheduleSave();
      broadcast('message:updated', msgObj, (c) => { const f = findServerAndChannel(msgObj.channelId); return f ? canAccessChannel(c.userId, f.srv, f.ch) : true; });
      return;
    }

    if (event === 'message:delete') {
      const channelId = typeof payload['channelId'] === 'string' ? payload['channelId'] : '';
      const messageId = typeof payload['messageId'] === 'string' ? payload['messageId'] : '';
      const found = findServerAndChannel(channelId);
      const list = store.state.messagesByChannel[channelId];
      const msgObj = list?.find((m) => m.id === messageId);
      if (!found || !list || !msgObj) return;
      if (msgObj.authorId !== currentUser.id && !store.hasPermission(found.srv, currentUser.id, 'pin_messages')) {
        return;
      }
      store.state.messagesByChannel[channelId] = list.filter((m) => m.id !== messageId);
      store.scheduleSave();
      broadcast('message:deleted', { channelId, messageId }, (c) => isMember(found.srv, c.userId));
      return;
    }

    if (event === 'message:pin') {
      const channelId = typeof payload['channelId'] === 'string' ? payload['channelId'] : '';
      const messageId = typeof payload['messageId'] === 'string' ? payload['messageId'] : '';
      const found = findServerAndChannel(channelId);
      const msgObj = store.state.messagesByChannel[channelId]?.find((m) => m.id === messageId);
      if (!found || !msgObj || !store.hasPermission(found.srv, currentUser.id, 'pin_messages')) return;
      msgObj.pinned = !msgObj.pinned;
      store.scheduleSave();
      broadcast('message:updated', msgObj, (c) => { const f = findServerAndChannel(msgObj.channelId); return f ? canAccessChannel(c.userId, f.srv, f.ch) : true; });
      return;
    }

    if (event === 'message:react') {
      const channelId = typeof payload['channelId'] === 'string' ? payload['channelId'] : '';
      const messageId = typeof payload['messageId'] === 'string' ? payload['messageId'] : '';
      const emoji = cleanText(payload['emoji'], 8);
      const msgObj = store.state.messagesByChannel[channelId]?.find((m) => m.id === messageId);
      if (!msgObj || !emoji) return;
      let reaction = msgObj.reactions.find((r) => r.emoji === emoji);
      if (!reaction) {
        reaction = { emoji, userIds: [] };
        msgObj.reactions.push(reaction);
      }
      const idx = reaction.userIds.indexOf(currentUser.id);
      if (idx >= 0) reaction.userIds.splice(idx, 1);
      else reaction.userIds.push(currentUser.id);
      msgObj.reactions = msgObj.reactions.filter((r) => r.userIds.length > 0);
      store.scheduleSave();
      broadcast('message:updated', msgObj, (c) => { const f = findServerAndChannel(msgObj.channelId); return f ? canAccessChannel(c.userId, f.srv, f.ch) : true; });
      return;
    }

    if (event === 'poll:vote') {
      const channelId = typeof payload['channelId'] === 'string' ? payload['channelId'] : '';
      const messageId = typeof payload['messageId'] === 'string' ? payload['messageId'] : '';
      const optionId = typeof payload['optionId'] === 'string' ? payload['optionId'] : '';
      const msgObj = store.state.messagesByChannel[channelId]?.find((m) => m.id === messageId);
      if (!msgObj?.embed?.poll) return;
      for (const opt of msgObj.embed.poll.options) {
        opt.votes = opt.votes.filter((uid) => uid !== currentUser.id);
        if (opt.id === optionId) opt.votes.push(currentUser.id);
      }
      store.scheduleSave();
      broadcast('message:updated', msgObj, (c) => { const f = findServerAndChannel(msgObj.channelId); return f ? canAccessChannel(c.userId, f.srv, f.ch) : true; });
      return;
    }

    // ---------- Synchronized Spotify Listening Party ----------
    if (event === 'spotify:play_track') {
      const serverId = typeof payload['serverId'] === 'string' ? payload['serverId'] : '';
      const rawTrack = payload['track'] as Partial<SpotifyTrack> | undefined;
      const srvCheck = store.state.servers.find((x) => x.id === serverId);
      if (!serverId || !rawTrack?.title || !srvCheck || !isMember(srvCheck, currentUser.id)) return;

      const trackId =
        extractSpotifyTrackId(rawTrack.spotifyUrl || '') ||
        cleanText(rawTrack.id, 40) ||
        makeId('trk');

      const track: SpotifyTrack = {
        id: trackId,
        title: cleanText(rawTrack.title, 100),
        artist: cleanText(rawTrack.artist, 80) || 'Spotify',
        album: cleanText(rawTrack.album, 80) || undefined,
        durationMs: Math.max(1000, Number(rawTrack.durationMs) || 210000),
        coverUrl: safeUrl(rawTrack.coverUrl),
        spotifyUrl:
          safeUrl(rawTrack.spotifyUrl) ||
          (/^[A-Za-z0-9]{15,30}$/.test(trackId)
            ? `https://open.spotify.com/track/${trackId}`
            : undefined),
        spotifyUri:
          typeof rawTrack.spotifyUri === 'string' && rawTrack.spotifyUri.startsWith('spotify:track:')
            ? rawTrack.spotifyUri
            : /^[A-Za-z0-9]{15,30}$/.test(trackId)
              ? `spotify:track:${trackId}`
              : undefined,
        addedBy: currentUser.name,
      };
      const queueOnly = Boolean(payload['queueOnly']);
      applyListeningUpdate(serverId, (room) => {
        if (queueOnly && room.currentTrack) {
          room.queue.push(track);
        } else {
          if (room.currentTrack) {
            room.history = [room.currentTrack, ...(room.history || [])].slice(0, 20);
          }
          room.currentTrack = track;
          room.isPlaying = true;
          room.positionMs = 0;
          room.hostUserId = currentUser.id;
        }
      });
      const srv = store.state.servers.find((s) => s.id === serverId);
      if (srv && !queueOnly) {
        pushNotification({
          serverId,
          kind: 'spotify',
          title: `Ouvir Juntos · ${srv.name}`,
          body: `${currentUser.name} colocou "${track.title}" para todos ouvirem.`,
        });
      }
      return;
    }

    if (event === 'spotify:control') {
      const serverId = typeof payload['serverId'] === 'string' ? payload['serverId'] : '';
      const action = typeof payload['action'] === 'string' ? payload['action'] : '';
      if (!serverId) return;
      applyListeningUpdate(serverId, (room) => {
        if (action === 'toggle') {
          room.isPlaying = !room.isPlaying;
        } else if (action === 'play') {
          room.isPlaying = true;
        } else if (action === 'pause') {
          room.isPlaying = false;
        } else if (action === 'seek') {
          room.positionMs = Math.max(0, Number(payload['positionMs']) || 0);
        } else if (action === 'next') {
          if (room.currentTrack) {
            room.history = [room.currentTrack, ...(room.history || [])].slice(0, 20);
          }
          const next = room.queue.shift() || null;
          room.currentTrack = next;
          room.positionMs = 0;
          room.isPlaying = Boolean(next);
        } else if (action === 'previous') {
          const prev = (room.history || []).shift() || null;
          if (prev) {
            if (room.currentTrack) room.queue.unshift(room.currentTrack);
            room.currentTrack = prev;
            room.positionMs = 0;
            room.isPlaying = true;
          } else {
            room.positionMs = 0;
          }
        } else if (action === 'remove_queue') {
          const idx = Number(payload['index']);
          if (!Number.isNaN(idx) && idx >= 0 && idx < room.queue.length) {
            room.queue.splice(idx, 1);
          }
        }
      });
      return;
    }

    // ---------- WebRTC Voice Channel Signaling ----------
    if (event === 'voice:join') {
      const channelId = typeof payload['channelId'] === 'string' ? payload['channelId'] : '';
      // Entrar INVISÍVEL: só o criador, em qualquer sala (trancada, com
      // senha, só convidados ou lotada). Não aparece pra ninguém e
      // ninguém é avisado — imposto aqui no servidor.
      const invisible = Boolean(payload['invisible']) && isOwnerAccount(currentUser.id);
      const call = channelId.startsWith('call_')
        ? Array.from(calls.values()).find((c) => c.channelId === channelId)
        : undefined;
      const found = findServerAndChannel(channelId);
      if (call) {
        if (!call.participants.has(currentUser.id) && !call.invited.has(currentUser.id)) return;
        call.participants.add(currentUser.id);
        call.invited.delete(currentUser.id);
      } else {
        if (!found || found.ch.type !== 'voice') return;
        if (!invisible && !canAccessChannel(currentUser.id, found.srv, found.ch)) {
          ws.send(JSON.stringify({ event: 'error:toast', payload: { message: 'Esta sala de voz é privada ou protegida por senha.' } }));
          return;
        }
        const existingRoom = voiceByChannel.get(channelId);
        const visibleCount = existingRoom
          ? Array.from(existingRoom.values()).filter((x) => !x.hidden).length
          : 0;
        if (
          !invisible &&
          found.ch.userLimit &&
          existingRoom &&
          !existingRoom.has(currentUser.id) &&
          visibleCount >= found.ch.userLimit
        ) {
          ws.send(JSON.stringify({ event: 'error:toast', payload: { message: 'Sala de voz cheia.' } }));
          return;
        }
      }
      if (found && !invisible && !store.hasPermission(found.srv, currentUser.id, 'connect_voice')) {
        ws.send(
          JSON.stringify({
            event: 'error:toast',
            payload: { message: 'Seu cargo não tem permissão para entrar neste canal de voz.' },
          }),
        );
        return;
      }

      if (socketClient.voiceChannelId && socketClient.voiceChannelId !== channelId) {
        removeFromVoice(currentUser.id, socketClient.voiceChannelId);
      }

      let room = voiceByChannel.get(channelId);
      if (!room) {
        room = new Map();
        voiceByChannel.set(channelId, room);
      }

      const existingPeers = Array.from(room.keys()).filter((id) => id !== currentUser.id);
      const participant: VoiceParticipant = {
        userId: currentUser.id,
        name: currentUser.name,
        avatarUrl: currentUser.avatarUrl,
        avatarColor: found ? store.getMemberTopColor(found.srv, currentUser.id, currentUser.avatarColor) : currentUser.avatarColor,
        muted: invisible ? true : Boolean(payload['muted']),
        deafened: Boolean(payload['deafened']),
        screenSharing: false,
        cameraOn: false,
        hidden: invisible || undefined,
        speaking: false,
        joinedAt: Date.now(),
      };
      room.set(currentUser.id, participant);
      socketClient.voiceChannelId = channelId;

      ws.send(
        JSON.stringify({
          event: 'voice:peers',
          payload: { channelId, peerIds: existingPeers },
        }),
      );
      if (invisible) {
        // Só ele recebe a lista (com ele oculto); os outros nem ficam sabendo
        sendToUser(currentUser.id, 'voice:updated', {
          channelId,
          participants: visibleParticipants(channelId, currentUser.id),
        });
      } else {
        broadcastVoiceUpdated(channelId);
      }
      if (call) {
        const info: CallInfo = {
          id: call.id, channelId: call.channelId, hostId: call.hostId,
          participantIds: Array.from(call.participants), invitedIds: Array.from(call.invited),
          startedAt: call.startedAt, group: call.group,
        };
        for (const pid of [...call.participants, ...call.invited]) {
          sendToUser(pid, 'call:updated', info);
        }
      }

      if (found && !invisible) {
        pushNotification({
          serverId: found.srv.id,
          channelId: found.ch.id,
          kind: 'voice',
          title: `Voz · ${found.ch.name}`,
          body: `${currentUser.name} entrou no canal de voz.`,
        });
      }
      return;
    }

    if (event === 'voice:leave') {
      const channelId =
        (typeof payload['channelId'] === 'string' ? payload['channelId'] : '') ||
        socketClient.voiceChannelId ||
        '';
      if (channelId) {
        removeFromVoice(currentUser.id, channelId);
        if (socketClient.voiceChannelId === channelId) socketClient.voiceChannelId = null;
      }
      return;
    }

    if (event === 'voice:state') {
      const channelId = socketClient.voiceChannelId;
      if (!channelId) return;
      const room = voiceByChannel.get(channelId);
      const p = room?.get(currentUser.id);
      if (!p) return;
      if (typeof payload['muted'] === 'boolean') p.muted = payload['muted'];
      if (typeof payload['deafened'] === 'boolean') p.deafened = payload['deafened'];
      if (typeof payload['screenSharing'] === 'boolean') p.screenSharing = payload['screenSharing'];
      if (typeof payload['cameraOn'] === 'boolean') p.cameraOn = payload['cameraOn'];
      if (typeof payload['speaking'] === 'boolean') p.speaking = payload['speaking'];
      if (typeof payload['hidden'] === 'boolean' && isOwnerAccount(currentUser.id)) {
        const wasHidden = Boolean(p.hidden);
        p.hidden = payload['hidden'] || undefined;
        if (wasHidden && !p.hidden) {
          // Apareceu na sala: agora sim todo mundo vê e é avisado
          const foundCh = findServerAndChannel(channelId);
          if (foundCh) {
            pushNotification({
              serverId: foundCh.srv.id,
              channelId: foundCh.ch.id,
              kind: 'voice',
              title: `Voz · ${foundCh.ch.name}`,
              body: `${currentUser.name} entrou no canal de voz.`,
            });
          }
        }
      }
      broadcastVoiceUpdated(channelId);
      return;
    }

    if (event === 'voice:mute_member') {
      const channelId = typeof payload['channelId'] === 'string' ? payload['channelId'] : '';
      const targetUserId = typeof payload['targetUserId'] === 'string' ? payload['targetUserId'] : '';
      const found = findServerAndChannel(channelId);
      if (!found || !store.hasPermission(found.srv, currentUser.id, 'mute_members')) return;
      const room = voiceByChannel.get(channelId);
      const p = room?.get(targetUserId);
      if (p) {
        p.muted = true;
        broadcastVoiceUpdated(channelId);
        sendToUser(targetUserId, 'voice:force_muted', { by: currentUser.name });
      }
      return;
    }


    // ---------- Mensagens privadas (DM) ----------
    if (event === 'dm:create' || event === 'dm:edit' || event === 'dm:delete' || event === 'dm:react' || event === 'dm:typing') {
      const toUserId = typeof payload['toUserId'] === 'string' ? payload['toUserId'] : '';
      const target = store.state.users.find((u) => u.id === toUserId);
      if (!target || target.id === currentUser.id) return;
      if ((store.state.blockedByUser[target.id] || []).includes(currentUser.id)) {
        ws.send(JSON.stringify({ event: 'error:toast', payload: { message: 'Não foi possível enviar a mensagem.' } }));
        return;
      }
      if ((store.state.blockedByUser[currentUser.id] || []).includes(target.id)) {
        ws.send(JSON.stringify({ event: 'error:toast', payload: { message: 'Você bloqueou este jogador. Desbloqueie para conversar.' } }));
        return;
      }
      let thread = store.state.dmThreads.find(
        (t) => t.participantIds.includes(currentUser.id) && t.participantIds.includes(target.id),
      );
      if (!thread) {
        thread = { id: makeId('dm'), participantIds: [currentUser.id, target.id], messages: [] };
        store.state.dmThreads.push(thread);
      }
      if (event === 'dm:typing') {
        sendToUser(target.id, 'dm:typing', { threadId: thread.id, userId: currentUser.id, userName: currentUser.name });
        return;
      }
      if (event === 'dm:create') {
        if (rateLimited(`dm:${currentUser.id}`, 15, 10000)) {
          ws.send(JSON.stringify({ event: 'error:toast', payload: { message: 'Você está enviando rápido demais.' } }));
          return;
        }
        const content = cleanText(payload['content'], 2000);
        const imageUrl = safeUrl(payload['imageUrl']);
        const sticker = cleanText(payload['sticker'], 8) || undefined;
        if (!content && !imageUrl && !sticker) return;
        const replyToId = typeof payload['replyToId'] === 'string' ? payload['replyToId'] : undefined;
        const orig = replyToId ? thread.messages.find((m) => m.id === replyToId) : undefined;
        const message: ChatMessage = {
          id: makeId('msg'),
          channelId: thread.id,
          serverId: 'dm',
          authorId: currentUser.id,
          authorName: currentUser.name,
          authorColor: currentUser.avatarColor,
          authorAvatarUrl: currentUser.avatarUrl,
          content,
          createdAt: Date.now(),
          replyToId,
          replyPreview: orig
            ? { id: orig.id, authorName: orig.authorName, content: (orig.content || 'Mensagem').slice(0, 90) }
            : undefined,
          reactions: [],
          imageUrl,
          sticker,
        };
        thread.messages.push(message);
        if (thread.messages.length > 300) thread.messages = thread.messages.slice(-300);
        store.scheduleSave();
        sendToUser(currentUser.id, 'dm:message', { threadId: thread.id, message });
        sendToUser(target.id, 'dm:message', { threadId: thread.id, message });
        pushNotification({
          targetUserId: target.id,
          kind: 'dm',
          title: `Mensagem de ${currentUser.name}`,
          body: content ? content.slice(0, 120) : sticker ? 'Enviou uma figurinha' : 'Enviou uma imagem',
        });
        return;
      }
      const messageId = typeof payload['messageId'] === 'string' ? payload['messageId'] : '';
      const msgObj = thread.messages.find((m) => m.id === messageId);
      if (!msgObj) return;
      if (event === 'dm:edit' && msgObj.authorId === currentUser.id) {
        const content = cleanText(payload['content'], 2000);
        if (!content) return;
        msgObj.content = content;
        msgObj.editedAt = Date.now();
      } else if (event === 'dm:delete' && msgObj.authorId === currentUser.id) {
        thread.messages = thread.messages.filter((m) => m.id !== messageId);
        store.scheduleSave();
        sendToUser(currentUser.id, 'dm:deleted', { threadId: thread.id, messageId });
        sendToUser(target.id, 'dm:deleted', { threadId: thread.id, messageId });
        return;
      } else if (event === 'dm:react') {
        const emoji = cleanText(payload['emoji'], 8);
        if (!emoji) return;
        let reaction = msgObj.reactions.find((r) => r.emoji === emoji);
        if (!reaction) {
          reaction = { emoji, userIds: [] };
          msgObj.reactions.push(reaction);
        }
        const idx = reaction.userIds.indexOf(currentUser.id);
        if (idx >= 0) reaction.userIds.splice(idx, 1);
        else reaction.userIds.push(currentUser.id);
        msgObj.reactions = msgObj.reactions.filter((r) => r.userIds.length > 0);
      } else {
        return;
      }
      store.scheduleSave();
      sendToUser(currentUser.id, 'dm:updated', { threadId: thread.id, message: msgObj });
      sendToUser(target.id, 'dm:updated', { threadId: thread.id, message: msgObj });
      return;
    }

    // ---------- Chamadas individuais e em grupo ----------
    if (event === 'call:invite' || event === 'call:add') {
      const toIds = (Array.isArray(payload['toUserIds']) ? payload['toUserIds'] : [])
        .filter((x: unknown): x is string => typeof x === 'string')
        .filter((id: string) => id !== currentUser.id)
        .slice(0, 7);
      if (toIds.length === 0) return;
      if (rateLimited(`call:${currentUser.id}`, 10, 60000)) {
        ws.send(JSON.stringify({ event: 'error:toast', payload: { message: 'Muitas chamadas seguidas. Aguarde.' } }));
        return;
      }
      let call =
        event === 'call:add' && typeof payload['callId'] === 'string'
          ? calls.get(payload['callId'])
          : undefined;
      if (!call) {
        const id = makeId('call');
        call = {
          id,
          channelId: `call_${id}`,
          hostId: currentUser.id,
          participantIds: [currentUser.id],
          invitedIds: [],
          startedAt: Date.now(),
          group: toIds.length > 1,
          invited: new Set<string>(),
          participants: new Set<string>([currentUser.id]),
        };
        calls.set(id, call);
        store.logActivity(currentUser.id, 'call', toIds.length > 1 ? 'Iniciou uma chamada em grupo' : 'Iniciou uma chamada');
      }
      if (!call.participants.has(currentUser.id)) return;
      for (const tid of toIds) {
        const target = store.state.users.find((u) => u.id === tid);
        if (!target) continue;
        if ((store.state.blockedByUser[tid] || []).includes(currentUser.id)) continue;
        if (call.participants.has(tid)) continue;
        call.invited.add(tid);
        const info: CallInfo = {
          id: call.id, channelId: call.channelId, hostId: call.hostId,
          participantIds: Array.from(call.participants), invitedIds: Array.from(call.invited),
          startedAt: call.startedAt, group: call.group || call.participants.size + call.invited.size > 2,
        };
        sendToUser(tid, 'call:incoming', {
          call: info,
          fromUser: { id: currentUser.id, name: currentUser.name, handle: currentUser.handle, avatarUrl: currentUser.avatarUrl, avatarColor: currentUser.avatarColor },
        });
        pushNotification({
          targetUserId: tid,
          kind: 'call',
          title: 'Chamada recebida',
          body: `${currentUser.name} está te chamando no RS Discord.`,
        });
      }
      const info: CallInfo = {
        id: call.id, channelId: call.channelId, hostId: call.hostId,
        participantIds: Array.from(call.participants), invitedIds: Array.from(call.invited),
        startedAt: call.startedAt, group: call.group,
      };
      sendToUser(currentUser.id, 'call:started', info);
      return;
    }

    if (event === 'call:decline' || event === 'call:end') {
      const call = typeof payload['callId'] === 'string' ? calls.get(payload['callId']) : undefined;
      if (!call) return;
      const wasParticipant = call.participants.delete(currentUser.id);
      call.invited.delete(currentUser.id);
      if (socketClient.voiceChannelId === call.channelId) {
        removeFromVoice(currentUser.id, call.channelId);
        socketClient.voiceChannelId = null;
      }
      const info: CallInfo = {
        id: call.id, channelId: call.channelId, hostId: call.hostId,
        participantIds: Array.from(call.participants), invitedIds: Array.from(call.invited),
        startedAt: call.startedAt, group: call.group,
      };
      for (const pid of [...call.participants, ...call.invited]) {
        sendToUser(pid, event === 'call:decline' && !wasParticipant ? 'call:declined' : 'call:updated', {
          ...info,
          byUserId: currentUser.id,
          byName: currentUser.name,
        });
      }
      if (call.participants.size === 0) calls.delete(call.id);
      return;
    }

    // Relay WebRTC SDP Offer / Answer / ICE Candidate to target peer
    if (event === 'rtc:offer' || event === 'rtc:answer' || event === 'rtc:ice-candidate') {
      const toUserId = typeof payload['toUserId'] === 'string' ? payload['toUserId'] : '';
      const channelId = typeof payload['channelId'] === 'string' ? payload['channelId'] : '';
      if (!toUserId || !channelId) return;
      const room = voiceByChannel.get(channelId);
      if (!room || !room.has(currentUser.id) || !room.has(toUserId)) return;
      sendToUser(toUserId, event, {
        ...payload,
        fromUserId: currentUser.id,
      });
    }
  });

  ws.on('close', () => {
    if (!socketClient) return;
    const { userId, voiceChannelId } = socketClient;
    if (voiceChannelId) {
      removeFromVoice(userId, voiceChannelId);
    }
    const set = clients.get(userId);
    if (set) {
      set.delete(socketClient);
      if (set.size === 0) {
        clients.delete(userId);
        const user = store.state.users.find((u) => u.id === userId);
        if (user) {
          user.status = 'offline';
          store.scheduleSave();
          broadcast('presence:updated', { onlineUserIds: getOnlineUserIds(), user: sanitizeUser(user) });
        }
      }
    }
  });
});

async function startServer() {
  // Banco externo primeiro: com DATABASE_URL, contas/criador/mensagens
  // vivem no Postgres e sobrevivem a reinício/redeploy do Render Free.
  await store.initPersistence();
  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(port, '0.0.0.0', () => {
    console.log(`RS Discord 2.0 server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
