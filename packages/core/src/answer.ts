import type { Question } from './question';

/**
 * One answer, in the same shape as a row of the `answers` table:
 * choice questions use optionIds, scale/number use num, text/date use text.
 */
export interface AnswerValue {
  optionIds?: string[];
  num?: number;
  text?: string;
}

export type AnswerError =
  | 'required'
  | 'wrong_shape'
  | 'unknown_option'
  | 'too_few'
  | 'too_many'
  | 'out_of_range'
  | 'not_integer'
  | 'too_long'
  | 'bad_date';

export type AnswerResult = { ok: true; value: AnswerValue | null } | { ok: false; error: AnswerError };

const fail = (error: AnswerError): AnswerResult => ({ ok: false, error });

export function isEmptyAnswer(v: AnswerValue | null | undefined): boolean {
  if (!v) return true;
  const noOptions = !v.optionIds || v.optionIds.length === 0;
  const noNum = v.num === undefined || v.num === null;
  const noText = v.text === undefined || v.text.trim() === '';
  return noOptions && noNum && noText;
}

/** Validates and normalises an answer. An empty answer to an optional question is `{ ok: true, value: null }`. */
export function validateAnswer(q: Question, raw: AnswerValue | null | undefined): AnswerResult {
  if (isEmptyAnswer(raw)) return q.required ? fail('required') : { ok: true, value: null };
  const v = raw as AnswerValue;

  switch (q.type) {
    case 'single':
    case 'dropdown': {
      if (!v.optionIds || v.optionIds.length !== 1 || v.num !== undefined || v.text !== undefined) return fail('wrong_shape');
      if (!q.options.some((o) => o.id === v.optionIds![0])) return fail('unknown_option');
      return { ok: true, value: { optionIds: [v.optionIds[0]] } };
    }
    case 'multi': {
      if (!v.optionIds || v.num !== undefined || v.text !== undefined) return fail('wrong_shape');
      const unique = [...new Set(v.optionIds)];
      if (unique.some((id) => !q.options.some((o) => o.id === id))) return fail('unknown_option');
      if (q.minSelected !== undefined && unique.length < q.minSelected) return fail('too_few');
      if (q.maxSelected !== undefined && unique.length > q.maxSelected) return fail('too_many');
      // keep the option order of the question, so stored values are stable
      const ordered = q.options.map((o) => o.id).filter((id) => unique.includes(id));
      return { ok: true, value: { optionIds: ordered } };
    }
    case 'scale': {
      if (typeof v.num !== 'number' || v.optionIds !== undefined || v.text !== undefined) return fail('wrong_shape');
      if (!Number.isInteger(v.num)) return fail('not_integer');
      if (v.num < q.min || v.num > q.max) return fail('out_of_range');
      return { ok: true, value: { num: v.num } };
    }
    case 'number': {
      if (typeof v.num !== 'number' || !Number.isFinite(v.num) || v.optionIds !== undefined || v.text !== undefined) {
        return fail('wrong_shape');
      }
      if (q.integer && !Number.isInteger(v.num)) return fail('not_integer');
      if ((q.min !== undefined && v.num < q.min) || (q.max !== undefined && v.num > q.max)) return fail('out_of_range');
      return { ok: true, value: { num: v.num } };
    }
    case 'text': {
      if (typeof v.text !== 'string' || v.optionIds !== undefined || v.num !== undefined) return fail('wrong_shape');
      const text = v.text.trim();
      if (text.length > q.maxLength) return fail('too_long');
      return { ok: true, value: { text } };
    }
    case 'date': {
      if (typeof v.text !== 'string' || v.optionIds !== undefined || v.num !== undefined) return fail('wrong_shape');
      const text = v.text.trim();
      if (!isValidIsoDate(text)) return fail('bad_date');
      if ((q.min !== undefined && text < q.min) || (q.max !== undefined && text > q.max)) return fail('out_of_range');
      return { ok: true, value: { text } };
    }
  }
}

function isValidIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
