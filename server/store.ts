import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AccountPreferences,
  ActivityEntry,
  ChatMessage,
  DirectMessageThread,
  FriendRequest,
  ListeningRoomState,
  NotificationItem,
  PermissionKey,
  Role,
  ServerBot,
  ServerData,
  UserProfile,
} from '../shared/types.ts';
import type { StoredAccount, StoredSession } from './auth.ts';
import { sha256Hex } from './auth.ts';

export interface PersistedState {
  servers: ServerData[];
  users: UserProfile[];
  accounts: StoredAccount[];
  sessions: StoredSession[];
  messagesByChannel: Record<string, ChatMessage[]>;
  listeningByServer: Record<string, ListeningRoomState>;
  notifications: NotificationItem[];
  // PLAYVOICE 2.0 (adicionados sem apagar o estado existente)
  friendships: Record<string, string[]>;
  friendRequests: FriendRequest[];
  dmThreads: DirectMessageThread[];
  blockedByUser: Record<string, string[]>;
  reports: { id: string; reporterId: string; targetUserId: string; reason: string; context?: string; createdAt: number }[];
  activityByUser: Record<string, ActivityEntry[]>;
  channelPasswords: Record<string, string>;
  ownerUserId?: string | null;
  // Bots opcionais: migração única que tira os bots automáticos antigos
  botsOptionalMigrated?: boolean;
}

const DATA_DIR = process.env['DATA_DIR'] ? path.resolve(process.env['DATA_DIR']) : path.resolve('data');
const DATA_FILE = path.join(DATA_DIR, 'pulso-store.json');

export function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function createDefaultRoles(): Role[] {
  return [
    {
      id: makeId('role'),
      name: 'Fundador',
      color: '#F59E0B',
      position: 100,
      hoist: true,
      permissions: ['admin'],
    },
    {
      id: makeId('role'),
      name: 'Admin',
      color: '#4F7CFF',
      position: 80,
      hoist: true,
      permissions: [
        'manage_channels',
        'manage_roles',
        'manage_bots',
        'send_messages',
        'connect_voice',
        'mute_members',
        'pin_messages',
        'create_invites',
      ],
    },
    {
      id: makeId('role'),
      name: 'Squad',
      color: '#22C55E',
      position: 50,
      hoist: true,
      permissions: ['send_messages', 'connect_voice', 'create_invites'],
    },
    {
      id: makeId('role'),
      name: 'Membro',
      color: '#94A3B8',
      position: 10,
      hoist: false,
      permissions: ['send_messages', 'connect_voice'],
    },
  ];
}

// Catálogo de bots OPCIONAIS: nenhum entra sozinho em servidor.
// Só aparecem se o dono do servidor adicionar em Configurações > Bots.
export const OPTIONAL_BOT_PRESETS = ['music', 'games', 'moderation'] as const;

export function createOptionalBot(type: ServerBot['type']): ServerBot | null {
  const found = optionalBotCatalog().find((b) => b.type === type);
  if (!found) return null;
  // id único: bot adicionado de propósito nunca é confundido com o
  // bot automático antigo (ids fixos bot_dj/bot_juiz/bot_guardiao).
  return { ...found, id: makeId('bot'), enabled: true, commands: found.commands.map((c) => ({ ...c })) };
}

