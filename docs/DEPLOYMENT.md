# Deployment

How to put the CRM on one Linux server with Nginx and systemd, without Docker. Keep this guide current: every change that adds a setting, a service or a step must update it.

Commands use these example values. Replace them.

| Value | Example |
| --- | --- |
| Address | `crm.example.com` |
| Folder | `/srv/crm` |
| Linux user | `crm` |
| Database and its users | `crm`, `crm_owner`, `crm_app` |

## What runs

| Process | Port | Purpose |
| --- | --- | --- |
| `crm-api` | 4000, local only | The API |
| `crm-worker` | none | Imports, the nightly checks, and the daily clean-up of the order status lookup log |
| `crm-admin` | 3000, local only | The admin panel |
| `crm-website` | 3001, local only | The public website, with pages and prices from the CRM |
| Nginx | 80 and 443 | HTTPS; for the CRM's name it sends `/api/` to the API and the rest to the admin; for the website's name, `/api/v1/public/` to the API and the rest to the website |
| PostgreSQL 16+ or MySQL 8.4 | 5432 or 3306 | All data, sessions and import files |
| `storage/files` | none | Uploaded agreement PDFs (`FILE_STORAGE_DIR`), readable only by `crm` |

Redis, Meilisearch and S3 storage are not used yet ([ADR 0003](adr/0003-database-backed-services.md)). Run **one** API process: rate limits are counted in its memory. A second worker is safe.

A server with 2 CPU cores, 4 GB of memory and 20 GB of disk is a sensible start.

## 1. Prepare the server

Ubuntu or Debian, as an administrator:

```bash
sudo apt update
sudo apt install -y nginx certbot python3-certbot-nginx rsync nodejs npm poppler-utils ocrmypdf tesseract-ocr-eng
sudo npm install -g pnpm@12.28.0
sudo useradd --system --create-home --home-dir /var/lib/crm --shell /bin/bash crm
sudo install -d -o crm -g crm /srv/crm
sudo install -d -o crm -g crm -m 700 /srv/crm/storage /srv/crm/storage/files
sudo install -d -o crm -g crm -m 700 /var/backups/crm
```

The system's Node is needed only to install pnpm. pnpm then downloads the exact Node version for this project.

Open only ports 22, 80 and 443 in the firewall. Do not open 3000, 3001, 4000 or the database port to the internet.

## 2. Create the database

Choose one. The choice is per deployment: changing `DATABASE_URL` later does not move existing data.

Two users keep the history safe. `crm_owner` creates tables. `crm_app` runs the CRM and can only read and change rows.

### PostgreSQL 16 or newer

Install the matching client on the CRM server for backups: `sudo apt install postgresql-client`. `pg_dump` must not be older than the database server.

```bash
sudo -u postgres createuser --pwprompt crm_owner
sudo -u postgres createuser --pwprompt crm_app
sudo -u postgres createdb --owner=crm_owner --encoding=UTF8 --locale=C.UTF-8 --template=template0 crm
sudo -u postgres psql crm <<'SQL'
GRANT USAGE ON SCHEMA public TO crm_app;
ALTER DEFAULT PRIVILEGES FOR ROLE crm_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO crm_app;
ALTER DEFAULT PRIVILEGES FOR ROLE crm_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO crm_app;
SQL
sudo -u postgres psql -c "SHOW server_version" -c "SELECT pg_encoding_to_char(encoding) FROM pg_database WHERE datname = 'crm'"
```

The last command must show version 16 or newer and `UTF8`. `SQL_ASCII` damages names with accents; drop the empty database and create it again.

### MySQL 8.4

MariaDB does not work. Install the client on the CRM server for backups: `sudo apt install mysql-client`.

```sql
CREATE DATABASE crm CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE USER 'crm_owner'@'%' IDENTIFIED BY 'a-long-password';
CREATE USER 'crm_app'@'%' IDENTIFIED BY 'another-long-password';
GRANT ALL PRIVILEGES ON crm.* TO 'crm_owner'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON crm.* TO 'crm_app'@'%';
-- Needed to create triggers while binary logging is on, which is the default.
SET PERSIST log_bin_trust_function_creators = 1;
```

Replace `%` with the CRM server's address when you know it.

### A database on another machine

Use an encrypted connection, because customer data crosses the network. For PostgreSQL add `?sslmode=verify-full` to the URL. For MySQL add `?ssl=true`. Without encryption on a trusted private network, MySQL needs `?allowPublicKeyRetrieval=true`.

