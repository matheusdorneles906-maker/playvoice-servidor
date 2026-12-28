import { useMemo, useState } from 'react';
import { CopyHandle } from './CopyHandle';
import {
  ArrowLeft,
  Ban,
  Check,
  Flag,
  MessageCircle,
  Phone,
  UserMinus,
  UserPlus,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type {
  Channel,
  DirectMessageThread,
  FriendRequest,
  ServerData,
  UserProfile,
  VoiceParticipant,
} from '../../shared/types';
import { apiUrl } from '../lib/api';
import { Avatar } from './Avatar';
import { ChatView } from './ChatView';
import { AdminBadge, OwnerBadge, VerifiedBadge } from './VerifiedBadge';

interface FriendsPanelProps {
  users: UserProfile[];
  currentUser: UserProfile;
  onlineUserIds: string[];
  friendIds: string[];
  friendRequests: FriendRequest[];
  dmThreads: DirectMessageThread[];
  blockedUserIds: string[];
  voiceByChannel: Record<string, VoiceParticipant[]>;
  activeServer: ServerData | null;
  token: string;
  unreadDm: Record<string, number>;
  onMarkDmRead: (threadId: string) => void;
  onCall: (userIds: string[]) => void;
  onJoinVoice: (serverId: string, channel: Channel) => void;
  onSendDm: (
    toUserId: string,
    content: string,
    replyToId?: string,
    extra?: { imageUrl?: string; sticker?: string },
  ) => void;
  onEditDm: (toUserId: string, messageId: string, content: string) => void;
  onDeleteDm: (toUserId: string, messageId: string) => void;
  onReactDm: (toUserId: string, messageId: string, emoji: string) => void;
  onTypingDm: (toUserId: string) => void;
  onToast: (message: string, kind?: 'info' | 'error' | 'success') => void;
}

export function FriendsPanel(props: FriendsPanelProps) {
  const {
    users,
    currentUser,
    onlineUserIds,
    friendIds,
    friendRequests,
    dmThreads,
    blockedUserIds,
    token,
    onToast,
  } = props;
  const [addHandle, setAddHandle] = useState('');
  const [dmUserId, setDmUserId] = useState<string | null>(null);
  const [groupMode, setGroupMode] = useState(false);
  const [groupSelected, setGroupSelected] = useState<string[]>([]);
  const [menuUserId, setMenuUserId] = useState<string | null>(null);

  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const byId = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const friends = friendIds.map((id) => byId.get(id)).filter(Boolean) as UserProfile[];
  const incoming = friendRequests.filter((r) => r.toUserId === currentUser.id);
  const outgoing = friendRequests.filter((r) => r.fromUserId === currentUser.id);
  const blocked = blockedUserIds.map((id) => byId.get(id)).filter(Boolean) as UserProfile[];

  const api = async (path: string, method: string, body?: unknown) => {
    const res = await fetch(apiUrl(path), {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      onToast(data.error || 'Não foi possível concluir.', 'error');
      return null;
    }
    return data;
  };

  const threadFor = (userId: string) =>
    dmThreads.find((t) => t.participantIds.includes(userId) && t.participantIds.includes(currentUser.id));

  if (dmUserId) {
    const other = byId.get(dmUserId);
    const thread = threadFor(dmUserId);
    if (other) {
      const channel: Channel = {
        id: thread?.id || `dm-new-${other.id}`,
        serverId: 'dm',
        name: other.name,
        type: 'text',
        category: 'Mensagem privada',
        topic: `@${other.handle}`,
        position: 0,
      };
      return (
        <div className="flex flex-col h-full bg-[#11141B]">
          <div className="px-3 py-2.5 border-b border-white/[0.06] flex items-center gap-2.5 shrink-0">
            <button type="button" onClick={() => setDmUserId(null)} className="p-1.5 rounded-lg text-[#94A3B8] hover:text-white" aria-label="Voltar">
              <ArrowLeft className="h-4.5 w-4.5" />
            </button>
            <Avatar name={other.name} src={other.avatarUrl} color={other.avatarColor} size="sm" status={other.status} />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-white flex items-center gap-1.5 truncate">
                {other.name}
                {other.verified && <VerifiedBadge size={15} />}
                {other.isOwner && <OwnerBadge />}
                {other.isAdmin && !other.isOwner && <AdminBadge />}
              </div>
              <div className="text-[11px] text-[#8B95A7]">
                {onlineUserIds.includes(other.id) ? 'Online agora' : 'Offline'} · <CopyHandle handle={other.handle} />
              </div>
            </div>
            <button
              type="button"
              onClick={() => props.onCall([other.id])}
              title="Ligar para este amigo"
              className="p-2.5 rounded-full bg-emerald-500 text-white hover:bg-emerald-400"
            >
              <Phone className="h-4 w-4" />
            </button>
          </div>
          <ChatView
            server={null}
            channel={channel}
            messages={thread?.messages || []}
            currentUser={currentUser}
            users={users}
            typingUsers={[]}
            canSend
            canPin={false}
            onSendMessage={(content, replyToId, extra) => props.onSendDm(other.id, content, replyToId, extra)}
            onEditMessage={(id, content) => props.onEditDm(other.id, id, content)}
            onDeleteMessage={(id) => props.onDeleteDm(other.id, id)}
            onTogglePin={() => {}}
            onReact={(id, emoji) => props.onReactDm(other.id, id, emoji)}
            onVotePoll={() => {}}
            onTyping={() => props.onTypingDm(other.id)}
            onPlayTrack={() => {}}
          />
        </div>
      );
    }
  }

  return (
    <div className="flex flex-col h-full bg-[#11141B] overflow-y-auto p-4 gap-4">
      <div className="flex items-center justify-between">
        <h3 className="font-display font-semibold text-sm text-white flex items-center gap-2">
          <Users className="h-4 w-4 text-[#71717A]" /> Amigos
          <span className="text-[11px] font-mono text-[#6B7689]">
            {friends.filter((f) => onlineUserIds.includes(f.id)).length} online
          </span>
        </h3>
        <button
          type="button"
          onClick={() => {
            setGroupMode((v) => !v);
            setGroupSelected([]);
          }}
          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium ${groupMode ? 'bg-[#71717A] text-white' : 'bg-[#1C212C] text-[#94A3B8]'}`}
        >
          Chamada em grupo
        </button>
      </div>

      {groupMode && (
        <div className="rounded-2xl bg-[#1C212C] border border-white/[0.08] p-3 space-y-2 pv-rise">
          <p className="text-xs text-[#94A3B8]">Toque nos amigos para selecionar e ligue para todos de uma vez.</p>
          <button
            type="button"
            disabled={groupSelected.length === 0}
            onClick={() => props.onCall(groupSelected)}
            className="w-full py-2.5 rounded-xl bg-emerald-500 disabled:opacity-40 text-white text-sm font-semibold flex items-center justify-center gap-2"
          >
            <Phone className="h-4 w-4" /> Ligar para {groupSelected.length} amigo(s)
          </button>
        </div>
      )}

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!addHandle.trim()) return;
          const data = await api('/api/friends/request', 'POST', { handleOrId: addHandle.trim() });
          if (data) {
            onToast('Pedido de amizade enviado!', 'success');
            setAddHandle('');
          }
        }}
        className="flex gap-1.5"
      >
        <input
          value={addHandle}
          onChange={(e) => setAddHandle(e.target.value)}
          placeholder="@usuário do amigo"
          className="flex-1 min-w-0 bg-[#161A23] border border-white/[0.09] rounded-xl px-3 py-2.5 text-sm text-white placeholder-[#6B7689] focus:outline-none focus:border-[#71717A]"
        />
        <button type="submit" className="px-3.5 rounded-xl bg-[#71717A] text-white text-xs font-semibold flex items-center gap-1.5 shrink-0">
          <UserPlus className="h-4 w-4" /> Adicionar
        </button>
      </form>

      {incoming.length > 0 && (
        <section className="space-y-2">
          <h4 className="text-xs font-semibold text-[#94A3B8]">Pedidos recebidos</h4>
          {incoming.map((r) => {
            const from = byId.get(r.fromUserId);
            if (!from) return null;
            return (
              <div key={r.id} className="flex items-center gap-2.5 px-3 py-2.5 rounded-2xl bg-[#1C212C] border border-[#71717A]/30">
                <Avatar name={from.name} src={from.avatarUrl} color={from.avatarColor} size="sm" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-white flex items-center gap-1.5 truncate">
                    {from.name}
                    {from.verified && <VerifiedBadge size={14} />}

                  </div>
                  <div className="text-[11px] text-[#8B95A7]"><CopyHandle handle={from.handle} /> quer ser seu amigo</div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    if (await api('/api/friends/respond', 'POST', { requestId: r.id, accept: true })) {
                      onToast(`Agora você e ${from.name} são amigos!`, 'success');
                    }
                  }}
                  className="p-2 rounded-full bg-emerald-500 text-white"
                  aria-label="Aceitar"
                >
                  <Check className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => api('/api/friends/respond', 'POST', { requestId: r.id, accept: false })}
                  className="p-2 rounded-full bg-white/[0.08] text-[#94A3B8]"
                  aria-label="Recusar"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </section>
      )}

      {outgoing.length > 0 && (
        <p className="text-[11px] text-[#6B7689]">
          Pedidos enviados aguardando: {outgoing.map((r) => byId.get(r.toUserId)?.name).filter(Boolean).join(', ')}
        </p>
      )}

      <section className="space-y-1.5">
        {friends.length === 0 && (
          <p className="text-xs text-[#6B7689] text-center py-8">
            Nenhum amigo ainda. Adicione pelo @usuário acima.
          </p>
        )}
        {[...friends]
          .sort((a, b) => Number(onlineUserIds.includes(b.id)) - Number(onlineUserIds.includes(a.id)))
          .map((friend) => {
            const online = onlineUserIds.includes(friend.id);
            const thread = threadFor(friend.id);
            const unread = thread ? props.unreadDm[thread.id] || 0 : 0;
            const inVoice = Object.entries(props.voiceByChannel).some(
              ([chId, ps]) => !chId.startsWith('call_') && ps.some((p) => p.userId === friend.id),
            );
            const selected = groupSelected.includes(friend.id);
            return (
              <div key={friend.id} className="rounded-2xl bg-[#161A23] border border-white/[0.06] px-3 py-2.5">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (groupMode) {
                        setGroupSelected((prev) =>
                          selected ? prev.filter((id) => id !== friend.id) : [...prev, friend.id],
                        );
                      } else {
                        setDmUserId(friend.id);
                        if (thread) props.onMarkDmRead(thread.id);
                      }
                    }}
                    className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                  >
                    <Avatar name={friend.name} src={friend.avatarUrl} color={friend.avatarColor} size="sm" status={online ? friend.status : 'offline'} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 text-sm font-medium text-white truncate">
                        {friend.name}
                        {friend.verified && <VerifiedBadge size={14} />}
                        {friend.isOwner && <OwnerBadge />}
                        {friend.isAdmin && !friend.isOwner && <AdminBadge />}
                        {groupMode && selected && <Check className="h-4 w-4 text-emerald-400" />}
                      </span>
                      <span className="block text-[11px] text-[#8B95A7] truncate">
                        {inVoice ? '🔊 Em uma sala de voz' : online ? friend.activity || 'Online' : 'Offline'} · <CopyHandle handle={friend.handle} />
                      </span>
                    </span>
                  </button>
                  {unread > 0 && (
                    <span className="min-w-[20px] h-5 px-1 rounded-full bg-rose-500 text-white text-[11px] font-bold flex items-center justify-center">
                      {unread}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setDmUserId(friend.id);
                      if (thread) props.onMarkDmRead(thread.id);
                    }}
                    title="Mensagem privada"
                    className="p-2 rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/[0.06]"
                  >
                    <MessageCircle className="h-4.5 w-4.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => props.onCall([friend.id])}
                    title="Ligar"
                    className="p-2 rounded-full bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500 hover:text-white"
                  >
                    <Phone className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMenuUserId(menuUserId === friend.id ? null : friend.id)}
                    className="p-2 rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/[0.06] text-sm font-bold"
                    aria-label="Mais opções"
                  >
                    ⋯
                  </button>
                </div>
                {menuUserId === friend.id && (
                  <div className="mt-2 pt-2 border-t border-white/[0.06] grid grid-cols-2 gap-1.5 pv-rise">
                    {inVoice && (
                      <button
                        type="button"
                        onClick={() => {
                          const entry = Object.entries(props.voiceByChannel).find(
                            ([chId, ps]) => !chId.startsWith('call_') && ps.some((p) => p.userId === friend.id),
                          );
                          if (entry && props.activeServer) {
                            const channel = props.activeServer.channels.find((c) => c.id === entry[0]);
                            if (channel) props.onJoinVoice(props.activeServer.id, channel);
                            else onToast('Abra o servidor dele e toque na sala de voz.', 'info');
                          }
                        }}
                        className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-emerald-500/15 text-emerald-300 text-[11px] font-medium"
                      >
                        <Volume2 className="h-3.5 w-3.5" /> Entrar na mesma sala
                      </button>
                    )}
                    {props.activeServer && props.activeServer.invites[0] && (
                      <button
                        type="button"
                        onClick={() => {
                          props.onSendDm(
                            friend.id,
                            `Vem pro servidor "${props.activeServer!.name}" no RS Discord! Código de convite: ${props.activeServer!.invites[0].code}`,
                          );
                          onToast('Convite enviado na conversa!', 'success');
                        }}
                        className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#1C212C] text-[#E6E9F0] text-[11px] font-medium"
                      >
                        <UserPlus className="h-3.5 w-3.5" /> Convidar p/ servidor
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        if (await api(`/api/friends/${friend.id}`, 'DELETE')) {
                          onToast(`${friend.name} removido dos amigos.`, 'info');
                        }
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#1C212C] text-[#E6E9F0] text-[11px] font-medium"
                    >
                      <UserMinus className="h-3.5 w-3.5" /> Remover amigo
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (await api(`/api/users/${friend.id}/block`, 'POST', { block: true })) {
                          onToast(`${friend.name} bloqueado.`, 'info');
                        }
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-rose-500/15 text-rose-300 text-[11px] font-medium"
                    >
                      <Ban className="h-3.5 w-3.5" /> Bloquear
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const reason = window.prompt(`Denunciar ${friend.name}: qual o motivo?`);
                        if (!reason) return;
                        if (await api('/api/reports', 'POST', { targetUserId: friend.id, reason })) {
                          onToast('Denúncia enviada para a moderação.', 'success');
                        }
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#1C212C] text-[#E6E9F0] text-[11px] font-medium"
                    >
                      <Flag className="h-3.5 w-3.5" /> Denunciar
                    </button>
                  </div>
                )}
              </div>
            );
          })}
      </section>

      {blocked.length > 0 && (
        <section className="space-y-1.5">
          <h4 className="text-xs font-semibold text-[#94A3B8]">Bloqueados</h4>
          {blocked.map((u) => (
            <div key={u.id} className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#161A23] border border-white/[0.06]">
              <Avatar name={u.name} src={u.avatarUrl} color={u.avatarColor} size="xs" />
              <span className="flex-1 text-xs text-white truncate">{u.name} · <CopyHandle handle={u.handle} /></span>
              <button
                type="button"
                onClick={() => api(`/api/users/${u.id}/block`, 'POST', { block: false })}
                className="text-[11px] text-[#71717A] font-medium"
              >
                Desbloquear
              </button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
