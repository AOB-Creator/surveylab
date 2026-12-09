import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { EChartsCoreOption } from 'echarts/core';
import { NgxEchartsDirective } from 'ngx-echarts';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Api, download } from '../core/api';
import { I18n, LocPipe, TPipe } from '../core/i18n';
import { filterParams, LANG_NAMES, type Crosstab, type Filters, type FunnelStep, type QuestionStat, type Summary, type Survey } from '../core/models';
import { Notify } from '../core/notify';
import { Note } from '../shared/note';
import { barChart, columnChart, funnelChart, lineChart, pieChart } from './charts';

const CATEGORICAL = ['single', 'dropdown', 'multi', 'scale'];

@Component({
  selector: 'app-monitoring-tab',
  imports: [FormsModule, DecimalPipe, NgxEchartsDirective, MatButtonModule, MatIconModule, Note, TPipe, LocPipe],
  styles: `
    .filters { display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: flex-end; }
    .filters .field { min-width: 9rem; }
    .qcard h4 { margin: 0 0 0.25rem; font-size: 0.95rem; }
    .stats { display: flex; gap: 1rem; flex-wrap: wrap; font-size: 0.85rem; color: var(--sl-muted); margin-bottom: 0.5rem; }
    .stats b { color: #1f2937; }
    .samples { max-height: 220px; overflow: auto; margin: 0; padding-left: 1rem; font-size: 0.9rem; }
    .ct-wrap { overflow-x: auto; }
  `,
  template: `
    <div class="panel">
      <div class="filters">
        <div class="field">
          <label for="f-status">{{ 'mon.status' | t }}</label>
          <select class="inp sm" id="f-status" [(ngModel)]="filters.status">
            @for (o of statusOptions(); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
          </select>
        </div>
        <div class="field">
          <label for="f-channel">{{ 'mon.channel' | t }}</label>
          <select class="inp sm" id="f-channel" [(ngModel)]="filters.channel">
            <option [ngValue]="undefined">{{ 'common.all' | t }}</option>
            @for (o of channelOptions(); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
          </select>
        </div>
        <div class="field">
          <label for="f-source">{{ 'mon.source' | t }}</label>
          <select class="inp sm" id="f-source" [(ngModel)]="filters.source">
            <option [ngValue]="undefined">{{ 'common.all' | t }}</option>
            @for (o of sourceOptions(); track o) { <option [value]="o">{{ o }}</option> }
          </select>
        </div>
        @if (survey().languages.length > 1) {
          <div class="field">
            <label for="f-lang">{{ 'mon.lang' | t }}</label>
            <select class="inp sm" id="f-lang" [(ngModel)]="filters.lang">
              <option [ngValue]="undefined">{{ 'common.all' | t }}</option>
              @for (o of langOptions(); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
            </select>
          </div>
        }
        <div class="field"><label for="f-from">{{ 'mon.from' | t }}</label><input class="inp sm" id="f-from" type="date" [(ngModel)]="filters.from" /></div>
        <div class="field"><label for="f-to">{{ 'mon.to' | t }}</label><input class="inp sm" id="f-to" type="date" [(ngModel)]="filters.to" /></div>
        <label class="check"><input type="checkbox" [(ngModel)]="filters.includeExcluded" />{{ 'mon.includeExcluded' | t }}</label>
        <button mat-flat-button (click)="load()" [disabled]="loading()"><mat-icon>filter_alt</mat-icon>{{ 'mon.filters' | t }}</button>
      </div>
      @if (segmentQuestions().length) {
        <div class="row" style="margin-top: 0.75rem">
          <select class="inp sm" [(ngModel)]="segQ" (ngModelChange)="segO = null" aria-label="Segment question">
            <option [ngValue]="null">{{ 'mon.segment' | t }}</option>
            @for (o of segmentQuestions(); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
          </select>
          @if (segQ) {
            <select class="inp sm" [(ngModel)]="segO" aria-label="Segment option">
              <option [ngValue]="null">=</option>
              @for (o of segmentOptions(); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
            </select>
            <button mat-icon-button [disabled]="!segO" (click)="addSegment()" aria-label="Add"><mat-icon>add</mat-icon></button>
          }
          @for (f of filters.f ?? []; track f) {
            <span class="chip">{{ segmentLabel(f) }}<button type="button" (click)="removeSegment(f)" aria-label="Remove">×</button></span>
          }
        </div>
      }
    </div>

    @if (summary(); as s) {
      <div class="kpis">
        <div class="kpi"><div class="v">{{ s.started }}</div><div class="l">{{ 'mon.started' | t }}</div></div>
        <div class="kpi"><div class="v">{{ s.completed }}</div><div class="l">{{ 'mon.completed' | t }}</div></div>
        <div class="kpi"><div class="v">{{ s.completionRate }}%</div><div class="l">{{ 'mon.completionRate' | t }}</div></div>
        <div class="kpi"><div class="v">{{ duration(s.medianDurationSeconds) }}</div><div class="l">{{ 'mon.medianTime' | t }}</div></div>
        <div class="kpi"><div class="v">{{ s.flagged }}</div><div class="l">{{ 'mon.flagged' | t }}</div></div>
      </div>

      @if (!s.started) {
        <p class="muted">{{ 'mon.noData' | t }}</p>
      } @else {
        <div class="grid">
          <div class="panel"><h3>{{ 'mon.daily' | t }}</h3><div echarts [options]="dailyChart()" class="chart"></div></div>
          <div class="panel"><h3>{{ 'mon.bySource' | t }}</h3><div echarts [options]="sourceChart()" class="chart"></div></div>
        </div>
        @if (funnel().length) {
          <div class="panel"><h3>{{ 'mon.funnel' | t }}</h3><div echarts [options]="funnelChart()" class="chart"></div></div>
        }
      }
    }

    <div class="panel">
      <div class="row"><h3 style="margin: 0">{{ 'mon.export' | t }}</h3>
        <button mat-stroked-button (click)="export('csv')"><mat-icon>table_view</mat-icon>{{ 'mon.exportCsv' | t }}</button>
        <button mat-stroked-button (click)="export('sps')"><mat-icon>description</mat-icon>{{ 'mon.exportSps' | t }}</button>
        <button mat-stroked-button (click)="export('codebook')"><mat-icon>menu_book</mat-icon>{{ 'mon.exportCodebook' | t }}</button>
      </div>
    </div>

    @if (questions().length) {
      <h3>{{ 'mon.questions' | t }} <span class="muted small">(n = {{ n() }})</span></h3>
      <div class="grid">
        @for (q of questions(); track q.id) {
          <div class="panel qcard">
            <h4>{{ q.code }}. {{ q.text | loc }}</h4>
            <div class="stats">
              <span>n = <b>{{ q.n }}</b></span>
              @if (q.mean !== undefined && q.mean !== null) {
                <span>{{ 'mon.mean' | t }} <b>{{ q.mean | number: '1.0-2' }}</b></span>
                <span>{{ 'mon.median' | t }} <b>{{ q.median | number: '1.0-2' }}</b></span>
                <span>{{ 'mon.sd' | t }} <b>{{ q.sd | number: '1.0-2' }}</b></span>
              }
            </div>
            @if (q.suppressed) {
              <p class="muted small">{{ 'mon.suppressed' | t: { k: k() } }}</p>
            } @else {
              @switch (q.type) {
                @case ('text') {
                  <ol class="samples">@for (t of q.samples ?? []; track $index) { <li>{{ t }}</li> }</ol>
                }
                @default {
                  <div echarts [options]="questionChart(q)" class="chart small"></div>
                }
              }
            }
          </div>
        }
      </div>

      <div class="panel">
        <h3>{{ 'mon.crosstab' | t }}</h3>
        <div class="row">
          <select class="inp sm ct-row" [(ngModel)]="ctRow" [attr.aria-label]="'mon.rowQuestion' | t">
            <option [ngValue]="null">{{ 'mon.rowQuestion' | t }}</option>
            @for (o of crossQuestions(); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
          </select>
          <select class="inp sm ct-col" [(ngModel)]="ctCol" [attr.aria-label]="'mon.colQuestion' | t">
            <option [ngValue]="null">{{ 'mon.colQuestion' | t }}</option>
            @for (o of crossQuestions(); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
          </select>
          <button mat-flat-button [disabled]="!ctRow || !ctCol || ctRow === ctCol" (click)="buildCrosstab()">{{ 'mon.build' | t }}</button>
        </div>
        @if (crosstab(); as ct) {
          <div style="margin-top: 0.75rem">
            @if (ct.suppressed) {
              <p class="muted small">{{ 'mon.suppressed' | t: { k: ct.k } }}</p>
            } @else {
              @if (ct.cells) {
                <div class="ct-wrap">
                  <table class="simple">
                    <thead>
                      <tr>
                        <th>{{ ct.row.code }} \\ {{ ct.col.code }}</th>
                        @for (c of ct.cols; track c.id) { <th>{{ c.label | loc }}</th> }
                        <th>{{ 'mon.total' | t }}</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (r of ct.rows; track r.id; let i = $index) {
                        <tr>
                          <td>{{ r.label | loc }}</td>
                          @for (v of ct.cells[i]; track $index; let j = $index) {
                            <td>{{ v === null ? '<' + ct.k : v }} @if (ct.rowPct?.[i]?.[j] !== null && v) { <span class="muted small">({{ ct.rowPct![i][j] }}%)</span> }</td>
                          }
                          <td><b>{{ ct.rowTotals?.[i] ?? '<' + ct.k }}</b></td>
                        </tr>
                      }
                      <tr>
                        <td><b>{{ 'mon.total' | t }}</b></td>
                        @for (v of ct.colTotals; track $index) { <td><b>{{ v ?? '<' + ct.k }}</b></td> }
                        <td><b>{{ ct.n }}</b></td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              }
              <div class="stack" style="margin-top: 0.75rem">
                @if (ct.chiSquare; as x) {
                  <app-note [kind]="x.p < 0.05 ? 'success' : 'muted'">
                    {{ 'mon.chi2' | t }} χ² = {{ x.chi2 }}, df = {{ x.df }}, p = {{ x.p }}, Cramér's V = {{ x.cramersV }}.
                    {{ (x.p < 0.05 ? 'mon.significant' : 'mon.notSignificant') | t }}
                  </app-note>
                  @if (x.lowExpectedShare > 0.2) { <app-note kind="warn">{{ 'mon.lowExpected' | t }}</app-note> }
                }
                @if (ct.spearman; as r) {
                  <app-note [kind]="r.p < 0.05 ? 'success' : 'muted'">
                    Spearman ρ = {{ r.rho }}, p = {{ r.p }}, n = {{ r.n }}. {{ (r.p < 0.05 ? 'mon.significant' : 'mon.notSignificant') | t }}
                  </app-note>
                }
                @if (ct.multipleChoice) { <span class="muted small">{{ 'mon.multiNote' | t }}</span> }
              </div>
            }
          </div>
        }
      </div>
    }
  `,
})
export class MonitoringTab implements OnInit {
  private readonly api = inject(Api);
  private readonly i18n = inject(I18n);
  private readonly notify = inject(Notify);
  readonly survey = input.required<Survey>();

