export type PermissionKey =
  | 'admin'
  | 'manage_channels'
  | 'manage_roles'
  | 'manage_bots'
  | 'send_messages'
  | 'connect_voice'
  | 'mute_members'
  | 'pin_messages'
  | 'create_invites';

export interface Role {
  id: string;
  name: string;
  color: string;
  position: number;
  hoist: boolean;
  permissions: PermissionKey[];
}

export type MemberStatus = 'online' | 'playing' | 'idle' | 'dnd' | 'offline' | 'invisible';

export interface UserProfile {
  id: string;
  name: string;
  handle: string;
  avatarUrl?: string;
  avatarColor: string;
  status: MemberStatus;
  activity?: string;
  bio?: string;
  verified?: boolean;
  isOwner?: boolean;
  banned?: boolean;
  banReason?: string;
  bannedAt?: number;
  bannerColor?: string;
  bannerUrl?: string;
  createdAt?: number;
  isBot?: boolean;
  botDescription?: string;
}

export interface BotCommandSpec {
  name: string;
  description: string;
  responseTemplate?: string;
}

export interface ServerBot {
  id: string;
  name: string;
  prefix: string;
  description: string;
  avatarColor: string;
  enabled: boolean;
  type: 'music' | 'games' | 'moderation' | 'custom';
  commands: BotCommandSpec[];
}

export type ChannelType = 'text' | 'voice';

export interface Channel {
  id: string;
  serverId: string;
  name: string;
  type: ChannelType;
  category: string;
  topic?: string;
  position: number;
  userLimit?: number;
  isPrivate?: boolean;
  hasPassword?: boolean;
  allowedUserIds?: string[];
}

export interface SpotifyTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationMs: number;
  coverUrl?: string;
  spotifyUrl?: string;
  spotifyUri?: string;
  addedBy: string;
}

export interface ListeningRoomState {
  serverId: string;
  currentTrack: SpotifyTrack | null;
  queue: SpotifyTrack[];
  history?: SpotifyTrack[];
  isPlaying: boolean;
  positionMs: number;
  updatedAt: number;
  hostUserId: string | null;
}

export interface PollOption {
  id: string;
  label: string;
  votes: string[];
}

export interface PollData {
  question: string;
  options: PollOption[];
  closed?: boolean;
}

export interface EmbedField {
  label: string;
  value: string;
}

export interface EmbedData {
  kind: 'info' | 'music' | 'dice' | 'poll' | 'match' | 'alert';
  title: string;
  description?: string;
  color?: string;
  fields?: EmbedField[];
  poll?: PollData;
  track?: SpotifyTrack;
}

export interface MessageReaction {
  emoji: string;
  userIds: string[];
}

export interface ReplyPreview {
  id: string;
  authorName: string;
  content: string;
}

export interface ChatMessage {
  id: string;
  channelId: string;
  serverId: string;
  authorId: string;
  authorName: string;
  authorColor: string;
  authorAvatarUrl?: string;
  isBot?: boolean;
  content: string;
  createdAt: number;
  editedAt?: number;
  replyToId?: string;
  replyPreview?: ReplyPreview;
  pinned?: boolean;
  reactions: MessageReaction[];
  embed?: EmbedData;
  mentions?: string[];
  imageUrl?: string;
  sticker?: string;
}

export interface VoiceParticipant {
  userId: string;
  name: string;
  avatarUrl?: string;
  avatarColor: string;
  muted: boolean;
  deafened: boolean;
  screenSharing: boolean;
  speaking: boolean;
  joinedAt: number;
}

export interface ServerInvite {
  code: string;
  serverId: string;
  createdBy: string;
  createdAt: number;
  uses: number;
}

export interface ServerData {
  id: string;
  name: string;
  initials: string;
  iconUrl?: string;
  iconColor: string;
  description?: string;
  coverUrl?: string;
  isPublic?: boolean;
  bannedUserIds?: string[];
  ownerId: string;
  createdAt: number;
  roles: Role[];
  channels: Channel[];
  bots: ServerBot[];
  memberRoleIds: Record<string, string[]>;
  invites: ServerInvite[];
}

export type NotificationKind = 'mention' | 'voice' | 'spotify' | 'bot' | 'role' | 'message' | 'friend' | 'call' | 'invite' | 'dm' | 'server';

export interface NotificationItem {
  id: string;
  targetUserId?: string; // undefined = broadcast to server members
  serverId?: string;
  channelId?: string;
  kind: NotificationKind;
  title: string;
  body: string;
  createdAt: number;
  readBy: string[];
}

export interface DirectMessageThread {
  id: string;
  participantIds: [string, string];
  messages: ChatMessage[];
}

export interface FriendRequest {
  id: string;
  fromUserId: string;
  toUserId: string;
  createdAt: number;
}

export interface ActivityEntry {
  id: string;
  kind: string;
  label: string;
  createdAt: number;
}

export interface PublicServerSummary {
  id: string;
  name: string;
  initials: string;
  iconUrl?: string;
  iconColor: string;
  description?: string;
  coverUrl?: string;
  memberCount: number;
}

export interface CallInfo {
  id: string;
  channelId: string;
  hostId: string;
  participantIds: string[];
  invitedIds: string[];
  startedAt: number;
  group: boolean;
}

export interface AppSnapshot {
  servers: ServerData[];
  users: UserProfile[];
  messagesByChannel: Record<string, ChatMessage[]>;
  voiceByChannel: Record<string, VoiceParticipant[]>;
  listeningByServer: Record<string, ListeningRoomState>;
  notifications: NotificationItem[];
  onlineUserIds: string[];
  friendIds?: string[];
  friendRequests?: FriendRequest[];
  dmThreads?: DirectMessageThread[];
  blockedUserIds?: string[];
  publicServers?: PublicServerSummary[];
  activity?: ActivityEntry[];
}

export interface AccountPreferences {
  lastServerId?: string;
  lastChannelId?: string;
  soundEnabled?: boolean;
}

export interface AuthSessionResponse {
  token: string;
  user: UserProfile;
  email: string;
  preferences: AccountPreferences;
  recoveryCode?: string; // só na criação da conta: mostrar uma vez e guardar
}

export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  admin: 'Administrador (acesso total)',
  manage_channels: 'Gerenciar canais',
  manage_roles: 'Gerenciar cargos',
  manage_bots: 'Gerenciar bots',
  send_messages: 'Enviar mensagens',
  connect_voice: 'Conectar em canais de voz',
  mute_members: 'Silenciar membros na voz',
  pin_messages: 'Fixar mensagens',
  create_invites: 'Criar convites',
};
