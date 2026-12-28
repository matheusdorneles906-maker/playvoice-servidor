// Selo azul de verificado — aparece ao lado do NOME (perfil, chat,
// membros, amigos, voz, chamadas). NÃO aparece sobre a foto/avatar:
// o Avatar não desenha selo nenhum. Só o criador concede/remove,
// pelo app RS DISCORD ADMIN.
export function VerifiedBadge({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role="img"
      aria-label="Verificado"
      className="inline-block shrink-0 align-[-2px]"
    >
      <path
        fill="#0095F6"
        d="M12 1.7l2.5 2 3.1-.5 1 3 3 1-.5 3.1 2 2.5-2 2.5.5 3.1-3 1-1 3-3.1-.5-2.5 2-2.5-2-3.1.5-1-3-3-1 .5-3.1-2-2.5 2-2.5-.5-3.1 3-1 1-3 3.1.5z"
      />
      <path fill="#fff" d="M10.6 15.6l-3-3 1.4-1.4 1.6 1.6 4.4-4.4 1.4 1.4z" />
    </svg>
  );
}

// Cargo de ADM promovido pelo criador, ao lado do nome.
export function AdminBadge() {
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-zinc-300/20 text-zinc-300 text-[10px] font-bold tracking-wide">
      🛡️ ADM
    </span>
  );
}

// Cargo do criador, ao lado do nome.
export function OwnerBadge() {
  return (
    <span className="pv-owner-badge inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-zinc-300/20 text-zinc-200 text-[10px] font-bold tracking-wide">
      👑 CRIADOR
    </span>
  );
}
