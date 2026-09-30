// tests/helpers/register-alias.mjs
//
// Loaded via `node --test --import ./tests/helpers/register-alias.mjs`
// (see package.json). Registers the $lib alias + test-double hooks before
// any test file loads.

import { register } from 'node:module';

register(new URL('./lib-alias-hooks.mjs', import.meta.url));
