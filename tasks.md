# Mise Portal — Task Ledger

> **Historical — frozen 2026-10-11.** This ledger is not maintained
> any more. Current state lives in the git log, `README.md`,
> `STRIPE_INTEGRATION_TODO.md`, and `migrations/README.md`. Entries
> below describe the October 2026 phases only; do not treat unchecked
> or dated items as current work.

## Completed

### Phase 30.5: Transactional Email Digests ✅ DONE (2026-10-11)
- [x] Migration 053: notified_at + partial index (service-role UPDATE only, user RLS unchanged)
- [x] POST /api/cron/message-digest — Bearer guard, 5-min delay sweep, per-side digests, no body text in email
- [x] GitHub Actions schedule */15 * * * * (registered + active; wrangler triggers not viable with adapter worker)
- [x] Tests: 16 new — 523/523 passing, svelte-check clean
- [x] Migration 053 applied + verified remotely BEFORE deploy
- [x] Deployed: f520aec2 to Cloudflare Workers (version c1991397)
- [x] Health: / and /login 200, 30s tail 7/7 Ok, zero errors
- [x] account_id pin survived the merge — first time in three
- [ ] OPEN: no digest has run end-to-end yet (no message thread exists)

### Phase 30: In-Portal Messaging ✅ DONE (2026-10-11)
- [x] Migration 052: project_messages (immutable, INSERT/SELECT-only RLS, body CHECK ≤2000 chars)
- [x] GET/POST /api/projects/[id]/messages — cursor pagination + ?since= polling
- [x] Messages tab: optimistic sends, dedupe, auto-scroll, 15s poll, mobile keyboard-safe layout
- [x] Tests: 14 new — 507/507 passing, svelte-check clean
- [x] Migration 052 applied + verified remotely BEFORE deploy (policies, CHECK, projects-RLS inheritance)
- [x] Deployed: 586803c to Cloudflare Workers (version 8a43667e)
- [x] Health: / and /login 200, 30s tail 7/7 Ok, zero errors
- [x] account_id pin re-applied (third drop by a merge) with sharper NOTE comment
- [ ] OPEN: authenticated studio↔client end-to-end exchange not yet exercised live

### Phase 29: Client Portal Polish ✅ DONE (2026-10-10)
- [x] Client-specific header (studio branding prominent, no admin chrome)
- [x] Smart tab order for clients (Vault first, Bookings hidden when empty)
- [x] Action card with strict priority: unpaid invoice > unsigned contract > caught up
- [x] Mobile: action card stacks at 390px, tabs swipe cleanly
- [x] Logic extracted to src/lib/clientPortal.js (pure, tested)
- [x] Tests: 12 new — 491/491 passing
- [x] Deployed: e5ec7ed to Cloudflare Workers (version d9e10dc4)

### Phase 1–27: Core Platform ✅
- [x] Projects table with client access control
- [x] Vault files (private buckets, locked/unlocked states)
- [x] Client auth (`ROLE_CLIENT`), session-based `/project/[id]`
- [x] Invite flow (`/invite/[token]`)
- [x] Milestone invoicing + Stripe Checkout
- [x] Stripe Connect (studio payouts)
- [x] Dunning flows (automated reminders)
- [x] Client intake forms
- [x] Contracts + e-signature (draw/type/upload)
- [x] Signature image storage (migration 049)
- [x] Action inbox (overdue invoices, unsigned contracts)
- [x] Premium UI: typography tokens, motion, tab indicator, empty states
- [x] Invoice data tables
- [x] Settings grouped navigation

### Phase 28: E-Signature Completion ✅ DONE (2026-10-10)
- [x] Migration 051: `signature_audit_log` (id, project_id, user_id, ip_address, user_agent, consent_timestamp, document_hash)
- [x] RLS: INSERT-only by authenticated clients, SELECT-only by studio owners (no UPDATE/DELETE)
- [x] `logSignatureEvent()` + `getSignatureEvents()` in contracts.js (new schema)
- [x] API endpoint: `POST /api/projects/[id]/sign` with CF-Connecting-IP extraction
- [x] Consent checkbox fix (was missing from form, server required it)
- [x] Edge-safe PDF via pdf-lib (no WASM/Node issues verified)
- [x] Certificate of Completion route with audit variables
- [x] Executed PDF upload to vault as `[title-slug]_executed.pdf`
- [x] Tests: 12 new (RLS immutability, IP extraction, pdf-lib) — 479/479 passing
- [x] Migrations 044–051 applied to production
- [x] Deployed: 5c777fb to Cloudflare Workers (version 3afc05b9)
- [x] Health check: all routes 200/303, zero errors

## Next

Phase 31 not yet scoped. Standing open QA: authenticated messaging exchange, Pay Now end-to-end, Phase 28 e-signature → PDF → certificate flow, SEO indexing, vault MP4 decode on Safari/iOS, hero at 1720px, waitlist submission.
