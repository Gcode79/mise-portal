# Mise — When You're Back at Your PC

## Deploy queue (Kilo prompts ready to send)

### 1. Nav audit deploy (3f2f729)
Fixes 5 orphan routes including the vault page. Not yet deployed.
```
Mise only. Deploy commit 3f2f729 — Joshua has approved.

1. Confirm 3f2f729 is on main.
2. npx wrangler deploy from C:\Users\josho\Micro-SaaS\mise
3. Verify live: curl "https://miseportal.com/dashboard" returns 200. Paste status.

Report worker version. One project only.
```

### 2. QuickBooks migration 046 — APPROVED by Astro
```
Mise only. Apply migration 046_quickbooks_connections.sql — Joshua has approved.

1. List applied remote migrations (read-only). Paste.
2. Show the migration file. Confirm grant contract.
3. Apply. Verify table exists with correct grants.

Paste evidence. Report. One project only.
```

### 3. Zapier migration 047 — APPROVED by Astro
```
Mise only. Apply migration 047_zapier_api.sql — Joshua has approved.

1. List applied remote migrations (read-only). Paste.
2. Show the migration file. Confirm grant contract.
3. Apply. Verify tables exist with correct grants.

Paste evidence. Report. One project only.
```

## Your setup tasks (interactive, only you can do these)

### Intuit Developer (QuickBooks)
1. developer.intuit.com → create Web app
2. Redirect URI: `https://miseportal.com/api/quickbooks/callback`
3. `wrangler secret put INTUIT_CLIENT_ID` and `INTUIT_CLIENT_SECRET`
4. Calendar reminder: secret expires every 100 days

### Zapier app (directory listing)
1. Create Zapier developer account → new app, note the client ID
2. Seed allowlist (after migration 047):
   ```sql
   insert into public.zapier_clients (client_id, app_slug, display_name)
   values ('<your client_id>', 'mise', 'Mise');
   ```
3. In Zapier UI: OAuth → Authorize `https://miseportal.com/api/zapier/authorize`, Token `https://miseportal.com/api/zapier/token`, scopes `read write`
4. Register 3 triggers + 2 actions (field tables in `docs/zapier.md`)
5. Flip `zapier_api` in /admin/flags, submit for Zapier review

### Google verification (Drive + Gmail)
Both `drive.readonly` and `gmail.send` are restricted scopes. Fill out Google's verification review in Cloud Console before real studios can connect without warnings.

## Still open decisions
- **Paid-sync trigger** for QuickBooks (auto-sync on payment) — Kilo can wire it, needs your go-ahead
- **Voided-invoice fix** — already done (487bece), inert until gmail_send is on
- **Drive/Gmail end-to-end test** — needs a real Google account + browser consent
- **Settings split** — Kilo hasn't reported yet
