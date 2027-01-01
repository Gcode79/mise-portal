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

## Security Principles

1. **Server-only secrets:** Supabase service keys and Stripe secret keys never leave the server. All sensitive operations via `+page.server.js` / `+server.js` or Cloudflare Worker secrets.

2. **Webhook verification:** Stripe webhook signatures cryptographically verified before processing.

3. **Secure file access:** Vault files in private Supabase Storage buckets. Locked files: client UI receives placeholder, never the raw storage URL. Unlocked files: served via expiring signed URLs generated server-side.

4. **RLS:** All tables have Row Level Security enabled. Service role bypasses RLS server-side; anon/authenticated have minimal scoped policies.

5. **Audit immutability:** `signature_audit_log` is INSERT-only at the database level (no UPDATE/DELETE RLS policies).

6. **IP capture:** Client IP read from `CF-Connecting-IP` header (Cloudflare), fallback to `x-forwarded-for`.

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
