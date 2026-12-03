// A01 — POST /api/invoices/[id]/checkout must refuse a support-view
// verdict. Executed route-level test: the REAL route handler, the REAL
// canAccessProject / loadProjectForUser (src/lib/vault.js) and the REAL
// createCheckoutSession (src/lib/invoices.js) run against a stubbed
// PostgREST boundary (globalThis.fetch, the house pattern from
// tests/zapier-routes.test.mjs) and the repo's fake Stripe
// (globalThis.__fakeStripe via tests/helpers/fake-connect.mjs).
//
// Cases:
//   supportView verdict  -> 403 + the B1 string, Stripe never called
//   project client       -> 200 + checkout URL
//   owning studio        -> 200 + checkout URL
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

process.env.PUBLIC_SUPABASE_URL = 'https://a01.example.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';

const { POST } = await import('../src/routes/api/invoices/[id]/checkout/+server.js');

const PROJECT = { id: 'proj1', agency_id: 'studio1', client_email: 'client@example.test', project_name: 'A01 Project', is_archived: false };
const INVOICE = { id: 'inv1', project_id: 'proj1', status: 'sent', amount_cents: 4900, currency: 'usd', stripe_connected_account_id: 'acct_1', stripe_checkout_session_id: null, milestone_id: null };

let scenario; // { user, role, userSeesProject }
let stripeCreates;
const originalFetch = globalThis.fetch;

function jsonResponse(data, status = 200) {
	return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
function objectOr406(row, accept) {
	if (!row) return jsonResponse({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }, 406);
	return jsonResponse(row);
}

function installFetchStub() {
	globalThis.fetch = async (input, init = {}) => {
		const url = new URL(String(input));
		const method = (init.method || 'GET').toUpperCase();
		const headers = new Headers(init.headers);
		const isAdmin = (headers.get('apikey') || '') === 'service-key' || (headers.get('Authorization') || '').includes('service-key');
		const table = url.pathname.split('/').pop();
		const select = url.searchParams.get('select') || '';
		const wantsObject = (headers.get('Accept') || '').includes('pgrst.object');

		if (table === 'projects' && method === 'GET') {
			if (!isAdmin) return objectOr406(scenario.userSeesProject ? PROJECT : null);
			return objectOr406(PROJECT); // admin fallback load
		}
		if (table === 'project_members' && method === 'GET') return jsonResponse(null, 406); // no membership
		if (table === 'users' && method === 'GET') {
			if (select === 'role') return objectOr406({ role: scenario.role });
			// studio lookup for the support path
			return objectOr406({ allow_support_access: true, studio_name: 'Studio One', email: 'studio@example.test' });
		}
		if (table === 'support_sessions' && method === 'GET') {
			return jsonResponse([{ id: 'sess1', agency_id: 'studio1', admin_user_id: 'admin1', expires_at: new Date(Date.now() + 3600e3).toISOString(), ended_at: null }]);
		}
		if (table === 'invoices' && method === 'GET') return objectOr406(INVOICE);
		if (table === 'invoices' && method === 'PATCH') {
			const prefer = headers.get('Prefer') || '';
			if (prefer.includes('return=representation')) return jsonResponse([{ id: 'inv1' }]);
			return new Response(null, { status: 204 });
		}
		throw new Error(`A01 stub: unexpected ${method} ${url.pathname}?${url.searchParams}`);
	};
}

function makeEvent(user) {
	const supabase = createClient('https://a01.example.test', 'user-key');
	return {
		params: { id: 'inv1' },
		request: new Request('https://miseportal.com/api/invoices/inv1/checkout', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ project_id: 'proj1' })
		}),
		locals: { user, supabase },
		url: new URL('https://miseportal.com/api/invoices/inv1/checkout')
	};
}

beforeEach(() => {
	stripeCreates = 0;
	globalThis.__fakeStripe = {
		checkout: {
			sessions: {
				create: async () => { stripeCreates += 1; return { id: 'cs_test_1', url: 'https://checkout.stripe.test/pay/cs_test_1' }; },
				retrieve: async () => null,
				expire: async () => ({})
			}
		}
	};
	installFetchStub();
});
afterEach(() => { globalThis.fetch = originalFetch; });

describe('A01 — checkout route refuses support view', () => {
	it('supportView verdict receives 403 + the B1 string and Stripe is never called', async () => {
		scenario = { role: 'admin', userSeesProject: false };
		const user = { id: 'admin1', email: 'admin@example.test' };
		await assert.rejects(
			() => POST(makeEvent(user)),
			(err) => {
				assert.equal(err.status, 403);
				assert.equal(err.body.message, 'Disabled in read-only support view');
				return true;
			}
		);
		assert.equal(stripeCreates, 0, 'no checkout session may be created for a support view');
	});

	it('the project client still receives a checkout URL', async () => {
		scenario = { role: 'client', userSeesProject: true };
		const user = { id: 'client1', email: 'client@example.test' };
		const res = await POST(makeEvent(user));
		assert.equal(res.status, 200);
		assert.equal((await res.json()).url, 'https://checkout.stripe.test/pay/cs_test_1');
		assert.equal(stripeCreates, 1);
	});

	it('the owning studio still receives a checkout URL', async () => {
		scenario = { role: 'agency', userSeesProject: true };
		const user = { id: 'studio1', email: 'studio@example.test' };
		const res = await POST(makeEvent(user));
		assert.equal(res.status, 200);
		assert.equal((await res.json()).url, 'https://checkout.stripe.test/pay/cs_test_1');
		assert.equal(stripeCreates, 1);
	});

	it('source shape: the route file carries the supportView refusal (house net)', () => {
		const src = readFileSync(new URL('../src/routes/api/invoices/[id]/checkout/+server.js', import.meta.url), 'utf8');
		assert.match(src, /if \(access\.supportView\) throw error\(403, SUPPORT_VIEW_BLOCK_REASON\)/);
	});
});
