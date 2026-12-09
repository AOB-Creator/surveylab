import type { AnswerValue, LocalizedText, Question } from '@surveylab/core';
import { z } from 'zod';

/** Filters shared by every analytics endpoint, read from the query string. */
export const filtersSchema = z.object({
  status: z.enum(['completed', 'all']).default('completed'),
  channel: z.enum(['telegram', 'web']).optional(),
  source: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/).optional(),
  lang: z.enum(['uz', 'ru', 'en', 'kaa']).optional(),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  includeExcluded: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  /** Answer filters "questionId:optionId": keep respondents who chose that option. Several are ANDed. */
  f: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]))
    .pipe(
      z
        .array(z.string().regex(/^[0-9a-f-]{36}:[0-9a-f-]{36}$/i, 'f must be questionId:optionId'))
        .max(10)
        .transform((a) => a.map((x) => ({ questionId: x.slice(0, 36), optionId: x.slice(37) }))),
    ),
});
export type Filters = z.infer<typeof filtersSchema>;

export interface DatasetResponse {
  id: string;
  channel: 'telegram' | 'web';
  source: string | null;
  lang: string;
  status: 'in_progress' | 'completed' | 'dropped';
  flags: string[];
  excluded: boolean;
  startedAt: Date;
  completedAt: Date | null;
  /** question row id the respondent stopped at (in progress only) */
  currentQuestion: string | null;
}

export interface Dataset {
  survey: { id: string; title: string; slug: string; languages: string[]; settings: { kAnonymity?: number; expectedMinutes?: number } };
  /** Questions of the latest published version; answers of every version are mapped onto them by key. */
  questions: Question[];
  responses: DatasetResponse[];
  /** response id -> question key -> answer */
  answers: Map<string, Map<string, AnswerValue>>;
  /** question row id (any version) -> question key */
  rowKeys: Map<string, string>;
  /** Groups smaller than this are hidden in aggregates. */
  k: number;
}

export const DEFAULT_K = 5;

export const pick = (t: LocalizedText | undefined, lang: string): string | undefined =>
  t ? ((t as Record<string, string>)[lang] ?? Object.values(t)[0]) : undefined;

export const durationSeconds = (r: DatasetResponse) =>
  r.completedAt ? (r.completedAt.getTime() - r.startedAt.getTime()) / 1000 : null;
