# Mise Portal — booking and client management for creative studios

Mise Portal is the client-management product behind [miseportal.com](https://miseportal.com). A studio (photographers and similar creative businesses) runs its client work in one place: projects, a client-facing portal, contracts with completion certificates, invoices and retainers, a private file vault, messaging, and payouts. Studios sign in with Supabase Auth (email/password or Google OAuth); their clients get accounts through cryptographically secure invite links and see only their own project.

> **Scope, stated plainly:** Mise is a working, deployed product with paying-customer plumbing (Stripe subscriptions and invoice payments, signed webhooks), not a demo. It is also a young product under active development: the repository carries its audit and hardening history in `tests/`, and the staging environment exists so changes can be exercised against synthetic data before they reach production. Client access is session-based only — there are no magic-link or tokenized portal URLs; the invite token is used once, to create the account.

## Plans

The pricing source of truth is [`src/lib/pricing.js`](src/lib/pricing.js); Stripe price IDs are mapped from environment variables there and in `wrangler.toml`.

| Plan | Price | Transaction fee (shown with the plan) |
| --- | ---: | ---: |
| Solo | $29/month | 3% |
| Studio | $49/month | 3% |
| White-Label | $99/month | 2% |

Annual prices exist for all three plans (Stripe price IDs supplied via the `STRIPE_PRICE_*_ANNUAL` variables). The transaction fee line is part of the published offer and renders under each plan's Choose button on the pricing page. Change prices only in the pricing source and the Stripe dashboard together, so the page, checkout, and server stay aligned.

## Architecture

```text
Browser ──> Cloudflare Worker "mise-portal" (SvelteKit app, miseportal.com)
              ├─ Supabase (Postgres + Auth + Storage) — production project
              ├─ Stripe (Checkout, subscriptions, invoice payments, webhooks)
              └─ Queue "portal-events-queue" ──> consumer Worker (webhooks/notifications)
Scheduler Worker + scheduled GitHub workflows (invoice reminders, message
digests, retainer invoices, storage cleanup)
Staging: Worker "mise-portal-staging" (workers.dev) on the staging Supabase
project, synthetic data only, Stripe test mode.
```

### Main modules

- **App shell and routes:** `src/routes/` — marketing pages, `/login`, `/signup`, `/dashboard` (studio), `/project/[id]` (the workspace: vault, invoices, contracts, intake), `/project/[id]/certificate/[contractId]` (+`/pdf`), `/invite/[token]`, `/settings`, `/partners`, `/payouts`, `/vault`, and a 49-file `src/routes/api/` surface. Access rules are summarized in [`architecture.md`](architecture.md).
- **Domain logic:** `src/lib/` (85 modules) — `pricing.js` / `stripePlans.js` (plans and Stripe mapping), `billing.js`, `planChange.js`, invoice and retainer helpers, white-label/domain logic, message digest, storage/vault helpers.
- **Database:** PostgreSQL on Supabase. Row Level Security keyed on `auth.uid()` is the tenant-isolation boundary; `public.users` carries the caller's own-row select/update policies. Checked-in migrations live in `migrations/` (67 SQL files, append-only).
- **Auth:** Supabase Auth via `@supabase/ssr`; studios use email/password or Google OAuth; clients carry `ROLE_CLIENT` and are restricted to their invited project.
- **Files:** private Supabase Storage buckets for the vault. Locked files never expose a raw storage URL to the client UI; unlocked files are served through expiring signed URLs generated server-side.
- **Background work:** the app produces into `portal-events-queue` (`PORTAL_EVENTS_QUEUE` binding); `wrangler.consumer.toml` configures the consumer Worker. `wrangler.scheduler.toml` and `workers/invoice-reminder-scheduler.js` cover scheduled jobs, alongside scheduled GitHub workflows (`.github/workflows/invoice-reminders.yml`, `message-digest.yml`, `retainer-invoices.yml`, `storage-cleanup.yml`).
- **Brand/design:** design tokens and brand assets live in `brand/` and `static/`; the UI is Svelte 5 components styled with the project's own token system.

## Requirements

- Node.js 22 (CI pins 22).
- A Supabase project (Postgres + Auth + Storage) — production and staging are separate projects.
- Stripe account with the plan price IDs configured; a webhook endpoint signing secret.
- Cloudflare account for the Workers, the queue, and the custom domain.
- `pg` is used by the migration runner; no local Postgres is required for app development if you point at a Supabase project you control.

## Local development

```bash
npm ci
npm run dev        # Vite dev server
npm run check      # svelte-kit sync + svelte-check (types/Svelte)
npm test           # node --test suite in tests/
npm run build      # production build via @sveltejs/adapter-cloudflare
npm run preview
```

`npm run deploy` runs migrations and then `wrangler deploy` — it is a manual convenience that acts on **production**; the normal release path is a merge to `main` (see Deployment). Think before running it.

The one live test (`tests/storage-vault-delete-api.live.mjs`) is excluded from the default suite and runs only explicitly, against real services:

```bash
npm run test:live   # needs .env.local
```

## Environment and secrets

Public configuration lives in `wrangler.toml` `[vars]` (values that are safe to expose; the Supabase anon key is public by design and protected by RLS). Secrets are set with `wrangler secret put` or the Cloudflare dashboard and are never committed.

| Variable | Where | Purpose |
| --- | --- | --- |
| `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_ANON_KEY` | `wrangler.toml` vars | Browser-visible Supabase project config. |
| `PUBLIC_SITE_URL` | `wrangler.toml` vars | Canonical site URL (`https://miseportal.com`). |
| `STRIPE_PRICE_SOLO/STUDIO/WHITELABEL` (+`_ANNUAL`) | `wrangler.toml` vars | Stripe price IDs mapped in `src/lib/pricing.js`. |
| `SUPABASE_SERVICE_ROLE_KEY` | Worker secret | Server-only; bypasses RLS. Never in browser code, logs, or Git. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Worker secrets | Server-side Stripe API and webhook signature verification. |
| `DATABASE_URL` | GitHub repo secret | Used by the CI migration jobs only. |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | GitHub repo secrets | Scoped CI deploy token and the pinned account. |

The staging environment (`[env.staging]` in `wrangler.toml`) overrides the Worker name, URLs, and Supabase project, uses its own queue (`portal-events-staging`, deliberately unconsumed in phase 1), and carries Stripe **test-mode** price placeholders. A staging event must never reach the production queue.

`wrangler.toml` pins `account_id`: the OAuth user has two Cloudflare accounts and Wrangler refuses to guess in non-interactive mode. The file's own header warns that branch merges have dropped the pin before — verify it is present before every deploy. CI checks the pin explicitly.

## Database migrations

Migrations are numbered/timestamped SQL files in `migrations/`, append-only — never edit a migration that has been applied; add the next one.

```bash
npm run migrate:status   # what is applied vs pending (read-only)
npm run migrate          # apply pending migrations (uses DATABASE_URL)
```

The runner is `scripts/migrate.mjs`. In the release pipeline, migrations run **after** the test job and **before** the deploy job, and a failed migration makes the deploy unreachable (see Deployment). Tenant isolation is part of the migration contract: new tables ship with RLS policies, and `tests/rls-contract.test.mjs` plus the SQL harnesses in `tests/` pin the expected policy shapes.

## Payments and Stripe

Stripe Checkout is created server-side for subscriptions; the app never grants access from a browser success page. Subscription state changes arrive through the Stripe webhook, which verifies the `stripe-signature` header against the raw body before any fulfillment. Invoice payments, retainers, dunning, and refunds/disputes are covered by handlers and tests (`tests/stripe-webhook-shapes.test.mjs`, `tests/money-loop.test.mjs`, `tests/invoice-lifecycle.test.mjs`, `tests/dunning.test.mjs`, `tests/retainers.test.mjs`). Platform transaction fees per plan are part of the published pricing (see Plans).

## Testing and CI

The suite is `node --test` over `tests/**/*.mjs` (124 test files) with an alias-register helper; it includes money-path, RLS-contract, security-gate, UI-mirror, and feeling-standard tests, plus SQL harnesses for specific migrations. Run it before pushing:

```bash
npm run check && npm test && npm run build
```

GitHub Actions:
- **Mise CI** (`.github/workflows/ci.yml`) — checks the `account_id` pin, `npm run check`, the test suite, and the production build; a separate security job runs a checksum-pinned gitleaks scan over full history and a report-only dependency audit (with the OSV summary helper in `ci/`).
- **Staging** (`.github/workflows/staging.yml`) — deploys the staging environment lane.
- **Security** (`.github/workflows/security.yml`) — the fleet security-scan workflow.
- Scheduled workflows handle invoice reminders, message digests, retainer invoices, and storage cleanup.

Local pre-commit: `.githooks/pre-commit` runs the same pinned gitleaks (v8.30.1) against staged content using `.gitleaks.toml`. One-time setup per clone: install gitleaks v8.30.1 on PATH, then `git config core.hooksPath .githooks`. The CI security job is the enforcement of record — pushes that never pass through a local clone (such as Git Data API pushes) bypass local hooks by construction and are gated by CI alone.

## Deployment — how it actually works

Production deployment is **automatic on merge to `main`** and mechanically gated (`.github/workflows/deploy.yml`):

1. **Lane B (merge):** push to `main` → the CI test job runs → the migrate job (needs test) applies pending migrations to production → the deploy job (needs migrate) deploys the `mise-portal` Worker with Wrangler → an in-pipeline smoke check verifies the edge answers, the guest project view renders its intake zone cookieless, no private project fields leak into the guest HTML, and `/login` returns 200. A red suite or a failed migration makes the deploy step unreachable. One production chain runs at a time (concurrency group, never cancelled mid-flight).
2. **Lane C (manual dispatch):** `workflow_dispatch` can run `migrate:status` alone (read-only) or redeploy a chosen commit through the same test → migrate → deploy → smoke chain.
3. **Staging lane:** `staging.yml` deploys `mise-portal-staging` on workers.dev, backed by the staging Supabase project with synthetic data and Stripe test mode. It never touches production data or live money.

Direct pushes to `main` are blocked by the branch ruleset; merges are the release. Rollback is a redeploy of a known-good commit via Lane C.

## Security and operational notes

- Tenant isolation is enforced in the database (RLS on `auth.uid()`), not just in route code; application checks are defense in depth.
- `SUPABASE_SERVICE_ROLE_KEY` and Stripe secrets are server-side only. Never serialize the environment to the client; only the allowlisted `PUBLIC_*` values reach the browser.
- Stripe webhooks are fulfilled only from signature-verified events.
- The guest project view is smoke-tested on every deploy for private-field leakage; treat any new project field as private until it is deliberately exposed.
- The account pin in `wrangler.toml`, the smoke-check project ID in `deploy.yml`, and the staging/production identifier separation are load-bearing configuration — the tests and CI checks around them exist because each has broken before.
- Operational history lives in `changelog.md`, `tasks.md`, `SETUP-NOTES.md`, and `STRIPE_INTEGRATION_TODO.md`; those are working notes, and where they disagree with this README or `architecture.md`, the code and workflows win.

## Further reading

- Auth model, route access table, and security principles: [`architecture.md`](architecture.md)
- Pricing source of truth: [`src/lib/pricing.js`](src/lib/pricing.js)
- Migration runner: [`scripts/migrate.mjs`](scripts/migrate.mjs) and [`migrations/README.md`](migrations/README.md)
- Deploy lanes: [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml); staging: [`.github/workflows/staging.yml`](.github/workflows/staging.yml)
- Worker configuration (app, staging, consumer, scheduler): [`wrangler.toml`](wrangler.toml), [`wrangler.consumer.toml`](wrangler.consumer.toml), [`wrangler.scheduler.toml`](wrangler.scheduler.toml)
