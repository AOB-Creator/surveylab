import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { DbService } from '../db/db.service';

@Controller('health')
export class HealthController {
  constructor(private readonly db: DbService) {}

  @Get()
  async check() {
    const db = await this.db.ping().catch(() => false);
    if (!db) throw new ServiceUnavailableException({ status: 'error', db: false });
    return { status: 'ok', db: true };
  }
}
