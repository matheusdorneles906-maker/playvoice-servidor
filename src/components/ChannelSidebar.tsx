import { useState } from 'react';
import {
  ChevronDown,
  Lock,
  ChevronRight,
  Disc3,
  Hash,
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  Pause,
  PhoneOff,
  Play,
  Plus,
  Settings,
  Shield,
  SkipForward,
  UserPlus,
  Volume2,
} from 'lucide-react';
import type {
  Channel,
  ListeningRoomState,
  ServerData,
  UserProfile,
  VoiceParticipant,
} from '../../shared/types';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';

interface ChannelSidebarProps {
  server: ServerData;
  currentUser: UserProfile;
  activeChannelId: string | null;
  voiceChannelId: string | null;
  voiceByChannel: Record<string, VoiceParticipant[]>;
  listeningRoom: ListeningRoomState | null;
  muted: boolean;
  deafened: boolean;
  canManageChannels: boolean;
  onSelectChannel: (channel: Channel) => void;
  onJoinVoice: (channelId: string) => void;
  onLeaveVoice: () => void;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onOpenCreateChannel: (type: 'text' | 'voice') => void;
  onOpenServerSettings: (tab?: 'geral' | 'roles' | 'bots' | 'invites' | 'channels') => void;
  onOpenProfileModal: () => void;
  onOpenSpotifyPanel: () => void;
  onSpotifyControl: (action: 'toggle' | 'next') => void;
  unreadByChannel?: Record<string, number>;
  onOpenSettings?: () => void;
}

