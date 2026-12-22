import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// SIBLING-BRANCH GUARD CENSUS (preventive control, 2026-12-17).
//
// Failure pattern it exists to prevent: a cancellation-ordering guard
// lands on SOME Stripe webhook branches while sibling branches that
// write the same money state stay unguarded. GPT's residual review
// (items 6–9, 2026-12-17) found exactly this three times over after
// the F-1/F-2 fix: invoice.payment_succeeded flipped rows by customer
// with no guard at all (item 6), the sync branches' writes were not
// conditional on the guard read (item 7), and the checkout leg cleared
// the cancellation stamp before its grant completed (item 8). Each was
// caught by an external reviewer AFTER the fix was declared complete,
// because the original fix enumerated the branches it knew about
// instead of censusing the handler.
//
// This test removes the enumeration from human memory: it splits the
// webhook handler's `switch (event.type)` into arms FROM THE SOURCE,
// detects which arms write subscription/plan/access state on the
// users row, and asserts every such arm passes through
// cancellationDecision() — or is named below with its reason. A new
// branch, or a guard call deleted from an existing one, fails the
// suite. (Proven against the original defect: with the item-6 guard
// call removed from invoice.payment_succeeded in a scratch copy, this
// census fails naming that branch — see RECORD.md, Workstream B.)

const source = readFileSync(
	new URL('../src/routes/api/webhooks/stripe/+server.js', import.meta.url),
	'utf8'
);

// Helpers whose call IS a users-row state write even though the fluent
// .from('users').update(...) chain lives in the helper's own module.
// Any future helper that writes users state from a webhook branch
// must be added here — and its branch still needs the guard.
const WRITE_HELPERS = [
	{
		name: 'applyBoundCheckoutGrant',
		why: "applies the purchased plan/role entitlement directly to the buyer's users row ($lib/entitlement.js)"
	}
];

// Arms that write users state WITHOUT calling cancellationDecision,
// each with the reason the guard does not apply. An exemption is a
// finding, not a loophole: it must name a real arm, the arm must
// actually write users state, and it must actually lack the guard
// call — all three are asserted below, so a stale or padded exemption
// fails the suite too.
const EXEMPTIONS = {
	'customer.subscription.deleted':
		'This branch IS the cancellation authority: it creates the canceled_at stamp the guard orders against, and performs its own guard read (readCancellationState) plus the GPT-6 ordering checks (superseded-subscription and stamp-never-backward) inline. cancellationDecision orders later events against an existing stamp; it has no deletion semantics to apply here.'
};

/**
 * Split the handler's switch into arms. Case labels sit at a fixed
 * indentation in this file; the split is deliberately fail-closed —
 * if the file is reshaped so no arms are found, the census fails
 * loudly instead of passing vacuously.
 * @returns {{ arms: Map<string, string>, defaultArm: string }}
 */
function splitArms(src) {
	const lines = src.split('\n');
	const switchIdx = lines.findIndex((l) => l.includes('switch (event.type)'));
	assert.ok(switchIdx >= 0, 'census: no `switch (event.type)` found in the webhook handler — the census cannot run');
	const arms = new Map();
	let current = null;
	let buf = [];
	const flush = () => {
		if (current !== null) arms.set(current, buf.join('\n'));
	};
	for (let i = switchIdx + 1; i < lines.length; i++) {
		const line = lines[i];
		const caseMatch = line.match(/^\t\t\tcase '([^']+)':/);
		const isDefault = /^\t\t\tdefault:/.test(line);
		if (caseMatch || isDefault) {
			flush();
			current = caseMatch ? caseMatch[1] : '<default>';
			buf = [line];
			continue;
		}
		if (/^\t\t\}/.test(line)) {
			// The switch's closing brace.
			flush();
			current = null;
			break;
		}
		if (current !== null) buf.push(line);
	}
	assert.ok(arms.size > 0, 'census: switch found but zero arms extracted — the census cannot run');
	return arms;
}

/**
 * Detect users-row state writes in one arm's source: a fluent
 * .from('users') chain that reaches a mutation method, or a call to
 * a registered write helper.
 * @param {string} armText
 * @returns {string[]} human-readable write descriptions
 */
function usersStateWrites(armText) {
	const writes = [];
	const fromRe = /\.from\(\s*'users'\s*\)/g;
	let m;
	while ((m = fromRe.exec(armText)) !== null) {
		// Look ahead to the end of this fluent chain: the next
		// .from( starts a different query; a mutation method before
		// it belongs to this chain. The window is generous because
		// chains here span many lines (update payloads, .eq filters,
		// .select read-backs).
		const rest = armText.slice(m.index, m.index + 1200);
		const nextFrom = rest.indexOf(".from(", 1);
		const window = nextFrom >= 0 ? rest.slice(0, nextFrom) : rest;
		const mut = window.match(/\.(update|insert|upsert|delete)\s*\(/);
		if (mut) writes.push(`.from('users')…${mut[0]}`);
	}
	for (const helper of WRITE_HELPERS) {
		if (new RegExp(`\\b${helper.name}\\s*\\(`).test(armText)) {
			writes.push(`${helper.name}(…) — ${helper.why}`);
		}
	}
	return writes;
}

const arms = splitArms(source);
const classified = new Map();
for (const [type, text] of arms) {
	const writes = usersStateWrites(text);
	const guarded = /\bcancellationDecision\s*\(/.test(text);
	classified.set(type, { writes, guarded });
}

describe('webhook guard census — every users-state-writing branch passes the cancellation guard', () => {
	it('enumerates the switch arms from source (fail-closed if the shape changes)', () => {
		assert.ok(arms.size >= 5, `expected the census to find the handler's arms, found ${arms.size}`);
		const guardedCount = [...classified.values()].filter((c) => c.guarded).length;
		assert.ok(guardedCount >= 1, 'census found no guarded arm at all — it is not reading the handler it claims to census');
	});

	it('classifies every arm: guarded, exempt, or no users-state write', () => {
		const summary = [...classified.entries()]
			.map(([type, c]) => `${type}: ${c.writes.length ? `writes [${c.writes.join('; ')}]` : 'no users-state write'}${c.guarded ? ' + guard' : ''}`)
			.join('\n');
		// The classification itself is the deliverable; surface it in
		// the test output so a reader never has to re-derive it.
		console.log(`\nwebhook guard census:\n${summary}\n`);
		assert.equal(classified.size, arms.size);
	});

	it('every arm that writes users state calls cancellationDecision or holds a named exemption', () => {
		const offenders = [];
		for (const [type, c] of classified) {
			if (c.writes.length === 0) continue;
			if (c.guarded) continue;
			if (Object.hasOwn(EXEMPTIONS, type)) continue;
			offenders.push(`${type} writes users state [${c.writes.join('; ')}] with no cancellationDecision call and no exemption`);
		}
		assert.deepEqual(
			offenders,
			[],
			`unguarded users-state writes in the Stripe webhook handler:\n${offenders.join('\n')}\nRoute the branch through cancellationDecision, or record a reasoned exemption in webhook-guard-census.test.mjs.`
		);
	});

	it('exemptions are real: each names an existing arm that writes users state without the guard', () => {
		for (const type of Object.keys(EXEMPTIONS)) {
			const c = classified.get(type);
			assert.ok(c, `exemption names '${type}', which is not an arm in the handler — stale exemption`);
			assert.ok(c.writes.length > 0, `exemption for '${type}' but the arm writes no users state — the exemption is padding; remove it`);
			assert.ok(!c.guarded, `exemption for '${type}' but the arm calls cancellationDecision — the exemption is stale; remove it`);
		}
	});
});