function optionalBotCatalog(): ServerBot[] {
  return [
    {
      id: 'bot_dj',
      name: 'DJ PlayVoice',
      prefix: '/',
      description: 'Gerencia a sessão de escuta compartilhada e comandos do Spotify no servidor.',
      avatarColor: '#1DB954',
      enabled: true,
      type: 'music',
      commands: [
        { name: 'play', description: 'Toca uma faixa ou link do Spotify na sessão' },
        { name: 'skip', description: 'Pula para a próxima faixa da fila' },
        { name: 'pause', description: 'Pausa ou retoma a música sincronizada' },
        { name: 'fila', description: 'Mostra instruções da fila compartilhada' },
      ],
    },
    {
      id: 'bot_juiz',
      name: 'Juiz',
      prefix: '/',
      description: 'Sorteia jogos, monta times equilibrados, rola dados e cria enquetes ao vivo.',
      avatarColor: '#4F7CFF',
      enabled: true,
      type: 'games',
      commands: [
        { name: 'dado', description: 'Rola um dado (ex.: /dado d20)' },
        { name: 'sortear', description: 'Sorteia entre opções separadas por vírgula' },
        { name: 'times', description: 'Divide jogadores em dois times aleatórios' },
        { name: 'enquete', description: 'Cria uma votação (Pergunta | Opção 1 | Opção 2)' },
        { name: 'partida', description: 'Convoca o squad para uma partida' },
      ],
    },
    {
      id: 'bot_guardiao',
      name: 'Guardião',
      prefix: '/',
      description: 'Auxilia na moderação, avisos do servidor e lista de comandos ativos.',
      avatarColor: '#F59E0B',
      enabled: true,
      type: 'moderation',
      commands: [
        { name: 'ajuda', description: 'Lista todos os comandos ativos dos bots' },
        { name: 'aviso', description: 'Publica um comunicado destacado no canal' },
        { name: 'limpar', description: 'Remove as últimas N mensagens do canal' },
      ],
    },
  ];
}