export function ChannelSidebar({
  server,
  currentUser,
  activeChannelId,
  voiceChannelId,
  voiceByChannel,
  listeningRoom,
  muted,
  deafened,
  canManageChannels,
  onSelectChannel,
  onJoinVoice,
  onLeaveVoice,
  onToggleMute,
  onToggleDeafen,
  onOpenCreateChannel,
  onOpenServerSettings,
  onOpenProfileModal,
  onOpenSpotifyPanel,
  onSpotifyControl,
  unreadByChannel = {},
  onOpenSettings,
}: ChannelSidebarProps) {
  const [textOpen, setTextOpen] = useState(true);
  const [voiceOpen, setVoiceOpen] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);

  const textChannels = server.channels
    .filter((c) => c.type === 'text')
    .sort((a, b) => a.position - b.position);
  const voiceChannels = server.channels
    .filter((c) => c.type === 'voice')
    .sort((a, b) => a.position - b.position);

  const activeVoiceChannel = server.channels.find((c) => c.id === voiceChannelId);

  return (
    <aside className="flex flex-col w-[248px] shrink-0 bg-[#11141B] border-r border-white/[0.06] h-full select-none">
      {server.coverUrl && (
        <img src={server.coverUrl} alt="" className="h-20 w-full object-cover shrink-0" />
      )}
      {/* Server Header */}
      <div className="relative h-14 px-4 flex items-center justify-between border-b border-white/[0.06] shrink-0">
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          className="flex items-center justify-between w-full text-left hover:text-white transition-colors min-w-0 gap-2"
        >
          <span className="font-display font-semibold text-[15px] text-white truncate">
            {server.name}
          </span>
          <ChevronDown
            className={`h-4 w-4 text-[#94A3B8] shrink-0 transition-transform duration-150 ${
              menuOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {menuOpen && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setMenuOpen(false)} />
            <div className="absolute top-12 left-3 right-3 z-40 rounded-lg bg-[#1C212C] border border-white/[0.1] p-1.5 shadow-xl space-y-0.5 text-sm">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenServerSettings('geral');
                }}
                className="w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[#E6E9F0] hover:bg-white/[0.06] transition-colors"
              >
                <span>Editar servidor / sair</span>
                <Settings className="h-4 w-4 text-[#94A3B8]" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenServerSettings('invites');
                }}
                className="w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[#4F7CFF] hover:bg-white/[0.06] transition-colors"
              >
                <span>Convidar amigos</span>
                <UserPlus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenServerSettings('roles');
                }}
                className="w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[#E6E9F0] hover:bg-white/[0.06] transition-colors"
              >
                <span>Cargos e permissões</span>
                <Shield className="h-4 w-4 text-[#94A3B8]" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenServerSettings('bots');
                }}
                className="w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[#E6E9F0] hover:bg-white/[0.06] transition-colors"
              >
                <span>Bots e comandos</span>
                <Settings className="h-4 w-4 text-[#94A3B8]" />
              </button>
              {canManageChannels && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenCreateChannel('text');
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[#E6E9F0] hover:bg-white/[0.06] transition-colors"
                >
                  <span>Criar canal</span>
                  <Plus className="h-4 w-4 text-[#94A3B8]" />
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {/* Channels List */}
      <div className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5">
        {/* Text Channels */}
        <section>
          <div className="flex items-center justify-between px-1.5 mb-1.5">
            <button
              type="button"
              onClick={() => setTextOpen((v) => !v)}
              className="flex items-center gap-1 text-xs font-medium text-[#8B95A7] hover:text-[#E6E9F0] transition-colors"
            >
              {textOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              <span>Canais de texto</span>
            </button>
            {canManageChannels && (
              <button
                type="button"
                onClick={() => onOpenCreateChannel('text')}
                title="Criar canal de texto"
                className="text-[#8B95A7] hover:text-white transition-colors p-0.5"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {textOpen && (
            <div className="space-y-0.5">
              {textChannels.map((ch) => {
                const active = ch.id === activeChannelId;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => onSelectChannel(ch)}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-sm transition-colors ${
                      active
                        ? 'bg-white/[0.09] text-white font-medium'
                        : 'text-[#94A3B8] hover:text-[#E6E9F0] hover:bg-white/[0.04]'
                    }`}
                  >
                    <Hash className="h-4 w-4 text-[#6B7689] shrink-0" />
                    <span className="truncate flex-1 text-left">{ch.name}</span>
                    {(ch.isPrivate || ch.hasPassword) && <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />}
                    {(unreadByChannel[ch.id] || 0) > 0 && !active && (
                      <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                        {unreadByChannel[ch.id] > 9 ? '9+' : unreadByChannel[ch.id]}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Voice Channels */}
        <section>
          <div className="flex items-center justify-between px-1.5 mb-1.5">
            <button
              type="button"
              onClick={() => setVoiceOpen((v) => !v)}
              className="flex items-center gap-1 text-xs font-medium text-[#8B95A7] hover:text-[#E6E9F0] transition-colors"
            >
              {voiceOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              <span>Canais de voz</span>
            </button>
            {canManageChannels && (
              <button
                type="button"
                onClick={() => onOpenCreateChannel('voice')}
                title="Criar canal de voz"
                className="text-[#8B95A7] hover:text-white transition-colors p-0.5"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {voiceOpen && (
            <div className="space-y-1">
              {voiceChannels.map((ch) => {
                const participants = voiceByChannel[ch.id] || [];
                const active = ch.id === activeChannelId;
                const connectedHere = ch.id === voiceChannelId;
                return (
                  <div key={ch.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectChannel(ch);
                        if (!connectedHere) onJoinVoice(ch.id);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-sm transition-colors ${
                        active || connectedHere
                          ? 'bg-white/[0.08] text-white font-medium'
                          : 'text-[#94A3B8] hover:text-[#E6E9F0] hover:bg-white/[0.04]'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Volume2
                          className={`h-4 w-4 shrink-0 ${
                            connectedHere ? 'text-emerald-400' : 'text-[#6B7689]'
                          }`}
                        />
                        <span className="truncate">{ch.name}</span>
                        {(ch.isPrivate || ch.hasPassword) && <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />}
                      </span>
                      {(participants.length > 0 || ch.userLimit) && (
                        <span className="text-[11px] font-mono tabular-nums text-[#6B7689] shrink-0">
                          {participants.length}
                          {ch.userLimit ? `/${ch.userLimit}` : ''}
                        </span>
                      )}
                    </button>

                    {participants.length > 0 && (
                      <div className="mt-1 ml-6 space-y-1">
                        {participants.map((p) => (
                          <div
                            key={p.userId}
                            className="flex items-center justify-between gap-2 px-2 py-1 rounded text-xs text-[#C8CFDC]"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <Avatar
                                name={p.name}
                                src={p.avatarUrl}
                                color={p.avatarColor}
                                size="xs"
                                speaking={p.speaking}
                              />
                              <span className="truncate">{p.name}</span>
                            </span>
                            {(p.muted || p.deafened) && (
                              <span className="text-rose-400 shrink-0">
                                {p.deafened ? (
                                  <HeadphoneOff className="h-3.5 w-3.5" />
                                ) : (
                                  <MicOff className="h-3.5 w-3.5" />
                                )}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Active Spotify Sync Mini-Bar */}
      {listeningRoom?.currentTrack && (
        <div className="px-3 py-2.5 border-t border-white/[0.06] bg-[#0F131A]">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onOpenSpotifyPanel}
              className="h-9 w-9 rounded-md overflow-hidden bg-[#1C212C] shrink-0 flex items-center justify-center"
              title="Abrir Ouvir Juntos"
            >
              {listeningRoom.currentTrack.coverUrl ? (
                <img
                  src={listeningRoom.currentTrack.coverUrl}
                  alt={listeningRoom.currentTrack.title}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <Disc3 className="h-4 w-4 text-[#1DB954]" />
              )}
            </button>
            <button
              type="button"
              onClick={onOpenSpotifyPanel}
              className="flex-1 min-w-0 text-left"
            >
              <div className="text-xs font-medium text-white truncate">
                {listeningRoom.currentTrack.title}
              </div>
              <div className="text-[11px] text-[#8B95A7] truncate">
                {listeningRoom.currentTrack.artist}
              </div>
            </button>
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => onSpotifyControl('toggle')}
                title={listeningRoom.isPlaying ? 'Pausar sessão' : 'Retomar sessão'}
                className="p-1.5 rounded hover:bg-white/[0.08] text-[#1DB954]"
              >
                {listeningRoom.isPlaying ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onSpotifyControl('next')}
                title="Próxima faixa"
                className="p-1.5 rounded hover:bg-white/[0.08] text-[#94A3B8] hover:text-white"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active WebRTC Voice Connection Bar */}
      {activeVoiceChannel && (
        <div className="px-3 py-2 border-t border-white/[0.06] bg-[#0D1411] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSelectChannel(activeVoiceChannel)}
            className="min-w-0 text-left"
          >
            <div className="text-xs font-medium text-emerald-400">Voz conectada</div>
            <div className="text-[11px] text-[#94A3B8] truncate">{activeVoiceChannel.name}</div>
          </button>
          <button
            type="button"
            onClick={onLeaveVoice}
            title="Desconectar da voz"
            className="p-1.5 rounded-md bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 transition-colors shrink-0"
          >
            <PhoneOff className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* User Control Dock */}
      <div className="h-14 px-2.5 border-t border-white/[0.06] bg-[#0D0F15] flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenProfileModal}
          className="flex items-center gap-2.5 min-w-0 flex-1 hover:bg-white/[0.05] rounded-md p-1 transition-colors text-left"
        >
          <Avatar
            name={currentUser.name}
            src={currentUser.avatarUrl}
            color={currentUser.avatarColor}
            size="sm"
            status={currentUser.status}
          />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate flex items-center gap-1">{currentUser.name}{currentUser.verified && <VerifiedBadge size={13} />}</div>
            <div className="text-[11px] text-[#8B95A7] truncate">
              {currentUser.activity || `@${currentUser.handle}`}
            </div>
          </div>
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={onToggleMute}
            title={muted ? 'Ativar microfone (Ctrl+M)' : 'Silenciar microfone (Ctrl+M)'}
            className={`p-1.5 rounded-md transition-colors ${
              muted
                ? 'bg-rose-500/20 text-rose-400 hover:bg-rose-500/30'
                : 'text-[#94A3B8] hover:text-white hover:bg-white/[0.08]'
            }`}
          >
            {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onToggleDeafen}
            title={deafened ? 'Ativar áudio' : 'Ensurdecer áudio'}
            className={`p-1.5 rounded-md transition-colors ${
              deafened
                ? 'bg-rose-500/20 text-rose-400 hover:bg-rose-500/30'
                : 'text-[#94A3B8] hover:text-white hover:bg-white/[0.08]'
            }`}
          >
            {deafened ? <HeadphoneOff className="h-4 w-4" /> : <Headphones className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onOpenSettings || onOpenProfileModal}
            title="Configurações"
            className="p-1.5 rounded-md text-[#94A3B8] hover:text-white hover:bg-white/[0.08] transition-colors"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}
