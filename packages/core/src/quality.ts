import type { AnswerValue } from './answer';
import type { Question } from './question';

export type QualityFlag = 'speeder' | 'straight_lining' | 'gibberish';

/** Below this share of the expected (or median) completion time a response is flagged as a speeder. */
export const SPEEDER_RATIO = 0.3;
/** Straight-lining needs at least this many scale answers, all identical. */
export const STRAIGHT_LINE_MIN = 4;

const MASH = ['qwert', 'asdf', 'zxcv', 'йцук', 'фыва', 'ячсм', 'hjkl'];

/** True for text that looks like keyboard mashing or filler rather than an answer. */
export function looksLikeGibberish(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (t.length < 4) return false;
  if (/(.)\1{4,}/u.test(t)) return true; // "aaaaa", "!!!!!"
  if (!/[\p{L}\p{N}]/u.test(t)) return true; // only punctuation or symbols
  const letters = t.replace(/[^\p{L}]/gu, '');
  if (letters.length >= 10 && new Set(letters).size / letters.length < 0.2) return true; // "ababababab"
  if (MASH.some((m) => t.includes(m))) return true;
  // long letter runs with no vowel in Latin or Cyrillic script ("sdfghjkl")
  return t.split(/\s+/).some((w) => w.length >= 6 && /^[\p{L}]+$/u.test(w) && !/[aeiouyoʻ'аеёиоуыэюяўі]/u.test(w));
}

/**
 * Flags for one completed response. `expectedSeconds` is the survey's expected time, or the median
 * completion time of earlier responses; without it the speeder check is skipped.
 */
export function qualityFlags(
  questions: readonly Question[],
  answers: ReadonlyMap<string, AnswerValue | null>,
  durationSeconds: number,
  expectedSeconds: number | null,
): QualityFlag[] {
  const flags: QualityFlag[] = [];
  if (expectedSeconds && expectedSeconds > 0 && durationSeconds < expectedSeconds * SPEEDER_RATIO) flags.push('speeder');

  const scaleValues = questions
    .filter((q) => q.type === 'scale')
    .map((q) => answers.get(q.id)?.num)
    .filter((v): v is number => typeof v === 'number');
  if (scaleValues.length >= STRAIGHT_LINE_MIN && scaleValues.every((v) => v === scaleValues[0])) flags.push('straight_lining');

  const texts = questions
    .filter((q) => q.type === 'text')
    .map((q) => answers.get(q.id)?.text)
    .filter((v): v is string => !!v);
  if (texts.some(looksLikeGibberish)) flags.push('gibberish');
  return flags;
}
