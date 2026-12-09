import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Api } from '../core/api';
import { I18n, TPipe } from '../core/i18n';
import { LANG_NAMES, type Lang, type Question, type Survey } from '../core/models';
import { Notify } from '../core/notify';
import { Note } from '../shared/note';

type QType = Question['type'];
const TYPES: QType[] = ['single', 'dropdown', 'multi', 'scale', 'number', 'text', 'date'];
const CHOICE: QType[] = ['single', 'dropdown', 'multi'];

type Texts = Partial<Record<Lang, string>>;

interface DraftOption {
  id: string;
  code: string;
  label: Texts;
}

/** Simple show-if: one condition on an earlier question. Anything more complex is kept as-is. */
interface SimpleCondition {
  questionId: string;
  op: 'includes' | 'notIncludes' | 'answered' | 'notAnswered' | 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte';
  value?: string | number;
}

/** The builder's editable shape: every field of every type, texts may be empty while editing. */
interface DraftQuestion {
  id: string;
  code: string;
  type: QType;
  required: boolean;
  text: Texts;
  help: Texts;
  options: DraftOption[];
  min?: number | null;
  max?: number | null;
  minDate?: string;
  maxDate?: string;
  minLabel: Texts;
  maxLabel: Texts;
  integer: boolean;
  maxLength: number;
  multiline: boolean;
  minSelected?: number | null;
  maxSelected?: number | null;
  showIf: SimpleCondition | null;
  /** a condition with all/any/not, edited only through the JSON definition */
  complexShowIf?: unknown;
}

const uuid = () => crypto.randomUUID();

function cleanTexts(t: Texts): Texts | undefined {
  const out: Texts = {};
  for (const [k, v] of Object.entries(t)) if (v?.trim()) out[k as Lang] = v.trim();
  return Object.keys(out).length ? out : undefined;
}

export function fromQuestion(q: Question): DraftQuestion {
  const d: DraftQuestion = {
    id: q.id,
    code: q.code,
    type: q.type,
    required: q.required,
    text: { ...q.text },
    help: { ...(q.help ?? {}) },
    options: 'options' in q ? q.options.map((o) => ({ id: o.id, code: o.code, label: { ...o.label } })) : [],
    minLabel: q.type === 'scale' ? { ...(q.minLabel ?? {}) } : {},
    maxLabel: q.type === 'scale' ? { ...(q.maxLabel ?? {}) } : {},
    integer: q.type === 'number' ? q.integer : false,
    maxLength: q.type === 'text' ? q.maxLength : 2000,
    multiline: q.type === 'text' ? q.multiline : false,
    showIf: null,
  };
  if (q.type === 'scale' || q.type === 'number') {
    d.min = q.min ?? null;
    d.max = q.max ?? null;
  }
  if (q.type === 'date') {
    d.minDate = q.min;
    d.maxDate = q.max;
  }
  if (q.type === 'multi') {
    d.minSelected = q.minSelected ?? null;
    d.maxSelected = q.maxSelected ?? null;
  }
  if (q.showIf) {
    if ('questionId' in q.showIf) d.showIf = { ...(q.showIf as SimpleCondition) };
    else d.complexShowIf = q.showIf;
  }
  return d;
}

export function toQuestion(d: DraftQuestion): Record<string, unknown> {
  const q: Record<string, unknown> = { id: d.id, code: d.code.trim(), type: d.type, required: d.required, text: cleanTexts(d.text) ?? {} };
  const help = cleanTexts(d.help);
  if (help) q['help'] = help;
  if (CHOICE.includes(d.type)) q['options'] = d.options.map((o) => ({ id: o.id, code: o.code.trim(), label: cleanTexts(o.label) ?? {} }));
  const num = (v: number | null | undefined) => (typeof v === 'number' ? v : undefined);
  switch (d.type) {
    case 'multi':
      q['minSelected'] = num(d.minSelected);
      q['maxSelected'] = num(d.maxSelected);
      break;
    case 'scale':
      q['min'] = num(d.min) ?? 1;
      q['max'] = num(d.max) ?? 5;
      q['minLabel'] = cleanTexts(d.minLabel);
      q['maxLabel'] = cleanTexts(d.maxLabel);
      break;
    case 'number':
      q['min'] = num(d.min);
      q['max'] = num(d.max);
      q['integer'] = d.integer;
      break;
    case 'text':
      q['maxLength'] = d.maxLength;
      q['multiline'] = d.multiline;
      break;
    case 'date':
      q['min'] = d.minDate || undefined;
      q['max'] = d.maxDate || undefined;
      break;
  }
  if (d.complexShowIf) q['showIf'] = d.complexShowIf;
  else if (d.showIf?.questionId) {
    const c = d.showIf;
    q['showIf'] =
      c.op === 'answered' || c.op === 'notAnswered'
        ? { questionId: c.questionId, op: c.op }
        : c.op === 'includes' || c.op === 'notIncludes'
          ? { questionId: c.questionId, op: c.op, value: String(c.value ?? '') }
          : { questionId: c.questionId, op: c.op, value: Number(c.value ?? 0) };
  }
  return JSON.parse(JSON.stringify(q)); // drops undefined
}