function buildInitialState(): PersistedState {
  const now = Date.now();
  const hostId = 'usr_host';
  const anaId = 'usr_ana';
  const rafaelId = 'usr_rafael';
  const brunoId = 'usr_bruno';

  const users: UserProfile[] = [
    {
      id: hostId,
      name: 'Anfitrião do Squad',
      handle: 'anfitriao',
      avatarColor: '#4F7CFF',
      status: 'online',
      activity: 'Organizando o squad',
      bio: 'Perfil de exemplo do PlayVoice.',
      verified: false,
      isOwner: false,
      createdAt: now - 86400000 * 30,
    },
    {
      id: anaId,
      name: 'Ana Clara',
      handle: 'anaclara',
      avatarColor: '#22C55E',
      status: 'offline',
      activity: 'Valorant · Competitivo',
    },
    {
      id: rafaelId,
      name: 'Rafael',
      handle: 'rafa',
      avatarColor: '#F59E0B',
      status: 'offline',
      activity: 'Ouvindo no Spotify',
    },
    {
      id: brunoId,
      name: 'Bruno',
      handle: 'brunox',
      avatarColor: '#8B5CF6',
      status: 'offline',
      activity: 'Rocket League',
    },
  ];

  // Server 1: Toca do Squad
  const s1Roles = createDefaultRoles();
  const s1Founder = s1Roles[0].id;
  const s1Admin = s1Roles[1].id;
  const s1Squad = s1Roles[2].id;
  const s1Id = 'srv_squad';

  const s1Geral = 'ch_squad_geral';
  const s1Jogos = 'ch_squad_jogos';
  const s1Voice1 = 'ch_squad_voz_1';
  const s1Voice2 = 'ch_squad_voz_2';

  const server1: ServerData = {
    id: s1Id,
    name: 'Toca do Squad',
    initials: 'TS',
    iconUrl: '',
    iconColor: '#4F7CFF',
    description: 'Ponto de encontro principal para jogar, trocar ideia e ouvir música juntos.',
    ownerId: hostId,
    isPublic: true,
    createdAt: now - 86400000 * 12,
    roles: s1Roles,
    bots: [],
    channels: [
      {
        id: s1Geral,
        serverId: s1Id,
        name: 'geral',
        type: 'text',
        category: 'Canais de Texto',
        topic: 'Conversa livre, links rápidos e novidades do grupo.',
        position: 0,
      },
      {
        id: s1Jogos,
        serverId: s1Id,
        name: 'partidas-hoje',
        type: 'text',
        category: 'Canais de Texto',
        topic: 'Combine horários, mapas e formações do squad.',
        position: 1,
      },
      {
        id: s1Voice1,
        serverId: s1Id,
        name: 'Squad Principal',
        type: 'voice',
        category: 'Canais de Voz',
        topic: 'Chamada de voz WebRTC em tempo real.',
        position: 0,
        userLimit: 10,
      },
      {
        id: s1Voice2,
        serverId: s1Id,
        name: 'Lounge & Música',
        type: 'voice',
        category: 'Canais de Voz',
        topic: 'Entre para conversar enquanto a sessão Spotify rola.',
        position: 1,
        userLimit: 12,
      },
    ],
    memberRoleIds: {
      [hostId]: [s1Founder, s1Squad],
      [anaId]: [s1Admin, s1Squad],
      [rafaelId]: [s1Squad],
      [brunoId]: [s1Squad],
    },
    invites: [
      {
        code: 'SQUAD26',
        serverId: s1Id,
        createdBy: hostId,
        createdAt: now - 86400000 * 3,
        uses: 4,
      },
    ],
  };

  // Server 2: Lounge & Beats
  const s2Roles = createDefaultRoles();
  const s2Id = 'srv_music';
  const s2Chat = 'ch_music_chat';
  const s2Voice = 'ch_music_voice';

  const server2: ServerData = {
    id: s2Id,
    name: 'Lounge & Beats',
    initials: 'LB',
    iconUrl: '',
    iconColor: '#1DB954',
    description: 'Playlists compartilhadas, sessões noturnas e recomendações do Spotify.',
    ownerId: hostId,
    isPublic: true,
    createdAt: now - 86400000 * 8,
    roles: s2Roles,
    bots: [],
    channels: [
      {
        id: s2Chat,
        serverId: s2Id,
        name: 'indicacoes',
        type: 'text',
        category: 'Canais de Texto',
        topic: 'Cole links de faixas do Spotify para tocar junto.',
        position: 0,
      },
      {
        id: s2Voice,
        serverId: s2Id,
        name: 'Cabine de Escuta',
        type: 'voice',
        category: 'Canais de Voz',
        topic: 'Áudio compartilhado e papo tranquilo.',
        position: 0,
      },
    ],
    memberRoleIds: {
      [hostId]: [s2Roles[0].id],
      [rafaelId]: [s2Roles[1].id],
      [anaId]: [s2Roles[2].id],
    },
    invites: [
      {
        code: 'BEATS99',
        serverId: s2Id,
        createdBy: hostId,
        createdAt: now - 86400000 * 2,
        uses: 2,
      },
    ],
  };

  // Server 3: Arena Competitiva
  const s3Roles = createDefaultRoles();
  const s3Id = 'srv_arena';
  const s3Chat = 'ch_arena_chat';
  const s3Voice = 'ch_arena_voice';

  const server3: ServerData = {
    id: s3Id,
    name: 'Arena Competitiva',
    initials: 'AC',
    iconUrl: '',
    iconColor: '#F59E0B',
    description: 'Servidor focado em ranqueadas, estratégias de mapa e sorteio de times.',
    ownerId: hostId,
    isPublic: false,
    createdAt: now - 86400000 * 5,
    roles: s3Roles,
    bots: [],
    channels: [
      {
        id: s3Chat,
        serverId: s3Id,
        name: 'taticas',
        type: 'text',
        category: 'Canais de Texto',
        topic: 'Planeje composições, smokes e horários de treino.',
        position: 0,
      },
      {
        id: s3Voice,
        serverId: s3Id,
        name: 'Call Ranked',
        type: 'voice',
        category: 'Canais de Voz',
        topic: 'Comunicação limpa durante a partida.',
        position: 0,
        userLimit: 5,
      },
    ],
    memberRoleIds: {
      [hostId]: [s3Roles[0].id],
      [anaId]: [s3Roles[1].id],
      [brunoId]: [s3Roles[2].id],
    },
    invites: [
      {
        code: 'ARENA05',
        serverId: s3Id,
        createdBy: hostId,
        createdAt: now - 86400000,
        uses: 1,
      },
    ],
  };

  const messagesByChannel: Record<string, ChatMessage[]> = {
    [s1Geral]: [
      {
        id: makeId('msg'),
        channelId: s1Geral,
        serverId: s1Id,
        authorId: hostId,
        authorName: 'Anfitrião do Squad',
        authorColor: '#4F7CFF',
        content: '',
        createdAt: now - 3600000 * 3,
        pinned: true,
        reactions: [{ emoji: '🔥', userIds: [hostId] }],
        embed: {
          kind: 'info',
          title: 'Bem-vindo à Toca do Squad',
          description:
            'Entre em um canal de voz WebRTC na barra lateral ou abra o painel Ouvir Juntos para sincronizar músicas do Spotify.',
          color: '#4F7CFF',
          fields: [
            { label: 'Código de convite', value: 'SQUAD26' },
          ],
        },
      },
      {
        id: makeId('msg'),
        channelId: s1Geral,
        serverId: s1Id,
        authorId: anaId,
        authorName: 'Ana Clara',
        authorColor: '#4F7CFF',
        content: 'Pessoal, hoje às 21h fecha o time completo pra ranqueada? Já coloquei a playlist no Ouvir Juntos.',
        createdAt: now - 1800000,
        reactions: [{ emoji: '👍', userIds: [hostId, rafaelId] }],
      },
    ],
    [s1Jogos]: [
      {
        id: makeId('msg'),
        channelId: s1Jogos,
        serverId: s1Id,
        authorId: anaId,
        authorName: 'Ana Clara',
        authorColor: '#22C55E',
        content: 'Quem fecha o time hoje às 21h? Confirma aqui pra gente montar a sala.',
        createdAt: now - 2400000,
        reactions: [],
      },
    ],
    [s2Chat]: [
      {
        id: makeId('msg'),
        channelId: s2Chat,
        serverId: s2Id,
        authorId: rafaelId,
        authorName: 'Rafael',
        authorColor: '#22C55E',
        content: 'Deixei uma sessão lo-fi preparada no painel do Spotify. Quem conectar a conta pode buscar e dar play em tempo real.',
        createdAt: now - 3000000,
        reactions: [{ emoji: '🎧', userIds: [hostId] }],
      },
    ],
    [s3Chat]: [
      {
        id: makeId('msg'),
        channelId: s3Chat,
        serverId: s3Id,
        authorId: brunoId,
        authorName: 'Bruno',
        authorColor: '#22C55E',
        content: 'Vamos sortear os confrontos da sala personalizada aqui antes do treino.',
        createdAt: now - 900000,
        reactions: [],
      },
    ],
  };

  const defaultTrack = {
    id: '4cOdK2wGLETKBW3PvgPWqT',
    title: 'Sessão Noturna — Lo-Fi Focus',
    artist: 'DJ PlayVoice · Cole um link do Spotify para trocar',
    album: 'Lounge Beats',
    durationMs: 213000,
    coverUrl: '',
    spotifyUrl: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
    spotifyUri: 'spotify:track:4cOdK2wGLETKBW3PvgPWqT',
    addedBy: 'Matheus',
  };

  const listeningByServer: Record<string, ListeningRoomState> = {
    [s1Id]: {
      serverId: s1Id,
      currentTrack: defaultTrack,
      queue: [],
      isPlaying: false,
      positionMs: 0,
      updatedAt: now,
      hostUserId: hostId,
    },
    [s2Id]: {
      serverId: s2Id,
      currentTrack: defaultTrack,
      queue: [],
      isPlaying: false,
      positionMs: 0,
      updatedAt: now,
      hostUserId: hostId,
    },
    [s3Id]: {
      serverId: s3Id,
      currentTrack: null,
      queue: [],
      isPlaying: false,
      positionMs: 0,
      updatedAt: now,
      hostUserId: null,
    },
  };

  const notifications: NotificationItem[] = [
    {
      id: makeId('ntf'),
      serverId: s1Id,
      channelId: s1Geral,
      kind: 'message',
      title: 'Nova mensagem em #geral',
      body: 'Ana Clara perguntou sobre a ranqueada das 21h.',
      createdAt: now - 1800000,
      readBy: [],
    },
  ];

  return {
    servers: [server1, server2, server3],
    users,
    accounts: [],
    sessions: [],
    messagesByChannel,
    listeningByServer,
    notifications,
    friendships: { [hostId]: [anaId, rafaelId], [anaId]: [hostId], [rafaelId]: [hostId] },
    friendRequests: [],
    dmThreads: [],
    blockedByUser: {},
    reports: [],
    activityByUser: {},
    channelPasswords: {},
    ownerUserId: null,
    botsOptionalMigrated: true,
  };
}