## 3. Copy the code

From your computer, in the project folder:

```bash
rsync -a --delete \
  --exclude node_modules --exclude .next --exclude dist --exclude .turbo \
  --exclude .env --exclude resources --exclude storage --exclude test-results \
  ./ you@crm.example.com:/tmp/crm-release/
```

On the server:

```bash
sudo rsync -a --delete --chown=crm:crm \
  --exclude node_modules --exclude .next --exclude dist --exclude .turbo --exclude .env \
  --exclude storage \
  /tmp/crm-release/ /srv/crm/
```

`resources/` holds customer data and stays off the server. Import those files through the admin panel. Keep `--exclude storage`: without it, `--delete` removes every uploaded agreement.

## 4. Settings

```bash
sudo -iu crm
cd /srv/crm
cp -n .env.example .env
chmod 600 .env
openssl rand -base64 48     # for APP_SECRET
nano .env
```

| Setting | Production value |
| --- | --- |
| `DATABASE_URL` | The database with the `crm_app` user. Write `@` in a password as `%40`, `#` as `%23`, `/` as `%2F` |
| `APP_SECRET` | The random text from above. Store a copy in a password manager. Changing it makes every user set up two-factor again |
| `ADMIN_ORIGIN` | `https://crm.example.com`. Several addresses are separated by commas. If the address in the browser is not one of them, every change is refused with `origin_not_allowed` |
| `BUSINESS_TIMEZONE` | The time zone of the business, such as `America/Vancouver` |
| `TRUST_PROXY` | `true`, because Nginx is in front, on the same machine. Without it, all users share one rate limit, and the website's order status page locks for everyone after one visitor's failed lookups. A proxy or CDN on another machine is not trusted, so the same happens there |
| `METRICS_TOKEN` | Optional. At least 16 random characters |
| `FILE_STORAGE_DIR` | `/srv/crm/storage/files`. Uploaded agreements; never inside a folder Nginx serves. `crm-api.service` may write only below `/srv/crm/storage` |
| `OCRMYPDF_PATH` | Leave unset to use `ocrmypdf`. The worker uses it to read scanned agreements, up to a minute each; without it, scans are entered by hand from the preview |
| `WEBSITE_ORIGIN` | The public website, such as `https://www.example.com`, comma-separated if there are several. Browsers on it may call only the public endpoints (`/api/v1/public/*`, with CORS headers); anything else from it is refused with `origin_not_allowed`. This is a browser rule and does not stop scripts, which send no origin: the honeypot, the signed form token, five requests a minute per address and Turnstile protect the form. Set `TURNSTILE_SECRET` in production |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | The mail server for every email: new leads, the install digest, status changes, payouts paid and lead assignments (ADR 0011). Each user picks which they receive under Your account; the digest hour is a business rule. Port 587 uses STARTTLS, which is required; port 465 needs `SMTP_SECURE=true`. Without `SMTP_HOST`, nothing is emailed and leads still arrive in the inbox |
| `WEBSITE_API_URL` | `https://www.example.com/api/v1`: the website's own address, which Nginx passes to the API for `/api/v1/public/` only. The lead form posts there from the visitor's browser. Required when the website runs built (`./run.sh`, `crm-website`): without it, pages with a form fail, because the server's own API address means nothing to a visitor. The same pair of `WEBSITE_REVALIDATE_*` settings must both be set or both left out; the API refuses to start with only one |
| `WEBSITE_REVALIDATE_URL`, `WEBSITE_REVALIDATE_SECRET` | `http://127.0.0.1:3001/api/revalidate` and 32 or more random characters (`openssl rand -hex 32`). After a page, plan or setting is saved, the worker asks the website to refresh, so the change shows at once. Unset: changes show within a minute |
| `TURNSTILE_SECRET` | Optional. The Cloudflare Turnstile secret key. Turnstile protects the lead form only when this is set and the site key is saved under Website settings |

`.env.example` describes every other setting. The API stops at once with a clear message if a setting is missing or wrong.

## 5. Install and build

Still as `crm`, in `/srv/crm`:

```bash
pnpm install --frozen-lockfile
pnpm build
```

## 6. Create the tables and the first user

Run the migrations as the owner, not with the application's user. The leading space keeps the password out of the shell history.

