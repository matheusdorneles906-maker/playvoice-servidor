import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Disc3,
  Hash,
  Home,
  Lock,
  Menu,
  Moon,
  Search,
  Sun,
  Settings,
  UserRound,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AccountPreferences,
  AppSnapshot,
  AuthSessionResponse,
  CallInfo,
  Channel,
  ChatMessage,
  DirectMessageThread,
  FriendRequest,
  ListeningRoomState,
  MemberStatus,
  NotificationItem,
  PermissionKey,
  PublicServerSummary,
  ServerData,
  SpotifyTrack,
  UserProfile,
  VoiceParticipant,
} from '../shared/types';
import { AuthGate } from './components/AuthGate';
import { ChannelSidebar } from './components/ChannelSidebar';
import { ChatView } from './components/ChatView';
import { MembersPanel } from './components/MembersPanel';
import {
  CreateChannelModal,
  CreateOrJoinServerModal,
  ProfileModal,
} from './components/Modals';
import { NotificationsPanel } from './components/NotificationsPanel';
import { OfflineOverlay } from './components/OfflineOverlay';
import { ServerRail } from './components/ServerRail';
import { ServerSettingsModal } from './components/ServerSettingsModal';
import { SpotifyPanel } from './components/SpotifyPanel';
import { VoiceStage } from './components/VoiceStage';
import { CallOverlay } from './components/CallOverlay';
import { FriendsPanel } from './components/FriendsPanel';
import { SettingsPanel, type ProfileSaveData } from './components/SettingsPanel';
import { apiUrl, nativeBridge, wsUrl } from './lib/api';
import {
  applyPersonalization,
  loadPersonalization,
  loadWallpaperImage,
  removeWallpaperImage,
  savePersonalization,
  saveWallpaperImage,
  type Personalization,
} from './lib/personalization';
import { useWebRTCVoice } from './hooks/useWebRTCVoice';
import { requestPushPermission, sendDesktopNotification } from './lib/notifications';
import { playNotificationChime } from './lib/sound';
import { limparTextoVisivel } from './lib/texto';

type RightPanelTab = 'members' | 'spotify' | 'notifications' | 'friends' | null;

interface ToastItem {
  id: string;
  message: string;
  kind: 'info' | 'error' | 'success';
}

const SESSION_TOKEN_KEY = 'pulso_session_token'; // mantém sessões já salvas

function checkPermission(
  server: ServerData | undefined,
  userId: string | null,
  perm: PermissionKey,
): boolean {
  if (!server || !userId) return false;
  if (server.ownerId === userId) return true;
  const rids = server.memberRoleIds[userId] || [];
  return rids.some((rid) => {
    const role = server.roles.find((r) => r.id === rid);
    return Boolean(role && (role.permissions.includes('admin') || role.permissions.includes(perm)));
  });
}

