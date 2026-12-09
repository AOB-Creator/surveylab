import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Api } from '../core/api';
import { I18n, type UiLang } from '../core/i18n';
import { LANG_NAMES, type Lang } from '../core/models';
import { Note } from '../shared/note';

interface Info {
  title: string;
  languages: Lang[];
  consentText: Partial<Record<Lang, string>>;
  web: boolean;
}

interface Rendered {
  id: string;
  type: 'single' | 'dropdown' | 'multi' | 'scale' | 'number' | 'text' | 'date';
  required: boolean;
  text: string;
  help?: string;
  options?: { id: string; label: string }[];
  min?: number | string;
  max?: number | string;
  minLabel?: string;
  maxLabel?: string;
  integer?: boolean;
  maxLength?: number;
  multiline?: boolean;
  maxSelected?: number;
}

interface AnswerValue {
  optionIds?: string[];
  num?: number;
  text?: string;
}

type State =
  | { kind: 'question'; question: Rendered; progress: { index: number; total: number }; canGoBack: boolean; answer: AnswerValue | null; lang?: string }
  | { kind: 'completed' | 'already_completed'; lang?: string };

/** A random token kept in this browser; the server stores only its HMAC. */
function tokenFor(slug: string): { token: string; isNew: boolean } {
  const key = `sl_t_${slug}`;
  const saved = localStorage.getItem(key);
  if (saved && /^[A-Za-z0-9_-]{32,128}$/.test(saved)) return { token: saved, isNew: false };
  const bytes = crypto.getRandomValues(new Uint8Array(36));
  const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  localStorage.setItem(key, token);
  return { token, isNew: true };
}

