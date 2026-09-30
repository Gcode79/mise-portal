// tests/helpers/fake-connect.mjs
//
// Test double for $lib/connect.js. platformStripe() returns whatever fake
// the current test installed on globalThis.__fakeStripe instead of building
// the real Stripe client from secrets.

export function platformStripe() {
	const fake = globalThis.__fakeStripe;
	if (!fake) throw new Error('test setup: globalThis.__fakeStripe is not installed');
	return fake;
}

export async function getConnectState() {
	return null;
}
