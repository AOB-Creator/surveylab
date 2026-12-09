import { DatePipe } from '@angular/common';
import { Component, inject, input, OnInit, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { Api } from '../core/api';
import { I18n, TPipe } from '../core/i18n';
import type { ResponseItem, Survey } from '../core/models';
import { Notify } from '../core/notify';
import { StatusTag } from '../shared/status-tag';

const PAGE = 25;

@Component({
  selector: 'app-responses-tab',
  imports: [DatePipe, MatButtonModule, MatPaginatorModule, TPipe, StatusTag],
  template: `
    <div class="panel">
      <div style="overflow-x: auto">
        <table class="list">
          <thead>
            <tr>
              <th>{{ 'resp.started' | t }}</th>
              <th>{{ 'mon.status' | t }}</th>
              <th>{{ 'mon.channel' | t }}</th>
              <th>{{ 'mon.source' | t }}</th>
              <th>{{ 'mon.lang' | t }}</th>
              <th class="num">{{ 'resp.duration' | t }}</th>
              <th class="num">{{ 'mon.answered' | t }}</th>
              <th>{{ 'resp.flags' | t }}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            @for (r of items(); track r.id) {
              <tr [style.opacity]="r.excluded ? 0.55 : 1">
                <td>{{ r.startedAt | date: 'yyyy-MM-dd HH:mm' }}</td>
                <td><app-status-tag [status]="r.status" /></td>
                <td>{{ 'channel.' + r.channel | t }}</td>
                <td>{{ r.source ?? '—' }}</td>
                <td>{{ r.lang }}</td>
                <td class="num">{{ r.durationSeconds === null ? '—' : duration(r.durationSeconds) }}</td>
                <td class="num">{{ r.answered }}</td>
                <td>
                  @for (f of r.flags; track f) { <span class="tag warn">{{ 'flag.' + f | t }}</span> }
                  @if (r.excluded) { <span class="tag">{{ 'resp.excluded' | t }}</span> }
                </td>
                <td>
                  <button mat-button [class.danger]="!r.excluded" (click)="toggle(r)">{{ (r.excluded ? 'resp.include' : 'resp.exclude') | t }}</button>
                </td>
              </tr>
            } @empty {
              <tr><td colspan="9" class="muted">{{ loading() ? ('common.loading' | t) : ('mon.noData' | t) }}</td></tr>
            }
          </tbody>
        </table>
      </div>
      <mat-paginator [length]="total()" [pageSize]="pageSize" [pageIndex]="page - 1" [hidePageSize]="true" (page)="go($event)" />
    </div>
  `,
})
export class ResponsesTab implements OnInit {
  private readonly api = inject(Api);
  private readonly i18n = inject(I18n);
  private readonly notify = inject(Notify);
  readonly survey = input.required<Survey>();
  protected readonly items = signal<ResponseItem[]>([]);
  protected readonly total = signal(0);
  protected readonly loading = signal(false);
  protected readonly pageSize = PAGE;
  protected page = 1;

  ngOnInit() {
    void this.load();
  }

  go(e: PageEvent) {
    this.page = e.pageIndex + 1;
    void this.load();
  }

  async load() {
    this.loading.set(true);
    try {
      const r = await this.api.get<{ total: number; items: ResponseItem[] }>(`/surveys/${this.survey().id}/responses`, {
        status: 'all',
        includeExcluded: 'true',
        page: this.page,
        pageSize: PAGE,
      });
      this.items.set(r.items);
      this.total.set(r.total);
    } finally {
      this.loading.set(false);
    }
  }

  duration(sec: number) {
    const m = Math.floor(sec / 60);
    return m ? `${m}m ${sec % 60}s` : `${sec}s`;
  }

  async toggle(r: ResponseItem) {
    try {
      await this.api.patch(`/surveys/${this.survey().id}/responses/${r.id}`, { excluded: !r.excluded });
      await this.load();
    } catch (e) {
      this.notify.error(this.i18n.error(e));
    }
  }
}
