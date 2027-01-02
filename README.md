# FlipGloss

(The repository keeps its first name, `MyVocab`.)

Learn words and expressions in a **shrinking loop** of flip cards. English and Hebrew first.
Each round shows only the cards you still don't know, until nothing is left. The full
specification (the PRD, cited in the code as "PRD §…") and the implementation decisions (the "D-0xx"
references) are kept in the private content repository. The design concepts are in
[`ARCHITECTURE.md`](./ARCHITECTURE.md); every database table, its relationships and example
queries are in [`DATABASE.md`](./DATABASE.md); what is backed up, how often and for how long is in
[`BACKUP-POLICY.md`](./BACKUP-POLICY.md).

> **Vocabulary privacy:** this repository is public and contains **no real vocabulary**.
> Content lives only in the private `MyVocab-Content` repository and in the app's database.
> CI enforces this with `pnpm check:no-vocabulary`.

## What it does

- **Learners** pick languages and a topic (or just press Start), then go through flip cards: Hints
  on the front, Flip to see the back, Know / Don't know. Guests get 5 cards per practice.
- **Signed-in learners** (Google) choose 10–50 cards per practice:
  - **Known terms** are remembered and kept out of future practices in the direction they were
    marked in; "My known terms" lets them bring terms back.
  - **Saved cards:** a bookmark saves a card to "My saved cards", which can also be practised.
  - **Progress** is sent in one request at the end of each practice.
  - **Idle practices:** a practice left idle gets a gentle knock every few minutes and ends after an hour (both
    admin settings); what was marked is kept.
