import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Accessibility,
  Bell,
  Crown,
  ImagePlus,
  KeyRound,
  Mic,
  Palette,
  ShieldCheck,
  Trash2,
  User,
  Volume2,
  X,
} from 'lucide-react';
import type { ActivityEntry, MemberStatus, UserProfile } from '../../shared/types';
import { apiUrl } from '../lib/api';
import { requestPushPermission } from '../lib/notifications';
import {
  THEMES,
  fileToResizedDataUrl,
  type Personalization,
} from '../lib/personalization';
import { Avatar } from './Avatar';
import { OwnerBadge, VerifiedBadge } from './VerifiedBadge';

export interface ProfileSaveData {
  name: string;
  handle: string;
  avatarColor: string;
  status: MemberStatus;
  activity: string;
  bio: string;
  bannerColor: string;
  avatarUrl?: string;
  removeAvatar?: boolean;
}

interface SettingsPanelProps {
  user: UserProfile;
  email: string | null;
  token: string;
  initialTab?: string;
  personalization: Personalization;
  onPersonalization: (p: Personalization) => void;
  wallpaperImage: string | null;
  onWallpaperImage: (dataUrl: string | null) => void;
  onSaveProfile: (data: ProfileSaveData) => Promise<boolean>;
  onLogout: () => void;
  onClose: () => void;
  onToast: (message: string, kind?: 'info' | 'error' | 'success') => void;
}

const TABS = [
  { id: 'perfil', label: 'Perfil', icon: User },
  { id: 'aparencia', label: 'Aparência', icon: Palette },
  { id: 'notificacoes', label: 'Notificações', icon: Bell },
  { id: 'audio', label: 'Áudio e microfone', icon: Volume2 },
  { id: 'conta', label: 'Conta e segurança', icon: ShieldCheck },
  { id: 'acessibilidade', label: 'Acessibilidade', icon: Accessibility },
  { id: 'dono', label: 'Painel do criador', icon: Crown },
] as const;

