import { useState } from 'react';
import type { MemberStatus } from '../../shared/types';

// Sem selo de verificado no RS Discord: nem sobre a foto, nem ao lado do
// nome. O selo azul só aparece no app RS DISCORD ADMIN.
interface AvatarProps {
  name: string;
  src?: string;
  color?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  status?: MemberStatus;
  speaking?: boolean;
  isBot?: boolean;
}

const SIZE_MAP = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-9 w-9 text-xs',
  lg: 'h-12 w-12 text-sm',
  xl: 'h-16 w-16 text-lg',
};

const DOT_COLOR: Record<MemberStatus, string> = {
  online: 'bg-emerald-500',
  playing: 'bg-[#71717A]',
  idle: 'bg-zinc-100',
  dnd: 'bg-rose-500',
  offline: 'bg-slate-500',
  invisible: 'bg-slate-500',
};

export function Avatar({
  name,
  src,
  color = '#71717A',
  size = 'md',
  status,
  speaking,
  isBot,
}: AvatarProps) {
  const [imgError, setImgError] = useState(false);
  const initials = (name || '?')
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  return (
    <div
      className={`relative shrink-0 rounded-full transition-shadow duration-150 ${
        speaking ? 'ring-2 ring-emerald-400 ring-offset-2 ring-offset-[#161A23]' : ''
      }`}
    >
      {src && !imgError ? (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className={`${SIZE_MAP[size]} rounded-full object-cover bg-[#1C212C]`}
        />
      ) : (
        <div
          className={`${SIZE_MAP[size]} rounded-full flex items-center justify-center font-semibold text-white select-none`}
          style={{ backgroundColor: color }}
          aria-label={name}
        >
          {isBot ? initials.slice(0, 2) : initials}
        </div>
      )}
      {status && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[#11141B] ${DOT_COLOR[status]}`}
          title={
            status === 'online'
              ? 'Online'
              : status === 'playing'
                ? 'Em jogo'
                : status === 'idle'
                  ? 'Ausente'
                  : status === 'dnd'
                    ? 'Ocupado'
                     : status === 'invisible'
                      ? 'Invisível'
                      : 'Offline'
          }
        />
      )}
    </div>
  );
}