```bash
 DATABASE_URL='postgresql://crm_owner:PASSWORD@localhost:5432/crm' pnpm db:deploy
pnpm db:seed
pnpm create-admin you@example.com "Your Name"
```

- `db:deploy` creates or updates the tables. It is safe to repeat.
- `db:seed` adds roles, agents, sources, products and the first business rules. It never overwrites data, so it is safe to repeat.
- `create-admin` prints a temporary password once. You choose a new password at the first sign-in. Two-factor is your choice: turn it on under Account. A Super Admin can require it for a role on the Users page (Two-factor by role).

## 7. Start the services

As an administrator:

```bash
sudo cp /srv/crm/infra/systemd/crm-* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now crm-api crm-worker crm-admin crm-website
systemctl status crm-api crm-worker crm-admin crm-website
curl http://127.0.0.1:4000/api/v1/health/ready
```

The last command must answer with status `ok`.

## 8. Nginx and HTTPS

Point the domain at the server first. Then:

```bash
sudo cp /srv/crm/infra/nginx/crm.conf /etc/nginx/sites-available/crm
sudo sed -i 's/crm.example.com/YOUR-DOMAIN/' /etc/nginx/sites-available/crm
sudo ln -s /etc/nginx/sites-available/crm /etc/nginx/sites-enabled/crm
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d YOUR-DOMAIN --redirect --hsts
```

HTTPS is required. The sign-in cookie is not sent over plain HTTP in production.

Other systems reach the API with API tokens (ADR 0012) at `https://YOUR-DOMAIN/api/v1/...`, with the header `Authorization: Bearer <token>`. Nginx passes that header unchanged; a proxy or load balancer added in front must too. The website's name sends only `/api/v1/public/` to the API, so tokens do not work there.

Open the domain, sign in, and import the first monthly file under **Imports**.

### The phone app

Agents open `https://YOUR-DOMAIN/m` on their phone and add it to the home screen: in Chrome on Android, menu > **Install app**; in Safari on iPhone, Share > **Add to Home Screen**. It signs in with the same account and shows that agent's installs, orders, a new-order form and pay. The phone icon at the foot of the CRM's side menu opens it too.

A phone offers to install the app only over HTTPS, so this needs step 8. The app keeps nothing personal on the phone: its service worker (`/sw.js`, working only under `/m`) stores only the "No connection" page. Nginx needs no change; do not add long cache headers to `/sw.js`, or phones keep an old worker.

### The public website

How the website works, its routes, its API and its troubleshooting: `docs/WEBSITE.md`.

The website has its own name, such as `www.example.com`. Point it at the server, then:

```bash
sudo cp /srv/crm/infra/nginx/website.conf /etc/nginx/sites-available/website
sudo sed -i 's/www.example.com example.com/YOUR-WEBSITE YOUR-BARE-DOMAIN/; s/www.example.com/YOUR-WEBSITE/g' /etc/nginx/sites-available/website
sudo ln -s /etc/nginx/sites-available/website /etc/nginx/sites-enabled/website
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d YOUR-WEBSITE -d YOUR-BARE-DOMAIN --redirect --hsts
```

Set `WEBSITE_ORIGIN`, `WEBSITE_API_URL` and the two `WEBSITE_REVALIDATE_*` settings (section 4), and restart `crm-api`, `crm-worker` and `crm-website`. Then in the CRM:

1. **Website settings**: the name, phone, email, colours, provinces you serve and the lead form. Save.
2. **Pricing plans**: the plans and prices.
3. **Website pages**: **Add starter pages**, edit each one, tick **Published on the website** and save. The website shows only published pages; until Home is published, its front page says the page is not here.

## 9. Backups

A backup is part of the installation, not an extra.

The MySQL backup must use `crm_owner`; otherwise the protection triggers are left out of the file. Create `/etc/crm-backup.env` with mode 600:

```bash
BACKUP_DATABASE_URL=mysql://crm_owner:PASSWORD@localhost:3306/crm
BACKUP_KEEP_DAYS=30
```

```bash
sudo chmod 600 /etc/crm-backup.env
sudo systemctl enable --now crm-backup.timer
sudo systemctl start crm-backup          # test it now
sudo ls -l /var/backups/crm
journalctl -u crm-backup -n 20
```

