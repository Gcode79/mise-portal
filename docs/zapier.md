# Mise on Zapier

Automate Mise across 9,000+ apps. A studio connects Mise once from the Zapier app
page, then builds Zaps from Mise events.

**Status: not yet live.** The `zapier_api` feature flag ships OFF, and the Zapier
app has not been created on Zapier's developer platform. See
[What is still needed](#what-is-still-needed).

---

## How authentication works

This is the inverse of the Google Drive, Gmail, and QuickBooks integrations.
Those make Mise an OAuth **client** that calls a third-party API. Zapier makes
**Zapier the client and Mise the authorization server** — there is no outbound
call to Zapier at all.

```
Studio clicks "Connect" on the Mise app page at zapier.com
  └─> Zapier redirects the browser to
      GET https://miseportal.com/api/zapier/authorize
          ?client_id=...&redirect_uri=...&scope=read+write&state=...
  └─> Mise checks client_id against the zapier_clients allowlist, then shows the
      consent screen at /settings/zapier/authorize
  └─> Studio clicks "Allow access" (POST)
  └─> Mise redirects back to Zapier's redirect_uri with ?code=...
  └─> Zapier exchanges the code:
      POST https://miseportal.com/api/zapier/token
          grant_type=authorization_code&code=...&client_id=...
  └─> Mise returns { access_token, token_type: "bearer", scope }
  └─> Every later API call carries  Authorization: Bearer <access_token>
```

**Bearer tokens are never stored in plaintext.** Mise keeps only a SHA-256 hash
and looks connections up by hash, so a database dump cannot be replayed against
the API. The plaintext token lives only with Zapier. Reconnecting rotates the
token, which immediately invalidates the previous one.

### Scopes

| Scope | Grants |
|---|---|
| `read` | See your projects, invoices, and vault activity. |
| `write` | Create projects and invoices on your behalf. |

Requested scopes are intersected with what Mise supports, so Zapier asking for
anything else silently narrows to `read` rather than failing the handshake.

### Revoking

`POST /api/zapier/disconnect` (same bearer token) sets `revoked_at`. Every
subsequent call fails with `This connection has been revoked.`, which stops
every Zap using it immediately. The Settings → Zapier panel has a Disconnect
button that does exactly this.

---

## Triggers

All three are **polling**, not webhook pushes: Zapier asks "anything new since my
cursor?" and Mise answers. That avoids outbound delivery, retries, and
dead-letter handling at the cost of latency (Zapier's polling floor is minutes).

Every trigger accepts `?cursor=` and returns `{ data, cursor, hasMore }`. The
cursor is the composite `created_at|id` — `project_activities.id` is a random
uuid, so ordering on the timestamp alone would silently drop rows sharing a
timestamp.

### `GET /api/zapier/triggers/invoice-paid`

Fires when an invoice is paid. Written by `apply_invoice_payment` (SQL), so it
covers the payment path and the reconciliation repair path equally.

| Field | Type | Notes |
|---|---|---|
| `id` | string | Activity uuid — Zapier dedupes on this |
| `project_id` | string | |
| `project_name` | string | |
| `client_email` | string | |
| `description` | string | Human-readable, e.g. "Invoice paid — releasing 2 locked files." |
| `paid_at` | ISO timestamp | |

### `GET /api/zapier/triggers/vault-released`

Fires when locked vault files were released to a client. Also written in SQL, so
it catches the reconciliation sweep too.

Same fields as above, with `released_at` in place of `paid_at`.

### `GET /api/zapier/triggers/new-project`

Fires when a project is created.

| Field | Type | Notes |
|---|---|---|
| `id` | string | Project uuid |
| `project_name` | string | |
| `client_email` | string | |
| `status` | string | |
| `created_at` | ISO timestamp | |

---

## Actions

Both require the `write` scope; a read-only token gets `403 insufficient_scope`.

### `POST /api/zapier/actions/create-invoice`

Calls the same `issueInvoice()` the dashboard form calls, so a Zap and a human
produce identical invoices — same take rate, status, activity row, client email,
and QuickBooks mirror. There is no second invoice-writing path.

| Field | Required | Notes |
|---|---|---|
| `project_id` | yes | Must belong to the connected studio |
| `amount_cents` | yes | Integer, minimum `100` ($1), ceiling $1,000,000 |
| `due_at` | no | ISO date. Omit for "due on receipt" |
| `milestone_id` | no | Milestone to bill |
| `retainer_label` | no | Free text for retainer invoices |

Returns `id`, `project_id`, `amount_cents`, `status`, `due_at`.

Errors: `invalid_amount`, `amount_too_large`, `project_not_found`,
`subscription_blocked` (402), `limit_reached` (422 — the per-plan client or
storage cap trigger rejected it).

### `POST /api/zapier/actions/create-project`

| Field | Required | Notes |
|---|---|---|
| `project_name` | yes | Max 120 chars |
| `client_email` | yes | Valid address, not the studio's own. This is the client's access key — a project without one is a dead end |
| `brand_color` | no | Hex, defaults `#171717` |
| `logo_url` | no | Must start with `http://` or `https://` |

Returns `id`, `project_name`, `client_email`, `status`, `created_at`.

Errors: `missing_project_name`, `invalid_client_email`, `client_email_is_self`,
`invalid_logo_url`, `subscription_blocked`, `client_cap_reached`.

---

## Example Zaps

**Get paid → move money**
: Trigger *Invoice Paid* → Filter `amount_cents > 50000` → Action *Create Spreadsheet Row*
  (Google Sheets) with invoice id, client email, amount. A bookkeeping sheet that
  updates itself.

**Vault released → notify the team**
: Trigger *Vault Released* → Action *Send Email* (Gmail) to the studio's producers:
  "Files released for {project_name}."

**New project → onboard the client**
: Trigger *New Project* → Action *Create Task* (Asana) + Action *Send Email*
  (Resend) with the client's magic-link invite.

**Zaps → Mise**
: Trigger *New Row* (Airtable, your CRM) → Action *Create Project*, then Action
  *Create Invoice* for the agreed deposit.

---

## Tenant isolation

Every trigger and action filters by `agency_id` taken from the **resolved token**,
never from a query parameter or request body. A token therefore cannot read or
write another studio's projects, invoices, or client email addresses. The
subscription gate runs before any write.

## What is still needed

**Requires Joshua:**

1. A Zapier developer account and an app at
   `developer.zapier.com` → **Build → New App**. Note the resulting `client_id`.
2. Insert that `client_id` into `zapier_clients` — Mise refuses any client_id
   that is not on that allowlist, so this row is what makes the flow work:
   ```sql
   insert into public.zapier_clients (client_id, app_slug, display_name)
   values ('<zapier client_id>', 'mise', 'Mise');
   ```
3. Configure **Authentication → OAuth** in the Zapier platform:
   - Authorize URL: `https://miseportal.com/api/zapier/authorize`
   - Token URL: `https://miseportal.com/api/zapier/token`
   - Scopes available: `read write`
4. Register the triggers and actions above in the Zapier platform, pointing each
   at its endpoint, with sample data for Zapier's test panel.
5. Apply migration `047_zapier_api.sql` to the database.
6. Flip `zapier_api` to **true** in `/admin/flags`.
7. Submit the app for Zapier's review before it appears in the public directory.

**Not possible from this repo:** the app definition itself. The Zapier CLI is
deprecated for new apps (Zapier migrated to a web platform UI in 2023), and the
connected Zapier MCP server can only *consume* apps a user has already connected
— it cannot create or define one. Steps 1 and 4 are strictly interactive.

## Known gap

`create-project` duplicates the input validation from `dashboard/new`. The right
fix is a shared `validateProjectInput()` used by both, which would also make the
rules unit-testable in one place. That was left undone deliberately: changing a
working project-creation path in the same commit that adds a third-party caller
is how the two drift apart later. The atomics that actually protect the studio —
the per-plan client cap and the storage cap — are database triggers and are
enforced identically on both paths regardless.