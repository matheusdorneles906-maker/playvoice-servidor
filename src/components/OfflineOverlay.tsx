import { RefreshCw, WifiOff } from 'lucide-react';

interface OfflineOverlayProps {
  checking: boolean;
  onRetry: () => void;
}

export function OfflineOverlay({ checking, onRetry }: OfflineOverlayProps) {
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label="Conectando ao RS Discord…"
      className="fixed inset-0 z-[100] bg-[#0B0D12]/95 backdrop-blur-sm flex items-center justify-center p-6 pt-[calc(1.5rem+env(safe-area-inset-top))] pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
    >
      <div className="w-full max-w-sm rounded-2xl bg-[#161A23] border border-white/[0.1] p-7 text-center space-y-5 shadow-2xl">
        <div className="h-14 w-14 rounded-2xl bg-rose-500/15 text-rose-400 flex items-center justify-center mx-auto">
          <WifiOff className="h-7 w-7" />
        </div>

        <div className="space-y-2">
          <h2 className="font-display font-bold text-lg text-white">
            Conectando ao RS Discord…
          </h2>
          <p className="text-sm text-[#8B95A7] leading-relaxed">
            O RS Discord precisa de internet ativa para manter o chat em tempo real, chamadas de voz e
            seus servidores sincronizados.
          </p>
        </div>

        <button
          type="button"
          disabled={checking}
          onClick={onRetry}
          className="w-full py-2.5 px-4 rounded-xl bg-[#71717A] hover:bg-[#628BFF] disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
        >
          <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
          <span>{checking ? 'Verificando conexão…' : 'Tentar reconectar'}</span>
        </button>

        <p className="text-[11px] text-[#6B7689]">
          A conexão é verificada automaticamente em segundo plano.
        </p>
      </div>
    </div>
  );
}
