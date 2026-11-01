// tests/w3-2-billing-payouts.test.mjs
//
// Wave 3 item 2: Billing vs Payouts separation (governing text,
// Oct 29): the studio's subscription billing to Mise and its client
// payouts via Connect are never commingled — isolated,
// single-responsibility panels, every figure dynamically bound.
//
// The render tests compile the REAL panel components and render them
// with real-shaped payloads (the 2026-10-30 fixture-gap lesson:
// source-slicing alone does not prove a surface).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';

import { shapeBillingInvoices, shapePaymentMethod, defaultPaymentMethodRef } from '../src/lib/billingDocs.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

/** Compile a leaf component and import its server build. */
async function loadComponent(relPath, tag) {
	const source = read(relPath);
	const { js } = compile(source, { generate: 'server', name: tag });
	const dir = new URL('./.render-tmp/', import.meta.url);
	mkdirSync(dir, { recursive: true });
	const file = new URL(`./.render-tmp/${tag}.mjs`, import.meta.url);
	writeFileSync(file, js.code);
	const mod = await import(file.href + `?v=${Date.now()}`);
	return mod.default;
}

describe('billingDocs shaping (pure)', () => {
	it('invoices shape to dated, formatted rows; paid amount wins over due', () => {
		const rows = shapeBillingInvoices([
			{ id: 'in_1', created: 1793404800, amount_paid: 9900, amount_due: 0, status: 'paid', hosted_invoice_url: 'https://invoice.stripe.com/i/1' },
			{ id: 'in_2', created: 1790812800, amount_paid: 0, amount_due: 4900, status: 'open', hosted_invoice_url: null }
		]);
		assert.equal(rows[0].amountLabel, '$99.00');
		assert.equal(rows[0].statusLabel, 'paid');
		assert.equal(rows[0].hostedUrl, 'https://invoice.stripe.com/i/1');
		assert.equal(rows[1].amountLabel, '$49.00');
		assert.equal(rows[1].hostedUrl, null);
		assert.deepEqual(shapeBillingInvoices([]), []);
	});
	it('payment method shapes brand/last4/expiry; null stays null', () => {
		assert.deepEqual(shapePaymentMethod({ card: { brand: 'visa', last4: '4242', exp_month: 4, exp_year: 2030 } }), {
			brandLabel: 'Visa',
			last4: '4242',
			expLabel: 'Expires 4/2030'
		});
		assert.equal(shapePaymentMethod(null), null);
	});
	it('invoice dates render in the timezone they are given (walk Finding 2)', () => {
		const inv = [{ id: 'in_1', created: Date.parse('2026-11-09T01:18:00Z') / 1000, amount_paid: 0, amount_due: 0, status: 'paid', hosted_invoice_url: null }];
		assert.equal(shapeBillingInvoices(inv)[0].label, 'November 9, 2026');
		assert.equal(shapeBillingInvoices(inv, 'Pacific/Honolulu')[0].label, 'November 8, 2026');
	});
	it('a direct card source shapes like a payment method (walk Finding 1 robustness)', () => {
		assert.deepEqual(shapePaymentMethod({ brand: 'visa', last4: '1108', exp_month: 8, exp_year: 2029 }), {
			brandLabel: 'Visa',
			last4: '1108',
			expLabel: 'Expires 8/2029'
		});
	});
});

describe('default payment method resolution (walk Finding 1, 2026-10-31)', () => {
	it('the customer invoice-settings default wins; the subscription default is the fallback', () => {
		const customer = { invoice_settings: { default_payment_method: 'pm_customer' } };
		const subscription = { default_payment_method: 'pm_subscription' };
		assert.equal(defaultPaymentMethodRef(customer, subscription), 'pm_customer');
		assert.equal(defaultPaymentMethodRef(null, subscription), 'pm_subscription');
		assert.equal(defaultPaymentMethodRef({ invoice_settings: {} }, subscription), 'pm_subscription');
	});
	it('an expanded object passes through as-is; nothing found reads null', () => {
		const pm = { id: 'pm_x', card: { brand: 'visa', last4: '1108' } };
		assert.equal(defaultPaymentMethodRef({ invoice_settings: { default_payment_method: pm } }), pm);
		assert.equal(defaultPaymentMethodRef(null, null), null);
		assert.equal(defaultPaymentMethodRef({}), null);
	});
});

