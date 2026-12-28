import { useEffect, useRef, useState } from 'react';

// Única cópia permitida na interface: tocar no @ da pessoa copia o @.
// O resto da UI não é selecionável (ver index.css).
export function CopyHandle({ handle, className = '' }: { handle: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const text = `@${handle}`;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <span
      role="button"
      tabIndex={0}
      title="Tocar para copiar o @"
      aria-label={`Copiar @${handle}`}
      onClick={copy}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') void copy(e as unknown as React.MouseEvent);
      }}
      className={`cursor-pointer ${className}`}
    >
      {copied ? '@ copiado ✔' : `@${handle}`}
    </span>
  );
}
