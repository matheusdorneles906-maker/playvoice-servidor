import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ImagePlus,
  Sticker,
  CornerUpLeft,
  Disc3,
  Edit2,
  Hash,
  Pin,
  Play,
  Send,
  Smile,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Channel,
  ChatMessage,
  ServerData,
  SpotifyTrack,
  UserProfile,
} from '../../shared/types';
import { Avatar } from './Avatar';
import { AdminBadge, OwnerBadge, VerifiedBadge } from './VerifiedBadge';
import { fileToResizedDataUrl } from '../lib/personalization';
import { limparTextoVisivel } from '../lib/texto';

interface ChatViewProps {
  server?: ServerData | null;
  channel: Channel;
  messages: ChatMessage[];
  currentUser: UserProfile;
  users: UserProfile[];
  typingUsers: string[];
  canSend: boolean;
  canPin: boolean;
  onSendMessage: (content: string, replyToId?: string, extra?: { imageUrl?: string; sticker?: string }) => void;
  onEditMessage: (messageId: string, content: string) => void;
  onDeleteMessage: (messageId: string) => void;
  onTogglePin: (messageId: string) => void;
  onReact: (messageId: string, emoji: string) => void;
  onVotePoll: (messageId: string, optionId: string) => void;
  onTyping: () => void;
  onPlayTrack: (track: SpotifyTrack) => void;
  searchQuery?: string;
}

const QUICK_EMOJIS = ['👍', '🔥', '🎧', '😂', '🎮', '❤️'];
const EMOJIS = ['😀','😂','🤣','😍','😎','🤔','😴','🥳','😡','👍','👎','👏','🙏','💪','🔥','❤️','💜','🎮','🎧','🏆','⚽','🚀','⭐','💯','👀','🎉','🍕','☕','🌙','⚡'];
const STICKERS = ['🔥','🎮','🏆','😂','❤️','👑','🚀','💀','🤡','🥶','😎','👾'];

function formatTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `Hoje ${time}`;
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${time}`;
}

export function ChatView({
  server,
  channel,
  messages,
  currentUser,
  users,
  typingUsers,
  canSend,
  canPin,
  onSendMessage,
  onEditMessage,
  onDeleteMessage,
  onTogglePin,
  onReact,
  onVotePoll,
  onTyping,
  onPlayTrack,
  searchQuery,
}: ChatViewProps) {
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [emojiMenuId, setEmojiMenuId] = useState<string | null>(null);
  const [showPinned, setShowPinned] = useState(false);
  const [picker, setPicker] = useState<'emoji' | 'sticker' | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const lastTypingSentRef = useRef(0);

  const visibleMessages = useMemo(() => {
    const q = (searchQuery || '').trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        m.content.toLowerCase().includes(q) ||
        m.authorName.toLowerCase().includes(q) ||
        m.embed?.title?.toLowerCase().includes(q) ||
        m.embed?.description?.toLowerCase().includes(q),
    );
  }, [messages, searchQuery]);

  const pinnedMessages = useMemo(() => messages.filter((m) => m.pinned), [messages]);

  const slashSuggestions = useMemo(() => {
    if (!draft.startsWith('/') || draft.includes(' ')) return [];
    const term = draft.slice(1).toLowerCase();
    const items: { botName: string; cmd: string; description: string; color: string }[] = [];
    for (const bot of (server?.bots || []).filter((b) => b.enabled)) {
      for (const c of bot.commands) {
        if (c.name.toLowerCase().includes(term)) {
          items.push({
            botName: bot.name,
            cmd: c.name,
            description: c.description,
            color: bot.avatarColor,
          });
        }
      }
    }
    return items.slice(0, 7);
  }, [draft, server]);

  const mentionSuggestions = useMemo(() => {
    const match = draft.match(/@([a-zA-Z0-9_.-]*)$/);
    if (!match) return [];
    const term = match[1].toLowerCase();
    return users
      .filter((u) => u.handle.toLowerCase().includes(term) || u.name.toLowerCase().includes(term))
      .slice(0, 5);
  }, [draft, users]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, channel.id]);

  const handleSubmit = () => {
    const text = draft.trim();
    if (!text || !canSend) return;
    onSendMessage(text, replyTo?.id);
    setDraft('');
    setReplyTo(null);
  };

  const handleChangeDraft = (val: string) => {
    setDraft(val);
    const now = Date.now();
    if (val.trim() && now - lastTypingSentRef.current > 2500) {
      lastTypingSentRef.current = now;
      onTyping();
    }
  };

  const renderMessageContent = (content: string) => {
    const parts = content.split(/(`[^`]+`|@[a-zA-Z0-9_.-]+)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('`') && part.endsWith('`')) {
        return (
          <code
            key={idx}
            className="font-mono text-[12px] bg-[#0B0D12] text-[#C8D4F7] px-1.5 py-0.5 rounded"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      if (part.startsWith('@') && part.length > 1) {
        return (
          <span
            key={idx}
            className="text-[#D4D4D8] bg-[#71717A]/15 px-1 rounded font-medium"
          >
            {part}
          </span>
        );
      }
      return <span key={idx}>{part}</span>;
    });
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#161A23] relative">
      {/* Pinned banner */}
      {pinnedMessages.length > 0 && (
        <div className="px-5 py-2 border-b border-white/[0.06] bg-[#131720] flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={() => setShowPinned((v) => !v)}
            className="flex items-center gap-2 text-[#94A3B8] hover:text-white transition-colors"
          >
            <Pin className="h-3.5 w-3.5 text-[#F59E0B]" />
            <span className="font-mono tabular-nums">{pinnedMessages.length}</span>
            <span>{pinnedMessages.length === 1 ? 'mensagem fixada' : 'mensagens fixadas'}</span>
          </button>
        </div>
      )}

      {showPinned && (
        <div className="border-b border-white/[0.08] bg-[#11141B] px-5 py-3 space-y-2 max-h-48 overflow-y-auto">
          {pinnedMessages.map((pm) => (
            <div key={pm.id} className="text-xs text-[#C8CFDC] flex items-start justify-between gap-3">
              <div>
                <span className="font-semibold text-white">{pm.authorName}: </span>
                <span>{pm.content || pm.embed?.title}</span>
              </div>
              {canPin && (
                <button
                  type="button"
                  onClick={() => onTogglePin(pm.id)}
                  className="text-[#8B95A7] hover:text-white shrink-0"
                >
                  Desafixar
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Messages Stream */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-5 space-y-1">
        {visibleMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-12 gap-3">
            <div className="h-14 w-14 rounded-2xl bg-[#1C212C] flex items-center justify-center text-[#71717A]">
              <Hash className="h-6 w-6" />
            </div>
            <div>
              <h3 className="font-display font-semibold text-white text-base">
                {searchQuery ? 'Nenhuma mensagem encontrada' : `Bem-vindo a #${channel.name}`}
              </h3>
              <p className="text-sm text-[#8B95A7] max-w-sm mt-1">
                {searchQuery
                  ? `Nenhum resultado para "${searchQuery}".`
                  : channel.topic ? limparTextoVisivel(channel.topic) : 'Envie a primeira mensagem ou experimente /ajuda.'}
              </p>
            </div>
          </div>
        ) : (
          visibleMessages.map((msg, idx) => {
            const prev = visibleMessages[idx - 1];
            const grouped =
              !msg.replyPreview &&
              prev &&
              prev.authorId === msg.authorId &&
              msg.createdAt - prev.createdAt < 5 * 60 * 1000 &&
              !prev.embed &&
              !msg.embed;

            const isOwn = msg.authorId === currentUser.id;
            const isMentioned = msg.mentions?.includes(currentUser.id);

            return (
              <div
                key={msg.id}
                className={`group relative px-2.5 rounded-lg transition-colors hover:bg-white/[0.025] ${
                  grouped ? 'py-0.5' : 'pt-2.5 pb-1 mt-1'
                } ${isMentioned ? 'bg-[#71717A]/[0.07]' : ''}`}
              >
                {/* Reply reference */}
                {msg.replyPreview && (
                  <div className="flex items-center gap-2 ml-11 mb-1 text-xs text-[#8B95A7] truncate">
                    <CornerUpLeft className="h-3 w-3 shrink-0" />
                    <span className="font-medium text-[#C8CFDC]">
                      {msg.replyPreview.authorName}
                    </span>
                    <span className="truncate">{msg.replyPreview.content}</span>
                  </div>
                )}

                <div className="flex items-start gap-3">
                  {grouped ? (
                    <div className="w-9 shrink-0 text-[10px] font-mono tabular-nums text-[#5D6679] opacity-0 group-hover:opacity-100 text-right pt-0.5 select-none">
                      {new Date(msg.createdAt).toLocaleTimeString('pt-BR', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                  ) : (
                    <Avatar
                      name={msg.authorName}
                      src={msg.authorAvatarUrl}
                      color={msg.authorColor}
                      size="md"
                      isBot={msg.isBot}
                    />
                  )}

                  <div className="flex-1 min-w-0">
                    {!grouped && (
                      <div className="flex items-baseline gap-2 mb-0.5">
                        <span
                          className="text-sm font-semibold pv-author-name"
                          style={{ color: msg.authorColor || '#E6E9F0' }}
                        >
                          {msg.authorName}
                          {users.find((u) => u.id === msg.authorId)?.verified && (
                            <VerifiedBadge size={14} />
                          )}
                          {users.find((u) => u.id === msg.authorId)?.isOwner && <OwnerBadge />}
                          {users.find((u) => u.id === msg.authorId)?.isAdmin &&
                            !users.find((u) => u.id === msg.authorId)?.isOwner && <AdminBadge />}

                        </span>
                        {msg.isBot && (
                          <span className="text-[10px] font-mono font-semibold text-[#71717A]">
                            BOT
                          </span>
                        )}
                        <span className="text-[11px] font-mono tabular-nums text-[#6B7689]">
                          {formatTime(msg.createdAt)}
                        </span>
                        {msg.pinned && (
                          <span className="text-[11px] text-[#F59E0B]">· fixada</span>
                        )}
                        {msg.editedAt && (
                          <span className="text-[11px] text-[#6B7689]">· editada</span>
                        )}
                      </div>
                    )}

                    {/* Message content or inline editor */}
                    {editingId === msg.id ? (
                      <div className="space-y-2 mt-1">
                        <input
                          type="text"
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              if (editDraft.trim()) onEditMessage(msg.id, editDraft.trim());
                              setEditingId(null);
                            } else if (e.key === 'Escape') {
                              setEditingId(null);
                            }
                          }}
                          autoFocus
                          className="w-full bg-[#0F1219] border border-[#71717A] rounded-md px-3 py-1.5 text-sm text-white focus:outline-none"
                        />
                        <div className="flex items-center gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              if (editDraft.trim()) onEditMessage(msg.id, editDraft.trim());
                              setEditingId(null);
                            }}
                            className="text-[#71717A] hover:underline font-medium"
                          >
                            Salvar
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="text-[#8B95A7] hover:text-white"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    ) : (
                      msg.content && (
                        <p
                          className={`pv-bubble text-[14.5px] leading-relaxed text-[#DDE2EC] break-words whitespace-pre-wrap ${
                            msg.authorId === currentUser.id ? 'pv-bubble-own' : ''
                          }`}
                        >
                          {renderMessageContent(msg.content)}
                        </p>
                      )
                    )}

                    {msg.sticker && (
                      <div className="text-6xl leading-none py-1 select-none" aria-label="Figurinha">
                        {msg.sticker}
                      </div>
                    )}
                    {msg.imageUrl && (
                      <img
                        src={msg.imageUrl}
                        alt="Imagem enviada no chat"
                        className="mt-1.5 max-w-[280px] w-full rounded-2xl border border-white/[0.1] object-cover"
                        loading="lazy"
                      />
                    )}

                    {/* Bot / Rich Embed */}
                    {msg.embed && (
                      <div className="mt-2 max-w-md rounded-xl bg-[#1C212C] border border-white/[0.08] p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="font-display text-sm font-semibold text-white">
                            {msg.embed.title}
                          </h4>
                          {msg.embed.kind === 'music' && (
                            <Disc3 className="h-4 w-4 text-[#1DB954] shrink-0" />
                          )}
                        </div>

                        {msg.embed.description && (
                          <p className="text-xs leading-relaxed text-[#B6BFCF]">
                            {msg.embed.description}
                          </p>
                        )}

                        {msg.embed.fields && msg.embed.fields.length > 0 && (
                          <div className="grid grid-cols-2 gap-2.5 pt-1">
                            {msg.embed.fields.map((f, i) => (
                              <div key={i}>
                                <div className="text-[11px] text-[#8B95A7]">{f.label}</div>
                                <div className="text-xs font-medium text-white font-mono tabular-nums mt-0.5">
                                  {f.value}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Interactive Spotify Track CTA */}
                        {msg.embed.track && (
                          <button
                            type="button"
                            onClick={() => onPlayTrack(msg.embed!.track!)}
                            className="mt-1 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#1DB954] hover:bg-[#1ed760] text-[#0B0D12] text-xs font-semibold transition-colors"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                            <span>Tocar na sessão</span>
                          </button>
                        )}

                        {/* Interactive Live Poll */}
                        {msg.embed.poll && (
                          <div className="space-y-2 pt-1">
                            <p className="text-sm font-medium text-white">
                              {msg.embed.poll.question}
                            </p>
                            {(() => {
                              const totalVotes = msg.embed!.poll!.options.reduce(
                                (sum, o) => sum + o.votes.length,
                                0,
                              );
                              return msg.embed!.poll!.options.map((opt) => {
                                const voted = opt.votes.includes(currentUser.id);
                                const pct =
                                  totalVotes > 0
                                    ? Math.round((opt.votes.length / totalVotes) * 100)
                                    : 0;
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => onVotePoll(msg.id, opt.id)}
                                    className={`relative w-full text-left rounded-lg overflow-hidden border px-3 py-2 text-xs transition-colors ${
                                      voted
                                        ? 'border-[#71717A] text-white'
                                        : 'border-white/[0.08] text-[#C8CFDC] hover:border-white/[0.18]'
                                    }`}
                                  >
                                    <div
                                      className="absolute inset-y-0 left-0 bg-[#71717A]/20 transition-all duration-200"
                                      style={{ width: `${pct}%` }}
                                    />
                                    <div className="relative flex items-center justify-between gap-2">
                                      <span className="flex items-center gap-1.5 font-medium">
                                        {voted && <Check className="h-3.5 w-3.5 text-[#71717A]" />}
                                        {opt.label}
                                      </span>
                                      <span className="font-mono tabular-nums text-[#94A3B8]">
                                        {opt.votes.length} ({pct}%)
                                      </span>
                                    </div>
                                  </button>
                                );
                              });
                            })()}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Reactions */}
                    {msg.reactions.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        {msg.reactions.map((r) => {
                          const mine = r.userIds.includes(currentUser.id);
                          return (
                            <button
                              key={r.emoji}
                              type="button"
                              onClick={() => onReact(msg.id, r.emoji)}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-mono tabular-nums border transition-colors ${
                                mine
                                  ? 'bg-[#71717A]/15 border-[#71717A]/50 text-white'
                                  : 'bg-[#1C212C] border-white/[0.06] text-[#94A3B8] hover:border-white/[0.18]'
                              }`}
                            >
                              <span>{r.emoji}</span>
                              <span>{r.userIds.length}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Hover action bar */}
                <div className="absolute -top-3 right-3 flex md:hidden md:group-hover:flex items-center gap-0.5 bg-[#1C212C] border border-white/[0.1] rounded-lg p-0.5 shadow-lg z-10">
                  <button
                    type="button"
                    onClick={() =>
                      setEmojiMenuId((prevId) => (prevId === msg.id ? null : msg.id))
                    }
                    title="Reagir"
                    className="p-1.5 rounded hover:bg-white/[0.08] text-[#94A3B8] hover:text-white"
                  >
                    <Smile className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReplyTo(msg);
                      inputRef.current?.focus();
                    }}
                    title="Responder"
                    className="p-1.5 rounded hover:bg-white/[0.08] text-[#94A3B8] hover:text-white"
                  >
                    <CornerUpLeft className="h-3.5 w-3.5" />
                  </button>
                  {canPin && (
                    <button
                      type="button"
                      onClick={() => onTogglePin(msg.id)}
                      title={msg.pinned ? 'Desafixar' : 'Fixar mensagem'}
                      className="p-1.5 rounded hover:bg-white/[0.08] text-[#94A3B8] hover:text-[#F59E0B]"
                    >
                      <Pin className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {isOwn && !msg.embed && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(msg.id);
                        setEditDraft(msg.content);
                      }}
                      title="Editar"
                      className="p-1.5 rounded hover:bg-white/[0.08] text-[#94A3B8] hover:text-white"
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {(isOwn || canPin) && (
                    <button
                      type="button"
                      onClick={() => onDeleteMessage(msg.id)}
                      title="Excluir"
                      className="p-1.5 rounded hover:bg-rose-500/20 text-[#94A3B8] hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {emojiMenuId === msg.id && (
                  <div className="absolute top-5 right-3 z-20 flex items-center gap-1 bg-[#1C212C] border border-white/[0.12] rounded-lg px-1.5 py-1 shadow-xl">
                    {QUICK_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => {
                          onReact(msg.id, em);
                          setEmojiMenuId(null);
                        }}
                        className="p-1 rounded hover:bg-white/[0.1] text-base leading-none"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Typing Indicator */}
      <div className="h-5 px-6 text-xs text-[#8B95A7] flex items-center">
        {typingUsers.length > 0 && (
          <span>
            {typingUsers.join(', ')}{' '}
            {typingUsers.length === 1 ? 'está digitando…' : 'estão digitando…'}
          </span>
        )}
      </div>

      {/* Composer */}
      <div className="px-3 sm:px-5 pb-4 pt-1 relative shrink-0">
        {/* Slash command autocomplete */}
        {slashSuggestions.length > 0 && (
          <div className="absolute bottom-full left-5 right-5 mb-2 rounded-xl bg-[#1C212C] border border-white/[0.1] p-1.5 shadow-2xl z-30">
            <div className="px-2.5 py-1 text-[11px] font-medium text-[#8B95A7]">
              Comandos disponíveis
            </div>
            {slashSuggestions.map((item) => (
              <button
                key={`${item.botName}-${item.cmd}`}
                type="button"
                onClick={() => {
                  setDraft(`/${item.cmd} `);
                  inputRef.current?.focus();
                }}
                className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg hover:bg-white/[0.06] text-left transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="font-mono text-xs font-semibold"
                    style={{ color: item.color }}
                  >
                    /{item.cmd}
                  </span>
                  <span className="text-xs text-[#B6BFCF] truncate">{item.description}</span>
                </div>
                <span className="text-[11px] text-[#6B7689] shrink-0">{item.botName}</span>
              </button>
            ))}
          </div>
        )}

        {/* @mention autocomplete */}
        {mentionSuggestions.length > 0 && slashSuggestions.length === 0 && (
          <div className="absolute bottom-full left-5 right-5 mb-2 rounded-xl bg-[#1C212C] border border-white/[0.1] p-1.5 shadow-2xl z-30">
            {mentionSuggestions.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => {
                  setDraft((d) => d.replace(/@[a-zA-Z0-9_.-]*$/, `@${u.handle} `));
                  inputRef.current?.focus();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] text-left"
              >
                <Avatar name={u.name} src={u.avatarUrl} color={u.avatarColor} size="xs" />
                <span className="text-xs font-medium text-white">{u.name}</span>
                <span className="text-[11px] text-[#6B7689]">@{u.handle}</span>
              </button>
            ))}
          </div>
        )}

        {picker && (
          <div className="mb-2 rounded-2xl bg-[#1C212C] border border-white/[0.1] p-3 shadow-2xl pv-rise">
            <div className="text-[11px] font-medium text-[#8B95A7] mb-2">
              {picker === 'emoji' ? 'Emojis — toque para adicionar' : 'Figurinhas — toque para enviar'}
            </div>
            <div className="grid grid-cols-8 gap-1">
              {(picker === 'emoji' ? EMOJIS : STICKERS).map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => {
                    if (picker === 'emoji') {
                      setDraft((d) => d + em);
                      inputRef.current?.focus();
                    } else if (canSend) {
                      onSendMessage('', replyTo?.id, { sticker: em });
                      setReplyTo(null);
                      setPicker(null);
                    }
                  }}
                  className={`rounded-lg hover:bg-white/[0.1] ${picker === 'sticker' ? 'text-3xl py-1.5' : 'text-xl py-1'}`}
                >
                  {em}
                </button>
              ))}
            </div>
          </div>
        )}

        {replyTo && (
          <div className="flex items-center justify-between bg-[#11141B] border border-b-0 border-white/[0.08] rounded-t-xl px-3.5 py-2 text-xs text-[#94A3B8]">
            <span>
              Respondendo a <strong className="text-white">{replyTo.authorName}</strong>
            </span>
            <button
              type="button"
              onClick={() => setReplyTo(null)}
              className="hover:text-white transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div
          className={`flex items-end gap-2 bg-[#1C212C] border border-white/[0.08] focus-within:border-[#71717A]/60 px-3.5 py-2.5 ${
            replyTo ? 'rounded-b-xl' : 'rounded-xl'
          }`}
        >
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file || !canSend) return;
              try {
                const dataUrl = await fileToResizedDataUrl(file, 900, 0.82);
                onSendMessage(draft.trim(), replyTo?.id, { imageUrl: dataUrl });
                setDraft('');
                setReplyTo(null);
              } catch {
                // formato inválido: ignora sem quebrar o chat
              }
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={!canSend}
            title="Enviar imagem da galeria"
            className="p-2 rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/[0.08] disabled:opacity-35 shrink-0"
          >
            <ImagePlus className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => setPicker((v) => (v === 'emoji' ? null : 'emoji'))}
            title="Emojis"
            className="p-2 rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/[0.08] shrink-0"
          >
            <Smile className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => setPicker((v) => (v === 'sticker' ? null : 'sticker'))}
            title="Figurinhas"
            className="p-2 rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/[0.08] shrink-0"
          >
            <Sticker className="h-5 w-5" />
          </button>
          <textarea
            ref={inputRef}
            rows={1}
            value={draft}
            disabled={!canSend}
            onChange={(e) => handleChangeDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            placeholder={
              canSend
                ? server ? `Conversar em #${channel.name}${(server.bots || []).some((b) => b.enabled) ? ' · / comandos' : ''} · @ mencionar` : `Mensagem para ${channel.name}`
                : 'Seu cargo não tem permissão para enviar mensagens neste canal.'
            }
            className="flex-1 bg-transparent text-sm text-white placeholder-[#6B7689] resize-none focus:outline-none max-h-32 leading-relaxed"
          />
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!draft.trim() || !canSend}
            title="Enviar mensagem"
            className="p-2 rounded-lg bg-[#71717A] hover:bg-[#628BFF] disabled:opacity-35 disabled:cursor-not-allowed text-white transition-colors shrink-0"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
