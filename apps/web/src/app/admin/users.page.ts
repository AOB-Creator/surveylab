import { DatePipe } from '@angular/common';
import { Component, inject, OnInit, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Api, Auth } from '../core/api';
import { I18n, TPipe } from '../core/i18n';
import { Notify } from '../core/notify';

interface UserRow {
  id: string;
  email: string;
  role: 'researcher' | 'super_admin';
  status: 'pending' | 'active' | 'blocked';
  createdAt: string;
  surveyCount: number;
}

/** Super admin only: every researcher, with block / unblock. */
@Component({
  selector: 'app-users',
  imports: [DatePipe, MatButtonModule, TPipe],
  template: `
    <div class="page-head"><h1>{{ 'users.title' | t }}</h1></div>
    <div class="panel" style="overflow-x: auto">
      <table class="list">
        <thead>
          <tr>
            <th>{{ 'auth.email' | t }}</th>
            <th>{{ 'users.role' | t }}</th>
            <th>{{ 'surveys.status' | t }}</th>
            <th class="num">{{ 'users.surveys' | t }}</th>
            <th>{{ 'surveys.created' | t }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          @for (u of users(); track u.id) {
            <tr>
              <td>{{ u.email }}</td>
              <td>{{ u.role }}</td>
              <td><span class="tag" [class]="'tag ' + u.status">{{ u.status }}</span></td>
              <td class="num">{{ u.surveyCount }}</td>
              <td>{{ u.createdAt | date: 'yyyy-MM-dd' }}</td>
              <td>
                @if (u.role !== 'super_admin' && u.id !== auth.me()?.id) {
                  <button mat-button [class.danger]="u.status !== 'blocked'" (click)="toggle(u)">{{ (u.status === 'blocked' ? 'users.unblock' : 'users.block') | t }}</button>
                }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="6" class="muted">{{ 'common.loading' | t }}</td></tr>
          }
        </tbody>
      </table>
    </div>
  `,
})
export class UsersPage implements OnInit {
  private readonly api = inject(Api);
  private readonly i18n = inject(I18n);
  private readonly notify = inject(Notify);
  protected readonly auth = inject(Auth);
  protected readonly users = signal<UserRow[]>([]);
  protected readonly loading = signal(true);

  async ngOnInit() {
    await this.load();
  }

  private async load() {
    try {
      this.users.set(await this.api.get<UserRow[]>('/admin/users'));
    } finally {
      this.loading.set(false);
    }
  }

  async toggle(u: UserRow) {
    try {
      await this.api.patch(`/admin/users/${u.id}`, { status: u.status === 'blocked' ? 'active' : 'blocked' });
      await this.load();
    } catch (e) {
      this.notify.error(this.i18n.error(e));
    }
  }
}
