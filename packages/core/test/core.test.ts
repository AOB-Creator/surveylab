import { describe, expect, it } from 'vitest';
import {
  evaluateCondition,
  nextQuestion,
  questionSchema,
  validateAnswer,
  validateSurveyLogic,
  visibleQuestions,
  type AnswerValue,
  type Question,
} from '../src';

const opts = (...codes: string[]) => codes.map((c) => ({ id: c, code: c, label: { uz: c } }));

const questions: Question[] = [
  questionSchema.parse({ id: 'q1', code: 'has_loan', type: 'single', text: { uz: 'Kreditingiz bormi?' }, options: opts('yes', 'no') }),
  questionSchema.parse({
    id: 'q2',
    code: 'loan_count',
    type: 'number',
    integer: true,
    min: 1,
    max: 20,
    text: { uz: 'Nechta?' },
    showIf: { questionId: 'q1', op: 'includes', value: 'yes' },
  }),
  questionSchema.parse({ id: 'q3', code: 'satisfaction', type: 'scale', min: 1, max: 5, text: { uz: 'Baho', ru: 'Оценка' } }),
  questionSchema.parse({
    id: 'q4',
    code: 'why_low',
    type: 'text',
    required: false,
    text: { uz: 'Nega?' },
    showIf: { all: [{ questionId: 'q3', op: 'lte', value: 2 }, { not: { questionId: 'q1', op: 'notAnswered' } }] },
  }),
];

const answers = (entries: [string, AnswerValue | null][]) => new Map(entries);

describe('questionSchema', () => {
  it('applies defaults and rejects bad definitions', () => {
    expect(questions[0].required).toBe(true);
    expect(() => questionSchema.parse({ id: 'x', code: '1bad', type: 'text', text: { uz: 'a' } })).toThrow();
    expect(() => questionSchema.parse({ id: 'x', code: 'ok', type: 'text', text: {} })).toThrow();
    expect(() => questionSchema.parse({ id: 'x', code: 's', type: 'scale', min: 5, max: 1, text: { uz: 'a' } })).toThrow();
    expect(() =>
      questionSchema.parse({ id: 'x', code: 'c', type: 'single', text: { uz: 'a' }, options: [...opts('a'), ...opts('a')] }),
    ).toThrow(/duplicate/);
    expect(() => questionSchema.parse({ id: 'x', code: 'c', type: 'text', text: { kaa: 'Soraw' } })).not.toThrow();
  });
});

describe('validateAnswer', () => {
  it('checks choice answers', () => {
    expect(validateAnswer(questions[0], { optionIds: ['yes'] })).toEqual({ ok: true, value: { optionIds: ['yes'] } });
    expect(validateAnswer(questions[0], { optionIds: ['maybe'] })).toEqual({ ok: false, error: 'unknown_option' });
    expect(validateAnswer(questions[0], { optionIds: ['yes', 'no'] })).toEqual({ ok: false, error: 'wrong_shape' });
    expect(validateAnswer(questions[0], null)).toEqual({ ok: false, error: 'required' });
  });

  it('orders and limits multi answers', () => {
    const q = questionSchema.parse({ id: 'm', code: 'm', type: 'multi', maxSelected: 2, text: { uz: 'a' }, options: opts('a', 'b', 'c') });
    expect(validateAnswer(q, { optionIds: ['c', 'a', 'c'] })).toEqual({ ok: true, value: { optionIds: ['a', 'c'] } });
    expect(validateAnswer(q, { optionIds: ['a', 'b', 'c'] })).toEqual({ ok: false, error: 'too_many' });
  });

  it('checks numbers, scales, text and dates', () => {
    expect(validateAnswer(questions[1], { num: 2.5 })).toEqual({ ok: false, error: 'not_integer' });
    expect(validateAnswer(questions[1], { num: 30 })).toEqual({ ok: false, error: 'out_of_range' });
    expect(validateAnswer(questions[2], { num: 6 })).toEqual({ ok: false, error: 'out_of_range' });
    expect(validateAnswer(questions[3], { text: '   ' })).toEqual({ ok: true, value: null });
    expect(validateAnswer(questions[3], { text: ' qimmat ' })).toEqual({ ok: true, value: { text: 'qimmat' } });
    const d = questionSchema.parse({ id: 'd', code: 'd', type: 'date', min: '2020-01-01', text: { uz: 'a' } });
    expect(validateAnswer(d, { text: '2023-02-30' })).toEqual({ ok: false, error: 'bad_date' });
    expect(validateAnswer(d, { text: '2019-12-31' })).toEqual({ ok: false, error: 'out_of_range' });
    expect(validateAnswer(d, { text: '2024-02-29' }).ok).toBe(true);
  });
});

describe('skip logic', () => {
  it('evaluates nested conditions', () => {
    const a = answers([['q1', { optionIds: ['no'] }], ['q3', { num: 2 }]]);
    expect(evaluateCondition(questions[3].showIf!, a)).toBe(true);
    expect(evaluateCondition({ questionId: 'q3', op: 'gt', value: 2 }, a)).toBe(false);
    expect(evaluateCondition({ questionId: 'q9', op: 'gt', value: 0 }, a)).toBe(false);
  });

  it('walks to the next visible question', () => {
    const no = answers([['q1', { optionIds: ['no'] }]]);
    expect(nextQuestion(questions, no, null)?.id).toBe('q1');
    expect(nextQuestion(questions, no, 'q1')?.id).toBe('q3');
    expect(nextQuestion(questions, answers([['q1', { optionIds: ['yes'] }]]), 'q1')?.id).toBe('q2');
    const happy = answers([['q1', { optionIds: ['no'] }], ['q3', { num: 5 }]]);
    expect(nextQuestion(questions, happy, 'q3')).toBeNull();
    expect(visibleQuestions(questions, happy).map((q) => q.id)).toEqual(['q1', 'q3']);
  });

  it('validates survey logic', () => {
    expect(validateSurveyLogic(questions)).toEqual([]);
    const forward = questionSchema.parse({ ...questions[0], id: 'q0', code: 'first', showIf: { questionId: 'q3', op: 'answered' } });
    expect(validateSurveyLogic([forward, ...questions])[0]).toMatch(/not an earlier question/);
    const wrongOp = questionSchema.parse({ ...questions[1], showIf: { questionId: 'q1', op: 'gt', value: 1 } });
    expect(validateSurveyLogic([questions[0], wrongOp])[0]).toMatch(/needs a scale or number/);
  });
});
