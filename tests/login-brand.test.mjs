// tests/login-brand.test.mjs
// Audit M-5: the sign-in wall carries a White-Label studio's identity
// through the journey context (invite token / project next). The rule is
// the product's own suppression rule — White-Label plan AND the
// hide-Mise-branding toggle — and every failure falls back to Mise.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveContextBrand } from '../src/lib/loginBrand.js';
import { hashInviteToken } from '../src/lib/invites.js';

const PROJECT_ID = '5f0c1d2a-32af-47e4-8504-f62ca09a8086';
const AGENCY_ID = 'edfc5e09-da1c-4a8d-953f-7d21902c9639';
const TOKEN = 'tok_test_123';

/** A minimal fake of the Supabase query builder the resolvers use. */
function fakeAdmin(tables) {
	return {
		from(table) {
			const rows = tables[table] ?? [];
			return {
				select: () => ({
					eq: (col, val) => ({
						maybeSingle: async () => ({ data: rows.find((r) => r[col] === val) ?? null, error: null })
					})
				})
			};
		}
	};
}

async function adminWith(agency, { invite = true } = {}) {
	return fakeAdmin({
		projects: [{ id: PROJECT_ID, agency_id: AGENCY_ID, logo_url: 'https://cdn.example/studio.png' }],
		users: agency ? [{ id: AGENCY_ID, ...agency }] : [],
		project_invites: [
			{
				id: 'inv1',
				project_id: PROJECT_ID,
				token_hash: await hashInviteToken(TOKEN),
				expires_at: null,
				revoked_at: null,
				max_uses: null,
				uses: null
			}
		].filter(() => invite)
	});
}

const WL = { studio_name: 'Koto Studio', hide_mise_branding: true, plan: 'whitelabel' };

describe('resolveContextBrand (audit M-5)', () => {
	it('project next + White-Label studio → the studio name and logo', async () => {
		const admin = await adminWith(WL);
		const out = await resolveContextBrand(admin, `/project/${PROJECT_ID}`);
		assert.equal(out.brandName, 'Koto Studio');
		assert.equal(out.brandLogoUrl, 'https://cdn.example/studio.png');
	});
	it('invite next + White-Label studio → the studio brand rides through the invite', async () => {
		const admin = await adminWith(WL);
		const out = await resolveContextBrand(admin, `/invite/${TOKEN}`);
		assert.equal(out.brandName, 'Koto Studio');
	});
	it('White-Label plan with the toggle OFF → Mise (no branding)', async () => {
		const admin = await adminWith({ ...WL, hide_mise_branding: false });
		const out = await resolveContextBrand(admin, `/project/${PROJECT_ID}`);
		assert.deepEqual(out, { brandName: null, brandLogoUrl: null });
	});
	it('toggle on but not the White-Label plan → Mise (the rule is server-enforced)', async () => {
		const admin = await adminWith({ ...WL, plan: 'studio' });
		const out = await resolveContextBrand(admin, `/project/${PROJECT_ID}`);
		assert.equal(out.brandName, null);
	});
	it('an unusable or unknown invite resolves nothing', async () => {
		const admin = await adminWith(WL, { invite: false });
		const out = await resolveContextBrand(admin, `/invite/${TOKEN}`);
		assert.equal(out.brandName, null);
	});
	it('a non-journey next resolves nothing', async () => {
		const admin = await adminWith(WL);
		assert.equal((await resolveContextBrand(admin, '/dashboard')).brandName, null);
		assert.equal((await resolveContextBrand(admin, null)).brandName, null);
	});
	it('an unknown project id resolves nothing', async () => {
		const admin = await adminWith(WL);
		const out = await resolveContextBrand(admin, '/project/11111111-2222-3333-4444-555555555555');
		assert.equal(out.brandName, null);
	});
});
