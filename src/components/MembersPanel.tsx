import { useState } from 'react';
import { Bot, Check, Shield } from 'lucide-react';
import type { Role, ServerData, UserProfile } from '../../shared/types';
import { Avatar } from './Avatar';
import { OwnerBadge, VerifiedBadge } from './VerifiedBadge';

interface MembersPanelProps {
  server: ServerData;
  users: UserProfile[];
  onlineUserIds: string[];
  canManageRoles: boolean;
  onToggleMemberRole: (memberId: string, roleId: string, assign: boolean) => void;
}

export function MembersPanel({
  server,
  users,
  onlineUserIds,
  canManageRoles,
  onToggleMemberRole,
}: MembersPanelProps) {
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  const memberIds = new Set(Object.keys(server.memberRoleIds));
  // Ensure server owner is visible
  memberIds.add(server.ownerId);
  const serverMembers = users.filter((u) => memberIds.has(u.id));

  const sortedRoles = [...server.roles].sort((a, b) => b.position - a.position);

  const getTopRole = (userId: string): Role | undefined => {
    const rids = server.memberRoleIds[userId] || [];
    return sortedRoles.find((r) => rids.includes(r.id));
  };

  // Group online hoisted members by top role, bots separately, offline at bottom
  const onlineMembers = serverMembers.filter((u) => onlineUserIds.includes(u.id));
  const offlineMembers = serverMembers.filter((u) => !onlineUserIds.includes(u.id));

  const groups: { title: string; color?: string; members: UserProfile[] }[] = [];
  const placed = new Set<string>();

  for (const role of sortedRoles.filter((r) => r.hoist)) {
    const matching = onlineMembers.filter(
      (u) => !placed.has(u.id) && getTopRole(u.id)?.id === role.id,
    );
    if (matching.length > 0) {
      matching.forEach((m) => placed.add(m.id));
      groups.push({ title: role.name, color: role.color, members: matching });
    }
  }
  const restOnline = onlineMembers.filter((u) => !placed.has(u.id));
  if (restOnline.length > 0) {
    groups.push({ title: 'Online', members: restOnline });
  }

  const enabledBots = server.bots.filter((b) => b.enabled);

  return (
    <div className="flex flex-col h-full bg-[#11141B] overflow-y-auto px-3 py-4 gap-5">
      {groups.map((group) => (
        <section key={group.title} className="space-y-1">
          <div className="px-2 text-[11px] font-medium text-[#8B95A7] flex items-center justify-between">
            <span style={{ color: group.color || undefined }}>{group.title}</span>
            <span className="font-mono tabular-nums text-[#6B7689]">{group.members.length}</span>
          </div>
          {group.members.map((member) => {
            const topRole = getTopRole(member.id);
            const isSelected = selectedUserId === member.id;
            const roleIds = server.memberRoleIds[member.id] || [];
            return (
              <div key={member.id}>
                <button
                  type="button"
                  onClick={() => setSelectedUserId(isSelected ? null : member.id)}
                  className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-white/[0.05] transition-colors text-left"
                >
                  <Avatar
                    name={member.name}
                    src={member.avatarUrl}
                    color={topRole?.color || member.avatarColor}
                    size="sm"
                    status={member.status === 'offline' ? 'online' : member.status}
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      className="text-xs font-medium truncate"
                      style={{ color: topRole?.color || '#E6E9F0' }}
                    >
                      <span className="flex items-center gap-1">
                        {member.name}
                        {member.verified && <VerifiedBadge size={13} />}
                        {member.isOwner && <OwnerBadge />}
                      </span>
                    </div>
                    {member.activity && (
                      <div className="text-[11px] text-[#6B7689] truncate">{member.activity}</div>
                    )}
                  </div>
                </button>

                {isSelected && (
                  <div className="mx-2 my-1.5 p-2.5 rounded-lg bg-[#161A23] border border-white/[0.08] space-y-2">
                    {member.bio && <p className="text-[11px] text-[#C8CFDC]">{member.bio}</p>}
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#94A3B8]">
                      <Shield className="h-3 w-3" />
                      <span>Cargos de {member.name}</span>
                    </div>
                    <div className="space-y-1">
                      {sortedRoles.map((role) => {
                        const has = roleIds.includes(role.id);
                        return (
                          <button
                            key={role.id}
                            type="button"
                            disabled={!canManageRoles}
                            onClick={() => onToggleMemberRole(member.id, role.id, !has)}
                            className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded text-xs transition-colors ${
                              has
                                ? 'bg-white/[0.07] text-white'
                                : 'text-[#8B95A7] hover:bg-white/[0.04]'
                            } ${!canManageRoles ? 'cursor-default opacity-75' : ''}`}
                          >
                            <span className="flex items-center gap-2 truncate">
                              <span
                                className="h-2.5 w-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: role.color }}
                              />
                              <span className="truncate">{role.name}</span>
                            </span>
                            {has && <Check className="h-3.5 w-3.5 text-[#4F7CFF] shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ))}

      {/* Active Server Bots */}
      {enabledBots.length > 0 && (
        <section className="space-y-1">
          <div className="px-2 text-[11px] font-medium text-[#8B95A7] flex items-center justify-between">
            <span>Bots ativos</span>
            <span className="font-mono tabular-nums text-[#6B7689]">{enabledBots.length}</span>
          </div>
          {enabledBots.map((bot) => (
            <div
              key={bot.id}
              className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg"
            >
              <div
                className="h-8 w-8 rounded-full flex items-center justify-center text-white shrink-0"
                style={{ backgroundColor: bot.avatarColor }}
              >
                <Bot className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-white truncate flex items-center gap-1.5">
                  <span>{bot.name}</span>
                  <span className="text-[10px] font-mono text-[#4F7CFF]">BOT</span>
                </div>
                <div className="text-[11px] text-[#6B7689] truncate font-mono">
                  {bot.commands.map((c) => `/${c.name}`).slice(0, 3).join(' ')}
                </div>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Offline Members */}
      {offlineMembers.length > 0 && (
        <section className="space-y-1">
          <div className="px-2 text-[11px] font-medium text-[#6B7689] flex items-center justify-between">
            <span>Offline</span>
            <span className="font-mono tabular-nums">{offlineMembers.length}</span>
          </div>
          {offlineMembers.map((member) => {
            const topRole = getTopRole(member.id);
            const isSelected = selectedUserId === member.id;
            const roleIds = server.memberRoleIds[member.id] || [];
            return (
              <div key={member.id}>
                <button
                  type="button"
                  onClick={() => setSelectedUserId(isSelected ? null : member.id)}
                  className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-white/[0.04] opacity-60 hover:opacity-100 transition-all text-left"
                >
                  <Avatar
                    name={member.name}
                    src={member.avatarUrl}
                    color={topRole?.color || member.avatarColor}
                    size="sm"
                    status="offline"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-[#B6BFCF] truncate">{member.name}</div>
                    {member.activity && (
                      <div className="text-[11px] text-[#6B7689] truncate">{member.activity}</div>
                    )}
                  </div>
                </button>
                {isSelected && canManageRoles && (
                  <div className="mx-2 my-1.5 p-2.5 rounded-lg bg-[#161A23] border border-white/[0.08] space-y-1">
                    {sortedRoles.map((role) => {
                      const has = roleIds.includes(role.id);
                      return (
                        <button
                          key={role.id}
                          type="button"
                          onClick={() => onToggleMemberRole(member.id, role.id, !has)}
                          className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded text-xs ${
                            has ? 'bg-white/[0.07] text-white' : 'text-[#8B95A7] hover:bg-white/[0.04]'
                          }`}
                        >
                          <span className="flex items-center gap-2 truncate">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: role.color }}
                            />
                            <span className="truncate">{role.name}</span>
                          </span>
                          {has && <Check className="h-3.5 w-3.5 text-[#4F7CFF]" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
