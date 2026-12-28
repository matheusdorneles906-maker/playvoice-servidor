// Personalização RS DISCORD 2.0: temas, papel de parede da galeria e preferências.
// Tudo salvo no aparelho (localStorage + IndexedDB p/ a imagem) e reaplicado ao abrir.

export type ThemeId =
  | 'preto'
  | 'roxo'
  | 'azul'
  | 'vermelho'
  | 'verde'
  | 'rosa'
  | 'branco'
  | 'personalizado';

export interface ThemeDef {
  id: ThemeId;
  label: string;
  accent: string;
  accent2: string;
  bg: string;
  surface: string;
  surface2: string;
  text: string;
  muted: string;
  light?: boolean;
  lightBg: string; // fundo no modo claro, tingido pela cor do tema
}

export const THEMES: ThemeDef[] = [
  { id: 'preto', label: 'Preto premium', accent: '#FFFFFF', accent2: '#A1A1AA', bg: '#050505', surface: 'rgba(24,24,27,0.58)', surface2: 'rgba(39,39,42,0.68)', text: '#FAFAFA', muted: '#A1A1AA', lightBg: '#F4F4F5'  },
  { id: 'roxo', label: 'RS Discord (preto/branco)', accent: '#FFFFFF', accent2: '#D4D4D8', bg: '#0A0A0A', surface: 'rgba(24,24,27,0.58)', surface2: 'rgba(39,39,42,0.68)', text: '#FAFAFA', muted: '#A1A1AA', lightBg: '#FAFAFA'  },
  { id: 'azul', label: 'Grafite', accent: '#E4E4E7', accent2: '#71717A', bg: '#0C0C0E', surface: 'rgba(28,28,32,0.58)', surface2: 'rgba(44,44,50,0.68)', text: '#F4F4F5', muted: '#9F9FAA', lightBg: '#F1F1F3'  },
  { id: 'vermelho', label: 'Preto fosco', accent: '#F4F4F5', accent2: '#52525B', bg: '#000000', surface: 'rgba(20,20,22,0.60)', surface2: 'rgba(34,34,38,0.70)', text: '#FAFAFA', muted: '#8E8E96', lightBg: '#F5F5F5'  },
  { id: 'verde', label: 'Cinza escuro', accent: '#D4D4D8', accent2: '#3F3F46', bg: '#101012', surface: 'rgba(32,32,36,0.58)', surface2: 'rgba(48,48,54,0.68)', text: '#F4F4F5', muted: '#A1A1AA', lightBg: '#F2F2F3'  },
  { id: 'rosa', label: 'Branco gelo', accent: '#FFFFFF', accent2: '#D4D4D8', bg: '#111113', surface: 'rgba(34,34,38,0.58)', surface2: 'rgba(52,52,58,0.68)', text: '#FFFFFF', muted: '#B4B4BC', lightBg: '#FFFFFF'  },
  { id: 'branco', label: 'Branco moderno', accent: '#111111', accent2: '#52525B', bg: '#FAFAFA', surface: 'rgba(255,255,255,0.68)', surface2: 'rgba(255,255,255,0.94)', text: '#111111', muted: '#5B5B63', light: true, lightBg: '#FAFAFA'  },
  { id: 'personalizado', label: 'Personalizado', accent: '#FFFFFF', accent2: '#A1A1AA', bg: '#050505', surface: 'rgba(24,24,27,0.58)', surface2: 'rgba(39,39,42,0.68)', text: '#FAFAFA', muted: '#A1A1AA', lightBg: '#F4F4F5'  },
];

export interface WallpaperSettings {
  hasImage: boolean;
  zoom: number; // 1..3
  posX: number; // 0..100
  posY: number; // 0..100
  brightness: number; // 40..130
  contrast: number; // 60..140
  blur: number; // 0..20
  opacity: number; // 10..100 (transparência do fundo)
}

export interface NotificationPrefs {
  messages: boolean;
  mentions: boolean;
  invites: boolean;
  friends: boolean;
  calls: boolean;
  voice: boolean;
  server: boolean;
  music: boolean;
  sound: boolean;
  vibrate: boolean;
}

export interface Personalization {
  appearance: 'dark' | 'light'; // fundo escuro ou claro (salvo no aparelho)
  themeId: ThemeId;
  customAccent: string;
  customAccent2: string;
  customBg: string;
  wallpaper: WallpaperSettings;
  notifications: NotificationPrefs;
  language: 'pt' | 'en';
  fontScale: number; // 0.9..1.25
  highContrast: boolean;
  reduceMotion: boolean;
  batterySaver: boolean;
  masterVolume: number; // 0..1
  noiseSuppression: boolean;
  echoCancellation: boolean;
  pushToTalk: boolean;
}