The timer runs every day at 08:00 UTC. By hand: `pnpm db:backup <folder>`. Each run also copies new uploaded agreements to `<folder>/files`; a restore needs both the dump and that folder, put back as `FILE_STORAGE_DIR`. For the timer, set `FILE_STORAGE_DIR` in `/etc/crm-backup.env` too if it is not the default.

A file removed by the retention purge ([ADR 0013](adr/0013-personal-data-retention.md)) moves from `<folder>/files` to `<folder>/files-removed/<date>` at the next run, and is deleted once it is older than `BACKUP_KEEP_DAYS`, with the dumps that still list it. Purged data therefore stays in backups for up to `BACKUP_KEEP_DAYS` days (and in any off-site copy as long as that copy keeps it). If `FILE_STORAGE_DIR` holds fewer than half the files of the copy, nothing is moved aside and the backup prints a warning: check the setting and the disk. After restoring a backup, open Data retention and purge again what was purged after the backup was taken.

**Copy the files to another place every day**, encrypted, for example with `restic` or `rclone crypt`. A backup on the same disk does not survive a lost disk. Keep `.env` in a password manager as well.

A nightly copy can lose up to 24 hours of work. The project target is 15 minutes. To reach it, add continuous archiving: pgBackRest for PostgreSQL, or binary logs for MySQL. A managed database with point-in-time recovery also does this.

### Restore

Restore into a new, empty database. Never restore over the live one.

```bash
# PostgreSQL: create crm_restore as in step 2, with its grants, then
pg_restore --no-owner --exit-on-error --host=localhost --username=crm_owner --dbname=crm_restore FILE.dump

# MySQL: create crm_restore with utf8mb4 and utf8mb4_bin, then, as an administrator
gunzip -c FILE.sql.gz | mysql crm_restore
```

Compare the number of orders and the newest audit entry with what you expect:

```sql
SELECT (SELECT COUNT(*) FROM orders), (SELECT MAX(created_at) FROM audit_log);
```

To switch, stop the three services, change the database name in `DATABASE_URL`, and start them.

Practise this every month and write the result in [runbooks/restore-log.md](runbooks/restore-log.md). A backup that was never restored may not work.

## 10. Upgrade

Read `CHANGELOG.md` first. The CRM is unavailable for a few minutes while it builds.

1. `sudo systemctl start crm-backup`, then check that the new file exists.
2. `sudo systemctl stop crm-website crm-admin crm-worker crm-api`
3. `sudo rsync -a --delete --exclude storage /srv/crm/ /srv/crm-previous/`
4. Copy the new code (step 3), then install and build (step 5).
5. Compare `.env.example` with `.env` and add new settings.
6. Run `pnpm db:deploy` as the owner, then `pnpm db:seed`. `CHANGELOG.md` names each new migration under "Upgrade".
7. Copy changed files from `infra/` (steps 7 and 8), then `sudo systemctl daemon-reload`.
8. `sudo systemctl start crm-api crm-worker crm-admin crm-website`, then check `health/ready` and sign in.

## 11. Roll back

Migrations stay compatible with the release before them, so going back one release needs only the old code:

```bash
sudo systemctl stop crm-website crm-admin crm-worker crm-api
sudo rsync -a --delete --exclude storage /srv/crm-previous/ /srv/crm/
sudo systemctl start crm-api crm-worker crm-admin crm-website
```

Restore the database only if its data is damaged. Everything entered after that backup is lost.

If a migration fails, do not start the new version. On PostgreSQL the failed migration is undone by itself. On MySQL it can be half applied: restore the backup from step 10.1.

## 12. Watch it

| What | How |
| --- | --- |
| Is it up? | `https://YOUR-DOMAIN/api/v1/health/ready` from an uptime monitor, every minute |
| Logs | `journalctl -u crm-api -f`, also `crm-worker`, `crm-admin` and `crm-website` |
| One failed request | Search the log for the `requestId` in the error |
| Nightly jobs | `SELECT job, run_date, attempts, finished_at, error FROM job_runs ORDER BY run_date DESC LIMIT 10` |
| Agent pay | The worker posts earned amounts and clawbacks every few seconds and logs `Agent pay: N earned, N taken back`. If Agent pay never updates, check that `crm-worker` runs |
| Backups | `systemctl list-timers crm-backup.timer` |
| Metrics | `curl -H "Authorization: Bearer $METRICS_TOKEN" http://127.0.0.1:4000/metrics` |

Logs contain no customer names, phone numbers or search text.

## Problems

