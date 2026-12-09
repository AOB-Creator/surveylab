import type { AnswerValue, LocalizedText, Question } from '@surveylab/core';
import { durationSeconds, pick, type Dataset, type DatasetResponse } from './dataset';

type Value = string | number | null;

interface Column {
  name: string;
  label: string;
  /** SPSS format: numeric or string of a given width */
  spss: string;
  questionCode?: string;
  valueLabels?: { value: number; code: string; label: LocalizedText }[];
  get: (r: DatasetResponse, a: Map<string, AnswerValue> | undefined) => Value;
}

/** SPSS/Stata/R variable names: a letter first, then letters, digits and _, at most 64 characters. */
const varName = (s: string) => s.slice(0, 64);

/**
 * Wide layout, one row per response. Single choice is coded by option position (1, 2, ...), each
 * multiple-choice option gets its own 0/1 column, scale and number are numbers, text and date are text.
 * The codebook gives every code its label.
 */
export function columns(ds: Dataset, lang: string): Column[] {
  const meta: Column[] = [
    { name: 'response_id', label: 'Response id (random)', spss: 'A36', get: (r) => r.id },
    { name: 'channel', label: 'Channel', spss: 'A8', get: (r) => r.channel },
    { name: 'source', label: 'Source', spss: 'A32', get: (r) => r.source },
    { name: 'lang', label: 'Language', spss: 'A3', get: (r) => r.lang },
    { name: 'status', label: 'Status', spss: 'A11', get: (r) => r.status },
    { name: 'started_at', label: 'Started (UTC)', spss: 'A24', get: (r) => r.startedAt.toISOString() },
    { name: 'completed_at', label: 'Completed (UTC)', spss: 'A24', get: (r) => r.completedAt?.toISOString() ?? null },
    { name: 'duration_sec', label: 'Duration, seconds', spss: 'F8.0', get: (r) => durationSeconds(r) && Math.round(durationSeconds(r)!) },
    { name: 'flags', label: 'Quality flags', spss: 'A40', get: (r) => r.flags.join(' ') || null },
    { name: 'excluded', label: 'Excluded from analysis', spss: 'F1.0', get: (r) => (r.excluded ? 1 : 0) },
  ];
  const qcols = ds.questions.flatMap((q): Column[] => {
    const label = pick(q.text, lang) ?? q.code;
    switch (q.type) {
      case 'single':
      case 'dropdown': {
        const pos = new Map(q.options.map((o, i) => [o.id, i + 1]));
        return [
          {
            name: varName(q.code),
            label,
            spss: 'F3.0',
            questionCode: q.code,
            valueLabels: q.options.map((o, i) => ({ value: i + 1, code: o.code, label: o.label })),
            get: (_r, a) => pos.get(a?.get(q.id)?.optionIds?.[0] ?? '') ?? null,
          },
        ];
      }
      case 'multi':
        return q.options.map((o) => ({
          name: varName(`${q.code}_${o.code}`),
          label: `${label}: ${pick(o.label, lang) ?? o.code}`,
          spss: 'F1.0',
          questionCode: q.code,
          valueLabels: [
            { value: 0, code: 'no', label: { en: 'Not selected' } },
            { value: 1, code: 'yes', label: { en: 'Selected' } },
          ],
          get: (_r, a) => {
            const v = a?.get(q.id);
            return v?.optionIds ? (v.optionIds.includes(o.id) ? 1 : 0) : null;
          },
        }));
      case 'scale':
        return [{ name: varName(q.code), label, spss: 'F3.0', questionCode: q.code, get: (_r, a) => a?.get(q.id)?.num ?? null }];
      case 'number':
        return [{ name: varName(q.code), label, spss: q.integer ? 'F12.0' : 'F14.4', questionCode: q.code, get: (_r, a) => a?.get(q.id)?.num ?? null }];
      case 'text':
        return [{ name: varName(q.code), label, spss: `A${Math.min(q.maxLength ?? 2000, 32767)}`, questionCode: q.code, get: (_r, a) => a?.get(q.id)?.text ?? null }];
      case 'date':
        return [{ name: varName(q.code), label, spss: 'A10', questionCode: q.code, get: (_r, a) => a?.get(q.id)?.text ?? null }];
    }
  });
  return [...meta, ...qcols];
}

const csvCell = (v: Value) => {
  if (v === null) return '';
  const s = String(v);
  // a leading =, +, - or @ would run as a formula in Excel
  const safe = /^[=+\-@\t\r]/.test(s) && typeof v === 'string' ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** CSV with a UTF-8 BOM, so Excel shows Cyrillic and Uzbek letters correctly. */
export function toCsv(ds: Dataset, lang: string): string {
  const cols = columns(ds, lang);
  const lines = [cols.map((c) => c.name).join(',')];
  for (const r of ds.responses) {
    const a = ds.answers.get(r.id);
    lines.push(cols.map((c) => csvCell(c.get(r, a))).join(','));
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export function codebook(ds: Dataset, lang: string) {
  return {
    format: 'surveylab/codebook-v1',
    survey: { id: ds.survey.id, title: ds.survey.title, slug: ds.survey.slug },
    generatedAt: new Date().toISOString(),
    language: lang,
    variables: columns(ds, lang).map((c) => ({
      name: c.name,
      label: c.label,
      question: c.questionCode ?? null,
      type: c.spss.startsWith('A') ? 'string' : 'numeric',
      values: c.valueLabels?.map((v) => ({ value: v.value, code: v.code, label: pick(v.label, lang) ?? v.code })),
    })),
  };
}

const spssString = (s: string) => `'${s.replace(/'/g, "''").replace(/[\r\n]+/g, ' ')}'`;

/** SPSS syntax that reads the CSV export (saved next to it as data.csv) and applies all labels. */
export function toSpss(ds: Dataset, lang: string): string {
  const cols = columns(ds, lang);
  const out = [
    `* SurveyLab export: ${ds.survey.title.replace(/[\r\n]+/g, ' ')}.`,
    `* Save the CSV export as data.csv in the same folder, then run this syntax.`,
    `GET DATA /TYPE=TXT /FILE='data.csv' /ENCODING='UTF8' /DELCASE=LINE /DELIMITERS="," /QUALIFIER='"'`,
    `  /ARRANGEMENT=DELIMITED /FIRSTCASE=2 /VARIABLES=`,
    ...cols.map((c) => `  ${c.name} ${c.spss}`),
    `.`,
    `VARIABLE LABELS`,
    cols.map((c) => `  ${c.name} ${spssString(c.label)}`).join('\n') + '.',
  ];
  const labelled = cols.filter((c) => c.valueLabels?.length);
  if (labelled.length) {
    out.push('VALUE LABELS');
    out.push(
      labelled.map((c) => `  ${c.name} ${c.valueLabels!.map((v) => `${v.value} ${spssString(pick(v.label, lang) ?? v.code)}`).join(' ')}`).join('\n  /') + '.',
    );
  }
  out.push('EXECUTE.');
  return out.join('\n') + '\n';
}
