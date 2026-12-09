import { HttpClient, HttpErrorResponse, HttpInterceptorFn, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, catchError, firstValueFrom, shareReplay, switchMap, throwError } from 'rxjs';

/** The API lives on the same origin under /api (proxied in development and on Cloudflare Pages). */
export const API = '/api';

export type Params = Record<string, string | number | boolean | string[] | undefined | null>;

export function toParams(p: Params = {}): HttpParams {
  let params = new HttpParams();
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) v.forEach((x) => (params = params.append(k, x)));
    else params = params.set(k, String(v));
  }
  return params;
}

@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);

  get<T>(path: string, params?: Params) {
    return firstValueFrom(this.http.get<T>(API + path, { params: toParams(params) }));
  }
  text(path: string, params?: Params) {
    return firstValueFrom(this.http.get(API + path, { params: toParams(params), responseType: 'text' }));
  }
  post<T>(path: string, body: unknown = {}) {
    return firstValueFrom(this.http.post<T>(API + path, body));
  }
  put<T>(path: string, body: unknown) {
    return firstValueFrom(this.http.put<T>(API + path, body));
  }
  patch<T>(path: string, body: unknown) {
    return firstValueFrom(this.http.patch<T>(API + path, body));
  }
  delete(path: string) {
    return firstValueFrom(this.http.delete(API + path));
  }
}

export interface Me {
  id: string;
  email: string;
  role: 'researcher' | 'super_admin';
  uiLanguage: string;
}

@Injectable({ providedIn: 'root' })
export class Auth {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  readonly me = signal<Me | null>(null);
  private loaded: Promise<Me | null> | null = null;

  /** The signed-in user, loaded once; null when signed out. */
  load(): Promise<Me | null> {
    this.loaded ??= this.api.get<Me>('/auth/me').then(
      (me) => {
        this.me.set(me);
        return me;
      },
      () => null,
    );
    return this.loaded;
  }

  async login(email: string, password: string) {
    await this.api.post('/auth/login', { email, password });
    this.loaded = null;
    return this.load();
  }

  async logout() {
    await this.api.post('/auth/logout').catch(() => undefined);
    this.me.set(null);
    this.loaded = Promise.resolve(null);
    await this.router.navigateByUrl('/login');
  }

  /** Called by the interceptor when the session ends. */
  signedOut() {
    this.me.set(null);
    this.loaded = Promise.resolve(null);
  }
}

let refreshing: Observable<unknown> | null = null;

/**
 * On 401 from a signed-in route, rotates the refresh cookie once and retries;
 * if that fails too, the user goes back to the sign-in page.
 */
export const refreshInterceptor: HttpInterceptorFn = (req, next) => {
  const http = inject(HttpClient);
  const auth = inject(Auth);
  const router = inject(Router);
  const skip = req.url.startsWith(`${API}/auth/`) && !req.url.endsWith('/auth/me');
  return next(req).pipe(
    catchError((err: unknown) => {
      if (!(err instanceof HttpErrorResponse) || err.status !== 401 || skip || req.url.startsWith(`${API}/public/`)) return throwError(() => err);
      refreshing ??= http.post(`${API}/auth/refresh`, {}).pipe(shareReplay(1));
      return refreshing.pipe(
        catchError((e) => {
          refreshing = null;
          auth.signedOut();
          if (!router.url.startsWith('/login')) void router.navigate(['/login'], { queryParams: { next: router.url } });
          return throwError(() => e);
        }),
        switchMap(() => {
          refreshing = null;
          return next(req);
        }),
      );
    }),
  );
};

/** Saves a text response as a file. */
export function download(body: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

