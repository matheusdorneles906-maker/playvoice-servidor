import { useState } from 'react';
import { Bot, Check, Copy, Globe, Hash, ImagePlus, Lock, Plus, Settings2, Shield, Trash2, UserPlus, Volume2, X } from 'lucide-react';
import {
  PERMISSION_LABELS,
  type Channel,
  type PermissionKey,
  type ServerData,
  type UserProfile,
} from '../../shared/types';
import { fileToResizedDataUrl } from '../lib/personalization';
import { Avatar } from './Avatar';
import { VerifiedBadge } from './VerifiedBadge';
import { limparTextoVisivel } from '../lib/texto';

interface ServerSettingsModalProps {
  server: ServerData;
  initialTab?: 'geral' | 'roles' | 'bots' | 'invites' | 'channels';
  canManageRoles: boolean;
  canManageBots: boolean;
  canManageChannels: boolean;
  canCreateInvites: boolean;
  onClose: () => void;
  onCreateRole: (data: { name: string; color: string; permissions: PermissionKey[]; hoist: boolean }) => Promise<void>;
  onDeleteRole: (roleId: string) => Promise<void>;
  onCreateBot: (data: {
    preset?: string;
    name: string;
    description: string;
    avatarColor: string;
    commandName: string;
    commandDescription: string;
    responseTemplate: string;
  }) => Promise<void>;
  onToggleBot: (botId: string, enabled: boolean) => Promise<void>;
  onUpdateBot?: (botId: string, patch: Record<string, unknown>) => Promise<void>;
  onDeleteBot: (botId: string) => Promise<void>;
  onCreateInvite: () => Promise<void>;
  onDeleteChannel: (channelId: string) => Promise<void>;
  currentUserId?: string;
  users?: UserProfile[];
  onUpdateServer?: (data: Record<string, unknown>) => Promise<void>;
  onLeaveServer?: () => Promise<void>;
  onDeleteServer?: () => Promise<void>;
  onKickMember?: (memberId: string, ban: boolean) => Promise<void>;
  onUpdateChannel?: (channelId: string, data: Record<string, unknown>) => Promise<void>;
  onToast: (message: string, kind?: 'info' | 'error' | 'success') => void;
}

const COLORS = ['#3F3F46', '#52525B', '#71717A', '#27272A', '#18181B', '#A1A1AA'];
const ALL_PERMS: PermissionKey[] = [
  'admin',
  'manage_channels',
  'manage_roles',
  'manage_bots',
  'send_messages',
  'connect_voice',
  'mute_members',
  'pin_messages',
  'create_invites',
];

