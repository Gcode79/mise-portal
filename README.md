# Mise Portal

Client portal for creative studios: projects, a payment-locked file vault,
invoicing with Stripe Checkout/Connect, contracts with e-signature, and
client messaging/intake. See `architecture.md` for the auth model and security
principles, and `migrations/README.md` for the schema-change doctrine.

## Stack

- SvelteKit (JavaScript + JSDoc, runes forced — see `vite.config.js`)
- Supabase PostgreSQL + Auth + Storage (RLS everywhere)
- Cloudflare Workers via `@sveltejs/adapter-cloudflare` (`wrangler.toml`)
- Stripe (platform billing + Connect destination charges), Resend email,
  pdf-lib for executed-contract PDFs

## Prerequisites

- Node **22** (pinned in `.nvmrc` and `engines` in `package.json`; CI uses 22)
- npm (lockfile is authoritative — use `npm ci`, not a fresh install)

```sh
npm ci
```

## Environment

Every variable name the app reads is listed in **`.env.example`** (names only,
with the three homes each name lives in). Summary:

- **Worker vars** (`wrangler.toml [vars]`): `PUBLIC_SUPABASE_URL`,
  `PUBLIC_SUPABASE_ANON_KEY`, `PUBLIC_SITE_URL`, `ENVIRONMENT_NAME`,
  `STRIPE_MODE`, the six `STRIPE_PRICE_*` IDs. The runtime reads them from
  `platform.env` at request time (`src/lib/serverEnv.js`) — `$env/dynamic/*`
  compiles to empty objects in this build, so don't use it.
- **Worker secrets** (`npx wrangler secret put NAME`): `SUPABASE_SERVICE_ROLE_KEY`,
  `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET`,
  `RESEND_API_KEY`, `CRON_SECRET`, `GOOGLE_CLIENT_ID/SECRET`,
  `INTUIT_CLIENT_ID/SECRET`.
- **GitHub Actions secrets**: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`,
  `CRON_SECRET`, `DATABASE_URL`, `DATABASE_URL_STAGING`.

For local `npm run dev`, put the names you need in `.env.local` (gitignored);
`serverEnv()` falls back to `process.env` outside a Worker request.

Staging (`wrangler.toml [env.staging]`) currently ships placeholder Stripe
price IDs (`price_PLACEHOLDER_TEST_*`) — staging deploys render, but
checkout/signup against Stripe will fail until real test prices are filled in.

## Develop

```sh
npm run dev        # vite dev
npm run check      # svelte-kit sync + svelte-check (JSDoc types)
npm test           # node --test, tests/**/*.mjs (1,400+ cases)
npm run build      # production build (adapter-cloudflare output)
```

`npm run test:live` runs the live Supabase Storage regression test
(`tests/storage-vault-delete-api.live.mjs`); it needs the `QA_*` env names in
`.env.example` and touches one synthetic object only.

Mint a magic-link action URL for one named user (staging/QA):

```sh
SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… SITE_URL=… \
  npm run generate:link -- user@example.com
```

## Database migrations

Schema changes ship **only** as numbered files in `migrations/`, applied by
the tracked runner — never raw SQL in the Supabase editor (that is how
phantom schema drift happens; see `migrations/README.md`).

```sh
DATABASE_URL=<postgres connection string> npm run migrate:status  # read-only plan
DATABASE_URL=<postgres connection string> npm run migrate         # applies in order
```

Each file's SQL and its `supabase_migrations.schema_migrations` ledger row
commit in one transaction; a failure halts nonzero and blocks deploy.

## Deploy

Production normally deploys through CI (`.github/workflows/deploy.yml`:
test → migrate → deploy → smoke check, on merge to `main`). The manual
equivalent is:

```sh
npm run deploy     # npm run migrate && npx wrangler deploy
```

Requires `DATABASE_URL` set and an authenticated `wrangler` whose account
matches the `account_id` pin in `wrangler.toml` (verify the pin before every
deploy — merges have dropped it before).

Separate workers, deployed manually (not by CI):

```sh
npx wrangler deploy --config wrangler.consumer.toml    # queue consumer -> Zapier/OpenCode webhooks
```

Cron sweeps (invoice reminders, retainers, message digests, storage cleanup)
run from **GitHub Actions schedules** (`.github/workflows/*-reminders.yml`
et al.) — verified 2026-12-31 (Astro) as the only live scheduler. A
Cloudflare scheduler worker (`workers/invoice-reminder-scheduler.js`) was
never deployed and has been deleted as dead code.

PRs deploy to the staging worker via `.github/workflows/staging.yml`
(Lane A: test → migrate staging DB → deploy `--env staging`).

## Local secret-scan hook

This repo carries a pre-commit hook (`.githooks/pre-commit`) that runs the pinned [gitleaks](https://github.com/gitleaks/gitleaks) **v8.30.1** — the same version CI verifies by checksum — against staged content, using the repo's `.gitleaks.toml`. It is an early catch for commits made in a local clone; the CI security job remains the enforcement of record (pushes that never pass through a local clone, such as Git Data API pushes, bypass local hooks by construction and are gated by CI alone).

One-time setup per clone:

```sh
# install gitleaks v8.30.1 (https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1) on PATH, then:
git config core.hooksPath .githooks
```

## Repo notes

- `skills/` is vendored Stripe AI-assistant reference documentation
  (`skills-lock.json` records provenance/hashes). It is **not** runtime code
  and is never imported by the app.
- `generate-link.mjs` previously lived at the repo root; it now lives at
  `scripts/generate-link.mjs` (`npm run generate:link`).
