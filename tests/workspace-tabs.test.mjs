// tests/workspace-tabs.test.mjs
// Workspace tab split logic (pure functions in clientPortal.js).
// The rule under test (Joshua, 2026-10-13; locked in 2026-10-27 when the
// feature flag retired): Overview is the only base-page tab; Messages /
// Invoices / Files / Contracts are centered pop-out panels over it, each
// still a real hash-deep-linkable route.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { getMirrorTabs, isMirrorPanelTab, MIRROR_PANEL_TABS } from '../src/lib/clientPortal.js';

describe('getMirrorTabs', () => {
	// AMENDED 2026-10-31 (consistency ruling): order + labels follow the
	// app sidebar — Messages · Contracts · Invoices · Vault ('Files' retired
	// as a tab label; the sidebar's word governs).
	it('returns the five mirror tabs in order with demo labels on existing keys', () => {
		assert.deepEqual(getMirrorTabs(), [
			['overview', 'Overview'],
			['messages', 'Messages'],
			['agreements', 'Contracts'],
			['invoices', 'Invoices'],
			['vault', 'Vault']
		]);
	});
});

describe('isMirrorPanelTab', () => {
	it('overview is the base page, never a panel', () => {
		assert.equal(isMirrorPanelTab('overview'), false);
	});
	it('the other four tabs are panels', () => {
		for (const key of ['messages', 'invoices', 'vault', 'agreements']) {
			assert.equal(isMirrorPanelTab(key), true, key);
		}
	});
	it('bookings and unknown keys are not panels', () => {
		assert.equal(isMirrorPanelTab('bookings'), false);
		assert.equal(isMirrorPanelTab('nope'), false);
	});
	it('panel set matches the tab list minus overview', () => {
		const keys = getMirrorTabs().map(([k]) => k);
		assert.deepEqual([...MIRROR_PANEL_TABS].sort(), keys.filter((k) => k !== 'overview').sort());
	});
});
