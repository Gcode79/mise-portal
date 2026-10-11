# Mise Portal — Task Ledger

## Completed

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

## Next: Phase 29 — Client Portal Polish

Built on the existing `ROLE_CLIENT` architecture. No auth changes.

**Goal:** Make the client-facing project view feel like a premium product, not a shared admin page.

**Scope:**
- [ ] Client-specific project header (studio branding prominent, no admin chrome)
- [ ] Streamlined client tab order (Vault → Invoices → Agreements, hide Bookings if empty)
- [ ] "What's next" action card for clients (pay invoice → unlock files, sign contract → next step)
- [ ] Mobile-first QA pass on all client views

**Out of scope:**
- Auth model changes (stays session-based `ROLE_CLIENT`)
- New database tables
- Studio-side changes

**Acceptance criteria:**
- Client view has zero studio-only controls visible
- Clear next-action guidance on every tab
- 467+ tests passing, svelte-check clean
