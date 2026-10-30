// tests/w2-5-controls.test.mjs
//
// W2-5: studio controls on the drill-down — suspend / reinstate,
// comp apply / remove, plan change. Building the controls is
// engineering; USING one on a real account is the operator's
// deliberate act, so the pins hold the guard (admin-only, studio
// targets only, never self), the audit writes, and the suspension
// gate's narrow scope (workspace sign-in only — subscription and
// client portal access untouched).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { canControlStudio, COMP_COUPON_ID } from '../src/lib/studioControls.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('canControlStudio — the target guard', () => {
	const admin = { id: 'admin-1', role: 'admin' };
	it('an agency target controlled by a different admin passes', () => {
		assert.deepEqual(canControlStudio(admin, { id: 'studio-1', role: 'agency' }), { ok: true });
	});
	it('self, admin, client, and missing targets are refused', () => {
		assert.equal(canControlStudio(admin, { id: 'admin-1', role: 'agency' }).ok, false);
		assert.equal(canControlStudio(admin, { id: 'admin-2', role: 'admin' }).ok, false);
		assert.equal(canControlStudio(admin, { id: 'c-1', role: 'client' }).ok, false);
		assert.equal(canControlStudio(admin, null).ok, false);
		assert.equal(canControlStudio(null, { id: 'studio-1', role: 'agency' }).ok, false);
	});
	it('the comp coupon is one fixed shared id', () => {
		assert.equal(COMP_COUPON_ID, 'mise-comp-100');
	});
});

describe('suspension — migration, gate, login message', () => {
	it('migration 062 adds the stamp', () => {
		const sql = read('../migrations/062_studio_suspension.sql');
		assert.match(sql, /ADD COLUMN IF NOT EXISTS suspended_at timestamptz/);
	});
	it('the central gate blocks suspended non-admins like deleted ones, one notch softer', () => {
		const hooks = read('../src/hooks.server.js');
		assert.match(hooks, /userRecord\.suspended_at && userRecord\.role !== 'admin'/);
		assert.match(hooks, /account-suspended/);
		assert.match(hooks, /select\('role, deleted_at, suspended_at'\)/);
	});
	it('the login page explains the suspension bounce', () => {
		const login = read('../src/routes/login/+page.server.js');
		assert.match(login, /account-suspended/);
		assert.match(login, /This studio account is suspended\./);
	});
});

describe('the control actions', () => {
	const server = read('../src/routes/admin/studios/[id]/+page.server.js');
	it('all five actions exist and share the guarded prelude', () => {
		for (const name of ['suspendStudio', 'reinstateStudio', 'applyComp', 'removeComp', 'changePlan']) {
			assert.match(server, new RegExp(`${name}: async`));
		}
		assert.equal((server.match(/controlContext\(locals, params\.id\)/g) ?? []).length, 5);
		assert.match(server, /canControlStudio\(user, studio\)/);
	});
	it('every successful control writes the audit ledger', () => {
		for (const action of ['Studio suspended', 'Studio reinstated', 'Studio comp applied', 'Studio comp removed', 'Studio plan changed']) {
			assert.ok(server.includes(`action: '${action}'`), action);
		}
	});
	it('comp goes through the find-or-create coupon and Stripe discounts', () => {
		assert.match(server, /findOrCreateCompCoupon\(stripe\)/);
		assert.match(server, /discounts: \[\{ coupon: couponId \}\]/);
		assert.match(server, /discounts: \[\]/);
	});
	it('plan change reuses the self-serve machinery, immediate path', () => {
		assert.match(server, /validatePlanChange\(\{ currentPlan, requestedPlan, env \}\)/);
		assert.match(server, /assertSubscriptionChangeable\(\{ subscription, priceId: validation\.priceId \}\)/);
		assert.match(server, /buildImmediateUpdateParams\(\{/);
		assert.match(server, /pendingScheduleId\(subscription\)/);
		assert.match(server, /resolveSubscriptionPlan\(subscription, env\)/);
	});
	it('suspend and reinstate write only the stamp', () => {
		assert.match(server, /update\(\{ suspended_at: new Date\(\)\.toISOString\(\) \}\)/);
		assert.match(server, /update\(\{ suspended_at: null \}\)/);
	});
});

describe('the surfaces', () => {
	it('the drill-down renders the controls with house confirm gates', () => {
		const page = read('../src/routes/admin/studios/[id]/+page.svelte');
		assert.match(page, /Controls/);
		assert.match(page, /action="\?\/suspendStudio"/);
		assert.match(page, /action="\?\/applyComp"/);
		assert.match(page, /action="\?\/changePlan"/);
		assert.match(page, /their clients keep portal access/);
	});
	it('the observatory marks suspended studios', () => {
		const page = read('../src/routes/admin/+page.svelte');
		assert.match(page, /r\.suspended/);
		assert.match(page, />Suspended<\/span>/);
	});
});