describe('RENDER: BillingDocs (the real component, real payloads)', () => {
	it('manager payload: card + invoices + portal action render', async () => {
		const C = await loadComponent('../src/lib/components/BillingDocs.svelte', 'BillingDocs');
		const { body } = render(C, {
			props: {
				invoices: shapeBillingInvoices([
					{ id: 'in_1', created: 1793404800, amount_paid: 9900, amount_due: 0, status: 'paid', hosted_invoice_url: 'https://invoice.stripe.com/i/1' }
				]),
				paymentMethod: shapePaymentMethod({ card: { brand: 'visa', last4: '4242', exp_month: 4, exp_year: 2030 } }),
				portalAction: '?/customerPortal'
			}
		});
		assert.match(body, /Visa/);
		assert.match(body, /4242/);
		assert.match(body, /\$99\.00/);
		assert.match(body, /Manage billing/);
		assert.ok(!body.includes('No Mise invoices yet'));
	});
	it('empty payload: action-carrying empty states, no figures invented', async () => {
		const C = await loadComponent('../src/lib/components/BillingDocs.svelte', 'BillingDocs');
		const { body } = render(C, { props: { invoices: [], paymentMethod: null, portalAction: '?/customerPortal' } });
		assert.match(body, /No payment method on file/);
		assert.match(body, /No Mise invoices yet/);
		assert.match(body, /Manage billing/);
	});
	it('unavailable read: says so plainly, still offers the portal', async () => {
		const C = await loadComponent('../src/lib/components/BillingDocs.svelte', 'BillingDocs');
		const { body } = render(C, { props: { invoices: null, paymentMethod: null, portalAction: '?/customerPortal' } });
		assert.match(body, /could not load just now/);
		assert.match(body, /Manage billing/);
	});
});

describe('RENDER: PayoutsSummary (the real component, real payloads)', () => {
	const summary = {
		balances: [{ currency: 'usd', availableLabel: '$120.00', pendingLabel: '$30.00' }],
		inFlightLabel: '$30.00',
		nextArrivalLabel: 'Nov 4, 2026',
		paidTotalLabel: '$120.00',
		hasPaid: true,
		scheduleLabel: 'Payouts land on a rolling 2-day schedule'
	};
	it('onboarded payload: balances + stamped rate + next arrival render', async () => {
		const C = await loadComponent('../src/lib/components/PayoutsSummary.svelte', 'PayoutsSummary');
		const { body } = render(C, { props: { summary, takeRateLabel: '3%', payoutsHref: '/payouts', dashboardHref: '/dashboard' } });
		assert.match(body, /\$120\.00/);
		assert.match(body, /\$30\.00/);
		assert.match(body, /3% — your stamped rate/);
		assert.match(body, /Nov 4, 2026/);
		assert.match(body, /See all payouts/);
		assert.ok(!body.includes('Issue your first invoice'));
	});
	it('unavailable read: no fabricated zero anywhere', async () => {
		const C = await loadComponent('../src/lib/components/PayoutsSummary.svelte', 'PayoutsSummary');
		const { body } = render(C, { props: { summary: null, takeRateLabel: '3%', payoutsHref: '/payouts', dashboardHref: '/dashboard' } });
		assert.match(body, /could not load just now/);
		assert.ok(!/\$\d/.test(body), 'a failed read must never print a dollar figure');
	});
	it('zero state: the first-invoice action is the primary element', async () => {
		const C = await loadComponent('../src/lib/components/PayoutsSummary.svelte', 'PayoutsSummary');
		const zero = { ...summary, balances: [{ currency: 'usd', availableLabel: '$0.00', pendingLabel: '$0.00' }], hasPaid: false, nextArrivalLabel: null };
		const { body } = render(C, { props: { summary: zero, takeRateLabel: '2%', payoutsHref: '/payouts', dashboardHref: '/dashboard' } });
		assert.match(body, /No client payments yet/);
		assert.match(body, /Issue your first invoice/);
	});
	it('schedule line: a punctuated label renders ONE period (walk Finding 4 minor)', async () => {
		const C = await loadComponent('../src/lib/components/PayoutsSummary.svelte', 'PayoutsSummary');
		// The real producer (payoutScheduleLabel) ends its label with a
		// period; the component must not add a second one.
		const real = { ...summary, scheduleLabel: 'Payouts run daily, about 2 days after a payment clears.' };
		const { body } = render(C, { props: { summary: real, takeRateLabel: '2%', payoutsHref: '/payouts', dashboardHref: '/dashboard' } });
		assert.match(body, /after a payment clears\./);
		assert.ok(!body.includes('clears..'), 'no double period after the schedule label');
	});
});

