# SvelteKit 3 upgrade — attempted 2026-12-31, deferred with cause

## Why

`npm audit` on kit 2.70.4 rates `@sveltejs/kit` **high** ("DoS while
parsing form data from a remote functions `form`"; range `<=3.1.0`)
plus two lows (`cookie` via kit; prerender cache-control XSS and
`query.batch` collision — the latter two don't apply here: no
prerendered routes, no remote functions). The fix exists only as
major versions: kit **3.7.1** + adapter-cloudflare **10.1.0** (+
`cookie` refreshed via kit). Dependabot is configured to ignore kit
semver-major (`.github/dependabot.yml`), so this needs a planned,
QA'd upgrade — it will not arrive by itself. Audit after the attempt
below: 10 vulnerabilities → **6 high** (kit/cookie cleared; the
remainder are the wrangler/miniflare transitive chain).

## What the attempt found (2026-12-31, reverted)

1. `npm i -D @sveltejs/kit@^3.7.1 @sveltejs/adapter-cloudflare@^10.1.0`
   installs cleanly; peers line up (vite-plugin-svelte 7.4 wants
   vite ^8 / svelte ^5.46 — both already here).
2. Adapter-cloudflare v10 is built around **`cloudflare.config.ts`**
   resolved by `@cloudflare/vite-plugin`; it no longer reads
   `wrangler.toml`. `svelte-check`/`build` fail at config resolution
   with: *"Found `wrangler.toml` but no `cloudflare.config.ts`… Run
   `npx cf migrate --wrangler-config …`"*.
3. **`npx cf migrate` refuses SvelteKit projects** ("cf does not
   support SvelteKit projects yet"), so the config would have to be
   hand-written — duplicating `wrangler.toml` wholesale: prod vars
   (six Stripe price IDs, anon key), the `[env.staging]` worker with
   its own queue and placeholder prices, custom-domain routes, the
   `ASSETS` binding, and `account_id` (the line branch merges have
   dropped twice already — see the warning in `wrangler.toml`). A
   second hand-kept source of truth for exactly the values whose
   drift has burned this repo before.
4. The deploy lanes (`wrangler-action` reading the generated
   output + `wrangler.toml` for `wrangler deploy`) become a mixed
   model whose correctness can only be proven by an actual staging
   deploy — not by local check/build/test.

The attempt was reverted (`package.json`/`package-lock.json`
restored; `npm audit` back to the pre-attempt 10).

## To complete the upgrade later

1. **Staging-first spike:** hand-write `cloudflare.config.ts`
   mirroring `wrangler.toml` (prod + staging), generated-check it
   against the TOML (script or test asserting var parity), install
   kit 3.7.1 + adapter-cloudflare 10.1.0, and run `check` + `build`
   + full tests locally.
2. **Deploy-lane QA:** push to the branch and let Lane A (staging)
   deploy; verify the staging worker boots, queues bind, and env
   vars match staging values before touching production config.
3. Only then decide the end state for `wrangler.toml` (delete vs
   keep as the deploy-only input) — deliberately, with both lanes
   proven — and remove the Dependabot kit-major ignore.
4. Re-run `npm audit`: expect the kit/cookie findings gone; handle
   the wrangler/miniflare remainder through the normal
   lockfile-via-QA path (never a blind `npm audit fix`).