@Component({
  selector: 'app-form',
  imports: [FormsModule, MatButtonModule, MatIconModule, Note],
  styles: `
    :host { display: block; min-height: 100vh; background: var(--sl-bg); }
    .wrap { max-width: 640px; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
    h1 { font-size: 1.3rem; margin: 0.5rem 0 1rem; }
    .q-text { font-size: 1.1rem; font-weight: 600; margin: 1rem 0 0.25rem; white-space: pre-line; }
    .help { color: var(--sl-muted); font-size: 0.9rem; margin-bottom: 0.75rem; white-space: pre-line; }
    .choice { display: flex; align-items: center; gap: 0.6rem; padding: 0.65rem 0.75rem; border: 1px solid var(--sl-border); border-radius: 8px; margin-bottom: 0.5rem; background: #fff; cursor: pointer; }
    .choice.on { border-color: var(--sl-primary); background: #eef4ff; }
    .choice input { width: 1.1rem; height: 1.1rem; accent-color: var(--sl-primary); }
    .bar { height: 6px; background: #e5e7eb; border-radius: 3px; overflow: hidden; }
    .bar > div { height: 100%; background: var(--sl-primary); transition: width 0.2s; }
    .big { font-size: 1rem; padding: 0.6rem 0.75rem; }
    .scale { display: flex; gap: 0.4rem; flex-wrap: wrap; }
    .scale button { min-width: 2.75rem; height: 2.75rem; border-radius: 8px; border: 1px solid var(--sl-border); background: #fff; font-size: 1rem; cursor: pointer; }
    .scale button.on { background: var(--sl-primary); color: #fff; border-color: var(--sl-primary); }
    .scale-labels { display: flex; justify-content: space-between; color: var(--sl-muted); font-size: 0.85rem; margin-top: 0.35rem; }
    .actions { display: flex; gap: 0.5rem; margin-top: 1.5rem; align-items: center; }
    .consent { white-space: pre-line; background: #fff; border: 1px solid var(--sl-border); border-radius: 8px; padding: 1rem; }
    .done { text-align: center; padding: 3rem 1rem; font-size: 1.1rem; }
    .done mat-icon { font-size: 3rem; width: 3rem; height: 3rem; color: #16a34a; display: block; margin: 0 auto 1rem; }
  `,
  template: `
    <div class="wrap">
      @switch (phase()) {
        @case ('loading') { <p class="muted">...</p> }
        @case ('unavailable') { <div class="done"><mat-icon style="color: var(--sl-muted)">lock</mat-icon>{{ t('form.notAvailable') }}</div> }
        @case ('intro') {
          @if (info(); as i) {
            <h1>{{ i.title }}</h1>
            @if (i.languages.length > 1) {
              <div class="field" style="margin-bottom: 1rem">
                <label>{{ t('form.chooseLang') }}</label>
                <div class="row">
                  @for (l of i.languages; track l) {
                    @if (lang() === l) { <button mat-flat-button (click)="lang.set(l)">{{ langNames[l] }}</button> } @else { <button mat-stroked-button (click)="lang.set(l)">{{ langNames[l] }}</button> }
                  }
                </div>
              </div>
            }
            <div class="consent">{{ i.consentText[lang()] }}</div>
            <p class="muted small">🔒 {{ t('form.anonymous') }}</p>
            <div class="actions"><button mat-flat-button class="start" (click)="start()" [disabled]="busy()">{{ t('form.start') }}<mat-icon iconPositionEnd>arrow_forward</mat-icon></button></div>
          }
        }
        @case ('question') {
          @if (state(); as s) {
            @if (s.kind === 'question') {
              <div class="bar" role="progressbar" [attr.aria-valuenow]="pct()" aria-valuemin="0" aria-valuemax="100"><div [style.width.%]="pct()"></div></div>
              <div class="muted small" style="margin-top: 0.4rem">{{ s.progress.index }} / {{ s.progress.total }}</div>
              <div class="q-text">{{ s.question.text }}@if (s.question.required) { <span style="color: #dc2626"> *</span> }</div>
              @if (s.question.help) { <div class="help">{{ s.question.help }}</div> } @else { <div class="help"></div> }

              @switch (s.question.type) {
                @case ('single') {
                  @for (o of s.question.options; track o.id) {
                    <label class="choice" [class.on]="single === o.id">
                      <input type="radio" name="single" [value]="o.id" [(ngModel)]="single" />
                      <span>{{ o.label }}</span>
                    </label>
                  }
                }
                @case ('dropdown') {
                  <select class="inp big w-full" [(ngModel)]="single">
                    <option [ngValue]="null">—</option>
                    @for (o of s.question.options; track o.id) { <option [value]="o.id">{{ o.label }}</option> }
                  </select>
                }
                @case ('multi') {
                  @if (s.question.maxSelected) { <div class="muted small" style="margin-bottom: 0.5rem">{{ t('form.selectUpTo', { n: s.question.maxSelected }) }}</div> }
                  @for (o of s.question.options; track o.id) {
                    <label class="choice" [class.on]="multi.includes(o.id)">
                      <input type="checkbox" [checked]="multi.includes(o.id)" (change)="toggleMulti(o.id)" />
                      <span>{{ o.label }}</span>
                    </label>
                  }
                }
                @case ('scale') {
                  <div class="scale">
                    @for (v of scalePoints(); track v) {
                      <button type="button" [class.on]="num === v" (click)="num = v">{{ v }}</button>
                    }
                  </div>
                  <div class="scale-labels"><span>{{ s.question.minLabel }}</span><span>{{ s.question.maxLabel }}</span></div>
                }
                @case ('number') {
                  <input class="inp big" type="number" inputmode="decimal" [(ngModel)]="num" [min]="s.question.min ?? null" [max]="s.question.max ?? null"
                    [step]="s.question.integer ? 1 : 'any'" class="w-full" />
                }
                @case ('text') {
                  @if (s.question.multiline) {
                    <textarea class="inp big" rows="4" [(ngModel)]="text" [maxlength]="s.question.maxLength ?? 2000" class="w-full"></textarea>
                  } @else {
                    <input class="inp big" [(ngModel)]="text" [maxlength]="s.question.maxLength ?? 2000" class="w-full" />
                  }
                }
                @case ('date') {
                  <input class="inp big" type="date" [(ngModel)]="text" [min]="s.question.min ?? ''" [max]="s.question.max ?? ''" />
                }
              }

              @if (error()) { <app-note kind="error">{{ error() }}</app-note> }

              <div class="actions">
                @if (s.canGoBack) { <button mat-button (click)="back()" [disabled]="busy()"><mat-icon>arrow_back</mat-icon>{{ t('common.back') }}</button> }
                <span class="spacer"></span>
                @if (!s.question.required) { <button mat-button (click)="submit(true)" [disabled]="busy()">{{ t('form.skip') }}</button> }
                <button mat-flat-button class="next" (click)="submit(false)" [disabled]="busy()">{{ t('common.next') }}<mat-icon iconPositionEnd>arrow_forward</mat-icon></button>
              </div>
            }
          }
        }
        @case ('done') {
          <div class="done"><mat-icon>check_circle</mat-icon>{{ t(state()?.kind === 'already_completed' ? 'form.already' : 'form.thanks') }}</div>
        }
      }
    </div>
  `,
})
export class FormPage implements OnInit {
  private readonly api = inject(Api);
  private readonly i18n = inject(I18n);
  readonly slug = input.required<string>();
  readonly src = input<string>();

