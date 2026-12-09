# SurveyLab: universal so'rovnoma platformasi arxitekturasi

Holati: 2026-12-09. Asosiy (tahrirlanadigan) nusxa: [Claude Doc](https://claude.ai/artifact/D3paGaUFDzdjmsWKLLgDEZ). Bu fayl repo uchun nusxa.

## Xulosa

Bitta umumiy PostgreSQL bazasi, har bir yozuvda `owner_id` va Row-Level Security; savollar "tur + sozlama (JSONB)" ko'rinishida, javoblar esa har savolga bitta qator bo'lib turlangan ustunlarda saqlanadi. Monitoring savol matnini emas, savol turini biladi, shuning uchun har qanday so'rovnomaga avtomatik ishlaydi.

| Qaror | Tanlangan variant | Nega |
| --- | --- | --- |
| Savol va javob modeli | Turlangan savollar + har savolga bitta javob qatori (typed columns + JSONB) | SQL bilan oson tahlil, istalgan savol turi, sxema o'zgarmaydi |
| Respondent kanali | Bitta umumiy platforma boti + deep link; web forma havolasi | Tadqiqotchi bot yaratmaydi, darhol ishlaydi |
| Tenant izolyatsiyasi | Umumiy baza, `owner_id` + Postgres RLS | Oddiy, arzon, xatoga qarshi ikkinchi himoya qatlami |
| Stek | NestJS + PostgreSQL + grammY + Angular/PrimeNG/ECharts, monorepo | Mavjud tajriba, bot/forma/API uchun umumiy savol turlari kodi |
| So'rovnoma o'zgarishi | Nashr qilinganda versiya muzlatiladi | Javoblar qaysi savol matniga berilgani aniq qoladi |

```
Telegram bot (umumiy, ?start=slug_manba) ─┐
Web forma (/s/slug?src=manba) ────────────┴─> So'rovnoma dvigateli ─┐
Tadqiqotchi paneli ─┐                                               ├─> PostgreSQL (RLS: owner_id)
Super admin ────────┴─> Auth + egalik guard ─> Tahlil va eksport ───┘
                      (hammasi bitta NestJS API ichida)
```

## Talablar

- **Rollar:** bitta super admin va ko'p tadqiqotchi. Tadqiqotchi faqat o'z so'rovnomalarini yaratadi va kuzatadi. Super admin foydalanuvchilarni bloklaydi, umumiy statistika va tizim holatini ko'radi.
- **Har kim o'z savollari:** konstruktorda savol, tur, variantlar, majburiylik, bo'lim va ko'rsatish sharti (skip logic). Tillar: uz, ru, en, kaa (qoraqalpoq).
- **Kanal so'rovnoma bo'yicha:** Telegram bot, web forma yoki ikkalasi. Javoblar bir jadvalga `channel` belgisi bilan tushadi.
- **Anonimlik:** ism, telefon, username, IP saqlanmaydi. Takroriy javob HMAC xesh bilan to'siladi. Dashboardda k-anonimlik (n < 5 yashiriladi).
- **Universal monitoring:** KPI, funnel, savol grafiklari, crosstab, sifat flaglari, eksport har qanday so'rovnomada avtomatik.
- **Ilmiy foydalanish:** CSV/Excel/SPSS eksporti, codebook, savollar versiyasi.

## Ma'lumot modeli

| Variant | Baho |
| --- | --- |
| **A. Turlangan savollar + javob qatori (tanlandi)** | Indekslanadi, GROUP BY va crosstab oson |
| B. Bitta JSONB javob hujjati | Tahlil sekin va murakkab |
| C. Klassik EAV (hammasi matn) | Turlar yo'qoladi |
| D. Har so'rovnomaga alohida jadval | Dinamik DDL, RLS qiyin |

Jadvallar:

- `plans` (id, name, limits JSONB) — keyinchalik tarif uchun
- `users` (id, email, password_hash, role: super_admin | researcher, status, plan_id, email_verified_at)
- `surveys` (id, owner_id, title, slug, status: draft | live | closed, channels, languages, consent_text, settings JSONB)
- `survey_versions` (id, survey_id, version, published_at)
- `questions` (id, version_id, order, section, type, code, text JSONB, required, config JSONB, logic JSONB)
- `options` (id, question_id, order, code, label JSONB)
- `responses` (id, survey_id, version_id, respondent_hash, channel, source, lang, status, started_at, completed_at, flags)
- `answers` (response_id, question_id, option_ids int[], num_value, text_value, extra JSONB, answered_at)
- `events` (response_id, type: start | view | answer | back | drop, question_id, ts)

Savol turlari (v1): single, multi, scale, number, text, date, dropdown. Keyin: matrix, ranking, NPS. Har tur bitta zod ta'rifida (`packages/core`).

## Kanallar

- Standart: bitta umumiy bot, `t.me/<bot>?start=<slug>_<manba>` (start parametri 64 belgigacha, `A-Za-z0-9_-`). Keyinroq ixtiyoriy: tadqiqotchining o'z bot tokeni.
- Web forma: `/s/<slug>?src=<manba>`, login yo'q; takroriy javob uchun brauzer tokenining HMAC xeshi; ixtiyoriy captcha.
- Ikkalasi bitta dvigatelga murojaat qiladi: keyingi savol (skip logic bilan), validatsiya, `answers` va `events`ga yozish.

## Tenant izolyatsiyasi

1. NestJS guard: `survey.owner_id = currentUser.id` (super admin bundan mustasno).
2. Postgres RLS: tranzaksiyada `SET LOCAL app.user_id`, siyosat `owner_id = current_setting('app.user_id')`.

Keyinroq: `survey_members` (owner | analyst | viewer).

## Universal monitoring va tahlil

| Savol turi | Grafik | Statistika |
| --- | --- | --- |
| single, dropdown | Bar (ulush %, n) | Chastota, 95% CI |
| multi | Bar (har variant) | Har variant chastotasi |
| scale | Stacked bar | O'rtacha, mediana, SD |
| number | Gistogramma, box plot | O'rtacha, mediana, kvartil |
| date | Chiziq | Min, max |
| text | Ro'yxat, teglar | Javoblar soni |

Sahifalar: Monitoring (KPI, funnel, manba/kanal, dinamika), Savollar tahlili, Crosstab (xi-kvadrat, Spearman), Filtrlar, Sifat (speeder, straight-lining), Eksport.

## Stek va tuzilma

```
apps/api        NestJS: auth, CRUD, dvigatel, bot moduli (grammY), tahlil, eksport
apps/web        Angular + PrimeNG + ECharts: tadqiqotchi paneli + super admin
apps/form       Respondent web formasi
packages/core   Savol turlari (zod), validatsiya, skip logic
infra/          docker-compose, nginx, zaxira
```

Deploy: Docker Compose, Nginx, HTTPS, kunlik `pg_dump`.

## Qabul qilingan qarorlar

| Masala | Qaror |
| --- | --- |
| Ro'yxatdan o'tish | Tadqiqotchilar o'zi ro'yxatdan o'tadi (email tasdiqlash, rate limit, captcha; super admin bloklay oladi) |
| Tarif | Hozir bepul; `plans` jadvali va limit tekshiruvi bitta joyda, to'lov keyin |
| Skip logic | v1 da oddiy "ko'rsatish sharti" |
| Server | Mahalliy server faqat bepul bo'lsa; aks holda xorijiy arzon VPS |
| Tillar | uz, ru, en, qoraqalpoq (kodda ISO kodi `kaa`) |

## Bosqichli reja

1. Poydevor: monorepo, Docker Compose, sxema, migratsiyalar, RLS, `packages/core`.
2. Auth va rollar.
3. Konstruktor (savollar, variantlar, skip logic, nashr, versiya, JSON import).
4. Kanallar: dvigatel, Telegram bot, web forma.
5. Monitoring.
6. Tahlil va eksport.
7. Pilot: [pilot.md](pilot.md).