export default function App() {
  // Connectivity state (requires active Internet + server reachability)
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [checkingNet, setCheckingNet] = useState(false);

  // Authenticated session state
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [googleSetupToken, setGoogleSetupToken] = useState<string | null>(() => {
    try { return localStorage.getItem('rs_google_setup'); } catch { return null; }
  });
  const [savedPrefs, setSavedPrefs] = useState<AccountPreferences>({});

  // App state
  const [servers, setServers] = useState<ServerData[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [messagesByChannel, setMessagesByChannel] = useState<Record<string, ChatMessage[]>>({});
  const [voiceByChannel, setVoiceByChannel] = useState<Record<string, VoiceParticipant[]>>({});
  const [listeningByServer, setListeningByServer] = useState<Record<string, ListeningRoomState>>({});
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [activeServerId, setActiveServerId] = useState<string | null>(null);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [rightPanel, setRightPanel] = useState<RightPanelTab>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'members' : null,
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [typingByChannel, setTypingByChannel] = useState<
    Record<string, Record<string, { name: string; at: number }>>
  >({});
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Modals
  const [showServerModal, setShowServerModal] = useState(false);
  const [createChannelType, setCreateChannelType] = useState<'text' | 'voice' | null>(null);
  const [serverSettingsTab, setServerSettingsTab] = useState<
    'geral' | 'roles' | 'bots' | 'invites' | 'channels' | null
  >(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<string | null>(null);
  const [personalization, setPersonalization] = useState<Personalization>(() => loadPersonalization());
  const [wallpaperImage, setWallpaperImage] = useState<string | null>(null);
  const [friendIds, setFriendIds] = useState<string[]>([]);
  const [friendRequests, setFriendRequests] = useState<FriendRequest[]>([]);
  const [dmThreads, setDmThreads] = useState<DirectMessageThread[]>([]);
  const [blockedUserIds, setBlockedUserIds] = useState<string[]>([]);
  const [publicServers, setPublicServers] = useState<PublicServerSummary[]>([]);
  const [incomingCall, setIncomingCall] = useState<{ call: CallInfo; fromUser: UserProfile } | null>(null);
  const [activeCall, setActiveCall] = useState<CallInfo | null>(null);
  const [unreadByChannel, setUnreadByChannel] = useState<Record<string, number>>({});
  const [unreadDm, setUnreadDm] = useState<Record<string, number>>({});
  const [passwordPrompt, setPasswordPrompt] = useState<{ channel: Channel; action: 'open' | 'voice' } | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  const activeChannelIdRef = useRef<string | null>(null);
  const activeServerIdRef = useRef<string | null>(null);
  const voiceRef = useRef<any>(null);
  const personalizationRef = useRef(personalization);
  useEffect(() => {
    personalizationRef.current = personalization;
    applyPersonalization(personalization);
    savePersonalization(personalization);
  }, [personalization]);
  useEffect(() => {
    loadWallpaperImage().then((img) => {
      if (img) setWallpaperImage(img);
    });
  }, []);
  useEffect(() => {
    activeServerIdRef.current = activeServerId;
  }, [activeServerId]);
  useEffect(() => {
    activeChannelIdRef.current = activeChannelId;
    if (activeChannelId) {
      setUnreadByChannel((prev) => ({ ...prev, [activeChannelId]: 0 }));
    }
  }, [activeChannelId]);

  const wsRef = useRef<WebSocket | null>(null);
  const soundEnabledRef = useRef(true);
  const currentUserIdRef = useRef<string | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const voiceSignalHandlerRef = useRef<(event: string, payload: Record<string, unknown>) => void>(
    () => {},
  );
  const prefSaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);
  useEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);

  const addToast = useCallback((message: string, kind: 'info' | 'error' | 'success' = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  // Active Internet + Server reachability check
  const checkConnectivity = useCallback(async (showSpinner = false) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOnline(false);
      return false;
    }
    if (showSpinner) setCheckingNet(true);
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 20000);
      const res = await fetch(apiUrl('/api/health'), {
        cache: 'no-store',
        signal: controller.signal,
      });
      window.clearTimeout(timeout);
      const ok = res.ok;
      setIsOnline(ok);
      return ok;
    } catch {
      setIsOnline(false);
      return false;
    } finally {
      if (showSpinner) setCheckingNet(false);
    }
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      checkConnectivity(false);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    checkConnectivity(false);
    const interval = window.setInterval(() => checkConnectivity(false), 6000);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.clearInterval(interval);
    };
  }, [checkConnectivity]);

  const sendWs = useCallback((event: string, payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ event, payload }));
    }
  }, []);

  const voice = useWebRTCVoice({
    userId: currentUserId,
    sendSignal: sendWs,
    soundEnabled: soundEnabled && personalization.notifications.sound,
    onToast: addToast,
    masterVolume: personalization.masterVolume,
    echoCancellation: personalization.echoCancellation,
  });
  // Sincroniza preferências de áudio salvas com a sala de voz
  useEffect(() => {
    voiceRef.current = voice;
  }, [voice]);
  useEffect(() => {
    voice.setNoiseSuppression(personalization.noiseSuppression);
    voice.setPushToTalk(personalization.pushToTalk);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personalization.noiseSuppression, personalization.pushToTalk]);
  // Serviço de primeiro plano no Android (voz em segundo plano) + botão mutar
  useEffect(() => {
    const bridge = nativeBridge();
    (window as any).__pvToggleMute = () => voice.toggleMute();
    if (!bridge) return;
    if (voice.activeChannelId) {
      bridge.startCallService(activeCall ? 'Chamada RS Discord' : 'Sala de voz', voice.muted);
    } else {
      bridge.stopCallService();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice.activeChannelId, voice.muted, activeCall]);

  useEffect(() => {
    voiceSignalHandlerRef.current = (ev, payload) => {
      voice.handleSignal(ev, payload);
    };
  }, [voice]);

  const applySnapshot = useCallback(
    (snap: AppSnapshot, prefsOverride?: AccountPreferences) => {
      setServers(snap.servers);
      setUsers(snap.users);
      setMessagesByChannel(snap.messagesByChannel);
      setVoiceByChannel(snap.voiceByChannel);
      setListeningByServer(snap.listeningByServer);
      setNotifications(snap.notifications);
      setOnlineUserIds(snap.onlineUserIds);
      if (snap.friendIds) setFriendIds(snap.friendIds);
      if (snap.friendRequests) setFriendRequests(snap.friendRequests);
      if (snap.dmThreads) setDmThreads(snap.dmThreads);
      if (snap.blockedUserIds) setBlockedUserIds(snap.blockedUserIds);
      if (snap.publicServers) setPublicServers(snap.publicServers);

      const prefs = prefsOverride || savedPrefs;
      setActiveServerId((prev) => {
        const wanted = prev || prefs.lastServerId;
        const target = snap.servers.find((s) => s.id === wanted) || snap.servers[0];
        if (!target) return null;
        setActiveChannelId((chPrev) => {
          const wantedCh = chPrev || prefs.lastChannelId;
          if (wantedCh && target.channels.some((c) => c.id === wantedCh)) return wantedCh;
          return target.channels[0]?.id || null;
        });
        return target.id;
      });
    },
    [savedPrefs],
  );

  // Ticket de entrada vindo do botão "Entrar na minha conta" do Admin:
  // troca o ticket (uso único) por uma sessão salva e entra direto.
  const consumeLoginTicket = useCallback(
    async (ticket: string): Promise<boolean> => {
      try {
        const res = await fetch(apiUrl('/api/account/login-ticket'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ticket }),
        });
        const data = (await res.json().catch(() => ({}))) as AuthSessionResponse & {
          error?: string;
        };
        if (!res.ok || !data.token) {
          addToast(data.error || 'Esse link de entrada expirou. Aperte o botão no Admin de novo.', 'error');
          return false;
        }
        localStorage.setItem(SESSION_TOKEN_KEY, data.token);
        setSessionToken(data.token);
        setSessionEmail(data.email);
        setCurrentUserId(data.user.id);
        setSavedPrefs(data.preferences || {});
        setLoading(true);
        addToast(`Bem-vindo, ${data.user.name}! Você entrou direto pelo Admin. 👑`, 'success');
        return true;
      } catch {
        addToast('Não consegui conectar pra entrar. Confira a internet e aperte o botão no Admin de novo.', 'error');
        return false;
      }
    },
    [addToast],
  );

  // Conta nova pelo Google: o navegador volta pelo link
  // rsdiscord://entrar?googleSetup=... para completar nome/@ no app.
  useEffect(() => {
    (window as any).__rsGoogleSetup = (token: string) => {
      if (!token) return;
      try { localStorage.setItem('rs_google_setup', token); } catch {}
      setGoogleSetupToken(token);
    };
    return () => { delete (window as any).__rsGoogleSetup; };
  }, []);

  // App já aberto e o Admin aperta o botão: o Android chama esta função.
  useEffect(() => {
    (window as any).__rsLoginTicket = (ticket: string) => {
      if (ticket) void consumeLoginTicket(ticket);
    };
    return () => {
      delete (window as any).__rsLoginTicket;
    };
  }, [consumeLoginTicket]);

  // Restore saved session token on boot
  useEffect(() => {
    let active = true;
    (async () => {
      // Veio do Admin pelo link rsdiscord://entrar?ticket=... (o Android
      // coloca o ticket no hash da página ao abrir o app).
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const hashGoogleSetup = hashParams.get('googleSetup');
      if (hashGoogleSetup) {
        try { localStorage.setItem('rs_google_setup', hashGoogleSetup); } catch {}
        setGoogleSetupToken(hashGoogleSetup);
        history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      const hashTicket = hashParams.get('ticket');
      if (hashTicket) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
        const ok = await consumeLoginTicket(hashTicket);
        if (active) {
          setAuthReady(true);
          if (!ok) setLoading(false);
        }
        return;
      }
      const storedToken = localStorage.getItem(SESSION_TOKEN_KEY);
      if (!storedToken) {
        if (active) {
          setAuthReady(true);
          setLoading(false);
        }
        return;
      }
      try {
        const res = await fetch(apiUrl('/api/account/session'), {
          headers: { Authorization: `Bearer ${storedToken}` },
        });
        if (!res.ok) {
          localStorage.removeItem(SESSION_TOKEN_KEY);
          if (active) {
            setAuthReady(true);
            setLoading(false);
          }
          return;
        }
        const data = (await res.json()) as AuthSessionResponse;
        if (!active) return;
        setSessionToken(data.token);
        setSessionEmail(data.email);
        setCurrentUserId(data.user.id);
        setSavedPrefs(data.preferences || {});
        if (typeof data.preferences?.soundEnabled === 'boolean') {
          setSoundEnabled(data.preferences.soundEnabled);
        }
      } catch {
        setIsOnline(false);
      } finally {
        if (active) setAuthReady(true);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load workspace snapshot once authenticated
  useEffect(() => {
    if (!sessionToken || !currentUserId) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch(apiUrl('/api/bootstrap'), {
          headers: { Authorization: `Bearer ${sessionToken}` },
        });
        if (!res.ok) throw new Error('Falha ao carregar dados');
        const snap = (await res.json()) as AppSnapshot;
        if (active) applySnapshot(snap, savedPrefs);
      } catch {
        if (active) addToast('Não foi possível sincronizar os servidores.', 'error');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [addToast, applySnapshot, currentUserId, savedPrefs, sessionToken]);

  const handleAuthenticated = useCallback(
    (session: AuthSessionResponse) => {
      localStorage.setItem(SESSION_TOKEN_KEY, session.token);
      try { localStorage.removeItem('rs_google_setup'); } catch {}
      setGoogleSetupToken(null);
      setSessionToken(session.token);
      setSessionEmail(session.email);
      setCurrentUserId(session.user.id);
      setSavedPrefs(session.preferences || {});
      if (typeof session.preferences?.soundEnabled === 'boolean') {
        setSoundEnabled(session.preferences.soundEnabled);
      }
      setLoading(true);
      addToast(`Bem-vindo, ${session.user.name}! Sua conta está salva.`, 'success');
    },
    [addToast],
  );

  const handleLogout = useCallback(async () => {
    voice.leaveVoice();
    wsRef.current?.close();
    const token = sessionToken;
    localStorage.removeItem(SESSION_TOKEN_KEY);
    setSessionToken(null);
    setSessionEmail(null);
    setCurrentUserId(null);
    setSavedPrefs({});
    if (token) {
      try {
        await fetch(apiUrl('/api/account/logout'), {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Ignore network failure on logout
      }
    }
    addToast('Você saiu da sua conta.', 'info');
  }, [addToast, sessionToken, voice]);

  // Autosave preferences (last server, last channel, sound) to the authenticated account
  useEffect(() => {
    if (!sessionToken || !activeServerId || !activeChannelId) return;
    if (prefSaveTimerRef.current !== null) window.clearTimeout(prefSaveTimerRef.current);
    prefSaveTimerRef.current = window.setTimeout(() => {
      fetch(apiUrl('/api/account/preferences'), {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          lastServerId: activeServerId,
          lastChannelId: activeChannelId,
          soundEnabled,
        }),
      }).catch(() => {});
    }, 800);
    return () => {
      if (prefSaveTimerRef.current !== null) window.clearTimeout(prefSaveTimerRef.current);
    };
  }, [activeChannelId, activeServerId, sessionToken, soundEnabled]);

  // WebSocket real-time connection with token authentication & auto-reconnect
  useEffect(() => {
    if (!sessionToken || !isOnline) return;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const ws = new WebSocket(wsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ event: 'auth:identify', payload: { token: sessionToken } }));
      };

      ws.onmessage = (ev) => {
        let packet: { event?: string; payload?: Record<string, unknown> };
        try {
          packet = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        const event = packet.event || '';
        const payload = packet.payload || {};

        if (event === 'auth:invalid' || event === 'account:banned') {
          localStorage.removeItem(SESSION_TOKEN_KEY);
          setSessionToken(null);
          setCurrentUserId(null);
          if (event === 'account:banned') {
            addToast(String(payload['error'] || 'Sua conta foi banida do RS Discord.'), 'error');
          }
          return;
        }

        if (event === 'sync:snapshot') {
          applySnapshot(payload as unknown as AppSnapshot);
          return;
        }

        if (event === 'server:created') {
          const srv = payload as unknown as ServerData;
          setServers((prev) => (prev.some((s) => s.id === srv.id) ? prev : [...prev, srv]));
          return;
        }

        if (event === 'server:updated') {
          const srv = payload as unknown as ServerData;
          setServers((prev) => prev.map((s) => (s.id === srv.id ? srv : s)));
          return;
        }

        if (event === 'user:updated') {
          const u = payload as unknown as UserProfile;
          setUsers((prev) =>
            prev.some((x) => x.id === u.id) ? prev.map((x) => (x.id === u.id ? u : x)) : [...prev, u],
          );
          return;
        }

        if (event === 'presence:updated') {
          const ids = Array.isArray(payload['onlineUserIds'])
            ? (payload['onlineUserIds'] as string[])
            : [];
          setOnlineUserIds(ids);
          const u = payload['user'] as UserProfile | undefined;
          if (u) {
            setUsers((prev) =>
              prev.some((x) => x.id === u.id) ? prev.map((x) => (x.id === u.id ? u : x)) : [...prev, u],
            );
          }
          return;
        }

        if (event === 'messages:seeded') {
          const chId = String(payload['channelId'] || '');
          const list = Array.isArray(payload['messages'])
            ? (payload['messages'] as ChatMessage[])
            : [];
          if (chId) setMessagesByChannel((prev) => ({ ...prev, [chId]: list }));
          return;
        }

        if (event === 'message:created') {
          const msg = payload as unknown as ChatMessage;
          setMessagesByChannel((prev) => {
            const list = prev[msg.channelId] || [];
            if (list.some((m) => m.id === msg.id)) return prev;
            return { ...prev, [msg.channelId]: [...list, msg] };
          });
          if (
            msg.authorId !== currentUserIdRef.current &&
            msg.channelId !== activeChannelIdRef.current
          ) {
            setUnreadByChannel((prev) => ({
              ...prev,
              [msg.channelId]: (prev[msg.channelId] || 0) + 1,
            }));
          }
          return;
        }

        if (event === 'message:updated') {
          const msg = payload as unknown as ChatMessage;
          setMessagesByChannel((prev) => {
            const list = prev[msg.channelId] || [];
            return { ...prev, [msg.channelId]: list.map((m) => (m.id === msg.id ? msg : m)) };
          });
          return;
        }

        if (event === 'message:deleted') {
          const chId = String(payload['channelId'] || '');
          const msgId = String(payload['messageId'] || '');
          setMessagesByChannel((prev) => ({
            ...prev,
            [chId]: (prev[chId] || []).filter((m) => m.id !== msgId),
          }));
          return;
        }

        if (event === 'messages:bulk_deleted') {
          const chId = String(payload['channelId'] || '');
          const ids = new Set(Array.isArray(payload['ids']) ? (payload['ids'] as string[]) : []);
          setMessagesByChannel((prev) => ({
            ...prev,
            [chId]: (prev[chId] || []).filter((m) => !ids.has(m.id)),
          }));
          return;
        }

        if (event === 'typing:update') {
          const chId = String(payload['channelId'] || '');
          const uid = String(payload['userId'] || '');
          const name = String(payload['userName'] || '');
          if (!chId || !uid) return;
          setTypingByChannel((prev) => ({
            ...prev,
            [chId]: { ...(prev[chId] || {}), [uid]: { name, at: Date.now() } },
          }));
          return;
        }

        if (event === 'voice:updated') {
          const chId = String(payload['channelId'] || '');
          const participants = Array.isArray(payload['participants'])
            ? (payload['participants'] as VoiceParticipant[])
            : [];
          setVoiceByChannel((prev) => ({ ...prev, [chId]: participants }));
          return;
        }

        if (
          event === 'voice:peers' ||
          event === 'voice:left' ||
          event === 'voice:force_muted' ||
          event === 'rtc:offer' ||
          event === 'rtc:answer' ||
          event === 'rtc:ice-candidate'
        ) {
          voiceSignalHandlerRef.current(event, payload);
          return;
        }

        if (event === 'spotify:updated') {
          const room = payload as unknown as ListeningRoomState;
          setListeningByServer((prev) => ({ ...prev, [room.serverId]: room }));
          return;
        }

        if (event === 'notification:created') {
          const n = payload as unknown as NotificationItem;
          setNotifications((prev) => (prev.some((x) => x.id === n.id) ? prev : [...prev, n]));
          if (!n.targetUserId || n.targetUserId === currentUserIdRef.current) {
            const prefs = personalizationRef.current.notifications;
            const categoryOn =
              n.kind === 'mention'
                ? prefs.mentions
                : n.kind === 'dm' || n.kind === 'message'
                  ? prefs.messages
                  : n.kind === 'friend'
                    ? prefs.friends
                    : n.kind === 'call'
                      ? prefs.calls
                      : n.kind === 'voice'
                        ? prefs.voice
                        : n.kind === 'spotify'
                          ? prefs.music
                          : n.kind === 'invite'
                            ? prefs.invites
                            : prefs.server;
            if (categoryOn) {
              if (soundEnabledRef.current && prefs.sound) playNotificationChime();
              if (document.hidden || n.kind === 'mention' || n.kind === 'call') {
                sendDesktopNotification(n.title, n.body, n.id);
              }
              if (n.kind !== 'call') addToast(`${n.title} — ${n.body}`, 'info');
            }
          }
          return;
        }

        if (event === 'notifications:read') {
          const uid = String(payload['userId'] || '');
          const ids = Array.isArray(payload['ids']) ? (payload['ids'] as string[]) : [];
          setNotifications((prev) =>
            prev.map((n) => {
              if (ids.length === 0 || ids.includes(n.id)) {
                return n.readBy.includes(uid) ? n : { ...n, readBy: [...n.readBy, uid] };
              }
              return n;
            }),
          );
          return;
        }


        if (event === 'server:deleted') {
          const serverId = String(payload['serverId'] || '');
          setServers((prev) => {
            const next = prev.filter((x) => x.id !== serverId);
            if (activeServerIdRef.current === serverId && next[0]) {
              setActiveServerId(next[0].id);
              setActiveChannelId(next[0].channels[0]?.id || null);
            }
            return next;
          });
          return;
        }

        if (event === 'social:updated') {
          if (Array.isArray(payload['friendIds'])) setFriendIds(payload['friendIds'] as string[]);
          if (Array.isArray(payload['friendRequests'])) {
            setFriendRequests(payload['friendRequests'] as FriendRequest[]);
          }
          if (Array.isArray(payload['blockedUserIds'])) {
            setBlockedUserIds(payload['blockedUserIds'] as string[]);
          }
          return;
        }

        if (event === 'dm:message' || event === 'dm:updated') {
          const threadId = String(payload['threadId'] || '');
          const msg = payload['message'] as ChatMessage | undefined;
          if (!threadId || !msg) return;
          setDmThreads((prev) => {
            const existing = prev.find((t) => t.id === threadId);
            if (!existing) {
              const otherId = msg.authorId === currentUserIdRef.current ? '' : msg.authorId;
              return [
                ...prev,
                {
                  id: threadId,
                  participantIds: [currentUserIdRef.current || '', otherId] as [string, string],
                  messages: [msg],
                },
              ];
            }
            return prev.map((t) => {
              if (t.id !== threadId) return t;
              const has = t.messages.some((m) => m.id === msg.id);
              return {
                ...t,
                messages: has
                  ? t.messages.map((m) => (m.id === msg.id ? msg : m))
                  : [...t.messages, msg],
              };
            });
          });
          if (event === 'dm:message' && msg.authorId !== currentUserIdRef.current) {
            setUnreadDm((prev) => ({ ...prev, [threadId]: (prev[threadId] || 0) + 1 }));
          }
          return;
        }

        if (event === 'dm:deleted') {
          const threadId = String(payload['threadId'] || '');
          const messageId = String(payload['messageId'] || '');
          setDmThreads((prev) =>
            prev.map((t) =>
              t.id === threadId
                ? { ...t, messages: t.messages.filter((m) => m.id !== messageId) }
                : t,
            ),
          );
          return;
        }

        if (event === 'call:incoming') {
          const call = payload['call'] as CallInfo;
          const fromUser = payload['fromUser'] as UserProfile;
          setIncomingCall({ call, fromUser });
          const prefs = personalizationRef.current.notifications;
          if (prefs.calls && prefs.sound) playNotificationChime();
          if (prefs.vibrate) nativeBridge()?.vibrate(400);
          sendDesktopNotification('Chamada recebida', `${fromUser.name} está te chamando no RS Discord.`, call.id);
          return;
        }

        if (event === 'call:started') {
          const call = payload as unknown as CallInfo;
          setActiveCall(call);
          setIncomingCall(null);
          voiceRef.current.joinVoice(call.channelId);
          return;
        }

        if (event === 'call:updated') {
          const call = payload as unknown as CallInfo;
          setActiveCall((prev) => (prev && prev.id === call.id ? call : prev));
          setIncomingCall((prev) => (prev && prev.call.id === call.id ? { ...prev, call } : prev));
          if (
            call.participantIds.length === 0 ||
            (!call.participantIds.includes(currentUserIdRef.current || '') &&
              !call.invitedIds.includes(currentUserIdRef.current || ''))
          ) {
            setActiveCall((prev) => (prev && prev.id === call.id ? null : prev));
          }
          return;
        }

        if (event === 'call:declined') {
          addToast(`${String(payload['byName'] || 'Seu amigo')} recusou a chamada.`, 'info');
          const call = payload as unknown as CallInfo;
          setActiveCall((prev) => {
            if (!prev || prev.id !== call.id) return prev;
            if (call.invitedIds.length === 0 && call.participantIds.length <= 1) {
              voiceRef.current.leaveVoice();
              return null;
            }
            return call;
          });
          return;
        }

        if (event === 'error:toast') {
          addToast(String(payload['message'] || 'Erro na operação'), 'error');
        }
      };

      ws.onclose = () => {
        if (!disposed) {
          reconnectTimerRef.current = window.setTimeout(connect, 2000);
        }
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [addToast, applySnapshot, isOnline, sessionToken]);

  // Clear stale typing indicators
  useEffect(() => {
    const t = window.setInterval(() => {
      const now = Date.now();
      setTypingByChannel((prev) => {
        let changed = false;
        const next: typeof prev = {};
        for (const [chId, map] of Object.entries(prev)) {
          const filtered: Record<string, { name: string; at: number }> = {};
          for (const [uid, entry] of Object.entries(map)) {
            if (now - entry.at < 4500) filtered[uid] = entry;
            else changed = true;
          }
          next[chId] = filtered;
        }
        return changed ? next : prev;
      });
    }, 1500);
    return () => window.clearInterval(t);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        voice.toggleMute();
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setShowServerModal(false);
        setCreateChannelType(null);
        setServerSettingsTab(null);
        setShowProfileModal(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [voice]);

  const currentUser = useMemo(
    () => users.find((u) => u.id === currentUserId) || null,
    [currentUserId, users],
  );
  const activeServer = useMemo(
    () => servers.find((s) => s.id === activeServerId) || servers[0] || null,
    [activeServerId, servers],
  );
  const activeChannel = useMemo(
    () =>
      activeServer?.channels.find((c) => c.id === activeChannelId) ||
      activeServer?.channels[0] ||
      null,
    [activeChannelId, activeServer],
  );

  const unreadNotifications = useMemo(
    () =>
      notifications.filter(
        (n) =>
          (!n.targetUserId || n.targetUserId === currentUserId) &&
          currentUserId &&
          !n.readBy.includes(currentUserId),
      ).length,
    [currentUserId, notifications],
  );

  const activeListeningRoom = activeServer ? listeningByServer[activeServer.id] || null : null;
  const anySpotifyPlaying = Object.values(listeningByServer).some((r) => r.isPlaying);

  const canManageChannels = checkPermission(activeServer || undefined, currentUserId, 'manage_channels');
  const canManageRoles = checkPermission(activeServer || undefined, currentUserId, 'manage_roles');
  const canManageBots = checkPermission(activeServer || undefined, currentUserId, 'manage_bots');
  const canCreateInvites = checkPermission(activeServer || undefined, currentUserId, 'create_invites');
  const canSend = checkPermission(activeServer || undefined, currentUserId, 'send_messages');
  const canPin = checkPermission(activeServer || undefined, currentUserId, 'pin_messages');
  const canMuteMembers = checkPermission(activeServer || undefined, currentUserId, 'mute_members');

  const apiHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
    }),
    [sessionToken],
  );

  const handleSelectServer = (id: string) => {
    setActiveServerId(id);
    const srv = servers.find((s) => s.id === id);
    if (srv) setActiveChannelId(srv.channels[0]?.id || null);
    setMobileMenuOpen(false);
  };

  const handleSelectChannel = (ch: Channel) => {
    if (ch.hasPassword && activeServer?.ownerId !== currentUserId) {
      setPasswordPrompt({ channel: ch, action: 'open' });
      setPasswordInput('');
      setMobileMenuOpen(false);
      return;
    }
    setActiveChannelId(ch.id);
    setSearchQuery('');
    setMobileMenuOpen(false);
  };

  const handleJoinVoice = (channelId: string) => {
    const ch = activeServer?.channels.find((c) => c.id === channelId);
    if (ch?.hasPassword && activeServer?.ownerId !== currentUserId && voice.activeChannelId !== channelId) {
      setPasswordPrompt({ channel: ch, action: 'voice' });
      setPasswordInput('');
      return;
    }
    voice.joinVoice(channelId);
  };

  const submitChannelPassword = async () => {
    if (!passwordPrompt) return;
    const res = await fetch(apiUrl(`/api/channels/${passwordPrompt.channel.id}/access`), {
      method: 'POST',
      headers: apiHeaders,
      body: JSON.stringify({ password: passwordInput }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      addToast(data.error || 'Senha incorreta.', 'error');
      return;
    }
    if (Array.isArray(data.messages)) {
      setMessagesByChannel((prev) => ({ ...prev, [passwordPrompt.channel.id]: data.messages }));
    }
    const ch = passwordPrompt.channel;
    setPasswordPrompt(null);
    setActiveChannelId(ch.id);
    if (passwordPrompt.action === 'voice' || ch.type === 'voice') voice.joinVoice(ch.id);
    addToast(`Sala "${ch.name}" liberada.`, 'success');
  };

  const startCall = (userIds: string[]) => {
    if (activeCall) {
      sendWs('call:add', { callId: activeCall.id, toUserIds: userIds });
      return;
    }
    sendWs('call:invite', { toUserIds: userIds });
    addToast('Chamando…', 'info');
  };

  const saveProfile = async (data: ProfileSaveData): Promise<boolean> => {
    const res = await fetch(apiUrl('/api/profile'), {
      method: 'POST',
      headers: apiHeaders,
      body: JSON.stringify(data),
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) {
      addToast(result.error || 'Não foi possível salvar o perfil.', 'error');
      return false;
    }
    if (result.user) {
      setUsers((prev) => prev.map((u) => (u.id === result.user.id ? result.user : u)));
    }
    return true;
  };

  const handlePlayTrack = (track: SpotifyTrack, queueOnly = false) => {
    if (!activeServer) return;
    sendWs('spotify:play_track', {
      serverId: activeServer.id,
      track,
      queueOnly,
    });
  };

  const handleSpotifyControl = (action: 'toggle' | 'next' | 'previous' | 'seek' | 'remove_queue', index?: number) => {
    if (!activeServer) return;
    sendWs('spotify:control', { serverId: activeServer.id, action, index, positionMs: action === 'seek' ? index : undefined });
  };

  // Offline lock screen blocks the entire app until Internet returns
  if (!isOnline) {
    return (
      <OfflineOverlay
        checking={checkingNet}
        onRetry={() => checkConnectivity(true)}
      />
    );
  }

  // Waiting for initial session check
  if (!authReady) {
    return (
      <div className="h-screen w-screen bg-[#0B0D12] flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="h-12 w-12 rounded-xl bg-[#71717A] text-white font-display font-bold text-lg flex items-center justify-center mx-auto">
            ▶
          </div>
          <p className="text-sm text-[#8B95A7]">Conectando ao RS Discord…</p>
        </div>
      </div>
    );
  }

  // Login / Register screen with 4-digit postal mail card
  if (!sessionToken) {
    return <AuthGate onAuthenticated={handleAuthenticated} googleSetupToken={googleSetupToken} />;
  }

  if (loading || !currentUser || !activeServer || !activeChannel) {
    return (
      <div className="h-screen w-screen bg-[#0B0D12] flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="h-12 w-12 rounded-xl bg-[#71717A] text-white font-display font-bold text-lg flex items-center justify-center mx-auto">
            ▶
          </div>
          <p className="text-sm text-[#8B95A7]">Carregando seus servidores…</p>
        </div>
      </div>
    );
  }

  const typingList = Object.values(typingByChannel[activeChannel.id] || {}).map((t) => t.name);

  const wp = personalization.wallpaper;
  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden flex bg-[#0B0D12] text-[#E6E9F0] pt-[env(safe-area-inset-top)]">
      {/* Papel de parede da galeria: imagem inteira (sem zoom forçado) atrás do vidro */}
      {wallpaperImage && (
        <img
          src={wallpaperImage}
          alt=""
          aria-hidden
          className="absolute inset-0 w-full h-full pointer-events-none"
          style={{
            objectFit: 'contain',
            objectPosition: `${wp.posX}% ${wp.posY}%`,
            transform: `scale(${wp.zoom})`,
            filter: `brightness(${wp.brightness}%) contrast(${wp.contrast}%) blur(${wp.blur}px)`,
            opacity: wp.opacity / 100,
          }}
        />
      )}
      <div
        aria-hidden
        className="absolute inset-0 pointer-events-none opacity-50"
        style={{
          background:
            'radial-gradient(circle at 15% 0%, color-mix(in srgb, var(--pv-accent) 26%, transparent), transparent 45%), radial-gradient(circle at 90% 100%, color-mix(in srgb, var(--pv-accent2) 20%, transparent), transparent 45%)',
        }}
      />
      {/* Desktop Rail & Sidebar */}
      <div className="relative z-10 hidden md:flex h-full shrink-0">
        <ServerRail
          servers={servers}
          activeServerId={activeServer.id}
          onSelectServer={handleSelectServer}
          onOpenCreateServer={() => setShowServerModal(true)}
          onToggleSpotify={() => setRightPanel((p) => (p === 'spotify' ? null : 'spotify'))}
          onToggleNotifications={() =>
            setRightPanel((p) => (p === 'notifications' ? null : 'notifications'))
          }
          unreadCount={unreadNotifications}
          spotifyPlaying={anySpotifyPlaying}
        />
        <ChannelSidebar
          server={activeServer}
          currentUser={currentUser}
          activeChannelId={activeChannel.id}
          voiceChannelId={voice.activeChannelId}
          voiceByChannel={voiceByChannel}
          listeningRoom={activeListeningRoom}
          muted={voice.muted}
          deafened={voice.deafened}
          canManageChannels={canManageChannels}
          onSelectChannel={handleSelectChannel}
          onJoinVoice={handleJoinVoice}
          onLeaveVoice={voice.leaveVoice}
          onToggleMute={voice.toggleMute}
          onToggleDeafen={voice.toggleDeafen}
          onOpenCreateChannel={(t) => setCreateChannelType(t)}
          onOpenServerSettings={(t) => setServerSettingsTab(t || 'roles')}
          onOpenProfileModal={() => setSettingsTab('perfil')}
          onOpenSpotifyPanel={() => setRightPanel('spotify')}
          onSpotifyControl={handleSpotifyControl}
          unreadByChannel={unreadByChannel}
          onOpenSettings={() => setSettingsTab('aparencia')}
        />
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="fixed inset-0 bg-black/70" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative z-10 flex h-full shadow-2xl pb-[calc(var(--pv-bottomnav-h)+env(safe-area-inset-bottom))]">
            <ServerRail
              servers={servers}
              activeServerId={activeServer.id}
              onSelectServer={handleSelectServer}
              onOpenCreateServer={() => {
                setMobileMenuOpen(false);
                setShowServerModal(true);
              }}
              onToggleSpotify={() => {
                setMobileMenuOpen(false);
                setRightPanel('spotify');
              }}
              onToggleNotifications={() => {
                setMobileMenuOpen(false);
                setRightPanel('notifications');
              }}
              unreadCount={unreadNotifications}
              spotifyPlaying={anySpotifyPlaying}
            />
            <ChannelSidebar
              server={activeServer}
              currentUser={currentUser}
              activeChannelId={activeChannel.id}
              voiceChannelId={voice.activeChannelId}
              voiceByChannel={voiceByChannel}
              listeningRoom={activeListeningRoom}
              muted={voice.muted}
              deafened={voice.deafened}
              canManageChannels={canManageChannels}
              onSelectChannel={handleSelectChannel}
              onJoinVoice={handleJoinVoice}
              onLeaveVoice={voice.leaveVoice}
              onToggleMute={voice.toggleMute}
              onToggleDeafen={voice.toggleDeafen}
              onOpenCreateChannel={(t) => {
                setMobileMenuOpen(false);
                setCreateChannelType(t);
              }}
              onOpenServerSettings={(t) => {
                setMobileMenuOpen(false);
                setServerSettingsTab(t || 'roles');
              }}
              onOpenProfileModal={() => {
                setMobileMenuOpen(false);
                setSettingsTab('perfil');
              }}
              onOpenSpotifyPanel={() => {
                setMobileMenuOpen(false);
                setRightPanel('spotify');
              }}
              onSpotifyControl={handleSpotifyControl}
              unreadByChannel={unreadByChannel}
              onOpenSettings={() => { setMobileMenuOpen(false); setSettingsTab('aparencia'); }}
            />
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="relative z-10 flex-1 flex flex-col min-w-0 h-full bg-[#161A23] pb-[calc(var(--pv-bottomnav-h)+env(safe-area-inset-bottom))] md:pb-0">
        <header className="pv-header h-14 px-4 border-b border-white/[0.06] flex items-center justify-between gap-4 shrink-0 bg-[#161A23]">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-1.5 -ml-1 rounded-lg text-[#94A3B8] hover:text-white"
              aria-label="Abrir canais"
            >
              <Menu className="h-5 w-5" />
            </button>
            {activeChannel.type === 'voice' ? (
              <Volume2 className="h-4.5 w-4.5 text-emerald-400 shrink-0" />
            ) : (
              <Hash className="h-4.5 w-4.5 text-[#6B7689] shrink-0" />
            )}
            <h1 className="font-display font-semibold text-[15px] text-white truncate min-w-0 flex items-center gap-1.5">
              {activeChannel.name}
              {(activeChannel.isPrivate || activeChannel.hasPassword) && (
                <Lock className="h-3.5 w-3.5 text-zinc-300" />
              )}
            </h1>
            {activeChannel.topic && (
              <>
                <span className="hidden lg:inline text-white/15">·</span>
                <p className="hidden lg:block text-xs text-[#8B95A7] truncate">
                  {limparTextoVisivel(activeChannel.topic)}
                </p>
              </>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {activeChannel.type === 'text' && searchOpen ? (
              <div className="flex items-center gap-1.5 bg-[#11141B] border border-white/[0.1] rounded-lg px-2.5 py-1">
                <Search className="h-3.5 w-3.5 text-[#8B95A7]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar mensagens..."
                  autoFocus
                  className="bg-transparent text-xs text-white w-36 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchOpen(false);
                  }}
                  className="text-[#8B95A7] hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              activeChannel.type === 'text' && (
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  title="Buscar mensagens"
                  className="p-2 rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/[0.06] transition-colors"
                >
                  <Search className="h-4 w-4" />
                </button>
              )
            )}

            <button
              type="button"
              onClick={() => setRightPanel((p) => (p === 'spotify' ? null : 'spotify'))}
              title="Ouvir Juntos (Spotify)"
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                rightPanel === 'spotify'
                  ? 'bg-[#1DB954]/20 text-[#1DB954]'
                  : 'text-[#94A3B8] hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <Disc3 className="h-4 w-4" />
              <span className="hidden sm:inline">Música</span>
            </button>

            <button
              type="button"
              onClick={() => setRightPanel((p) => (p === 'notifications' ? null : 'notifications'))}
              title="Notificações"
              className={`relative p-2 rounded-lg transition-colors ${
                rightPanel === 'notifications'
                  ? 'bg-white/[0.1] text-white'
                  : 'text-[#94A3B8] hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <Bell className="h-4 w-4" />
              {unreadNotifications > 0 && (
                <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-rose-500" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setRightPanel((p) => (p === 'friends' ? null : 'friends'))}
              title="Amigos e mensagens privadas"
              className={`relative p-2 rounded-lg transition-colors ${
                rightPanel === 'friends'
                  ? 'bg-white/[0.1] text-white'
                  : 'text-[#94A3B8] hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <UserRound className="h-4 w-4" />
              {(friendRequests.filter((r) => r.toUserId === currentUser.id).length > 0 ||
                Object.values(unreadDm).some((n) => n > 0)) && (
                <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-rose-500" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setRightPanel((p) => (p === 'members' ? null : 'members'))}
              title="Membros e cargos"
              className={`p-2 rounded-lg transition-colors ${
                rightPanel === 'members'
                  ? 'bg-white/[0.1] text-white'
                  : 'text-[#94A3B8] hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <Users className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() =>
                setPersonalization({
                  ...personalization,
                  appearance: personalization.appearance === 'light' ? 'dark' : 'light',
                })
              }
              title={personalization.appearance === 'light' ? 'Modo escuro (preto)' : 'Modo claro (branco)'}
              aria-label={personalization.appearance === 'light' ? 'Ativar modo escuro' : 'Ativar modo claro'}
              className="p-2 rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/[0.06] transition-colors"
            >
              {personalization.appearance === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => setSettingsTab('aparencia')}
              title="Configurações do RS Discord"
              className="p-2 rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/[0.06] transition-colors"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div className="flex-1 flex min-h-0 overflow-hidden">
          {activeChannel.type === 'voice' ? (
            <VoiceStage
              channel={activeChannel}
              participants={voiceByChannel[activeChannel.id] || []}
              currentUserId={currentUser.id}
              isConnectedHere={voice.activeChannelId === activeChannel.id}
              muted={voice.muted}
              deafened={voice.deafened}
              screenSharing={voice.screenSharing}
              noiseSuppression={voice.noiseSuppression}
              pushToTalk={voice.pushToTalk}
              audioInputs={voice.audioInputs}
              selectedInputId={voice.selectedInputId}
              peerVolumes={voice.peerVolumes}
              remoteScreens={voice.remoteScreens}
              localScreenStream={voice.localScreenStream}
              canMuteOthers={canMuteMembers}
              users={users}
              peerStates={voice.peerStates}
              locallyMuted={voice.locallyMuted}
              onToggleLocalMute={voice.toggleLocalMute}
              audioOutputs={voice.audioOutputs}
              selectedOutputId={voice.selectedOutputId}
              onChangeOutputDevice={voice.changeOutputDevice}
              masterVolume={personalization.masterVolume}
              onMasterVolume={(v) => setPersonalization({ ...personalization, masterVolume: v })}
              onJoin={() => handleJoinVoice(activeChannel.id)}
              onLeave={voice.leaveVoice}
              onToggleMute={voice.toggleMute}
              onToggleDeafen={voice.toggleDeafen}
              onToggleScreenShare={voice.toggleScreenShare}
              cameraOn={voice.cameraOn}
              facingMode={voice.facingMode}
              videoQuality={voice.videoQuality}
              localVideoStream={voice.localVideoStream}
              onToggleCamera={voice.toggleCamera}
              onFlipCamera={voice.flipCamera}
              onVideoQuality={voice.setVideoQuality}
              onChangeNoiseSuppression={(v) => {
                voice.setNoiseSuppression(v);
                setPersonalization({ ...personalization, noiseSuppression: v });
              }}
              onChangePushToTalk={(v) => {
                voice.setPushToTalk(v);
                setPersonalization({ ...personalization, pushToTalk: v });
              }}
              onChangeInputDevice={voice.changeInputDevice}
              onSetPeerVolume={voice.setPeerVolume}
              onMuteMember={(targetUserId) =>
                sendWs('voice:mute_member', { channelId: activeChannel.id, targetUserId })
              }
            />
          ) : (
            <ChatView
              server={activeServer}
              channel={activeChannel}
              messages={messagesByChannel[activeChannel.id] || []}
              currentUser={currentUser}
              users={users}
              typingUsers={typingList}
              canSend={canSend}
              canPin={canPin}
              searchQuery={searchQuery}
              onSendMessage={(content, replyToId, extra) => {
                sendWs('message:create', {
                  channelId: activeChannel.id,
                  content,
                  replyToId,
                  imageUrl: extra?.imageUrl,
                  sticker: extra?.sticker,
                  clientTempId: `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                });
              }}
              onEditMessage={(messageId, content) =>
                sendWs('message:edit', { channelId: activeChannel.id, messageId, content })
              }
              onDeleteMessage={(messageId) =>
                sendWs('message:delete', { channelId: activeChannel.id, messageId })
              }
              onTogglePin={(messageId) =>
                sendWs('message:pin', { channelId: activeChannel.id, messageId })
              }
              onReact={(messageId, emoji) =>
                sendWs('message:react', { channelId: activeChannel.id, messageId, emoji })
              }
              onVotePoll={(messageId, optionId) =>
                sendWs('poll:vote', { channelId: activeChannel.id, messageId, optionId })
              }
              onTyping={() => sendWs('typing:start', { channelId: activeChannel.id })}
              onPlayTrack={(track) => {
                handlePlayTrack(track, false);
                setRightPanel('spotify');
              }}
            />
          )}

          {rightPanel && (
            <aside className="fixed inset-0 z-[60] lg:static lg:z-auto flex w-full lg:w-[320px] shrink-0 border-l border-white/[0.06] h-full flex-col bg-[#11141B] pv-rise pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] lg:pt-0 lg:pb-0">
              <div className="lg:hidden flex items-center justify-between px-4 py-3 border-b border-white/[0.06] shrink-0">
                <span className="font-display font-semibold text-white text-sm">
                  {rightPanel === 'friends'
                    ? 'Amigos'
                    : rightPanel === 'spotify'
                      ? 'Música'
                      : rightPanel === 'notifications'
                        ? 'Notificações'
                        : 'Membros'}
                </span>
                <button type="button" onClick={() => setRightPanel(null)} className="p-2 rounded-lg text-[#94A3B8] hover:text-white" aria-label="Fechar painel">
                  <X className="h-5 w-5" />
                </button>
              </div>
              {rightPanel === 'friends' && sessionToken && (
                <FriendsPanel
                  users={users}
                  currentUser={currentUser}
                  onlineUserIds={onlineUserIds}
                  friendIds={friendIds}
                  friendRequests={friendRequests}
                  dmThreads={dmThreads}
                  blockedUserIds={blockedUserIds}
                  voiceByChannel={voiceByChannel}
                  activeServer={activeServer}
                  token={sessionToken}
                  unreadDm={unreadDm}
                  onMarkDmRead={(threadId) => setUnreadDm((prev) => ({ ...prev, [threadId]: 0 }))}
                  onCall={startCall}
                  onJoinVoice={(serverId, channel) => {
                    setActiveServerId(serverId);
                    setActiveChannelId(channel.id);
                    setRightPanel(null);
                    handleJoinVoice(channel.id);
                  }}
                  onSendDm={(toUserId, content, replyToId, extra) =>
                    sendWs('dm:create', { toUserId, content, replyToId, imageUrl: extra?.imageUrl, sticker: extra?.sticker })
                  }
                  onEditDm={(toUserId, messageId, content) => sendWs('dm:edit', { toUserId, messageId, content })}
                  onDeleteDm={(toUserId, messageId) => sendWs('dm:delete', { toUserId, messageId })}
                  onReactDm={(toUserId, messageId, emoji) => sendWs('dm:react', { toUserId, messageId, emoji })}
                  onTypingDm={(toUserId) => sendWs('dm:typing', { toUserId })}
                  onToast={addToast}
                />
              )}
              {rightPanel === 'members' && (
                <MembersPanel
                  server={activeServer}
                  users={users}
                  onlineUserIds={onlineUserIds}
                  canManageRoles={canManageRoles}
                  viewerId={currentUser.id}
                  viewerIsOwner={Boolean(currentUser.isOwner)}
                  viewerIsAdmin={Boolean(currentUser.isAdmin)}
                  onToggleBan={async (member, ban) => {
                    const res = await fetch(apiUrl(ban ? '/api/owner/ban' : '/api/owner/unban'), {
                      method: 'POST',
                      headers: apiHeaders,
                      body: JSON.stringify({ userId: member.id }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) {
                      addToast(data.error || 'Não foi possível ' + (ban ? 'banir.' : 'desbanir.'), 'error');
                      return;
                    }
                    setUsers((prev) =>
                      prev.map((u) =>
                        u.id === member.id
                          ? { ...u, banned: ban, isAdmin: ban ? false : u.isAdmin, banReason: undefined }
                          : u,
                      ),
                    );
                    addToast(
                      ban ? `🚫 ${member.name} foi banido do RS Discord.` : `✅ ${member.name} foi desbanido.`,
                      'success',
                    );
                  }}
                  onToggleMemberRole={async (memberId, roleId, assign) => {
                    const res = await fetch(apiUrl(`/api/servers/${activeServer.id}/members/${memberId}/roles`),
                      {
                        method: 'POST',
                        headers: apiHeaders,
                        body: JSON.stringify({ roleId, assign }),
                      },
                    );
                    if (!res.ok) {
                      const err = (await res.json()) as { error?: string };
                      addToast(err.error || 'Erro ao atualizar cargo.', 'error');
                    }
                  }}
                />
              )}
              {rightPanel === 'spotify' && (
                <SpotifyPanel
                  serverId={activeServer.id}
                  serverName={activeServer.name}
                  room={activeListeningRoom}
                  onPlayTrack={handlePlayTrack}
                  onControl={handleSpotifyControl}
                  onToast={addToast}
                />
              )}
              {rightPanel === 'notifications' && (
                <NotificationsPanel
                  notifications={notifications}
                  currentUserId={currentUser.id}
                  soundEnabled={soundEnabled}
                  onToggleSound={() => setSoundEnabled((v) => !v)}
                  onEnablePush={async () => {
                    const perm = await requestPushPermission();
                    addToast(
                      perm === 'granted'
                        ? 'Notificações push ativadas!'
                        : 'Permissão de notificação não concedida.',
                      perm === 'granted' ? 'success' : 'info',
                    );
                  }}
                  onMarkAllRead={async () => {
                    await fetch(apiUrl('/api/notifications/read'), {
                      method: 'POST',
                      headers: apiHeaders,
                      body: JSON.stringify({ ids: [] }),
                    });
                  }}
                  onJumpToNotification={(n) => {
                    if (n.serverId) setActiveServerId(n.serverId);
                    if (n.channelId) setActiveChannelId(n.channelId);
                  }}
                />
              )}
            </aside>
          )}
        </div>
      </main>

      {/* Modals */}
      {showServerModal && (
        <CreateOrJoinServerModal
          onClose={() => setShowServerModal(false)}
          publicServers={publicServers}
          onJoinPublic={async (serverId) => {
            const res = await fetch(apiUrl('/api/servers/join-public'), {
              method: 'POST',
              headers: apiHeaders,
              body: JSON.stringify({ serverId }),
            });
            const data = (await res.json()) as { server?: ServerData; error?: string };
            if (!res.ok || !data.server) {
              addToast(data.error || 'Não foi possível entrar.', 'error');
              return;
            }
            setActiveServerId(data.server.id);
            setActiveChannelId(data.server.channels[0]?.id || null);
            addToast(`Você entrou em "${data.server.name}"!`, 'success');
          }}
          onCreate={async (name, description, iconColor, extra) => {
            const res = await fetch(apiUrl('/api/servers'), {
              method: 'POST',
              headers: apiHeaders,
              body: JSON.stringify({ name, description, iconColor, ...extra }),
            });
            const data = (await res.json()) as { server?: ServerData; error?: string };
            if (!res.ok || !data.server) {
              addToast(data.error || 'Não foi possível criar o servidor.', 'error');
              return;
            }
            setServers((prev) => (prev.some((x) => x.id === data.server!.id) ? prev : [...prev, data.server!]));
            setActiveServerId(data.server.id);
            setActiveChannelId(data.server.channels[0]?.id || null);
            addToast(`Servidor "${data.server.name}" criado!`, 'success');
          }}
          onJoin={async (code) => {
            const res = await fetch(apiUrl('/api/servers/join'), {
              method: 'POST',
              headers: apiHeaders,
              body: JSON.stringify({ code }),
            });
            const data = (await res.json()) as { server?: ServerData; error?: string };
            if (!res.ok || !data.server) {
              addToast(data.error || 'Convite inválido.', 'error');
              return;
            }
            setActiveServerId(data.server.id);
            setActiveChannelId(data.server.channels[0]?.id || null);
            addToast(`Você entrou em "${data.server.name}"!`, 'success');
          }}
        />
      )}

      {createChannelType && (
        <CreateChannelModal
          defaultType={createChannelType}
          onClose={() => setCreateChannelType(null)}
          onCreate={async (payload) => {
            const res = await fetch(apiUrl(`/api/servers/${activeServer.id}/channels`), {
              method: 'POST',
              headers: apiHeaders,
              body: JSON.stringify(payload),
            });
            const data = (await res.json()) as { channel?: Channel; error?: string };
            if (!res.ok || !data.channel) {
              addToast(data.error || 'Erro ao criar canal.', 'error');
              return;
            }
            setActiveChannelId(data.channel.id);
            addToast(`Canal "${data.channel.name}" criado.`, 'success');
          }}
        />
      )}

      {serverSettingsTab && (
        <ServerSettingsModal
          server={activeServer}
          initialTab={serverSettingsTab}
          canManageRoles={canManageRoles}
          canManageBots={canManageBots}
          canManageChannels={canManageChannels}
          canCreateInvites={canCreateInvites}
          onClose={() => setServerSettingsTab(null)}
          onToast={addToast}
          onCreateRole={async (role) => {
            const res = await fetch(apiUrl(`/api/servers/${activeServer.id}/roles`), {
              method: 'POST',
              headers: apiHeaders,
              body: JSON.stringify(role),
            });
            if (res.ok) addToast(`Cargo "${role.name}" criado!`, 'success');
            else addToast('Erro ao criar cargo.', 'error');
          }}
          onDeleteRole={async (roleId) => {
            const res = await fetch(apiUrl(`/api/servers/${activeServer.id}/roles/${roleId}`), {
              method: 'DELETE',
              headers: apiHeaders,
            });
            if (res.ok) addToast('Cargo removido.', 'info');
          }}
          onCreateBot={async (bot) => {
            const res = await fetch(apiUrl(`/api/servers/${activeServer.id}/bots`), {
              method: 'POST',
              headers: apiHeaders,
              body: JSON.stringify(bot),
            });
            if (res.ok)
              addToast(
                bot.commandName
                  ? `Bot "${bot.name}" adicionado! Use /${bot.commandName}.`
                  : `Bot "${bot.name}" adicionado ao servidor!`,
                'success',
              );
            else {
              const data = await res.json().catch(() => null);
              addToast(data?.error || 'Erro ao adicionar bot.', 'error');
            }
          }}
          onToggleBot={async (botId, enabled) => {
            await fetch(apiUrl(`/api/servers/${activeServer.id}/bots/${botId}`), {
              method: 'PATCH',
              headers: apiHeaders,
              body: JSON.stringify({ enabled }),
            });
          }}
          onUpdateBot={async (botId, patch) => {
            const res = await fetch(apiUrl(`/api/servers/${activeServer.id}/bots/${botId}`), {
              method: 'PATCH',
              headers: apiHeaders,
              body: JSON.stringify(patch),
            });
            if (res.ok) addToast('Guardião atualizado! 🛡️', 'success');
            else addToast('Não foi possível atualizar o Guardião.', 'error');
          }}
          onDeleteBot={async (botId) => {
            const res = await fetch(apiUrl(`/api/servers/${activeServer.id}/bots/${botId}`), {
              method: 'DELETE',
              headers: apiHeaders,
            });
            if (res.ok) addToast('Bot removido do servidor.', 'info');
          }}
          onCreateInvite={async () => {
            const res = await fetch(apiUrl(`/api/servers/${activeServer.id}/invites`), {
              method: 'POST',
              headers: apiHeaders,
            });
            if (res.ok) addToast('Novo código de convite gerado!', 'success');
          }}
          currentUserId={currentUser.id}
          users={users}
          onUpdateServer={async (data) => {
            const res = await fetch(apiUrl(`/api/servers/${activeServer.id}`), {
              method: 'PATCH',
              headers: apiHeaders,
              body: JSON.stringify(data),
            });
            const result = await res.json().catch(() => ({}));
            if (res.ok) addToast('Servidor atualizado!', 'success');
            else addToast(result.error || 'Não foi possível editar o servidor.', 'error');
          }}
          onLeaveServer={async () => {
            const res = await fetch(apiUrl(`/api/servers/${activeServer.id}/leave`), {
              method: 'POST',
              headers: apiHeaders,
            });
            if (res.ok) addToast(`Você saiu de "${activeServer.name}".`, 'info');
          }}
          onDeleteServer={async () => {
            const res = await fetch(apiUrl(`/api/servers/${activeServer.id}`), {
              method: 'DELETE',
              headers: apiHeaders,
            });
            if (res.ok) addToast('Servidor excluído.', 'info');
          }}
          onKickMember={async (memberId, ban) => {
            const res = await fetch(apiUrl(`/api/servers/${activeServer.id}/kick`), {
              method: 'POST',
              headers: apiHeaders,
              body: JSON.stringify({ memberId, ban }),
            });
            if (res.ok) addToast(ban ? 'Membro banido.' : 'Membro removido.', 'info');
          }}
          onUpdateChannel={async (channelId, data) => {
            const res = await fetch(apiUrl(`/api/servers/${activeServer.id}/channels/${channelId}`), {
              method: 'PATCH',
              headers: apiHeaders,
              body: JSON.stringify(data),
            });
            const result = await res.json().catch(() => ({}));
            if (res.ok) addToast('Sala atualizada!', 'success');
            else addToast(result.error || 'Não foi possível editar a sala.', 'error');
          }}
          onDeleteChannel={async (channelId) => {
            const res = await fetch(apiUrl(`/api/servers/${activeServer.id}/channels/${channelId}`), {
              method: 'DELETE',
              headers: apiHeaders,
            });
            if (res.ok) {
              if (activeChannelId === channelId) {
                setActiveChannelId(activeServer.channels.find((c) => c.id !== channelId)?.id || null);
              }
              addToast('Canal removido.', 'info');
            }
          }}
        />
      )}

      {showProfileModal && (
        <ProfileModal
          user={currentUser}
          email={sessionEmail}
          onClose={() => setShowProfileModal(false)}
          onLogout={handleLogout}
          onSave={async (data: {
            name: string;
            handle: string;
            bio: string;
            bannerUrl?: string;
            removeBanner?: boolean;
          }) => {
            const res = await fetch(apiUrl('/api/profile'), {
              method: 'POST',
              headers: apiHeaders,
              body: JSON.stringify(data),
            });
            if (res.ok) {
              addToast('Perfil atualizado!', 'success');
            }
          }}
        />
      )}


      {/* Navegação inferior (celular) */}
      <nav className="pv-bottomnav md:hidden fixed bottom-[calc(10px+env(safe-area-inset-bottom))] inset-x-3 z-[55] pv-glass border border-white/[0.1] grid grid-cols-5 gap-1 p-1.5">
        {[
          { id: 'home', label: 'Início', icon: Home, active: !rightPanel, onClick: () => { setRightPanel(null); setMobileMenuOpen(true); } },
          { id: 'friends', label: 'Amigos', icon: UserRound, active: rightPanel === 'friends', onClick: () => setRightPanel('friends') },
          { id: 'music', label: 'Música', icon: Disc3, active: rightPanel === 'spotify', onClick: () => setRightPanel('spotify') },
          { id: 'bell', label: 'Avisos', icon: Bell, active: rightPanel === 'notifications', onClick: () => setRightPanel('notifications') },
          { id: 'profile', label: 'Perfil', icon: Settings, active: Boolean(settingsTab), onClick: () => setSettingsTab('perfil') },
        ].map(({ id, label, icon: Icon, active, onClick }) => (
          <button
            key={id}
            type="button"
            onClick={onClick}
            className={`relative flex flex-col items-center gap-0.5 py-2 text-[10px] font-semibold transition-all ${active ? 'pv-nav-active' : 'text-[#8B95A7]'}`}
          >
            <Icon className="h-5 w-5" />
            {label}
            {id === 'bell' && unreadNotifications > 0 && (
              <span className="absolute top-1.5 right-1/2 translate-x-4 min-w-[16px] h-4 px-0.5 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                {unreadNotifications > 9 ? '9+' : unreadNotifications}
              </span>
            )}
            {id === 'friends' &&
              (friendRequests.some((r) => r.toUserId === currentUser.id) ||
                Object.values(unreadDm).some((n) => n > 0)) && (
                <span className="absolute top-1.5 right-1/2 translate-x-4 h-2 w-2 rounded-full bg-rose-500" />
              )}
          </button>
        ))}
      </nav>

      {settingsTab && sessionToken && (
        <SettingsPanel
          user={currentUser}
          email={sessionEmail}
          token={sessionToken}
          initialTab={settingsTab}
          personalization={personalization}
          onPersonalization={setPersonalization}
          wallpaperImage={wallpaperImage}
          onWallpaperImage={(dataUrl) => {
            setWallpaperImage(dataUrl);
            if (dataUrl) saveWallpaperImage(dataUrl).catch(() => {});
            else removeWallpaperImage().catch(() => {});
          }}
          onSaveProfile={saveProfile}
          onLogout={handleLogout}
          onClose={() => setSettingsTab(null)}
          onToast={addToast}
        />
      )}

      <CallOverlay
        incoming={incomingCall}
        activeCall={activeCall}
        participants={activeCall ? voiceByChannel[activeCall.channelId] || [] : []}
        users={users}
        currentUserId={currentUser.id}
        muted={voice.muted}
        deafened={voice.deafened}
        friends={users.filter((u) => friendIds.includes(u.id))}
        onAccept={() => {
          if (!incomingCall) return;
          setActiveCall(incomingCall.call);
          const channelId = incomingCall.call.channelId;
          setIncomingCall(null);
          voice.joinVoice(channelId);
        }}
        onDecline={() => {
          if (incomingCall) sendWs('call:decline', { callId: incomingCall.call.id });
          setIncomingCall(null);
        }}
        onEnd={() => {
          if (activeCall) sendWs('call:end', { callId: activeCall.id });
          voice.leaveVoice();
          setActiveCall(null);
        }}
        onToggleMute={voice.toggleMute}
        onToggleDeafen={voice.toggleDeafen}
        onAddFriend={(userId) => startCall([userId])}
        cameraOn={voice.cameraOn}
        screenSharing={voice.screenSharing}
        facingMode={voice.facingMode}
        localVideoStream={voice.localVideoStream}
        localScreenStream={voice.localScreenStream}
        remoteVideos={voice.remoteVideos}
        onToggleCamera={voice.toggleCamera}
        onFlipCamera={voice.flipCamera}
        onToggleScreenShare={voice.toggleScreenShare}
      />

      {passwordPrompt && (
        <div className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-5 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-[calc(1.25rem+env(safe-area-inset-bottom))] pv-fade overflow-y-auto">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitChannelPassword();
            }}
            className="w-full max-w-sm pv-glass rounded-3xl p-6 space-y-4 pv-rise"
          >
            <div className="flex items-center gap-2.5">
              <span className="h-11 w-11 rounded-2xl bg-zinc-300/15 text-zinc-200 flex items-center justify-center">
                <Lock className="h-5 w-5" />
              </span>
              <div>
                <h3 className="font-display font-bold text-white">Sala com senha</h3>
                <p className="text-xs text-[#94A3B8]">{passwordPrompt.channel.name}</p>
              </div>
            </div>
            <input
              type="password"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder="Digite a senha da sala"
              autoFocus
              className="w-full bg-[#11141B] border border-white/[0.12] rounded-xl px-3.5 py-3 text-sm text-white focus:outline-none focus:border-[#71717A]"
            />
            <div className="flex gap-2">
              <button type="button" onClick={() => setPasswordPrompt(null)} className="flex-1 py-2.5 rounded-xl bg-white/[0.07] text-sm text-white">
                Cancelar
              </button>
              <button type="submit" className="flex-1 py-2.5 rounded-xl bg-[#71717A] text-white text-sm font-semibold">
                Entrar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Real-time Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-[calc(var(--pv-bottomnav-h)+12px+env(safe-area-inset-bottom))] md:bottom-4 right-4 z-[95] flex flex-col gap-2 max-w-sm pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto rounded-xl px-4 py-2.5 text-xs font-medium shadow-2xl border ${
                t.kind === 'error'
                  ? 'bg-[#261619] border-rose-500/40 text-rose-200'
                  : t.kind === 'success'
                    ? 'bg-[#12241C] border-emerald-500/40 text-emerald-200'
                    : 'bg-[#1C212C] border-white/[0.12] text-[#E6E9F0]'
              }`}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
