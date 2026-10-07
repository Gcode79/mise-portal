// tests/helpers/lib-alias-hooks.mjs
//
// Module customization hooks for `npm test` (node --test).
//
// 1. Resolves SvelteKit's `$lib` alias to src/lib so server modules can be
//    imported directly by tests.
// 2. Substitutes hermetic test doubles for the two modules that touch the
//    outside world:
//
//      $lib/connect.js -> tests/helpers/fake-connect.mjs
//        (platformStripe() returns a controllable in-memory Stripe fake;
//         never constructs the real client, never hits the network)
//
//      $lib/email.js -> tests/helpers/fake-email.mjs
//        (sendEmail() records into globalThis.__sentEmails; never Resend)
//
// The doubles apply to EVERY test file in this run. If a future test needs
// the real email/connect modules, give it its own hook registration instead
// of weakening these.

import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcLib = path.resolve(here, '..', '..', 'src', 'lib');

export async function resolve(specifier, context, nextResolve) {
	if (specifier === '$lib/connect.js') {
		return {
			url: pathToFileURL(path.join(here, 'fake-connect.mjs')).href,
			shortCircuit: true
		};
	}
	if (specifier === '$lib/email.js') {
		return {
			url: pathToFileURL(path.join(here, 'fake-email.mjs')).href,
			shortCircuit: true
		};
	}
	if (specifier === '$app/server') {
		return {
			url: pathToFileURL(path.join(here, 'fake-app-server.mjs')).href,
			shortCircuit: true
		};
	}
	if (specifier === '$lib' || specifier.startsWith('$lib/')) {
		const rel = specifier === '$lib' ? '' : specifier.slice('$lib/'.length);
		return {
			url: pathToFileURL(path.join(srcLib, rel)).href,
			shortCircuit: true
		};
	}
	return nextResolve(specifier, context);
}
