import { ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import * as jwt from 'jsonwebtoken';
import type { PoolClient } from 'pg';
import { APP_CONFIG, type AppConfig } from '../config';
import { DbService } from '../db/db.service';
import { MailService } from '../mail/mail.service';
import type { AuthUser, Role } from './decorators';
import { hashToken, newToken } from './tokens';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const VERIFY_TTL_HOURS = 24;
const RESET_TTL_HOURS = 1;

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  role: Role;
  status: 'pending' | 'active' | 'blocked';
  ui_language: string;
  failed_logins: number;
  locked_until: Date | null;
}

export interface IssuedSession {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
}

interface AccessClaims {
  sub: string;
  role: Role;
}

const toAuthUser = (u: UserRow): AuthUser => ({ id: u.id, email: u.email, role: u.role, uiLanguage: u.ui_language });

@Injectable()
export class AuthService {
  // A fixed hash to verify against when the email is unknown, so timing does not reveal which emails exist.
  private readonly dummyHash = argon2.hash('surveylab-dummy-password');

  constructor(
    private readonly db: DbService,
    private readonly mail: MailService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private auth<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    return this.db.run({ role: 'auth' }, fn);
  }

  /** Always succeeds from the caller's point of view, so it cannot be used to discover registered emails. */
  async register(email: string, password: string, uiLanguage: string): Promise<void> {
    const passwordHash = await argon2.hash(password);
    const created = await this.auth(async (c) => {
      const { rows } = await c.query<UserRow>(
        `INSERT INTO users (email, password_hash, ui_language) VALUES ($1, $2, $3)
         ON CONFLICT (lower(email)) DO NOTHING RETURNING *`,
        [email, passwordHash, uiLanguage],
      );
      if (!rows[0]) return null;
      const token = await this.createEmailToken(c, rows[0].id, 'verify_email', VERIFY_TTL_HOURS);
      return { user: rows[0], token };
    });
    if (created) {
      await this.mail.send(created.user.email, 'verify_email', uiLanguage, `${this.config.appUrl}/verify-email?token=${created.token}`);
    }
  }

  async verifyEmail(token: string): Promise<void> {
    await this.auth(async (c) => {
      const userId = await this.consumeEmailToken(c, token, 'verify_email');
      await c.query(`UPDATE users SET status = 'active', email_verified_at = now() WHERE id = $1 AND status = 'pending'`, [userId]);
    });
  }

  async login(email: string, password: string): Promise<IssuedSession> {
    const user = await this.auth(async (c) => {
      const { rows } = await c.query<UserRow>(`SELECT * FROM users WHERE lower(email) = lower($1)`, [email]);
      return rows[0] ?? null;
    });
    if (!user) {
      await argon2.verify(await this.dummyHash, password);
      throw new UnauthorizedException({ error: 'invalid_credentials' });
    }
    if (user.locked_until && user.locked_until > new Date()) {
      throw new ForbiddenException({ error: 'temporarily_locked', until: user.locked_until.toISOString() });
    }
    if (!(await argon2.verify(user.password_hash, password))) {
      await this.auth((c) =>
        c.query(
          `UPDATE users SET failed_logins = failed_logins + 1,
             locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + make_interval(mins => $3) END
           WHERE id = $1`,
          [user.id, MAX_FAILED_LOGINS, LOCK_MINUTES],
        ),
      );
      throw new UnauthorizedException({ error: 'invalid_credentials' });
    }
    if (user.status === 'pending') throw new ForbiddenException({ error: 'email_not_verified' });
    if (user.status === 'blocked') throw new ForbiddenException({ error: 'account_blocked' });

    return this.auth(async (c) => {
      await c.query(`UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1`, [user.id]);
      return this.issueSession(c, user, randomUUID());
    });
  }