describe('walk Finding 4, as ruled 2026-11-01 — ONE rate root, tier first', () => {
	it('single source of truth: the stamper and both Payouts surfaces draw from takeRateBpsForAgency', () => {
		const invoices = read('../src/lib/invoices.js');
		assert.match(invoices, /const takeBps = takeRateBpsForAgency\(agency\)/);
		assert.match(invoices, /take_rate_bps: takeBps/);
		const payoutsServer = read('../src/routes/payouts/+page.server.js');
		assert.match(payoutsServer, /takeRateBps: takeRateBpsForAgency\(me\)/);
		const settingsServer = read('../src/routes/settings/+page.server.js');
		assert.match(settingsServer, /takeRateBps: takeRateBpsForAgency\(/);
	});
	it('no parallel resolver survives: billing.js carries no tier-only twin', () => {
		const billing = read('../src/lib/billing.js');
		assert.ok(!billing.includes('tierTakeRateBps'), 'the parallel tier resolver is deleted, not left to drift');
		assert.ok(!read('../src/routes/settings/+page.server.js').includes('tierTakeRateBps'));
		assert.ok(!read('../src/routes/payouts/+page.server.js').includes('tierTakeRateBps'));
	});
	it('the Billing badge renders the FOUNDING figure from its own field (a status marker, not the fee)', () => {
		const settingsServer = read('../src/routes/settings/+page.server.js');
		assert.match(settingsServer, /foundingTakeRateBps: userRecord\?\.is_founding \? \(userRecord\?\.founding_take_rate_bps \?\? FOUNDING_TAKE_RATE_BPS\) : null/);
		const page = read('../src/routes/settings/+page.svelte');
		assert.match(page, /Founding Studio · \{foundingPct\}% locked for life/, 'the badge text reads the founding figure');
		assert.match(page, /title="Your take rate is locked at \{foundingPct\}% for life\."/, 'and so does its title');
	});
});

describe('separation pins (source)', () => {
	it('settings carries two isolated panels: Billing (subscription) and Payouts (Connect)', () => {
		const page = read('../src/routes/settings/+page.svelte');
		assert.match(page, /aria-label="Billing"/);
		assert.match(page, /id="payouts" aria-label="Payouts"/);
		assert.ok(!page.includes('aria-label="Client payments"'), 'the commingled panel title is gone');
		assert.ok(!page.includes('<h2>Client payments</h2>'));
		// The Billing section never renders payout data and vice versa:
		const billing = page.slice(page.indexOf('id="billing"'), page.indexOf('<!-- Usage -->'));
		assert.ok(!billing.includes('PayoutsSummary'), 'no payout figures inside Billing');
		const payouts = page.slice(page.indexOf('id="payouts"'), page.indexOf('<!-- Profile photo -->'));
		assert.ok(!payouts.includes('BillingDocs'), 'no billing documents inside Payouts');
		assert.match(payouts, /PayoutsSummary/);
	});
	it('figures bind dynamically: the rate comes from the stamped bps, never static copy', () => {
		const page = read('../src/routes/settings/+page.svelte');
		// Amended twice, deliberately. 2026-10-31 (walk Finding 4):
		// the label briefly bound a separate tier field. 2026-11-01
		// (Joshua's ruling): ONE root — the core resolver itself is
		// tier-first now, so m.takeRateBps IS the tier-correct rate
		// for every consumer, and the label binds it again.
		assert.match(page, /takeRateLabel=\{`?\$\{?\(?m\.takeRateBps/);
		const server = read('../src/routes/settings/+page.server.js');
		assert.match(server, /billingDocsTask/);
		assert.match(server, /payoutSummaryTask/);
		assert.match(server, /shapeBillingInvoices/);
		const payoutsPage = read('../src/routes/payouts/+page.svelte');
		assert.match(payoutsPage, /data\.takeRateBps/);
		assert.match(payoutsPage, /Settings, Billing/);
	});
	it('boundary: clients are redirected out of studio settings; payouts page is role-gated', () => {
		const server = read('../src/routes/settings/+page.server.js');
		assert.match(server, /role === ROLE_CLIENT/);
		assert.match(server, /redirect\(303, '\/settings\/client'\)/);
		const payoutsServer = read('../src/routes/payouts/+page.server.js');
		assert.match(payoutsServer, /requireRoles\(role, \[ROLE_ADMIN, ROLE_AGENCY\]/);
	});
	it('new panel components carry no raw hex (theme tokens only)', () => {
		for (const f of ['../src/lib/components/BillingDocs.svelte', '../src/lib/components/PayoutsSummary.svelte']) {
			const src = read(f);
			assert.ok(!/#[0-9a-fA-F]{6}\b/.test(src), `${f} must style with tokens`);
		}
	});
});

describe('walk findings 1–3 (2026-10-31) — server wiring pins', () => {
	it('Finding 1: the panel resolves the DEFAULT payment method, list is only the fallback', () => {
		const server = read('../src/routes/settings/+page.server.js');
		assert.match(server, /customers\.retrieve/, 'the customer record (invoice settings) is read');
		assert.match(server, /defaultPaymentMethodRef/, 'the default PM reference drives the read');
		assert.match(server, /paymentMethods\.retrieve/, 'a default PM id is retrieved directly');
		assert.match(server, /paymentMethods\.list/, 'the card list remains as the fallback');
	});
	it('Finding 2: billing dates carry the studio timezone from the request to the panel', () => {
		const server = read('../src/routes/settings/+page.server.js');
		assert.match(server, /platform\?\.cf\?\.timezone/, 'the timezone comes off the Cloudflare request properties');
		assert.match(server, /billingTimeZone/);
		assert.match(server, /shapeBillingInvoices\(invRes\.value\.data \?\? \[\], billingTimeZone\)/, 'invoice labels shape in the studio zone');
		const page = read('../src/routes/settings/+page.svelte');
		assert.match(page, /m\.billingTimeZone \?\? 'UTC'/, 'the renewal renders in the studio zone');
	});
	it('Finding 3: subscription discounts are expanded so the comp state reads real data', () => {
		const server = read('../src/routes/settings/+page.server.js');
		assert.match(server, /expand: \['data\.discounts'\]/, 'unexpanded discount ids read as no discount at all');
		assert.match(server, /amountDueLabel: subscriptionComped\(subscription\) \? '\$0\.00' : null/);
		const page = read('../src/routes/settings/+page.svelte');
		assert.match(page, /plan-due/, 'the amount due renders beside the face price');
		assert.match(page, /m\.amountDueLabel/);
	});
	it('the Payouts panel is untouched by the Billing fixes', () => {
		const page = read('../src/routes/settings/+page.svelte');
		const payouts = page.slice(page.indexOf('id="payouts"'), page.indexOf('<!-- Profile photo -->'));
		assert.ok(!payouts.includes('amountDueLabel'), 'no billing due figure inside Payouts');
		assert.ok(!payouts.includes('plan-due'), 'no billing styling inside Payouts');
	});
});

describe('cleanup', () => {
	it('render temp dir is removed', () => {
		rmSync(new URL('./.render-tmp/', import.meta.url), { recursive: true, force: true });
		assert.ok(true);
	});
});
