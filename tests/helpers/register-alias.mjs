// tests/helpers/register-alias.mjs
//
// Loaded via `node --test --import ./tests/helpers/register-alias.mjs`
// (see package.json). Registers the $lib alias + test-double hooks before
// any test file loads.

import { register } from 'node:module';

register(new URL('./lib-alias-hooks.mjs', import.meta.url));

// Crossover control (2026-12-05): the suite runs in Stripe TEST mode and
// now says so explicitly — the app refuses to construct a client or
// process a webhook event in an environment that has not declared its
// mode. Test keys used across the suite are sk_test_ fakes.
process.env.STRIPE_MODE ??= 'test';

// Step 2(e) preparation (2026-12-13): the same declaration discipline one
// level up — the suite's simulated environment is the staging identity
// (test mode, staging project), and the runtime consistency assertion
// refuses undeclared environments. Tests that override these keep theirs.
process.env.ENVIRONMENT_NAME ??= 'staging';
process.env.PUBLIC_SUPABASE_URL ??= 'https://zglgvfnhsrhobhimudrm.supabase.co';
