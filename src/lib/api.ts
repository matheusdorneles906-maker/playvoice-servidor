// Endereço do servidor RS Discord embutido no APK (nunca exibido na tela).
// No navegador servido pelo próprio servidor, usa caminhos relativos.
// No APK (origem local segura https://localhost, sem porta), chama o servidor online.
const EMBEDDED_SERVER = 'https://playvoice-ths.onrender.com';

function isApkOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const { protocol, hostname, port } = window.location;
  return protocol === 'https:' && hostname === 'localhost' && !port;
}

export function apiBase(): string {
  // Override só para testes locais (não aparece na interface)
  try {
    const override = window.localStorage.getItem('playvoice_api_override');
    if (override) return override.replace(/\/+$/, '');
  } catch {
    // ignore
  }
  return isApkOrigin() ? EMBEDDED_SERVER : '';
}

export function apiUrl(path: string): string {
  return `${apiBase()}${path}`;
}

export function wsUrl(): string {
  const base = apiBase();
  if (base) return `${base.replace(/^http/, 'ws')}/ws`;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export function isNativeApp(): boolean {
  return typeof window !== 'undefined' && Boolean((window as any).PlayVoiceNative);
}

interface NativeBridge {
  startCallService(roomName: string, muted: boolean): void;
  updateCallService(roomName: string, muted: boolean): void;
  stopCallService(): void;
  shareText(text: string): void;
  vibrate(ms: number): void;
  requestNotificationPermission(): void;
  hasNotificationPermission(): boolean;
  isBatteryExempt(): boolean;
  requestBatteryExemption(): void;
}

export function nativeBridge(): NativeBridge | null {
  if (typeof window === 'undefined') return null;
  return ((window as any).PlayVoiceNative as NativeBridge) || null;
}
