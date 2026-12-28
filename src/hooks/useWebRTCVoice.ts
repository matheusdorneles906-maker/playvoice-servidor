import { useCallback, useEffect, useRef, useState } from 'react';
import { playMuteSound, playVoiceJoinSound, playVoiceLeaveSound } from '../lib/sound';

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

interface UseWebRTCVoiceParams {
  userId: string | null;
  sendSignal: (event: string, payload: Record<string, unknown>) => void;
  soundEnabled: boolean;
  onToast: (message: string, kind?: 'info' | 'error' | 'success') => void;
  masterVolume?: number;
  echoCancellation?: boolean;
}

export interface RemoteScreenStream {
  userId: string;
  stream: MediaStream;
}
export type VideoMode = 'off' | 'camera' | 'screen';
export type VideoQuality = 'eco' | 'normal';
declare global {
  interface Window {
    PlayVoiceNative?: {
      startScreenShare?: () => void;
      stopScreenShare?: () => void;
      [key: string]: unknown;
    };
    __pvScreenFrame?: (base64Jpeg: string, width: number, height: number) => void;
    __pvScreenStopped?: () => void;
    __pvScreenError?: (message: string) => void;
  }
}

export function useWebRTCVoice({ userId, sendSignal, soundEnabled, onToast, masterVolume = 1, echoCancellation = true }: UseWebRTCVoiceParams) {
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [noiseSuppression, setNoiseSuppression] = useState(true);
  const [pushToTalk, setPushToTalk] = useState(false);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedInputId, setSelectedInputId] = useState<string>('');
  const [peerVolumes, setPeerVolumes] = useState<Record<string, number>>({});
  const [remoteScreens, setRemoteScreens] = useState<RemoteScreenStream[]>([]);
  const [peerStates, setPeerStates] = useState<Record<string, string>>({});
  const [locallyMuted, setLocallyMuted] = useState<Record<string, boolean>>({});
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedOutputId, setSelectedOutputId] = useState<string>('');
  const [speakingLevel, setSpeakingLevel] = useState(0);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [videoMode, setVideoMode] = useState<VideoMode>('off');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [videoQuality, setVideoQualityState] = useState<VideoQuality>('normal');
  const [localVideoStream, setLocalVideoStream] = useState<MediaStream | null>(null);
  // Criador invisível na sala (servidor impõe; aqui é só o estado local)
  const [hiddenInRoom, setHiddenInRoom] = useState(false);
  const hiddenRef = useRef(false);

  const localStreamRef = useRef<MediaStream | null>(null);
  const localScreenRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<MediaStream | null>(null);
  const videoModeRef = useRef<VideoMode>('off');
  const facingRef = useRef<'user' | 'environment'>('user');
  const qualityRef = useRef<VideoQuality>('normal');
  const screenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const nativeScreenRef = useRef(false);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteAudiosRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const activeChannelRef = useRef<string | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const analyserCtxRef = useRef<AudioContext | null>(null);
  const vadTimerRef = useRef<number | null>(null);
  const lastSpeakingRef = useRef(false);
  const mutedRef = useRef(false);
  const deafenedRef = useRef(false);
  const pttActiveRef = useRef(false);
  const masterVolumeRef = useRef(masterVolume);
  const locallyMutedRef = useRef<Record<string, boolean>>({});
  const peerVolumesRef = useRef<Record<string, number>>({});
  const outputIdRef = useRef('');
  useEffect(() => { peerVolumesRef.current = peerVolumes; }, [peerVolumes]);
  useEffect(() => {
    masterVolumeRef.current = masterVolume;
    for (const [peerId, audio] of remoteAudiosRef.current.entries()) {
      audio.volume = locallyMutedRef.current[peerId]
        ? 0
        : Math.min(1, (peerVolumesRef.current[peerId] ?? 1) * masterVolume);
    }
  }, [masterVolume]);

  useEffect(() => {
    activeChannelRef.current = activeChannelId;
  }, [activeChannelId]);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  useEffect(() => {
    deafenedRef.current = deafened;
    for (const audio of remoteAudiosRef.current.values()) {
      audio.muted = deafened;
    }
  }, [deafened]);

  const enumerateInputs = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices.filter((d) => d.kind === 'audioinput');
      setAudioInputs(mics);
      setAudioOutputs(devices.filter((d) => d.kind === 'audiooutput'));
    } catch {
      // Ignore permission errors before first capture
    }
  }, []);

  const stopVAD = useCallback(() => {
    if (vadTimerRef.current !== null) {
      window.clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (analyserCtxRef.current) {
      analyserCtxRef.current.close().catch(() => {});
      analyserCtxRef.current = null;
    }
    analyserRef.current = null;
    if (lastSpeakingRef.current) {
      lastSpeakingRef.current = false;
      setSpeaking(false);
    }
  }, []);

  const startVAD = useCallback(
    (stream: MediaStream) => {
      stopVAD();
      try {
        const AudioContextClass =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioContextClass) return;
        const ctx = new AudioContextClass();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        analyserCtxRef.current = ctx;
        analyserRef.current = analyser;
        const data = new Uint8Array(analyser.frequencyBinCount);

        vadTimerRef.current = window.setInterval(() => {
          if (!activeChannelRef.current) return;
          if (mutedRef.current || deafenedRef.current) {
            if (lastSpeakingRef.current) {
              lastSpeakingRef.current = false;
              setSpeaking(false);
              sendSignal('voice:state', { speaking: false });
            }
            return;
          }
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          const avg = sum / data.length;
          setSpeakingLevel(Math.min(1, avg / 90));
          const nowSpeaking = avg > 14;
          if (nowSpeaking !== lastSpeakingRef.current) {
            lastSpeakingRef.current = nowSpeaking;
            setSpeaking(nowSpeaking);
            sendSignal('voice:state', { speaking: nowSpeaking });
          }
        }, 120);
      } catch {
        // Ignore VAD error on restricted browsers
      }
    },
    [sendSignal, stopVAD],
  );

  const closePeer = useCallback((peerId: string) => {
    const pc = pcsRef.current.get(peerId);
    if (pc) {
      pc.close();
      pcsRef.current.delete(peerId);
    }
    const audio = remoteAudiosRef.current.get(peerId);
    if (audio) {
      audio.srcObject = null;
      audio.remove();
      remoteAudiosRef.current.delete(peerId);
    }
    setRemoteScreens((prev) => prev.filter((s) => s.userId !== peerId));
  }, []);

  const ensurePeerConnection = useCallback(
    (peerId: string, channelId: string): RTCPeerConnection => {
      const existing = pcsRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(ICE_CONFIG);
      pcsRef.current.set(peerId, pc);

      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current);
        }
      }
      if (localVideoRef.current) {
        for (const track of localVideoRef.current.getTracks()) {
          pc.addTrack(track, localVideoRef.current);
        }
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          sendSignal('rtc:ice-candidate', {
            toUserId: peerId,
            channelId,
            candidate: ev.candidate,
          });
        }
      };

      pc.ontrack = (ev) => {
        const stream = ev.streams[0];
        if (!stream) return;
        if (ev.track.kind === 'video') {
          setRemoteScreens((prev) => [
            ...prev.filter((s) => s.userId !== peerId),
            { userId: peerId, stream },
          ]);
          ev.track.onended = () => {
            setRemoteScreens((prev) => prev.filter((s) => s.userId !== peerId));
          };
          ev.track.onmute = () => {
            setRemoteScreens((prev) => prev.filter((s) => s.userId !== peerId));
          };
          ev.track.onunmute = () => {
            setRemoteScreens((prev) => [
              ...prev.filter((s) => s.userId !== peerId),
              { userId: peerId, stream },
            ]);
          };
          return;
        }
        let audio = remoteAudiosRef.current.get(peerId);
        if (!audio) {
          audio = document.createElement('audio');
          audio.autoplay = true;
          audio.setAttribute('playsinline', 'true');
          audio.style.display = 'none';
          document.body.appendChild(audio);
          remoteAudiosRef.current.set(peerId, audio);
        }
        audio.srcObject = stream;
        audio.muted = deafenedRef.current;
        audio.volume = locallyMutedRef.current[peerId]
          ? 0
          : Math.min(1, (peerVolumesRef.current[peerId] ?? 1) * masterVolumeRef.current);
        const sink = (audio as any).setSinkId;
        if (outputIdRef.current && typeof sink === 'function') {
          sink.call(audio, outputIdRef.current).catch(() => {});
        }
        audio.play().catch(() => {});
      };

      pc.onconnectionstatechange = () => {
        setPeerStates((prev) => ({ ...prev, [peerId]: pc.connectionState }));
        if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
          // Reconexão automática: renegocia com ICE restart
          window.setTimeout(async () => {
            if (pc.connectionState === 'connected' || pc.signalingState === 'closed') return;
            try {
              const offer = await pc.createOffer({ iceRestart: true });
              await pc.setLocalDescription(offer);
              sendSignal('rtc:offer', { toUserId: peerId, channelId, sdp: offer });
            } catch {
              if (pc.connectionState === 'failed') closePeer(peerId);
            }
          }, 2500);
        }
        if (pc.connectionState === 'closed') closePeer(peerId);
      };

      return pc;
    },
    [closePeer, sendSignal],
  );

  const captureMic = useCallback(
    async (deviceId?: string, suppression = noiseSuppression): Promise<MediaStream | null> => {
      if (!navigator.mediaDevices?.getUserMedia) {
        onToast('Seu aparelho não suporta captura de microfone para a chamada.', 'error');
        return null;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
            echoCancellation,
            autoGainControl: true,
            noiseSuppression: suppression,
          },
          video: false,
        });
        await enumerateInputs();
        return stream;
      } catch {
        onToast('Permissão de microfone negada. Você entrou no canal em modo ouvinte.', 'error');
        return null;
      }
    },
    [echoCancellation, enumerateInputs, noiseSuppression, onToast],
  );

  const joinVoice = useCallback(
    async (channelId: string, opts?: { invisible?: boolean }) => {
      if (!userId) return;
      if (activeChannelRef.current === channelId && !opts?.invisible) return;
      const invisible = Boolean(opts?.invisible);

      // Clean up any previous channel
      for (const peerId of Array.from(pcsRef.current.keys())) closePeer(peerId);
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
      stopVAD();

      const stream = await captureMic(selectedInputId || undefined, noiseSuppression);
      // Invisível entra mutado: ouve tudo, ninguém ouve ele sem querer
      let startMuted = invisible ? true : mutedRef.current;
      if (invisible) setMuted(true);
      if (stream) {
        localStreamRef.current = stream;
        stream.getAudioTracks().forEach((t) => {
          t.enabled = !startMuted && !deafenedRef.current && (!pushToTalk || pttActiveRef.current);
        });
        startVAD(stream);
      } else {
        startMuted = true;
        setMuted(true);
      }

      hiddenRef.current = invisible;
      setHiddenInRoom(invisible);
      setActiveChannelId(channelId);
      activeChannelRef.current = channelId;
      sendSignal('voice:join', {
        channelId,
        muted: startMuted,
        deafened: deafenedRef.current,
        invisible,
      });
      if (soundEnabled && !invisible) playVoiceJoinSound();
      if (invisible) onToast('👻 Você entrou invisível: ninguém vê você nesta sala.', 'info');
    },
    [captureMic, closePeer, noiseSuppression, onToast, pushToTalk, selectedInputId, sendSignal, soundEnabled, startVAD, stopVAD, userId],
  );

  const leaveVoice = useCallback(() => {
    const chId = activeChannelRef.current;
    if (!chId) return;
    sendSignal('voice:leave', { channelId: chId });
    for (const peerId of Array.from(pcsRef.current.keys())) closePeer(peerId);
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    void clearVideoRef.current();
    stopVAD();
    hiddenRef.current = false;
    setHiddenInRoom(false);
    setActiveChannelId(null);
    if (soundEnabled) playVoiceLeaveSound();
  }, [closePeer, sendSignal, soundEnabled, stopVAD]);

  const applyTrackEnabled = useCallback(
    (nextMuted: boolean, nextDeafened: boolean, pttHeld = pttActiveRef.current) => {
      if (!localStreamRef.current) return;
      const shouldEnable = !nextMuted && !nextDeafened && (!pushToTalk || pttHeld);
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = shouldEnable;
      });
    },
    [pushToTalk],
  );

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    setMuted(next);
    applyTrackEnabled(next, deafenedRef.current);
    if (activeChannelRef.current) {
      sendSignal('voice:state', { muted: next, speaking: next ? false : lastSpeakingRef.current });
    }
    if (soundEnabled) playMuteSound(next);
  }, [applyTrackEnabled, sendSignal, soundEnabled]);

  const setHiddenInRoomState = useCallback(
    (hidden: boolean) => {
      if (!activeChannelRef.current) return;
      hiddenRef.current = hidden;
      setHiddenInRoom(hidden);
      if (hidden) {
        setMuted(true);
        applyTrackEnabled(true, deafenedRef.current);
      }
      sendSignal('voice:state', { hidden, ...(hidden ? { muted: true, speaking: false } : {}) });
      onToast(
        hidden
          ? '👻 Você ficou invisível nesta sala. Ninguém vê você aqui.'
          : '👑 Você apareceu na sala.',
        'info',
      );
    },
    [applyTrackEnabled, onToast, sendSignal],
  );

  const toggleDeafen = useCallback(() => {
    const next = !deafenedRef.current;
    setDeafened(next);
    applyTrackEnabled(mutedRef.current, next);
    if (activeChannelRef.current) {
      sendSignal('voice:state', { deafened: next, speaking: next ? false : lastSpeakingRef.current });
    }
    if (soundEnabled) playMuteSound(next);
  }, [applyTrackEnabled, sendSignal, soundEnabled]);


  const renegotiateAll = useCallback(async () => {
    const chId = activeChannelRef.current;
    if (!chId) return;
    for (const [peerId, pc] of pcsRef.current.entries()) {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignal('rtc:offer', { toUserId: peerId, channelId: chId, sdp: offer });
      } catch { /* par fechando */ }
    }
  }, [sendSignal]);

  const stopNativeScreen = useCallback(() => {
    if (nativeScreenRef.current) {
      nativeScreenRef.current = false;
      try { window.PlayVoiceNative?.stopScreenShare?.(); } catch { /* casca antiga */ }
    }
  }, []);

  // Liga um stream de vídeo (câmera ou tela) como a única faixa de vídeo
  const publishVideo = useCallback(async (stream: MediaStream, mode: Exclude<VideoMode, 'off'>) => {
    const old = localVideoRef.current;
    const track = stream.getVideoTracks()[0];
    let addedNewSender = false;
    for (const pc of pcsRef.current.values()) {
      const sender = pc.getSenders().find((x) => x.track?.kind === 'video' || (x as any).__pvVideo);
      if (sender) {
        (sender as any).__pvVideo = true;
        await sender.replaceTrack(track);
      } else if (track) {
        const s2 = pc.addTrack(track, stream);
        (s2 as any).__pvVideo = true;
        addedNewSender = true;
      }
    }
    if (old && old !== stream) old.getTracks().forEach((t) => t.stop());
    localVideoRef.current = stream;
    videoModeRef.current = mode;
    setLocalVideoStream(stream);
    setVideoMode(mode);
    setCameraOn(mode === 'camera');
    setScreenSharing(mode === 'screen');
    setLocalScreenStream(mode === 'screen' ? stream : null);
    localScreenRef.current = mode === 'screen' ? stream : null;
    sendSignal('voice:state', { cameraOn: mode === 'camera', screenSharing: mode === 'screen' });
    if (addedNewSender) await renegotiateAll();
    if (track) {
      track.onended = () => {
        if (localVideoRef.current === stream) void clearVideoRef.current();
      };
    }
  }, [renegotiateAll, sendSignal]);

  const clearVideo = useCallback(async () => {
    stopNativeScreen();
    const old = localVideoRef.current;
    let removed = false;
    for (const pc of pcsRef.current.values()) {
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind === 'video' || (sender as any).__pvVideo) {
          try { await sender.replaceTrack(null); } catch { /* ok */ }
          removed = true;
        }
      }
    }
    if (old) old.getTracks().forEach((t) => t.stop());
    localVideoRef.current = null;
    localScreenRef.current = null;
    videoModeRef.current = 'off';
    setLocalVideoStream(null);
    setLocalScreenStream(null);
    setVideoMode('off');
    setCameraOn(false);
    setScreenSharing(false);
    if (activeChannelRef.current) {
      sendSignal('voice:state', { cameraOn: false, screenSharing: false });
    }
    void removed;
  }, [sendSignal, stopNativeScreen]);
  const clearVideoRef = useRef(clearVideo);
  clearVideoRef.current = clearVideo;

  const cameraConstraints = useCallback((): MediaTrackConstraints => {
    const eco = qualityRef.current === 'eco';
    return {
      facingMode: facingRef.current,
      width: { ideal: eco ? 320 : 640 },
      height: { ideal: eco ? 240 : 480 },
      frameRate: { ideal: eco ? 15 : 24, max: eco ? 15 : 30 },
    };
  }, []);

  const toggleCamera = useCallback(async () => {
    if (!activeChannelRef.current) return;
    if (videoModeRef.current === 'camera') {
      await clearVideo();
      onToast('Câmera desligada. Você continua só na voz.', 'info');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      onToast('Este aparelho não suporta câmera na chamada.', 'error');
      return;
    }
    try {
      stopNativeScreen();
      const stream = await navigator.mediaDevices.getUserMedia({ video: cameraConstraints(), audio: false });
      await publishVideo(stream, 'camera');
    } catch {
      onToast('Não consegui ligar a câmera. Confira a permissão de câmera do RS Discord nas configurações do celular.', 'error');
    }
  }, [cameraConstraints, clearVideo, onToast, publishVideo, stopNativeScreen]);

  const flipCamera = useCallback(async () => {
    if (videoModeRef.current !== 'camera') return;
    const next = facingRef.current === 'user' ? 'environment' : 'user';
    facingRef.current = next;
    setFacingMode(next);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: cameraConstraints(), audio: false });
      await publishVideo(stream, 'camera');
    } catch {
      facingRef.current = next === 'user' ? 'environment' : 'user';
      setFacingMode(facingRef.current);
      onToast('Não consegui virar a câmera neste aparelho.', 'error');
    }
  }, [cameraConstraints, onToast, publishVideo]);

  const setVideoQuality = useCallback(async (q: VideoQuality) => {
    qualityRef.current = q;
    setVideoQualityState(q);
    const track = localVideoRef.current?.getVideoTracks()[0];
    if (track && videoModeRef.current === 'camera') {
      try { await track.applyConstraints(cameraConstraints()); } catch { /* aparelho ignora */ }
    }
    onToast(q === 'eco' ? 'Vídeo econômico: gasta menos internet e bateria.' : 'Vídeo normal: imagem mais bonita.', 'info');
  }, [cameraConstraints, onToast]);

  // Tela nativa Android: quadros JPEG da casca -> canvas -> WebRTC
  const startNativeScreen = useCallback((): boolean => {
    const bridge = window.PlayVoiceNative;
    if (!bridge?.startScreenShare) return false;
    if (!screenCanvasRef.current) {
      const canvas = document.createElement('canvas');
      canvas.width = 720;
      canvas.height = 1280;
      screenCanvasRef.current = canvas;
    }
    const canvas = screenCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.fillStyle = '#050505';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    let firstFrame = true;
    window.__pvScreenFrame = (base64Jpeg: string, width: number, height: number) => {
      const img = new Image();
      img.onload = () => {
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        ctx.drawImage(img, 0, 0, width, height);
        if (firstFrame) {
          firstFrame = false;
          const stream = (canvas as any).captureStream ? (canvas as any).captureStream(10) : null;
          if (stream) void publishVideo(stream as MediaStream, 'screen');
        }
      };
      img.src = 'data:image/jpeg;base64,' + base64Jpeg;
    };
    window.__pvScreenStopped = () => {
      nativeScreenRef.current = false;
      if (videoModeRef.current === 'screen') void clearVideoRef.current();
    };
    window.__pvScreenError = (message: string) => {
      nativeScreenRef.current = false;
      onToast(message || 'Não consegui compartilhar a tela.', 'error');
    };
    nativeScreenRef.current = true;
    try {
      bridge.startScreenShare();
      onToast('Escolha "Começar agora" para compartilhar sua tela.', 'info');
      return true;
    } catch {
      nativeScreenRef.current = false;
      return false;
    }
  }, [onToast, publishVideo]);

  const toggleScreenShare = useCallback(async () => {
    if (!activeChannelRef.current) return;
    if (videoModeRef.current === 'screen') {
      await clearVideo();
      onToast('Compartilhamento de tela parado.', 'info');
      return;
    }
    // No APK Android: MediaProjection nativo da casca
    if (startNativeScreen()) return;
    // No navegador: getDisplayMedia
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 12, max: 15 } },
        audio: false,
      });
      await publishVideo(display, 'screen');
    } catch {
      onToast('Compartilhamento de tela cancelado ou não suportado neste aparelho.', 'info');
    }
  }, [clearVideo, onToast, publishVideo, startNativeScreen]);

  const changeInputDevice = useCallback(
    async (deviceId: string) => {
      setSelectedInputId(deviceId);
      if (!activeChannelRef.current) return;
      const newStream = await captureMic(deviceId || undefined, noiseSuppression);
      if (!newStream) return;
      const newTrack = newStream.getAudioTracks()[0];
      if (!newTrack) return;
      newTrack.enabled = !mutedRef.current && !deafenedRef.current;
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
        if (sender) await sender.replaceTrack(newTrack);
      }
      if (localStreamRef.current) localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = newStream;
      startVAD(newStream);
    },
    [captureMic, noiseSuppression, startVAD],
  );

  const setPeerVolume = useCallback((peerId: string, volume: number) => {
    const clamped = Math.max(0, Math.min(1.5, volume));
    setPeerVolumes((prev) => ({ ...prev, [peerId]: clamped }));
    const audio = remoteAudiosRef.current.get(peerId);
    if (audio) {
      audio.volume = locallyMutedRef.current[peerId]
        ? 0
        : Math.min(1, clamped * masterVolumeRef.current);
    }
  }, []);

  const toggleLocalMute = useCallback((peerId: string) => {
    const next = !locallyMutedRef.current[peerId];
    locallyMutedRef.current = { ...locallyMutedRef.current, [peerId]: next };
    setLocallyMuted(locallyMutedRef.current);
    const audio = remoteAudiosRef.current.get(peerId);
    if (audio) {
      audio.volume = next
        ? 0
        : Math.min(1, (peerVolumesRef.current[peerId] ?? 1) * masterVolumeRef.current);
    }
  }, []);

  const changeOutputDevice = useCallback(async (deviceId: string) => {
    setSelectedOutputId(deviceId);
    outputIdRef.current = deviceId;
    for (const audio of remoteAudiosRef.current.values()) {
      const sink = (audio as any).setSinkId;
      if (typeof sink === 'function') {
        try { await sink.call(audio, deviceId); } catch { /* aparelho não suporta */ }
      }
    }
  }, []);

  const applyNoiseSuppression = useCallback(async (value: boolean) => {
    setNoiseSuppression(value);
    const track = localStreamRef.current?.getAudioTracks()[0];
    if (track) {
      try {
        await track.applyConstraints({ noiseSuppression: value, echoCancellation });
      } catch { /* alguns aparelhos ignoram */ }
    }
  }, [echoCancellation]);

  // Push-to-talk Space key listener when enabled
  useEffect(() => {
    if (!pushToTalk || !activeChannelId) return;
    const onDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        pttActiveRef.current = true;
        applyTrackEnabled(mutedRef.current, deafenedRef.current, true);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        pttActiveRef.current = false;
        applyTrackEnabled(mutedRef.current, deafenedRef.current, false);
      }
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [activeChannelId, applyTrackEnabled, pushToTalk]);

  // Incoming WebRTC signaling handlers invoked by App WebSocket listener
  const handleSignal = useCallback(
    async (event: string, payload: Record<string, unknown>) => {
      const chId = String(payload['channelId'] || '');
      if (!chId || chId !== activeChannelRef.current) return;

      if (event === 'voice:peers') {
        const peerIds = Array.isArray(payload['peerIds']) ? (payload['peerIds'] as string[]) : [];
        for (const peerId of peerIds) {
          const pc = ensurePeerConnection(peerId, chId);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sendSignal('rtc:offer', { toUserId: peerId, channelId: chId, sdp: offer });
        }
        return;
      }

      if (event === 'voice:left') {
        const leftId = String(payload['userId'] || '');
        if (leftId) closePeer(leftId);
        return;
      }

      if (event === 'voice:force_muted') {
        setMuted(true);
        applyTrackEnabled(true, deafenedRef.current);
        onToast(`Você foi silenciado na chamada por ${String(payload['by'] || 'um moderador')}.`, 'info');
        return;
      }

      const fromId = String(payload['fromUserId'] || '');
      if (!fromId) return;

      if (event === 'rtc:offer') {
        const pc = ensurePeerConnection(fromId, chId);
        await pc.setRemoteDescription(new RTCSessionDescription(payload['sdp'] as RTCSessionDescriptionInit));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignal('rtc:answer', { toUserId: fromId, channelId: chId, sdp: answer });
        return;
      }

      if (event === 'rtc:answer') {
        const pc = pcsRef.current.get(fromId);
        if (pc && pc.signalingState !== 'stable') {
          await pc.setRemoteDescription(new RTCSessionDescription(payload['sdp'] as RTCSessionDescriptionInit));
        }
        return;
      }

      if (event === 'rtc:ice-candidate') {
        const pc = pcsRef.current.get(fromId);
        if (pc && payload['candidate']) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(payload['candidate'] as RTCIceCandidateInit));
          } catch {
            // Ignore race condition candidates
          }
        }
      }
    },
    [applyTrackEnabled, closePeer, ensurePeerConnection, onToast, sendSignal],
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      for (const peerId of Array.from(pcsRef.current.keys())) closePeer(peerId);
      if (localStreamRef.current) localStreamRef.current.getTracks().forEach((t) => t.stop());
      if (localVideoRef.current) localVideoRef.current.getTracks().forEach((t) => t.stop());
      try { window.PlayVoiceNative?.stopScreenShare?.(); } catch { /* ok */ }
      stopVAD();
    };
  }, [closePeer, stopVAD]);

  return {
    activeChannelId,
    muted,
    deafened,
    speaking,
    screenSharing,
    noiseSuppression,
    setNoiseSuppression: applyNoiseSuppression,
    pushToTalk,
    setPushToTalk,
    audioInputs,
    selectedInputId,
    changeInputDevice,
    peerVolumes,
    setPeerVolume,
    peerStates,
    locallyMuted,
    toggleLocalMute,
    audioOutputs,
    selectedOutputId,
    changeOutputDevice,
    speakingLevel,
    remoteScreens,
    remoteVideos: remoteScreens,
    localScreenStream,
    localVideoStream,
    cameraOn,
    videoMode,
    facingMode,
    videoQuality,
    toggleCamera,
    flipCamera,
    setVideoQuality,
    joinVoice,
    leaveVoice,
    hiddenInRoom,
    setHiddenInRoom: setHiddenInRoomState,
    toggleMute,
    toggleDeafen,
    toggleScreenShare,
    handleSignal,
  };
}
