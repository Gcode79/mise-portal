# Zapier App Definition — Reference for UI Setup

Pulled from live HoneyBook + Dubsado Zapier apps via MCP (2026-10-08).
Use this when building the Mise app in Zapier's Platform UI.

## Competitor pattern

Both keep **required fields minimal** (name + email), everything else optional.
HoneyBook: 2 actions (create_project, new_contact). Dubsado: 2 actions (create_project, raw request).

### HoneyBook `create_project` fields
- full_name (required), email (required)
- phone_number, event_type, event_date, event_details, event_budget, event_location (optional)

### Dubsado `create_project` fields
- title (required), client__email (required)
- ~25 optional: client name, phone, address (nested), company, project dates, status, source

## Mise app — 5 operations (backend already built, commit 69ddc47)

### Triggers (polling)
1. **invoice-paid** — fires when `invoices.status` → paid
   - Fields: invoice_id, amount_cents, project_id, client_email, paid_at
2. **vault-released** — fires when vault unlocks after payment
   - Fields: project_id, file_count, released_at
3. **new-project** — fires on project creation
   - Fields: project_id, project_name, client_email, created_at

### Actions
4. **create-invoice** — calls existing `issueInvoice()`
   - Required: client_email, amount_cents, project_id
   - Optional: due_date, notes, line_items
5. **create-project**
   - Required: project_name, client_email
   - Optional: client_name, notes

Follow the competitor pattern: required = minimum to function, everything else optional.

## Auth config (for Zapier Platform UI)
- Type: OAuth2
- Authorize URL: `https://miseportal.com/api/zapier/authorize`
- Token URL: `https://miseportal.com/api/zapier/token`
- Scopes: `read write`

## After UI setup
1. Apply migration 047
2. Seed allowlist: `insert into public.zapier_clients (client_id, app_slug, display_name) values ('<id>', 'mise', 'Mise');`
3. Flip `zapier_api` in /admin/flags
4. Submit for Zapier review
