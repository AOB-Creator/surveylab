import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { APP_CONFIG, type AppConfig } from '../config';
import { renderMail, type MailKind } from './templates';

export interface SentMail {
  to: string;
  subject: string;
  text: string;
}

/**
 * Sends account emails. Without SMTP_URL (local development) mail is logged instead of sent,
 * and kept in `outbox` so tests can read the links.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport?: Transporter;
  readonly outbox: SentMail[] = [];

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    if (config.smtpUrl) this.transport = createTransport(config.smtpUrl);
  }

  async send(to: string, kind: MailKind, lang: string, link: string): Promise<void> {
    const { subject, text } = renderMail(kind, lang, link);
    if (!this.transport) {
      this.outbox.push({ to, subject, text });
      this.logger.log(`[dev mail] ${kind} -> ${to}: ${link}`);
      return;
    }
    await this.transport.sendMail({ from: this.config.mailFrom, to, subject, text });
  }
}