@Component({
  selector: 'app-builder-tab',
  imports: [FormsModule, MatButtonModule, MatIconModule, Note, TPipe],
  styles: `
    .q { border: 1px solid var(--sl-border); border-radius: var(--sl-radius); background: #fff; padding: 1rem; margin-bottom: 0.75rem; }
    .q-head { display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; margin-bottom: 0.75rem; }
    .num { font-weight: 700; color: var(--sl-muted); min-width: 1.6rem; }
    .lang-row { display: grid; grid-template-columns: 6.5rem 1fr; gap: 0.5rem; align-items: center; margin-bottom: 0.35rem; }
    .lang-row span { font-size: 0.8rem; color: var(--sl-muted); }
    .opt { display: grid; grid-template-columns: 7rem 1fr auto; gap: 0.5rem; align-items: start; margin-bottom: 0.5rem; padding-bottom: 0.5rem; border-bottom: 1px dashed var(--sl-border); }
    .sub { margin-top: 0.75rem; }
    .sub > label { font-size: 0.85rem; color: var(--sl-muted); display: block; margin-bottom: 0.35rem; }
    .sticky { position: sticky; bottom: 0; background: var(--sl-bg); padding: 0.75rem 0; display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; }
    .code { width: 9rem; }
  `,
  template: `
    @if (survey().liveVersion) { <app-note kind="info">{{ 'builder.draftNote' | t }}</app-note> }
    @if (!questions().length && !loading()) { <p class="muted">{{ 'builder.empty' | t }}</p> }

    @for (q of questions(); track q.id; let i = $index) {
      <div class="q">
        <div class="q-head">
          <span class="num">{{ i + 1 }}.</span>
          <input class="inp code" [(ngModel)]="q.code" (ngModelChange)="touch()" [attr.aria-label]="'builder.code' | t" [title]="'builder.code' | t" />
          <select class="inp" [(ngModel)]="q.type" (ngModelChange)="changeType(q)" [attr.aria-label]="'builder.type' | t">
            @for (o of typeOptions(); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
          </select>
          <label class="check"><input type="checkbox" [(ngModel)]="q.required" (ngModelChange)="touch()" />{{ 'builder.required' | t }}</label>
          <span class="spacer"></span>
          <button mat-icon-button [disabled]="i === 0" (click)="move(i, -1)" aria-label="Up"><mat-icon>arrow_upward</mat-icon></button>
          <button mat-icon-button [disabled]="i === questions().length - 1" (click)="move(i, 1)" aria-label="Down"><mat-icon>arrow_downward</mat-icon></button>
          <button mat-icon-button (click)="remove(i)" [attr.aria-label]="'common.delete' | t"><mat-icon>delete</mat-icon></button>
        </div>

        @for (l of langs(); track l) {
          <div class="lang-row">
            <span>{{ 'builder.text' | t }} · {{ l }}</span>
            <input class="inp" [(ngModel)]="q.text[l]" (ngModelChange)="touch()" />
          </div>
        }
        @for (l of langs(); track l) {
          <div class="lang-row">
            <span>{{ 'builder.help' | t }} · {{ l }}</span>
            <input class="inp" [(ngModel)]="q.help[l]" (ngModelChange)="touch()" />
          </div>
        }

        @if (isChoice(q)) {
          <div class="sub">
            <label>{{ 'builder.options' | t }}</label>
            @for (o of q.options; track o.id; let j = $index) {
              <div class="opt">
                <input class="inp" [(ngModel)]="o.code" (ngModelChange)="touch()" [title]="'builder.code' | t" />
                <div>
                  @for (l of langs(); track l) {
                    <div class="lang-row"><span>{{ l }}</span><input class="inp" [(ngModel)]="o.label[l]" (ngModelChange)="touch()" /></div>
                  }
                </div>
                <button mat-icon-button (click)="removeOption(q, j)" [attr.aria-label]="'common.delete' | t"><mat-icon>close</mat-icon></button>
              </div>
            }
            <button mat-button (click)="addOption(q)"><mat-icon>add</mat-icon>{{ 'builder.addOption' | t }}</button>
          </div>
        }
        @if (q.type === 'multi') {
          <div class="row sub">
            <div class="field"><label>{{ 'builder.minSelected' | t }}</label><input class="inp" type="number" min="0" [(ngModel)]="q.minSelected" (ngModelChange)="touch()" /></div>
            <div class="field"><label>{{ 'builder.maxSelected' | t }}</label><input class="inp" type="number" min="1" [(ngModel)]="q.maxSelected" (ngModelChange)="touch()" /></div>
          </div>
        }
        @if (q.type === 'scale' || q.type === 'number') {
          <div class="row sub">
            <div class="field"><label>{{ 'builder.min' | t }}</label><input class="inp" type="number" [step]="q.type === 'scale' ? 1 : 'any'" [(ngModel)]="q.min" (ngModelChange)="touch()" /></div>
            <div class="field"><label>{{ 'builder.max' | t }}</label><input class="inp" type="number" [step]="q.type === 'scale' ? 1 : 'any'" [(ngModel)]="q.max" (ngModelChange)="touch()" /></div>
            @if (q.type === 'number') {
              <label class="check"><input type="checkbox" [(ngModel)]="q.integer" (ngModelChange)="touch()" />{{ 'builder.integer' | t }}</label>
            }
          </div>
          @if (q.type === 'scale') {
            @for (l of langs(); track l) {
              <div class="lang-row"><span>{{ 'builder.minLabel' | t }} · {{ l }}</span><input class="inp" [(ngModel)]="q.minLabel[l]" (ngModelChange)="touch()" /></div>
              <div class="lang-row"><span>{{ 'builder.maxLabel' | t }} · {{ l }}</span><input class="inp" [(ngModel)]="q.maxLabel[l]" (ngModelChange)="touch()" /></div>
            }
          }
        }
        @if (q.type === 'text') {
          <div class="row sub">
            <div class="field"><label>{{ 'builder.maxLength' | t }}</label><input class="inp" type="number" min="1" max="10000" [(ngModel)]="q.maxLength" (ngModelChange)="touch()" /></div>
            <label class="check"><input type="checkbox" [(ngModel)]="q.multiline" (ngModelChange)="touch()" />{{ 'builder.multiline' | t }}</label>
          </div>
        }
        @if (q.type === 'date') {
          <div class="row sub">
            <div class="field"><label>{{ 'builder.min' | t }}</label><input class="inp" type="date" [(ngModel)]="q.minDate" (ngModelChange)="touch()" /></div>
            <div class="field"><label>{{ 'builder.max' | t }}</label><input class="inp" type="date" [(ngModel)]="q.maxDate" (ngModelChange)="touch()" /></div>
          </div>
        }

        @if (i > 0) {
          <div class="sub">
            @if (q.complexShowIf) {
              <span class="muted small">{{ 'builder.showIf' | t }}: JSON</span>
            } @else {
              <label class="check"><input type="checkbox" class="show-if" [ngModel]="!!q.showIf" (ngModelChange)="toggleShowIf(q, i, $event)" />{{ 'builder.showIf' | t }}</label>
              @if (q.showIf; as c) {
                <div class="row" style="margin-top: 0.5rem">
                  <select class="inp sm cond-q" [(ngModel)]="c.questionId" (ngModelChange)="conditionTarget(q)" [attr.aria-label]="'builder.showIfQuestion' | t">
                    @for (o of earlier(i); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
                  </select>
                  <select class="inp sm cond-op" [(ngModel)]="c.op" (ngModelChange)="touch()" [attr.aria-label]="'builder.showIfOp' | t">
                    @for (o of opsFor(c.questionId); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
                  </select>
                  @if (c.op === 'includes' || c.op === 'notIncludes') {
                    <select class="inp sm cond-v" [(ngModel)]="c.value" (ngModelChange)="touch()" [attr.aria-label]="'builder.showIfValue' | t">
                      <option [ngValue]="undefined" disabled>{{ 'builder.showIfValue' | t }}</option>
                      @for (o of optionsOf(c.questionId); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
                    </select>
                  } @else if (c.op !== 'answered' && c.op !== 'notAnswered') {
                    <input class="inp sm" type="number" step="any" [(ngModel)]="c.value" (ngModelChange)="touch()" [attr.aria-label]="'builder.showIfValue' | t" />
                  }
                </div>
              }
            }
          </div>
        }
      </div>
    }

    <div class="row" style="margin: 0.5rem 0 1rem">
      <select class="inp new-type" [(ngModel)]="newType" [attr.aria-label]="'builder.type' | t">
        @for (o of typeOptions(); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
      </select>
      <button mat-stroked-button (click)="add()"><mat-icon>add</mat-icon>{{ 'builder.add' | t }}</button>
    </div>

    @if (errors().length) {
      <app-note kind="error">
        <ul style="margin: 0; padding-left: 1rem">
          @for (e of errors(); track $index) { <li>{{ e }}</li> }
        </ul>
      </app-note>
    }

    <div class="sticky">
      <button mat-stroked-button (click)="save()" [disabled]="!dirty() || saving()"><mat-icon>save</mat-icon>{{ 'builder.saveDraft' | t }}</button>
      <button mat-flat-button (click)="publish()" [disabled]="!questions().length || publishing()"><mat-icon>send</mat-icon>{{ 'builder.publish' | t }}</button>
      @if (dirty()) { <span class="muted small">{{ 'builder.unsaved' | t }}</span> }
    </div>
  `,
})
export class BuilderTab implements OnInit {
  private readonly api = inject(Api);
  private readonly i18n = inject(I18n);
  private readonly notify = inject(Notify);
  readonly survey = input.required<Survey>();
  readonly changed = output<void>();

