import { Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Auth } from './core/api';
import { TPipe } from './core/i18n';
import { LangSwitch } from './shared/lang-switch';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatButtonModule, MatIconModule, TPipe, LangSwitch],
  template: `
    <header class="topbar">
      <a routerLink="/surveys" class="brand">{{ 'app.name' | t }}</a>
      <nav>
        <a routerLink="/surveys" routerLinkActive="active">{{ 'nav.surveys' | t }}</a>
        @if (auth.me()?.role === 'super_admin') {
          <a routerLink="/admin/users" routerLinkActive="active">{{ 'nav.users' | t }}</a>
        }
      </nav>
      <span class="spacer"></span>
      <app-lang-switch />
      <span class="muted email">{{ auth.me()?.email }}</span>
      <button mat-button (click)="auth.logout()"><mat-icon>logout</mat-icon>{{ 'nav.logout' | t }}</button>
    </header>
    <main class="page"><router-outlet /></main>
  `,
})
export class Shell {
  protected readonly auth = inject(Auth);
}
