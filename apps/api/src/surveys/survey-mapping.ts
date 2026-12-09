import { questionSchema, type LocalizedText, type Question } from '@surveylab/core';

export interface QuestionRow {
  id: string;
  qkey: string;
  position: number;
  section: string | null;
  type: Question['type'];
  code: string;
  text: LocalizedText;
  required: boolean;
  config: Record<string, unknown>;
  show_if: Question['showIf'] | null;
}

export interface OptionRow {
  question_id: string;
  okey: string;
  position: number;
  code: string;
  label: LocalizedText;
}

/** Splits a builder question into the columns of `questions`; type-specific fields go to `config`. */
export function questionToRow(q: Question) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id, code, section, required, text, showIf, type, ...rest } = q;
  const config: Record<string, unknown> = { ...rest };
  delete config.options;
  return { qkey: id, code, section: section ?? null, required, text, showIf: showIf ?? null, type, config };
}

/** Rebuilds builder questions from rows, in position order. */
export function rowsToQuestions(rows: QuestionRow[], options: OptionRow[]): Question[] {
  return [...rows]
    .sort((a, b) => a.position - b.position)
    .map((r) => {
      const opts = options
        .filter((o) => o.question_id === r.id)
        .sort((a, b) => a.position - b.position)
        .map((o) => ({ id: o.okey, code: o.code, label: o.label }));
      return questionSchema.parse({
        ...r.config,
        id: r.qkey,
        code: r.code,
        type: r.type,
        text: r.text,
        required: r.required,
        ...(r.section ? { section: r.section } : {}),
        ...(r.show_if ? { showIf: r.show_if } : {}),
        ...(opts.length ? { options: opts } : {}),
      });
    });
}

/** Texts a respondent would see in a language that is missing, e.g. "q2.text.ru". Empty when complete. */
export function missingTranslations(questions: Question[], languages: string[]): string[] {
  const missing: string[] = [];
  const check = (t: LocalizedText | undefined, where: string) => {
    if (!t) return;
    for (const lang of languages) if (!(t as Record<string, string>)[lang]) missing.push(`${where}.${lang}`);
  };
  for (const q of questions) {
    check(q.text, `${q.code}.text`);
    check(q.help, `${q.code}.help`);
    if ('options' in q) q.options.forEach((o) => check(o.label, `${q.code}.${o.code}`));
    if (q.type === 'scale') {
      check(q.minLabel, `${q.code}.minLabel`);
      check(q.maxLabel, `${q.code}.maxLabel`);
    }
  }
  return missing;
}
