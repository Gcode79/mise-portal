// tests/connect.test.mjs
//
// Unit tests for the Connect account resolution in src/lib/connect.js.
// Pure logic — the Stripe accounts client is injected as a plain fake, no
// network, no secrets.
//
// NOTE: imported via relative path so the $lib/connect.js test-double hook
// (tests/helpers/lib-alias-hooks.mjs) does not substitute fake-connect.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveStoredConnectAccount } from '../src/lib/connect.js';

function notFoundError() {
	const err = new Error('No such account: acct_dead');
	err.statusCode = 404;
	return err;
}

test('live stored id is trusted as-is', async () => {
	let retrieves = 0;
	const accounts = {
		retrieve: async (id) => {
			retrieves++;
			assert.equal(id, 'acct_live');
			return { id: 'acct_live' };
		}
	};
	const out = await resolveStoredConnectAccount(accounts, 'acct_live');
	assert.equal(out, 'acct_live');
	assert.equal(retrieves, 1);
});

test('deleted stored id resolves to null so the caller recreates it', async () => {
	const accounts = { retrieve: async () => { throw notFoundError(); } };
	const out = await resolveStoredConnectAccount(accounts, 'acct_dead');
	assert.equal(out, null);
});

test('gone-signal is also recognized from the error message alone', async () => {
	const err = new Error(
		"The provided key does not have access to account 'acct_x' (or that account does not exist)."
	);
	const accounts = { retrieve: async () => { throw err; } };
	const out = await resolveStoredConnectAccount(accounts, 'acct_x');
	assert.equal(out, null);
});

test('transient failures propagate instead of triggering a recreate', async () => {
	const err = new Error('boom');
	err.statusCode = 500;
	const accounts = { retrieve: async () => { throw err; } };
	await assert.rejects(() => resolveStoredConnectAccount(accounts, 'acct_live'), /boom/);
});

test('auth failures propagate instead of triggering a recreate', async () => {
	const err = new Error('Invalid API Key provided');
	err.statusCode = 401;
	const accounts = { retrieve: async () => { throw err; } };
	await assert.rejects(
		() => resolveStoredConnectAccount(accounts, 'acct_live'),
		/Invalid API Key/
	);
});
