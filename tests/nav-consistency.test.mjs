// Nav consistency (Oct 31 ruling): the settings top-level is exactly
// Account / Billing / Payouts / Integrations — categories hold children,
// leaves are destinations — and the project-section order + labels agree
// on every surface that shows them (sidebar governs).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const settings = await readFile(new URL('../src/routes/settings/+page.svelte', import.meta.url), 'utf8');
const dash = await readFile(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');
const navSlice = settings.slice(settings.indexOf('settings-sidebar'), settings.indexOf('</nav>', settings.indexOf('settings-sidebar')));

describe('settings nav — the four-entry top level', () => {
	it('top row is Account (category), Billing (leaf), Payouts (leaf), Integrations (category) — in that order', () => {
		const row = navSlice.slice(0, navSlice.indexOf('</div>'));
		const tops = [...row.matchAll(/>(Account|Billing|Payouts|Integrations)</g)].map((m) => m[1]);
		assert.deepEqual(tops, ['Account', 'Billing', 'Payouts', 'Integrations']);
		const cats = [...navSlice.matchAll(/aria-expanded=\{openNavGroup === '(\w+)'\}/g)].map((m) => m[1]);
		assert.deepEqual(cats, ['account', 'integrations'], 'only the two categories are toggles; the money leaves are links');
		assert.match(navSlice, /<a class="settings-top" href="#billing">Billing<\/a>/);
		assert.match(navSlice, /<a class="settings-top" href="#payouts">Payouts<\/a>/);
	});
	it('integrations children are nested, never top-level: Drive, Gmail, QuickBooks, Zapier, Request', () => {
		const at = navSlice.indexOf("{#if openNavGroup === 'integrations'}");
		const sub = navSlice.slice(at, at + 900);
		for (const href of ['#drive', '#gmail', '#quickbooks', '#zapier', '#integration-request'])
			assert.ok(sub.includes(`href="${href}"`), `${href} rides inside the Integrations category`);
	});
	it('account children cover the non-money sections in page order', () => {
		const at = navSlice.indexOf("{#if openNavGroup === 'account'}");
		const sub = navSlice.slice(at, navSlice.indexOf("{#if openNavGroup === 'integrations'}"));
		const hrefs = [...sub.matchAll(/href="(#[^"]+)"/g)].map((m) => m[1]);
		assert.deepEqual(hrefs, ['#profile', '#branding', '#domain', '#preferences', '#security', '#admin', '#delete-account']);
	});
	it('every nav target exists as a section anchor on the page', () => {
		for (const id of ['billing', 'payouts', 'profile', 'branding', 'domain', 'preferences', 'security', 'admin', 'delete-account', 'drive', 'gmail', 'quickbooks', 'zapier', 'integration-request'])
			assert.ok(settings.includes(`id="${id}"`), `#${id} section anchor exists`);
	});
	it('the row can never wrap (nowrap + overflow, no stacked group labels)', () => {
		assert.match(settings, /\.settings-row \{ display: flex; flex-wrap: nowrap;/);
		assert.ok(!settings.includes('settings-group-label'), 'the old stacked group-label pattern is gone');
	});
});

describe('project-section order agrees across surfaces', () => {
	it('dashboard tabs run Messages · Contracts · Invoices · Vault', () => {
		const labels = [...dash.matchAll(/class="da-tab" href=\{`\/project\/\$\{activeProject\.id\}#\w+`\}>(\w+)</g)].map((m) => m[1]);
		assert.deepEqual(labels, ['Messages', 'Contracts', 'Invoices', 'Vault']);
	});
});
