/**
 * Points the bot at this API. Usage, once per deployment:
 *   TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... PUBLIC_API_URL=https://api.example.com \
 *   node dist/scripts/set-telegram-webhook.js
 */
import { Bot } from 'grammy';

async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const base = process.env.PUBLIC_API_URL?.replace(/\/$/, '');
  if (!token || !secret || !base) throw new Error('set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and PUBLIC_API_URL');
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(secret)) throw new Error('TELEGRAM_WEBHOOK_SECRET: 16-256 characters A-Z a-z 0-9 _ -');
  const bot = new Bot(token);
  const url = `${base}/api/telegram/webhook`;
  await bot.api.setWebhook(url, { secret_token: secret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: true });
  const me = await bot.api.getMe();
  console.log(`webhook set for @${me.username}: ${url}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