  filters: Filters = { status: 'completed', f: [] };
  protected readonly loading = signal(false);
  protected readonly summary = signal<Summary | null>(null);
  protected readonly funnel = signal<FunnelStep[]>([]);
  protected readonly questions = signal<QuestionStat[]>([]);
  protected readonly n = signal(0);
  protected readonly k = signal(5);
  protected readonly crosstab = signal<Crosstab | null>(null);
  ctRow: string | null = null;
  ctCol: string | null = null;
  segQ: string | null = null;
  segO: string | null = null;

  protected readonly statusOptions = computed(() => {
    this.i18n.lang();
    return [
      { value: 'completed', label: this.i18n.t('mon.completedOnly') },
      { value: 'all', label: this.i18n.t('common.all') },
    ];
  });
  protected readonly channelOptions = computed(() => {
    this.i18n.lang();
    return this.survey().channels.map((c) => ({ value: c, label: this.i18n.t(`channel.${c}`) }));
  });
  protected readonly langOptions = computed(() => this.survey().languages.map((l) => ({ value: l, label: LANG_NAMES[l] })));
  protected readonly sourceOptions = computed(() => (this.summary()?.bySource ?? []).map((s) => s.value).filter((v) => v !== '(none)'));

  async ngOnInit() {
    await this.load();
  }