- **Admins:**
  - **Content:** terms and their meanings (each term attaches to shared meanings, so one entry serves
    every direction: translations, glosses, synonyms, hints), with a New term page and bulk
    topics.
  - **Everything else:** topics, languages, users and settings; CSV imports, Trash and the audit
    log; the API docs (Swagger).
  - **Protection:** the admin area has **two locks**, the admin role and Cloudflare Access.

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>React SPA] -- static files --> W
  B -- /api/* JSON --> W[Cloudflare Worker<br/>Hono API + Workers Assets]
  W --> D[(Cloudflare D1<br/>SQLite)]
  W -- sign-in --> G[Google OAuth]
  W -- guest bot check --> T[Turnstile]
  A[Admin] -- /admin* --> CA[Cloudflare Access<br/>one-time PIN] --> W
```

One Worker serves the built SPA and `/api/*` from the same origin. The practice runs entirely in the
browser after `POST /api/practices` returns the cards; its known marks and saves go back in one
request at the end. Ready cards and practice data are derived from the vocabulary whenever it
changes. The hourly cron purges the Trash and old usage counters, and finishes any derived data
still waiting.

| Part  | Technology                                                                                       |
| ----- | ------------------------------------------------------------------------------------------------ |
| Web   | React 19, Vite, Tailwind CSS v4, React Router, TanStack Query                                    |
| API   | Hono on Cloudflare Workers, Better Auth (Google), Zod contracts                                  |
| Data  | Cloudflare D1 (SQLite) with Drizzle ORM; terms tied by shared meanings ([tables](./DATABASE.md)) |
| Tests | Vitest (unit, Worker integration, component), Playwright (E2E, axe accessibility)                |

```
apps/web            React SPA (learner pages + lazy-loaded admin area)
apps/api            Cloudflare Worker: routes → services → repositories → D1
  migrations/       D1 migrations (applied by the deploy workflow)
  scripts/          db:seed, db:export, db:rebuild-derived (run on your computer only)
packages/core       pure domain logic: practice engine, card builder, term validation, CSV
packages/contracts  Zod request/response schemas shared by web and API
e2e/                Playwright tests (synthetic data only)
seed/sample.csv     ≤ 20 obviously fake rows for development and CI
scripts/            repo tooling (no-vocabulary guard, E2E server)
```

## Local setup (Windows, macOS, Linux)

Prerequisites: [Node.js](https://nodejs.org) 22.12+ and Git. Commands work in PowerShell, Git Bash
and any Unix shell.

```sh
corepack enable pnpm                              # once: the pnpm version pinned in package.json
pnpm install
cp apps/api/.dev.vars.example apps/api/.dev.vars  # PowerShell: Copy-Item apps/api/.dev.vars.example apps/api/.dev.vars
pnpm db:seed                                      # local database: migrations + vocabulary
pnpm dev                                          # http://localhost:5173
```

- Edit `apps/api/.dev.vars`: replace `BETTER_AUTH_SECRET`, `USAGE_HASH_SECRET` and
  `PRACTICE_TOKEN_SECRET` with long random strings (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). The
  Turnstile values are Cloudflare's always-pass test keys.
- `pnpm db:seed` loads `../MyVocab-Content/starter.csv` if the private content folder is next to
  this one (set `CONTENT_DIR` to use another folder); otherwise the synthetic `seed/sample.csv`.
- **Google sign-in locally:** create a Google OAuth client (see [Owner setup](#owner-setup-guide),
  step 3), put its id and secret into `.dev.vars`, and put your email into `ADMIN_EMAILS` to be an
  admin. The admin area opens at <http://localhost:5173/admin> (Cloudflare Access is skipped in
  development).

## Scripts

| Command                     | What it does                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------- |
| `pnpm dev`                  | Applies local D1 migrations, then Vite dev server + `wrangler dev` (local Worker and local D1) |
| `pnpm build`                | Builds the SPA into `apps/web/dist`                                                            |
| `pnpm lint` / `pnpm format` | ESLint / Prettier                                                                              |
| `pnpm typecheck`            | TypeScript in every package                                                                    |
| `pnpm test`                 | Unit, Worker integration, component and script tests                                           |
| `pnpm e2e`                  | Playwright end-to-end tests (desktop + mobile, synthetic data)                                 |
| `pnpm check:no-vocabulary`  | Fails if vocabulary, DB dumps or exports would enter this repo                                 |
| `pnpm db:seed`              | Imports a CSV into the local database (see below)                                              |
| `pnpm db:export`            | Exports the database on your computer (see below)                                              |
| `pnpm db:rebuild-derived`   | Rebuilds the ready cards and practice data from the vocabulary (`--remote` for production)     |

**Wrangler** is Cloudflare's command-line tool, installed with the API package
(`apps/api`). It runs the Worker and a local D1 database on your computer (`wrangler dev`),
applies database migrations, stores secrets (`wrangler secret put`) and deploys (`wrangler deploy`).
Its configuration, `apps/api/wrangler.jsonc`, describes the Worker: the SPA assets, the D1 binding,
rate limits, the hourly cron and the non-secret settings. Commands that touch production need
`wrangler login` once.

## Testing

- `pnpm test` runs: `packages/core` unit tests (coverage must stay ≥ 90%), Worker integration
  tests against a local D1 with the real migrations (`apps/api/test`), component tests
  (`apps/web`), and script tests (`db:seed` / `db:export` round trip on throw-away databases).
- `pnpm e2e` builds the SPA, seeds a separate local database with `seed/sample.csv` only, starts
  `wrangler dev` in test mode and runs the Playwright suite on a 1280×800 and a 390×844 viewport:
  guest practice, known terms and saved cards (one progress request per practice), the idle flow,
  the admin term editor, New term, bulk topics and Trash, CSV import, an axe accessibility scan
  of every page, keyboard-only use and the security headers. Two spec files run at a time
  (`E2E_WORKERS` changes it); the admin specs run alone at the end, since they change what every
  page shows. The seeded database is kept in `apps/api/.wrangler/e2e-seeded` and made again only
  when the migrations, the seed data or the API code change. The first run needs
  `pnpm exec playwright install chromium`.
- CI (`.github/workflows/ci.yml`) runs all of it except `pnpm e2e` on every pull request and push;
  the end-to-end tests run locally before every push. It never sees real vocabulary or secrets.

## Content workflow

```
MyVocab-Content (private repo)          MyVocab (this repo)               D1 (live data)
  starter.csv, imports/*.csv  ──▶  pnpm db:seed --file … [--remote]  ──▶
                                   Admin → Import (dry run, commit)  ──▶
  snapshots/vocabulary-*.csv  ◀──  pnpm db:export --content-only     ◀──
```

- D1 is the live copy. Admin edits happen there; imports only **add** (they never delete or
  overwrite), so re-importing an edited CSV doesn't change existing entries.
- Keep the content repository **private**. The app never reads from GitHub.
- CSV format: one row per term in a meaning (the `meaning` cell ties a meaning's rows together),
  `|` between list entries; download the template in Admin → Import. In Excel, save as **CSV UTF-8
  (Comma delimited)**.
- Backups run daily from the private content repository: see the [backup policy](./BACKUP-POLICY.md).

## Export & migrate your data

Your data is never locked in. `pnpm db:export` runs **on your own computer** (never in this
repository's GitHub Actions, never through a public service) and writes plain files you can open, keep, or load into
another database.

### Before you start

1. Install the prerequisites from [Local setup](#local-setup-windows-macos-linux) and run
   `pnpm install` once.
2. For the **production** database, sign in to Cloudflare once:
   ```sh
   pnpm --filter @myvocab/api exec wrangler login
   ```
   A browser window opens; approve access for your Cloudflare account. (Exports from your
   **local** development database need no login.)

### The commands

| Command                                             | What you get                                                                             |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `pnpm db:export`                                    | A **full export** of the production database                                             |
| `pnpm db:export -- --local`                         | The same, from your local development database                                           |
| `pnpm db:export -- --content-only`                  | Only the vocabulary CSV, written to `../MyVocab-Content/snapshots/vocabulary-<date>.csv` |
| `pnpm db:export -- --content-only --out <file.csv>` | Only the vocabulary CSV, to the file you choose                                          |
| `pnpm db:export -- --out <folder>`                  | A full export into the folder you choose                                                 |
| `pnpm db:export -- --no-personal-data`              | A full export without personal data (no users, sessions, known terms or saved cards)     |

> ⚠️ A **full export contains personal data** (user emails, names, sessions, known terms, saved
> cards) unless you add `--no-personal-data`, which refuses to write if any would remain. It goes to the
> git-ignored `exports/` folder of this repository. Keep it private and never commit or upload it.
> The command refuses to write a full export into the content repository. Only the
> `--content-only` CSV belongs there.

### What's in a full export

`exports/myvocab-export-<YYYY-MM-DD-HHmm>/` plus a `.zip` of the same folder:

| File                    | What it is                                                                                                                                            |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `README.md`             | A guide to this export: every table with its columns, types and relations                                                                             |
| `manifest.json`         | Export time, app version, schema version (last migration), rows per table                                                                             |
| `sqlite/schema.sql`     | The tables and indexes (SQLite / D1)                                                                                                                  |
| `sqlite/data.sql`       | Every row as `INSERT` statements, except the derived tables'                                                                                          |
| `sqlite/myvocab.sqlite` | A ready SQLite database with the schema and every exported row: open it in any SQLite tool                                                            |
| `json/<table>.json`     | One file per table, an array of rows. JSON columns are real JSON arrays/objects; every timestamp `x_at` (milliseconds) also has a readable `x_at_iso` |
| `csv/vocabulary.csv`    | The live vocabulary (no Trash) in the import format: open it in Excel or import it again                                                              |

### Load it into SQLite

`sqlite/myvocab.sqlite` is ready to open. To build one yourself with the
[`sqlite3`](https://sqlite.org/download.html) command-line tool:

```sh
cd exports/myvocab-export-2026-11-16-1430
sqlite3 myvocab.db < sqlite/schema.sql
sqlite3 myvocab.db < sqlite/data.sql
sqlite3 myvocab.db "SELECT lang, text FROM terms LIMIT 5;"
```

To load it into another D1 database instead:
`wrangler d1 execute <database> --remote --file sqlite/schema.sql`, then the same with
`sqlite/data.sql`.

The derived tables (ready cards, the practice pool and counts, what terms are missing, search
words) are not in the export: they are made from the other tables. After loading an export into
FlipGloss, run `pnpm db:rebuild-derived` (with `--remote` for production); until then practices find
no cards.

### Load it into PostgreSQL

The `json/` files work with any database. The export's own `README.md` contains a complete worked
example: `CREATE TABLE` statements (lists as `jsonb`) and a short Node script that reads the
`json/` files of the languages, topics, terms, meanings, glosses and their links, and inserts
them with the `pg` package:

```sh
npm install pg
DATABASE_URL=postgres://user:password@localhost:5432/myvocab node load.mjs
```

### Take a vocabulary snapshot into the private content repository

The daily backups ([backup policy](./BACKUP-POLICY.md)) don't need this. It is for a CSV you want to
keep or re-import by hand; a committed CSV stays in the repository's history until you remove it.

```sh
pnpm db:export -- --content-only
cd ../MyVocab-Content
git add snapshots
git commit -m "Vocabulary snapshot"
git push
```

The snapshot holds only the vocabulary (terms, meanings, glosses, topics, hints, synonyms,
flags): no users, known terms, saved cards, audit log or settings.

### Restore a snapshot (or load any CSV)

```sh
pnpm db:seed -- --file ../MyVocab-Content/snapshots/vocabulary-2026-11-16.csv            # local
pnpm db:seed -- --file ../MyVocab-Content/snapshots/vocabulary-2026-11-16.csv --remote   # production
```

Imports only **add**: terms are matched by language and text, meanings by their id; what already
exists gets missing entries appended and is never overwritten or deleted. Importing a snapshot into
an empty database reproduces the same content, and the import builds the ready cards and practice
data itself (this round trip is tested). `--remote` writes to production and asks you to type
`SEED PRODUCTION` first.

## Deployment

- **CI** (`ci.yml`): every pull request and push. **CodeQL** (`codeql.yml`): code scanning.
  **Dependabot** (`.github/dependabot.yml`): weekly npm and GitHub Actions updates.
- **Deploy** (`deploy.yml`): starts only once **CI has passed** on a push to `main`, on the commit
  CI checked (or with "Run workflow", which runs the checks itself), then **waits for your Approve
  click** in the GitHub `production` Environment. After approval it applies D1 migrations (`wrangler d1 migrations apply myvocab-prod --remote`) and deploys
  the Worker (`wrangler deploy`). It never seeds, exports or prints data.
- `wrangler.jsonc` defaults to **production** and fails closed: the app refuses to serve until
  Cloudflare Access, an https `APP_URL` and real Turnstile/Google settings are configured. Local
  development overrides these in `.dev.vars`.

## Owner setup guide

Everything below is done once, by you, in your own accounts. Nothing here costs money on the free
plans (Workers Free, D1, Turnstile, Zero Trust ≤ 50 users, GitHub Free).

1. **Cloudflare account**: create it at <https://dash.cloudflare.com> and turn on two-factor
   authentication (My Profile → Authentication).
2. **GitHub repositories** (2FA on): `MyVocab` **public** (this code) and `MyVocab-Content`
   **private** (the vocabulary). With the GitHub CLI:
   ```sh
   gh repo create MyVocab --public --source . --push
   cd ../MyVocab-Content
   gh repo create MyVocab-Content --private --source . --push
   ```
   Public repos get **secret scanning**, **push protection** and **Dependabot alerts** on by
   default. Turn on the one that isn't: `MyVocab` → Settings → **Advanced Security** → Dependabot →
   **Dependabot security updates** → Enable. (Check all four with
   `gh api repos/<you>/MyVocab --jq .security_and_analysis`.)
3. **Google OAuth client** (Google Cloud Console → APIs & Services → Credentials → Create
   credentials → OAuth client ID → Web application). Authorized redirect URIs:
   - `http://localhost:5173/api/auth/callback/google` (local: the Vite dev server forwards `/api`)
   - `https://<your-app-host>/api/auth/callback/google` (your own domain, or
     `myvocab.<subdomain>.workers.dev`)

   Scopes: the defaults (`openid`, `email`, `profile`). Keep the client id and secret for step 6.
   Until the app is deployed, leave the consent screen in **Testing** and add yourself under
   Audience → **Test users** (local sign-in works). After the first deploy, fill in Branding →
   home page `https://<your-app-host>/` and privacy policy `https://<your-app-host>/privacy`, add
   the authorized domain, then Audience → **Publish app**.

4. **D1 database**:

   ```sh
   pnpm --filter @myvocab/api exec wrangler login
   pnpm --filter @myvocab/api exec wrangler d1 create myvocab-prod
   ```

   Paste the printed `database_id` into `apps/api/wrangler.jsonc` (`d1_databases[0].database_id`)
   and commit it (it isn't a secret). Your app's address is shown in the dashboard under Workers →
   Settings → Subdomain: `myvocab.<subdomain>.workers.dev`.

   **Your own domain** (optional): register it with Cloudflare (Domain Registration → Register
   Domains) or add it as a zone, and use it as `APP_URL` (step 6): each deploy then attaches it to
   the Worker as a Custom Domain (`wrangler deploy --domain`). The workers.dev address stays on and
   sends its pages on to `APP_URL` (`apps/web/src/lib/app-host.ts`), since signing in works only at
   `APP_URL`. Moving an existing app to a domain: first add the new address in Google (step 3),
   Turnstile (step 5) and Access (step 7), and the zone permission to the deploy token (step 8);
   everyone signs in again once, and guests start again (their progress is kept per address).

5. **Turnstile** (dashboard → Turnstile → Add widget): mode **Invisible** (or Managed), hostnames:
   your app host and `localhost`. Keep the site key and the secret key.
6. **Worker configuration.** In `apps/api/wrangler.jsonc` → `vars`, set `APP_URL`
   (`https://<your-app-host>`), `TURNSTILE_SITE_KEY`, and (after step 7) `CF_ACCESS_TEAM_DOMAIN` and
   `CF_ACCESS_AUD`, then commit. Set the secrets (each command asks for the value):
   ```sh
   cd apps/api
   pnpm exec wrangler secret put BETTER_AUTH_SECRET     # a long random string
   pnpm exec wrangler secret put USAGE_HASH_SECRET      # another long random string
   pnpm exec wrangler secret put GOOGLE_CLIENT_ID
   pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET
   pnpm exec wrangler secret put ADMIN_EMAILS           # your email(s), comma-separated
   pnpm exec wrangler secret put TURNSTILE_SECRET_KEY
   pnpm exec wrangler secret put PRACTICE_TOKEN_SECRET  # another long random string
   ```
   Random strings: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
   (If the Worker doesn't exist yet, `wrangler secret put` offers to create it.)
   Later, every token, secret and key, why it exists, when it expires and how to renew it are on the admin's
   **System → Secrets** page (values are never shown there).
7. **Cloudflare Access** (Zero Trust dashboard; choose a team name on first visit, e.g.
   `myvocab` → team domain `myvocab.cloudflareaccess.com`):
   - Settings → Authentication → Login methods: enable **One-time PIN**.
   - Access → Applications → Add → **Self-hosted**. Application domain: your app host, path
     `admin`; add a second destination: your app host, path `api/admin`. Session duration: e.g. 24 h.
   - Policy: Action **Allow**, Include → **Emails** → your admin email(s).
   - Open the application's Overview and copy the **Application Audience (AUD) tag** into
     `CF_ACCESS_AUD`; put the team domain into `CF_ACCESS_TEAM_DOMAIN` (step 6).
8. **Cloudflare API token for deploys** (My Profile → API Tokens → Create token → Custom):
   permissions **Account → Workers Scripts → Edit**, **Account → D1 → Edit**,
   **Account → Account Settings → Read**; Account resources: only your account. With your own
   domain, also **Zone → Workers Routes → Edit**, Zone resources: that domain. Copy the token and
   your **Account ID** (dashboard → Workers & Pages → right sidebar).
9. **GitHub Environment `production`** (`MyVocab` → Settings → Environments → New environment):
   - Required reviewers: **you**. Deployment branches: **main** only.
   - Environment secrets: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (step 8).
10. **Protect `main`** (Settings → Rules → Rulesets → New branch ruleset, target: default branch):
    require a pull request before merging, require status checks to pass ("Lint, typecheck, test,
    build" from CI and "Analyze" from CodeQL), block force pushes, restrict deletions.
11. **First deploy**: merge to `main`, open Actions → Deploy, click **Review deployments →
    Approve**. The workflow applies the migrations and deploys.
12. **Production vocabulary**: review `../MyVocab-Content/starter.csv` (Hebrew and English
    quality), then seed it:
    ```sh
    pnpm db:seed -- --file ../MyVocab-Content/starter.csv --remote
    ```
13. **Check it** on a phone and a desktop: play a practice as a guest (Turnstile is invisible), sign in
    with Google, mark a term as known and find it in My known terms. Open `/admin`: Cloudflare
    Access asks for a one-time code first; a non-admin email is refused; a signed-in non-admin calling
    `/api/admin/stats` gets 403. In the D1 dashboard, rows read/written stay far below the free
    limits.
14. **Until step 16 is done**: from time to time, `pnpm db:export -- --content-only` and commit the
    snapshot to the private repository (see [Export & migrate](#export--migrate-your-data)). After
    that, the daily backups cover it.
15. **Usage meters** (optional; the admin Usage page): profile icon → My Profile → API credentials →
    API tokens → Create token → **Start from scratch** → **Start with an Account policy**. Permission:
    **Account Analytics → Read**, nothing else; resource: your account; no IP filter. Then:
    ```sh
    cd apps/api
    pnpm exec wrangler secret put CF_ACCOUNT_ID        # dashboard address: dash.cloudflare.com/<account id>/…
    pnpm exec wrangler secret put CF_ANALYTICS_TOKEN   # the token
    ```
    For local development put the same two lines in `apps/api/.dev.vars`; tests never use them. In the admin
    Settings, set **Cloudflare plan** to match your account. Without the token the Usage page shows the
    database size only. For the admin **Logs** page, add **Account → Workers Observability → Read**
    to the same token (edit the token → **+ Add more**; its value stays the same).
16. **Backups** (optional; the admin Backups page): the private content repository's `Backups` workflow
    makes the daily backups ([what and how long](./BACKUP-POLICY.md)) and reports each run to the app.
    Its header lists the secrets it needs.
    The app needs one of them as well, plus **Account → D1 → Read** added to the step 15 token (for the
    Time Travel check):
    ```sh
    cd apps/api
    pnpm exec wrangler secret put BACKUP_REPORT_SECRET   # the same value as in the workflow's secrets
    ```
    Without it the Backups page says it isn't set up and reports are refused. The same workflow also
    sends the GitHub repositories' sizes once a day for the admin **Storage** page, signed with this
    secret (`pnpm storage:report`).
17. **Outage alerts** (optional): the app can't report that it is down, so a free external uptime
    monitor (for example UptimeRobot or Better Stack) checks it from outside. Create an HTTP(S)
    monitor for `https://<your app>/api/health` every 5 minutes, expecting status 200, and set its
    alert contact to your email. It needs no domain; nothing is installed in the app. `/api/health`
    answers without reading the database, so it catches the app being down, not a slow database
    (the Usage page shows that).

## Restore with D1 Time Travel

D1 keeps a point-in-time history of the production database: always on and free; its window is in
the [backup policy](./BACKUP-POLICY.md). `wrangler d1 info myvocab-prod` should show `version: production`
(older `alpha` databases only have snapshot backups). Restoring
replaces the whole database with its state at that moment, so take a full export first if you are
unsure.

```sh
cd apps/api
pnpm exec wrangler d1 time-travel info myvocab-prod                              # current bookmark
pnpm exec wrangler d1 time-travel info myvocab-prod --timestamp=2026-11-16T14:30:00Z
pnpm exec wrangler d1 time-travel restore myvocab-prod --timestamp=2026-11-16T14:30:00Z
# or: pnpm exec wrangler d1 time-travel restore myvocab-prod --bookmark=<bookmark>
```

The restore prints a bookmark of the state you replaced, so you can undo it with
`--bookmark=<that bookmark>`. For vocabulary only, you can also re-import a snapshot with
`pnpm db:seed -- --file <snapshot.csv> --remote` (imports only add).

## Logs and troubleshooting

| Where                                                     | What it shows                                                                                                                  |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Admin **Logs** page                                       | The Worker logs below, read from Cloudflare: problems or everything, last hour to 3 days, or one request by `cf-ray` (step 15) |
| Cloudflare dashboard → Workers & Pages → `myvocab` → Logs | Every request, unhandled errors, the hourly cron result and backup/maintenance failures; kept ~3 days on the free plan         |
| `cd apps/api && pnpm exec wrangler tail myvocab`          | The same, live (nothing from the past): useful while reproducing a problem                                                     |
| Admin **Usage**, **Audit log** and **Backups** pages      | Daily API calls and server errors, admin actions and limit events, backup runs: _when_, not _why_                              |
| GitHub → Actions (or `gh run view <id> --log-failed`)     | CI, deploy and backup workflow runs                                                                                            |
| Browser DevTools → Console / Network                      | Errors in the page itself, which never reach the server; each `/api` call's status                                             |

Worker logs never contain term text or request bodies. An unhandled error is logged as
`{ name, method, path, requestId }`, where `requestId` is the request's **`cf-ray`**: an ID Cloudflare
gives every request and returns as a response header (e.g. `cf-ray: 8f3a1b2c4d5e6f70-TLV`; the suffix
is the Cloudflare data centre). It holds no personal data. To trace a failure: DevTools → Network →
the failing `/api/...` call → Response Headers → copy `cf-ray`, then paste it into the admin Logs
page (or search the Cloudflare Logs for it) within ~3 days.

## Free-tier limits to watch

| Service             | Free limit (re-check Cloudflare's pricing pages)    | How FlipGloss stays inside it                                                                       |
| ------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Workers             | 100,000 requests/day, 10 ms CPU per request         | Static files are free; the practice runs in the browser                                             |
| D1                  | 5 M rows read/day, 100,000 rows written/day, 500 MB | Ready cards and a practice pool; one progress request per practice; no writes from blocked requests |
| Turnstile           | Free                                                | Guests only                                                                                         |
| Zero Trust (Access) | 50 users                                            | Admins only                                                                                         |

The admin **Usage** page shows each of these against its limit, with today's pace and a 30-day trend (step 15 of
the owner setup). The dashboard also shows limit events from the last 24 hours. If you outgrow the free plan,
Workers Paid ($5/month) raises the limits; nothing in the code has to change.

## Security and privacy in short

- Admin area: the admin role (database session) **and** a verified Cloudflare Access token
  (production), checked on every `/api/admin` request. Every admin change is audit-logged in the
  same database transaction.
- Guests: invisible Turnstile, 5 cards per practice, hourly cap per hashed IP. Learners: daily card
  cap. Burst limits per minute with the Workers Rate Limiting binding.
- Strict Content Security Policy and security headers on every response; `/api/*` is never cached
  or indexed. CSRF: SameSite cookies, Origin and Content-Type checks on every change.
- Stored personal data: Google id, email, name and picture link, known terms, saved cards, usage
  counters. No
  IP addresses, browser details or Google tokens. Users can delete their account at any time.

## Licence

Copyright (c) 2026 Amir Kadoorie. **All rights reserved.** The code is public to read, but it is
not open source: copying, modifying, distributing or using it requires written permission. See
[`LICENSE`](./LICENSE). Third-party packages keep their own licences
([`third-party-licenses.txt`](./apps/web/public/third-party-licenses.txt)).