  /** Rotates the refresh token. Reusing an old token revokes every session of that family (likely theft). */
  async refresh(refreshToken: string): Promise<IssuedSession> {
    const result = await this.auth(async (c) => {
      const { rows } = await c.query<{ id: string; user_id: string; family_id: string; revoked_at: Date | null; expires_at: Date }>(
        `SELECT id, user_id, family_id, revoked_at, expires_at FROM sessions WHERE token_hash = $1 FOR UPDATE`,
        [hashToken(refreshToken)],
      );
      const s = rows[0];
      if (!s) return { error: 'invalid_refresh' as const };
      if (s.revoked_at) {
        await c.query(`UPDATE sessions SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`, [s.family_id]);
        return { error: 'refresh_reused' as const };
      }
      if (s.expires_at <= new Date()) return { error: 'refresh_expired' as const };
      const user = (await c.query<UserRow>(`SELECT * FROM users WHERE id = $1`, [s.user_id])).rows[0];
      if (!user || user.status !== 'active') return { error: 'account_inactive' as const };
      const issued = await this.issueSession(c, user, s.family_id);
      await c.query(
        `UPDATE sessions SET revoked_at = now(), replaced_by = (SELECT id FROM sessions WHERE token_hash = $2) WHERE id = $1`,
        [s.id, hashToken(issued.refreshToken)],
      );
      return { issued };
    });
    if ('error' in result) throw new UnauthorizedException({ error: result.error });
    return result.issued;
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    await this.auth((c) =>
      c.query(`UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [hashToken(refreshToken)]),
    );
  }

  /** Always succeeds from the caller's point of view. */
  async forgotPassword(email: string): Promise<void> {
    const found = await this.auth(async (c) => {
      const { rows } = await c.query<UserRow>(`SELECT * FROM users WHERE lower(email) = lower($1) AND status <> 'blocked'`, [email]);
      if (!rows[0]) return null;
      return { user: rows[0], token: await this.createEmailToken(c, rows[0].id, 'reset_password', RESET_TTL_HOURS) };
    });
    if (found) {
      await this.mail.send(found.user.email, 'reset_password', found.user.ui_language, `${this.config.appUrl}/reset-password?token=${found.token}`);
    }
  }

  /** Sets a new password and signs out every session of the user. */
  async resetPassword(token: string, password: string): Promise<void> {
    const passwordHash = await argon2.hash(password);
    await this.auth(async (c) => {
      const userId = await this.consumeEmailToken(c, token, 'reset_password');
      await c.query(
        `UPDATE users SET password_hash = $2, password_changed_at = now(), failed_logins = 0, locked_until = NULL WHERE id = $1`,
        [userId, passwordHash],
      );
      await c.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
    });
  }

  /** Checks an access token and that the account is still active (a blocked user is cut off at once). */
  async authenticate(accessToken: string): Promise<AuthUser> {
    let claims: AccessClaims;
    try {
      claims = jwt.verify(accessToken, this.config.jwtSecret, { algorithms: ['HS256'] }) as AccessClaims;
    } catch {
      throw new UnauthorizedException({ error: 'invalid_token' });
    }
    const user = await this.auth(async (c) => (await c.query<UserRow>(`SELECT * FROM users WHERE id = $1`, [claims.sub])).rows[0]);
    if (!user || user.status !== 'active') throw new UnauthorizedException({ error: 'account_inactive' });
    return toAuthUser(user);
  }

  /** Revokes all sessions of a user, e.g. when a super admin blocks the account. */
  async revokeAllSessions(userId: string): Promise<void> {
    await this.auth((c) => c.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]));
  }

  private async issueSession(c: PoolClient, user: UserRow, familyId: string): Promise<IssuedSession> {
    const refreshToken = newToken();
    await c.query(
      `INSERT INTO sessions (user_id, family_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + make_interval(days => $4))`,
      [user.id, familyId, hashToken(refreshToken), this.config.refreshTtlDays],
    );
    const accessToken = jwt.sign({ sub: user.id, role: user.role } satisfies AccessClaims, this.config.jwtSecret, {
      algorithm: 'HS256',
      expiresIn: this.config.accessTtlSeconds,
    });
    return { user: toAuthUser(user), accessToken, refreshToken };
  }

  private async createEmailToken(c: PoolClient, userId: string, purpose: string, ttlHours: number): Promise<string> {
    // only the newest token of a kind stays usable
    await c.query(`UPDATE email_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`, [userId, purpose]);
    const token = newToken();
    await c.query(
      `INSERT INTO email_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, $2, $3, now() + make_interval(hours => $4))`,
      [userId, purpose, hashToken(token), ttlHours],
    );
    return token;
  }

  private async consumeEmailToken(c: PoolClient, token: string, purpose: string): Promise<string> {
    const { rows } = await c.query<{ user_id: string }>(
      `UPDATE email_tokens SET used_at = now()
       WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
       RETURNING user_id`,
      [hashToken(token), purpose],
    );
    if (!rows[0]) throw new ForbiddenException({ error: 'invalid_or_expired_token' });
    return rows[0].user_id;
  }
}
