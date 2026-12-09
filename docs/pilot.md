# 7-bosqich: Pilot

Maqsad: SurveyLab'ni haqiqiy serverga qo'yish, 2-3 tadqiqotchi bilan haqiqiy so'rovnoma o'tkazish va
keng ochishdan oldin nima ishlamayotganini topish.

## 1. Server

| | Tavsiya |
| --- | --- |
| Server | 2 vCPU, 4 GB RAM, 40 GB SSD; Ubuntu 24.04 (pilot uchun arzon VPS yetarli) |
| Domen | Masalan `survey.example.uz`; DNS'da serverning IP manziliga `A` yozuv |
| Portlar | Tashqaridan faqat 22 (SSH), 80 va 443 ochiq; PostgreSQL va API tashqariga chiqmaydi |
| Dastur | Docker Engine va Docker Compose plugin |

```bash
sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw allow 443/udp && sudo ufw enable
```

## 2. O'rnatish

```bash
sudo git clone https://github.com/AOB-Creator/surveylab.git /opt/surveylab
cd /opt/surveylab
sudo infra/init-env.sh survey.example.uz     # .env: domen, barcha parol va kalitlar tasodifiy yaratiladi
sudo nano .env                              # SMTP_URL va TELEGRAM_BOT_TOKEN ni qo'shing
```

`.env` dagi qiymatlar (skript ko'pini o'zi to'ldiradi):

| O'zgaruvchi | Qiymat |
| --- | --- |
| `DOMAIN` | `survey.example.uz` (HTTPS sertifikati Let's Encrypt'dan avtomatik olinadi) |
| `POSTGRES_PASSWORD`, `APP_DB_PASSWORD` | Har biri alohida uzun tasodifiy parol |
| `RESPONDENT_HASH_SECRET` | Uzun tasodifiy qator. **Keyin o'zgartirmang**: o'zgarsa, davom etayotgan respondentlar tanilmaydi |
| `JWT_SECRET` | Kamida 32 tasodifiy belgi |
| `SMTP_URL`, `MAIL_FROM` | Pochta xizmati. Ularsiz ro'yxatdan o'tish va parolni tiklash havolalari faqat logga yoziladi |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | 4-qadamga qarang |

Tasodifiy qiymat yaratish: `openssl rand -base64 48 | tr -d '/+=' | cut -c1-48`

```bash
sudo docker compose -f infra/docker-compose.yml --env-file .env up -d --build
curl https://survey.example.uz/api/health        # {"status":"ok","db":true}
```

`migrate` xizmati har ishga tushganda yangi migratsiyalarni qo'llaydi va tugaydi; `api`, `web` va `postgres`
server qayta yuklansa ham o'zi ko'tariladi.

## 3. Super admin

Bir marta:

```bash
sudo docker compose -f infra/docker-compose.yml --env-file .env run --rm \
  -e SUPER_ADMIN_EMAIL=siz@example.uz -e SUPER_ADMIN_PASSWORD='uzun parol iborasi' \
  migrate node dist/scripts/create-super-admin.js
```

Buyruq bash tarixida qoladi: undan keyin `history -c` qiling yoki parolni kirgandan so'ng sayt orqali almashtiring.

## 4. Telegram bot

1. @BotFather'da `/newbot`, tokenni `.env` ga `TELEGRAM_BOT_TOKEN` qilib yozing.
2. `TELEGRAM_WEBHOOK_SECRET` ga 16-256 belgili tasodifiy qator (`A-Z a-z 0-9 _ -`).
3. API'ni qayta ishga tushiring va webhook'ni o'rnating:

```bash
sudo docker compose -f infra/docker-compose.yml --env-file .env up -d api
sudo docker compose -f infra/docker-compose.yml --env-file .env run --rm \
  -e PUBLIC_API_URL=https://survey.example.uz api node dist/scripts/set-telegram-webhook.js
```

Respondent havolasi: `https://t.me/<bot>?start=<slug>`, manbani sanash uchun `?start=<slug>_<manba>`.

## 5. Ishga tushgandan keyin tekshiruv

- [ ] `https://DOMAIN/api/health` → `{"status":"ok","db":true}`
- [ ] Brauzerda sayt ochiladi, qulf belgisi bor (HTTPS)
- [ ] Yangi tadqiqotchi ro'yxatdan o'tadi va tasdiqlash xati keladi
- [ ] Super admin `Foydalanuvchilar` sahifasini ko'radi
- [ ] Sinov so'rovnomasi tuziladi va nashr qilinadi
- [ ] Web forma (`/s/<slug>`) telefonda oxirigacha to'ldiriladi
- [ ] Telegram bot orqali shu so'rovnoma oxirigacha to'ldiriladi
- [ ] Monitoringda ikkala javob ko'rinadi, kanal bo'yicha ajratilgan
- [ ] CSV va SPSS eksport yuklanadi va SPSS/Excel'da to'g'ri ochiladi (kirill va o'zbek harflari buzilmagan)
- [ ] Zaxira nusxa olinadi (6-qism) va sinov bazasiga tiklanadi
- [ ] Sinov so'rovnomasini yoping yoki o'chiring

