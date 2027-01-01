# Mise Portal — Changelog

> **Historical — frozen 2026-10-11.** Not maintained since the
> readiness release; the git log is the changelog now. Kept for the
> October 2026 phase history only.

## 2026-10-11 — Phase 30.5: Transactional Email Digests

### Added
- **Migration 053**: `notified_at timestamptz DEFAULT NULL` on `project_messages` + partial index `idx_unnotified_messages ... WHERE notified_at IS NULL`
  - No new table, no grant changes; the digest's UPDATE runs as service_role (BYPASSRLS) — `authenticated` keeps INSERT/SELECT only, immutability for user traffic stands
- **Route**: `POST /api/cron/message-digest`
  - `requireCronSecret` Bearer guard, service-role sweep of unnotified messages older than 5 min, grouped by project
  - Studio's messages → client email (white-label sender, replies to studio); client's messages → studio owner
  - Sweep never selects `body` — message text cannot leak into email
  - Email-before-bookkeeping: `notified_at` stamps only after Resend accepts, guarded on `notified_at IS NULL`
- **Scheduling**: `.github/workflows/message-digest.yml` (`*/15 * * * *`) — GitHub Actions, not wrangler `[triggers]` (adapter-generated worker exports no `scheduled` handler)
- **Pure lib**: `src/lib/messageDigest.js` — grouping, recipient resolution (mixed threads notify both sides), email builder

### Tests
- 16 new tests (grouping, recipients, exact email content, auth guard)
- 523/523 passing, 106 suites, svelte-check 0 errors 0 warnings

### Migrations Applied
- 053: message_notifications (applied remotely BEFORE deploy; ledger 20261011052300)
- Verified remotely: `notified_at` column present, partial index genuinely partial, policy count unchanged at 2

### Deployed
- Commit: f520aec2 (PR #34 squash merge)
- Worker version: c1991397-4821-4a6f-bd4a-486771a4a04e
- Production: Cloudflare Workers (miseportal.com)
- Health: / and /login 200, 30s tail 7 requests / 7 Ok / zero errors
- account_id pin SURVIVED this merge (wrangler.toml line 11) — first merge in three that didn't drop it
- Workflow "Mise message digests" registered + active in GitHub Actions; CRON_SECRET proven working via 3 consecutive successful invoice-reminders runs

### Unverified
- No digest has ever run end-to-end: no message thread exists yet, so no sweep and no digest email has been sent live

## 2026-10-11 — Phase 30: In-Portal Messaging

### Added
- **Migration 052**: `project_messages` table — immutable studio/client messaging
  - Fields: id, project_id, sender_id, sender_role (studio|client), sender_name (denormalized), body, created_at
  - Index: (project_id, created_at DESC)
  - RLS: INSERT + SELECT only, scoped via `projects` RLS — no UPDATE/DELETE policies (immutable)
  - Body CHECK: trimmed length > 0 AND raw length <= 2000 (enforced at app + DB level)
  - Grants: REVOKE ALL from public/anon/authenticated, then minimal authenticated INSERT/SELECT
- **API**: `GET/POST /api/projects/[id]/messages`
  - Cursor pagination `?before=<id>&limit=50`, incremental polling `?since=<timestamp>`
  - Project access validated via `loadProjectForUser` before any message read/write
- **Messages tab** in `/project/[id]`: optimistic sends, dedupe by ID, auto-scroll, 15s polling, dvh + safe-area mobile keyboard layout
- Out of scope v1: read receipts, typing indicators, attachments, edit/delete, push notifications

### Tests
- 14 new tests (messages API + UI helpers, RLS structural checks)
- 507/507 passing, 101 suites, svelte-check 0 errors 0 warnings

### Migrations Applied
- 052: project_messages (applied remotely BEFORE deploy; ledger 20261011044800)
- Verified remotely: SELECT + INSERT policies only, body CHECK present, projects RLS armed (7 policies) — no cross-project leakage

### Deployed
- Commit: 586803c (78b45b9 Phase 30 merge + wrangler.toml account_id re-pin)
- Worker version: 8a43667e-2184-4777-b7e7-f30bd695e850
- Production: Cloudflare Workers (miseportal.com)
- Health: / and /login 200, 30s tail 7 requests / 7 Ok / zero errors
- account_id pin dropped a THIRD time (49e5988 Phase 29 UI polish #31, a UI-only commit) — re-applied with sharper NOTE comment; CI guard proposed

### Unverified (needs authenticated live QA)
- No studio↔client message exchange yet — tail showed only anonymous public-route hits
- INSERT policy `auth.uid() = sender_id` under a real Supabase JWT
- projects-RLS thread isolation behaviourally (verified structurally only)
- 2000-char / empty-body rejection through the UI
- 390px mobile keyboard behaviour on a real device

## 2026-10-10 — Phase 29: Client Portal Polish

### Added
- **Client-specific header**: Studio logo (48px) and name prominent, client-focused title/subtitle
- **Smart tab order**: Clients see Vault → Billing → Agreements (Bookings hidden when empty)
- **Action card**: Strict priority — unpaid invoice ("Pay $X to unlock N files") > unsigned contract ("Sign your agreement") > "You're all caught up ✓"
- **Mobile**: Action card stacks at 390px, tabs swipe with hidden scrollbars
- **New module**: `src/lib/clientPortal.js` — pure logic (getClientActionState, getVisibleTabs)

### Tests
- 12 new tests for action card priority and tab visibility
- 491/491 passing

### Deployed
- Commit: e5ec7ed (bf44f1f0 Phase 29 + wrangler.toml account_id re-pin)
- Worker version: d9e10dc4-9017-4747-984f-86be5e4c08ed
- Production: Cloudflare Workers (miseportal.com)
- Health: all routes 200/303, zero errors in tail

## 2026-10-10 — Phase 28: E-Signature Completion

### Added
- **Migration 051**: `signature_audit_log` table — immutable audit trail for e-signatures
  - Fields: id, project_id, user_id, ip_address, user_agent, consent_timestamp, document_hash
  - RLS: INSERT-only by authenticated clients (`auth.uid() = user_id`), SELECT-only by studio owners
  - No UPDATE/DELETE policies — immutable at the database level
- **API endpoint**: `POST /api/projects/[id]/sign`
  - Authenticated clients only, project access validated
  - IP extracted from `CF-Connecting-IP` header
  - Electronic consent required
- **Certificate of Completion**: `/project/[id]/certificate/[contractId]`
  - Document details, signature image, chronological audit events, integrity verification
  - Print / Save as PDF
- **Executed PDF**: `/project/[id]/certificate/[contractId]/pdf`
  - Generated via pdf-lib (edge-safe, pure JS — no WASM/Node issues)
  - Signature image stamped, Certificate appended
  - Uploaded to `workspace_files` bucket as `[slug]_executed.pdf`
- **Consent checkbox**: Added to sign form (was missing — server required it, signing would always fail)

### Fixed
- Critical: consent checkbox missing from sign form caused all signatures to fail validation

### Tests
- 12 new tests: RLS immutability, CF-Connecting-IP extraction, pdf-lib edge safety
- 479/479 passing

### Migrations Applied
- 044: drive_import flag
- 045: gmail_connections
- 046: quickbooks_connections
- 047: zapier_api
- 048: client_settings
- 049: contract_signature_image
- 050: contract_signature_events
- 051: signature_audit_log

### Deployed
- Commit: 5c777fb (c9608a66 + wrangler.toml account_id pin)
- Worker version: 3afc05b9-b1c9-478e-a1ec-75df132b7547
- Production: Cloudflare Workers (miseportal.com)
- Health: all routes 200/303, zero errors in tail
