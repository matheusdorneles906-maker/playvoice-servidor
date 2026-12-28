import { Bell, BellRing, CheckCheck, Volume2, VolumeX } from 'lucide-react';
import type { NotificationItem } from '../../shared/types';
import { getPushPermission } from '../lib/notifications';

interface NotificationsPanelProps {
  notifications: NotificationItem[];
  currentUserId: string;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onEnablePush: () => void;
  onMarkAllRead: () => void;
  onJumpToNotification: (n: NotificationItem) => void;
}

const KIND_LABEL: Record<NotificationItem['kind'], string> = {
  mention: 'Menção',
  voice: 'Voz',
  spotify: 'Música',
  bot: 'Bot',
  role: 'Cargo',
  message: 'Mensagem',
  friend: 'Amizade',
  call: 'Chamada',
  invite: 'Convite',
  dm: 'Mensagem privada',
  server: 'Servidor',
  moderation: '🛡️ Guardião',
};

function relativeTime(ts: number): string {
  const diff = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}min`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

export function NotificationsPanel({
  notifications,
  currentUserId,
  soundEnabled,
  onToggleSound,
  onEnablePush,
  onMarkAllRead,
  onJumpToNotification,
}: NotificationsPanelProps) {
  const pushPermission = getPushPermission();
  const visible = [...notifications]
    .filter((n) => !n.targetUserId || n.targetUserId === currentUserId)
    .sort((a, b) => b.createdAt - a.createdAt);
  const unreadCount = visible.filter((n) => !n.readBy.includes(currentUserId)).length;

  return (
    <div className="flex flex-col h-full bg-[#11141B] overflow-y-auto p-4 gap-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-[#71717A]" />
          <h3 className="font-display font-semibold text-sm text-white">Notificações</h3>
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={onMarkAllRead}
            className="text-[11px] text-[#71717A] hover:underline flex items-center gap-1"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            <span>Ler todas</span>
          </button>
        )}
      </div>

      {/* Push Notification Controls */}
      <div className="rounded-xl bg-[#161A23] border border-white/[0.06] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-medium text-white">Alertas push no navegador</div>
            <div className="text-[11px] text-[#8B95A7]">
              {pushPermission === 'granted'
                ? 'Ativados em tempo real'
                : pushPermission === 'denied'
                  ? 'Bloqueados nas permissões do navegador'
                  : pushPermission === 'unsupported'
                    ? 'Não suportado neste navegador'
                    : 'Receba avisos de menções e voz'}
            </div>
          </div>
          {pushPermission === 'default' && (
            <button
              type="button"
              onClick={onEnablePush}
              className="px-2.5 py-1.5 rounded-md bg-[#71717A] hover:bg-[#628BFF] text-white text-xs font-medium shrink-0 flex items-center gap-1"
            >
              <BellRing className="h-3 w-3" />
              <span>Ativar</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleSound}
          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#1C212C] hover:bg-[#232936] text-xs text-[#E6E9F0] transition-colors"
        >
          <span>Som de notificação</span>
          {soundEnabled ? (
            <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
          ) : (
            <VolumeX className="h-3.5 w-3.5 text-[#6B7689]" />
          )}
        </button>
      </div>

      {/* Feed */}
      <div className="space-y-1.5">
        {visible.length === 0 ? (
          <p className="text-xs text-[#6B7689] text-center py-8">
            Nenhuma notificação por enquanto.
          </p>
        ) : (
          visible.map((n) => {
            const unread = !n.readBy.includes(currentUserId);
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => onJumpToNotification(n)}
                className={`w-full text-left rounded-xl p-3 border transition-colors space-y-1 ${
                  unread
                    ? 'bg-[#1C212C] border-[#71717A]/40 hover:border-[#71717A]/70'
                    : 'bg-[#161A23] border-white/[0.05] hover:border-white/[0.12] opacity-80'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className={unread ? 'text-[#71717A] font-medium' : 'text-[#8B95A7]'}>
                    {KIND_LABEL[n.kind]}
                  </span>
                  <span className="font-mono tabular-nums text-[#6B7689]">
                    {relativeTime(n.createdAt)}
                  </span>
                </div>
                <div className="text-xs font-semibold text-white">{n.title}</div>
                <div className="text-xs text-[#94A3B8] line-clamp-2">{n.body}</div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