  protected readonly questions = signal<DraftQuestion[]>([]);
  protected readonly loading = signal(true);
  protected readonly dirty = signal(false);
  protected readonly saving = signal(false);
  protected readonly publishing = signal(false);
  protected readonly errors = signal<string[]>([]);
  protected readonly langs = computed(() => this.survey().languages);
  protected readonly typeOptions = computed(() => {
    this.i18n.lang();
    return TYPES.map((t) => ({ value: t, label: this.i18n.t(`qtype.${t}`) }));
  });
  newType: QType = 'single';

  async ngOnInit() {
    try {
      const r = await this.api.get<{ questions: Question[] }>(`/surveys/${this.survey().id}/questions`);
      this.questions.set(r.questions.map(fromQuestion));
    } finally {
      this.loading.set(false);
    }
  }

  touch() {
    this.dirty.set(true);
    this.questions.update((q) => [...q]);
  }

  isChoice(q: DraftQuestion) {
    return CHOICE.includes(q.type);
  }

  private nextCode(prefix: string, taken: string[]) {
    let i = taken.length + 1;
    while (taken.includes(`${prefix}${i}`)) i++;
    return `${prefix}${i}`;
  }

  add() {
    const qs = this.questions();
    const d: DraftQuestion = {
      id: uuid(),
      code: this.nextCode('q', qs.map((q) => q.code)),
      type: this.newType,
      required: true,
      text: {},
      help: {},
      options: [],
      minLabel: {},
      maxLabel: {},
      integer: false,
      maxLength: 2000,
      multiline: false,
      showIf: null,
    };
    this.changeType(d, false);
    this.questions.set([...qs, d]);
    this.dirty.set(true);
  }

