import type { LocalizedText, Question } from '@surveylab/core';

export type { LocalizedText, Question };
export type SurveyStatus = 'draft' | 'live' | 'closed';
export type Lang = 'uz' | 'ru' | 'en' | 'kaa';
export const LANGS: Lang[] = ['uz', 'ru', 'en', 'kaa'];
export const LANG_NAMES: Record<Lang, string> = { uz: "O'zbekcha", ru: 'Русский', en: 'English', kaa: 'Qaraqalpaqsha' };

export interface Survey {
  id: string;
  title: string;
  slug: string;
  status: SurveyStatus;
  channels: ('telegram' | 'web')[];
  languages: Lang[];
  consentText: Partial<Record<Lang, string>>;
  settings: { kAnonymity?: number; expectedMinutes?: number };
  liveVersion: number | null;
  hasDraft: boolean;
  createdAt: string;
  updatedAt: string;
  responses?: number;
  completed?: number;
}

export interface Filters {
  status: 'completed' | 'all';
  channel?: string;
  source?: string;
  lang?: string;
  from?: string;
  to?: string;
  includeExcluded?: boolean;
  f?: string[];
}

export interface Breakdown {
  value: string;
  started: number;
  completed: number;
}

export interface Summary {
  started: number;
  completed: number;
  inProgress: number;
  completionRate: number;
  medianDurationSeconds: number | null;
  flagged: number;
  excluded: number;
  flags: Record<string, number>;
  byChannel: Breakdown[];
  bySource: Breakdown[];
  byLang: Breakdown[];
  daily: { date: string; started: number; completed: number }[];
}

export interface FunnelStep {
  id: string;
  code: string;
  type: Question['type'];
  text: LocalizedText;
  reached: number;
  answered: number;
  stoppedHere: number;
}

export interface QuestionStat {
  id: string;
  code: string;
  type: Question['type'];
  text: LocalizedText;
  base: number;
  n: number;
  suppressed?: true;
  mean?: number | null;
  median?: number | null;
  sd?: number | null;
  min?: number | string | null;
  max?: number | string | null;
  avgSelected?: number | null;
  options?: { id: string; code: string; label: LocalizedText; count: number; pct: number }[];
  distribution?: { value: number; count: number; pct: number }[];
  histogram?: { from: number; to: number; count: number }[];
  samples?: string[];
  byMonth?: { month: string; count: number }[];
}

export interface Crosstab {
  k: number;
  n: number;
  suppressed?: true;
  row: { id: string; code: string; text: LocalizedText };
  col: { id: string; code: string; text: LocalizedText };
  rows?: { id: string; code: string; label: LocalizedText | string }[];
  cols?: { id: string; code: string; label: LocalizedText | string }[];
  cells?: (number | null)[][];
  rowTotals?: (number | null)[];
  colTotals?: (number | null)[];
  rowPct?: (number | null)[][];
  chiSquare?: { chi2: number; df: number; p: number; cramersV: number; lowExpectedShare: number };
  spearman?: { rho: number; p: number; n: number };
  multipleChoice?: boolean;
}

export interface ResponseItem {
  id: string;
  channel: string;
  source: string | null;
  lang: string;
  status: 'in_progress' | 'completed' | 'dropped';
  flags: string[];
  excluded: boolean;
  startedAt: string;
  completedAt: string | null;
  durationSeconds: number | null;
  answered: number;
}

export function filterParams(f: Filters) {
  return { ...f, includeExcluded: f.includeExcluded ? 'true' : undefined };
}
