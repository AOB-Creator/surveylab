import { DatePipe } from '@angular/common';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { I18n, TPipe } from '../core/i18n';
import type { Survey } from '../core/models';
import { Notify } from '../core/notify';
import { StatusTag } from '../shared/status-tag';

@Component({
  selector: 'app-surveys',
  imports: [FormsModule, RouterLink, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, TPipe, DatePipe, StatusTag],
  template: `
    <div class="page-head">
      <h1>{{ 'surveys.title' | t }}</h1>
      <span class="spacer"></span>
      <button mat-flat-button (click)="creating.set(!creating())"><mat-icon>add</mat-icon>{{ 'surveys.new' | t }}</button>
    </div>

    @if (creating()) {
      <form class="panel row" (ngSubmit)="create()">
        <mat-form-field class="no-sub" style="flex: 1; min-width: 16rem">
          <mat-label>{{ 'surveys.name' | t }}</mat-label>
          <input matInput id="title" name="title" [(ngModel)]="title" maxlength="200" required autofocus />
        </mat-form-field>
        <button mat-button type="button" (click)="creating.set(false)">{{ 'common.cancel' | t }}</button>
        <button mat-flat-button type="submit" [disabled]="!title.trim() || busy()">{{ 'common.create' | t }}</button>
      </form>
    }

    <div class="panel">
      @if (loading()) {
        <p class="muted">{{ 'common.loading' | t }}</p>
      } @else if (!surveys().length) {
        <p class="muted">{{ 'surveys.empty' | t }}</p>
      } @else {
        <div style="overflow-x: auto">
          <table class="list">
            <thead>
              <tr>
                <th>{{ 'surveys.name' | t }}</th>
                <th>{{ 'surveys.status' | t }}</th>
                <th class="num">{{ 'surveys.responses' | t }}</th>
                <th class="num">{{ 'surveys.completed' | t }}</th>
                <th>{{ 'surveys.created' | t }}</th>
              </tr>
            </thead>
            <tbody>
              @for (s of surveys(); track s.id) {
                <tr>
                  <td><a [routerLink]="['/surveys', s.id]">{{ s.title }}</a></td>
                  <td><app-status-tag [status]="s.status" /></td>
                  <td class="num">{{ s.responses }}</td>
                  <td class="num">{{ s.completed }}</td>
                  <td>{{ s.createdAt | date: 'yyyy-MM-dd' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </div>
  `,
})
export class SurveysPage implements OnInit {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  private readonly i18n = inject(I18n);
  protected readonly surveys = signal<Survey[]>([]);
  protected readonly loading = signal(true);
  protected readonly creating = signal(false);
  protected readonly busy = signal(false);
  title = '';

  async ngOnInit() {
    try {
      this.surveys.set(await this.api.get<Survey[]>('/surveys'));
    } finally {
      this.loading.set(false);
    }
  }

  async create() {
    this.busy.set(true);
    try {
      const s = await this.api.post<Survey>('/surveys', { title: this.title.trim(), languages: [this.i18n.lang()] });
      await this.router.navigate(['/surveys', s.id], { queryParams: { tab: 'questions' } });
    } catch (e) {
      this.notify.error(this.i18n.error(e));
    } finally {
      this.busy.set(false);
    }
  }
}
