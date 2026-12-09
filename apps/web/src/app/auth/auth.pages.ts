import { Component, inject, input, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Api, Auth } from '../core/api';
import { I18n, TPipe } from '../core/i18n';
import { LangSwitch } from '../shared/lang-switch';
import { Note } from '../shared/note';

@Component({
  selector: 'app-auth-shell',
  imports: [RouterOutlet, LangSwitch],
  template: `
    <div class="center-card">
      <div class="row" style="justify-content: space-between; margin-bottom: 1rem">
        <span class="brand">SurveyLab</span>
        <app-lang-switch />
      </div>
      <div class="panel"><router-outlet /></div>
    </div>
  `,
})
export class AuthShell {}

/** Shared state for the small auth forms. */
abstract class AuthForm {
  protected readonly api = inject(Api);
  protected readonly i18n = inject(I18n);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly done = signal('');

  protected async run(fn: () => Promise<unknown>, success?: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      await fn();
      if (success) this.done.set(this.i18n.t(success));
    } catch (e) {
      this.error.set(this.i18n.error(e));
    } finally {
      this.busy.set(false);
    }
  }
}

const formImports = [FormsModule, RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule, Note, TPipe];

@Component({
  selector: 'app-login',
  imports: formImports,
  template: `
    <h2>{{ 'auth.login' | t }}</h2>
    <form class="stack" (ngSubmit)="submit()">
      <mat-form-field class="w-full">
        <mat-label>{{ 'auth.email' | t }}</mat-label>
        <input matInput id="email" name="email" type="email" autocomplete="username" [(ngModel)]="email" required />
      </mat-form-field>
      <mat-form-field class="w-full">
        <mat-label>{{ 'auth.password' | t }}</mat-label>
        <input matInput id="password" name="password" type="password" autocomplete="current-password" [(ngModel)]="password" required />
      </mat-form-field>
      @if (error()) { <app-note kind="error">{{ error() }}</app-note> }
      <button mat-flat-button type="submit" class="w-full" [disabled]="busy()">{{ 'auth.login' | t }}</button>
    </form>
    <p class="small"><a routerLink="/forgot-password">{{ 'auth.forgot' | t }}</a></p>
    <p class="small">{{ 'auth.noAccount' | t }} <a routerLink="/register">{{ 'auth.register' | t }}</a></p>
  `,
})
export class LoginPage extends AuthForm {
  private readonly auth = inject(Auth);
  private readonly router = inject(Router);
  readonly next = input<string>();
  email = '';
  password = '';

  submit() {
    return this.run(async () => {
      await this.auth.login(this.email, this.password);
      const next = this.next();
      await this.router.navigateByUrl(next && next.startsWith('/') && !next.startsWith('//') ? next : '/surveys');
    });
  }
}

@Component({
  selector: 'app-register',
  imports: formImports,
  template: `
    <h2>{{ 'auth.register' | t }}</h2>
    @if (done()) {
      <app-note kind="success">{{ done() }}</app-note>
    } @else {
      <form class="stack" (ngSubmit)="submit()">
        <mat-form-field class="w-full">
          <mat-label>{{ 'auth.email' | t }}</mat-label>
          <input matInput id="email" name="email" type="email" autocomplete="username" [(ngModel)]="email" required />
        </mat-form-field>
        <mat-form-field class="w-full">
          <mat-label>{{ 'auth.password' | t }}</mat-label>
          <input matInput id="password" name="password" type="password" autocomplete="new-password" minlength="10" [(ngModel)]="password" required />
          <mat-hint>{{ 'auth.passwordHint' | t }}</mat-hint>
        </mat-form-field>
        @if (error()) { <app-note kind="error">{{ error() }}</app-note> }
        <button mat-flat-button type="submit" class="w-full" [disabled]="busy() || password.length < 10">{{ 'auth.register' | t }}</button>
      </form>
    }
    <p class="small">{{ 'auth.haveAccount' | t }} <a routerLink="/login">{{ 'auth.login' | t }}</a></p>
  `,
})
export class RegisterPage extends AuthForm {
  email = '';
  password = '';
  submit() {
    return this.run(() => this.api.post('/auth/register', { email: this.email, password: this.password, uiLanguage: this.i18n.lang() }), 'auth.checkEmail');
  }
}

@Component({
  selector: 'app-verify-email',
  imports: [RouterLink, Note, TPipe],
  template: `
    @if (busy()) { <p>{{ 'common.loading' | t }}</p> }
    @if (done()) { <app-note kind="success">{{ done() }}</app-note> }
    @if (error()) { <app-note kind="error">{{ 'auth.verifyFailed' | t }}</app-note> }
    <p><a routerLink="/login">{{ 'auth.login' | t }}</a></p>
  `,
})
export class VerifyEmailPage extends AuthForm implements OnInit {
  readonly token = input<string>();
  ngOnInit() {
    void this.run(() => this.api.post('/auth/verify-email', { token: this.token() ?? '' }), 'auth.verified');
  }
}

@Component({
  selector: 'app-forgot-password',
  imports: formImports,
  template: `
    <h2>{{ 'auth.forgot' | t }}</h2>
    @if (done()) {
      <app-note kind="success">{{ done() }}</app-note>
    } @else {
      <form class="stack" (ngSubmit)="submit()">
        <mat-form-field class="w-full">
          <mat-label>{{ 'auth.email' | t }}</mat-label>
          <input matInput id="email" name="email" type="email" autocomplete="username" [(ngModel)]="email" required />
        </mat-form-field>
        @if (error()) { <app-note kind="error">{{ error() }}</app-note> }
        <button mat-flat-button type="submit" class="w-full" [disabled]="busy()">{{ 'auth.sendReset' | t }}</button>
      </form>
    }
    <p class="small"><a routerLink="/login">{{ 'auth.login' | t }}</a></p>
  `,
})
export class ForgotPasswordPage extends AuthForm {
  email = '';
  submit() {
    return this.run(() => this.api.post('/auth/forgot-password', { email: this.email }), 'auth.resetSent');
  }
}

@Component({
  selector: 'app-reset-password',
  imports: formImports,
  template: `
    <h2>{{ 'auth.setPassword' | t }}</h2>
    @if (done()) {
      <app-note kind="success">{{ done() }}</app-note>
    } @else {
      <form class="stack" (ngSubmit)="submit()">
        <mat-form-field class="w-full">
          <mat-label>{{ 'auth.newPassword' | t }}</mat-label>
          <input matInput id="password" name="password" type="password" autocomplete="new-password" minlength="10" [(ngModel)]="password" required />
          <mat-hint>{{ 'auth.passwordHint' | t }}</mat-hint>
        </mat-form-field>
        @if (error()) { <app-note kind="error">{{ error() }}</app-note> }
        <button mat-flat-button type="submit" class="w-full" [disabled]="busy() || password.length < 10">{{ 'common.save' | t }}</button>
      </form>
    }
    <p class="small"><a routerLink="/login">{{ 'auth.login' | t }}</a></p>
  `,
})
export class ResetPasswordPage extends AuthForm {
  readonly token = input<string>();
  password = '';
  submit() {
    return this.run(() => this.api.post('/auth/reset-password', { token: this.token() ?? '', password: this.password }), 'auth.resetDone');
  }
}
