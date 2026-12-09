import { isEmptyAnswer, type AnswerValue } from './answer';
import type { Condition, Question } from './question';

export type Answers = ReadonlyMap<string, AnswerValue | null>;

/** Evaluates a show-if condition against the answers given so far. */
export function evaluateCondition(c: Condition, answers: Answers): boolean {
  if ('all' in c) return c.all.every((x) => evaluateCondition(x, answers));
  if ('any' in c) return c.any.some((x) => evaluateCondition(x, answers));
  if ('not' in c) return !evaluateCondition(c.not, answers);

  const a = answers.get(c.questionId) ?? null;
  switch (c.op) {
    case 'answered':
      return !isEmptyAnswer(a);
    case 'notAnswered':
      return isEmptyAnswer(a);
    case 'includes':
      return !!a?.optionIds?.includes(c.value);
    case 'notIncludes':
      return !a?.optionIds?.includes(c.value);
    default: {
      const n = a?.num;
      if (typeof n !== 'number') return false; // an unanswered number never satisfies a comparison
      switch (c.op) {
        case 'eq':
          return n === c.value;
        case 'neq':
          return n !== c.value;
        case 'gt':
          return n > c.value;
        case 'gte':
          return n >= c.value;
        case 'lt':
          return n < c.value;
        case 'lte':
          return n <= c.value;
      }
    }
  }
}

export function isVisible(q: Question, answers: Answers): boolean {
  return !q.showIf || evaluateCondition(q.showIf, answers);
}

/**
 * The next question to show after `afterId` (or the first one when afterId is null),
 * skipping hidden questions. Returns null at the end of the survey.
 */
export function nextQuestion(questions: readonly Question[], answers: Answers, afterId: string | null): Question | null {
  let i = afterId === null ? 0 : questions.findIndex((q) => q.id === afterId) + 1;
  if (afterId !== null && i === 0) throw new Error(`unknown question ${afterId}`);
  for (; i < questions.length; i++) {
    if (isVisible(questions[i], answers)) return questions[i];
  }
  return null;
}

/** Visible questions, for progress ("7/18") and for completeness checks. */
export function visibleQuestions(questions: readonly Question[], answers: Answers): Question[] {
  return questions.filter((q) => isVisible(q, answers));
}

function referencedIds(c: Condition, out: string[] = []): string[] {
  if ('all' in c) c.all.forEach((x) => referencedIds(x, out));
  else if ('any' in c) c.any.forEach((x) => referencedIds(x, out));
  else if ('not' in c) referencedIds(c.not, out);
  else out.push(c.questionId);
  return out;
}

/**
 * Checks a whole survey: unique ids and codes, and that every condition refers only to
 * earlier questions (so logic can never loop) with values that fit their question type.
 */
export function validateSurveyLogic(questions: readonly Question[]): string[] {
  const errors: string[] = [];
  const seenIds = new Map<string, Question>();
  const seenCodes = new Set<string>();

  const checkLeaf = (q: Question, c: Condition) => {
    if ('all' in c) return c.all.forEach((x) => checkLeaf(q, x));
    if ('any' in c) return c.any.forEach((x) => checkLeaf(q, x));
    if ('not' in c) return checkLeaf(q, c.not);
    const target = seenIds.get(c.questionId);
    if (!target) {
      errors.push(`${q.code}: condition refers to ${c.questionId}, which is not an earlier question`);
      return;
    }
    if ((c.op === 'includes' || c.op === 'notIncludes')) {
      if (!('options' in target)) errors.push(`${q.code}: ${c.op} needs a choice question`);
      else if (!target.options.some((o) => o.id === c.value)) errors.push(`${q.code}: unknown option ${c.value}`);
    }
    if (['eq', 'neq', 'gt', 'gte', 'lt', 'lte'].includes(c.op) && target.type !== 'scale' && target.type !== 'number') {
      errors.push(`${q.code}: ${c.op} needs a scale or number question`);
    }
  };

  for (const q of questions) {
    if (seenIds.has(q.id)) errors.push(`duplicate question id ${q.id}`);
    if (seenCodes.has(q.code)) errors.push(`duplicate question code ${q.code}`);
    if (q.showIf) {
      if (referencedIds(q.showIf).includes(q.id)) errors.push(`${q.code}: condition refers to itself`);
      checkLeaf(q, q.showIf);
    }
    seenIds.set(q.id, q);
    seenCodes.add(q.code);
  }
  return errors;
}