function Toggle({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!value)}
      className="w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-2xl bg-[#1C212C] border border-white/[0.07] text-left"
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium text-white">{label}</span>
        {hint && <span className="block text-[11px] text-[#8B95A7] mt-0.5">{hint}</span>}
      </span>
      <span
        className={`relative h-6 w-11 rounded-full shrink-0 transition-colors ${value ? 'bg-[#4F7CFF]' : 'bg-white/[0.14]'}`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${value ? 'left-[22px]' : 'left-0.5'}`}
        />
      </span>
    </button>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  suffix = '',
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="flex justify-between text-xs text-[#94A3B8]">
        <span>{label}</span>
        <span className="font-mono tabular-nums text-white">
          {step < 1 ? value.toFixed(2) : Math.round(value)}
          {suffix}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[#4F7CFF]"
      />
    </label>
  );
}

const inputCls =
  'w-full bg-[#11141B] border border-white/[0.1] rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-[#6B7689] focus:outline-none focus:border-[#4F7CFF]';

export function SettingsPanel(props: SettingsPanelProps) {
  const { user, email, token, personalization: p, onPersonalization, onToast } = props;
  const [tab, setTab] = useState<string>(props.initialTab || 'perfil');
  const en = p.language === 'en';

  // Perfil
  const [name, setName] = useState(user.name);
  const [handle, setHandle] = useState(user.handle);
  const [bio, setBio] = useState(user.bio || '');
  const [activity, setActivity] = useState(user.activity || '');
  const [status, setStatus] = useState<MemberStatus>(user.status);
  const [avatarColor, setAvatarColor] = useState(user.avatarColor);
  const [bannerColor, setBannerColor] = useState(user.bannerColor || '#8B5CF6');
  const [avatarPreview, setAvatarPreview] = useState<string | undefined>(user.avatarUrl);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [saving, setSaving] = useState(false);
  const [stats, setStats] = useState<{
    joinedAt: number | null;
    servers: number;
    friends: number;
    messages: number;
    activity: ActivityEntry[];
  } | null>(null);

  // Conta
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [sessions, setSessions] = useState<{ createdAt: number; expiresAt: number; current: boolean }[]>([]);

  // Áudio: teste de microfone real
  const [micLevel, setMicLevel] = useState<number | null>(null);
  const micStopRef = useRef<(() => void) | null>(null);

  // Criador
  const [ownerQuery, setOwnerQuery] = useState('');
  const [ownerUsers, setOwnerUsers] = useState<
    { id: string; name: string; handle: string; avatarUrl?: string; avatarColor: string; verified: boolean; isOwner: boolean }[]
  >([]);

  const authHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  useEffect(() => {
    fetch(apiUrl('/api/profile/stats'), { headers: authHeaders })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setStats(d))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const loadSessions = useCallback(() => {
    fetch(apiUrl('/api/account/sessions'), { headers: authHeaders })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setSessions(d.sessions || []))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (tab === 'conta') loadSessions();
  }, [tab, loadSessions]);

  const loadOwnerUsers = useCallback(
    (q: string) => {
      fetch(apiUrl(`/api/owner/users?q=${encodeURIComponent(q)}`), { headers: authHeaders })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setOwnerUsers(d.users || []))
        .catch(() => {});
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token],
  );

  useEffect(() => {
    if (tab === 'dono' && user.isOwner) loadOwnerUsers(ownerQuery);
  }, [tab, user.isOwner, ownerQuery, loadOwnerUsers]);

  useEffect(() => () => micStopRef.current?.(), []);

  const setP = (patch: Partial<Personalization>) => onPersonalization({ ...p, ...patch });
  const setWall = (patch: Partial<Personalization['wallpaper']>) =>
    setP({ wallpaper: { ...p.wallpaper, ...patch } });
  const setNotif = (patch: Partial<Personalization['notifications']>) =>
    setP({ notifications: { ...p.notifications, ...patch } });

  const handleWallpaperFile = async (file: File) => {
    try {
      const dataUrl = await fileToResizedDataUrl(file, 1400, 0.85);
      props.onWallpaperImage(dataUrl);
      // Sem zoom forçado: imagem inteira encaixada (fit), zoom só se mexer
      setWall({ hasImage: true, zoom: 1, posX: 50, posY: 50 });
      onToast('Papel de parede aplicado e salvo no aparelho.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Não foi possível usar essa imagem.', 'error');
    }
  };

  const testMic = async () => {
    if (micStopRef.current) {
      micStopRef.current();
      micStopRef.current = null;
      setMicLevel(null);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const timer = window.setInterval(() => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        setMicLevel(Math.min(1, avg / 90));
      }, 100);
      micStopRef.current = () => {
        window.clearInterval(timer);
        stream.getTracks().forEach((t) => t.stop());
        ctx.close().catch(() => {});
      };
    } catch {
      onToast('Permissão de microfone negada.', 'error');
    }
  };

  const visibleTabs = TABS.filter((t) => t.id !== 'dono' || user.isOwner);

  return (
    <div className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4 pv-fade">
      <div className="w-full max-w-3xl h-[94dvh] sm:h-auto sm:max-h-[92dvh] rounded-t-3xl sm:rounded-3xl bg-[#161A23] border border-white/[0.1] shadow-2xl flex flex-col overflow-hidden pv-rise">
        <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between shrink-0">
          <div>
            <h2 className="font-display font-bold text-white text-base">
              {en ? 'Settings' : 'Configurações'} · PLAY<span className="pv-neon-text">VOICE</span> 2.0
            </h2>
            <p className="text-[11px] text-[#8B95A7] flex items-center gap-1.5 mt-0.5">
              {user.name}
              {user.verified && <VerifiedBadge size={14} />}
              {user.isOwner && <OwnerBadge />}
              <span>@{user.handle}</span>
            </p>
          </div>
          <button type="button" onClick={props.onClose} className="p-2 rounded-xl text-[#8B95A7] hover:text-white hover:bg-white/[0.06]" aria-label="Fechar">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-3 pt-3 flex gap-1.5 overflow-x-auto shrink-0 pb-1">
          {visibleTabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium whitespace-nowrap transition-colors ${
                tab === id ? 'bg-[#4F7CFF] text-white' : 'bg-[#1C212C] text-[#94A3B8] hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {tab === 'perfil' && (
            <>
              <div
                className="rounded-3xl overflow-hidden border border-white/[0.08]"
                style={{ background: `linear-gradient(120deg, ${bannerColor}, #EC4899)` }}
              >
                <div className="h-20" />
                <div className="bg-[#11141B]/90 backdrop-blur px-4 py-3 flex items-center gap-3">
                  <Avatar name={name} src={removeAvatar ? undefined : avatarPreview} color={avatarColor} size="lg" status={status} />
                  <div className="min-w-0">
                    <div className="font-display font-bold text-white flex items-center gap-1.5 truncate">
                      {name}
                      {user.verified && <VerifiedBadge size={18} />}
                      {user.isOwner && <OwnerBadge />}
                    </div>
                    <div className="text-xs text-[#8B95A7] truncate">
                      @{handle}
                      {stats?.joinedAt
                        ? ` · no PlayVoice desde ${new Date(stats.joinedAt).toLocaleDateString('pt-BR')}`
                        : ''}
                    </div>
                    {bio && <div className="text-xs text-[#C8CFDC] mt-0.5 line-clamp-2">{bio}</div>}
                  </div>
                </div>
              </div>

              {stats && (
                <div className="grid grid-cols-3 gap-2 text-center">
                  {[
                    { label: 'Servidores', value: stats.servers },
                    { label: 'Amigos', value: stats.friends },
                    { label: 'Mensagens', value: stats.messages },
                  ].map((s) => (
                    <div key={s.label} className="rounded-2xl bg-[#1C212C] border border-white/[0.07] py-3">
                      <div className="font-display font-bold text-white text-lg tabular-nums">{s.value}</div>
                      <div className="text-[11px] text-[#8B95A7]">{s.label}</div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex gap-2">
                <label className="flex-1 flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-[#1C212C] border border-white/[0.08] text-xs font-medium text-white cursor-pointer">
                  <ImagePlus className="h-4 w-4" /> Foto de perfil da galeria
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      try {
                        setAvatarPreview(await fileToResizedDataUrl(file, 512, 0.85));
                        setRemoveAvatar(false);
                      } catch {
                        onToast('Imagem inválida. Use JPG, PNG ou WEBP.', 'error');
                      }
                    }}
                  />
                </label>
                {avatarPreview && (
                  <button
                    type="button"
                    onClick={() => {
                      setAvatarPreview(undefined);
                      setRemoveAvatar(true);
                    }}
                    className="px-3 py-2.5 rounded-xl bg-rose-500/15 text-rose-300 text-xs font-medium"
                  >
                    Remover foto
                  </button>
                )}
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs text-[#94A3B8]">Nome de exibição (único — sem copiar nome dos outros)</span>
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} className={inputCls} />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs text-[#94A3B8]">@usuário (único)</span>
                <input value={handle} onChange={(e) => setHandle(e.target.value)} maxLength={24} className={inputCls} />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs text-[#94A3B8]">Biografia</span>
                <textarea value={bio} onChange={(e) => setBio(e.target.value)} maxLength={180} rows={2} placeholder="Conta quem você é no jogo…" className={inputCls} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-xs text-[#94A3B8]">Status</span>
                  <select value={status} onChange={(e) => setStatus(e.target.value as MemberStatus)} className={inputCls}>
                    <option value="online">🟢 Online</option>
                    <option value="playing">🎮 Em jogo</option>
                    <option value="idle">🟡 Ausente</option>
                    <option value="dnd">🔴 Ocupado</option>
                    <option value="invisible">⚪ Invisível</option>
                  </select>
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs text-[#94A3B8]">Atividade / jogo atual</span>
                  <input value={activity} onChange={(e) => setActivity(e.target.value)} maxLength={60} placeholder="Ex.: Free Fire com o squad" className={inputCls} />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="flex items-center justify-between gap-2 text-xs text-[#94A3B8]">
                  Cor do avatar
                  <input type="color" value={avatarColor} onChange={(e) => setAvatarColor(e.target.value)} className="h-9 w-14 rounded-lg bg-transparent cursor-pointer" />
                </label>
                <label className="flex items-center justify-between gap-2 text-xs text-[#94A3B8]">
                  Cor da capa do perfil
                  <input type="color" value={bannerColor} onChange={(e) => setBannerColor(e.target.value)} className="h-9 w-14 rounded-lg bg-transparent cursor-pointer" />
                </label>
              </div>
              <button
                type="button"
                disabled={saving || !name.trim()}
                onClick={async () => {
                  setSaving(true);
                  const ok = await props.onSaveProfile({
                    name: name.trim(),
                    handle: handle.trim(),
                    avatarColor,
                    status,
                    activity: activity.trim(),
                    bio: bio.trim(),
                    bannerColor,
                    avatarUrl: removeAvatar ? undefined : avatarPreview,
                    removeAvatar,
                  });
                  setSaving(false);
                  if (ok) onToast('Perfil atualizado!', 'success');
                }}
                className="w-full py-3 rounded-2xl bg-[#4F7CFF] hover:opacity-90 disabled:opacity-50 text-white text-sm font-semibold"
              >
                {saving ? 'Salvando…' : 'Salvar perfil'}
              </button>

              {stats && stats.activity.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-[#94A3B8]">Histórico de atividade</h3>
                  {stats.activity.slice(0, 12).map((a) => (
                    <div key={a.id} className="flex justify-between gap-3 text-xs px-3 py-2 rounded-xl bg-[#1C212C] border border-white/[0.06]">
                      <span className="text-[#E6E9F0]">{a.label}</span>
                      <span className="text-[#6B7689] shrink-0">
                        {new Date(a.createdAt).toLocaleDateString('pt-BR')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'aparencia' && (
            <>
              <h3 className="text-sm font-semibold text-white">Papel de parede</h3>
              <div className="relative h-52 rounded-3xl overflow-hidden border border-white/[0.1] bg-[#0B0D12]">
                {props.wallpaperImage ? (
                  <img
                    src={props.wallpaperImage}
                    alt="Prévia do papel de parede"
                    className="absolute inset-0 w-full h-full"
                    style={{
                      objectFit: 'contain',
                      objectPosition: `${p.wallpaper.posX}% ${p.wallpaper.posY}%`,
                      transform: `scale(${p.wallpaper.zoom})`,
                      filter: `brightness(${p.wallpaper.brightness}%) contrast(${p.wallpaper.contrast}%) blur(${p.wallpaper.blur}px)`,
                      opacity: p.wallpaper.opacity / 100,
                    }}
                  />
                ) : (
                  <div className="absolute inset-0 flex items-center justify-center text-xs text-[#8B95A7] px-6 text-center">
                    Fundo padrão do tema. Escolha uma foto da galeria — ela entra inteira, sem zoom forçado.
                  </div>
                )}
                <div className="absolute bottom-3 left-3 right-3 pv-glass rounded-2xl px-3.5 py-2.5 text-xs text-white">
                  Prévia ao vivo do fundo
                </div>
              </div>
              <label className="w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-[#4F7CFF] text-white text-sm font-bold cursor-pointer">
                <ImagePlus className="h-5 w-5" /> ESCOLHER FOTO DA GALERIA
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) handleWallpaperFile(file);
                  }}
                />
              </label>
              {props.wallpaperImage && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3">
                    <Slider label="Zoom (só se você quiser)" value={p.wallpaper.zoom} min={1} max={3} step={0.05} suffix="x" onChange={(v) => setWall({ zoom: v })} />
                    <Slider label="Transparência do fundo" value={p.wallpaper.opacity} min={10} max={100} suffix="%" onChange={(v) => setWall({ opacity: v })} />
                    <Slider label="Posição horizontal" value={p.wallpaper.posX} min={0} max={100} suffix="%" onChange={(v) => setWall({ posX: v })} />
                    <Slider label="Posição vertical" value={p.wallpaper.posY} min={0} max={100} suffix="%" onChange={(v) => setWall({ posY: v })} />
                    <Slider label="Brilho" value={p.wallpaper.brightness} min={40} max={130} suffix="%" onChange={(v) => setWall({ brightness: v })} />
                    <Slider label="Contraste" value={p.wallpaper.contrast} min={60} max={140} suffix="%" onChange={(v) => setWall({ contrast: v })} />
                    <Slider label="Desfoque" value={p.wallpaper.blur} min={0} max={20} suffix="px" onChange={(v) => setWall({ blur: v })} />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setWall({ zoom: 1, posX: 50, posY: 50, brightness: 85, contrast: 100, blur: 0, opacity: 55 })}
                      className="flex-1 py-2.5 rounded-xl bg-[#1C212C] border border-white/[0.08] text-xs font-medium text-white"
                    >
                      Encaixar sem zoom
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        props.onWallpaperImage(null);
                        setWall({ hasImage: false });
                        onToast('Papel de parede removido. Fundo padrão restaurado.', 'info');
                      }}
                      className="flex-1 py-2.5 rounded-xl bg-rose-500/15 text-rose-300 text-xs font-medium flex items-center justify-center gap-1.5"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Remover / restaurar padrão
                    </button>
                  </div>
                </>
              )}

              <h3 className="text-sm font-semibold text-white pt-2">Temas</h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setP({ themeId: t.id })}
                    className={`rounded-2xl p-3 text-left border transition-all ${p.themeId === t.id ? 'border-white ring-2 ring-white/60' : 'border-white/[0.08]'}`}
                    style={{ background: `linear-gradient(135deg, ${t.bg}, ${t.accent}55)` }}
                  >
                    <span className="flex gap-1 mb-2">
                      <span className="h-4 w-4 rounded-full" style={{ background: t.accent }} />
                      <span className="h-4 w-4 rounded-full" style={{ background: t.accent2 }} />
                    </span>
                    <span className="text-xs font-semibold" style={{ color: t.text }}>{t.label}</span>
                  </button>
                ))}
              </div>
              {p.themeId === 'personalizado' && (
                <div className="grid grid-cols-3 gap-3">
                  {(
                    [
                      ['Cor principal', 'customAccent'],
                      ['Cor secundária', 'customAccent2'],
                      ['Fundo', 'customBg'],
                    ] as const
                  ).map(([label, key]) => (
                    <label key={key} className="text-xs text-[#94A3B8] space-y-1.5 block">
                      {label}
                      <input
                        type="color"
                        value={p[key]}
                        onChange={(e) => setP({ [key]: e.target.value } as Partial<Personalization>)}
                        className="w-full h-11 rounded-xl bg-transparent cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-[#6B7689]">
                Tema e papel de parede ficam salvos neste aparelho e voltam ao abrir o app.
              </p>
            </>
          )}

          {tab === 'notificacoes' && (
            <>
              <button
                type="button"
                onClick={async () => {
                  const perm = await requestPushPermission();
                  props.onToast(
                    perm === 'granted' ? 'Notificações ativadas!' : 'Permissão não concedida neste aparelho.',
                    perm === 'granted' ? 'success' : 'info',
                  );
                  (window as any).PlayVoiceNative?.requestNotificationPermission?.();
                }}
                className="w-full py-3 rounded-2xl bg-[#4F7CFF] text-white text-sm font-semibold"
              >
                Ativar notificações do aparelho
              </button>
              <Toggle label="Mensagens" value={p.notifications.messages} onChange={(v) => setNotif({ messages: v })} />
              <Toggle label="Menções (@você)" value={p.notifications.mentions} onChange={(v) => setNotif({ mentions: v })} />
              <Toggle label="Convites" value={p.notifications.invites} onChange={(v) => setNotif({ invites: v })} />
              <Toggle label="Pedidos de amizade" value={p.notifications.friends} onChange={(v) => setNotif({ friends: v })} />
              <Toggle label="Chamadas recebidas" value={p.notifications.calls} onChange={(v) => setNotif({ calls: v })} />
              <Toggle label="Entrada em sala de voz" value={p.notifications.voice} onChange={(v) => setNotif({ voice: v })} />
              <Toggle label="Avisos dos servidores" value={p.notifications.server} onChange={(v) => setNotif({ server: v })} />
              <Toggle label="Música / Ouvir Juntos" value={p.notifications.music} onChange={(v) => setNotif({ music: v })} />
              <Toggle label="Som de notificação" value={p.notifications.sound} onChange={(v) => setNotif({ sound: v })} />
              <Toggle label="Vibrar ao receber chamada" value={p.notifications.vibrate} onChange={(v) => setNotif({ vibrate: v })} />
            </>
          )}

          {tab === 'audio' && (
            <>
              <Slider label="Volume geral da voz" value={Math.round(p.masterVolume * 100)} min={0} max={100} suffix="%" onChange={(v) => setP({ masterVolume: v / 100 })} />
              <Toggle label="Redução de ruído" hint="Quando o aparelho suporta, limpa teclado e vento." value={p.noiseSuppression} onChange={(v) => setP({ noiseSuppression: v })} />
              <Toggle label="Cancelamento de eco" value={p.echoCancellation} onChange={(v) => setP({ echoCancellation: v })} />
              <Toggle label="Apertar para falar" hint="Segure Espaço (teclado) para abrir o microfone." value={p.pushToTalk} onChange={(v) => setP({ pushToTalk: v })} />
              <div className="rounded-2xl bg-[#1C212C] border border-white/[0.07] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-white flex items-center gap-2">
                    <Mic className="h-4 w-4" /> Testar microfone
                  </span>
                  <button type="button" onClick={testMic} className="px-3.5 py-1.5 rounded-lg bg-[#4F7CFF] text-white text-xs font-semibold">
                    {micLevel !== null ? 'Parar teste' : 'Começar'}
                  </button>
                </div>
                <div className="h-3 rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-100"
                    style={{ width: `${Math.round((micLevel || 0) * 100)}%` }}
                  />
                </div>
                <p className="text-[11px] text-[#8B95A7]">
                  {micLevel !== null ? 'Fale algo — a barra mostra seu microfone de verdade.' : 'Nada é gravado nem enviado no teste.'}
                </p>
              </div>
              <p className="text-[11px] text-[#6B7689]">
                Microfone e saída de áudio também podem ser trocados dentro da sala de voz, quando o aparelho oferece opções.
              </p>
            </>
          )}

          {tab === 'conta' && (
            <>
              <div className="rounded-2xl bg-[#1C212C] border border-white/[0.07] p-4 space-y-1">
                <div className="text-xs text-[#8B95A7]">E-mail da conta</div>
                <div className="text-sm font-medium text-white">{email || '—'}</div>
                <div className="text-[11px] text-[#6B7689]">
                  Nome e @usuário são únicos. Senha guardada com criptografia no servidor; sessões podem ser encerradas abaixo.
                </div>
              </div>
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <KeyRound className="h-4 w-4" /> Trocar senha
              </h3>
              <input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Senha atual" className={inputCls} />
              <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Nova senha (mín. 6)" className={inputCls} />
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch(apiUrl('/api/account/password'), {
                    method: 'POST',
                    headers: authHeaders,
                    body: JSON.stringify({ currentPassword, newPassword }),
                  });
                  const data = await res.json().catch(() => ({}));
                  if (res.ok) {
                    setCurrentPassword('');
                    setNewPassword('');
                    onToast('Senha alterada!', 'success');
                  } else {
                    onToast(data.error || 'Não foi possível trocar a senha.', 'error');
                  }
                }}
                className="w-full py-2.5 rounded-xl bg-[#4F7CFF] text-white text-sm font-semibold"
              >
                Alterar senha
              </button>
              <h3 className="text-sm font-semibold text-white pt-1">Sessões conectadas</h3>
              {sessions.length === 0 && <p className="text-xs text-[#8B95A7]">Carregando sessões…</p>}
              {sessions.map((s, i) => (
                <div key={i} className="flex justify-between text-xs px-3.5 py-2.5 rounded-xl bg-[#1C212C] border border-white/[0.06]">
                  <span className="text-white">{s.current ? 'Este aparelho' : 'Outro aparelho'}</span>
                  <span className="text-[#8B95A7]">
                    desde {new Date(s.createdAt).toLocaleDateString('pt-BR')}
                  </span>
                </div>
              ))}
              {sessions.length > 1 && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch(apiUrl('/api/account/sessions/revoke-others'), {
                      method: 'POST',
                      headers: authHeaders,
                    });
                    if (res.ok) {
                      onToast('Outras sessões encerradas.', 'success');
                      loadSessions();
                    }
                  }}
                  className="w-full py-2.5 rounded-xl bg-rose-500/15 text-rose-300 text-sm font-medium"
                >
                  Encerrar as outras sessões
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  props.onClose();
                  props.onLogout();
                }}
                className="w-full py-3 rounded-2xl border border-rose-500/40 text-rose-300 text-sm font-semibold"
              >
                Sair da conta
              </button>
            </>
          )}

          {tab === 'acessibilidade' && (
            <>
              <Slider label="Tamanho da fonte" value={p.fontScale} min={0.9} max={1.25} step={0.05} suffix="x" onChange={(v) => setP({ fontScale: v })} />
              <Toggle label="Alto contraste" value={p.highContrast} onChange={(v) => setP({ highContrast: v })} />
              <Toggle label="Reduzir animações" value={p.reduceMotion} onChange={(v) => setP({ reduceMotion: v })} />
              <Toggle
                label="Economia de bateria"
                hint="Desliga animações e o efeito vidro para gastar menos."
                value={p.batterySaver}
                onChange={(v) => setP({ batterySaver: v })}
              />
              <label className="block space-y-1.5">
                <span className="text-xs text-[#94A3B8]">Idioma / Language</span>
                <select
                  value={p.language}
                  onChange={(e) => setP({ language: e.target.value as 'pt' | 'en' })}
                  className={inputCls}
                >
                  <option value="pt">Português</option>
                  <option value="en">English (configurações)</option>
                </select>
              </label>
              <p className="text-[11px] text-[#6B7689]">
                Desempenho: o app já limita efeitos em telas pequenas; com economia de bateria ligada ele fica ainda mais leve.
              </p>
            </>
          )}

          {tab === 'dono' && user.isOwner && (
            <>
              <div className="rounded-2xl bg-amber-400/10 border border-amber-400/30 p-4 text-sm text-amber-100">
                👑 Você é o <strong>criador do PlayVoice</strong>. Só você pode colocar ou tirar o selo
                azul de verificado de qualquer pessoa.
              </div>
              <input
                value={ownerQuery}
                onChange={(e) => setOwnerQuery(e.target.value)}
                placeholder="Buscar jogador pelo nome ou @usuário…"
                className={inputCls}
              />
              <div className="space-y-2">
                {ownerUsers.map((u) => (
                  <div key={u.id} className="flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-[#1C212C] border border-white/[0.07]">
                    <Avatar name={u.name} src={u.avatarUrl} color={u.avatarColor} size="sm" />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-white flex items-center gap-1.5 truncate">
                        {u.name}
                        {u.verified && <VerifiedBadge size={15} />}
                        {u.isOwner && <OwnerBadge />}
                      </div>
                      <div className="text-[11px] text-[#8B95A7]">@{u.handle}</div>
                    </div>
                    {!u.isOwner && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await fetch(apiUrl('/api/owner/verified'), {
                            method: 'POST',
                            headers: authHeaders,
                            body: JSON.stringify({ userId: u.id, verified: !u.verified }),
                          });
                          if (res.ok) {
                            onToast(
                              u.verified ? `Verificado removido de ${u.name}.` : `${u.name} agora é verificado! ✔`,
                              'success',
                            );
                            loadOwnerUsers(ownerQuery);
                          } else {
                            const data = await res.json().catch(() => ({}));
                            onToast(data.error || 'Não foi possível alterar.', 'error');
                          }
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 ${
                          u.verified ? 'bg-rose-500/15 text-rose-300' : 'bg-[#0095F6] text-white'
                        }`}
                      >
                        {u.verified ? 'Tirar selo' : 'Verificar ✔'}
                      </button>
                    )}
                  </div>
                ))}
                {ownerUsers.length === 0 && (
                  <p className="text-xs text-[#8B95A7] text-center py-6">Nenhum jogador encontrado.</p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