  changeType(q: DraftQuestion, touch = true) {
    if (CHOICE.includes(q.type) && q.options.length < 2) {
      while (q.options.length < 2) this.addOption(q, false);
    }
    if (q.type === 'scale') {
      q.min ??= 1;
      q.max ??= 5;
    }
    if (touch) this.touch();
  }

  addOption(q: DraftQuestion, touch = true) {
    q.options.push({ id: uuid(), code: this.nextCode('o', q.options.map((o) => o.code)), label: {} });
    if (touch) this.touch();
  }

  removeOption(q: DraftQuestion, j: number) {
    q.options.splice(j, 1);
    this.touch();
  }

  move(i: number, delta: number) {
    const qs = [...this.questions()];
    [qs[i], qs[i + delta]] = [qs[i + delta], qs[i]];
    this.questions.set(qs);
    this.dirty.set(true);
  }

  remove(i: number) {
    const qs = [...this.questions()];
    const [gone] = qs.splice(i, 1);
    for (const q of qs) if (q.showIf?.questionId === gone.id) q.showIf = null;
    this.questions.set(qs);
    this.dirty.set(true);
  }

  earlier(i: number) {
    return this.questions()
      .slice(0, i)
      .map((q, j) => ({ value: q.id, label: `${j + 1}. ${q.code}` }));
  }

