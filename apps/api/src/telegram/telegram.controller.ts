import { Body, Controller, ForbiddenException, Headers, HttpCode, NotFoundException, Post } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Update } from 'grammy/types';
import { timingSafeEqual } from 'node:crypto';
import { Public } from '../auth/decorators';
import { TelegramService } from './telegram.service';

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Telegram webhook. Telegram sends TELEGRAM_WEBHOOK_SECRET in a header (set by scripts/set-telegram-webhook.ts). */
@Public()
@SkipThrottle()
@Controller('telegram')
export class TelegramController {
  constructor(private readonly telegram: TelegramService) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(@Headers('x-telegram-bot-api-secret-token') secret: string | undefined, @Body() update: Update) {
    const expected = process.env.TELEGRAM_WEBHOOK_SECRET ?? '';
    if (!this.telegram.bot) throw new NotFoundException();
    if (!expected || !secret || !same(secret, expected)) throw new ForbiddenException();
    await this.telegram.bot.handleUpdate(update);
    return { ok: true };
  }
}