  protected readonly langNames = LANG_NAMES;
  protected readonly info = signal<Info | null>(null);
  protected readonly lang = signal<Lang>('uz');
  protected readonly phase = signal<'loading' | 'unavailable' | 'intro' | 'question' | 'done'>('loading');
  protected readonly state = signal<State | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private token = '';

  single: string | null = null;
  multi: string[] = [];
  num: number | null = null;
  text = '';

  protected readonly pct = computed(() => {
    const s = this.state();
    return s?.kind === 'question' ? Math.round(((s.progress.index - 1) / s.progress.total) * 100) : 0;
  });

  t(key: string, params?: Record<string, string | number>) {
    return this.i18n.t(key, params, this.lang() as UiLang);
  }

  async ngOnInit() {
    try {
      const info = await this.api.get<Info>(`/public/s/${this.slug()}`);
      if (!info.web) return this.phase.set('unavailable');
      this.info.set(info);
      const ui = this.i18n.lang();
      this.lang.set(info.languages.includes(ui as Lang) ? (ui as Lang) : info.languages[0]);
    } catch {
      return this.phase.set('unavailable');
    }
    const { token, isNew } = tokenFor(this.slug());
    this.token = token;
    if (!isNew) {
      try {
        this.show(await this.api.post<State>(`/public/s/${this.slug()}/current`, { token }));
        return;
      } catch {
        // not started yet: show the consent screen
      }
    }
    this.phase.set('intro');
  }

  private show(s: State) {
    this.state.set(s);
    if (s.lang && this.info()?.languages.includes(s.lang as Lang)) this.lang.set(s.lang as Lang);
    if (s.kind !== 'question') return this.phase.set('done');
    const a = s.answer;
    this.single = a?.optionIds?.[0] ?? null;
    this.multi = a?.optionIds ? [...a.optionIds] : [];
    this.num = a?.num ?? null;
    this.text = a?.text ?? '';
    this.error.set('');
    this.phase.set('question');
    window.scrollTo({ top: 0 });
  }

  toggleMulti(id: string) {
    this.multi = this.multi.includes(id) ? this.multi.filter((x) => x !== id) : [...this.multi, id];
  }

  scalePoints() {
    const s = this.state();
    if (s?.kind !== 'question') return [];
    const min = Number(s.question.min ?? 1);
    const max = Number(s.question.max ?? 5);
    return Array.from({ length: max - min + 1 }, (_, i) => min + i);
  }

  private async call(path: string, body: object) {
    this.busy.set(true);
    try {
      this.show(await this.api.post<State>(`/public/s/${this.slug()}/${path}`, { token: this.token, ...body }));
    } catch (e) {
      const err = e as HttpErrorResponse;
      if (err.status === 404) this.phase.set('unavailable');
      else this.error.set(this.t(err.status === 429 ? 'err.too_many_requests' : 'form.answerError'));
    } finally {
      this.busy.set(false);
    }
  }

  start() {
    const src = this.src()?.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
    return this.call('start', { lang: this.lang(), source: src || undefined });
  }

  back() {
    return this.call('back', {});
  }

  submit(skip: boolean) {
    const s = this.state();
    if (s?.kind !== 'question') return;
    const q = s.question;
    let value: AnswerValue | null = null;
    if (!skip) {
      if (q.type === 'single' || q.type === 'dropdown') value = this.single ? { optionIds: [this.single] } : null;
      else if (q.type === 'multi') value = this.multi.length ? { optionIds: this.multi } : null;
      else if (q.type === 'scale' || q.type === 'number') value = this.num === null || (this.num as unknown) === '' ? null : { num: Number(this.num) };
      else value = this.text.trim() ? { text: this.text.trim() } : null;
      if (!value && q.required) {
        this.error.set(this.t('form.answerError'));
        return;
      }
    }
    return this.call('answer', { questionId: q.id, value });
  }
}