## 6. Zaxira nusxa

Har kuni 03:15 da (UTC bo'yicha server vaqti):

```bash
sudo crontab -e
# 15 3 * * * cd /opt/surveylab && infra/backup.sh >> backups/backup.log 2>&1
```

Nusxalar `backups/` papkasida, `BACKUP_KEEP_DAYS` (standart 14) kundan eskilari o'chiriladi. Server buzilsa
nusxa ham yo'qolmasligi uchun ularni boshqa joyga ham ko'chiring (masalan, haftada bir `rsync` yoki obyekt
xotirasi). Nusxada respondentlarning javoblari bor: kirish faqat administratorga.

**Tiklash** (barcha joriy ma'lumotlar nusxadagisi bilan almashtiriladi):

```bash
C="docker compose -f infra/docker-compose.yml --env-file .env"
sudo $C stop api web
sudo $C exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
sudo $C exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner' < backups/surveylab-YYYYMMDD-HHMMSS.dump
sudo $C up -d
```

Avval tiklashni alohida bazada sinab ko'rish: `createdb restore_check` va `pg_restore ... -d restore_check`.

## 7. Yangilash

```bash
cd /opt/surveylab && sudo git pull
sudo infra/backup.sh
sudo docker compose -f infra/docker-compose.yml --env-file .env up -d --build
```

Loglar: `sudo docker compose -f infra/docker-compose.yml --env-file .env logs -f api`

## 8. Pilot rejasi

| | |
| --- | --- |
| Muddat | 3-4 hafta |
| Ishtirokchilar | 2-3 tadqiqotchi, har biri 1 ta haqiqiy so'rovnoma |
| Hajm | Har bir so'rovnomaga 100-300 javob, ikkala kanal orqali |
| Tillar | Kamida bitta so'rovnoma ikki tilda (masalan uz + ru) |

**1-hafta.** Tadqiqotchilar bilan birga so'rovnoma tuzish; nashrdan oldin har biri o'zi telefonda to'ldirib ko'radi.
**2-3-haftalar.** Javob yig'ish. Har kuni monitoringni ko'rish: tugatish darajasi, qaysi savolda to'xtashadi
(voronka), sifat belgilari (`speeder`, `straight_lining`, `gibberish`).
**4-hafta.** Eksport, tadqiqotchining o'z tahlili (SPSS/Excel), yakuniy suhbat.

**O'lchanadigan narsalar:**

- Boshlaganlarning necha foizi tugatdi (kanal bo'yicha) va qaysi savolda to'xtashdi
- O'rtacha to'ldirish vaqti, telefon va kompyuterda
- Tadqiqotchi so'rovnomani yordamsiz qancha vaqtda tuzdi, qayerda qiynaldi
- Xatolar va sekin sahifalar (`api` logi), server yuklamasi
- Eksport SPSS'da qo'shimcha tahrirsiz ochildimi

**Fikr yig'ish:** har bir tadqiqotchi bilan haftada bir qisqa suhbat; topilgan har bir muammo GitHub issue
sifatida (qadamlar, kutilgan natija, nima bo'ldi, skrinshot). Respondentlar fikri uchun so'rovnoma oxiriga
ixtiyoriy matnli savol qo'shish mumkin.

**Keng ochishga tayyor, agar:**

- [ ] Pilot davomida javoblar yo'qolmadi va bir tadqiqotchi boshqasining ma'lumotini ko'rmadi
- [ ] Kritik xatolar tuzatildi; qolganlari ustuvorlik bo'yicha ro'yxatda
- [ ] Zaxira nusxa har kuni olinmoqda va tiklash kamida bir marta sinalgan
- [ ] Tadqiqotchilar so'rovnomani yordamsiz tuza oladi

## 9. Ochiq masalalar (pilotdan keyin)

- Ro'yxatdan o'tishda captcha hali yo'q (faqat rate limit va email tasdiqlash). Pilotda tadqiqotchilar
  taklif bilan keladi; keng ochishdan oldin qo'shish kerak.
- Qoraqalpoq tilidagi interfeys matnlari hali yo'q (o'zbekchaga qaytadi); so'rovnoma matnlari `kaa` da yozilishi mumkin.
- Server monitoringi va ogohlantirishlar (disk, xotira, `api/health`) uchun tashqi tekshiruv xizmatini ulash.
