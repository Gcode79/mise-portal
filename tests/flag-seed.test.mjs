// Feature-flag seed coverage — pins (2026-10-27, the gmail_send bug).
// The /admin/flags toggle is UPDATE-only: a flag key with no row in
// feature_flags can never be turned on, and the failure is silent.
// The seed migrations seed every live flag key: 057 carries the six
// standing keys; no_card_trial (added by PR #137) is seeded by its own
// migration 056. These pins keep the seed set welded to
// src/lib/features.js — a future FLAG_* constant added without a seed
// row fails the suite here instead of shipping a dead toggle.
// ui_mirror is the one deliberate exclusion: Joshua retired the UI Mirror
// switch (2026-10-27); the retirement change removes its row.
// Windows rule (deploy #9): fs paths derive via fileURLToPath only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

function seededKeys(file = 'migrations/057_feature_flags_seed.sql') {
	const s = read(file);
	return [...s.matchAll(/\(\s*'([a-z_]+)'\s*,\s*false\s*\)/g)].map((m) => m[1]);
}

test('the seed migrations seed every live FLAG_* key from features.js', () => {
	const seeded = new Set([...seededKeys(), ...seededKeys('migrations/056_no_card_trial.sql')]);
	for (const key of flagKeys()) {
		if (EXCLUDED.has(key)) continue;
		assert.ok(seeded.has(key), `flag '${key}' is declared in features.js but not seeded by any migration`);
	}
});

test('migration 057 seeds nothing that features.js does not declare', () => {
	const declared = new Set(flagKeys());
	for (const key of seededKeys()) {
		assert.ok(declared.has(key), `migration 057 seeds '${key}', which features.js does not declare`);
	}
});

test('migration 057 never resets an existing flag row', () => {
	const s = read('migrations/057_feature_flags_seed.sql').toLowerCase();
	assert.match(s, /on conflict \(key\) do nothing/, 'the seed is insert-only on conflict');
	assert.doesNotMatch(s, /do update/, 'the seed must never overwrite an existing row');
	assert.doesNotMatch(s, /,\s*true\s*\)/, 'every seeded row starts disabled');
});
