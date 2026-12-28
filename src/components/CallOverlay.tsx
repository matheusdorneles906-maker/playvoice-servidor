import { useEffect, useState } from 'react';
import { HeadphoneOff, Headphones, Mic, MicOff, MonitorUp, Phone, PhoneOff, SwitchCamera, UserPlus, Video, VideoOff } from 'lucide-react';
import type { CallInfo, UserProfile, VoiceParticipant } from '../../shared/types';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';
import { VideoTile } from './VoiceStage';
import type { RemoteScreenStream } from '../hooks/useWebRTCVoice';

interface CallOverlayProps {
  incoming: { call: CallInfo; fromUser: UserProfile } | null;
  activeCall: CallInfo | null;
  participants: VoiceParticipant[];
  users: UserProfile[];
  currentUserId: string;
  muted: boolean;
  deafened: boolean;
  friends: UserProfile[];
  onAccept: () => void;
  onDecline: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onAddFriend: (userId: string) => void;
  cameraOn?: boolean;
  screenSharing?: boolean;
  facingMode?: 'user' | 'environment';
  localVideoStream?: MediaStream | null;
  localScreenStream?: MediaStream | null;
  remoteVideos?: RemoteScreenStream[];
  onToggleCamera?: () => void;
  onFlipCamera?: () => void;
  onToggleScreenShare?: () => void;
}

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function CallOverlay(props: CallOverlayProps) {
  const [now, setNow] = useState(Date.now());
  const [showAdd, setShowAdd] = useState(false);
  const { incoming, activeCall } = props;

  useEffect(() => {
    if (!activeCall && !incoming) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [activeCall, incoming]);

  if (incoming && !activeCall) {
    const from = incoming.fromUser;
    return (
      <div className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-md flex items-center justify-center p-5 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-[calc(1.25rem+env(safe-area-inset-bottom))] pv-fade overflow-y-auto">
        <div className="w-full max-w-sm pv-glass rounded-[28px] p-7 text-center space-y-5 pv-rise">
          <div className="flex justify-center">
            <div className="pv-speaking-ring rounded-full">
              <Avatar name={from.name} src={from.avatarUrl} color={from.avatarColor} size="xl" />
            </div>
          </div>
          <div>
            <div className="font-display font-bold text-white text-xl flex items-center justify-center gap-1.5">
              {from.name}
              {from.verified && <VerifiedBadge size={19} />}

            </div>
            <p className="text-sm text-[#94A3B8] mt-1">
              {incoming.call.group ? 'Chamada em grupo no RS Discord…' : 'Chamando no RS Discord…'}
            </p>
          </div>
          <div className="flex items-center justify-center gap-6">
            <button
              type="button"
              onClick={props.onDecline}
              className="h-16 w-16 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-lg"
              aria-label="Recusar chamada"
            >
              <PhoneOff className="h-7 w-7" />
            </button>
            <button
              type="button"
              onClick={props.onAccept}
              className="h-16 w-16 rounded-full bg-emerald-500 hover:bg-emerald-400 text-white flex items-center justify-center shadow-lg animate-bounce"
              aria-label="Aceitar chamada"
            >
              <Phone className="h-7 w-7" />
            </button>
          </div>
          <p className="text-[11px] text-[#6B7689]">Recusar · Aceitar</p>
        </div>
      </div>
    );
  }

  if (!activeCall) return null;

  const byId = new Map(props.users.map((u) => [u.id, u]));
  const waiting = activeCall.invitedIds
    .map((id) => byId.get(id))
    .filter(Boolean) as UserProfile[];
  const addable = props.friends.filter(
    (f) => !activeCall.participantIds.includes(f.id) && !activeCall.invitedIds.includes(f.id),
  );

  return (
    <div className="fixed inset-0 z-[85] bg-black/75 backdrop-blur-md flex items-end sm:items-center justify-center sm:p-5 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pv-fade">
      <div className="w-full max-w-md pv-glass rounded-t-[28px] sm:rounded-[28px] p-6 space-y-5 pv-rise max-h-[92dvh] overflow-y-auto">
        <div className="text-center">
          <div className="font-display font-bold text-white text-lg">
            {activeCall.group ? 'Chamada em grupo' : 'Chamada de voz'}
          </div>
          <div className="text-sm text-emerald-400 font-mono tabular-nums">
            {formatDuration(now - activeCall.startedAt)}
            {waiting.length > 0 ? ` · chamando ${waiting.map((u) => u.name).join(', ')}…` : ''}
          </div>
        </div>

        {(() => {
          const sharer = props.participants.find((x) => x.screenSharing);
          if (!sharer) return null;
          const stream = sharer.userId === props.currentUserId
            ? props.localScreenStream
            : props.remoteVideos?.find((x) => x.userId === sharer.userId)?.stream;
          return stream ? (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-zinc-300 text-center">🖥️ {sharer.userId === props.currentUserId ? 'Você está compartilhando a tela' : `${sharer.name} está compartilhando a tela`}</div>
              <VideoTile stream={stream} label={`Tela de ${sharer.name}`} />
            </div>
          ) : null;
        })()}
        <div className="grid grid-cols-2 gap-3">
          {props.participants.map((p) => {
            const u = byId.get(p.userId);
            return (
              <div
                key={p.userId}
                className={`rounded-3xl p-4 flex flex-col items-center gap-2 border ${
                  p.speaking ? 'border-emerald-400/70 bg-emerald-400/10' : 'border-white/[0.08] bg-white/[0.04]'
                }`}
              >
                {(() => {
                  const isSelf = p.userId === props.currentUserId;
                  const vStream = isSelf
                    ? props.cameraOn ? props.localVideoStream : null
                    : p.cameraOn ? props.remoteVideos?.find((x) => x.userId === p.userId)?.stream : null;
                  return vStream
                    ? <VideoTile stream={vStream} label={isSelf ? 'Você 📹' : `${p.name} 📹`} mirror={isSelf && props.facingMode === 'user'} />
                    : <Avatar name={p.name} src={p.avatarUrl} color={p.avatarColor} size="lg" speaking={p.speaking} />;
                })()}
                <div className="text-sm font-medium text-white flex items-center gap-1 truncate max-w-full">
                  {p.name}
                  {u?.verified && <VerifiedBadge size={14} />}
                  {p.userId === props.currentUserId ? ' (você)' : ''}
                </div>
                {p.speaking ? (
                  <span className="flex items-end gap-0.5 h-4" aria-label="Falando">
                    {[0, 1, 2, 3].map((i) => (
                      <span
                        key={i}
                        className="pv-wave-bar w-1 rounded-full bg-emerald-400"
                        style={{ height: 14, animationDelay: `${i * 0.13}s` }}
                      />
                    ))}
                  </span>
                ) : (
                  <span className="text-[11px] text-[#8B95A7] h-4">
                    {p.screenSharing ? '🖥️ Compartilhando a tela' : p.cameraOn ? '📹 Câmera ligada' : p.muted ? 'Microfone mutado' : 'Conectado'}
                  </span>
                )}
              </div>
            );
          })}
          {waiting.map((u) => (
            <div key={u.id} className="rounded-3xl p-4 flex flex-col items-center gap-2 border border-dashed border-white/[0.14] opacity-70">
              <Avatar name={u.name} src={u.avatarUrl} color={u.avatarColor} size="lg" />
              <div className="text-sm text-white truncate max-w-full">{u.name}</div>
              <span className="text-[11px] text-[#8B95A7]">Chamando…</span>
            </div>
          ))}
        </div>

        {showAdd && (
          <div className="space-y-1.5 pv-rise">
            <div className="text-xs font-medium text-[#94A3B8]">Adicionar amigo à chamada</div>
            {addable.length === 0 && <p className="text-xs text-[#6B7689]">Nenhum amigo para adicionar.</p>}
            {addable.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  props.onAddFriend(f.id);
                  setShowAdd(false);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] text-left"
              >
                <Avatar name={f.name} src={f.avatarUrl} color={f.avatarColor} size="xs" />
                <span className="text-sm text-white flex items-center gap-1.5">
                  {f.name}
                  {f.verified && <VerifiedBadge size={14} />}

                </span>
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={props.onToggleMute}
            title={props.muted ? 'Ativar microfone' : 'Mutar'}
            className={`h-14 w-14 rounded-full flex items-center justify-center ${props.muted ? 'bg-rose-500 text-white' : 'bg-white/[0.1] text-white'}`}
          >
            {props.muted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
          </button>
          <button
            type="button"
            onClick={props.onToggleDeafen}
            title={props.deafened ? 'Ativar áudio' : 'Ensurdecer'}
            className={`h-14 w-14 rounded-full flex items-center justify-center ${props.deafened ? 'bg-rose-500 text-white' : 'bg-white/[0.1] text-white'}`}
          >
            {props.deafened ? <HeadphoneOff className="h-6 w-6" /> : <Headphones className="h-6 w-6" />}
          </button>
          <button
            type="button"
            onClick={props.onToggleCamera}
            title={props.cameraOn ? 'Desligar câmera' : 'Ligar câmera (vídeo)'}
            aria-label={props.cameraOn ? 'Desligar câmera' : 'Ligar câmera'}
            className={`h-14 w-14 rounded-full flex items-center justify-center ${props.cameraOn ? 'bg-emerald-500 text-white' : 'bg-white/[0.1] text-white'}`}
          >
            {props.cameraOn ? <Video className="h-6 w-6" /> : <VideoOff className="h-6 w-6" />}
          </button>
          {props.cameraOn && (
            <button type="button" onClick={props.onFlipCamera} title="Virar câmera" aria-label="Virar câmera"
              className="h-14 w-14 rounded-full bg-white/[0.1] text-white flex items-center justify-center">
              <SwitchCamera className="h-6 w-6" />
            </button>
          )}
          <button
            type="button"
            onClick={props.onToggleScreenShare}
            title={props.screenSharing ? 'Parar compartilhamento de tela' : 'Compartilhar tela'}
            aria-label={props.screenSharing ? 'Parar compartilhamento de tela' : 'Compartilhar tela'}
            className={`h-14 w-14 rounded-full flex items-center justify-center ${props.screenSharing ? 'bg-[#71717A] text-white' : 'bg-white/[0.1] text-white'}`}
          >
            <MonitorUp className="h-6 w-6" />
          </button>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            title="Adicionar amigo"
            className="h-14 w-14 rounded-full bg-white/[0.1] text-white flex items-center justify-center"
          >
            <UserPlus className="h-6 w-6" />
          </button>
          <button
            type="button"
            onClick={props.onEnd}
            title="Encerrar chamada"
            className="h-14 px-7 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center gap-2 font-semibold"
          >
            <PhoneOff className="h-6 w-6" /> Encerrar
          </button>
        </div>
      </div>
    </div>
  );
}
