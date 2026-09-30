// tests/contracts-project-guard.test.mjs
//
// Cross-project guard: send/void/sign must reject a contract that does not
// belong to the project in the URL BEFORE mutating anything — never
// mutate-then-reject. Uses in-memory fakes, no database. Run with: npm test

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { sendContract, voidContract, signContract } from '../src/lib/contracts.js';

const CONTRACT = (overrides = {}) => ({
	id: 'ctr-1',
	project_id: 'proj-A',
	title: 'Test agreement',
	body: 'Terms.',
	status: 'draft',
	...overrides
});

/**
 * Fake admin client. The contracts table returns the canned contract on
 * maybeSingle; the update builder records whether a mutation was attempted
 * and must never fire in the mismatch cases.
 */
function makeAdmin({ contract } = {}) {
	let mutationAttempted = false;
	const table = (name) => {
		const c = { _name: name };
		c.select = () => c;
		c.eq = () => c;
		c.in = () => c;
		c.maybeSingle = async () => {
			if (name === 'contracts') return { data: contract ?? null, error: null };
			if (name === 'projects')
				return { data: { id: 'proj-A', agency_id: 'ag-1', client_email: 'client@example.com', project_name: 'P', is_archived: false }, error: null };
			return { data: null, error: null };
		};
		c.single = async () => {
			mutationAttempted = true;
			return { data: null, error: { message: 'should not happen' } };
		};
		c.insert = async () => ({ data: null, error: null });
		return c;
	};
	return {
		from: (name) => table(name),
		mutationAttempted: () => mutationAttempted
	};
}

describe('contract project guard', () => {
	it('sendContract rejects a foreign-project contract before mutating', async () => {
		const admin = makeAdmin({ contract: CONTRACT({ status: 'draft' }) });
		await assert.rejects(
			() => sendContract(admin, 'ctr-1', 'proj-B'),
			/Contract not found/
		);
		assert.equal(admin.mutationAttempted(), false);
	});

	it('voidContract rejects a foreign-project contract before mutating', async () => {
		const admin = makeAdmin({ contract: CONTRACT({ status: 'sent' }) });
		await assert.rejects(
			() => voidContract(admin, 'ctr-1', 'proj-B'),
			/Contract not found/
		);
		assert.equal(admin.mutationAttempted(), false);
	});

	it('signContract rejects a foreign-project contract before mutating', async () => {
		const admin = makeAdmin({ contract: CONTRACT({ status: 'sent' }) });
		await assert.rejects(
			() =>
				signContract(admin, {
					contractId: 'ctr-1',
					projectId: 'proj-B',
					signerName: 'Jane Client',
					signerEmail: 'client@example.com'
				}),
			/Contract not found/
		);
		assert.equal(admin.mutationAttempted(), false);
	});

	it('matching projectId passes the guard (no false rejection)', async () => {
		// Status 'sent' passes the project guard, then fails the draft-only
		// rule — proving the guard itself did not reject.
		const admin = makeAdmin({ contract: CONTRACT({ status: 'sent' }) });
		await assert.rejects(
			() => sendContract(admin, 'ctr-1', 'proj-A'),
			/Only draft contracts can be sent/
		);
		assert.equal(admin.mutationAttempted(), false);
	});
});
