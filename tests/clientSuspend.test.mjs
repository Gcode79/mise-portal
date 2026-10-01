// tests/clientSuspend.test.mjs
//
// Unit tests for isClientSuspended() in src/lib/vault.js — the pure gate
// behind the client-suspend toggle. Both client legs (client_email match
// and invite membership) resolve to role 'client' in canAccessProject(), so
// one check covers both; studio legs (admin, agency) are never suspended.
// No database, no network. Run with: npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isClientSuspended } from '../src/lib/vault.js';

const clientAccess = { allowed: true, role: 'client', reason: 'project client' };
const memberAccess = { allowed: true, role: 'client', reason: 'project member' };
const agencyAccess = { allowed: true, role: 'agency', reason: 'owning agency' };
const adminAccess = { allowed: true, role: 'admin', reason: 'admin' };

describe('isClientSuspended', () => {
	it('suspends the client_email leg when the flag is set', () => {
		assert.equal(isClientSuspended({ client_suspended: true }, clientAccess), true);
	});

	it('suspends the invite-member leg when the flag is set', () => {
		assert.equal(isClientSuspended({ client_suspended: true }, memberAccess), true);
	});

	it('never suspends the owning agency', () => {
		assert.equal(isClientSuspended({ client_suspended: true }, agencyAccess), false);
	});

	it('never suspends the admin', () => {
		assert.equal(isClientSuspended({ client_suspended: true }, adminAccess), false);
	});

	it('is inert when the flag is false or missing', () => {
		assert.equal(isClientSuspended({ client_suspended: false }, clientAccess), false);
		assert.equal(isClientSuspended({}, clientAccess), false);
		assert.equal(isClientSuspended(null, clientAccess), false);
	});

	it('is inert when the caller is not entitled at all', () => {
		assert.equal(
			isClientSuspended({ client_suspended: true }, { allowed: false, role: null }),
			false
		);
	});
});
