import { questionSchema, type Question } from '@surveylab/core';
import { fromQuestion, toQuestion } from './builder.tab';

const q = (x: object) => questionSchema.parse(x) as Question;

describe('builder conversion', () => {
  it('round-trips every question type through the editable shape', () => {
    const qs: Question[] = [
      q({ id: 'a', code: 'sex', type: 'single', text: { uz: 'Jins', ru: 'Пол' }, options: [{ id: 'm', code: 'm', label: { uz: 'E' } }, { id: 'f', code: 'f', label: { uz: 'A' } }] }),
      q({ id: 'b', code: 'src', type: 'multi', maxSelected: 2, text: { uz: 'M' }, options: [{ id: 'x', code: 'x', label: { uz: 'X' } }, { id: 'y', code: 'y', label: { uz: 'Y' } }], showIf: { questionId: 'a', op: 'includes', value: 'f' } }),
      q({ id: 'c', code: 'sat', type: 'scale', min: 1, max: 7, minLabel: { uz: 'yomon' }, text: { uz: 'Q' } }),
      q({ id: 'd', code: 'inc', type: 'number', integer: true, min: 0, text: { uz: 'D' }, showIf: { questionId: 'c', op: 'gte', value: 4 } }),
      q({ id: 'e', code: 'note', type: 'text', required: false, multiline: true, text: { uz: 'I' }, help: { uz: 'ixtiyoriy' } }),
      q({ id: 'g', code: 'when', type: 'date', min: '2020-01-01', text: { uz: 'S' }, showIf: { any: [{ questionId: 'a', op: 'answered' }] } }),
    ];
    for (const original of qs) {
      const back = questionSchema.parse(toQuestion(fromQuestion(original)));
      expect(back).toEqual(original);
    }
  });

  it('drops empty translations and keeps option codes trimmed', () => {
    const d = fromQuestion(q({ id: 'a', code: 'x', type: 'single', text: { uz: 'T' }, options: [{ id: '1', code: 'a', label: { uz: 'A' } }, { id: '2', code: 'b', label: { uz: 'B' } }] }));
    d.text['ru'] = '  ';
    d.options[0].code = ' a2 ';
    const out = toQuestion(d) as { text: object; options: { code: string }[] };
    expect(out.text).toEqual({ uz: 'T' });
    expect(out.options[0].code).toBe('a2');
  });
});
