import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { Auth } from './core/api';

const signedIn: CanActivateFn = async (_route, state) => {
  const me = await inject(Auth).load();
  return me ? true : inject(Router).createUrlTree(['/login'], { queryParams: { next: state.url } });
};

const superAdmin: CanActivateFn = async () => (await inject(Auth).load())?.role === 'super_admin' || inject(Router).createUrlTree(['/']);

export const routes: Routes = [
  // respondent web form: no shell, no sign-in
  { path: 's/:slug', loadComponent: () => import('./public/form.page').then((m) => m.FormPage) },
  {
    path: '',
    loadComponent: () => import('./auth/auth.pages').then((m) => m.AuthShell),
    children: [
      { path: 'login', loadComponent: () => import('./auth/auth.pages').then((m) => m.LoginPage) },
      { path: 'register', loadComponent: () => import('./auth/auth.pages').then((m) => m.RegisterPage) },
      { path: 'verify-email', loadComponent: () => import('./auth/auth.pages').then((m) => m.VerifyEmailPage) },
      { path: 'forgot-password', loadComponent: () => import('./auth/auth.pages').then((m) => m.ForgotPasswordPage) },
      { path: 'reset-password', loadComponent: () => import('./auth/auth.pages').then((m) => m.ResetPasswordPage) },
    ],
  },
  {
    path: '',
    canActivate: [signedIn],
    loadComponent: () => import('./shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'surveys' },
      { path: 'surveys', loadComponent: () => import('./surveys/surveys.page').then((m) => m.SurveysPage) },
      { path: 'surveys/:id', loadComponent: () => import('./surveys/survey.page').then((m) => m.SurveyPage) },
      { path: 'admin/users', canActivate: [superAdmin], loadComponent: () => import('./admin/users.page').then((m) => m.UsersPage) },
    ],
  },
  { path: '**', redirectTo: '' },
];
