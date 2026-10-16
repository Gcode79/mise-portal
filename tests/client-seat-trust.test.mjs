// Client-seat trust (cycle-3 board Q1-2 + Q1-3; Deploy #20 PR-B):
// draft contracts never reach the client seat (server-side filter on
// the payload — the body of an unsent agreement is the studio's
// working paper), contract pills print a human label instead of the
// raw enum, and the client dashboard's due terms are mutually
// exclusive exactly as the project page branches them.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { contractStatusLabel, CONTRACT_DRAFT, CONTRACT_SENT, CONTRACT_SIGNED, CONTRACT_VOID } from '../src/lib/contracts.js';

const read = (rel) => readFile(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const projectServer = await read('../src/routes/project/[id]/+page.server.js');
const projectPage = await read('../src/routes/project/[id]/+page.svelte');
const dashboard = await read('../src/routes/dashboard/+page.svelte');

describe('client-seat trust — contracts payload, labels, due terms', () => {
	it('the client payload excludes drafts server-side (sent/signed/void stay)', () => {
		assert.match(projectServer, /access\.role !== 'client' \|\| c\.status !== CONTRACT_DRAFT/);
	});
	it('payload rows carry the human label from the shared helper', () => {
		assert.ok(projectServer.includes('statusLabel: contractStatusLabel(c.status)'));
		assert.ok(projectPage.includes('{c.statusLabel || c.status}'), 'the pill prints the label, never the bare enum');
	});
	it('contractStatusLabel humanizes every status', () => {
		assert.equal(contractStatusLabel(CONTRACT_DRAFT), 'Draft');
		assert.equal(contractStatusLabel(CONTRACT_SENT), 'Awaiting signature');
		assert.equal(contractStatusLabel(CONTRACT_SIGNED), 'Signed');
		assert.equal(contractStatusLabel(CONTRACT_VOID), 'Void');
	});
	it('dashboard outstanding row: due terms are mutually exclusive', () => {
		assert.ok(dashboard.includes("{:else if inv.due_date}Due {formatDate(inv.due_date)}{:else}Due on receipt{/if}"), 'dated -> Due {date}; undated -> Due on receipt; never both');
		assert.ok(!dashboard.includes("{inv.status === 'overdue' ? 'Overdue' : 'Due on receipt'}"), 'the self-contradicting form is gone');
	});
});
