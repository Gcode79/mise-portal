// Feature-flag seed coverage — pins (2026-10-27, the gmail_send bug).
// The /admin/flags toggle is UPDATE-only: a flag key with no row in
// feature_flags can never be turned on, and the failure is silent.
// The seed set is DISCOVERED, never listed: every migration whose SQL
// inserts into feature_flags joins the weld automatically (today that
// is 042, 044-047, 055, 056 and 057 — one flag per migration was the
// historical pattern; 057 consolidated the unseeded remainder). A
// future FLAG_* constant added without a seed row — or a future seed
// migration seeding an undeclared key — fails the suite here instead
// of shipping a dead toggle.
// ui_mirror is the one deliberate exclusion: Joshua retired the UI
// Mirror switch (2026-10-27); migration 058 removes its row, and 055's
// historical seed of it is excluded from the weld in both directions.
// Windows rule (deploy #9): fs paths derive via fileURLToPath only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

const EXCLUDED = new Set(['ui_mirror']); // retired by Joshua's ruling, 2026-10-27

function flagKeys() {
	const s = read('src/lib/features.js');
	const keys = [...s.matchAll(/export const FLAG_\w+\s*=\s*'([^']+)'/g)].map((m) => m[1]);
	assert.ok(keys.length >= 6, 'features.js declares the flag constants');
	return keys;
}

// Every INSERT INTO feature_flags statement across the migrations
// directory — the seed set, discovered by content so a new seed
// migration is welded in the day it lands.
function seedStatements() {
	const dir = path.join(ROOT, 'migrations');
	const out = [];
	for (const name of readdirSync(dir)) {
		if (!name.endsWith('.sql')) continue;
		const s = readFileSync(path.join(dir, name), 'utf8');
		for (const m of s.matchAll(/insert\s+into\s+(?:public\.)?feature_flags\b[^;]*;/gi)) {
			out.push({ file: name, statement: m[0] });
		}
	}
	return out;
}

function seededKeys() {
	const keys = [];
	for (const { statement } of seedStatements()) {
		keys.push(...[...statement.matchAll(/\(\s*'([a-z_]+)'\s*,\s*false\s*\)/g)].map((m) => m[1]));
	}
	return keys;
}

test('the seed migrations seed every live FLAG_* key from features.js', () => {
	const seeded = new Set(seededKeys());
	for (const key of flagKeys()) {
		if (EXCLUDED.has(key)) continue;
		assert.ok(seeded.has(key), `flag '${key}' is declared in features.js but not seeded by any migration`);
	}
});

test('the seed migrations seed nothing features.js does not declare', () => {
	const declared = new Set(flagKeys());
	for (const key of seededKeys()) {
		if (EXCLUDED.has(key)) continue;
		assert.ok(declared.has(key), `a seed migration seeds '${key}', which features.js does not declare`);
	}
});

test('seed migrations never reset an existing flag row', () => {
	const statements = seedStatements();
	assert.ok(statements.length > 0, 'at least one feature_flags seed statement exists');
	// Scan-rot tripwire: the discovered set must include the two known
	// seed files BY NAME. If one goes missing while the weld still
	// passes (057's keys are all also seeded by their original
	// migrations), the failure names the scan, not the flags.
	const found = new Set(statements.map(({ file }) => file));
	for (const known of ['056_no_card_trial.sql', '057_feature_flags_seed.sql']) {
		assert.ok(
			found.has(known),
			`seed scan did not discover ${known} — the scan pattern has stopped matching (scan rot); suspect the scan, not the flags`
		);
	}
	for (const { statement } of statements) {
		const s = statement.toLowerCase();
		assert.match(s, /on conflict \(key\) do nothing/, 'the seed is insert-only on conflict');
		assert.doesNotMatch(s, /do update/, 'the seed must never overwrite an existing row');
		assert.doesNotMatch(s, /,\s*true\s*\)/, 'every seeded row starts disabled');
	}
});
