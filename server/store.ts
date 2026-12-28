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
  ModerationIncident,
  NotificationItem,
  PermissionKey,
  Role,
  ServerBot,
  ServerData,
  UserProfile,
} from '../shared/types.ts';
import type { StoredAccount, StoredSession } from './auth.ts';
import { SESSION_TTL_MS, sha256Hex } from './auth.ts';
import {
  createPostgresPersistence,
  scrubDbError,
  type StatePersistence,
} from './persistence.ts';

export interface PersistedState {
  servers: ServerData[];
  users: UserProfile[];
  accounts: StoredAccount[];
  sessions: StoredSession[];
  messagesByChannel: Record<string, ChatMessage[]>;
  listeningByServer: Record<string, ListeningRoomState>;
  notifications: NotificationItem[];
  // RS DISCORD 2.0 (adicionados sem apagar o estado existente)
  friendships: Record<string, string[]>;
  friendRequests: FriendRequest[];
  dmThreads: DirectMessageThread[];
  blockedByUser: Record<string, string[]>;
  reports: { id: string; reporterId: string; targetUserId: string; reason: string; context?: string; createdAt: number }[];
  activityByUser: Record<string, ActivityEntry[]>;
  channelPasswords: Record<string, string>;
  ownerUserId?: string | null;
  // Ocorrências do bot Guardião (palavrões) — só o criador vê
  moderationIncidents: ModerationIncident[];
  // Bots opcionais: migração única que tira os bots automáticos antigos
  botsOptionalMigrated?: boolean;
  // Perfis de exemplo sem conta removidos (Admin só lista contas reais)
  demoProfilesRemoved?: boolean;
  // Reset único pedido pelo Matheus ("começar do zero", mesmo endereço):
  // guarda qual reset já rodou para nunca apagar de novo em reinício/deploy.
  appliedResetId?: string;
  // Tickets de entrada de uso único (botão "Entrar na minha conta" do
  // Admin abre o RS Discord já logado). Só o hash fica guardado.
  loginTickets: StoredLoginTicket[];
  // Conta nova pelo Google aguardando completar nome/@ no app (uso único)
  googleSetups: StoredGoogleSetup[];
}

export interface StoredGoogleSetup {
  tokenHash: string;
  googleId: string;
  email: string;
  name: string;
  picture?: string;
  createdAt: number;
  expiresAt: number;
  usedAt?: number;
}

export interface StoredLoginTicket {
  tokenHash: string;
  userId: string;
  accountId: string;
  createdAt: number;
  expiresAt: number;
  usedAt?: number;
}

