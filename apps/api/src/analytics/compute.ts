import {
  chiSquare,
  isEmptyAnswer,
  mean,
  median,
  quantile,
  sd,
  spearman,
  type AnswerValue,
  type LocalizedText,
  type Question,
} from '@surveylab/core';
import { durationSeconds, type Dataset, type DatasetResponse } from './dataset';

const round = (x: number | null, d = 2) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const pct = (part: number, whole: number) => (whole ? round((part / whole) * 100, 1)! : 0);
const day = (d: Date) => d.toISOString().slice(0, 10);

function countBy<T>(xs: readonly T[], key: (x: T) => string | null) {
  const m = new Map<string, number>();
  for (const x of xs) {
    const k = key(x) ?? '(none)';
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

/** Headline numbers. Uses every response the filters allow, whatever its status. */
export function summary(ds: Dataset) {
  const rs = ds.responses;
  const completed = rs.filter((r) => r.status === 'completed');
  const durations = completed.map(durationSeconds).filter((d): d is number => d !== null);
  const breakdown = (key: (r: DatasetResponse) => string | null) =>
    [...countBy(rs, key)].map(([value, started]) => ({
      value,
      started,
      completed: completed.filter((r) => (key(r) ?? '(none)') === value).length,
    }));
  const daily = new Map<string, { date: string; started: number; completed: number }>();
  for (const r of rs) {
    const d = daily.get(day(r.startedAt)) ?? { date: day(r.startedAt), started: 0, completed: 0 };
    d.started++;
    daily.set(d.date, d);
  }
  for (const r of completed) {
    const d = daily.get(day(r.completedAt!)) ?? { date: day(r.completedAt!), started: 0, completed: 0 };
    d.completed++;
    daily.set(d.date, d);
  }
  return {
    started: rs.length,
    completed: completed.length,
    inProgress: rs.filter((r) => r.status === 'in_progress').length,
    completionRate: pct(completed.length, rs.length),
    medianDurationSeconds: round(median(durations), 0),
    flagged: completed.filter((r) => r.flags.length).length,
    excluded: rs.filter((r) => r.excluded).length,
    flags: Object.fromEntries(countBy(completed.flatMap((r) => r.flags), (f) => f)),
    byChannel: breakdown((r) => r.channel),
    bySource: breakdown((r) => r.source),
    byLang: breakdown((r) => r.lang),
    daily: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}

/** Where respondents reach, answer and stop, question by question. */
export function funnel(ds: Dataset, viewed: Map<string, Set<string>>) {
  const first = ds.questions[0]?.id;
  const stoppedAt = (r: DatasetResponse) => {
    if (r.status !== 'in_progress') return null;
    if (r.currentQuestion) return ds.rowKeys.get(r.currentQuestion) ?? null;
    return ds.answers.get(r.id)?.size ? null : (first ?? null);
  };
  const stops = countBy(
    ds.responses.filter((r) => stoppedAt(r)),
    stoppedAt,
  );
  return {
    started: ds.responses.length,
    completed: ds.responses.filter((r) => r.status === 'completed').length,
    steps: ds.questions.map((q) => {
      let reached = 0;
      let answered = 0;
      for (const r of ds.responses) {
        const a = ds.answers.get(r.id)?.get(q.id);
        const hasAnswer = !isEmptyAnswer(a);
        if (hasAnswer) answered++;
        if (q.id === first || hasAnswer || viewed.get(q.id)?.has(r.id) || stoppedAt(r) === q.id) reached++;
      }
      return { id: q.id, code: q.code, type: q.type, text: q.text, reached, answered, stoppedHere: stops.get(q.id) ?? 0 };
    }),
  };
}

const answersTo = (ds: Dataset, q: Question) =>
  ds.responses.map((r) => ds.answers.get(r.id)?.get(q.id)).filter((a): a is AnswerValue => !isEmptyAnswer(a));

function numericStats(xs: number[]) {
  return {
    mean: round(mean(xs)),
    median: round(median(xs)),
    sd: round(sd(xs)),
    min: xs.length ? Math.min(...xs) : null,
    max: xs.length ? Math.max(...xs) : null,
    p25: round(quantile(xs, 0.25)),
    p75: round(quantile(xs, 0.75)),
  };
}

function histogram(xs: number[], bins = 10) {
  if (!xs.length) return [];
  const lo = Math.min(...xs);
  const hi = Math.max(...xs);
  if (lo === hi) return [{ from: lo, to: hi, count: xs.length }];
  const width = (hi - lo) / bins;
  const out = Array.from({ length: bins }, (_, i) => ({ from: round(lo + i * width)!, to: round(lo + (i + 1) * width)!, count: 0 }));
  for (const x of xs) out[Math.min(bins - 1, Math.floor((x - lo) / width))].count++;
  return out;
}

/** Per-question statistics, shaped by question type. Distributions of fewer than k answers are hidden. */
export function questionStats(ds: Dataset) {
  const base = ds.responses.length;
  return ds.questions.map((q) => {
    const as = answersTo(ds, q);
    const head = { id: q.id, code: q.code, type: q.type, text: q.text, base, n: as.length };
    if (as.length < ds.k) return { ...head, suppressed: true as const };
    switch (q.type) {
      case 'single':
      case 'dropdown':
      case 'multi': {
        const counts = countBy(
          as.flatMap((a) => a.optionIds ?? []),
          (o) => o,
        );
        return {
          ...head,
          ...(q.type === 'multi' ? { avgSelected: round(mean(as.map((a) => a.optionIds?.length ?? 0))) } : {}),
          options: q.options.map((o) => ({ id: o.id, code: o.code, label: o.label, count: counts.get(o.id) ?? 0, pct: pct(counts.get(o.id) ?? 0, as.length) })),
        };
      }
      case 'scale': {
        const xs = as.map((a) => a.num!).filter((x) => typeof x === 'number');
        const counts = countBy(xs, String);
        const values = Array.from({ length: q.max - q.min + 1 }, (_, i) => q.min + i);
        return {
          ...head,
          ...numericStats(xs),
          minLabel: q.minLabel,
          maxLabel: q.maxLabel,
          distribution: values.map((v) => ({ value: v, count: counts.get(String(v)) ?? 0, pct: pct(counts.get(String(v)) ?? 0, xs.length) })),
        };
      }
      case 'number': {
        const xs = as.map((a) => a.num!).filter((x) => typeof x === 'number');
        return { ...head, ...numericStats(xs), histogram: histogram(xs) };
      }
      case 'text': {
        const texts = ds.responses
          .map((r) => ({ r, t: ds.answers.get(r.id)?.get(q.id)?.text }))
          .filter((x): x is { r: DatasetResponse; t: string } => !!x.t)
          .sort((a, b) => b.r.startedAt.getTime() - a.r.startedAt.getTime());
        return { ...head, avgLength: round(mean(texts.map((x) => x.t.length)), 0), samples: texts.slice(0, 50).map((x) => x.t) };
      }
      case 'date': {
        const ds_ = as.map((a) => a.text!).filter(Boolean).sort();
        const months = countBy(ds_, (d) => d.slice(0, 7));
        return { ...head, min: ds_[0] ?? null, max: ds_.at(-1) ?? null, byMonth: [...months].map(([month, count]) => ({ month, count })).sort((a, b) => a.month.localeCompare(b.month)) };
      }
    }
  });
}

export interface Category {
  id: string;
  code: string;
  label: LocalizedText | string;
}

function categoriesOf(q: Question): Category[] | null {
  if (q.type === 'single' || q.type === 'dropdown' || q.type === 'multi') return q.options.map((o) => ({ id: o.id, code: o.code, label: o.label }));
  if (q.type === 'scale') return Array.from({ length: q.max - q.min + 1 }, (_, i) => String(q.min + i)).map((v) => ({ id: v, code: v, label: v }));
  return null;
}

const categoryKeys = (q: Question, a: AnswerValue): string[] => (q.type === 'scale' ? (a.num === undefined ? [] : [String(a.num)]) : (a.optionIds ?? []));

export class CrosstabError extends Error {}

/**
 * Cross-tabulation of two questions. Categorical pairs get a contingency table and, unless a side is
 * multiple-choice, a chi-square test; numeric pairs (scale, number) get Spearman's rho. Cells below k are hidden.
 */
export function crosstab(ds: Dataset, rowId: string, colId: string) {
  const rq = ds.questions.find((q) => q.id === rowId);
  const cq = ds.questions.find((q) => q.id === colId);
  if (!rq || !cq) throw new CrosstabError('unknown_question');
  if (rq.id === cq.id) throw new CrosstabError('same_question');
  const numeric = (q: Question) => q.type === 'scale' || q.type === 'number';
  const rows = categoriesOf(rq);
  const cols = categoriesOf(cq);
  if ((!rows || !cols) && !(numeric(rq) && numeric(cq))) throw new CrosstabError('unsupported_types');
  const pairs = ds.responses
    .map((r) => [ds.answers.get(r.id)?.get(rq.id), ds.answers.get(r.id)?.get(cq.id)] as const)
    .filter((p): p is readonly [AnswerValue, AnswerValue] => !isEmptyAnswer(p[0]) && !isEmptyAnswer(p[1]));
  const n = pairs.length;
  const head = { row: { id: rq.id, code: rq.code, type: rq.type, text: rq.text }, col: { id: cq.id, code: cq.code, type: cq.type, text: cq.text }, n };
  if (n < ds.k) return { ...head, suppressed: true as const };

  const rho = numeric(rq) && numeric(cq) ? spearman(pairs.map((p) => p[0].num!), pairs.map((p) => p[1].num!)) : null;
  const spearmanOut = rho ? { rho: round(rho.rho, 4), p: round(rho.p, 4), n: rho.n } : undefined;

  if (!rows || !cols) return { ...head, spearman: spearmanOut };
  const ri = new Map(rows.map((c, i) => [c.id, i]));
  const ci = new Map(cols.map((c, i) => [c.id, i]));
  const table = rows.map(() => cols.map(() => 0));
  for (const [a, b] of pairs)
    for (const x of categoryKeys(rq, a))
      for (const y of categoryKeys(cq, b)) {
        const i = ri.get(x);
        const j = ci.get(y);
        if (i !== undefined && j !== undefined) table[i][j]++;
      }
  const chi = rq.type !== 'multi' && cq.type !== 'multi' ? chiSquare(table) : null;
  const mask = (v: number) => (v > 0 && v < ds.k ? null : v);
  return {
    ...head,
    rows,
    cols,
    cells: table.map((r) => r.map(mask)),
    rowTotals: table.map((r) => mask(r.reduce((a, b) => a + b, 0))),
    colTotals: cols.map((_, j) => mask(table.reduce((a, r) => a + r[j], 0))),
    rowPct: table.map((r) => {
      const t = r.reduce((a, b) => a + b, 0);
      return r.map((v) => (mask(v) === null ? null : pct(v, t)));
    }),
    chiSquare: chi ? { chi2: round(chi.chi2, 3), df: chi.df, p: round(chi.p, 4), cramersV: round(chi.cramersV, 3), lowExpectedShare: round(chi.lowExpectedShare, 2) } : undefined,
    spearman: spearmanOut,
    multipleChoice: rq.type === 'multi' || cq.type === 'multi',
  };
}
