import { z } from 'zod';

/**
 * Interface and content languages: Uzbek, Russian, English, Karakalpak.
 * Karakalpak uses its ISO 639-3 code "kaa" ("kr" is Kanuri in ISO 639-1, which i18n libraries would misread).
 */
export const LANGUAGES = ['uz', 'ru', 'en', 'kaa'] as const;
export const languageSchema = z.enum(LANGUAGES);
export type Language = z.infer<typeof languageSchema>;

/** Text in one or more languages; at least one translation is required. */
export const localizedTextSchema = z
  .record(languageSchema, z.string().trim().min(1))
  .refine((t) => Object.keys(t).length > 0, { message: 'at least one language is required' });
export type LocalizedText = z.infer<typeof localizedTextSchema>;

/** A stable code used as the column name in exports (SPSS/R friendly). */
export const codeSchema = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/, 'code must start with a letter and use only letters, digits and _');

export const optionSchema = z.object({
  id: z.string().min(1),
  code: codeSchema,
  label: localizedTextSchema,
});
export type Option = z.infer<typeof optionSchema>;

/** Skip logic: a question is shown only when its condition holds. */
export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | {
      questionId: string;
      op: 'answered' | 'notAnswered';
    }
  | {
      questionId: string;
      op: 'includes' | 'notIncludes';
      /** option id */
      value: string;
    }
  | {
      questionId: string;
      op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte';
      value: number;
    };

export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(conditionSchema).min(1) }).strict(),
    z.object({ any: z.array(conditionSchema).min(1) }).strict(),
    z.object({ not: conditionSchema }).strict(),
    z.object({ questionId: z.string().min(1), op: z.enum(['answered', 'notAnswered']) }).strict(),
    z.object({ questionId: z.string().min(1), op: z.enum(['includes', 'notIncludes']), value: z.string().min(1) }).strict(),
    z
      .object({
        questionId: z.string().min(1),
        op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte']),
        value: z.number().finite(),
      })
      .strict(),
  ]),
);

const base = {
  id: z.string().min(1),
  code: codeSchema,
  section: z.string().optional(),
  required: z.boolean().default(true),
  text: localizedTextSchema,
  help: localizedTextSchema.optional(),
  showIf: conditionSchema.optional(),
};

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

export const singleQuestionSchema = z.object({
  ...base,
  type: z.literal('single'),
  options: z.array(optionSchema).min(2),
});

export const dropdownQuestionSchema = z.object({
  ...base,
  type: z.literal('dropdown'),
  options: z.array(optionSchema).min(2),
});

export const multiQuestionSchema = z.object({
  ...base,
  type: z.literal('multi'),
  options: z.array(optionSchema).min(2),
  minSelected: z.number().int().min(0).optional(),
  maxSelected: z.number().int().min(1).optional(),
});

export const scaleQuestionSchema = z.object({
  ...base,
  type: z.literal('scale'),
  min: z.number().int(),
  max: z.number().int(),
  minLabel: localizedTextSchema.optional(),
  maxLabel: localizedTextSchema.optional(),
});

export const numberQuestionSchema = z.object({
  ...base,
  type: z.literal('number'),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  integer: z.boolean().default(false),
});

export const textQuestionSchema = z.object({
  ...base,
  type: z.literal('text'),
  maxLength: z.number().int().min(1).max(10000).default(2000),
  multiline: z.boolean().default(false),
});

export const dateQuestionSchema = z.object({
  ...base,
  type: z.literal('date'),
  min: isoDate.optional(),
  max: isoDate.optional(),
});

export const questionSchema = z
  .discriminatedUnion('type', [
    singleQuestionSchema,
    dropdownQuestionSchema,
    multiQuestionSchema,
    scaleQuestionSchema,
    numberQuestionSchema,
    textQuestionSchema,
    dateQuestionSchema,
  ])
  .superRefine((q, ctx) => {
    if ('options' in q) {
      const ids = new Set<string>();
      const codes = new Set<string>();
      for (const o of q.options) {
        if (ids.has(o.id)) ctx.addIssue({ code: 'custom', message: `duplicate option id ${o.id}` });
        if (codes.has(o.code)) ctx.addIssue({ code: 'custom', message: `duplicate option code ${o.code}` });
        ids.add(o.id);
        codes.add(o.code);
      }
    }
    if (q.type === 'scale' && !(q.max > q.min && q.max - q.min <= 10)) {
      ctx.addIssue({ code: 'custom', message: 'scale needs min < max and at most 11 points' });
    }
    if ((q.type === 'number' || q.type === 'date') && q.min !== undefined && q.max !== undefined && q.min > q.max) {
      ctx.addIssue({ code: 'custom', message: 'min must not exceed max' });
    }
    if (q.type === 'multi' && q.minSelected !== undefined && q.maxSelected !== undefined && q.minSelected > q.maxSelected) {
      ctx.addIssue({ code: 'custom', message: 'minSelected must not exceed maxSelected' });
    }
  });

export type Question = z.infer<typeof questionSchema>;
export type QuestionType = Question['type'];
export const QUESTION_TYPES: QuestionType[] = ['single', 'dropdown', 'multi', 'scale', 'number', 'text', 'date'];

/** Types whose answers are categories; usable as crosstab rows/columns. */
export const CATEGORICAL_TYPES: QuestionType[] = ['single', 'dropdown', 'multi', 'scale'];
/** Types whose answers are numbers; usable for mean/median/correlation. */
export const NUMERIC_TYPES: QuestionType[] = ['scale', 'number'];