  async load() {
    this.loading.set(true);
    const id = this.survey().id;
    const params = filterParams(this.filters);
    try {
      const [summary, funnel, qs] = await Promise.all([
        this.api.get<Summary>(`/surveys/${id}/analytics/summary`, params),
        this.api.get<{ steps: FunnelStep[] }>(`/surveys/${id}/analytics/funnel`, params),
        this.api.get<{ n: number; k: number; questions: QuestionStat[] }>(`/surveys/${id}/analytics/questions`, params),
      ]);
      this.summary.set(summary);
      this.funnel.set(funnel.steps);
      this.questions.set(qs.questions);
      this.n.set(qs.n);
      this.k.set(qs.k);
      if (this.ctRow && this.ctCol) await this.buildCrosstab();
    } catch (e) {
      this.notify.error(this.i18n.error(e));
    } finally {
      this.loading.set(false);
    }
  }

  duration(sec: number | null) {
    if (sec === null) return '—';
    const m = Math.floor(sec / 60);
    return m ? `${m}m ${Math.round(sec % 60)}s` : `${Math.round(sec)}s`;
  }

  protected readonly dailyChart = computed(() => {
    const d = this.summary()?.daily ?? [];
    this.i18n.lang();
    return lineChart(
      d.map((x) => x.date),
      [
        { name: this.i18n.t('mon.started'), data: d.map((x) => x.started) },
        { name: this.i18n.t('mon.completed'), data: d.map((x) => x.completed) },
      ],
    );
  });