export function ServerSettingsModal({
  server,
  initialTab = 'roles',
  canManageRoles,
  canManageBots,
  canManageChannels,
  canCreateInvites,
  onClose,
  onCreateRole,
  onDeleteRole,
  onCreateBot,
  onToggleBot,
  onUpdateBot,
  onDeleteBot,
  onCreateInvite,
  onDeleteChannel,
  currentUserId,
  users = [],
  onUpdateServer,
  onLeaveServer,
  onDeleteServer,
  onKickMember,
  onUpdateChannel,
  onToast,
}: ServerSettingsModalProps) {
  const [tab, setTab] = useState<'geral' | 'roles' | 'bots' | 'invites' | 'channels'>(initialTab);
  const [srvName, setSrvName] = useState(server.name);
  const [srvDesc, setSrvDesc] = useState(server.description || '');
  const [srvPublic, setSrvPublic] = useState(Boolean(server.isPublic));
  const [editChannelId, setEditChannelId] = useState<string | null>(null);
  const [chName, setChName] = useState('');
  const [chTopic, setChTopic] = useState('');
  const [chLimit, setChLimit] = useState(0);
  const [chPrivate, setChPrivate] = useState(false);
  const [chPassword, setChPassword] = useState('');
  const isOwner = currentUserId === server.ownerId;
  const canEditServer = isOwner || canManageRoles;

  // Role form
  const [roleName, setRoleName] = useState('');
  const [roleColor, setRoleColor] = useState('#71717A');
  const [rolePerms, setRolePerms] = useState<PermissionKey[]>(['send_messages', 'connect_voice']);

  // Bot form
  const [botName, setBotName] = useState('');
  const [botDesc, setBotDesc] = useState('');
  const [botColor, setBotColor] = useState('#22C55E');
  const [cmdName, setCmdName] = useState('');
  const [cmdDesc, setCmdDesc] = useState('');
  const [cmdTemplate, setCmdTemplate] = useState('Olá {usuario}! Bem-vindo ao {servidor}.');

  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const togglePerm = (p: PermissionKey) => {
    setRolePerms((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  };

  const handleCopyInvite = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(code);
    onToast(`Código ${code} copiado!`, 'success');
    window.setTimeout(() => setCopiedCode(null), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] overflow-y-auto">
      <div className="w-full max-w-3xl max-h-[85vh] rounded-2xl bg-[#161A23] border border-white/[0.1] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
          <div>
            <h2 className="font-display font-semibold text-white text-base">
              Configurações · {server.name}
            </h2>
            <p className="text-xs text-[#8B95A7]">
              Gerencie cargos, permissões, canais e convites. Bots são opcionais: só entram se você adicionar.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#8B95A7] hover:text-white hover:bg-white/[0.06]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-6 pt-3 flex items-center gap-1 border-b border-white/[0.06] overflow-x-auto">
          {[
            { id: 'geral' as const, label: 'Servidor', icon: Settings2 },
            { id: 'roles' as const, label: 'Cargos e permissões', icon: Shield },
            { id: 'bots' as const, label: 'Bots e comandos', icon: Bot },
            { id: 'invites' as const, label: 'Convites', icon: UserPlus },
            { id: 'channels' as const, label: 'Canais', icon: Hash },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                tab === id
                  ? 'border-[#71717A] text-white'
                  : 'border-transparent text-[#8B95A7] hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">

          {tab === 'geral' && (
            <div className="space-y-5">
              {server.coverUrl && (
                <img src={server.coverUrl} alt="Capa do servidor" className="w-full h-32 object-cover rounded-2xl border border-white/[0.08]" />
              )}
              <div className="space-y-3">
                <label className="block space-y-1.5">
                  <span className="text-xs text-[#94A3B8]">Nome do servidor</span>
                  <input value={srvName} onChange={(e) => setSrvName(e.target.value)} disabled={!canEditServer} className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#71717A] disabled:opacity-60" />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs text-[#94A3B8]">Descrição</span>
                  <input value={srvDesc} onChange={(e) => setSrvDesc(e.target.value)} disabled={!canEditServer} className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#71717A] disabled:opacity-60" />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" disabled={!canEditServer} onClick={() => setSrvPublic(false)} className={`flex items-center gap-2 p-3 rounded-xl border text-left ${!srvPublic ? 'border-[#71717A] bg-[#71717A]/10 text-white' : 'border-white/[0.08] text-[#94A3B8]'}`}>
                    <Lock className="h-4 w-4" /><span className="text-xs font-medium">Privado</span>
                  </button>
                  <button type="button" disabled={!canEditServer} onClick={() => setSrvPublic(true)} className={`flex items-center gap-2 p-3 rounded-xl border text-left ${srvPublic ? 'border-emerald-500 bg-emerald-500/10 text-white' : 'border-white/[0.08] text-[#94A3B8]'}`}>
                    <Globe className="h-4 w-4" /><span className="text-xs font-medium">Público</span>
                  </button>
                </div>
                {canEditServer && (
                  <div className="flex flex-wrap gap-2">
                    <label className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1C212C] text-xs text-white cursor-pointer">
                      <ImagePlus className="h-4 w-4" /> Ícone da galeria
                      <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={async (e) => {
                        const f = e.target.files?.[0]; e.target.value = '';
                        if (f) await onUpdateServer?.({ iconUrl: await fileToResizedDataUrl(f, 384, 0.85) });
                      }} />
                    </label>
                    <label className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1C212C] text-xs text-white cursor-pointer">
                      <ImagePlus className="h-4 w-4" /> Capa da galeria
                      <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={async (e) => {
                        const f = e.target.files?.[0]; e.target.value = '';
                        if (f) await onUpdateServer?.({ coverUrl: await fileToResizedDataUrl(f, 1200, 0.85) });
                      }} />
                    </label>
                    <button type="button" onClick={() => onUpdateServer?.({ name: srvName.trim(), description: srvDesc.trim(), isPublic: srvPublic })} className="px-4 py-2 rounded-lg bg-[#71717A] text-white text-xs font-semibold">
                      Salvar servidor
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[#94A3B8]">Participantes ({Object.keys(server.memberRoleIds).length})</h3>
                {Object.keys(server.memberRoleIds).map((mid) => {
                  const member = users.find((u) => u.id === mid);
                  if (!member) return null;
                  return (
                    <div key={mid} className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#11141B] border border-white/[0.06]">
                      <Avatar name={member.name} src={member.avatarUrl} color={member.avatarColor} size="xs" />
                      <span className="flex-1 min-w-0 text-sm text-white truncate flex items-center gap-1.5">
                        {member.name}
                        {member.verified && <VerifiedBadge size={13} />}

                        {mid === server.ownerId && <span className="text-[10px] text-zinc-200 font-bold">CRIADOR DO SERVIDOR</span>}
                      </span>
                      {canEditServer && mid !== server.ownerId && mid !== currentUserId && (
                        <>
                          <button type="button" onClick={() => onKickMember?.(mid, false)} className="text-[11px] px-2 py-1 rounded-lg bg-white/[0.06] text-[#E6E9F0]">Remover</button>
                          <button type="button" onClick={() => onKickMember?.(mid, true)} className="text-[11px] px-2 py-1 rounded-lg bg-rose-500/15 text-rose-300">Banir</button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-white/[0.06] flex flex-wrap gap-2">
                {!isOwner && (
                  <button type="button" onClick={async () => { await onLeaveServer?.(); onClose(); }} className="px-4 py-2.5 rounded-xl border border-rose-500/40 text-rose-300 text-xs font-semibold">
                    Sair do servidor
                  </button>
                )}
                {isOwner && (
                  <button type="button" onClick={async () => {
                    if (window.confirm(`Excluir o servidor "${server.name}" para sempre?`)) {
                      await onDeleteServer?.();
                      onClose();
                    }
                  }} className="px-4 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-semibold">
                    Excluir servidor
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === 'roles' && (
            <>
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-[#94A3B8]">
                  Cargos ativos ({server.roles.length})
                </h3>
                <div className="space-y-2">
                  {[...server.roles]
                    .sort((a, b) => b.position - a.position)
                    .map((role) => (
                      <div
                        key={role.id}
                        className="rounded-xl bg-[#11141B] border border-white/[0.06] p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-3 w-3 rounded-full shrink-0"
                              style={{ backgroundColor: role.color }}
                            />
                            <span className="text-sm font-semibold text-white">{role.name}</span>
                          </div>
                          <div className="text-[11px] text-[#8B95A7] mt-1">
                            {role.permissions.map((p) => PERMISSION_LABELS[p]).join(' · ')}
                          </div>
                        </div>
                        {canManageRoles && role.name !== 'Fundador' && (
                          <button
                            type="button"
                            onClick={() => onDeleteRole(role.id)}
                            title="Excluir cargo"
                            className="p-2 rounded-lg text-[#8B95A7] hover:text-rose-400 hover:bg-rose-500/10 shrink-0"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    ))}
                </div>
              </div>

              {canManageRoles && (
                <div className="rounded-xl bg-[#1C212C] border border-white/[0.08] p-4 space-y-4">
                  <h4 className="text-sm font-semibold text-white">Criar novo cargo</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={roleName}
                      onChange={(e) => setRoleName(e.target.value)}
                      placeholder="Nome do cargo (ex.: Capitão)"
                      className="bg-[#11141B] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
                    />
                    <div className="flex items-center gap-2">
                      {COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setRoleColor(c)}
                          className={`h-7 w-7 rounded-full transition-transform ${
                            roleColor === c ? 'ring-2 ring-white scale-110' : 'opacity-70'
                          }`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {ALL_PERMS.map((p) => (
                      <label
                        key={p}
                        className="flex items-center gap-2 text-xs text-[#C8CFDC] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={rolePerms.includes(p)}
                          onChange={() => togglePerm(p)}
                          className="accent-[#71717A] h-3.5 w-3.5"
                        />
                        <span>{PERMISSION_LABELS[p]}</span>
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!roleName.trim()) return;
                      await onCreateRole({
                        name: roleName.trim(),
                        color: roleColor,
                        permissions: rolePerms,
                        hoist: true,
                      });
                      setRoleName('');
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#71717A] hover:bg-[#628BFF] text-white text-xs font-medium"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Criar cargo</span>
                  </button>
                </div>
              )}
            </>
          )}

          {tab === 'bots' && (
            <>
              <p className="text-xs text-[#8B95A7] mb-3">
                Bot só entra se você quiser. Nenhum bot é colocado sozinho no servidor — adicione
                um dos prontos ou crie o seu, e remova quando não quiser mais.
              </p>
              {server.bots.length === 0 && (
                <div className="rounded-xl bg-[#11141B] border border-dashed border-white/[0.12] p-4 text-center mb-3">
                  <p className="text-sm font-medium text-white">Nenhum bot neste servidor</p>
                  <p className="text-xs text-[#8B95A7] mt-1">
                    Está tudo limpo. Se um dia quiser um bot, é só adicionar aqui.
                  </p>
                </div>
              )}
              {canManageBots && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-3">
                  {[
                    { preset: 'music', name: 'DJ RS Discord', desc: 'Música e fila do Spotify (/play, /skip…)', color: '#1DB954' },
                    { preset: 'games', name: 'Juiz', desc: 'Dados, sorteios, times e enquetes (/dado…)', color: '#71717A' },
                    { preset: 'moderation', name: 'Guardião', desc: 'Cuida das salas: detecta palavrão, apaga/avisa e registra ocorrência pro criador', color: '#F59E0B' },
                  ].map((p) => {
                    const already = server.bots.some((b) => b.type === p.preset);
                    return (
                      <div key={p.preset} className="rounded-xl bg-[#11141B] border border-white/[0.06] p-3.5">
                        <div className="flex items-center gap-2">
                          <span className="h-8 w-8 rounded-lg flex items-center justify-center text-white shrink-0" style={{ backgroundColor: p.color }}>
                            <Bot className="h-4 w-4" />
                          </span>
                          <span className="text-sm font-semibold text-white">{p.name}</span>
                        </div>
                        <p className="text-[11px] text-[#8B95A7] mt-1.5 leading-relaxed">{p.desc}</p>
                        <button
                          type="button"
                          disabled={already}
                          onClick={() =>
                            onCreateBot({
                              preset: p.preset,
                              name: p.name,
                              description: p.desc,
                              avatarColor: p.color,
                              commandName: '',
                              commandDescription: '',
                              responseTemplate: '',
                            })
                          }
                          className={`mt-2.5 w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                            already
                              ? 'bg-white/[0.05] text-[#6B7689] cursor-default'
                              : 'bg-[#71717A] hover:bg-[#628BFF] text-white'
                          }`}
                        >
                          {already ? 'Já está no servidor' : 'Adicionar bot'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="space-y-2.5">
                {server.bots.map((bot) => (
                  <div
                    key={bot.id}
                    className="rounded-xl bg-[#11141B] border border-white/[0.06] p-4 flex items-start justify-between gap-4"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className="h-10 w-10 rounded-xl flex items-center justify-center text-white shrink-0"
                        style={{ backgroundColor: bot.avatarColor }}
                      >
                        <Bot className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-white">{bot.name}</span>
                          <span className="text-[10px] font-mono text-[#71717A]">BOT</span>
                        </div>
                        <p className="text-xs text-[#8B95A7] mt-0.5">{bot.description}</p>
                        <div className="text-[11px] font-mono text-[#C8D4F7] mt-1.5">
                          {bot.commands.map((c) => `/${c.name}`).join(' · ')}
                        </div>
                        {bot.type === 'moderation' && (
                          <div className="mt-2.5 space-y-1.5">
                            <label className="block text-[11px] font-semibold text-zinc-200">
                              🛡️ Ao detectar palavrão no chat:
                            </label>
                            <select
                              value={bot.guardAction || 'delete_warn'}
                              disabled={!canManageBots || !onUpdateBot}
                              onChange={(e) => onUpdateBot?.(bot.id, { guardAction: e.target.value })}
                              className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-zinc-300"
                            >
                              <option value="delete_warn">Apagar a mensagem e avisar na sala</option>
                              <option value="warn">Só avisar na sala (mensagem fica)</option>
                              <option value="delete">Apagar sem avisar na sala</option>
                              <option value="record">Só registrar a ocorrência</option>
                            </select>
                            <p className="text-[10px] text-[#6B7689] leading-relaxed">
                              Toda ocorrência fica registrada e o criador é avisado no app
                              RS Discord Admin. O Guardião vigia o chat de texto das salas.
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                    {canManageBots && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleBot(bot.id, !bot.enabled)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                            bot.enabled
                              ? 'bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25'
                              : 'bg-white/[0.06] text-[#8B95A7] hover:text-white'
                          }`}
                        >
                          {bot.enabled ? 'Ativo' : 'Pausado'}
                        </button>
                        <button
                          type="button"
                          title="Remover bot do servidor"
                          onClick={() => onDeleteBot(bot.id)}
                          className="p-1.5 rounded-lg text-[#8B95A7] hover:text-rose-400 hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {canManageBots && (
                <div className="rounded-xl bg-[#1C212C] border border-white/[0.08] p-4 space-y-3">
                  <h4 className="text-sm font-semibold text-white">Criar bot personalizado</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={botName}
                      onChange={(e) => setBotName(e.target.value)}
                      placeholder="Nome do bot (ex.: Anfitrião)"
                      className="bg-[#11141B] border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
                    />
                    <input
                      type="text"
                      value={botDesc}
                      onChange={(e) => setBotDesc(e.target.value)}
                      placeholder="Descrição curta"
                      className="bg-[#11141B] border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
                    />
                    <input
                      type="text"
                      value={cmdName}
                      onChange={(e) => setCmdName(e.target.value)}
                      placeholder="Comando sem barra (ex.: regras)"
                      className="bg-[#11141B] border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
                    />
                    <input
                      type="text"
                      value={cmdDesc}
                      onChange={(e) => setCmdDesc(e.target.value)}
                      placeholder="O que o comando faz"
                      className="bg-[#11141B] border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
                    />
                  </div>
                  <input
                    type="text"
                    value={cmdTemplate}
                    onChange={(e) => setCmdTemplate(e.target.value)}
                    placeholder="Resposta (use {usuario}, {servidor} ou {arg})"
                    className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
                  />
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      {COLORS.slice(0, 5).map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setBotColor(c)}
                          className={`h-6 w-6 rounded-full ${
                            botColor === c ? 'ring-2 ring-white' : 'opacity-70'
                          }`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!botName.trim() || !cmdName.trim()) return;
                        await onCreateBot({
                          name: botName.trim(),
                          description: botDesc.trim(),
                          avatarColor: botColor,
                          commandName: cmdName.trim(),
                          commandDescription: cmdDesc.trim(),
                          responseTemplate: cmdTemplate.trim(),
                        });
                        setBotName('');
                        setBotDesc('');
                        setCmdName('');
                        setCmdDesc('');
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#71717A] hover:bg-[#628BFF] text-white text-xs font-medium"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Adicionar bot</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'invites' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-[#8B95A7]">
                  Compartilhe um código para que amigos entrem diretamente em {server.name}.
                </p>
                {canCreateInvites && (
                  <button
                    type="button"
                    onClick={onCreateInvite}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#71717A] hover:bg-[#628BFF] text-white text-xs font-medium shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Novo convite</span>
                  </button>
                )}
              </div>
              <div className="space-y-2">
                {server.invites.map((inv) => (
                  <div
                    key={inv.code}
                    className="rounded-xl bg-[#11141B] border border-white/[0.06] px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="font-mono text-sm font-semibold text-white tracking-wider">
                        {inv.code}
                      </div>
                      <div className="text-[11px] text-[#8B95A7] font-mono tabular-nums">
                        {inv.uses} {inv.uses === 1 ? 'uso' : 'usos'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyInvite(inv.code)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1C212C] hover:bg-[#262D3D] text-xs text-white"
                    >
                      {copiedCode === inv.code ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          <span>Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copiar</span>
                        </>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'channels' && (
            <div className="space-y-2">
              {server.channels.map((ch) => (
                <div
                  key={ch.id}
                  className="rounded-xl bg-[#11141B] border border-white/[0.06] px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {ch.type === 'voice' ? (
                      <Volume2 className="h-4 w-4 text-emerald-400 shrink-0" />
                    ) : (
                      <Hash className="h-4 w-4 text-[#8B95A7] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white truncate flex items-center gap-1.5">
                        {ch.name}
                        {ch.isPrivate && <Lock className="h-3.5 w-3.5 text-zinc-300" />}
                        {ch.hasPassword && <span className="text-[10px] text-zinc-200">senha</span>}
                      </div>
                      <div className="text-[11px] text-[#8B95A7]">
                        {ch.category}{ch.userLimit ? ` · limite ${ch.userLimit}` : ''}{ch.topic ? ` · ${limparTextoVisivel(ch.topic)}` : ''}
                      </div>
                    </div>
                  </div>
                  {canManageChannels && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditChannelId(editChannelId === ch.id ? null : ch.id);
                        setChName(ch.name);
                        setChTopic(ch.topic || '');
                        setChLimit(ch.userLimit || 0);
                        setChPrivate(Boolean(ch.isPrivate));
                        setChPassword('');
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] text-[11px] text-white shrink-0"
                    >
                      Editar
                    </button>
                  )}
                  {canManageChannels && server.channels.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeleteChannel(ch.id)}
                      className="p-2 rounded-lg text-[#8B95A7] hover:text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
              {editChannelId && canManageChannels && (
                <div className="rounded-2xl bg-[#1C212C] border border-white/[0.08] p-4 space-y-3 pv-rise">
                  <h4 className="text-sm font-semibold text-white">Editar sala</h4>
                  <input value={chName} onChange={(e) => setChName(e.target.value)} placeholder="Nome da sala" className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-white" />
                  <input value={chTopic} onChange={(e) => setChTopic(e.target.value)} placeholder="Descrição da sala" className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-white" />
                  <div className="grid grid-cols-2 gap-3">
                    <label className="text-xs text-[#94A3B8] space-y-1 block">
                      Limite de pessoas (0 = sem limite)
                      <input type="number" min={0} max={99} value={chLimit} onChange={(e) => setChLimit(Number(e.target.value))} className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-white" />
                    </label>
                    <label className="flex items-center justify-between gap-2 text-xs text-[#94A3B8] pt-5 cursor-pointer">
                      Sala privada
                      <input type="checkbox" checked={chPrivate} onChange={(e) => setChPrivate(e.target.checked)} className="h-4 w-4 accent-[#71717A]" />
                    </label>
                  </div>
                  {chPrivate && (
                    <div className="space-y-1.5">
                      <div className="text-xs text-[#94A3B8]">Quem pode entrar nesta sala privada:</div>
                      <div className="flex flex-wrap gap-1.5">
                        {users
                          .filter((u) => server.memberRoleIds[u.id])
                          .map((u) => {
                            const ch = server.channels.find((c) => c.id === editChannelId);
                            const allowed = (ch?.allowedUserIds || []).includes(u.id);
                            return (
                              <button
                                key={u.id}
                                type="button"
                                onClick={() => {
                                  const current = new Set(ch?.allowedUserIds || []);
                                  if (allowed) current.delete(u.id);
                                  else current.add(u.id);
                                  onUpdateChannel?.(editChannelId, { allowedUserIds: Array.from(current) });
                                }}
                                className={`px-2.5 py-1.5 rounded-full text-[11px] font-medium ${allowed ? 'bg-emerald-500 text-white' : 'bg-white/[0.07] text-[#94A3B8]'}`}
                              >
                                {allowed ? '✔ ' : ''}{u.name}
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}
                  <input type="password" value={chPassword} onChange={(e) => setChPassword(e.target.value)} placeholder="Nova senha da sala (deixe vazio p/ manter)" className="w-full bg-[#11141B] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-white" />
                  <div className="flex gap-2">
                    <button type="button" onClick={async () => {
                      await onUpdateChannel?.(editChannelId, {
                        name: chName.trim(), topic: chTopic.trim(), userLimit: chLimit,
                        isPrivate: chPrivate, ...(chPassword.trim() ? { password: chPassword.trim() } : {}),
                      });
                      setEditChannelId(null);
                    }} className="px-4 py-2 rounded-lg bg-[#71717A] text-white text-xs font-semibold">
                      Salvar sala
                    </button>
                    <button type="button" onClick={() => onUpdateChannel?.(editChannelId, { removePassword: true })} className="px-3 py-2 rounded-lg bg-white/[0.06] text-xs text-[#E6E9F0]">
                      Tirar senha
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