// Reset único de 2026-12-27 (segundo reset, pedido de novo pelo Matheus): apaga TODOS os dados uma única vez e volta
// ao estado inicial limpo. Depois de aplicado, o id fica gravado no
// store persistido e nenhum boot seguinte apaga de novo.
export const RESET_ID = '2026-12-28-zero-4';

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
      color: '#FAFAFA',
      position: 100,
      hoist: true,
      permissions: ['admin'],
    },
    {
      id: makeId('role'),
      name: 'Admin',
      color: '#D4D4D8',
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
      color: '#A1A1AA',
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
      name: 'DJ RS Discord',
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
      avatarColor: '#52525B',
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
      description: 'Cuida das salas: detecta palavrões no chat, apaga/avisa e registra ocorrência pro criador. Também ajuda com avisos e comandos.',
      avatarColor: '#3F3F46',
      enabled: true,
      type: 'moderation',
      guardAction: 'delete_warn',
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
  // SEM perfis de exemplo: servidor novo nasce sem nenhum usuário.
  // Só aparece gente de verdade, que criou conta no RS Discord.
  const users: UserProfile[] = [];

  // Server 1: Toca do Squad
  const s1Roles = createDefaultRoles();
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
    iconColor: '#3F3F46',
    description: 'Ponto de encontro principal para jogar, trocar ideia e ouvir música juntos.',
    ownerId: '', // sem dono até o criador reivindicar no Admin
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
    memberRoleIds: {},
    invites: [
      {
        code: 'SQUAD26',
        serverId: s1Id,
        createdBy: '',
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
    iconColor: '#52525B',
    description: 'Playlists compartilhadas, sessões noturnas e recomendações do Spotify.',
    ownerId: '', // sem dono até o criador reivindicar no Admin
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
    memberRoleIds: {},
    invites: [
      {
        code: 'BEATS99',
        serverId: s2Id,
        createdBy: '',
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
    iconColor: '#27272A',
    description: 'Servidor focado em ranqueadas, estratégias de mapa e sorteio de times.',
    ownerId: '', // sem dono até o criador reivindicar no Admin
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
    memberRoleIds: {},
    invites: [
      {
        code: 'ARENA05',
        serverId: s3Id,
        createdBy: '',
        createdAt: now - 86400000,
        uses: 1,
      },
    ],
  };

  const messagesByChannel: Record<string, ChatMessage[]> = {};

  const defaultTrack = {
    id: '4cOdK2wGLETKBW3PvgPWqT',
    title: 'Sessão Noturna — Lo-Fi Focus',
    artist: 'DJ RS Discord · Cole um link do Spotify para trocar',
    album: 'Lounge Beats',
    durationMs: 213000,
    coverUrl: '',
    spotifyUrl: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT',
    spotifyUri: 'spotify:track:4cOdK2wGLETKBW3PvgPWqT',
    addedBy: 'RS Discord',
  };

  const listeningByServer: Record<string, ListeningRoomState> = {
    [s1Id]: {
      serverId: s1Id,
      currentTrack: defaultTrack,
      queue: [],
      isPlaying: false,
      positionMs: 0,
      updatedAt: now,
      hostUserId: null,
    },
    [s2Id]: {
      serverId: s2Id,
      currentTrack: defaultTrack,
      queue: [],
      isPlaying: false,
      positionMs: 0,
      updatedAt: now,
      hostUserId: null,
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

  const notifications: NotificationItem[] = [];

  return {
    servers: [server1, server2, server3],
    users,
    accounts: [],
    sessions: [],
    messagesByChannel,
    listeningByServer,
    notifications,
    friendships: {},
    friendRequests: [],
    dmThreads: [],
    blockedByUser: {},
    reports: [],
    activityByUser: {},
    channelPasswords: {},
    ownerUserId: null,
    moderationIncidents: [],
    loginTickets: [],
    googleSetups: [],
    botsOptionalMigrated: true,
    demoProfilesRemoved: true,
    appliedResetId: RESET_ID,
  };
}

// Migração PERFIS DE EXEMPLO: remove perfis "sem conta" (seed/demo:
// anfitriao, anaclara, rafa, brunox e qualquer outro sem conta cadastrada).
// Conta de verdade NUNCA é apagada: quem tem conta fica, mesmo se o @
// coincidir com um @ de exemplo. Servidores/canais/mensagens das pessoas
// ficam; mensagens dos perfis demo saem para o chat não quebrar.
function removeDemoProfiles(state: PersistedState): boolean {
  const accountUserIds = new Set((state.accounts || []).map((a) => a.userId));
  const demoUsers = (state.users || []).filter((u) => !accountUserIds.has(u.id));
  if (demoUsers.length === 0) {
    if (!state.demoProfilesRemoved) state.demoProfilesRemoved = true;
    return false;
  }
  const demoIds = new Set(demoUsers.map((u) => u.id));
  const demoNames = demoUsers.map((u) => u.name).filter(Boolean);
  const realOwnerId =
    state.ownerUserId && accountUserIds.has(state.ownerUserId) ? state.ownerUserId : null;
  if (state.ownerUserId && demoIds.has(state.ownerUserId)) state.ownerUserId = null;

  state.users = state.users.filter((u) => !demoIds.has(u.id));
  state.sessions = (state.sessions || []).filter((x) => !demoIds.has(x.userId));

  for (const srv of state.servers || []) {
    for (const id of demoIds) delete srv.memberRoleIds?.[id];
    if (Array.isArray(srv.bannedUserIds)) {
      srv.bannedUserIds = srv.bannedUserIds.filter((id) => !demoIds.has(id));
    }
    for (const ch of srv.channels || []) {
      if (Array.isArray(ch.allowedUserIds)) {
        ch.allowedUserIds = ch.allowedUserIds.filter((id) => !demoIds.has(id));
      }
    }
    for (const inv of srv.invites || []) {
      if (demoIds.has(inv.createdBy)) inv.createdBy = realOwnerId || '';
    }
    if (demoIds.has(srv.ownerId)) {
      // Servidor de exemplo passa para o criador de verdade (se já houver);
      // sem criador ainda, fica sem dono até reivindicar no Admin.
      srv.ownerId = realOwnerId || '';
      if (realOwnerId) {
        const founder = srv.roles?.[0];
        const current = new Set(srv.memberRoleIds[realOwnerId] || []);
        if (founder) current.add(founder.id);
        srv.memberRoleIds[realOwnerId] = Array.from(current);
      }
    }
  }

  // Mensagens dos perfis demo saem; referências a elas são limpas
  const removedMsgIds = new Set<string>();
  const cleanMessages = (list: ChatMessage[] | undefined): ChatMessage[] =>
    (list || []).filter((m) => {
      if (demoIds.has(m.authorId)) {
        removedMsgIds.add(m.id);
        return false;
      }
      return true;
    });
  for (const channelId of Object.keys(state.messagesByChannel || {})) {
    state.messagesByChannel[channelId] = cleanMessages(state.messagesByChannel[channelId]);
  }
  state.dmThreads = (state.dmThreads || []).filter(
    (t) => !t.participantIds.some((id) => demoIds.has(id)),
  );
  const scrubMessage = (m: ChatMessage) => {
    m.reactions = (m.reactions || []).map((r) => ({
      ...r,
      userIds: (r.userIds || []).filter((id) => !demoIds.has(id)),
    }));
    if (Array.isArray(m.mentions)) m.mentions = m.mentions.filter((id) => !demoIds.has(id));
    if (m.replyToId && removedMsgIds.has(m.replyToId)) {
      delete m.replyToId;
      delete m.replyPreview;
    }
    for (const opt of m.embed?.poll?.options || []) {
      opt.votes = (opt.votes || []).filter((id) => !demoIds.has(id));
    }
  };
  for (const list of Object.values(state.messagesByChannel || {})) list.forEach(scrubMessage);
  for (const t of state.dmThreads) t.messages.forEach(scrubMessage);

  state.friendships = Object.fromEntries(
    Object.entries(state.friendships || {})
      .filter(([id]) => !demoIds.has(id))
      .map(([id, list]) => [id, (list || []).filter((x) => !demoIds.has(x))]),
  );
  state.friendRequests = (state.friendRequests || []).filter(
    (r) => !demoIds.has(r.fromUserId) && !demoIds.has(r.toUserId),
  );
  state.blockedByUser = Object.fromEntries(
    Object.entries(state.blockedByUser || {})
      .filter(([id]) => !demoIds.has(id))
      .map(([id, list]) => [id, (list || []).filter((x) => !demoIds.has(x))]),
  );
  state.reports = (state.reports || []).filter(
    (r) => !demoIds.has(r.reporterId) && !demoIds.has(r.targetUserId),
  );
  for (const id of demoIds) delete state.activityByUser?.[id];
  state.notifications = (state.notifications || [])
    .filter((n) => !(n.targetUserId && demoIds.has(n.targetUserId)))
    .filter(
      (n) =>
        n.targetUserId ||
        !demoNames.some((name) => (n.body || '').includes(name) || (n.title || '').includes(name)),
    )
    .map((n) => ({ ...n, readBy: (n.readBy || []).filter((id) => !demoIds.has(id)) }));
  for (const room of Object.values(state.listeningByServer || {})) {
    if (room.hostUserId && demoIds.has(room.hostUserId)) room.hostUserId = null;
  }

  state.demoProfilesRemoved = true;
  console.log(
    `[playvoice] perfis de exemplo sem conta removidos: ${demoUsers.map((u) => '@' + u.handle).join(', ')}`,
  );
  return true;
}

class PulsoStore {
  state: PersistedState;
  private saveTimer: NodeJS.Timeout | null = null;
  private db: StatePersistence | null = null;
  private dbSaveChain: Promise<void> = Promise.resolve();
  private dbSaveQueued = false;
  private dbRetryTimer: NodeJS.Timeout | null = null;
  // Último erro ao ligar o banco (sem segredo), exposto no /api/health
  // como storageError para diagnosticar sem precisar dos logs do Render.
  storageError: string | null = null;

  constructor() {
    this.state = this.load();
  }

  // 'postgres' quando DATABASE_URL está ligado (conta sobrevive a
  // reinício/redeploy); 'json' no disco local temporário.
  get storageKind(): 'postgres' | 'json' {
    return this.db ? 'postgres' : 'json';
  }

  // Liga o banco externo (se DATABASE_URL existir) ANTES de abrir a porta.
  // Primeira subida com banco: migra o estado atual do JSON para o banco,
  // sem apagar nada. Nas seguintes, o banco é a fonte da verdade e o JSON
  // vira só uma cópia local de reserva.
  async initPersistence(): Promise<void> {
    const databaseUrl = process.env['DATABASE_URL']?.trim();
    if (!databaseUrl) {
      console.log('[rsdiscord] armazenamento: JSON local (sem DATABASE_URL)');
      return;
    }
    // Neon gratuito acorda o compute na primeira conexão e o Render pode
    // ter um soluço de rede na subida: tenta algumas vezes antes de
    // desistir, e se mesmo assim falhar continua tentando em segundo
    // plano (antes, uma falha na subida deixava o app no JSON para
    // sempre, até o próximo reinício).
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await this.connectPostgres(databaseUrl, true);
        return;
      } catch (err) {
        this.storageError = scrubDbError(err);
        console.error(`[rsdiscord] tentativa ${attempt}/2 de ligar o Postgres falhou:`, this.storageError);
        if (attempt < 2) await new Promise((r) => setTimeout(r, 2000));
      }
    }
    console.error('[rsdiscord] seguindo no JSON local; nova tentativa em segundo plano a cada 60s');
    this.scheduleDbRetry(databaseUrl);
  }

  private scheduleDbRetry(databaseUrl: string): void {
    if (this.dbRetryTimer || this.db) return;
    this.dbRetryTimer = setTimeout(() => {
      this.dbRetryTimer = null;
      // Em segundo plano o estado vivo é a verdade: grava ele no banco
      // (não sobrescreve contas criadas enquanto estava no JSON).
      this.connectPostgres(databaseUrl, false)
        .then(() => console.log('[rsdiscord] Postgres ligado na nova tentativa; estado migrado'))
        .catch((err) => {
          this.storageError = scrubDbError(err);
          console.error('[rsdiscord] nova tentativa do Postgres falhou:', this.storageError);
          this.scheduleDbRetry(databaseUrl);
        });
    }, 60_000);
    this.dbRetryTimer.unref?.();
  }

  private async connectPostgres(databaseUrl: string, loadFromDb: boolean): Promise<void> {
    const persistence = await createPostgresPersistence(databaseUrl);
    const raw = await persistence.load();
    this.db = persistence;
    this.storageError = null;
    if (loadFromDb && raw) {
      const parsed = JSON.parse(raw) as PersistedState;
      if (parsed && Array.isArray(parsed.servers) && Array.isArray(parsed.users)) {
        this.state = this.normalize(parsed);
        console.log('[rsdiscord] armazenamento: Postgres (estado carregado do banco)');
      } else {
        console.error('[rsdiscord] estado do banco inválido; mantendo o estado local e regravando');
      }
    } else {
      console.log('[rsdiscord] armazenamento: Postgres (migrando o estado atual para o banco)');
    }
    this.persistNow(this.state);
    await this.dbSaveChain;
  }

  private load(): PersistedState {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        const parsed = JSON.parse(raw) as PersistedState;
        if (parsed && Array.isArray(parsed.servers) && Array.isArray(parsed.users)) {
          return this.normalize(parsed);
        }
      }
    } catch (err) {
      console.error('Failed to load store, creating fresh state:', err);
    }
    const fresh = buildInitialState();
    this.persistNow(fresh);
    return fresh;
  }

  // Reset único + migrações, igual para estado vindo do JSON ou do banco.
  private normalize(parsed: PersistedState): PersistedState {
    {
          // RESET ÚNICO (pedido do Matheus: começar do zero, mesmo endereço):
          // se este reset ainda não rodou, descarta todos os dados antigos
          // (contas, sessões, servidores, canais, mensagens, amigos,
          // verificados, banidos, criador reivindicado) e volta ao estado
          // inicial limpo — sem perfis de exemplo, sem bot forçado e com o
          // criador NÃO reivindicado (ele reivindica pelo Admin).
          if (parsed.appliedResetId !== RESET_ID) {
            const fresh = buildInitialState();
            this.persistNow(fresh);
            console.log(`[playvoice] reset único ${RESET_ID} aplicado: dados zerados, começando do zero`);
            return fresh;
          }
          if (!Array.isArray(parsed.accounts)) parsed.accounts = [];
          if (!Array.isArray(parsed.sessions)) parsed.sessions = [];
          // Migração RS DISCORD 2.0: completa campos novos sem tocar nos dados existentes
          if (!parsed.friendships) parsed.friendships = {};
          if (!Array.isArray(parsed.friendRequests)) parsed.friendRequests = [];
          if (!Array.isArray(parsed.dmThreads)) parsed.dmThreads = [];
          if (!parsed.blockedByUser) parsed.blockedByUser = {};
          if (!Array.isArray(parsed.reports)) parsed.reports = [];
          if (!parsed.activityByUser) parsed.activityByUser = {};
          if (!parsed.channelPasswords) parsed.channelPasswords = {};
          if (!Array.isArray(parsed.moderationIncidents)) parsed.moderationIncidents = [];
          if (!Array.isArray(parsed.loginTickets)) parsed.loginTickets = [];
          if (!Array.isArray(parsed.googleSetups)) parsed.googleSetups = [];
          if (parsed.ownerUserId === undefined) parsed.ownerUserId = null;
          // Migração PERFIS DE EXEMPLO: fora perfis sem conta (demo/seed).
          // Contas reais (inclusive a do criador) ficam intactas.
          const demoRemoved = removeDemoProfiles(parsed);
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
          // Prune expired sessions/tickets on boot
          const now = Date.now();
          parsed.sessions = parsed.sessions.filter((s) => s.expiresAt > now);
          parsed.loginTickets = (parsed.loginTickets || []).filter(
            (t) => !t.usedAt && t.expiresAt > now,
          );
          parsed.googleSetups = (parsed.googleSetups || []).filter(
            (t) => !t.usedAt && t.expiresAt > now,
          );
          if (demoRemoved) this.persistNow(parsed);
          return parsed;
    }
  }

  scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.persistNow(this.state);
    }, 250);
  }

  private persistNow(snapshot: PersistedState): void {
    const json = JSON.stringify(snapshot, null, 2);
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmp = `${DATA_FILE}.tmp`;
      fs.writeFileSync(tmp, json, 'utf8');
      fs.renameSync(tmp, DATA_FILE);
    } catch (err) {
      console.error('Failed to persist store:', err);
    }
    if (this.db) this.queueDbSave();
  }

  // Grava no banco em fila (uma gravação por vez, sempre o estado mais
  // novo). Falha de rede não perde o próximo salvamento: tenta de novo
  // com o estado atual.
  private queueDbSave(): void {
    if (!this.db || this.dbSaveQueued) return;
    this.dbSaveQueued = true;
    this.dbSaveChain = this.dbSaveChain.then(async () => {
      this.dbSaveQueued = false;
      if (!this.db) return;
      try {
        await this.db.save(JSON.stringify(this.state));
        this.storageError = null;
      } catch (err) {
        this.storageError = scrubDbError(err);
        console.error('[rsdiscord] falha ao gravar no Postgres (JSON local continua salvo):', this.storageError);
      }
    });
  }

  // Espera a gravação no banco terminar (testes/encerramento limpo).
  async flushPersistence(): Promise<void> {
    this.persistNow(this.state);
    await this.dbSaveChain;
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
    // Conta salva permanente: sessão usada renova a validade sozinha,
    // então quem entra todo dia nunca é deslogado por expiração.
    if (session.expiresAt - now < SESSION_TTL_MS - 24 * 60 * 60 * 1000) {
      session.expiresAt = now + SESSION_TTL_MS;
      this.scheduleSave();
    }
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
