// Premium V2 · B3 — interaction states: components, settings banners,
// subscribe idempotency, expired-session threading.
//
// Behavioral where the harness allows it: the subscribe session
// builder runs against a Stripe double with real idempotency replay
// semantics (the invoice-lifecycle pattern), and the
// subscription-status endpoint runs against fake locals. Wiring that
// needs a browser (component rendering, page banners) is pinned at
// source level, the house pattern for page files.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createSubscribeCheckoutSession, subscribeIdempotencyKey } from '../src/lib/subscribeSession.js';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const formShell = read('src/lib/components/FormShell.svelte');
const statePanel = read('src/lib/components/StatePanel.svelte');
const pendingConfirm = read('src/lib/components/PendingConfirm.svelte');
const settingsServer = read('src/routes/settings/+page.server.js');
const settingsPage = read('src/routes/settings/+page.svelte');

// --- (b) subscribe idempotency: double-submit -> one session ---------
// Stripe double with real idempotency-key semantics: same key returns
// the SAME session object, like Stripe's 24h idempotency cache.
function makeFakeStripe() {
	const calls = [];
	const byKey = new Map();
	let n = 0;
	return {
		calls,
		checkout: {
			sessions: {
				create: async (params, opts) => {
					calls.push({ params, idempotencyKey: opts?.idempotencyKey });
					const key = opts?.idempotencyKey;
					if (key && byKey.has(key)) return byKey.get(key);
					n += 1;
					const s = { id: `cs_test_${n}`, url: `https://checkout.stripe.com/pay/cs_test_${n}` };
					if (key) byKey.set(key, s);
					return s;
				}
			}
		}
	};
}

const ARGS = {
	customerId: 'cus_123',
	userId: 'user_42',
	email: 'studio@example.com',
	planKey: 'studio',
	priceId: 'price_studio',
	origin: 'https://miseportal.com'
};

