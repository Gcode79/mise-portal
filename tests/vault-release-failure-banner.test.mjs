// B7 — release failures surface in a role="alert" banner keyed on
// form.releaseFailed.
//
// RETARGETED (findings #3, AC-5 completed): this suite used to execute
// the /vault/[projectId] page's release action. That page is now a
// redirect-only route — its upload/release actions were deleted, so
// there is no vault-page action left to execute. The releaseFailed
// behaviour lives on the project page's ?/releaseFile action and its
// banner (pinned in tests/vault-manual-release.test.mjs); this suite
// now proves the retirement itself: the vault server module loads,
// exports NO actions, and its load always redirects to the Files
// panel. Executed against the real module, not source text.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const mod = await import('../src/routes/vault/[projectId]/+page.server.js');

describe('B7 retired — /vault/[projectId] is redirect-only', () => {
	it('exports no form actions (upload/release are gone)', () => {
		assert.equal(mod.actions, undefined);
	});

	it('load redirects every project to the Files panel', async () => {
		let thrown = null;
		try {
			await mod.load({ params: { projectId: 'proj1' } });
		} catch (e) {
			thrown = e;
		}
		assert.ok(thrown, 'load must throw the redirect');
		assert.equal(thrown.status, 303);
		assert.equal(thrown.location, '/project/proj1#vault');
	});
});
