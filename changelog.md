# Mise Portal — Changelog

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
