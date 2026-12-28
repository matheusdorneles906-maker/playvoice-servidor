import crypto from 'node:crypto';
import type { AccountPreferences } from '../shared/types.ts';

export interface StoredAccount {
  id: string;
  userId: string;
  email: string;
  passwordHash: string; // format: scrypt:<saltHex>:<hashHex>
  recoveryCodeHash?: string; // hash scrypt do código de recuperação (uso único)
  googleId?: string; // sub do Google vinculado (login com Google)
  createdAt: number;
  lastLoginAt: number;
  preferences: AccountPreferences;
}

export interface StoredSession {
  tokenHash: string; // sha256(token)
  userId: string;
  accountId: string;
  createdAt: number;
  expiresAt: number;
}

export interface PendingOtpChallenge {
  id: string;
  purpose: 'register' | 'login';
  email: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
  // For pending registrations before verification
  pendingUser?: {
    name: string;
    handle: string;
    passwordHash: string;
    avatarColor: string;
  };
  // For pending logins
  userId?: string;
  accountId?: string;
}

export const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const OTP_RESEND_COOLDOWN_MS = 20 * 1000; // 20 seconds
export const OTP_MAX_ATTEMPTS = 5;
// Conta salva permanente no aparelho: sessão longa (10 anos) que ainda
// renova a validade a cada uso (ver findSessionByToken no store).
// Só sai se a pessoa tocar em Sair, trocar a senha pela recuperação
// ou for banida.
export const SESSION_TTL_MS = 3650 * 24 * 60 * 60 * 1000; // 10 anos
// Ticket do botão "Entrar na minha conta" do Admin: uso único, 5 minutos.
export const LOGIN_TICKET_TTL_MS = 5 * 60 * 1000;
const MAX_CHALLENGES = 500;

const globalChallenges = globalThis as typeof globalThis & {
  __pulsoOtpChallenges?: Map<string, PendingOtpChallenge>;
};
const challenges = (globalChallenges.__pulsoOtpChallenges ??= new Map());

export function normalizeEmail(email: unknown): string {
  if (typeof email !== 'string') return '';
  return email.trim().toLowerCase().slice(0, 120);
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hashHex, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateFourDigitCode(): string {
  return String(crypto.randomInt(0, 10000)).padStart(4, '0');
}

export function hashOtp(challengeId: string, code: string): string {
  return sha256Hex(`${challengeId}:${code}`);
}

export function verifyOtpHash(challengeId: string, code: string, expectedHash: string): boolean {
  const actualBuf = Buffer.from(hashOtp(challengeId, code), 'utf8');
  const expectedBuf = Buffer.from(expectedHash, 'utf8');
  return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function createSessionToken(): { token: string; tokenHash: string } {
  const token = crypto.randomBytes(32).toString('hex');
  return { token, tokenHash: sha256Hex(token) };
}

function pruneChallenges(): void {
  const now = Date.now();
  for (const [id, c] of challenges.entries()) {
    if (c.expiresAt <= now) challenges.delete(id);
  }
  while (challenges.size >= MAX_CHALLENGES) {
    const oldest = challenges.keys().next().value;
    if (!oldest) break;
    challenges.delete(oldest);
  }
}

export function saveOtpChallenge(
  params: Omit<PendingOtpChallenge, 'id' | 'codeHash' | 'expiresAt' | 'attempts' | 'lastSentAt'>,
): { challenge: PendingOtpChallenge; code: string } {
  pruneChallenges();
  // Remove previous challenges for the same email to keep one active code per email
  for (const [id, existing] of challenges.entries()) {
    if (existing.email === params.email) {
      challenges.delete(id);
    }
  }
  const id = `otp_${crypto.randomBytes(8).toString('hex')}`;
  const code = generateFourDigitCode();
  const now = Date.now();
  const challenge: PendingOtpChallenge = {
    ...params,
    id,
    codeHash: hashOtp(id, code),
    expiresAt: now + OTP_TTL_MS,
    attempts: 0,
    lastSentAt: now,
  };
  challenges.set(id, challenge);
  return { challenge, code };
}

export function getOtpChallenge(id: string): PendingOtpChallenge | null {
  if (!id) return null;
  const c = challenges.get(id);
  if (!c) return null;
  if (c.expiresAt <= Date.now()) {
    challenges.delete(id);
    return null;
  }
  return c;
}

export function refreshOtpChallenge(
  id: string,
): { challenge: PendingOtpChallenge; code: string } | { error: string; retryAfterMs?: number } {
  const c = getOtpChallenge(id);
  if (!c) return { error: 'Código expirado. Solicite um novo acesso.' };
  const elapsed = Date.now() - c.lastSentAt;
  if (elapsed < OTP_RESEND_COOLDOWN_MS) {
    return {
      error: 'Aguarde alguns segundos antes de reenviar o código.',
      retryAfterMs: OTP_RESEND_COOLDOWN_MS - elapsed,
    };
  }
  const code = generateFourDigitCode();
  c.codeHash = hashOtp(c.id, code);
  c.expiresAt = Date.now() + OTP_TTL_MS;
  c.attempts = 0;
  c.lastSentAt = Date.now();
  return { challenge: c, code };
}

export function deleteOtpChallenge(id: string): void {
  challenges.delete(id);
}

// ---------- Código de recuperação de senha ----------
// Sem e-mail real no sistema: a recuperação é por um código forte que a
// pessoa guarda. Só o hash fica no servidor; o código vale uma vez só.
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O/1/I
export function normalizeRecoveryCode(code: unknown): string {
  return typeof code === 'string' ? code.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
}
export function generateRecoveryCode(): { code: string; codeHash: string } {
  let raw = '';
  for (let i = 0; i < 8; i++) raw += RECOVERY_ALPHABET[crypto.randomInt(0, RECOVERY_ALPHABET.length)];
  const code = raw.replace(/(.{4})(?=.)/g, '$1-');
  return { code, codeHash: hashPassword(raw) };
}
export function verifyRecoveryCode(code: unknown, storedHash: string | undefined): boolean {
  const normalized = normalizeRecoveryCode(code);
  if (!storedHash || ![8, 16].includes(normalized.length)) return false;
  return verifyPassword(normalized, storedHash);
}