| What you see | Cause and fix |
| --- | --- |
| `The environment is not valid` | The message names the setting in `.env` |
| `origin_not_allowed` on every change | No address in `ADMIN_ORIGIN` is exactly the address in the browser, including `https://` |
| The website form answers `origin_not_allowed`, or the browser console reports a CORS error | `WEBSITE_ORIGIN` does not hold the website's exact address, including `https://` and the port |
| The website says "The website could not load" | `crm-website` cannot reach the API at `API_URL`: `systemctl status crm-api` |
| A saved page or price takes a minute to show | `WEBSITE_REVALIDATE_URL` or `WEBSITE_REVALIDATE_SECRET` is not set, or differs between the API and the website. The System page lists failed `website.changed` messages |
| A user gets no notification emails | The user switched that email off under Your account, the user has no email address, or the mail server is not set. Install digests go out once a day after the hour set in Business rules, only to users with open installs tomorrow in their scope |
| New-lead emails are not sent | `SMTP_HOST` is not set, or the System page lists failed messages: their last error says why. A message is tried five times over about fifteen minutes |
| Sign-in returns to the sign-in page | The site is open over HTTP. Use HTTPS |
| 502 from Nginx | A service is down: `systemctl status crm-api crm-admin crm-website` |
| An import stays on "Checking" | The worker is down: `systemctl status crm-worker` |
| 413 on an import | The file is over 10 MB |
| `permission denied for table` | The migrations did not run as `crm_owner`, or the grants in step 2 are missing |
| `RSA public key is not available` (MySQL) | Use an encrypted connection, or the option in step 2 for a private network |
| `You do not have the SUPER privilege` (MySQL) | Set `log_bin_trust_function_creators` as in step 2 |
| A user lost their phone | Another Super Admin resets two-factor on the Users page |
| The only Super Admin is locked out | `pnpm create-admin another@example.com "Name"` creates a second one |

## On a local network, without a domain

For trying the CRM on an office network. Use HTTPS (step 8) as soon as real customers are in it: over HTTP, others on the network can read passwords and customer data.

Set these in `.env`, with the computer's own address:

```bash
APP_SECRET=...                           # openssl rand -base64 48
ADMIN_ORIGIN=http://192.168.1.10:3000,http://localhost:3000
WEBSITE_ORIGIN=http://192.168.1.10:3001,http://localhost:3001
WEBSITE_API_URL=http://192.168.1.10:4000/api/v1
HOST=0.0.0.0
TRUST_PROXY=true
SECURE_COOKIES=false
```

Do steps 5 and 6. Then, to run everything in one terminal:

```bash
./run.sh              # builds, then starts the API, the worker, the admin and the website
./run.sh --no-build   # starts the last build
./run.sh dev          # development mode, reloads on change
```

The output of each is prefixed with `[api]`, `[worker]`, `[admin]` or `[website]`. Ctrl+C stops them all, and if one stops, `run.sh` stops the others. It refuses to start while ports 4000, 3000 or 3001 are in use. `ADMIN_PORT` and `WEBSITE_PORT` in `.env` change the admin and website ports for `run.sh` only.

To keep them running without a terminal, start the three processes as your own user instead. They restart after a crash, but not after a reboot.

```bash
cd /srv/crm
NODE="$PWD/node_modules/.bin/node"
run() { systemd-run --user --unit="$1" --working-directory="$PWD/$2" -p Restart=always -p RestartSec=5 -E NODE_ENV=production "$NODE" "${@:3}"; }
run crm-api api dist/main.js
run crm-worker api dist/worker.js
run crm-admin admin node_modules/next/dist/bin/next start --hostname 0.0.0.0 --port 3000
run crm-website website node_modules/next/dist/bin/next start --hostname 0.0.0.0 --port 3001
```

Over plain HTTP the phone app at `/m` works in the browser, but phones do not offer to install it.

Open `http://192.168.1.10:3000`, and the website at `http://192.168.1.10:3001`. The API is at `http://192.168.1.10:4000/api/v1`. People must use exactly one of the addresses in `ADMIN_ORIGIN`.

- Logs: `journalctl --user -u crm-api -f`
- Stop: `systemctl --user stop crm-api crm-worker crm-admin crm-website`
- Keep running after you sign out: `sudo loginctl enable-linger $USER`

## Docker

Not used yet. All settings come from the environment, so containers can be added without code changes.
