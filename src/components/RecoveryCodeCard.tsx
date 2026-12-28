import { useState } from 'react';
import { Check, Copy, ShieldAlert } from 'lucide-react';

/** Mostra o código de recuperação UMA vez, com botão copiar. */
export function RecoveryCodeCard({ code, title }: { code: string; title?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = code;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  };
  return (
    <div className="rounded-2xl bg-amber-500/10 border border-dashed border-amber-400/50 p-4 space-y-3 text-center">
      <div className="flex items-center justify-center gap-2 text-amber-300">
        <ShieldAlert className="h-5 w-5" />
        <span className="text-sm font-bold">{title || 'Seu código de recuperação'}</span>
      </div>
      <div className="font-mono font-extrabold text-lg sm:text-xl tracking-wider text-amber-200 break-all select-all">
        {code}
      </div>
      <p className="text-xs text-[#C9CFDB] leading-relaxed">
        ⚠️ <strong>Guarda esse código</strong> (print ou bloco de notas). Ele aparece{' '}
        <strong>só agora, uma vez</strong> — é com ele que você recupera sua conta se esquecer a
        senha. Não tem e-mail de recuperação no PlayVoice.
      </p>
      <button
        type="button"
        onClick={copy}
        className="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#1A1205] text-sm font-bold flex items-center justify-center gap-2"
      >
        {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        {copied ? 'Código copiado!' : 'Copiar código'}
      </button>
    </div>
  );
}
