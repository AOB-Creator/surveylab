# Cloudflare Pages + Vercel + Neon (bepul, serversiz)

```
brauzer ──> Cloudflare Pages (Angular sayt + /api funksiyasi) ──> Vercel (API) ──> Neon (PostgreSQL)
Telegram ──(webhook)──────────────────────────────────────────> Vercel (API)
```

- Sayt `https://<loyiha>.pages.dev` da. `/api/*` so'rovlarini `apps/web/functions/api/[[path]].js` Vercel'dagi
  API'ga uzatadi, shuning uchun sayt va API bitta manzilda (auth cookie'lari shuni talab qiladi).
- Funksiya foydalanuvchi IP'sini `PROXY_SECRET` bilan birga yuboradi; API faqat sir to'g'ri bo'lsa unga
  ishonadi (login cheklovi har bir foydalanuvchiga alohida bo'lishi uchun).

Parol va kalitlarni chatga yoki GitHub'ga yozmang: ular faqat Vercel, Cloudflare va GitHub sozlamalariga kiritiladi.
Tasodifiy qiymat: `openssl rand -base64 64 | tr -dc 'A-Za-z0-9' | cut -c1-64`

## 1. Vercel (API)

`docs/deploy-vercel.md` dagi 1–3-qadamlar: Root Directory bo'sh, Framework `Other`, Node `22.x`,
Vercel Authentication faqat Preview uchun, Neon ulangan, va Production o'zgaruvchilari:

| Nom | Qiymat |
| --- | --- |
| `APP_DB_PASSWORD` | tasodifiy, 40 belgi |
| `JWT_SECRET` | tasodifiy, 64 belgi |
| `RESPONDENT_HASH_SECRET` | tasodifiy, 64 belgi; keyin o'zgartirmang |
| `PROXY_SECRET` | tasodifiy, 48 belgi; Cloudflare'dagi bilan bir xil |
| `APP_URL` | Cloudflare sayt manzili, masalan `https://surveylab.pages.dev` (email havolalari uchun) |
| `SMTP_URL`, `MAIL_FROM` | ixtiyoriy (Brevo) |

Production deploy tugagach: `https://<vercel-loyiha>.vercel.app/api/health` → `{"status":"ok","db":true}`.

## 2. Cloudflare Pages (sayt)

1. Cloudflare → *My Profile → API Tokens → Create Token → Custom*: ruxsat **Account / Cloudflare Pages / Edit**.
2. GitHub → repo → *Settings → Secrets and variables → Actions → New repository secret*:
   `CLOUDFLARE_API_TOKEN` (1-qadamdagi token) va `CLOUDFLARE_ACCOUNT_ID` (Cloudflare bosh sahifasining o'ng
   tomonida, *Account ID*).
3. GitHub → *Actions → Deploy web → Run workflow* (yoki `first-project` ga push). U `surveylab` Pages
   loyihasini yaratadi va saytni joylaydi. Manzil workflow logida va Cloudflare'da ko'rinadi
   (`surveylab.pages.dev` band bo'lsa, oxiriga qo'shimcha qo'shiladi; `APP_URL` ni shunga moslang).
4. Cloudflare → *Workers & Pages → surveylab → Settings → Variables and Secrets* (Production):
   - `API_ORIGIN` = Vercel production manzili, masalan `https://surveylab-aobcreators-projects.vercel.app`
   - `PROXY_SECRET` = Vercel'dagi bilan bir xil (turi *Secret*)
5. *Deployments* → oxirgisi → *Retry deployment* (funksiya yangi o'zgaruvchilarni olishi uchun).

## 3. Super admin va Telegram

`docs/deploy-vercel.md` dagi 4–5-qadamlar. Telegram webhook to'g'ridan-to'g'ri Vercel'ga:
`PUBLIC_API_URL=https://<vercel-loyiha>.vercel.app`.

## 4. Tekshiruv

- `https://<sayt>.pages.dev/api/health` → `{"status":"ok","db":true}`
- Saytda ro'yxatdan o'tish, kirish, so'rovnoma tuzish va `/s/<slug>` ni telefonda to'ldirish
- Monitoringda javob ko'rinadi, CSV eksport yuklanadi
