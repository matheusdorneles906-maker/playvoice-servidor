// Bot Guardião — detecção de palavrões em português.
// Normaliza acentos, leetspeak básico (p0rr4, c@r@lho), letras repetidas
// (porraaa), separadores (p.u.t.a, p u t a) e compara por palavra inteira
// para não punir palavra inocente que contém o trecho (ex.: "computador").

// Palavrões e ofensas fortes (forma já normalizada, sem acento).
const BAD_WORDS = [
  'porra', 'porradao', 'caralho', 'caralhos', 'puta', 'putas', 'putaria',
  'putinha', 'foda', 'fodao', 'fodona', 'foder', 'fudeu', 'fudido', 'fudida',
  'fodase', 'fodam', 'merda', 'merdinha', 'bosta', 'bostinha', 'cu', 'cuzao',
  'cuzinho', 'buceta', 'bucetao', 'xoxota', 'xereca', 'xana', 'pica', 'piroca',
  'piru', 'cacete', 'caceta', 'viado', 'viadinho', 'bicha', 'baitola',
  'arrombado', 'arrombada', 'corno', 'corna', 'cornudo', 'vagabundo',
  'vagabunda', 'desgraca', 'desgracado', 'desgracada', 'escroto', 'escrota',
  'punheta', 'punheteiro', 'masturbacao', 'bucetinha', 'rabuda', 'rabudo',
  'cuzao', 'fdp', 'pqp', 'vsf', 'vtnc', 'krl', 'crl', 'bct', 'pnc', 'tnc',
  'otario', 'otaria', 'imbecil', 'idiota', 'retardado',
  'retardada', 'mongoloide', 'nojento', 'nojenta', 'safado', 'safada', 'piranha', 'vadia', 'vadias', 'puto',
  'putos', 'cuzona', 'bucetuda', 'picona', 'roluda', 'caralhada', 'porraria',
  'merdao', 'bostao', 'fodinha', 'fodido', 'fodida', 'fudecao',
];

// Frases (sequência de palavras normalizadas).
const BAD_PHRASES: string[][] = [
  ['filho', 'da', 'puta'],
  ['filha', 'da', 'puta'],
  ['filhos', 'da', 'puta'],
  ['puta', 'que', 'pariu'],
  ['puta', 'que', 'o', 'pariu'],
  ['vai', 'tomar', 'no', 'cu'],
  ['vai', 'se', 'foder'],
  ['vai', 'se', 'fuder'],
  ['vai', 'se', 'lascar'],
  ['toma', 'no', 'cu'],
  ['tomar', 'no', 'cu'],
  ['seu', 'merda'],
  ['sua', 'merda'],
  ['seu', 'bosta'],
  ['seu', 'lixo'],
  ['seu', 'otario'],
  ['sua', 'otaria'],
  ['vai', 'pra', 'merda'],
  ['vai', 'a', 'merda'],
  ['vai', 'pro', 'inferno'],
  ['cala', 'a', 'boca'],
  ['pau', 'no', 'cu'],
];

const LEET: Record<string, string> = {
  '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b',
  '@': 'a', '$': 's', '€': 'e',
};

// Colapsa letras repetidas (porraaa -> pora; dicionário passa pelo mesmo).
function collapse(word: string): string {
  return word.replace(/(.)\1+/g, '$1');
}

const BAD_COLLAPSED = new Set(BAD_WORDS.map(collapse));
const BAD_EXACT = new Set(BAD_WORDS);

export function normalizeForFilter(text: string): string[] {
  const lowered = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
  let leeted = '';
  for (const ch of lowered) leeted += LEET[ch] ?? ch;
  // Separadores viram espaço: "p.u.t.a" -> ["p","u","t","a"]
  return leeted.split(/[^a-z0-9]+/).filter(Boolean);
}

export interface ProfanityHit {
  matched: string;
}

export function detectProfanity(text: string): ProfanityHit | null {
  if (!text || !text.trim()) return null;
  const tokens = normalizeForFilter(text);
  if (tokens.length === 0) return null;

  // Frases primeiro (mais específicas)
  for (const phrase of BAD_PHRASES) {
    for (let i = 0; i + phrase.length <= tokens.length; i++) {
      let ok = true;
      for (let j = 0; j < phrase.length; j++) {
        if (collapse(tokens[i + j]) !== collapse(phrase[j])) { ok = false; break; }
      }
      if (ok) return { matched: phrase.join(' ') };
    }
  }

  // Palavra inteira (com letras repetidas colapsadas dos dois lados)
  for (const token of tokens) {
    if (BAD_EXACT.has(token) || BAD_COLLAPSED.has(collapse(token))) {
      return { matched: token };
    }
  }

  // Letras separadas: "p u t a" / "p.u.t.a" — junta só sequências de
  // tokens de 1 letra para não criar falso positivo entre palavras.
  let run = '';
  const checkRun = (r: string): string | null => {
    if (r.length < 2) return null;
    for (let len = Math.min(r.length, 10); len >= 2; len--) {
      for (let i = 0; i + len <= r.length; i++) {
        const piece = r.slice(i, i + len);
        if (BAD_EXACT.has(piece) || BAD_COLLAPSED.has(collapse(piece))) return piece;
      }
    }
    return null;
  };
  for (const token of tokens) {
    if (token.length === 1) {
      run += token;
    } else {
      const hit = checkRun(run);
      if (hit) return { matched: hit };
      run = '';
    }
  }
  const tail = checkRun(run);
  if (tail) return { matched: tail };

  return null;
}
