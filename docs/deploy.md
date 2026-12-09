# Deploying SurveyLab (free tier)

```
browser ──https──> Cloudflare Pages (Angular app + /api Function) ──https──> VM: Caddy ──> API ──> PostgreSQL
Telegram ──https (webhook)──────────────────────────────────────────────────> VM: Caddy ──> API
```

- **Frontend**: Cloudflare Pages, free. `apps/web/functions/api/[[path]].js` relays `/api/*` to the VM.
  The app and the API therefore share one origin, which the `SameSite=Strict` auth cookies need.
- **API, bot and database**: one Oracle Cloud Always Free VM (Ampere A1, ARM), running Docker Compose
  (`infra/docker-compose.prod.yml`): PostgreSQL, the API, and Caddy for HTTPS.
- **No domain needed**: Caddy gets a Let's Encrypt certificate for `api.<ip-with-dashes>.sslip.io`.

## 1. VM (once)

1. Create an Oracle Cloud account and an instance: *Ubuntu 24.04*, shape *VM.Standard.A1.Flex*
   (e.g. 2 OCPU / 12 GB, within Always Free). Save the SSH key; note the public IP.
2. In the instance's VCN, open TCP **80** and **443** in the security list (Ingress, source 0.0.0.0/0).
3. On the VM:
   ```bash
   sudo iptables -I INPUT 6 -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker $USER && newgrp docker
   git clone https://github.com/AOB-Creator/surveylab.git && cd surveylab
   cp .env.example .env && chmod 600 .env
   ```
4. Fill in `.env`. Generate each secret with `openssl rand -base64 48 | tr -d '/+='`.
   | Variable | Value |
   | --- | --- |
   | `POSTGRES_PASSWORD`, `APP_DB_PASSWORD` | two different random values |
   | `RESPONDENT_HASH_SECRET`, `JWT_SECRET`, `PROXY_SECRET` | random, 32+ characters each |
   | `TELEGRAM_WEBHOOK_SECRET` | random, letters, digits, `_` and `-` only |
   | `API_DOMAIN` | `api.<ip-with-dashes>.sslip.io`, e.g. `api.152-67-10-20.sslip.io` |
   | `ACME_EMAIL` | your email (Let's Encrypt notices) |
   | `APP_URL` | the Pages address, e.g. `https://surveylab.pages.dev` |
   | `SMTP_URL`, `MAIL_FROM` | an SMTP account for verification mails (e.g. Brevo free tier, or Gmail with an app password: `smtps://you%40gmail.com:APP_PASSWORD@smtp.gmail.com:465`) |
   | `TELEGRAM_BOT_TOKEN` | from @BotFather (optional) |
   **Never commit `.env`**, and never paste its values in chats or issues.
5. Start everything, then create the super admin and register the Telegram webhook:
   ```bash
   sh infra/deploy.sh
   # the migrate container has the owner connection; the running API never does
   docker compose -f infra/docker-compose.prod.yml --env-file .env run --rm \
     -e SUPER_ADMIN_EMAIL=you@example.com -e SUPER_ADMIN_PASSWORD='a long passphrase' \
     migrate node dist/scripts/create-super-admin.js
   docker compose -f infra/docker-compose.prod.yml --env-file .env exec api node dist/scripts/set-telegram-webhook.js
   curl https://$(grep ^API_DOMAIN .env | cut -d= -f2)/api/health     # {"status":"ok","db":true}
   ```
6. Daily backups: `crontab -e` and add
   `15 3 * * * cd $HOME/surveylab && COMPOSE_FILE=infra/docker-compose.prod.yml sh infra/backup.sh >> backups/backup.log 2>&1`.
   Dumps go to `backups/` (14 days kept). Copy them off the VM now and then; restore steps: `docs/pilot.md`.

Updates: `cd surveylab && sh infra/deploy.sh` (pulls, rebuilds, restarts; migrations run first).

## 2. Cloudflare Pages (once)

1. Cloudflare dashboard → *My Profile → API Tokens → Create token* with **Account / Cloudflare Pages / Edit**.
2. GitHub → repository → *Settings → Secrets and variables → Actions*: add `CLOUDFLARE_API_TOKEN` and
   `CLOUDFLARE_ACCOUNT_ID` (shown on the Cloudflare dashboard sidebar).
3. Run the *Deploy web* workflow (Actions tab), or push to `first-project`. It creates the Pages
   project `surveylab` and publishes `apps/web`.
4. Cloudflare → *Workers & Pages → surveylab → Settings → Variables and Secrets* (Production):
   `API_ORIGIN` = `https://api.<ip-with-dashes>.sslip.io`, `PROXY_SECRET` = the same value as on the VM
   (type *Secret*). Redeploy once so the Function picks them up.
5. Open `https://surveylab.pages.dev`, sign in as the super admin, create a survey.

## Notes

- Rate limits use the browser's address only when the call carries `PROXY_SECRET`; direct calls to the
  VM are limited by their own address (see `infra/Caddyfile.prod`).
- PostgreSQL is not exposed; only Caddy listens on 80/443.
- Neon (free PostgreSQL) can replace the database container: point `DATABASE_URL` and the migration
  URL at Neon and drop the `postgres` service.