  protected readonly sourceChart = computed(() => {
    const s = this.summary();
    if (!s) return {};
    const items = s.bySource.length > 1 ? s.bySource : s.byChannel.map((c) => ({ ...c, value: this.i18n.t(`channel.${c.value}`) }));
    return pieChart(items.map((x) => ({ name: x.value === '(none)' ? '—' : x.value, value: x.started })));
  });

  protected readonly funnelChart = computed(() => {
    const f = this.funnel();
    this.i18n.lang();
    return funnelChart(
      f.map((s) => s.code),
      f.map((s) => s.reached),
      f.map((s) => s.answered),
      f.map((s) => s.stoppedHere),
      [this.i18n.t('mon.reached'), this.i18n.t('mon.answered'), this.i18n.t('mon.stopped')],
    );
  });

  private loc(t: Partial<Record<string, string>> | string | undefined) {
    if (!t) return '';
    if (typeof t === 'string') return t;
    return t[this.i18n.lang()] ?? Object.values(t).find(Boolean) ?? '';
  }

  /** Charts are cached per question object so change detection does not rebuild them. */
  private readonly chartCache = new WeakMap<QuestionStat, EChartsCoreOption>();
  questionChart(q: QuestionStat): EChartsCoreOption {
    let c = this.chartCache.get(q);
    if (c) return c;
    if (q.options) c = barChart(q.options.map((o) => this.loc(o.label) || o.code), q.options.map((o) => o.count), { pct: q.options.map((o) => o.pct) });
    else if (q.distribution) c = columnChart(q.distribution.map((d) => String(d.value)), q.distribution.map((d) => d.count));
    else if (q.histogram) c = columnChart(q.histogram.map((h) => (h.from === h.to ? String(h.from) : `${h.from}–${h.to}`)), q.histogram.map((h) => h.count));
    else if (q.byMonth) c = columnChart(q.byMonth.map((m) => m.month), q.byMonth.map((m) => m.count));
    else c = {};
    this.chartCache.set(q, c);
    return c;
  }

  protected readonly crossQuestions = computed(() =>
    this.questions()
      .filter((q) => CATEGORICAL.includes(q.type) || q.type === 'number')
      .map((q) => ({ value: q.id, label: `${q.code}. ${this.loc(q.text)}`.slice(0, 80) })),
  );

  async buildCrosstab() {
    try {
      this.crosstab.set(
        await this.api.get<Crosstab>(`/surveys/${this.survey().id}/analytics/crosstab`, { ...filterParams(this.filters), row: this.ctRow!, col: this.ctCol! }),
      );
    } catch (e) {
      this.crosstab.set(null);
      this.notify.error(this.i18n.error(e));
    }
  }

  protected readonly segmentQuestions = computed(() =>
    this.questions()
      .filter((q) => q.options)
      .map((q) => ({ value: q.id, label: `${q.code}. ${this.loc(q.text)}`.slice(0, 60) })),
  );

  segmentOptions() {
    return (this.questions().find((q) => q.id === this.segQ)?.options ?? []).map((o) => ({ value: o.id, label: this.loc(o.label) || o.code }));
  }

  segmentLabel(f: string) {
    const [qid, oid] = f.split(':');
    const q = this.questions().find((x) => x.id === qid);
    const o = q?.options?.find((x) => x.id === oid);
    return `${q?.code ?? '?'} = ${o ? this.loc(o.label) || o.code : '?'}`;
  }

  addSegment() {
    const f = `${this.segQ}:${this.segO}`;
    if (!this.filters.f?.includes(f)) this.filters.f = [...(this.filters.f ?? []), f];
    this.segQ = this.segO = null;
    void this.load();
  }

  removeSegment(f: string) {
    this.filters.f = (this.filters.f ?? []).filter((x) => x !== f);
    void this.load();
  }

  async export(format: 'csv' | 'sps' | 'codebook') {
    try {
      const body = await this.api.text(`/surveys/${this.survey().id}/export`, { ...filterParams(this.filters), format, lang: this.i18n.lang() });
      const date = new Date().toISOString().slice(0, 10);
      const slug = this.survey().slug;
      if (format === 'csv') download(body.startsWith('\uFEFF') ? body : '\uFEFF' + body, `${slug}-${date}.csv`, 'text/csv;charset=utf-8');
      else if (format === 'sps') download(body, `${slug}-${date}.sps`, 'text/plain;charset=utf-8');
      else download(body, `${slug}-${date}-codebook.json`, 'application/json');
    } catch (e) {
      this.notify.error(this.i18n.error(e));
    }
  }
}