export const DEFAULT_PERSONALIZATION: Personalization = {
  appearance: 'dark',
  themeId: 'roxo',
  customAccent: '#FFFFFF',
  customAccent2: '#A1A1AA',
  customBg: '#050505',
  wallpaper: { hasImage: false, zoom: 1, posX: 50, posY: 50, brightness: 95, contrast: 100, blur: 0, opacity: 75 },
  notifications: {
    messages: true, mentions: true, invites: true, friends: true,
    calls: true, voice: true, server: true, music: true, sound: true, vibrate: true,
  },
  language: 'pt',
  fontScale: 1,
  highContrast: false,
  reduceMotion: false,
  batterySaver: false,
  masterVolume: 1,
  noiseSuppression: true,
  echoCancellation: true,
  pushToTalk: false,
};

const LS_KEY = 'playvoice_personalization_v2';

export function loadPersonalization(): Personalization {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return structuredClone(DEFAULT_PERSONALIZATION);
    const parsed = JSON.parse(raw) as Partial<Personalization>;
    return {
      ...structuredClone(DEFAULT_PERSONALIZATION),
      ...parsed,
      // Quem já usava o tema Branco moderno continua no claro
      appearance: parsed.appearance === 'light' || parsed.appearance === 'dark'
        ? parsed.appearance
        : parsed.themeId === 'branco' ? 'light' : 'dark',
      wallpaper: { ...DEFAULT_PERSONALIZATION.wallpaper, ...(parsed.wallpaper || {}) },
      notifications: { ...DEFAULT_PERSONALIZATION.notifications, ...(parsed.notifications || {}) },
    };
  } catch {
    return structuredClone(DEFAULT_PERSONALIZATION);
  }
}

export function savePersonalization(p: Personalization): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(p));
  } catch {
    // ignore
  }
}

export function resolveTheme(p: Personalization): ThemeDef {
  const base = THEMES.find((t) => t.id === p.themeId) || THEMES[0];
  const themed = p.themeId === 'personalizado'
    ? { ...base, accent: p.customAccent, accent2: p.customAccent2, bg: p.customBg }
    : base;
  if (p.appearance !== 'light') return { ...themed, light: false };
  const lightAccent = /^#f[0-9a-f]{5}$/i.test(themed.accent) || /^#e[0-9a-f]{5}$/i.test(themed.accent)
    ? '#111111'
    : themed.accent;
  // Fundo CLARO: mantém as cores do tema, troca fundo/superfícies/texto
  // por versões claras legíveis (texto escuro sobre fundo claro).
  return {
    ...themed,
    accent: lightAccent,
    accent2: '#52525B',
    bg: themed.lightBg,
    surface: 'rgba(255,255,255,0.68)',
    surface2: 'rgba(255,255,255,0.94)',
    text: '#111111',
    muted: '#5B5B63',
    light: true,
  };
}

export function applyPersonalization(p: Personalization): void {
  const theme = resolveTheme(p);
  const root = document.documentElement;
  root.style.setProperty('--pv-accent', theme.accent);
  root.style.setProperty('--pv-accent2', theme.accent2);
  root.style.setProperty('--pv-bg', theme.bg);
  root.style.setProperty('--pv-surface', theme.surface);
  root.style.setProperty('--pv-surface2', theme.surface2);
  root.style.setProperty('--pv-text', theme.text);
  root.style.setProperty('--pv-muted', theme.muted);
  root.style.setProperty('--pv-on-accent', theme.light ? '#FFFFFF' : '#000000');
  root.style.setProperty('--pv-font-scale', String(p.fontScale));
  root.dataset.pvTheme = p.themeId;
  root.dataset.pvAppearance = p.appearance;
  root.dataset.pvLight = theme.light ? '1' : '0';
  root.dataset.pvContrast = p.highContrast ? '1' : '0';
  root.dataset.pvMotion = p.reduceMotion || p.batterySaver ? 'reduced' : 'full';
  document.body.style.backgroundColor = theme.bg;
}

// ---------- IndexedDB: imagem do papel de parede ----------
const DB_NAME = 'playvoice-db';
const STORE = 'kv';
const WALLPAPER_KEY = 'wallpaper-image';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveWallpaperImage(dataUrl: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(dataUrl, WALLPAPER_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadWallpaperImage(): Promise<string | null> {
  try {
    const db = await openDb();
    const value = await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(WALLPAPER_KEY);
      req.onsuccess = () => resolve((req.result as string) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return value;
  } catch {
    return null;
  }
}

export async function removeWallpaperImage(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(WALLPAPER_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

// Redimensiona imagem da galeria (foto de perfil, capa, papel de parede, chat)
export function fileToResizedDataUrl(
  file: File,
  maxSize: number,
  quality = 0.85,
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
      reject(new Error('Formato não suportado. Use JPG, PNG ou WEBP.'));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Não foi possível processar a imagem.'));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Não foi possível abrir essa imagem.'));
    };
    img.src = url;
  });
}