class PulsoStore {
  state: PersistedState;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.state = this.load();
  }

  private load(): PersistedState {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        const parsed = JSON.parse(raw) as PersistedState;
        if (parsed && Array.isArray(parsed.servers) && Array.isArray(parsed.users)) {
          if (!Array.isArray(parsed.accounts)) parsed.accounts = [];
          if (!Array.isArray(parsed.sessions)) parsed.sessions = [];
          // Migração PLAYVOICE 2.0: completa campos novos sem tocar nos dados existentes
          if (!parsed.friendships) parsed.friendships = {};
          if (!Array.isArray(parsed.friendRequests)) parsed.friendRequests = [];
          if (!Array.isArray(parsed.dmThreads)) parsed.dmThreads = [];
          if (!parsed.blockedByUser) parsed.blockedByUser = {};
          if (!Array.isArray(parsed.reports)) parsed.reports = [];
          if (!parsed.activityByUser) parsed.activityByUser = {};
          if (!parsed.channelPasswords) parsed.channelPasswords = {};
          if (parsed.ownerUserId === undefined) parsed.ownerUserId = null;
          // Migração CRIADOR reivindicado: sem criador reivindicado, ninguém
          // aparece como criador/verificado por seed ou regra antiga.
          const seedHost = parsed.users.find((u) => u.id === 'usr_host');
          if (seedHost && !parsed.accounts.some((a) => a.userId === 'usr_host')) {
            seedHost.isOwner = false;
            seedHost.verified = false;
            if (seedHost.name === 'Matheus') seedHost.name = 'Anfitrião do Squad';
            if (seedHost.handle === 'matheus') seedHost.handle = 'anfitriao';
            if (seedHost.bio === 'Criador do PlayVoice. Bora jogar!') seedHost.bio = 'Perfil de exemplo do PlayVoice.';
          }
          for (const u of parsed.users) {
            u.isOwner = Boolean(parsed.ownerUserId) && u.id === parsed.ownerUserId;
          }
          for (const srv of parsed.servers) {
            if (typeof srv.isPublic !== 'boolean') srv.isPublic = false;
            if (!Array.isArray(srv.bannedUserIds)) srv.bannedUserIds = [];
            if (!Array.isArray(srv.bots)) srv.bots = [];
          }
          // Migração BOTS OPCIONAIS (uma única vez): bot só fica se a pessoa
          // quiser. Saem só os bots que entraram sozinhos (ids fixos antigos
          // bot_dj/bot_juiz/bot_guardiao); bot adicionado de propósito
          // (personalizado ou preset com id único) fica. Servidores, canais
          // e contas das pessoas não são tocados.
          if (!parsed.botsOptionalMigrated) {
            const AUTO_BOT_IDS = new Set(['bot_dj', 'bot_juiz', 'bot_guardiao']);
            for (const srv of parsed.servers) {
              srv.bots = (srv.bots || []).filter((b) => !AUTO_BOT_IDS.has(b.id));
              // Canal automático comandos-bot: só sai se ninguém escreveu nele
              const autoCh = srv.channels.find((c) => c.id === 'ch_squad_bots');
              if (autoCh) {
                const msgs = parsed.messagesByChannel?.[autoCh.id] || [];
                const humanMsgs = msgs.filter((msg) => !msg.isBot && !AUTO_BOT_IDS.has(msg.authorId));
                if (humanMsgs.length === 0) {
                  srv.channels = srv.channels.filter((c) => c.id !== autoCh.id);
                  delete parsed.messagesByChannel[autoCh.id];
                  delete parsed.channelPasswords[autoCh.id];
                }
              }
            }
            // Mensagens dos bots automáticos antigos saem; mensagens de
            // pessoas e de bots adicionados de propósito ficam.
            for (const channelId of Object.keys(parsed.messagesByChannel || {})) {
              parsed.messagesByChannel[channelId] = parsed.messagesByChannel[channelId].filter(
                (msg) => !AUTO_BOT_IDS.has(msg.authorId),
              );
            }
            if (Array.isArray(parsed.notifications)) {
              parsed.notifications = parsed.notifications.filter((n) => n.kind !== 'bot');
            }
            parsed.botsOptionalMigrated = true;
            this.persistNow(parsed);
          }
          // Prune expired sessions on boot
          const now = Date.now();
          parsed.sessions = parsed.sessions.filter((s) => s.expiresAt > now);
          return parsed;
        }
      }
    } catch (err) {
      console.error('Failed to load store, creating fresh state:', err);
    }
    const fresh = buildInitialState();
    this.persistNow(fresh);
    return fresh;
  }

  scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.persistNow(this.state);
    }, 250);
  }

  private persistNow(snapshot: PersistedState): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmp = `${DATA_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmp, DATA_FILE);
    } catch (err) {
      console.error('Failed to persist store:', err);
    }
  }

  logActivity(userId: string, kind: string, label: string): void {
    const list = (this.state.activityByUser[userId] ??= []);
    list.unshift({ id: makeId('act'), kind, label, createdAt: Date.now() });
    this.state.activityByUser[userId] = list.slice(0, 60);
    this.scheduleSave();
  }

  hasPermission(server: ServerData, userId: string, permission: PermissionKey): boolean {
    if (server.ownerId === userId) return true;
    const roleIds = server.memberRoleIds[userId] || [];
    for (const rid of roleIds) {
      const role = server.roles.find((r) => r.id === rid);
      if (!role) continue;
      if (role.permissions.includes('admin') || role.permissions.includes(permission)) {
        return true;
      }
    }
    return false;
  }

  getMemberTopColor(server: ServerData, userId: string, fallback = '#E6E9F0'): string {
    const roleIds = server.memberRoleIds[userId] || [];
    const roles = server.roles
      .filter((r) => roleIds.includes(r.id))
      .sort((a, b) => b.position - a.position);
    return roles[0]?.color || fallback;
  }

  findAccountByEmail(email: string): StoredAccount | undefined {
    const normalized = email.trim().toLowerCase();
    return this.state.accounts.find((a) => a.email === normalized);
  }

  findAccountByUserId(userId: string): StoredAccount | undefined {
    return this.state.accounts.find((a) => a.userId === userId);
  }

  findSessionByToken(token: string | undefined): { session: StoredSession; user: UserProfile; account: StoredAccount } | null {
    if (!token) return null;
    const tokenHash = sha256Hex(token);
    const now = Date.now();
    const session = this.state.sessions.find((s) => s.tokenHash === tokenHash);
    if (!session) return null;
    if (session.expiresAt <= now) {
      this.state.sessions = this.state.sessions.filter((s) => s.tokenHash !== tokenHash);
      this.scheduleSave();
      return null;
    }
    const user = this.state.users.find((u) => u.id === session.userId);
    const account = this.state.accounts.find((a) => a.id === session.accountId);
    if (!user || !account) return null;
    return { session, user, account };
  }

  revokeSessionToken(token: string | undefined): void {
    if (!token) return;
    const tokenHash = sha256Hex(token);
    this.state.sessions = this.state.sessions.filter((s) => s.tokenHash !== tokenHash);
    this.scheduleSave();
  }

  updateAccountPreferences(userId: string, prefs: Partial<AccountPreferences>): AccountPreferences {
    const account = this.findAccountByUserId(userId);
    if (!account) return {};
    account.preferences = {
      ...account.preferences,
      ...(typeof prefs.lastServerId === 'string' ? { lastServerId: prefs.lastServerId } : {}),
      ...(typeof prefs.lastChannelId === 'string' ? { lastChannelId: prefs.lastChannelId } : {}),
      ...(typeof prefs.soundEnabled === 'boolean' ? { soundEnabled: prefs.soundEnabled } : {}),
    };
    this.scheduleSave();
    return account.preferences;
  }
}

export const store = new PulsoStore();
