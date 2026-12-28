import { useState } from 'react';
import { Globe, Hash, ImagePlus, Lock, Volume2, X } from 'lucide-react';
import type { PublicServerSummary, UserProfile } from '../../shared/types';
import { fileToResizedDataUrl } from '../lib/personalization';
import { VerifiedBadge } from './VerifiedBadge';

const PALETTE = ['#3F3F46', '#52525B', '#71717A', '#27272A', '#18181B', '#A1A1AA'];

export function CreateOrJoinServerModal({
  onClose,
  onCreate,
  onJoin,
  publicServers = [],
  onJoinPublic,
}: {
  onClose: () => void;
  onCreate: (
    name: string,
    description: string,
    iconColor: string,
    extra?: { isPublic?: boolean; iconUrl?: string },
  ) => Promise<void>;
  onJoin: (code: string) => Promise<void>;
  publicServers?: PublicServerSummary[];
  onJoinPublic?: (serverId: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState(PALETTE[0]);
  const [inviteCode, setInviteCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [isPublic, setIsPublic] = useState(false);
  const [iconUrl, setIconUrl] = useState<string | undefined>(undefined);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (mode === 'create' && name.trim()) {
        await onCreate(name.trim(), description.trim(), color, { isPublic, iconUrl });
      } else if (mode === 'join' && inviteCode.trim()) {
        await onJoin(inviteCode.trim());
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-[#161A23] border border-white/[0.1] p-6 space-y-5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display font-semibold text-white text-base">
            {mode === 'create' ? 'Criar servidor' : 'Entrar com convite'}
          </h2>
          <button type="button" onClick={onClose} className="text-[#8B95A7] hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex bg-[#11141B] p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setMode('create')}
            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'create' ? 'bg-[#1C212C] text-white' : 'text-[#8B95A7]'
            }`}
          >
            Criar novo
          </button>
          <button
            type="button"
            onClick={() => setMode('join')}
            className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'join' ? 'bg-[#1C212C] text-white' : 'text-[#8B95A7]'
            }`}
          >
            Entrar por código
          </button>
        </div>

        {mode === 'create' ? (
          <div className="space-y-3">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nome do servidor (ex.: Noite do Squad)"
              required
              autoFocus
              className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-sm text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
            />
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Descrição rápida (opcional)"
              className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-sm text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
            />
            <div className="flex items-center gap-2 pt-1">
              {PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`h-7 w-7 rounded-full ${color === c ? 'ring-2 ring-white' : 'opacity-70'}`}
                  style={{ backgroundColor: c }}
                />
              ))}
              <label className="ml-2 flex items-center gap-1.5 text-xs text-[#94A3B8] cursor-pointer">
                <ImagePlus className="h-4 w-4" />
                {iconUrl ? 'Ícone escolhido ✔' : 'Ícone da galeria'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) setIconUrl(await fileToResizedDataUrl(file, 384, 0.85).catch(() => undefined));
                  }}
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setIsPublic(false)}
                className={`flex items-center gap-2 p-3 rounded-xl border text-left ${!isPublic ? 'border-[#71717A] bg-[#71717A]/10 text-white' : 'border-white/[0.08] text-[#94A3B8]'}`}
              >
                <Lock className="h-4 w-4" />
                <span className="text-xs font-medium">Privado<br /><span className="font-normal opacity-70">só com convite</span></span>
              </button>
              <button
                type="button"
                onClick={() => setIsPublic(true)}
                className={`flex items-center gap-2 p-3 rounded-xl border text-left ${isPublic ? 'border-emerald-500 bg-emerald-500/10 text-white' : 'border-white/[0.08] text-[#94A3B8]'}`}
              >
                <Globe className="h-4 w-4" />
                <span className="text-xs font-medium">Público<br /><span className="font-normal opacity-70">aparece p/ todos</span></span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <input
              type="text"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
              placeholder="Código de convite (ex.: SQUAD26)"
              autoFocus
              className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-sm font-mono uppercase tracking-wider text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
            />
            {publicServers.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <p className="text-xs font-medium text-[#94A3B8]">Servidores públicos</p>
                {publicServers.map((srv) => (
                  <div key={srv.id} className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-[#11141B] border border-white/[0.07]">
                    {srv.iconUrl ? (
                      <img src={srv.iconUrl} alt="" className="h-9 w-9 rounded-xl object-cover" />
                    ) : (
                      <span className="h-9 w-9 rounded-xl flex items-center justify-center text-xs font-bold text-white" style={{ backgroundColor: srv.iconColor }}>
                        {srv.initials}
                      </span>
                    )}
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-medium text-white truncate">{srv.name}</span>
                      <span className="block text-[11px] text-[#8B95A7] truncate">
                        {srv.memberCount} membros{srv.description ? ` · ${srv.description}` : ''}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await onJoinPublic?.(srv.id);
                        onClose();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500 text-white text-xs font-semibold shrink-0"
                    >
                      Entrar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-medium text-[#94A3B8] hover:text-white"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2 rounded-lg bg-[#71717A] hover:bg-[#628BFF] text-white text-xs font-semibold"
          >
            {mode === 'create' ? 'Criar servidor' : 'Entrar'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function CreateChannelModal({
  defaultType,
  onClose,
  onCreate,
}: {
  defaultType: 'text' | 'voice';
  onClose: () => void;
  onCreate: (data: { name: string; type: 'text' | 'voice'; topic: string; userLimit?: number; isPrivate?: boolean; password?: string }) => Promise<void>;
}) {
  const [type, setType] = useState<'text' | 'voice'>(defaultType);
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [userLimit, setUserLimit] = useState(10);
  const [isPrivate, setIsPrivate] = useState(false);
  const [password, setPassword] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onCreate({
      name: name.trim(),
      type,
      topic: topic.trim(),
      userLimit: userLimit || undefined,
      isPrivate,
      password: password.trim() || undefined,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-[#161A23] border border-white/[0.1] p-6 space-y-5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display font-semibold text-white text-base">Criar canal</h2>
          <button type="button" onClick={onClose} className="text-[#8B95A7] hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setType('text')}
            className={`flex items-center gap-2 p-3 rounded-xl border text-left transition-colors ${
              type === 'text'
                ? 'border-[#71717A] bg-[#71717A]/10 text-white'
                : 'border-white/[0.08] bg-[#11141B] text-[#94A3B8]'
            }`}
          >
            <Hash className="h-4 w-4" />
            <span className="text-xs font-medium">Canal de texto</span>
          </button>
          <button
            type="button"
            onClick={() => setType('voice')}
            className={`flex items-center gap-2 p-3 rounded-xl border text-left transition-colors ${
              type === 'voice'
                ? 'border-emerald-500 bg-emerald-500/10 text-white'
                : 'border-white/[0.08] bg-[#11141B] text-[#94A3B8]'
            }`}
          >
            <Volume2 className="h-4 w-4" />
            <span className="text-xs font-medium">Canal de voz</span>
          </button>
        </div>

        <div className="space-y-3">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={type === 'text' ? 'clips-e-prints' : 'Call do Torneio'}
            required
            autoFocus
            className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-sm text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
          />
          <input
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="Descrição do canal (opcional)"
            className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-sm text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
          />
          <label className="flex items-center justify-between text-xs text-[#94A3B8]">
              <span>Limite de pessoas (0 = sem limite)</span>
              <input
                type="number"
                min={0}
                max={32}
                value={userLimit}
                onChange={(e) => setUserLimit(Number(e.target.value))}
                className="w-20 bg-[#11141B] border border-white/[0.1] rounded-lg px-2 py-1 text-white font-mono tabular-nums text-right"
              />
            </label>
          <label className="flex items-center justify-between gap-3 text-xs text-[#94A3B8] cursor-pointer">
            <span className="flex items-center gap-1.5"><Lock className="h-3.5 w-3.5" /> Sala privada (só quem você liberar nas configurações)</span>
            <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} className="h-4 w-4 accent-[#71717A]" />
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Senha da sala (opcional)"
            className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-sm text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
          />
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-medium text-[#94A3B8] hover:text-white"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="px-5 py-2 rounded-lg bg-[#71717A] hover:bg-[#628BFF] text-white text-xs font-semibold"
          >
            Criar canal
          </button>
        </div>
      </form>
    </div>
  );
}

export function ProfileModal({
  user,
  email,
  onClose,
  onSave,
  onLogout,
}: {
  user: UserProfile;
  email?: string | null;
  onClose: () => void;
  onSave: (data: {
    name: string;
    handle: string;
    bio: string;
    bannerUrl?: string;
    removeBanner?: boolean;
  }) => Promise<void>;
  onLogout?: () => void;
}) {
  const [name, setName] = useState(user.name);
  const [handle, setHandle] = useState(user.handle);
  const [bio, setBio] = useState(user.bio || '');
  const [bannerPreview, setBannerPreview] = useState<string | undefined>(user.bannerUrl);
  const [removeBanner, setRemoveBanner] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onSave({
      name: name.trim(),
      handle: handle.trim(),
      bio: bio.trim(),
      bannerUrl: removeBanner ? undefined : bannerPreview,
      removeBanner,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-[#161A23] border border-white/[0.1] p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display font-semibold text-white text-base flex items-center gap-1.5">Seu perfil {user.verified && <VerifiedBadge size={16} />}</h2>
            {email && <p className="text-xs text-[#8B95A7] mt-0.5">{email}</p>}
          </div>
          <button type="button" onClick={onClose} className="text-[#8B95A7] hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="text-xs text-[#94A3B8]">Nome de exibição</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#71717A]"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-[#94A3B8]">Usuário (@)</span>
            <input
              type="text"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#71717A]"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-[#94A3B8]">Biografia</span>
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={180}
              rows={2}
              placeholder="Conta quem você é no jogo…"
              className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
            />
          </label>
          <div className="space-y-1.5">
            <span className="text-xs text-[#94A3B8]">Foto de capa do perfil</span>
            <label
              className="relative block h-24 rounded-xl overflow-hidden cursor-pointer border border-white/[0.1]"
              style={{
                background:
                  bannerPreview && !removeBanner
                    ? undefined
                    : `linear-gradient(120deg, ${user.bannerColor || '#3F3F46'}, #D4D4D8)`,
              }}
            >
              {bannerPreview && !removeBanner && (
                <img src={bannerPreview} alt="Foto de capa do perfil" className="absolute inset-0 h-full w-full object-cover" />
              )}
              <span className="absolute inset-0 flex items-center justify-center gap-2 bg-black/35 text-white text-xs font-semibold">
                <ImagePlus className="h-4 w-4" />
                {bannerPreview && !removeBanner ? 'Trocar foto de capa' : 'Foto de capa da galeria'}
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                aria-label="Foto de capa da galeria"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  try {
                    setBannerPreview(await fileToResizedDataUrl(file, 1200, 0.8));
                    setRemoveBanner(false);
                  } catch {}
                }}
              />
            </label>
            {bannerPreview && !removeBanner && (
              <button
                type="button"
                onClick={() => {
                  setBannerPreview(undefined);
                  setRemoveBanner(true);
                }}
                className="text-xs font-medium text-rose-300"
              >
                Remover capa
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
          {onLogout ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onLogout();
              }}
              className="px-3 py-2 rounded-lg text-xs font-medium text-rose-400 hover:bg-rose-500/10 transition-colors"
            >
              Sair da conta
            </button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-xs font-medium text-[#94A3B8] hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-lg bg-[#71717A] hover:bg-[#628BFF] text-white text-xs font-semibold"
            >
              Salvar perfil
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
