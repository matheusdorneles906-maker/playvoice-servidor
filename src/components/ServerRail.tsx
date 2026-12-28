import { useState } from 'react';
import { Bell, Disc3, Plus } from 'lucide-react';
import type { ServerData } from '../../shared/types';
import playvoiceLogo from '../assets/playvoice-logo';

interface ServerRailProps {
  servers: ServerData[];
  activeServerId: string | null;
  onSelectServer: (id: string) => void;
  onOpenCreateServer: () => void;
  onToggleSpotify: () => void;
  onToggleNotifications: () => void;
  unreadCount: number;
  spotifyPlaying: boolean;
}

function ServerIconButton({
  server,
  active,
  onClick,
}: {
  server: ServerData;
  active: boolean;
  onClick: () => void;
}) {
  const [imgErr, setImgErr] = useState(false);

  return (
    <button
      type="button"
      onClick={onClick}
      title={server.name}
      className="group relative flex items-center justify-center w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#71717A] rounded-lg"
    >
      <span
        className={`absolute left-0 rounded-r-full transition-all duration-200 ${
          active ? 'h-9 w-1.5 bg-gradient-to-b from-zinc-300 to-zinc-300' : 'h-0 w-1 bg-white group-hover:h-4'
        }`}
      />
      {server.iconUrl && !imgErr ? (
        <img
          src={server.iconUrl}
          alt={server.name}
          referrerPolicy="no-referrer"
          onError={() => setImgErr(true)}
          className={`h-12 w-12 object-cover transition-all duration-200 ${
            active
              ? 'rounded-[18px] ring-2 ring-zinc-300 shadow-[0_10px_26px_rgba(255,255,255,0.5)]'
              : 'rounded-full group-hover:rounded-[18px] opacity-85 group-hover:opacity-100'
          }`}
        />
      ) : (
        <span
          className={`h-12 w-12 flex items-center justify-center font-display text-sm font-bold text-white transition-all duration-200 ${
            active
              ? 'rounded-[18px] ring-2 ring-zinc-300 shadow-[0_10px_26px_rgba(255,255,255,0.5)]'
              : 'rounded-full group-hover:rounded-[18px] opacity-90 group-hover:opacity-100'
          }`}
          style={{ backgroundColor: server.iconColor }}
        >
          {server.initials}
        </span>
      )}
    </button>
  );
}

export function ServerRail({
  servers,
  activeServerId,
  onSelectServer,
  onOpenCreateServer,
  onToggleSpotify,
  onToggleNotifications,
  unreadCount,
  spotifyPlaying,
}: ServerRailProps) {
  return (
    <aside
      aria-label="Servidores"
      className="flex flex-col items-center w-[74px] shrink-0 bg-[#0B0D12] border-r border-white/[0.06] py-3.5 gap-3 select-none"
    >
      {/* Brand mark */}
      <button
        type="button"
        onClick={() => servers[0] && onSelectServer(servers[0].id)}
        title="RS Discord"
        className="h-12 w-12 rounded-[18px] overflow-hidden shrink-0 pv-logo-glow hover:opacity-95 transition-opacity"
      >
        <img src={playvoiceLogo} alt="RS Discord" className="h-full w-full object-cover" />
      </button>

      <div className="h-px w-7 bg-white/[0.08] my-0.5" />

      {/* Custom servers */}
      <div className="flex flex-col items-center gap-2.5 flex-1 w-full overflow-y-auto overflow-x-hidden py-0.5">
        {servers.map((srv) => (
          <ServerIconButton
            key={srv.id}
            server={srv}
            active={srv.id === activeServerId}
            onClick={() => onSelectServer(srv.id)}
          />
        ))}

        <button
          type="button"
          onClick={onOpenCreateServer}
          title="Criar ou entrar em um servidor"
          className="h-12 w-12 rounded-full hover:rounded-[18px] bg-[#161A23] hover:bg-[#71717A] text-[#94A3B8] hover:text-white flex items-center justify-center transition-all duration-200 shrink-0"
        >
          <Plus className="h-5 w-5" />
        </button>
      </div>

      <div className="h-px w-7 bg-white/[0.08] my-0.5" />

      {/* Quick Spotify Listening Room */}
      <button
        type="button"
        onClick={onToggleSpotify}
        title="Ouvir Juntos (Spotify)"
        className={`relative h-10 w-10 rounded-xl flex items-center justify-center transition-colors shrink-0 ${
          spotifyPlaying
            ? 'bg-[#1DB954]/20 text-[#1DB954] hover:bg-[#1DB954]/30'
            : 'bg-[#161A23] text-[#94A3B8] hover:text-[#1DB954] hover:bg-[#1C212C]'
        }`}
      >
        <Disc3 className={`h-5 w-5 ${spotifyPlaying ? 'animate-spin' : ''}`} style={{ animationDuration: '5s' }} />
      </button>

      {/* Quick Notifications Bell */}
      <button
        type="button"
        onClick={onToggleNotifications}
        title="Notificações em tempo real"
        className="relative h-10 w-10 rounded-xl bg-[#161A23] text-[#94A3B8] hover:text-white hover:bg-[#1C212C] flex items-center justify-center transition-colors shrink-0"
      >
        <Bell className="h-4.5 w-4.5" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white font-mono tabular-nums text-[10px] font-semibold flex items-center justify-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>
    </aside>
  );
}
