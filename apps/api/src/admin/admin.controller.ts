import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthService } from '../auth/auth.service';
import { CurrentUser, Roles, type AuthUser } from '../auth/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { DbService } from '../db/db.service';

const statusSchema = z.object({ status: z.enum(['active', 'blocked']) });

/** Super admin: list researchers and block or unblock them. */
@Roles('super_admin')
@Controller('admin/users')
export class AdminController {
  constructor(
    private readonly db: DbService,
    private readonly auth: AuthService,
  ) {}

  @Get()
  async list(@CurrentUser() me: AuthUser, @Query('status') status?: string) {
    return this.db.run({ role: 'super_admin', userId: me.id }, async (c) => {
      const { rows } = await c.query(
        `SELECT u.id, u.email, u.role, u.status, u.plan_id AS "planId", u.created_at AS "createdAt",
                (SELECT count(*)::int FROM surveys s WHERE s.owner_id = u.id) AS "surveyCount"
         FROM users u
         WHERE ($1::text IS NULL OR u.status = $1)
         ORDER BY u.created_at DESC
         LIMIT 500`,
        [status ?? null],
      );
      return rows;
    });
  }

  @Patch(':id')
  async setStatus(
    @CurrentUser() me: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(statusSchema)) body: z.infer<typeof statusSchema>,
  ) {
    if (id === me.id) throw new BadRequestException({ error: 'cannot_change_own_status' });
    const user = await this.db.run({ role: 'super_admin', userId: me.id }, async (c) => {
      const { rows } = await c.query(
        `UPDATE users SET status = $2 WHERE id = $1 AND role <> 'super_admin' RETURNING id, email, status`,
        [id, body.status],
      );
      return rows[0];
    });
    if (!user) throw new NotFoundException({ error: 'user_not_found' });
    if (body.status === 'blocked') await this.auth.revokeAllSessions(id);
    return user;
  }
}
