# Mise Portal — Architecture

## Auth Model

**Studios:** Supabase Auth (email/password + Google OAuth). Session-based.

**Clients:** Authenticated client accounts (`ROLE_CLIENT`). Session-based access to `/project/[id]`.

**Initial client access:** Via `/invite/[token]` — cryptographically secure invite tokens. Client accepts invite, creates account, gains `ROLE_CLIENT` access to the project.

**No token-based portal:** Client access is NOT via magic links or tokenized URLs. All client routes require an authenticated session.

## Routes

| Route | Access | Description |
|-------|--------|-------------|
| `/project/[id]` | Studio owner or `ROLE_CLIENT` | Project workspace (vault, invoices, contracts, intake) |
| `/project/[id]/certificate/[contractId]` | Studio or `ROLE_CLIENT` | Certificate of Completion (printable) |
| `/project/[id]/certificate/[contractId]/pdf` | Studio or `ROLE_CLIENT` | Executed contract PDF download |
| `/invite/[token]` | Public (token-gated) | Client invite acceptance |
| `/dashboard` | Studio only | Studio dashboard |
| `/settings` | Studio only | Workspace settings |
| `/vault/[projectId]/f/[fileId]` | Studio or entitled client (released files only for clients) | Vault file bytes (the only byte path; locked originals refused) |
| `/vault/[projectId]/preview/[fileId]` | Studio or entitled client | Downsized preview of locked images (plan-tiered cap) |
| `/vault/[projectId]` | — | Retired: redirects to `/project/[id]#vault` (no actions) |
| `/admin/*` | Platform admin only | Observatory: studios, flags, partners, dunning, metrics, webhooks, pulse |
| `/payouts` | Studio only | Connected-account balance/payouts mirror |
| `/api/webhooks/stripe*` | Stripe signature-verified | Billing + Connect payment webhooks (idempotent, mode-gated) |
| `/api/cron/*` | `CRON_SECRET` Bearer | Invoice reminders, retainers, message digests, storage cleanup |
| `/api/projects/[id]/*` | Project-scoped session | Messages, invites/members, contract sign, transcript CSV |
| `/auth/first-session` | Stripe Checkout Session (server-retrieved, bound+complete+fresh+single-use) | Post-checkout first sign-in issuance; every refusal falls back to `/login` |
| `/api/billing/subscription-status` | Session (own row only) | Poll target for the settings subscribe return; answers from webhook-written state, never the return URL |
| `/api/csp-report` | Public by design (browser reports) | CSP violation sink: bounded, origin-only log lines, no DB writes |
| `/api/founding-interest` | Public (honeypot + ceilings) | Landing lead capture; global hourly ceiling + owner-notify throttle |
| `/api/partners/*` | Flag-gated (`mise_partners`); click/signup anonymous with hourly ceilings | Affiliate enrollment + click beacons (stats only, never payout) |
| `/api/zapier/*`, `/api/drive/*`, `/api/gmail/*`, `/api/quickbooks/*`, `/api/whitelabel/*` | Per-integration bearer/session + feature flags | Third-party integrations; Zapier actions require bearer token + matching scope |
| `/api/connect/*` | Session (agency/admin role; own-row Connect state only) | Stripe Connect onboarding, account-link refresh, and return handling |
| `/api/invoices/[id]/checkout` | Project-scoped session (`canAccessProject`) | Stripe Checkout session creation for an invoice (idempotency-keyed, existing-session reuse) |
| `/api/tax-export` | Session (agency/admin; agency-scoped rows) | CSV tax export; `Cache-Control: no-store` |

## Security Principles

1. **Server-only secrets:** Supabase service keys and Stripe secret keys never leave the server. All sensitive operations via `+page.server.js` / `+server.js` or Cloudflare Worker secrets.

2. **Webhook verification:** Stripe webhook signatures cryptographically verified before processing.

3. **Secure file access:** Vault files in private Supabase Storage buckets. Locked files: client UI receives placeholder, never the raw storage URL. Unlocked files: served via expiring signed URLs generated server-side.

4. **RLS:** All tables have Row Level Security enabled. Service role bypasses RLS server-side; anon/authenticated have minimal scoped policies.

5. **Audit immutability:** `signature_audit_log` is INSERT-only at the database level (no UPDATE/DELETE RLS policies).

6. **IP capture:** Client IP read from `CF-Connecting-IP` header (Cloudflare, edge-set) first, then the platform request address. Client-supplied `x-forwarded-for` is **never** trusted (`src/lib/clientIp.js`).

7. **Security headers:** `X-Frame-Options: SAMEORIGIN`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: private, no-cache, must-revalidate` (set-if-absent — endpoints with stricter values like the vault byte routes' `no-store` keep theirs), and HSTS (HTTPS only) are set centrally in `src/hooks.server.js`; CSP is **report-only** (`Content-Security-Policy-Report-Only`) with violations collected at `/api/csp-report` — flipping to an enforcing policy still requires a live-traffic tuning pass.

## Stack

- **Framework:** SvelteKit (JavaScript + JSDoc, not TypeScript)
- **Database:** Supabase PostgreSQL
- **Deployment:** Cloudflare Workers (via Wrangler)
- **Payments:** Stripe Checkout + Stripe Connect
- **PDF:** pdf-lib (edge-safe, pure JS — no Puppeteer/headless Chrome)

## Interaction States

Forms, empty/failure panels, and money-return confirmations follow one
contract, implemented by the shared components `FormShell`,
`StatePanel`, and `PendingConfirm` in `src/lib/components/`: pending
states disable resubmission, failed submits preserve every entered
value, and a success state for money renders only on a
server-confirmed state flip — a return URL parameter starts the
confirmation poll, it never asserts the outcome. Stripe-mutating
actions carry deterministic idempotency keys
(`<action>-<entityId>-<intentFingerprint>`). The full contract —
state list, component rules, duplicate-prevention, expired-session
`?next=` threading — lives in `docs/interaction-states.md`.

## E-Signature Flow

1. Studio creates draft contract → `contracts` table (status: `draft`)
2. Studio sends → status: `sent`, audit event logged
3. Client views, checks consent checkbox, draws/types/uploads signature
4. Client signs → status: `signed`, signature hash computed (SHA-256), audit event logged with IP/consent/hash
5. Certificate of Completion available at `/project/[id]/certificate/[contractId]`
6. Executed PDF (contract + signature + certificate) downloadable via `/pdf` endpoint
