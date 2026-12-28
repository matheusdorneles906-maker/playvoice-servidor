import { useEffect, useState } from 'react';
import { Check, Copy, Mail, MailOpen, Sparkles, X } from 'lucide-react';

interface MailCodeCardProps {
  code: string;
  email: string;
  purpose: 'login' | 'register';
  expiresAt: number;
  onAutoFill: (code: string) => void;
  onDismiss: () => void;
}

export function MailCodeCard({
  code,
  email,
  purpose,
  expiresAt,
  onAutoFill,
  onDismiss,
}: MailCodeCardProps) {
  const [expanded, setExpanded] = useState(true);
  const [copied, setCopied] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.floor((expiresAt - Date.now()) / 1000)),
  );

  // Re-open smoothly whenever a new code arrives
  useEffect(() => {
    setExpanded(true);
  }, [code, expiresAt]);

  useEffect(() => {
    const update = () => {
      setSecondsLeft(Math.max(0, Math.floor((expiresAt - Date.now()) / 1000)));
    };
    update();
    const t = window.setInterval(update, 1000);
    return () => window.clearInterval(t);
  }, [expiresAt]);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;
  const formattedTime = `${mins}:${String(secs).padStart(2, '0')}`;

  if (!expanded) {
    return (
      <div className="fixed bottom-[calc(var(--pv-bottomnav-h)+16px+env(safe-area-inset-bottom))] md:bottom-5 right-5 z-[60] animate-mail-arrive">
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-label="Abrir cartinha com código de verificação"
          className="group relative flex items-center gap-3 rounded-2xl bg-[#F6F2E9] text-[#1E2430] border border-[#D8CEBE] shadow-2xl px-4 py-3 hover:bg-white transition-colors"
        >
          <span className="animate-mail-wiggle flex h-10 w-10 items-center justify-center rounded-xl bg-[#71717A]/15 text-[#3B64E0]">
            <Mail className="h-5 w-5" />
          </span>
          <div className="text-left">
            <div className="text-xs font-bold leading-tight">Nova cartinha</div>
            <div className="text-[11px] text-[#5B6472]">Código de 4 dígitos</div>
          </div>
          <span className="absolute -top-2 -right-2 h-5 min-w-[20px] px-1.5 rounded-full bg-[#C2410C] text-white text-[10px] font-mono font-bold flex items-center justify-center shadow">
            1
          </span>
        </button>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Cartinha de verificação RS Discord Correio"
      className="fixed bottom-[calc(var(--pv-bottomnav-h)+16px+env(safe-area-inset-bottom))] md:bottom-5 right-5 z-[60] w-[328px] max-w-[calc(100vw-2.5rem)] animate-mail-arrive"
    >
      <div className="rounded-2xl overflow-hidden bg-[#F6F2E9] text-[#1E2430] border border-[#D8CEBE] shadow-[0_24px_60px_rgba(0,0,0,0.55)]">
        {/* Airmail stripe edge */}
        <div className="h-1.5 w-full postal-stripe" />

        <div className="p-4 space-y-3.5">
          {/* Postal header + circular stamp */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-9 w-9 rounded-lg bg-[#71717A]/15 text-[#3B64E0] flex items-center justify-center shrink-0">
                <MailOpen className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[#5B6472]">RS Discord Correio</div>
                <div className="text-xs font-bold text-[#1E2430] truncate">
                  {purpose === 'register' ? 'Confirme seu cadastro' : 'Código de acesso'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <div className="hidden sm:flex flex-col items-center justify-center h-9 w-9 rounded-full border border-dashed border-[#C2410C]/60 text-[#C2410C] font-mono text-[8px] leading-none font-bold -rotate-12 select-none">
                <span>URG</span>
                <span className="mt-0.5">{formattedTime}</span>
              </div>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                title="Minimizar cartinha"
                className="p-1.5 rounded-lg text-[#5B6472] hover:bg-[#E7E0D3] hover:text-[#1E2430] transition-colors"
              >
                <span className="sr-only">Minimizar</span>
                <span className="block w-3 h-0.5 bg-current rounded-full" />
              </button>
              <button
                type="button"
                onClick={onDismiss}
                title="Fechar cartinha"
                className="p-1.5 rounded-lg text-[#5B6472] hover:bg-[#E7E0D3] hover:text-[#1E2430] transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <p className="text-xs text-[#4A5568] leading-relaxed">
            Chegou agora para <strong className="text-[#1E2430] break-all">{email}</strong>. Use o
            código abaixo para liberar seu acesso.
          </p>

          {/* 4-digit postal slip */}
          <div className="rounded-xl bg-white border border-dashed border-[#C8BDA8] py-3 px-4 flex items-center justify-between gap-3">
            <span className="font-mono tabular-nums text-3xl font-bold tracking-[0.28em] text-[#111827] select-all pl-1">
              {code}
            </span>
            <button
              type="button"
              onClick={handleCopy}
              title="Copiar código"
              className="p-2 rounded-lg bg-[#F1ECE1] hover:bg-[#E5DDD0] text-[#334155] transition-colors shrink-0"
            >
              {copied ? (
                <Check className="h-4 w-4 text-emerald-700" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </button>
          </div>

          <div className="flex items-center justify-between text-[11px] text-[#5B6472]">
            <span>Validade restante</span>
            <span className="font-mono tabular-nums font-semibold text-[#C2410C]">
              {secondsLeft > 0 ? formattedTime : 'Expirado'}
            </span>
          </div>

          <button
            type="button"
            disabled={secondsLeft <= 0}
            onClick={() => onAutoFill(code)}
            className="w-full py-2.5 px-4 rounded-xl bg-[#71717A] hover:bg-[#3F6DF5] disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors shadow-sm"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Preencher automaticamente</span>
          </button>
        </div>
      </div>
    </div>
  );
}