describe('B3(b) · subscribe idempotency', () => {
	it('the key is the house shape: subscribe-<userId>-<priceId>', () => {
		assert.equal(subscribeIdempotencyKey('user_42', 'price_studio'), 'subscribe-user_42-price_studio');
	});

	it('double-submit replays ONE session (same id, same url)', async () => {
		const stripe = makeFakeStripe();
		const first = await createSubscribeCheckoutSession(stripe, ARGS);
		const second = await createSubscribeCheckoutSession(stripe, ARGS);
		assert.equal(stripe.calls.length, 2, 'both submits reached Stripe');
		assert.equal(second.id, first.id, 'the replay returns the same session');
		assert.equal(second.url, first.url);
		assert.ok(stripe.calls.every((c) => c.idempotencyKey === 'subscribe-user_42-price_studio'));
	});

	it('a different plan is a different intent (new key, new session)', async () => {
		const stripe = makeFakeStripe();
		const a = await createSubscribeCheckoutSession(stripe, ARGS);
		const b = await createSubscribeCheckoutSession(stripe, { ...ARGS, planKey: 'solo', priceId: 'price_solo' });
		assert.notEqual(b.id, a.id);
		assert.equal(stripe.calls[1].idempotencyKey, 'subscribe-user_42-price_solo');
	});

	it('the session params carry the settings return URLs + plan metadata', async () => {
		const stripe = makeFakeStripe();
		await createSubscribeCheckoutSession(stripe, ARGS);
		const p = stripe.calls[0].params;
		assert.equal(p.success_url, 'https://miseportal.com/settings?success=true');
		assert.equal(p.cancel_url, 'https://miseportal.com/settings?canceled=true');
		assert.equal(p.mode, 'subscription');
		assert.deepEqual(p.line_items, [{ price: 'price_studio', quantity: 1 }]);
		assert.equal(p.metadata.plan, 'studio');
	});

	it('the settings action builds its session through the shared builder', () => {
		assert.match(settingsServer, /createSubscribeCheckoutSession\(stripe, \{/);
		assert.match(settingsServer, /idempotency_key_in_use/);
	});
});

// --- the poll endpoint PendingConfirm trusts --------------------------
describe('B3(a) · /api/billing/subscription-status', () => {
	it('confirms only on a live backend status, from the caller\u2019s own row', async () => {
		const { GET } = await import('../src/routes/api/billing/subscription-status/+server.js');
		const localsFor = (status) => ({
			user: { id: 'user_42' },
			supabase: {
				from: () => ({
					select: () => ({
						eq: () => ({
							maybeSingle: async () => ({ data: status === null ? null : { subscription_status: status }, error: null })
						})
					})
				})
			}
		});
		for (const [status, expected] of [['active', true], ['trialing', true], ['none', false], ['canceled', false], ['past_due', false], [null, false]]) {
			const res = await GET({ locals: localsFor(status) });
			const body = await res.json();
			assert.equal(body.confirmed, expected, `status=${status}`);
			assert.equal(body.status, status ?? 'none');
		}
	});

	it('refuses signed-out callers', async () => {
		const { GET } = await import('../src/routes/api/billing/subscription-status/+server.js');
		await assert.rejects(() => GET({ locals: { user: null, supabase: {} } }), (e) => e.status === 401);
	});
});

// --- (a) settings banners: conditions --------------------------------
describe('B3(a) · settings checkout-return banners', () => {
	it('the load reads the return params into checkoutReturn', () => {
		assert.match(settingsServer, /export const load = async \(\{ locals, platform, url \}\)/);
		assert.match(settingsServer, /checkoutReturn: url\.searchParams\.get\('success'\) === 'true' \? 'success' : url\.searchParams\.get\('canceled'\) === 'true' \? 'canceled' : null/);
	});

	it('the success banner is PendingConfirm against the live-status endpoint', () => {
		assert.match(settingsPage, /\{#if data\.checkoutReturn === 'success'\}/);
		assert.match(settingsPage, /<PendingConfirm\s+pollUrl="\/api\/billing\/subscription-status"/);
		assert.match(settingsPage, /confirmedText="Subscription active — your workspace is fully operational\."/);
	});

	it('the canceled banner renders its copy through PendingConfirm cancelled mode', () => {
		assert.match(settingsPage, /\{:else if data\.checkoutReturn === 'canceled'\}/);
		assert.match(settingsPage, /cancelledText="Checkout was canceled\. No charges were made\."/);
	});

	it('the dead data.success / data.canceled derivation is gone', () => {
		assert.ok(!settingsPage.includes("data).success === 'true'"), 'no data.success derivation');
		assert.ok(!settingsPage.includes("data).canceled === 'true'"), 'no data.canceled derivation');
	});

	it('subscribe failures render at the form, flagged by the action', () => {
		assert.match(settingsPage, /\{#if form\?\.error && form\?\.subscribe\}/);
		assert.match(settingsServer, /fail\(400, \{ subscribe: true, error: 'Billing is not linked/);
	});
});

// --- (c) expired-session destination threading ------------------------
describe('B3(c) · ?next= threading at the guarded loads/actions', () => {
	it('dashboard load bounces to /login?next=%2Fdashboard', () => {
		assert.match(read('src/routes/dashboard/+page.server.js'), /redirect\(303, '\/login\?next=%2Fdashboard'\)/);
	});
	it('dashboard/new load bounces to /login?next=%2Fdashboard%2Fnew', () => {
		assert.match(read('src/routes/dashboard/new/+page.server.js'), /redirect\(303, '\/login\?next=%2Fdashboard%2Fnew'\)/);
	});
	it('settings/client load bounces to /login?next=%2Fsettings%2Fclient', () => {
		assert.match(read('src/routes/settings/client/+page.server.js'), /redirect\(303, '\/login\?next=%2Fsettings%2Fclient'\)/);
	});
	it('settings load + every settings action bounce via LOGIN_NEXT', () => {
		assert.match(settingsServer, /const LOGIN_NEXT = '\/login\?next=%2Fsettings';/);
		assert.ok(!settingsServer.includes("redirect(303, '/login')"), 'no bare /login bounce remains in settings');
		const sites = settingsServer.match(/redirect\(303, LOGIN_NEXT\)/g) ?? [];
		assert.ok(sites.length >= 12, `expected >=12 threaded sites, got ${sites.length}`);
	});
	it('the account-deleted bounce keeps its error param (not a session expiry)', () => {
		assert.match(settingsServer, /redirect\(303, '\/login\?error=account-deleted'\)/);
	});
});

// --- component contracts (source shape) --------------------------------
describe('B3 · FormShell contract', () => {
	it('enhance drives the state machine; the fieldset disables while submitting', () => {
		assert.match(formShell, /use:enhance=\{\(\) => \{\s+submitting = true;/);
		assert.match(formShell, /<fieldset class="fs-fields" disabled=\{submitting\}>/);
		assert.match(formShell, /aria-busy=\{submitting\}/);
	});
	it('the page-level gate disables only the buttons, never the fieldset', () => {
		assert.match(formShell, /disabled=\{submitting \|\| disabled\}/);
		assert.ok(!formShell.includes('disabled={submitting || disabled}>\n\t\t{@render'), 'fieldset is not gated by the page prop');
	});
	it('pending shows a spinner + pending label; the secondary submit rides formaction', () => {
		assert.match(formShell, /fs-spinner/);
		assert.match(formShell, /\{pendingLabel\}/);
		assert.match(formShell, /formaction=\{secondaryAction\}/);
	});
	it('adopted by login (both forms), signup, invite accept, settings subscribe', () => {
		const login = read('src/routes/login/+page.svelte');
		assert.equal((login.match(/<FormShell/g) || []).length, 2, 'login: email + OTP forms');
		assert.match(login, /submitAction="\?\/login"/);
		assert.match(login, /secondaryAction="\?\/createAccount"/);
		assert.match(read('src/routes/signup/+page.svelte'), /<FormShell\s+action="\?\/signup"/);
		assert.match(read('src/routes/invite/[token]/+page.svelte'), /<FormShell action="\?\/accept"/);
		assert.match(settingsPage, /<FormShell\s+action="\?\/subscribe"/);
	});
});

describe('B3 · StatePanel contract', () => {
	it('speaks the four kinds; failure renders role="alert"; actions are real links', () => {
		assert.match(statePanel, /'empty' \| 'failure' \| 'denied' \| 'expired'/);
		assert.match(statePanel, /role=\{kind === 'failure' \? 'alert' : undefined\}/);
		assert.match(statePanel, /<a class="sp-action" class:sp-primary=\{action\.primary\} href=\{action\.href\}>/);
	});
	it('the invite invalid state uses it and gains a recovery action', () => {
		const invite = read('src/routes/invite/[token]/+page.svelte');
		assert.match(invite, /<StatePanel\s+kind="expired"/);
		assert.match(invite, /Contact support/);
		assert.match(invite, /mailto:support@miseportal\.com/);
	});
});

describe('B3 · PendingConfirm contract (MER-126)', () => {
	it('success renders only from the poll\u2019s confirmed flag', () => {
		assert.match(pendingConfirm, /if \(body\?\.confirmed\) \{\s+state = 'confirmed';/);
		assert.match(pendingConfirm, /\{#if state === 'confirmed'\}/);
	});
	it('timeout lands on an honest unconfirmed state with a manual re-check', () => {
		assert.match(pendingConfirm, /state = 'unconfirmed';/);
		assert.match(pendingConfirm, /Check again/);
	});
	it('cancelled renders cancelledText without polling', () => {
		assert.match(pendingConfirm, /if \(cancelled\) \{\s+state = 'cancelled';/);
	});
	it('confirmation re-reads server state before stripping the return params', () => {
		const confirmAt = pendingConfirm.indexOf("state = 'confirmed';");
		const invalidateAt = pendingConfirm.indexOf('await invalidateAll();', confirmAt);
		const stripAt = pendingConfirm.indexOf('window.history.replaceState', confirmAt);
		assert.ok(confirmAt > -1 && invalidateAt > confirmAt && stripAt > invalidateAt, 'order: confirm → invalidateAll → replaceState');
	});
});
