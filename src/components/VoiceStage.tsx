import { useEffect, useRef, useState } from 'react';
import {
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  SlidersHorizontal,
  SwitchCamera,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { Channel, VoiceParticipant } from '../../shared/types';
import type { RemoteScreenStream } from '../hooks/useWebRTCVoice';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';
import { limparTextoVisivel } from '../lib/texto';

interface VoiceStageProps {
  channel: Channel;
  participants: VoiceParticipant[];
  currentUserId: string;
  isConnectedHere: boolean;
  muted: boolean;
  deafened: boolean;
  screenSharing: boolean;
  noiseSuppression: boolean;
  pushToTalk: boolean;
  audioInputs: MediaDeviceInfo[];
  selectedInputId: string;
  peerVolumes: Record<string, number>;
  remoteScreens: RemoteScreenStream[];
  localScreenStream: MediaStream | null;
  canMuteOthers: boolean;
  users?: { id: string; verified?: boolean }[];
  peerStates?: Record<string, string>;
  locallyMuted?: Record<string, boolean>;
  onToggleLocalMute?: (peerId: string) => void;
  audioOutputs?: MediaDeviceInfo[];
  selectedOutputId?: string;
  onChangeOutputDevice?: (id: string) => void;
  masterVolume?: number;
  onMasterVolume?: (v: number) => void;
  onJoin: () => void;
  onLeave: () => void;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onToggleScreenShare: () => void;
  cameraOn?: boolean;
  facingMode?: 'user' | 'environment';
  videoQuality?: 'eco' | 'normal';
  localVideoStream?: MediaStream | null;
  onToggleCamera?: () => void;
  onFlipCamera?: () => void;
  onVideoQuality?: (q: 'eco' | 'normal') => void;
  // Criador invisível nesta sala (só ele vê este aviso)
  hiddenInRoom?: boolean;
  onAppear?: () => void;
  onHideAgain?: () => void;
  onChangeNoiseSuppression: (v: boolean) => void;
  onChangePushToTalk: (v: boolean) => void;
  onChangeInputDevice: (id: string) => void;
  onSetPeerVolume: (peerId: string, volume: number) => void;
  onMuteMember: (targetUserId: string) => void;
}

export function VideoTile({ stream, label, mirror = false }: { stream: MediaStream; label: string; mirror?: boolean }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => { if (ref.current) ref.current.srcObject = stream; }, [stream]);
  return (
    <div className="relative w-full aspect-[4/3] rounded-xl overflow-hidden bg-black">
      <video ref={ref} autoPlay playsInline muted className="w-full h-full object-cover" style={mirror ? { transform: 'scaleX(-1)' } : undefined} />
      <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/70 text-[11px] text-white font-medium">{label}</div>
    </div>
  );
}

function VideoSurface({ stream, label }: { stream: MediaStream; label: string }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);
  return (
    <div className="relative rounded-xl overflow-hidden bg-black border border-white/[0.08] aspect-video max-h-[380px] mx-auto w-full">
      <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-contain" />
      <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-black/70 text-xs text-white font-medium">
        Tela de {label}
      </div>
    </div>
  );
}

