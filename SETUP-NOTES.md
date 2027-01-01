# Mise changes — setup notes

> **Historical (2026-09).** This describes the original Solo/Studio/White-Label
> pricing change. Two instructions below are superseded and corrected inline:
> migrations are applied by the tracked runner (`npm run migrate`), never by
> hand in the SQL editor — see `migrations/README.md` — and env names/homes
> are inventoried in `.env.example` + `README.md`.

What changed and what you need to do to ship it.

## Code changes

1. **`src/routes/+page.svelte`** — landing page rewrite
   - Dropped "Enterprise" language; now speaks to independent agencies/freelancers.
   - Trust claims made concrete (row-level security instead of "bank-grade"/"mathematically isolated").
   - New `#pricing` section: Solo $29 / Studio $49 / White-Label $99.

2. **`src/routes/settings/+page.server.js`**
   - `PLANS` catalog keyed by Stripe price ID (from env, see below).
   - `load` now returns `planKey`, `planName`, `planPrice` (source of truth: live Stripe subscription).
   - `subscribe` action accepts a `plan` field and creates checkout with the right price; plan stored in checkout + subscription metadata.
   - **Bug fix:** the old subscribe form never sent `action=subscribe`, so every subscribe attempt returned "Invalid action." Fixed by the hidden field in the svelte file.

3. **`src/routes/settings/+page.svelte`**
   - "Enterprise Settings" → "Workspace Settings"; plan/price now dynamic.
   - Subscribe form has a plan picker (Solo/Studio/White-Label).

4. **`src/routes/api/webhooks/stripe/+server.js`**
   - `checkout.session.completed` now stores `plan` on the user row (from checkout metadata).
   - `customer.subscription.deleted` resets `plan` to `'none'`.

5. **`migrations/001_add_plan.sql`** — new migration adding `users.plan`.

## You need to do

1. **Stripe dashboard** — create two new recurring prices (or reuse existing):
   - Solo $29/mo → price ID → `STRIPE_PRICE_SOLO`
   - White-Label $99/mo → price ID → `STRIPE_PRICE_WHITELABEL`
   - Studio keeps working with no changes (falls back to the existing hardcoded price ID, or set `STRIPE_PRICE_STUDIO` to be explicit).
2. **Env vars** — set on Cloudflare (`wrangler secret put` or dashboard):
   - `STRIPE_PRICE_SOLO`
   - `STRIPE_PRICE_STUDIO` (optional; defaults to the legacy price)
   - `STRIPE_PRICE_WHITELABEL`
3. **Database** — run `migrations/001_add_plan.sql` once in Supabase SQL editor.
4. **Deploy** — `npm run build` then deploy as usual.

## Not yet built (next per the strategy)

- Client invoicing through Mise (the anti-bloat moat) — needs an `invoices` table + Stripe invoice flow.
- Testimonial/logo section — component not added; needs real customers first.
