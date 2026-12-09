import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { AnalyticsService } from './analytics.service';
import { filtersSchema } from './dataset';

const crosstabSchema = filtersSchema.extend({ row: z.string().uuid(), col: z.string().uuid() });
const pageSchema = filtersSchema.extend({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
const exportSchema = filtersSchema.extend({
  format: z.enum(['csv', 'sps', 'codebook']).default('csv'),
  lang: z.enum(['uz', 'ru', 'en', 'kaa']).optional(),
});
const excludeSchema = z.object({ excluded: z.boolean() });

type Q<S extends z.ZodTypeAny> = z.infer<S>;

/** Monitoring, analysis and export of one survey's responses. Filters: see `filtersSchema`. */
@Controller('surveys/:id')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('analytics/summary')
  summary(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(filtersSchema)) f: Q<typeof filtersSchema>) {
    return this.analytics.summary(user, id, f);
  }

  @Get('analytics/funnel')
  funnel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(filtersSchema)) f: Q<typeof filtersSchema>) {
    return this.analytics.funnel(user, id, f);
  }

  @Get('analytics/questions')
  questions(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(filtersSchema)) f: Q<typeof filtersSchema>) {
    return this.analytics.questions(user, id, f);
  }

  @Get('analytics/crosstab')
  crosstab(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(crosstabSchema)) q: Q<typeof crosstabSchema>) {
    const { row, col, ...f } = q;
    return this.analytics.crosstab(user, id, f, row, col);
  }

  @Get('responses')
  responses(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(pageSchema)) q: Q<typeof pageSchema>) {
    const { page, pageSize, ...f } = q;
    return this.analytics.responses(user, id, f, page, pageSize);
  }

  @Patch('responses/:responseId')
  setExcluded(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('responseId', ParseUUIDPipe) responseId: string,
    @Body(new ZodPipe(excludeSchema)) body: Q<typeof excludeSchema>,
  ) {
    return this.analytics.setExcluded(user, id, responseId, body.excluded);
  }

  @Get('export')
  async export(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(exportSchema)) q: Q<typeof exportSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { format, lang, ...f } = q;
    const file = await this.analytics.export(user, id, f, format, lang);
    res.setHeader('Content-Type', file.type);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return file.body;
  }
}
