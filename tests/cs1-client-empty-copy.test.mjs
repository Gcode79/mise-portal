// CS-1 (audit #4 cycle 2, client-seat QC finding): the Files /
// Invoices / Contracts panel empties rendered STUDIO-voiced copy in
// the client seat ("Upload deliverables…", "Issue your first
// invoice…", "Use New contract…"). The empties are now role-aware:
// the studio seat keeps its strings verbatim; the client seat gets
// client-voiced equivalents. Pattern follows the page's own intake
// empty and messages subtitle, which were already role-aware.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');

const STUDIO = [
	'Your vault is empty. Upload deliverables to share them with your client — files stay locked until their invoice is paid.',
	// AMENDED 2026-10-17 (Q2-1): the issue form no longer sits "above" the
	// empty state — it opens from the panel header action, so the studio
	// string now names the action, matching the Contracts empty's form.
	'No invoices yet. Use Issue invoice to start getting paid.',
	'No contracts yet. Use New contract to draft your first agreement.'
];
const CLIENT = [
	'No files yet. Files your studio shares with you appear here — they unlock as soon as their invoice is paid.',
	'No invoices yet. When your studio sends you an invoice, it appears here.',
	'No contracts yet. When your studio sends you an agreement, it appears here for review and signing.'
];

describe('CS-1 — role-aware panel empties', () => {
	it('each empty branches on isClientViewer with the client string first', () => {
		for (let i = 0; i < 3; i++) {
			const frag = `{#if isClientViewer}${CLIENT[i]}{:else}${STUDIO[i]}{/if}`;
			assert.ok(page.includes(frag), `empty ${i + 1} is role-split with verbatim branches`);
		}
	});
	it('studio strings survive exactly once each (the else branch)', () => {
		for (const s of STUDIO) assert.equal(page.split(s).length - 1, 1, s.slice(0, 40));
	});
	it('client strings carry no studio imperatives', () => {
		for (const s of CLIENT) {
			assert.ok(!/Upload|Issue your|New contract|your client/.test(s), s.slice(0, 40));
		}
	});
	it('the already-correct strings are untouched', () => {
		assert.ok(page.includes("The studio hasn't added intake questions yet."));
		assert.ok(page.includes('No messages yet. Start the conversation — ask anything about this project.'));
		assert.ok(page.includes("Discuss this project with {isClientViewer ? 'your studio' : 'your client'}"));
	});
});
