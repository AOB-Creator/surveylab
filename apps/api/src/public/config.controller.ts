import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/decorators';
import { TelegramService } from '../telegram/telegram.service';

/** Settings the web app needs before sign-in, such as the shared bot's username for t.me links. */
@Public()
@Controller('public')
export class ConfigController {
  constructor(private readonly telegram: TelegramService) {}

  @Get('config')
  config() {
    let telegramBot: string | null = null;
    try {
      telegramBot = this.telegram.bot?.botInfo.username ?? null;
    } catch {
      telegramBot = null; // bot not initialised
    }
    return { telegramBot };
  }
}
