# Vercel'ga deploy (bepul)

Butun tizim bitta Vercel loyihasida ishlaydi: Angular ilova CDN'dan, API esa `/api/*` ostida bitta Vercel
Function bo'lib (`api/index.js` → `apps/api/src/vercel.ts`). Ikkalasi bitta domenda, shuning uchun auth
cookie'lari ishlaydi. Ma'lumotlar bazasi: Neon (Vercel Marketplace, bepul tarif). Domen: `*.vercel.app`.

Sozlamalar `vercel.json` va `infra/vercel-build.sh` da. Migratsiyalar faqat production deployda ishlaydi.

## 1. Loyiha sozlamalari (Settings)

| Joy | Qiymat |
| --- | --- |
| Build and Deployment → Root Directory | bo'sh (repo ildizi) |
| Build and Deployment → Framework Preset | Other |
| Build and Deployment → Node.js Version | 22.x |
| Deployment Protection → Vercel Authentication | Production uchun o'chiq (aks holda respondentlar sahifani ocha olmaydi) |
| Git → Production Branch | so'rovnomalar ishlaydigan branch |

## 2. Ma'lumotlar bazasi

Storage → Create Database → **Neon** → loyihaga ulang. Neon `DATABASE_URL` (owner, pooled) va
`DATABASE_URL_UNPOOLED` ni o'zi qo'shadi. Migratsiyalar unpooled URL orqali bajariladi; API esa `DATABASE_URL`
serveriga `surveylab_app` roli sifatida `APP_DB_PASSWORD` bilan ulanadi. API owner roli bilan ulansa, ishga
tushmaydi: owner'ni RLS cheklamaydi.

## 3. Environment Variables (Production)

| Nom | Qiymat |
| --- | --- |
| `APP_DB_PASSWORD` | tasodifiy, 40 belgi |
| `JWT_SECRET` | tasodifiy, 64 belgi |
| `RESPONDENT_HASH_SECRET` | tasodifiy, 64 belgi. **Keyin o'zgartirmang** |
| `SMTP_URL` | masalan Brevo: `smtp://LOGIN:SMTP_KEY@smtp-relay.brevo.com:587` |
| `MAIL_FROM` | `SurveyLab <Brevo'da tasdiqlangan manzil>` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | ixtiyoriy, 5-qadam |
| `APP_URL` | ixtiyoriy; bo'lmasa production `*.vercel.app` manzili olinadi |

Tasodifiy qiymat: `openssl rand -base64 64 | tr -dc 'A-Za-z0-9' | cut -c1-64`

Keyin Deployments → oxirgi production deploy → **Redeploy** (migratsiyalar shu yerda bajariladi).

## 4. Super admin

O'z kompyuteringizda, repo ildizida (Neon'dagi unpooled URL bilan):

```bash
pnpm install && pnpm --filter @surveylab/core build && pnpm --filter @surveylab/api build
MIGRATION_DATABASE_URL='<DATABASE_URL_UNPOOLED>' SUPER_ADMIN_EMAIL=siz@example.com \
  SUPER_ADMIN_PASSWORD='uzun parol iborasi' node apps/api/dist/scripts/create-super-admin.js
```

## 5. Telegram bot

```bash
TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... PUBLIC_API_URL=https://<loyiha>.vercel.app \
  node apps/api/dist/scripts/set-telegram-webhook.js
```

## Cheklovlar

- Hobby (bepul) tarif notijorat foydalanish uchun.
- Login urinishlari cheklovi (rate limit) har bir funksiya nusxasida alohida hisoblanadi, ya'ni Docker'dagidan bo'shroq.
- Zaxira nusxa: Neon bepul tarifida qisqa muddatli tiklash bor; muhim ma'lumot uchun vaqti-vaqti bilan
  `pg_dump "<DATABASE_URL_UNPOOLED>" -Fc > backup.dump` qiling.
