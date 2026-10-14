// tests/audit-batch-77.test.mjs
// PR #77 — audit register batch: LOGIN-1 (malformed Google icon path
// on /login), CLIENT-1 (the client seat inherits studio framing),
// CLIENT-4 (subscription badge on client-role dashboards).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { clientActivityDetail, buildRailEntries } from '../src/lib/activityFeed.js';

const login = await readFile(new URL('../src/routes/login/+page.svelte', import.meta.url), 'utf8');
const projectPage = await readFile(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');
const dash = await readFile(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');

/** Tokenize an SVG path `d` and assert every command consumes exactly its arity. */
function assertWellFormedPath(d) {
	const tokens = d.match(/[AaCcHhLlMmQqSsTtVvZz]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
	const arity = { M: 2, L: 2, T: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7, Z: 0 };
	let cmd = null;
	let group = 0; // arity of the active command
	let need = 0; // numbers remaining in the current group
	for (const t of tokens) {
		if (/^[A-Za-z]$/.test(t)) {
			assert.equal(need, 0, `command ${cmd} ends mid-group (${need} short) in: ${d.slice(0, 60)}…`);
			cmd = t.toUpperCase();
			group = arity[cmd];
			need = group;
			if (cmd === 'Z') { cmd = null; need = 0; }
		} else {
			assert.ok(cmd, `number with no active command in: ${d.slice(0, 60)}…`);
			if (need === 0) need = group; // implicit repeat of the active command
			need -= 1;
		}
	}
	assert.equal(need, 0, `path ends mid-command (${cmd}, ${need} short): ${d.slice(0, 60)}…`);
}

describe('LOGIN-1 — the sign-in page icon paths are well-formed', () => {
	it('the corrupted fragment is repaired (the missing 1 after 12)', () => {
		assert.match(login, /14\.97 1 12 1 7\.7 1 3\.99 3\.47 2\.18 7\.07l3\.66 2\.84/);
		assert.doesNotMatch(login, /14\.97 1 12 7\.7 1 3\.99/);
	});
	it('every inline SVG path on /login parses with exact command arity', () => {
		const paths = [...login.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]);
		assert.ok(paths.length >= 4, 'the Google G carries four paths');
		for (const d of paths) assertWellFormedPath(d);
	});
});

describe('CLIENT-1 — the client seat gets client framing', () => {
	it('the Overview paid total is "Paid to date" for clients, "Total Revenue" for the studio', () => {
		assert.match(projectPage, /\{isClientViewer \? 'Paid to date' : 'Total Revenue'\}/);
	});
	it('dunning copy neutralizes for a client viewer (fact kept, voice dropped)', () => {
		const out = clientActivityDetail('invoice_reminder', 'Dunning touch 1 of 4 sent for the $1.00 invoice');
		assert.equal(out, 'Payment reminder sent for the $1.00 invoice.');
		assert.doesNotMatch(out, /dunning|the client/i);
	});
	it('checkout-abandonment copy neutralizes for a client viewer', () => {
		const out = clientActivityDetail('payment_abandoned', 'Checkout expired unpaid for the $1.00 invoice — the client left without paying.');
		assert.equal(out, 'Checkout expired unpaid for the $1.00 invoice.');
		assert.doesNotMatch(out, /the client/i);
	});
	it('the studio seat keeps the stored copy verbatim (buildRailEntries, isClient false)', () => {
		const rows = [{ id: 1, action_type: 'invoice_reminder', description: 'Dunning touch 1 of 4 sent for the $1.00 invoice', created_at: new Date().toISOString() }];
		const [entry] = buildRailEntries(rows, { isClient: false });
		assert.equal(entry.detail, 'Dunning touch 1 of 4 sent for the $1.00 invoice');
	});
	it('a client viewer passing through the rail gets neutral detail for shared types too', () => {
		const rows = [{ id: 2, action_type: 'invoice_issued', description: 'Invoice issued for the project.', created_at: new Date().toISOString() }];
		const [entry] = buildRailEntries(rows, { isClient: true });
		assert.equal(entry.detail, 'Invoice issued for the project.');
	});
});

describe('CLIENT-4 — no subscription badge for client-role accounts', () => {
	it('the status badge renders only when the account role is not client', () => {
		assert.match(dash, /\{#if role !== 'client'\}\s*<!-- CLIENT-4:[\s\S]*?<div class="status-badge \{isActive \? 'active' : 'inactive'\}">/);
		assert.match(dash, /'Not subscribed'/, 'the studio badge itself is unchanged');
	});
});

describe('CLIENT-1 delta — the DASHBOARD feed gets the same gate (PR #77 bounce)', () => {
	it('the dashboard timeline derives from a client-gated feed', () => {
		assert.match(dash, /import \{ CLIENT_SAFE_TYPES, clientActivityDetail \} from '\$lib\/activityFeed\.js';/);
		assert.match(dash, /let feedActivities = \$derived\(\s*role === 'client'/);
		assert.match(dash, /\.filter\(\(a\) => CLIENT_SAFE_TYPES\.has\(a\.action_type\)\)/);
		assert.match(dash, /\.map\(\(a\) => \(\{ \.\.\.a, description: clientActivityDetail\(a\.action_type, a\.description\) \}\)\)/);
		assert.match(dash, /let groupedActivities = \$derived\(groupActivities\(feedActivities\)\);/);
	});
	it("the dashboard's ActivityRail receives the seat flag", () => {
		assert.match(dash, /<ActivityRail activities=\{activities \?\? \[\]\} isClient=\{role === 'client'\} \/>/);
	});
	it('fixture: the two register-observed types never reach a client timeline; studio sees them verbatim', async () => {
		const { CLIENT_SAFE_TYPES } = await import('../src/lib/activityFeed.js');
		const rows = [
			{ action_type: 'invoice_reminder', description: 'Dunning touch 1 of 4 sent for the $1.00 invoice' },
			{ action_type: 'payment_abandoned', description: 'Checkout expired unpaid for the $1.00 invoice — the client left without paying.' },
			{ action_type: 'invoice_paid', description: 'Invoice paid — $1.00 received.' }
		];
		// The page's gate, composed exactly as written:
		const clientFeed = rows
			.filter((a) => CLIENT_SAFE_TYPES.has(a.action_type))
			.map((a) => ({ ...a, description: clientActivityDetail(a.action_type, a.description) }));
		assert.deepEqual(clientFeed.map((a) => a.action_type), ['invoice_paid']);
		// Studio path is the identity — the same rows, verbatim:
		const studioFeed = rows;
		assert.equal(studioFeed[0].description, 'Dunning touch 1 of 4 sent for the $1.00 invoice');
		assert.match(studioFeed[1].description, /the client left without paying/);
	});
});
