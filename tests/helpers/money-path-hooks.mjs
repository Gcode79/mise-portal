// tests/helpers/money-path-hooks.mjs
//
// Extra module hooks for tests/webhook-money-paths.test.mjs ONLY.
// The shared hooks (lib-alias-hooks.mjs) already double $lib/connect
// and $lib/email; the Connect webhook handler instead constructs
// `new Stripe(...)` directly and takes its database client from
// $lib/supabaseAdmin.js — so this hook doubles exactly those two
// seams for the money-path tests, in the same spirit:
//
//   stripe                 -> tests/helpers/fake-stripe-webhook.mjs
//   $lib/supabaseAdmin.js  -> tests/helpers/fake-admin-client.mjs
//
// Everything else delegates to the next resolve in the chain (the
// shared alias hooks).

import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function resolve(specifier, context, nextResolve) {
	if (specifier === 'stripe') {
		return {
			url: pathToFileURL(path.join(here, 'fake-stripe-webhook.mjs')).href,
			shortCircuit: true
		};
	}
	if (specifier === '$lib/supabaseAdmin.js') {
		return {
			url: pathToFileURL(path.join(here, 'fake-admin-client.mjs')).href,
			shortCircuit: true
		};
	}
	return nextResolve(specifier, context);
}
