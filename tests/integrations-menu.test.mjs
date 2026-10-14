// PR-D — Integrations settings menu: one uniform anatomy for all
// five entries, and permissions lines whose verbs are pinned to the
// OAuth scopes the connect routes actually request. The scope
// fixture is parsed from the lib files at test time: if a scope set
// ever widens, this suite fails until the line (and the fixture
// expectations below) are updated to match — the line can never
// silently understate the access again.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const settings = readFileSync(new URL('../src/routes/settings/+page.svelte', import.meta.url), 'utf8');
const googleLib = readFileSync(new URL('../src/lib/googleDrive.js', import.meta.url), 'utf8');
const qboLib = readFileSync(new URL('../src/lib/quickbooks.js', import.meta.url), 'utf8');
const zapierLib = readFileSync(new URL('../src/lib/zapier.js', import.meta.url), 'utf8');

function scopeArray(source, name) {
	const m = source.match(new RegExp(`${name} = \\[([^\\]]+)\\]`));
	assert.ok(m, `${name} not found`);
	return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}
const DRIVE_SCOPES = scopeArray(googleLib, 'DRIVE_SCOPES');
const GMAIL_SCOPES = scopeArray(googleLib, 'GMAIL_SCOPES');
const QBO_SCOPES = scopeArray(qboLib, 'QBO_SCOPES');
const ZAPIER_SCOPES = scopeArray(zapierLib, 'ZAPIER_SCOPES');

function panel(id) {
	const start = settings.indexOf(`id="${id}"`);
	assert.ok(start > -1, `panel #${id} missing`);
	return settings.slice(settings.lastIndexOf('<section', start), settings.indexOf('</section>', start));
}

describe('PR-D — uniform anatomy, all five entries', () => {
	it('entries render in the unified order: Drive, Gmail, QuickBooks, Zapier, Request', () => {
		const ids = ['id="drive"', 'id="gmail"', 'id="quickbooks"', 'id="zapier"', 'id="integration-request"'];
		const at = ids.map((i) => settings.indexOf(i));
		assert.ok(at.every((v, i) => v > -1 && (i === 0 || v > at[i - 1])), `order broken: ${at}`);
		const nav = ['href="#drive"', 'href="#gmail"', 'href="#quickbooks"', 'href="#zapier"'].map((i) => settings.indexOf(i));
		assert.ok(nav.every((v, i) => v > -1 && (i === 0 || v > nav[i - 1])), 'sub-nav order broken');
	});
	for (const [id, initial, brand] of [
		['drive', 'D', '#34A853'],
		['gmail', 'M', '#EA4335'],
		['quickbooks', 'Q', '#2CA01C'],
		['zapier', 'Z', '#FF4A00'],
	]) {
		it(`#${id}: mark, name, job, chip, perms — in that order`, () => {
			const p = panel(id);
			assert.match(p, new RegExp(`class="int-mark" style="--int-brand: ${brand}"[^>]*>${initial}<`));
			assert.match(p, /<div class="int-id">\s*<h2>/);
			assert.match(p, /class="int-job"/);
			assert.match(p, /class="int-chip"[^>]*>\{[^}]*'Connected' : 'Not connected'\}/);
			assert.match(p, /class="int-perms"/);
			const order = ['int-mark', 'int-id', 'int-chip', 'int-actions', 'int-perms'].map((c) => p.indexOf(c));
			assert.ok(order.every((v, i) => v > -1 && (i === 0 || v > order[i - 1])), `#${id} anatomy order: ${order}`);
		});
	}
	it('the request entry completes the catalog with a real destination', () => {
		const p = panel('integration-request');
		assert.match(p, /<h2>Request an integration<\/h2>/);
		assert.match(p, /Don't see the tool you run your studio on\?/);
		assert.match(p, /href="mailto:support@miseportal\.com\?subject=Integration%20request"/);
	});
	it('existing flows are preserved: handlers, connect routes, Gmail test send', () => {
		assert.match(settings, /onclick=\{disconnectDrive\}/);
		assert.match(settings, /onclick=\{disconnectGmail\}/);
		assert.match(settings, /onclick=\{sendGmailTest\}/);
		assert.match(settings, /onclick=\{disconnectQuickbooks\}/);
		assert.match(settings, /onclick=\{disconnectZapier\}/);
		assert.match(settings, /class="btn btn-primary" href="\/api\/drive\/connect"/);
		assert.match(settings, /class="btn btn-primary" href="\/api\/gmail\/connect"/);
		assert.match(settings, /class="btn btn-primary" href="\/api\/quickbooks\/connect"/);
		assert.match(settings, /class="btn btn-primary" href="https:\/\/zapier\.com\/apps"/);
	});
});

describe('PR-D — permissions lines match the requested scopes', () => {
	it('the scope fixture is the least-privilege set the lines were written against', () => {
		assert.deepEqual(DRIVE_SCOPES, ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/userinfo.email']);
		assert.deepEqual(GMAIL_SCOPES, ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/userinfo.email']);
		assert.deepEqual(QBO_SCOPES, ['com.intuit.quickbooks.accounting']);
		assert.deepEqual(ZAPIER_SCOPES, ['read', 'write']);
	});
	it('Drive (readonly): the line promises reading, forbids changing', () => {
		assert.ok(DRIVE_SCOPES.some((s) => s.endsWith('drive.readonly')));
		assert.match(panel('drive'), /Mise can read files you pick in Drive and copy them into project vaults\. It can't change, delete, or share anything in your Drive\./);
	});
	it('Gmail (send-only): the line promises sending, forbids reading', () => {
		assert.ok(GMAIL_SCOPES.some((s) => s.endsWith('gmail.send')));
		assert.ok(!GMAIL_SCOPES.some((s) => /readonly|modify|mail\.google/.test(s)), 'a wider Gmail scope appeared — rewrite the line');
		assert.match(panel('gmail'), /Mise can send email from your address\. It can't read, search, change, or delete anything in your mailbox\./);
	});
	it('QuickBooks (accounting = read+write): the line says update, forbids money movement', () => {
		assert.match(panel('quickbooks'), /Mise can read and update accounting data in QuickBooks/);
		assert.match(panel('quickbooks'), /It can't move money or pay bills\./);
	});
	it('Zapier (read+write over Mise data): the line names read + create, forbids delete', () => {
		assert.match(panel('zapier'), /Zapier can read your projects and invoices in Mise, and create new projects and invoices from your Zaps\. It can't delete anything in Mise\./);
	});
});