  private find(id: string) {
    return this.questions().find((q) => q.id === id);
  }

  opsFor(questionId: string) {
    const q = this.find(questionId);
    const ops: SimpleCondition['op'][] = !q
      ? ['answered', 'notAnswered']
      : CHOICE.includes(q.type)
        ? ['includes', 'notIncludes', 'answered', 'notAnswered']
        : q.type === 'scale' || q.type === 'number'
          ? ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'answered', 'notAnswered']
          : ['answered', 'notAnswered'];
    return ops.map((op) => ({ value: op, label: this.i18n.t(`op.${op}`) }));
  }

  optionsOf(questionId: string) {
    const lang = this.i18n.lang();
    return (this.find(questionId)?.options ?? []).map((o) => ({ value: o.id, label: o.label[lang as Lang] || Object.values(o.label).find(Boolean) || o.code }));
  }

  toggleShowIf(q: DraftQuestion, i: number, on: boolean) {
    q.showIf = on ? { questionId: this.questions()[i - 1].id, op: 'answered' } : null;
    if (on) this.conditionTarget(q);
    this.touch();
  }

  conditionTarget(q: DraftQuestion) {
    if (!q.showIf) return;
    const ops = this.opsFor(q.showIf.questionId).map((o) => o.value);
    if (!ops.includes(q.showIf.op)) q.showIf.op = ops[0];
    q.showIf.value = undefined;
    this.touch();
  }

  async save(): Promise<boolean> {
    this.saving.set(true);
    this.errors.set([]);
    try {
      await this.api.put(`/surveys/${this.survey().id}/questions`, { questions: this.questions().map(toQuestion) });
      this.dirty.set(false);
      this.notify.ok(this.i18n.t('common.saved'));
      return true;
    } catch (e) {
      this.showErrors(e);
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  async publish() {
    if (this.dirty() && !(await this.save())) return;
    this.publishing.set(true);
    this.errors.set([]);
    try {
      await this.api.post(`/surveys/${this.survey().id}/publish`);
      this.notify.ok(this.i18n.t('builder.published'));
      this.changed.emit();
    } catch (e) {
      this.showErrors(e);
    } finally {
      this.publishing.set(false);
    }
  }

  private showErrors(e: unknown) {
    const body = (e as { error?: { error?: string; missing?: string[]; details?: string[]; issues?: { path: string; message: string }[] } }).error;
    const list = [this.i18n.error(e)];
    if (body?.missing) list.push(...body.missing.slice(0, 20));
    if (body?.details) list.push(...body.details.slice(0, 20));
    if (body?.issues) list.push(...body.issues.slice(0, 20).map((i) => this.describeIssue(i)));
    this.errors.set(list);
  }

  /** "questions.2.options.0.label" → "3 (q3) · options.0.label: message" */
  private describeIssue(i: { path: string; message: string }) {
    const m = i.path.match(/^questions\.(\d+)\.?(.*)$/);
    if (!m) return `${i.path}: ${i.message}`;
    const q = this.questions()[Number(m[1])];
    return `${Number(m[1]) + 1} (${q?.code ?? '?'})${m[2] ? ' · ' + m[2] : ''}: ${i.message}`;
  }

  protected readonly langNames = LANG_NAMES;
}
