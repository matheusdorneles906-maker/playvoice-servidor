import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, Mail, RefreshCw, ShieldCheck, User } from 'lucide-react';
import type { AuthSessionResponse } from '../../shared/types';
import { MailCodeCard } from './MailCodeCard';
import { RecoveryCodeCard } from './RecoveryCodeCard';
import { playNotificationChime } from '../lib/sound';
import { apiUrl } from '../lib/api';
import playvoiceLogo from '../assets/playvoice-logo';

interface AuthGateProps {
  onAuthenticated: (session: AuthSessionResponse) => void;
  googleSetupToken?: string | null;
}

function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/>
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/>
    </svg>
  );
}

interface ActiveChallenge {
  challengeId: string;
  email: string;
  purpose: 'login' | 'register';
  expiresAt: number;
  mailCode: string;
}

const AVATAR_COLORS = ['#3F3F46', '#52525B', '#71717A', '#27272A', '#18181B', '#A1A1AA'];

export function AuthGate({ onAuthenticated, googleSetupToken }: AuthGateProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'recover' | 'google'>('register');
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [email, setEmail] = useState(() => { try { return localStorage.getItem('pv_last_email') || ''; } catch { return ''; } });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [avatarColor, setAvatarColor] = useState(AVATAR_COLORS[0]);

  const [challenge, setChallenge] = useState<ActiveChallenge | null>(null);
  const [digits, setDigits] = useState<string[]>(['', '', '', '']);
  const [resendCooldown, setResendCooldown] = useState(0);

  const [recoveryInput, setRecoveryInput] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [codeToShow, setCodeToShow] = useState<string | null>(null);
  const [pendingSession, setPendingSession] = useState<AuthSessionResponse | null>(null);

  const [googleEmail, setGoogleEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const digitRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [resendCooldown]);

  // Conta nova pelo Google: buscar nome/e-mail sugeridos e completar o @.
  useEffect(() => {
    if (!googleSetupToken) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch(apiUrl(`/api/auth/google/setup?token=${encodeURIComponent(googleSetupToken)}`));
        const data = (await res.json().catch(() => ({}))) as {
          email?: string; name?: string; suggestedHandle?: string; error?: string;
        };
        if (!active) return;
        if (!res.ok) {
          try { localStorage.removeItem('rs_google_setup'); } catch {}
          setError(data.error || 'Esse link do Google expirou. Toque em Entrar com o Google de novo.');
          setMode('login');
          return;
        }
        setGoogleEmail(data.email || '');
        if (data.name) setName(data.name);
        if (data.suggestedHandle) setHandle(data.suggestedHandle);
        setError(null);
        setMode('google');
      } catch {
        if (active) setError('Sem comunicação com o servidor. Verifique sua internet.');
      }
    })();
    return () => { active = false; };
  }, [googleSetupToken]);

  const handleGoogle = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(apiUrl('/api/auth/google/status'));
      const data = (await res.json().catch(() => ({}))) as { configured?: boolean };
      if (!data.configured) {
        setError('Login com Google quase pronto: falta ligar a chave do Google.');
        return;
      }
      // Abre o navegador do sistema para escolher a conta Google;
      // depois ele volta sozinho para o app já logado.
      window.location.href = apiUrl('/api/auth/google/start');
    } catch {
      setError('Sem comunicação com o servidor. Verifique sua internet.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!googleSetupToken) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(apiUrl('/api/auth/google/complete'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: googleSetupToken, name: name.trim(), handle: handle.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<AuthSessionResponse> & { error?: string };
      if (!res.ok || !data.token || !data.user) {
        setError(data.error || 'Não foi possível criar sua conta com o Google.');
        return;
      }
      const session: AuthSessionResponse = {
        token: data.token, user: data.user,
        email: data.email || googleEmail, preferences: data.preferences || {},
      };
      if (data.recoveryCode) {
        setPendingSession(session);
        setCodeToShow(data.recoveryCode);
        return;
      }
      onAuthenticated(session);
    } catch {
      setError('Sem comunicação com o servidor. Verifique sua internet.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const endpoint = apiUrl(mode === 'register' ? '/api/account/register' : '/api/account/login');
      const body =
        mode === 'register'
          ? { name: name.trim(), handle: handle.trim(), email: email.trim(), password, avatarColor }
          : { email: email.trim(), password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as Partial<ActiveChallenge> & { error?: string };
      if (!res.ok || !data.challengeId || !data.mailCode) {
        setError(data.error || 'Não foi possível solicitar o código.');
        return;
      }

      try { localStorage.setItem('pv_last_email', email.trim()); } catch {}
      setChallenge({
        challengeId: data.challengeId,
        email: data.email || email.trim(),
        purpose: mode === 'register' ? 'register' : 'login',
        expiresAt: data.expiresAt || Date.now() + 5 * 60 * 1000,
        mailCode: data.mailCode,
      });
      setDigits(['', '', '', '']);
      setResendCooldown(20);
      playNotificationChime();
      window.setTimeout(() => digitRefs.current[0]?.focus(), 100);
    } catch {
      setError('Sem comunicação com o servidor. Verifique sua internet.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify = async (codeOverride?: string) => {
    if (!challenge) return;
    const code = (codeOverride ?? digits.join('')).replace(/\D/g, '').slice(0, 4);
    if (code.length !== 4) {
      setError('Digite os 4 dígitos recebidos na cartinha.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(apiUrl('/api/account/verify'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId: challenge.challengeId, code }),
      });
      const data = (await res.json()) as Partial<AuthSessionResponse> & { error?: string };
      if (!res.ok || !data.token || !data.user) {
        setError(data.error || 'Código incorreto.');
        return;
      }
      setChallenge(null);
      const session: AuthSessionResponse = {
        token: data.token,
        user: data.user,
        email: data.email || challenge.email,
        preferences: data.preferences || {},
      };
      if (data.recoveryCode) {
        // Conta criada: mostrar o código de recuperação UMA vez antes de entrar
        setPendingSession(session);
        setCodeToShow(data.recoveryCode);
        return;
      }
      onAuthenticated(session);
    } catch {
      setError('Falha ao validar código. Verifique sua conexão.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(apiUrl('/api/account/recover-password'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          recoveryCode: recoveryInput.trim(),
          newPassword,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; recoveryCode?: string; error?: string };
      if (!res.ok || !data.recoveryCode) {
        setError(data.error || 'Não foi possível recuperar a senha.');
        return;
      }
      try { localStorage.setItem('pv_last_email', email.trim()); } catch {}
      setPassword('');
      setNewPassword('');
      setRecoveryInput('');
      setPendingSession(null);
      setCodeToShow(data.recoveryCode);
    } catch {
      setError('Sem comunicação com o servidor. Verifique sua internet.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (!challenge || resendCooldown > 0) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(apiUrl('/api/account/resend'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId: challenge.challengeId }),
      });
      const data = (await res.json()) as { mailCode?: string; expiresAt?: number; error?: string };
      if (!res.ok || !data.mailCode) {
        setError(data.error || 'Não foi possível reenviar.');
        return;
      }
      setChallenge({
        ...challenge,
        mailCode: data.mailCode,
        expiresAt: data.expiresAt || Date.now() + 5 * 60 * 1000,
      });
      setDigits(['', '', '', '']);
      setResendCooldown(20);
      playNotificationChime();
    } catch {
      setError('Sem conexão com o servidor.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDigitChange = (idx: number, raw: string) => {
    const clean = raw.replace(/\D/g, '');
    if (clean.length > 1) {
      const split = clean.slice(0, 4).split('');
      const next = ['', '', '', ''];
      split.forEach((d, i) => (next[i] = d));
      setDigits(next);
      const focusIdx = Math.min(3, split.length);
      digitRefs.current[focusIdx]?.focus();
      return;
    }
    const next = [...digits];
    next[idx] = clean;
    setDigits(next);
    if (clean && idx < 3) {
      digitRefs.current[idx + 1]?.focus();
    }
  };

  const handleAutoFill = (code: string) => {
    const chars = code.replace(/\D/g, '').slice(0, 4).split('');
    if (chars.length !== 4) return;
    setDigits(chars);
    setError(null);
    digitRefs.current[3]?.focus();
  };

  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden bg-[#0B0D12] text-[#E6E9F0] flex items-center justify-center p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] relative overflow-y-auto">
      {/* Subtle radial atmosphere */}
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          background:
            'radial-gradient(circle at 20% 15%, rgba(79,124,255,0.16), transparent 45%), radial-gradient(circle at 85% 85%, rgba(29,185,84,0.08), transparent 45%)',
        }}
      />

      <div className="relative z-10 w-full max-w-[440px]">
        {/* Brand */}
        <div className="flex flex-col items-center text-center mb-4 space-y-1.5">
          <img src={playvoiceLogo} alt="Logo do RS Discord" className="h-16 w-16 rounded-[20px] pv-logo-glow" />
          <h1 className="font-display font-extrabold text-[28px] leading-none text-white tracking-tight">RS <span className="pv-neon-text">DISCORD</span></h1>
          <p className="text-[13px] text-[#8B95A7] max-w-xs">
            Seu squad em um só lugar: servidores, salas de voz e vídeo, amigos, chamadas e música.
          </p>
        </div>

        {/* Auth Card */}
        <div className="rounded-[28px] pv-glass p-5 space-y-4 pv-rise">
          {codeToShow ? (
            <div className="space-y-4">
              <RecoveryCodeCard
                code={codeToShow}
                title={pendingSession ? 'Conta criada! Seu código de recuperação' : 'Senha trocada! Seu código novo'}
              />
              <button
                type="button"
                onClick={() => {
                  const session = pendingSession;
                  setCodeToShow(null);
                  setPendingSession(null);
                  if (session) onAuthenticated(session);
                  else setMode('login');
                }}
                className="w-full py-2.5 rounded-xl bg-[#71717A] hover:bg-[#628BFF] text-white text-sm font-semibold"
              >
                {pendingSession ? 'Guardei o código, entrar' : 'Guardei o código, ir para o login'}
              </button>
            </div>
          ) : mode === 'recover' && !challenge ? (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => { setMode('login'); setError(null); }}
                className="inline-flex items-center gap-1.5 text-xs text-[#8B95A7] hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Voltar para entrar
              </button>
              <div>
                <h2 className="font-display font-semibold text-white text-lg">Esqueci minha senha</h2>
                <p className="text-sm text-[#8B95A7] leading-relaxed mt-1">
                  É rapidinho, em 3 passos: seu e-mail, o{' '}
                  <strong className="text-[#E6E9F0]">código que você guardou</strong> e uma senha nova.
                </p>
              </div>
              <form onSubmit={handleRecover} className="space-y-3.5">
                <label className="block space-y-1.5">
                  <span className="text-sm font-semibold text-[#C9CFDB]">1️⃣ Seu e-mail</span>
                  <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                    placeholder="voce@exemplo.com" required autoFocus
                    className="w-full bg-[#11141B] border border-white/[0.09] rounded-xl px-3 py-2.5 text-sm text-white placeholder-[#5D6679] focus:outline-none focus:border-[#71717A]" />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-sm font-semibold text-[#C9CFDB]">2️⃣ Código que você guardou</span>
                  <input type="text" value={recoveryInput} onChange={(e) => { const raw = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16); setRecoveryInput(raw.replace(/(.{4})(?=.)/g, '$1-')); }}
                    placeholder="XXXX-XXXX" required autoComplete="off"
                    className="w-full bg-[#11141B] border border-white/[0.09] rounded-xl px-4 py-4 text-xl font-mono font-bold tracking-[0.15em] text-center uppercase text-white placeholder-[#5D6679] focus:outline-none focus:border-[#71717A]" />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-sm font-semibold text-[#C9CFDB]">3️⃣ Nova senha</span>
                  <div className="relative">
                    <input type={showNewPassword ? 'text' : 'password'} value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres" minLength={6} required autoComplete="new-password"
                      className="w-full bg-[#11141B] border border-white/[0.09] rounded-xl px-3 pr-11 py-2.5 text-sm text-white placeholder-[#5D6679] focus:outline-none focus:border-[#71717A]" />
                    <button type="button" onClick={() => setShowNewPassword((v) => !v)}
                      aria-label={showNewPassword ? 'Esconder senha' : 'Ver minha senha'}
                      title={showNewPassword ? 'Esconder senha' : 'Ver minha senha'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 h-8 w-8 grid place-items-center rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/10">
                      {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </label>
                {error && (
                  <p role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">{error}</p>
                )}
                <button type="submit" disabled={submitting}
                  className="w-full py-4 rounded-xl bg-[#71717A] hover:bg-[#628BFF] disabled:opacity-50 text-white text-base font-bold">
                  {submitting ? 'Recuperando…' : '✅ Trocar minha senha'}
                </button>
                <p className="text-xs text-[#6B7689] leading-relaxed">
                  Pode colar o código do jeito que ele estiver: com traço, sem traço, com espaço ou
                  minúscula. Ao trocar, você recebe um código novo pra guardar.
                </p>
              </form>
            </div>
          ) : mode === 'google' && !challenge ? (
            <div className="space-y-4">
              <div>
                <h2 className="font-display font-semibold text-white text-lg">Quase lá! 🎉</h2>
                <p className="text-sm text-[#8B95A7] leading-relaxed mt-1">
                  Você entrou com o Google{googleEmail ? <> (<strong className="text-[#E6E9F0]">{googleEmail}</strong>)</> : ''}.
                  Escolha seu nome e seu @ para terminar de criar a conta.
                </p>
              </div>
              <form onSubmit={handleGoogleComplete} className="space-y-3.5">
                <label className="block space-y-1.5">
                  <span className="text-xs text-[#94A3B8]">Nome de exibição</span>
                  <input type="text" value={name} onChange={(e) => setName(e.target.value)}
                    placeholder="Seu nome" required autoFocus
                    className="w-full bg-[#11141B] border border-white/[0.09] rounded-xl px-3 py-2.5 text-sm text-white placeholder-[#5D6679] focus:outline-none focus:border-[#71717A]" />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs text-[#94A3B8]">@usuário</span>
                  <input type="text" value={handle} onChange={(e) => setHandle(e.target.value)}
                    placeholder="ex.: matheus" required
                    className="w-full bg-[#11141B] border border-white/[0.09] rounded-xl px-3 py-2.5 text-sm text-white placeholder-[#5D6679] focus:outline-none focus:border-[#71717A]" />
                </label>
                {error && (
                  <p role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">{error}</p>
                )}
                <button type="submit" disabled={submitting}
                  className="w-full py-3 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 text-black text-sm font-bold">
                  {submitting ? 'Criando sua conta…' : 'Criar minha conta e entrar'}
                </button>
              </form>
            </div>
          ) : !challenge ? (
            <>
              <div className="flex bg-[#11141B] p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError(null);
                  }}
                  className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors ${
                    mode === 'register'
                      ? 'bg-[#1C212C] text-white shadow-sm'
                      : 'text-[#8B95A7] hover:text-white'
                  }`}
                >
                  Criar conta
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors ${
                    mode === 'login'
                      ? 'bg-[#1C212C] text-white shadow-sm'
                      : 'text-[#8B95A7] hover:text-white'
                  }`}
                >
                  Entrar
                </button>
              </div>

              {/* Google logo abaixo das abas: visível sem rolar a tela,
                  nas duas abas (antes ficava abaixo da dobra no celular). */}
              <button
                type="button"
                onClick={handleGoogle}
                disabled={submitting}
                className="w-full py-3 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 text-black text-sm font-bold flex items-center justify-center gap-2.5"
              >
                <GoogleG />
                <span>Entrar com o Google</span>
              </button>
              <div className="flex items-center gap-3" aria-hidden="true">
                <span className="h-px flex-1 bg-white/10" />
                <span className="text-[11px] text-[#6B7689]">ou com e-mail e senha</span>
                <span className="h-px flex-1 bg-white/10" />
              </div>

              <form onSubmit={handleRequestAccess} className="space-y-3.5">
                {mode === 'register' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block space-y-1.5">
                      <span className="text-xs text-[#94A3B8]">Nome de exibição</span>
                      <div className="relative">
                        <User className="h-4 w-4 text-[#6B7689] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Seu nome"
                          required
                          autoFocus
                          className="w-full bg-[#11141B] border border-white/[0.09] rounded-xl pl-9 pr-3 py-2.5 text-sm text-white placeholder-[#5D6679] focus:outline-none focus:border-[#71717A]"
                        />
                      </div>
                    </label>
                    <label className="block space-y-1.5">
                      <span className="text-xs text-[#94A3B8]">@usuário (opcional)</span>
                      <input
                        type="text"
                        value={handle}
                        onChange={(e) => setHandle(e.target.value)}
                        placeholder="ex.: matheus"
                        className="w-full bg-[#11141B] border border-white/[0.09] rounded-xl px-3 py-2.5 text-sm text-white placeholder-[#5D6679] focus:outline-none focus:border-[#71717A]"
                      />
                    </label>
                  </div>
                )}

                <label className="block space-y-1.5">
                  <span className="text-xs text-[#94A3B8]">E-mail</span>
                  <div className="relative">
                    <Mail className="h-4 w-4 text-[#6B7689] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="voce@exemplo.com"
                      required
                      autoFocus={mode === 'login'}
                      className="w-full bg-[#11141B] border border-white/[0.09] rounded-xl pl-9 pr-3 py-2.5 text-sm text-white placeholder-[#5D6679] focus:outline-none focus:border-[#71717A]"
                    />
                  </div>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs text-[#94A3B8]">Senha</span>
                  <div className="relative">
                    <Lock className="h-4 w-4 text-[#6B7689] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                      minLength={6}
                      required
                      autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                      className="w-full bg-[#11141B] border border-white/[0.09] rounded-xl pl-9 pr-11 py-2.5 text-sm text-white placeholder-[#5D6679] focus:outline-none focus:border-[#71717A]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Esconder senha' : 'Ver minha senha'}
                      title={showPassword ? 'Esconder senha' : 'Ver minha senha'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 h-8 w-8 grid place-items-center rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/10"
                    >
                      {showPassword ? <EyeOff className="h-4.5 w-4.5" /> : <Eye className="h-4.5 w-4.5" />}
                    </button>
                  </div>
                </label>

                {mode === 'register' && (
                  <div className="space-y-1.5 pt-0.5">
                    <span className="text-xs text-[#94A3B8]">Cor do avatar</span>
                    <div className="flex items-center gap-2">
                      {AVATAR_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setAvatarColor(c)}
                          className={`h-7 w-7 rounded-full transition-transform ${
                            avatarColor === c ? 'ring-2 ring-white scale-110' : 'opacity-65 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: c }}
                          aria-label={`Cor ${c}`}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {error && (
                  <p role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 rounded-xl bg-[#71717A] hover:bg-[#628BFF] disabled:opacity-50 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2 mt-1"
                >
                  <KeyRound className="h-4 w-4" />
                  <span>
                    {submitting
                      ? 'Enviando cartinha…'
                      : mode === 'register'
                        ? 'Criar conta e receber código'
                        : 'Entrar e receber código'}
                  </span>
                </button>
                {mode === 'login' && (
                  <button
                    type="button"
                    onClick={() => { setMode('recover'); setError(null); }}
                    className="w-full text-center text-xs font-semibold text-[#8FB3FF] hover:text-white pt-1"
                  >
                    Esqueci minha senha
                  </button>
                )}
              </form>

              <p className="text-[11px] text-[#6B7689] text-center leading-relaxed">
                O código de 4 dígitos chega na hora pela cartinha no canto direito. Sua conta e seus
                servidores ficam salvos automaticamente.
              </p>
            </>
          ) : (
            <div className="space-y-5">
              <button
                type="button"
                onClick={() => {
                  setChallenge(null);
                  setError(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs text-[#8B95A7] hover:text-white transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Voltar</span>
              </button>

              <div className="space-y-1">
                <div className="flex items-center gap-2 text-[#71717A]">
                  <ShieldCheck className="h-5 w-5" />
                  <h2 className="font-display font-semibold text-white text-base">
                    Confirme o código de 4 dígitos
                  </h2>
                </div>
                <p className="text-xs text-[#8B95A7] leading-relaxed">
                  Abra a cartinha no canto inferior direito enviada para{' '}
                  <strong className="text-[#E6E9F0]">{challenge.email}</strong>.
                </p>
              </div>

              <div className="grid grid-cols-4 gap-3">
                {digits.map((d, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      digitRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={d}
                    onChange={(e) => handleDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Backspace' && !d && idx > 0) {
                        digitRefs.current[idx - 1]?.focus();
                      } else if (e.key === 'Enter' && digits.join('').length === 4) {
                        handleVerify();
                      }
                    }}
                    aria-label={`Dígito ${idx + 1}`}
                    className="h-14 w-full text-center font-mono tabular-nums text-2xl font-bold rounded-xl bg-[#11141B] border border-white/[0.12] text-white focus:outline-none focus:border-[#71717A] transition-colors"
                  />
                ))}
              </div>

              {error && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
                  {error}
                </p>
              )}

              <button
                type="button"
                disabled={submitting || digits.join('').length !== 4}
                onClick={() => handleVerify()}
                className="w-full py-2.5 rounded-xl bg-[#71717A] hover:bg-[#628BFF] disabled:opacity-40 text-white text-sm font-semibold transition-colors"
              >
                {submitting ? 'Confirmando…' : 'Confirmar e entrar'}
              </button>

              <div className="flex items-center justify-center">
                <button
                  type="button"
                  disabled={resendCooldown > 0 || submitting}
                  onClick={handleResend}
                  className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-white disabled:opacity-45 transition-colors"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>
                    {resendCooldown > 0
                      ? `Reenviar cartinha em ${resendCooldown}s`
                      : 'Reenviar cartinha'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Animated Mail Envelope Card in Bottom-Right Corner */}
      {challenge && (
        <MailCodeCard
          code={challenge.mailCode}
          email={challenge.email}
          purpose={challenge.purpose}
          expiresAt={challenge.expiresAt}
          onAutoFill={handleAutoFill}
          onDismiss={() => setChallenge(null)}
        />
      )}
    </div>
  );
}
