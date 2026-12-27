let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return null;
    audioCtx = new AudioContextClass();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq: number, duration: number, type: OscillatorType = 'sine', volume = 0.06, delay = 0): void {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function playNotificationChime(): void {
  playTone(587.33, 0.14, 'sine', 0.055, 0);
  playTone(880, 0.22, 'sine', 0.045, 0.09);
}

export function playVoiceJoinSound(): void {
  playTone(440, 0.11, 'triangle', 0.05, 0);
  playTone(659.25, 0.16, 'triangle', 0.05, 0.08);
}

export function playVoiceLeaveSound(): void {
  playTone(523.25, 0.11, 'triangle', 0.045, 0);
  playTone(349.23, 0.16, 'triangle', 0.045, 0.08);
}

export function playMuteSound(muted: boolean): void {
  playTone(muted ? 320 : 520, 0.08, 'sine', 0.04, 0);
}
