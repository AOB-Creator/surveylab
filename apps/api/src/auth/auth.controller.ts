import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { LANGUAGES } from '@surveylab/core';
import type { CookieOptions, Request, Response } from 'express';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe';
import { APP_CONFIG, type AppConfig } from '../config';
import { AuthService, type IssuedSession } from './auth.service';
import { CurrentUser, Public, type AuthUser } from './decorators';

export const ACCESS_COOKIE = 'sl_access';
export const REFRESH_COOKIE = 'sl_refresh';

const email = z.string().trim().toLowerCase().email().max(254);
// Long passphrases are welcome; 10 characters is the floor.
const password = z.string().min(10).max(200);
const token = z.string().min(20).max(200);

const registerSchema = z.object({ email, password, uiLanguage: z.enum(LANGUAGES).default('uz') });
const loginSchema = z.object({ email, password: z.string().min(1).max(200) });
const tokenSchema = z.object({ token });
const emailSchema = z.object({ email });
const resetSchema = z.object({ token, password });

// Sign-in style endpoints: 5 attempts a minute per client.
const strict = { default: { limit: 5, ttl: 60_000 } };

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Throttle(strict)
  @Post('register')
  @HttpCode(202)
  async register(@Body(new ZodPipe(registerSchema)) body: z.infer<typeof registerSchema>) {
    await this.auth.register(body.email, body.password, body.uiLanguage);
    return { status: 'check_your_email' };
  }

  @Public()
  @Throttle(strict)
  @Post('verify-email')
  @HttpCode(200)
  async verifyEmail(@Body(new ZodPipe(tokenSchema)) body: z.infer<typeof tokenSchema>) {
    await this.auth.verifyEmail(body.token);
    return { status: 'verified' };
  }

  @Public()
  @Throttle(strict)
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(loginSchema)) body: z.infer<typeof loginSchema>, @Res({ passthrough: true }) res: Response) {
    return this.setCookies(res, await this.auth.login(body.email, body.password));
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.setCookies(res, await this.auth.refresh(req.cookies?.[REFRESH_COOKIE] ?? ''));
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(ACCESS_COOKIE, this.cookie('/api'));
    res.clearCookie(REFRESH_COOKIE, this.cookie('/api/auth'));
  }

  @Public()
  @Throttle(strict)
  @Post('forgot-password')
  @HttpCode(202)
  async forgotPassword(@Body(new ZodPipe(emailSchema)) body: z.infer<typeof emailSchema>) {
    await this.auth.forgotPassword(body.email);
    return { status: 'check_your_email' };
  }

  @Public()
  @Throttle(strict)
  @Post('reset-password')
  @HttpCode(200)
  async resetPassword(@Body(new ZodPipe(resetSchema)) body: z.infer<typeof resetSchema>) {
    await this.auth.resetPassword(body.token, body.password);
    return { status: 'password_changed' };
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  private cookie(path: string, maxAgeMs?: number): CookieOptions {
    return { httpOnly: true, secure: this.config.cookieSecure, sameSite: 'strict', path, maxAge: maxAgeMs };
  }

  private setCookies(res: Response, s: IssuedSession) {
    res.cookie(ACCESS_COOKIE, s.accessToken, this.cookie('/api', this.config.accessTtlSeconds * 1000));
    res.cookie(REFRESH_COOKIE, s.refreshToken, this.cookie('/api/auth', this.config.refreshTtlDays * 86_400_000));
    return { user: s.user };
  }
}
