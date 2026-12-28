import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Disc3,
  ExternalLink,
  Link2,
  LogOut,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  SkipBack,
  SkipForward,
  Volume2,
  Trash2,
} from 'lucide-react';
import type { ListeningRoomState, SpotifyTrack } from '../../shared/types';
import { apiUrl } from '../lib/api';

interface SpotifyPanelProps {
  serverId: string;
  serverName: string;
  room: ListeningRoomState | null;
  onPlayTrack: (track: SpotifyTrack, queueOnly?: boolean) => void;
  onControl: (action: 'toggle' | 'next' | 'previous' | 'seek' | 'remove_queue', index?: number) => void;
  onToast: (message: string, kind?: 'info' | 'error' | 'success') => void;
}

function extractSpotifyTrackId(input: string): string | null {
  const trimmed = input.trim();
  const uriMatch = trimmed.match(/^spotify:track:([A-Za-z0-9]{15,30})$/);
  if (uriMatch) return uriMatch[1];
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname === 'open.spotify.com' || parsed.hostname.endsWith('.spotify.com')) {
      const m = parsed.pathname.match(/\/track\/([A-Za-z0-9]{15,30})/);
      if (m) return m[1];
    }
  } catch {
    return null;
  }
  return null;
}

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function SpotifyPanel({
  serverName,
  room,
  onPlayTrack,
  onControl,
  onToast,
}: SpotifyPanelProps) {
  const [configured, setConfigured] = useState(false);
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [spotifyUser, setSpotifyUser] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SpotifyTrack[]>([]);
  const [searching, setSearching] = useState(false);
  const [linkInput, setLinkInput] = useState('');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [spotifyVolume, setSpotifyVolume] = useState(70);
  const [localTracks, setLocalTracks] = useState<{ name: string; url: string }[]>([]);
  const [localIndex, setLocalIndex] = useState(-1);
  const [localPlaying, setLocalPlaying] = useState(false);
  const [localVolume, setLocalVolume] = useState(0.9);
  const [localPos, setLocalPos] = useState(0);
  const [localDur, setLocalDur] = useState(0);
  const localAudioRef = useRef<HTMLAudioElement | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const checkStatus = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/auth/status'), { credentials: 'include' });
      if (!res.ok) return;
      const data = (await res.json()) as { configured: boolean; connected: boolean };
      setConfigured(data.configured);
      setConnected(data.connected);
      if (data.connected) {
        const meRes = await fetch(apiUrl('/api/spotify/me'), { credentials: 'include' });
        if (meRes.ok) {
          const me = (await meRes.json()) as { displayName?: string };
          setSpotifyUser(me.displayName || null);
        }
      } else {
        setSpotifyUser(null);
      }
    } catch {
      // Ignore transient offline error
    }
  }, []);

  useEffect(() => {
    checkStatus();
  }, [checkStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        onToast('Spotify conectado com sucesso!', 'success');
        checkStatus();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        onToast(event.data.error || 'Falha ao conectar ao Spotify.', 'error');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [checkStatus, onToast]);

  // Live synced progress bar
  useEffect(() => {
    if (!room?.currentTrack) {
      setElapsedMs(0);
      return;
    }
    const update = () => {
      const base = room.positionMs || 0;
      const delta = room.isPlaying ? Math.max(0, Date.now() - room.updatedAt) : 0;
      setElapsedMs(Math.min(room.currentTrack!.durationMs, base + delta));
    };
    update();
    if (!room.isPlaying) return;
    const t = window.setInterval(update, 500);
    return () => window.clearInterval(t);
  }, [room]);

  const handleConnect = async () => {
    setConnecting(true);
    try {
      const res = await fetch(apiUrl('/api/auth/url'), { credentials: 'include' });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setConnecting(false);
        onToast(data.error || 'Configure as credenciais do Spotify em Settings > Secrets.', 'info');
        return;
      }
      const popup = window.open(data.url, 'spotify_oauth_popup', 'width=540,height=700');
      if (!popup) {
        setConnecting(false);
        onToast('Permita pop-ups no navegador para conectar ao Spotify.', 'error');
        return;
      }
      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        await checkStatus();
      }, 500);
    } catch {
      setConnecting(false);
      onToast('Erro ao iniciar autenticação com o Spotify.', 'error');
    }
  };

  const handleLogout = async () => {
    try {
      await fetch(apiUrl('/api/auth/logout'), { method: 'POST', credentials: 'include' });
      setConnected(false);
      setSpotifyUser(null);
      setSearchResults([]);
      onToast('Conta Spotify desconectada.', 'info');
    } catch {
      onToast('Não foi possível desconectar agora.', 'error');
    }
  };

  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    try {
      const res = await fetch(apiUrl(`/api/spotify/search?q=${encodeURIComponent(q)}`), {
        credentials: 'include',
      });
      const data = (await res.json()) as { tracks?: SpotifyTrack[]; error?: string };
      if (!res.ok) {
        onToast(data.error || 'Erro ao buscar no Spotify.', 'error');
        return;
      }
      setSearchResults(data.tracks || []);
    } catch {
      onToast('Falha ao buscar faixas.', 'error');
    } finally {
      setSearching(false);
    }
  };

  const handleSyncCurrent = async () => {
    try {
      const res = await fetch(apiUrl('/api/spotify/currently-playing'), { credentials: 'include' });
      const data = (await res.json()) as { track?: SpotifyTrack | null; error?: string };
      if (!res.ok) {
        onToast(data.error || 'Não foi possível ler o que está tocando.', 'error');
        return;
      }
      if (!data.track) {
        onToast('Nenhuma música tocando no seu Spotify neste momento.', 'info');
        return;
      }
      onPlayTrack(data.track, false);
      onToast(`Sincronizado: ${data.track.title}`, 'success');
    } catch {
      onToast('Erro ao sincronizar com seu Spotify.', 'error');
    }
  };

  const handleAddByLink = () => {
    const raw = linkInput.trim();
    if (!raw) return;
    const trackId = extractSpotifyTrackId(raw);
    if (!trackId) {
      onToast('Cole um link válido de música do Spotify (open.spotify.com/track/...).', 'error');
      return;
    }
    const track: SpotifyTrack = {
      id: trackId,
      title: `Faixa do Spotify`,
      artist: `ID ${trackId.slice(0, 8)}`,
      durationMs: 210000,
      spotifyUrl: `https://open.spotify.com/track/${trackId}`,
      spotifyUri: `spotify:track:${trackId}`,
      addedBy: 'Você',
    };
    onPlayTrack(track, false);
    setLinkInput('');
  };

  const current = room?.currentTrack || null;
  const embedTrackId = current?.id && /^[A-Za-z0-9]{15,30}$/.test(current.id) ? current.id : null;
  const progressPct =
    current && current.durationMs > 0
      ? Math.min(100, Math.round((elapsedMs / current.durationMs) * 100))
      : 0;

  return (
    <div className="flex flex-col h-full bg-[#11141B] overflow-y-auto p-4 gap-4">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-[#1DB954]">
          <Disc3 className="h-4 w-4" />
          <h3 className="font-display font-semibold text-sm text-white">Ouvir Juntos</h3>
        </div>
        <p className="text-xs text-[#8B95A7]">
          Sincronizado em tempo real para todos em {serverName}.
        </p>
      </div>

      {/* Spotify OAuth Connection */}
      <div className="rounded-xl bg-[#161A23] border border-white/[0.06] p-3 space-y-2.5">
        {connected ? (
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">
                {spotifyUser || 'Spotify conectado'}
              </div>
              <div className="text-[11px] text-[#1DB954]">OAuth ativo</div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleSyncCurrent}
                title="Puxar o que estou ouvindo agora"
                className="p-1.5 rounded-md bg-[#1DB954]/15 text-[#1DB954] hover:bg-[#1DB954]/25 transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleLogout}
                title="Desconectar Spotify"
                className="p-1.5 rounded-md hover:bg-white/[0.08] text-[#8B95A7] hover:text-white transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={handleConnect}
              disabled={connecting}
              className="w-full py-2 px-3 rounded-lg bg-[#1DB954] hover:bg-[#1ed760] disabled:opacity-50 text-[#0B0D12] text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
            >
              <Disc3 className="h-4 w-4" />
              <span>{connecting ? 'Conectando…' : 'Conectar conta Spotify'}</span>
            </button>
            {!configured && (
              <p className="text-[11px] text-[#8B95A7] leading-relaxed">
                Para busca oficial e controle ao vivo, adicione{' '}
                <code className="font-mono text-[#C8D4F7]">SPOTIFY_CLIENT_ID</code> e{' '}
                <code className="font-mono text-[#C8D4F7]">SPOTIFY_CLIENT_SECRET</code> em Secrets
                no servidor do RS Discord (o criador configura uma vez). Enquanto isso, cole um link
                de música abaixo ou ouça arquivos do seu aparelho — funciona sem conta.
              </p>
            )}
          </>
        )}
      </div>

      {/* Currently Playing Room State */}
      <div className="rounded-xl bg-[#161A23] border border-white/[0.06] p-3.5 space-y-3">
        {current ? (
          <>
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-lg overflow-hidden bg-[#1C212C] shrink-0 flex items-center justify-center">
                {current.coverUrl ? (
                  <img
                    src={current.coverUrl}
                    alt={current.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Disc3 className="h-5 w-5 text-[#1DB954]" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-white truncate">{current.title}</div>
                <div className="text-xs text-[#8B95A7] truncate">{current.artist}</div>
                <div className="text-[11px] text-[#6B7689] mt-0.5">
                  Por {current.addedBy}
                </div>
              </div>
            </div>

            {/* Progress bar */}
            <div className="space-y-1">
              <button
                type="button"
                aria-label="Ir para um ponto da música"
                className="block h-2 w-full rounded-full bg-white/[0.1] overflow-hidden"
                onClick={(e) => {
                  const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  onControl('seek', Math.round(ratio * current.durationMs));
                }}
              >
                <div
                  className="h-full bg-[#1DB954] transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </button>
              <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[#8B95A7]">
                <span>{formatDuration(elapsedMs)}</span>
                <span>{formatDuration(current.durationMs)}</span>
              </div>
            </div>

            {/* Synced controls */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onControl('previous')}
                  title="Faixa anterior"
                  className="h-8 w-8 rounded-lg bg-[#1C212C] hover:bg-[#262D3D] text-[#E6E9F0] flex items-center justify-center transition-colors"
                >
                  <SkipBack className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onControl('toggle')}
                  className="h-8 px-3 rounded-lg bg-[#1DB954] hover:bg-[#1ed760] text-[#0B0D12] text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  {room?.isPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5" />
                      <span>Pausar</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 fill-current" />
                      <span>Tocar</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onControl('next')}
                  title="Pular para próxima faixa"
                  className="h-8 w-8 rounded-lg bg-[#1C212C] hover:bg-[#262D3D] text-[#E6E9F0] flex items-center justify-center transition-colors"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                </button>
              </div>
              {current.spotifyUrl && (
                <a
                  href={current.spotifyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-[#8B95A7] hover:text-[#1DB954] flex items-center gap-1"
                >
                  <span>Abrir</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>

            <label className="flex items-center gap-2 text-[11px] text-[#8B95A7]">
              <Volume2 className="h-3.5 w-3.5 shrink-0" />
              <input
                type="range"
                min={0}
                max={100}
                value={spotifyVolume}
                onChange={(e) => setSpotifyVolume(Number(e.target.value))}
                onMouseUp={async () => {
                  if (!connected) {
                    onToast('Volume do player vale com a conta Spotify conectada (Premium).', 'info');
                    return;
                  }
                  const res = await fetch(apiUrl('/api/spotify/player/volume'), {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ volumePercent: spotifyVolume }),
                  });
                  if (!res.ok) onToast('Abra o Spotify em um dispositivo ativo para ajustar o volume.', 'info');
                }}
                onTouchEnd={async () => {
                  if (!connected) return;
                  await fetch(apiUrl('/api/spotify/player/volume'), {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ volumePercent: spotifyVolume }),
                  }).catch(() => {});
                }}
                className="flex-1 accent-[#1DB954]"
                aria-label="Volume do Spotify"
              />
              <span className="font-mono tabular-nums">{spotifyVolume}%</span>
            </label>

            {/* Spotify Embed Player (works without OAuth!) */}
            {embedTrackId && (
              <div className="rounded-lg overflow-hidden bg-black/30">
                <iframe
                  title="Player do Spotify"
                  src={`https://open.spotify.com/embed/track/${embedTrackId}?utm_source=generator&theme=0`}
                  width="100%"
                  height="80"
                  frameBorder="0"
                  allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                  loading="lazy"
                />
              </div>
            )}
          </>
        ) : (
          <div className="text-center py-4 space-y-1">
            <p className="text-xs font-medium text-[#E6E9F0]">Nenhuma faixa tocando</p>
            <p className="text-[11px] text-[#8B95A7]">
              Cole um link do Spotify abaixo ou use <code className="font-mono">/play</code> no chat.
            </p>
          </div>
        )}
      </div>

      {/* Paste Spotify Track Link */}
      <div className="space-y-1.5">
        <label className="text-xs font-medium text-[#94A3B8] flex items-center gap-1.5">
          <Link2 className="h-3.5 w-3.5" />
          <span>Adicionar link do Spotify</span>
        </label>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={linkInput}
            onChange={(e) => setLinkInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddByLink();
            }}
            placeholder="https://open.spotify.com/track/..."
            className="flex-1 min-w-0 bg-[#161A23] border border-white/[0.08] rounded-lg px-2.5 py-2 text-xs text-white placeholder-[#6B7689] focus:outline-none focus:border-[#1DB954]"
          />
          <button
            type="button"
            onClick={handleAddByLink}
            className="px-2.5 py-2 rounded-lg bg-[#1C212C] hover:bg-[#1DB954] text-[#E6E9F0] hover:text-[#0B0D12] text-xs font-medium transition-colors shrink-0"
          >
            Tocar
          </button>
        </div>
      </div>

      {/* Official Spotify Search (when connected) */}
      {connected && (
        <div className="space-y-2">
          <label className="text-xs font-medium text-[#94A3B8] flex items-center gap-1.5">
            <Search className="h-3.5 w-3.5" />
            <span>Buscar no catálogo Spotify</span>
          </label>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSearch();
              }}
              placeholder="Música ou artista..."
              className="flex-1 min-w-0 bg-[#161A23] border border-white/[0.08] rounded-lg px-2.5 py-2 text-xs text-white placeholder-[#6B7689] focus:outline-none focus:border-[#1DB954]"
            />
            <button
              type="button"
              onClick={handleSearch}
              disabled={searching}
              className="px-2.5 py-2 rounded-lg bg-[#1DB954] text-[#0B0D12] text-xs font-semibold shrink-0"
            >
              {searching ? '…' : 'Ir'}
            </button>
          </div>
          {searchResults.length > 0 && (
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {searchResults.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#161A23] border border-white/[0.06]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-white truncate">{t.title}</div>
                    <div className="text-[11px] text-[#8B95A7] truncate">{t.artist}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPlayTrack(t, false)}
                      title="Tocar agora"
                      className="p-1.5 rounded bg-[#1DB954] text-[#0B0D12]"
                    >
                      <Play className="h-3 w-3 fill-current" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onPlayTrack(t, true)}
                      title="Adicionar à fila"
                      className="p-1.5 rounded bg-[#1C212C] text-[#E6E9F0] hover:bg-[#283041]"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Músicas do aparelho (áudio autorizado, sem conta) */}
      <div className="space-y-2 pt-1 border-t border-white/[0.06]">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-[#94A3B8]">Músicas do seu aparelho</span>
          <label className="px-2.5 py-1.5 rounded-lg bg-[#1C212C] text-white text-[11px] font-medium cursor-pointer">
            Escolher áudios
            <input
              type="file"
              accept="audio/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                e.target.value = '';
                if (!files.length) return;
                const tracks = files.map((f) => ({
                  name: f.name.replace(/\.[^.]+$/, ''),
                  url: URL.createObjectURL(f),
                }));
                setLocalTracks((prev) => [...prev, ...tracks]);
                if (localIndex < 0) setLocalIndex(0);
              }}
            />
          </label>
        </div>
        {localTracks.length === 0 ? (
          <p className="text-[11px] text-[#6B7689]">
            Toque MP3/áudios salvos no celular, com play, pausa, próxima, anterior e volume.
          </p>
        ) : (
          <>
            <audio
              ref={localAudioRef}
              src={localTracks[localIndex]?.url}
              onTimeUpdate={(e) => setLocalPos(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => setLocalDur(e.currentTarget.duration || 0)}
              onEnded={() => {
                if (localIndex < localTracks.length - 1) {
                  setLocalIndex(localIndex + 1);
                  window.setTimeout(() => localAudioRef.current?.play().catch(() => {}), 80);
                } else setLocalPlaying(false);
              }}
            />
            <div className="rounded-xl bg-[#161A23] border border-white/[0.06] p-3 space-y-2.5">
              <div className="flex items-center gap-3">
                <div className="h-11 w-11 rounded-lg bg-[#1DB954]/15 text-[#1DB954] flex items-center justify-center shrink-0">
                  <Disc3 className={`h-5 w-5 ${localPlaying ? 'animate-spin' : ''}`} style={{ animationDuration: '4s' }} />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-white truncate">{localTracks[localIndex]?.name}</div>
                  <div className="text-[11px] text-[#8B95A7]">Do seu aparelho · {localIndex + 1}/{localTracks.length}</div>
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(1, localDur)}
                step={0.5}
                value={localPos}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setLocalPos(v);
                  if (localAudioRef.current) localAudioRef.current.currentTime = v;
                }}
                className="w-full accent-[#1DB954]"
                aria-label="Progresso da música local"
              />
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button type="button" title="Anterior" onClick={() => { setLocalIndex(Math.max(0, localIndex - 1)); window.setTimeout(() => localPlaying && localAudioRef.current?.play().catch(() => {}), 80); }} className="h-9 w-9 rounded-lg bg-[#1C212C] text-white flex items-center justify-center">
                    <SkipBack className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const audio = localAudioRef.current;
                      if (!audio) return;
                      audio.volume = localVolume;
                      if (localPlaying) { audio.pause(); setLocalPlaying(false); }
                      else { audio.play().then(() => setLocalPlaying(true)).catch(() => onToast('Não foi possível tocar esse áudio.', 'error')); }
                    }}
                    className="h-9 px-4 rounded-lg bg-[#1DB954] text-[#0B0D12] text-xs font-bold flex items-center gap-1.5"
                  >
                    {localPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
                    {localPlaying ? 'Pausar' : 'Tocar'}
                  </button>
                  <button type="button" title="Próxima" onClick={() => { setLocalIndex(Math.min(localTracks.length - 1, localIndex + 1)); window.setTimeout(() => localPlaying && localAudioRef.current?.play().catch(() => {}), 80); }} className="h-9 w-9 rounded-lg bg-[#1C212C] text-white flex items-center justify-center">
                    <SkipForward className="h-4 w-4" />
                  </button>
                </div>
                <label className="flex items-center gap-1.5 text-[11px] text-[#8B95A7]">
                  <Volume2 className="h-3.5 w-3.5" />
                  <input type="range" min={0} max={1} step={0.05} value={localVolume} onChange={(e) => { const v = Number(e.target.value); setLocalVolume(v); if (localAudioRef.current) localAudioRef.current.volume = v; }} className="w-20 accent-[#1DB954]" aria-label="Volume local" />
                </label>
              </div>
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {localTracks.map((t, i) => (
                  <button key={`${t.url}-${i}`} type="button" onClick={() => { setLocalIndex(i); window.setTimeout(() => { localAudioRef.current?.play().then(() => setLocalPlaying(true)).catch(() => {}); }, 80); }} className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs truncate ${i === localIndex ? 'bg-[#1DB954]/15 text-white' : 'text-[#94A3B8] hover:bg-white/[0.05]'}`}>
                    {i + 1}. {t.name}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Shared Queue */}
      <div className="space-y-2 pt-1 border-t border-white/[0.06]">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-[#94A3B8]">Fila do servidor</span>
          <span className="font-mono tabular-nums text-[#6B7689]">
            {room?.queue.length || 0}
          </span>
        </div>
        {!room || room.queue.length === 0 ? (
          <p className="text-[11px] text-[#6B7689]">Nenhuma faixa na fila.</p>
        ) : (
          <div className="space-y-1.5">
            {room.queue.map((t, i) => (
              <div
                key={`${t.id}-${i}`}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#161A23] text-xs"
              >
                <div className="min-w-0">
                  <div className="text-white truncate">{t.title}</div>
                  <div className="text-[11px] text-[#8B95A7] truncate">{t.artist}</div>
                </div>
                <button
                  type="button"
                  onClick={() => onControl('remove_queue', i)}
                  title="Remover da fila"
                  className="p-1 text-[#6B7689] hover:text-rose-400 shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
