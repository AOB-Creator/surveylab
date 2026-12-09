import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { LANGUAGES } from '@surveylab/core';
import { z } from 'zod';
import { Public } from '../auth/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { EngineService } from '../engine/engine.service';

/**
 * The web form's API. No sign-in: the browser keeps a random token (localStorage) and sends it with
 * every call; only its HMAC is stored, together with the answers.
 */
const token = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/, 'token: 32-128 random URL-safe characters');
const startSchema = z.object({ token, lang: z.enum(LANGUAGES).optional(), source: z.string().max(32).optional() });
const tokenSchema = z.object({ token });
const answerSchema = z.object({
  token,
  questionId: z.string().uuid(),
  value: z
    .object({
      optionIds: z.array(z.string().uuid()).max(100).optional(),
      num: z.number().finite().optional(),
      text: z.string().max(10000).optional(),
    })
    .strict()
    .nullable(),
});

const SLUG = /^[a-z0-9][a-z0-9-]{2,31}$/;
const slugPipe = new ZodPipe(z.string().regex(SLUG));

@Public()
@Throttle({ default: { limit: 60, ttl: 60_000 } })
@Controller('public/s')
export class PublicController {
  constructor(private readonly engine: EngineService) {}

  @Get(':slug')
  async info(@Param('slug', slugPipe) slug: string) {
    const s = await this.engine.liveSurvey(slug);
    return {
      title: s.title,
      languages: s.languages,
      consentText: s.consentText,
      web: s.channels.includes('web'),
      questionCount: s.questions.length,
    };
  }

  @Post(':slug/start')
  @HttpCode(200)
  async start(@Param('slug', slugPipe) slug: string, @Body(new ZodPipe(startSchema)) body: z.infer<typeof startSchema>) {
    const { state, lang } = await this.engine.start(slug, 'web', body.token, { lang: body.lang, source: body.source });
    return { lang, ...state };
  }

  @Post(':slug/current')
  @HttpCode(200)
  current(@Param('slug', slugPipe) slug: string, @Body(new ZodPipe(tokenSchema)) body: z.infer<typeof tokenSchema>) {
    return this.engine.current(slug, 'web', body.token);
  }

  @Post(':slug/answer')
  @HttpCode(200)
  answer(@Param('slug', slugPipe) slug: string, @Body(new ZodPipe(answerSchema)) body: z.infer<typeof answerSchema>) {
    return this.engine.answer(slug, 'web', body.token, body.questionId, body.value);
  }

  @Post(':slug/back')
  @HttpCode(200)
  back(@Param('slug', slugPipe) slug: string, @Body(new ZodPipe(tokenSchema)) body: z.infer<typeof tokenSchema>) {
    return this.engine.back(slug, 'web', body.token);
  }
}
