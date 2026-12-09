import { describe, expect, it } from 'vitest';
import { chiSquare, looksLikeGibberish, mean, median, qualityFlags, quantile, questionSchema, sd, spearman, type AnswerValue, type Question } from '../src';

describe('descriptive statistics', () => {
  it('computes mean, sd and quantiles', () => {
    const xs = [2, 4, 4, 4, 5, 5, 7, 9];
    expect(mean(xs)).toBe(5);
    expect(sd(xs)).toBeCloseTo(2.138, 3);
    expect(median(xs)).toBe(4.5);
    expect(quantile(xs, 0.25)).toBe(4);
    expect(mean([])).toBeNull();
  });
});

describe('chi-square', () => {
  it('matches textbook values', () => {
    const r = chiSquare([
      [10, 20],
      [20, 10],
    ])!;
    expect(r.chi2).toBeCloseTo(6.667, 3);
    expect(r.df).toBe(1);
    expect(r.p).toBeCloseTo(0.00982, 4);
    expect(r.cramersV).toBeCloseTo(0.3333, 4);
    // the 5% critical value for df = 3
    const r3 = chiSquare([
      [30, 20, 25, 25],
      [20, 30, 25, 25],
    ])!;
    expect(r3.df).toBe(3);
    expect(r3.p).toBeGreaterThan(0.05);
  });

  it('ignores empty rows and columns and refuses a 1-row table', () => {
    expect(chiSquare([[5, 0, 5], [0, 0, 0], [5, 0, 5]])!.df).toBe(1);
    expect(chiSquare([[1, 2, 3]])).toBeNull();
  });
});

describe('spearman', () => {
  it('handles ranks and ties', () => {
    const r = spearman([1, 2, 3, 4, 5], [2, 1, 4, 3, 5])!;
    expect(r.rho).toBeCloseTo(0.8, 6);
    expect(r.p).toBeCloseTo(0.104, 2);
    expect(spearman([1, 2, 3, 4], [10, 20, 30, 40])!.rho).toBeCloseTo(1, 9);
    expect(spearman([1, 1, 1], [1, 2, 3])).toBeNull();
  });
});

describe('quality flags', () => {
  const scale = (id: string): Question =>
    questionSchema.parse({ id, code: id, type: 'scale', min: 1, max: 5, text: { uz: id } });
  const qs = [scale('s1'), scale('s2'), scale('s3'), scale('s4'), questionSchema.parse({ id: 't', code: 't', type: 'text', required: false, text: { uz: 't' } })];

  it('flags speeders, straight-lining and gibberish', () => {
    const same = new Map<string, AnswerValue>(['s1', 's2', 's3', 's4'].map((id) => [id, { num: 3 }]));
    expect(qualityFlags(qs, same, 30, 600)).toEqual(['speeder', 'straight_lining']);
    const varied = new Map<string, AnswerValue>([...same, ['s4', { num: 4 }], ['t', { text: 'asdfasdf' }]]);
    expect(qualityFlags(qs, varied, 500, 600)).toEqual(['gibberish']);
    expect(qualityFlags(qs, varied, 30, null)).toEqual(['gibberish']);
  });

  it('accepts real text in Uzbek and Russian', () => {
    for (const t of ["Oilamizda kredit yo'q, lekin jamg'arma bor", 'Копим на квартиру', 'ok', 'Toshkent 2024']) expect(looksLikeGibberish(t)).toBe(false);
    for (const t of ['aaaaaa', '!!!???', 'sdfghjkl', 'фывапролдж']) expect(looksLikeGibberish(t)).toBe(true);
  });
});
