// Selo de verificado azul do PlayVoice (mesmo estilo da imagem do criador:
// estrela/selo azul com check branco). Só o criador concede — imposto no servidor.
function sealPoints(points = 12, outer = 50, inner = 41, cx = 50, cy = 50): string {
  const pts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const angle = (Math.PI * i) / points - Math.PI / 2;
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(1)},${(cy + r * Math.sin(angle)).toFixed(1)}`);
  }
  return pts.join(' ');
}

export function VerifiedBadge({ size = 16, title = 'Verificado' }: { size?: number; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      role="img"
      aria-label={title}
      className="inline-block shrink-0 align-[-2px]"
    >
      <title>{title}</title>
      <polygon points={sealPoints()} fill="#0095F6" stroke="#0095F6" strokeWidth="6" strokeLinejoin="round" />
      <path
        d="M32 52 L45 65 L70 36"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="11"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function OwnerBadge() {
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-400/20 text-amber-300 text-[10px] font-bold tracking-wide">
      👑 CRIADOR
    </span>
  );
}
