# Phase 28: Multi-Tenant SaaS Conversion

## Objective
Convert the Mise app from single-tenant (hardcoded to j.ortiz1148@gmail.com) to multi-tenant SaaS using `users.role` enum ('admin' | 'agency' | 'client'). Joshua = admin (backward compatible). Paying customers = agency (see only their own clients/projects). No deploy — local build verification only.

## Completed ✅

### 1. Hooks — Role Attachment to locals.user
- `src/hooks.server.js`: After auth check, queries `users` table and attaches `role` to `locals.user` (via `sessionUser.role = userRecord.role`). If user not found in `users` table (e.g., OTP signup), defaults to `'client'` role.

### 2. Shared Libraries Created
- `src/lib/pricing.js`: Exports `PLANS` catalog (solo/studio/whitelabel) with env-based price IDs + `planKeyFromPriceId()` helper. Imports `env` from `$env/dynamic/private`.
- `src/lib/roles.js`: Exports `requireRole(locals, allowedRoles)` (throws 403 if unauthorized) + `getUserRole(supabase, email)` (async, queries users table).

### 3b. Login Page — Signup Link Added
- `src/routes/login/+page.svelte`: Added "Create an account" link to `/signup` alongside the login form.

### 3. Email Gates Replaced (17 references across 8 files → 0)
- `src/routes/admin/+page.server.js`: Email checks → `requireRole(locals, ['admin'])` (load + actions)
- `src/routes/dashboard/+page.server.js`: `user.email !== 'j.ortiz1148@gmail.com'` → role-based project query (admin: all, agency: `agency_id = user.id`, client: `client_id = user.id`)
- `src/routes/dashboard/+page.svelte`: `isAdmin = $derived(user?.email === ...)` → `user?.role === 'admin'`
- `src/routes/dashboard/[id]/+page.svelte`: Same isAdmin derivation change
- `src/routes/dashboard/[id]/+page.server.js`: 7 email checks → `requireRole(locals, ['admin'])`; isAdmin/isClient → role+id checks; notification recipient → `locals.user?.email`
- `src/routes/dashboard/[id]/settings/+page.server.js`: Email gates → role-based (admin or agency)
- `src/routes/settings/+page.server.js`: Email gate → `requireRole(locals, ['admin', 'agency'])`; Stripe customer creation → `user.email`/`locals.user.email`

### 4. Signup Route Created
- `src/routes/signup/+page.server.js`: Plan picker + email/password signup + Stripe Checkout session creation. Default role: 'client'.
- `src/routes/signup/+page.svelte`: Plan radio selection, email/password inputs, orange CTA button, responsive layout.

### 5. Webhook Extended
- `src/routes/api/webhooks/stripe/+server.js`: `checkout.session.completed` now additionally promotes `users.role = 'agency'` after successful subscription activation.

### 6. Migration Created
- `migrations/002_multitenant.sql`: `UPDATE users SET role = 'admin' WHERE email = 'j.ortiz1148@gmail.com';`

### 7. Build Verification
- `npm run build`: ✅ Passes clean (183+ modules)
- `grep j.ortiz1148@gmail.com` across `src/` and `.svelte-kit/output/`: 0 matches
- All 17 hardcoded email references eliminated from application code
- `generate-link.mjs`: Updated to accept email as CLI arg (`node generate-link.mjs user@example.com`)

## Notable Design Decisions
- `requireRole` throws `error(403)` rather than returning fail — appropriate for load functions (renders error page); for actions where return fail was used previously, role checks replaced the pattern inline where needed
- Admin page (admin/) remains admin-only per original intent
- Agency users see only projects where `agency_id` matches their user ID
- Client users see only projects where `client_id` matches their user ID
- Landing page unchanged (per instructions)
- Stripe webhook signature verification untouched (per instructions)

## Pre-existing Issues (not introduced by this phase)
- 56+ TypeScript errors from `npm run check` — all in pre-existing code unrelated to this migration
- LSP implicit-any warnings on function parameters across server routes — SvelteKit handles these at build time

## Next Steps (if continuing)
- Deploy to Cloudflare and verify role-based access in production
- Create Supabase migration and apply via dashboard/CLI
- Test agency and client role flows end-to-end
- Set up testing for signup → Stripe checkout → role promotion flow
