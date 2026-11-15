// tests/helpers/stripe-alias-hooks.mjs
//
// Resolve hook redirecting the bare `stripe` package specifier to the
// in-memory fake (tests/helpers/fake-stripe.mjs). The shared harness hooks
// (lib-alias-hooks.mjs) only cover $lib specifiers and $app/server, so a
// test that executes a server action constructing `new Stripe(...)`
// directly registers this hook itself, BEFORE importing the module under
// test (registration after the import would be too late):
//
//   import { register } from 'node:module';
//   register(new URL('./helpers/stripe-alias-hooks.mjs', import.meta.url));
//   const { actions } = await import('../src/routes/signup/+page.server.js');
//
// Non-'stripe' specifiers fall through to the next hook in the chain (the
// harness hooks), so $lib resolution keeps working in the same process.

import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function resolve(specifier, context, nextResolve) {
	if (specifier === 'stripe') {
		return {
			url: pathToFileURL(path.join(here, 'fake-stripe.mjs')).href,
			shortCircuit: true
		};
	}
	return nextResolve(specifier, context);
}