export function VoiceStage({
  channel,
  participants,
  currentUserId,
  isConnectedHere,
  muted,
  deafened,
  screenSharing,
  noiseSuppression,
  pushToTalk,
  audioInputs,
  selectedInputId,
  peerVolumes,
  remoteScreens,
  localScreenStream,
  canMuteOthers,
  users = [],
  peerStates = {},
  locallyMuted = {},
  onToggleLocalMute,
  audioOutputs = [],
  selectedOutputId = '',
  onChangeOutputDevice,
  masterVolume = 1,
  onMasterVolume,
  onJoin,
  onLeave,
  onToggleMute,
  onToggleDeafen,
  onToggleScreenShare,
  onChangeNoiseSuppression,
  onChangePushToTalk,
  onChangeInputDevice,
  onSetPeerVolume,
  onMuteMember,
  cameraOn = false,
  facingMode = 'user',
  videoQuality = 'normal',
  localVideoStream = null,
  onToggleCamera,
  onFlipCamera,
  onVideoQuality,
  hiddenInRoom = false,
  onAppear,
  onHideAgain,
}: VoiceStageProps) {
  const [showAudioSettings, setShowAudioSettings] = useState(false);
  const screenSharer = participants.find((x) => x.screenSharing);
  const activeScreen =
    screenSharing && localScreenStream
      ? { userId: currentUserId, stream: localScreenStream }
      : screenSharer
        ? screenSharer.userId === currentUserId
          ? localScreenStream ? { userId: currentUserId, stream: localScreenStream } : null
          : remoteScreens.find((x) => x.userId === screenSharer.userId) || null
        : null;
  const activeScreenOwner = activeScreen
    ? participants.find((p) => p.userId === activeScreen.userId)?.name || 'Você'
    : '';

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#131720]">
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 flex flex-col gap-6">
        {/* Header description */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">{channel.name}</h2>
            <p className="text-sm text-[#8B95A7]">
              {channel.topic ? limparTextoVisivel(channel.topic) : 'Canal de voz em tempo real'} ·{' '}
              <span className="font-mono tabular-nums">
                {participants.length}
                {channel.userLimit ? `/${channel.userLimit}` : ''} na sala
              </span>
            </p>
          </div>
          {isConnectedHere && (
            <button
              type="button"
              onClick={() => setShowAudioSettings((v) => !v)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#1C212C] border border-white/[0.08] text-xs font-medium text-[#E6E9F0] hover:bg-[#232936] transition-colors whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Áudio e vídeo</span>
            </button>
          )}
        </div>

        {isConnectedHere && hiddenInRoom && (
          <div className="rounded-xl bg-zinc-100/15 border border-zinc-300/40 px-4 py-3 flex flex-wrap items-center gap-3">
            <span className="text-sm font-semibold text-zinc-200">
              👻 Você está invisível nesta sala — ninguém vê você aqui. Seu microfone entrou mutado.
            </span>
            <span className="flex gap-2 ml-auto">
              <button
                type="button"
                onClick={onAppear}
                className="px-3.5 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-300 text-white text-xs font-bold"
              >
                👑 Aparecer na sala
              </button>
              <button
                type="button"
                onClick={onLeave}
                className="px-3.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-semibold"
              >
                Sair invisível
              </button>
            </span>
          </div>
        )}
        {/* Audio settings drawer */}
        {isConnectedHere && showAudioSettings && (
          <div className="rounded-xl bg-[#1C212C] border border-white/[0.08] p-4 grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[#94A3B8]">Microfone</span>
              <select
                value={selectedInputId}
                onChange={(e) => onChangeInputDevice(e.target.value)}
                className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-[#71717A]"
              >
                <option value="">Padrão do sistema</option>
                {audioInputs.map((d, idx) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Microfone ${idx + 1}`}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[#94A3B8]">Saída de áudio</span>
              <select
                value={selectedOutputId}
                onChange={(e) => onChangeOutputDevice?.(e.target.value)}
                className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-[#71717A]"
              >
                <option value="">Padrão do aparelho</option>
                {audioOutputs.map((d, idx) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Saída ${idx + 1}`}
                  </option>
                ))}
              </select>
              {audioOutputs.length === 0 && (
                <span className="block text-[10px] text-[#6B7689]">Este aparelho não oferece troca de saída.</span>
              )}
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[#94A3B8]">Volume geral · {Math.round(masterVolume * 100)}%</span>
              <input type="range" min={0} max={1} step={0.05} value={masterVolume} onChange={(e) => onMasterVolume?.(Number(e.target.value))} className="w-full accent-[#71717A]" />
            </label>
            <label className="flex items-center justify-between gap-3 bg-[#11141B] border border-white/[0.06] rounded-lg px-3 py-2 cursor-pointer">
              <div>
                <div className="text-xs font-medium text-white">Supressão de ruído</div>
                <div className="text-[11px] text-[#8B95A7]">Reduz teclado e vento</div>
              </div>
              <input
                type="checkbox"
                checked={noiseSuppression}
                onChange={(e) => onChangeNoiseSuppression(e.target.checked)}
                className="h-4 w-4 accent-[#71717A]"
              />
            </label>

            <label className="flex items-center justify-between gap-3 bg-[#11141B] border border-white/[0.06] rounded-lg px-3 py-2 cursor-pointer">
              <div>
                <div className="text-xs font-medium text-white">Apertar para falar</div>
                <div className="text-[11px] text-[#8B95A7]">Segure Espaço para falar</div>
              </div>
              <input
                type="checkbox"
                checked={pushToTalk}
                onChange={(e) => onChangePushToTalk(e.target.checked)}
                className="h-4 w-4 accent-[#71717A]"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-[#94A3B8]">Qualidade do vídeo</span>
              <select
                value={videoQuality}
                onChange={(e) => onVideoQuality?.(e.target.value as 'eco' | 'normal')}
                className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-[#71717A]"
              >
                <option value="eco">Econômica (gasta menos internet)</option>
                <option value="normal">Normal (imagem mais bonita)</option>
              </select>
            </label>
          </div>
        )}

        {/* Active Screen Share */}
        {activeScreen && <VideoSurface stream={activeScreen.stream} label={activeScreenOwner} />}

        {/* Participants Grid */}
        {participants.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center py-12 gap-4">
            <div className="h-16 w-16 rounded-2xl bg-[#1C212C] border border-white/[0.08] flex items-center justify-center text-[#71717A]">
              <Volume2 className="h-7 w-7" />
            </div>
            <div className="space-y-1 max-w-sm">
              <h3 className="font-display font-semibold text-base text-white">
                Ninguém na sala ainda
              </h3>
              <p className="text-sm text-[#8B95A7]">
                Entre agora para iniciar uma chamada de voz em tempo real com seus amigos.
              </p>
            </div>
            <button
              type="button"
              onClick={onJoin}
              className="px-5 py-2.5 rounded-lg bg-[#71717A] hover:bg-[#628BFF] text-white text-sm font-medium transition-colors"
            >
              Entrar na chamada
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {participants.map((p) => {
              const isSelf = p.userId === currentUserId;
              const vol = peerVolumes[p.userId] ?? 1;
              return (
                <div
                  key={p.userId}
                  className={`rounded-[24px] p-5 bg-[#1C212C] border transition-all flex flex-col items-center justify-between gap-4 min-h-[196px] shadow-[0_14px_36px_rgba(0,0,0,0.28)] ${
                    p.speaking
                      ? 'border-emerald-400/70 bg-[#1B2523]'
                      : 'border-white/[0.06]'
                  }`}
                >
                  <div className="flex-1 w-full flex flex-col items-center justify-center gap-3">
                    {(() => {
                      const vStream = isSelf
                        ? cameraOn ? localVideoStream : null
                        : p.cameraOn ? remoteScreens.find((x) => x.userId === p.userId)?.stream : null;
                      return vStream ? (
                        <VideoTile stream={vStream} label={isSelf ? 'Você 📹' : `${p.name} 📹`} mirror={isSelf && facingMode === 'user'} />
                      ) : null;
                    })()}
                    {!(isSelf ? cameraOn : p.cameraOn) && (
                    <Avatar
                      name={p.name}
                      src={p.avatarUrl}
                      color={p.avatarColor}
                      size="xl"
                      speaking={p.speaking}
                    />
                    )}
                    <div className="text-center">
                      <div className="text-sm font-semibold text-white flex items-center justify-center gap-1.5">
                        {p.name} {isSelf ? '(você)' : ''}
                        {users.find((u) => u.id === p.userId)?.verified && <VerifiedBadge size={14} />}

                      </div>
                      <div className="text-xs text-[#8B95A7] flex items-center justify-center gap-1.5 mt-0.5">
                        {p.screenSharing || (isSelf && screenSharing) ? (
                          <span className="text-zinc-300 font-semibold">🖥️ Compartilhando a tela</span>
                        ) : p.cameraOn ? (
                          <span className="text-emerald-400 font-semibold">📹 Câmera ligada</span>
                        ) : p.deafened ? (
                          <>
                            <HeadphoneOff className="h-3.5 w-3.5 text-rose-400" />
                            <span>Ensurdecido</span>
                          </>
                        ) : p.muted ? (
                          <>
                            <MicOff className="h-3.5 w-3.5 text-rose-400" />
                            <span>Silenciado</span>
                          </>
                        ) : p.speaking ? (
                          <span className="flex items-end gap-0.5 h-4" aria-label="Falando">
                            {[0, 1, 2, 3, 4].map((i) => (
                              <span key={i} className="pv-wave-bar w-1 rounded-full bg-emerald-400" style={{ height: 14, animationDelay: `${i * 0.11}s` }} />
                            ))}
                          </span>
                        ) : (
                          <span>
                            {isSelf
                              ? 'Conectado'
                              : peerStates[p.userId] === 'connected'
                                ? '🟢 Conectado'
                                : peerStates[p.userId]
                                  ? `🟡 ${peerStates[p.userId]}`
                                  : 'Conectado'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {!isSelf && isConnectedHere && (
                    <div className="w-full flex items-center gap-2 pt-2 border-t border-white/[0.06]">
                      <Volume2 className="h-3.5 w-3.5 text-[#8B95A7] shrink-0" />
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={Math.min(1, vol)}
                        onChange={(e) => onSetPeerVolume(p.userId, Number(e.target.value))}
                        aria-label={`Volume de ${p.name}`}
                        className="flex-1 accent-[#71717A] h-1"
                      />
                      <button
                        type="button"
                        onClick={() => onToggleLocalMute?.(p.userId)}
                        title={locallyMuted[p.userId] ? `Ouvir ${p.name} de novo` : `Silenciar ${p.name} só para mim`}
                        className={`p-1.5 rounded shrink-0 ${locallyMuted[p.userId] ? 'bg-rose-500/20 text-rose-400' : 'hover:bg-white/[0.08] text-[#8B95A7]'}`}
                      >
                        <VolumeX className="h-4 w-4" />
                      </button>
                      {canMuteOthers && !p.muted && (
                        <button
                          type="button"
                          onClick={() => onMuteMember(p.userId)}
                          title={`Silenciar ${p.name}`}
                          className="p-1 rounded hover:bg-rose-500/20 text-[#8B95A7] hover:text-rose-400 transition-colors"
                        >
                          <VolumeX className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Voice Controls Dock */}
      <div className="mx-3 sm:mx-6 mb-3 px-4 py-3 rounded-[28px] pv-glass flex flex-wrap items-center justify-center gap-3 shrink-0">
        {!isConnectedHere ? (
          <button
            type="button"
            onClick={onJoin}
            className="flex items-center gap-2 px-6 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium transition-colors"
          >
            <Mic className="h-4 w-4" />
            <span>Entrar em {channel.name}</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={onToggleMute}
              title={muted ? 'Ativar microfone' : 'Silenciar microfone'}
              className={`h-11 w-11 rounded-full flex items-center justify-center transition-colors ${
                muted
                  ? 'bg-rose-500 text-white hover:bg-rose-600'
                  : 'bg-[#1C212C] text-white hover:bg-[#283041]'
              }`}
            >
              {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>

            <button
              type="button"
              onClick={onToggleDeafen}
              title={deafened ? 'Ativar áudio' : 'Ensurdecer'}
              className={`h-11 w-11 rounded-full flex items-center justify-center transition-colors ${
                deafened
                  ? 'bg-rose-500 text-white hover:bg-rose-600'
                  : 'bg-[#1C212C] text-white hover:bg-[#283041]'
              }`}
            >
              {deafened ? <HeadphoneOff className="h-5 w-5" /> : <Headphones className="h-5 w-5" />}
            </button>

            <button
              type="button"
              onClick={onToggleCamera}
              title={cameraOn ? 'Desligar câmera' : 'Ligar câmera (chamada de vídeo)'}
              aria-label={cameraOn ? 'Desligar câmera' : 'Ligar câmera'}
              className={`h-11 w-11 rounded-full flex items-center justify-center transition-colors ${
                cameraOn ? 'bg-emerald-500 text-white hover:bg-emerald-600' : 'bg-[#1C212C] text-white hover:bg-[#283041]'
              }`}
            >
              {cameraOn ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
            </button>
            {cameraOn && (
              <button
                type="button"
                onClick={onFlipCamera}
                title="Virar câmera (frontal/traseira)"
                aria-label="Virar câmera"
                className="h-11 w-11 rounded-full flex items-center justify-center bg-[#1C212C] text-white hover:bg-[#283041] transition-colors"
              >
                <SwitchCamera className="h-5 w-5" />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleScreenShare}
              title={screenSharing ? 'Parar compartilhamento de tela' : 'Compartilhar tela'}
              className={`h-11 w-11 rounded-full flex items-center justify-center transition-colors ${
                screenSharing
                  ? 'bg-[#71717A] text-white hover:bg-[#628BFF]'
                  : 'bg-[#1C212C] text-white hover:bg-[#283041]'
              }`}
            >
              <MonitorUp className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={onLeave}
              title="Sair da chamada"
              className="h-11 px-5 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium flex items-center gap-2 transition-colors"
            >
              <PhoneOff className="h-4 w-4" />
              <span>Desconectar</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
