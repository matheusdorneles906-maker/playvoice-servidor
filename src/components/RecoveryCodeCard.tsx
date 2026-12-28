import { useState } from 'react';
import { Camera, Check, Copy, Share2, ShieldAlert } from 'lucide-react';

/** Mostra o código de recuperação UMA vez, grande, com copiar e compartilhar. */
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
  const share = async () => {
    const text = `Meu código de recuperação do PlayVoice: ${code}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Código de recuperação do PlayVoice', text });
        return;
      }
    } catch {
      /* pessoa cancelou o compartilhamento */
      return;
    }
    await copy();
  };
  return (
    <div className="rounded-2xl bg-amber-500/10 border border-dashed border-amber-400/50 p-5 space-y-4 text-center">
      <div className="flex items-center justify-center gap-2 text-amber-300">
        <ShieldAlert className="h-6 w-6" />
        <span className="text-base font-bold">{title || 'Seu código de recuperação'}</span>
      </div>
      <div className="font-mono font-extrabold text-4xl sm:text-5xl tracking-[0.12em] text-amber-200 break-all select-all py-2">
        {code}
      </div>
      <p className="text-sm text-[#C9CFDB] leading-relaxed flex items-start justify-center gap-2">
        <Camera className="h-5 w-5 shrink-0 text-amber-300" />
        <span>
          <strong>Tira print ou guarda esse código.</strong> Ele aparece só agora, uma vez — é com
          ele que você recupera sua conta se esquecer a senha.
        </span>
      </p>
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={copy}
          className="py-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#1A1205] text-base font-bold flex items-center justify-center gap-2"
        >
          {copied ? <Check className="h-5 w-5" /> : <Copy className="h-5 w-5" />}
          {copied ? 'Copiado!' : 'Copiar'}
        </button>
        <button
          type="button"
          onClick={share}
          className="py-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-amber-300/40 text-amber-100 text-base font-bold flex items-center justify-center gap-2"
        >
          <Share2 className="h-5 w-5" />
          Compartilhar
        </button>
      </div>
    </div>
  );
}
