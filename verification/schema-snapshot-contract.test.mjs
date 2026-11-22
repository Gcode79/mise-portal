// schema-snapshot-contract.test.mjs — the Phase E schema
// snapshot must cover every table the fixture plan writes.
//
// Attempt 8 died at the fixture preflight: the plan inserted
// into project_milestones, but run.sh's snapshot query selects
// a fixed table list that did not include it, so the preflight
// (correctly, fail-closed) refused with "table missing from
// the schema snapshot" and no fixture was written.
//
// This suite makes that class of failure impossible to ship
// silently again:
//   1. The table selection is DERIVED from the query text in
//      run.sh — never a second, separately maintained list.
//   2. An offline schema for exactly those tables is built
//      from the migration sources and fed to the REAL fixture
//      preflight (fixtures.mjs, preflight-only mode): the
//      complete current plan must validate.
//   3. NEGATIVE CONTROL: the same schema built from the OLD
//      selection (without project_milestones) must reproduce
//      attempt 8's exact failure.
//   4. Every table the fixture plan writes is covered by the
//      derived selection.
//   5. A preflight failure in NORMAL mode exits before any
//      write: run against an unreachable Supabase URL, the
//      process must die at validation (exit 2, preflight
//      message), never reaching a network call.
// The in-run preflight against the real migrated stack
// remains the authoritative check; this suite guards the
// selection the snapshot is built from.
// Run: node --test verification/schema-snapshot-contract.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const runSh = readFileSync(new URL('./run.sh', import.meta.url), 'utf8');
const fixturesSrc = readFileSync(new URL('./fixtures.mjs', import.meta.url), 'utf8');
const migDir = new URL('../migrations/', import.meta.url);

// ── 1. Derive the snapshot's table selection from run.sh ────
const selMatch = runSh.match(/table_name in \(([^)]*)\)/);
assert.ok(selMatch, 'run.sh Phase E snapshot query carries a table_name selection');
const selectedTables = [...selMatch[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);

// ── Tables the fixture plan writes (parsed from buildPlan) ──
const planTables = [...new Set([...fixturesSrc.matchAll(/table: '([a-z_]+)'/g)].map((m) => m[1]))];

// ── Offline schema for a given table set, from migrations ───
function buildSchema(tables) {
	const cols = new Map(tables.map((t) => [t, new Map()]));
	const addCol = (table, name, rest) => {
		if (!cols.has(table)) return;
		const nullable = /\bnot null\b/i.test(rest) || /\bprimary key\b/i.test(rest) ? 'NO' : 'YES';
		const def = /\bdefault\b/i.test(rest) ? 'expr' : null;
		cols.get(table).set(name.toLowerCase(), { column: name.toLowerCase(), nullable, default: def });
	};
	// Source order mirrors run.sh Phase D: migrations in
	// filename order, with the harness's production-drift
	// reproduction (verification/drift.sql) applied after the
	// phase-1 set and before candidate 066 — drift is where
	// deliverables.file_url / status come from.
	const migFiles = readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
	const sources = [
		...migFiles.filter((f) => !f.startsWith('066_')).map((f) => readFileSync(new URL(f, migDir), 'utf8')),
		readFileSync(new URL('./drift.sql', import.meta.url), 'utf8'),
		...migFiles.filter((f) => f.startsWith('066_')).map((f) => readFileSync(new URL(f, migDir), 'utf8'))
	];
	for (const sql of sources) {
		for (const m of sql.matchAll(/create table (?:if not exists )?public\.(\w+) \(([\s\S]*?)\n\);/gi)) {
			const [, table, body] = m;
			if (!cols.has(table)) continue;
			for (const rawLine of body.split(',\n')) {
				const line = rawLine.trim();
				if (!line || /^(primary|foreign|unique|check|constraint|references)\b/i.test(line)) continue;
				const name = line.split(/\s+/)[0].replace(/"/g, '');
				if (/^[a-z_][a-z0-9_]*$/i.test(name)) addCol(table, name, line);
			}
		}
		// ALTER blocks: one statement may add several columns
		// (continuation lines carry no table name), and drift /
		// 066 flip nullability with ALTER COLUMN ... SET/DROP
		// NOT NULL — attribute every action to the block's table.
		for (const block of sql.matchAll(/alter table public\.(\w+)\s+([\s\S]*?);/gi)) {
			const [, table, body] = block;
			if (!cols.has(table)) continue;
			for (const m of body.matchAll(/add column (?:if not exists )?(\w+) ([^,;]+)/gi)) addCol(table, m[1], m[2]);
			for (const m of body.matchAll(/alter column (\w+) (set|drop) not null/gi)) {
				const col = cols.get(table).get(m[1].toLowerCase());
				if (col) col.nullable = m[2].toLowerCase() === 'set' ? 'NO' : 'YES';
			}
			// Defaults are sometimes attached by a separate
			// statement (016: ADD COLUMN, then SET DEFAULT,
			// then SET NOT NULL) — each is its own ALTER block,
			// so this scan sees them in file order.
			for (const m of body.matchAll(/alter column (\w+) set default [^,;]+/gi)) {
				const col = cols.get(table).get(m[1].toLowerCase());
				if (col) col.default = 'expr';
			}
		}
	}
	const schema = {};
	for (const [t, map] of cols) schema[t] = [...map.values()];
	return schema;
}

function runPreflight(schema, extraEnv = {}) {
	const dir = mkdtempSync(join(tmpdir(), 'schema-snapshot-'));
	const schemaPath = join(dir, 'schema.json');
	writeFileSync(schemaPath, JSON.stringify(schema));
	return spawnSync('node', ['verification/fixtures.mjs'], {
		cwd: new URL('..', import.meta.url).pathname,
		env: { ...process.env, FIXTURE_SCHEMA: schemaPath, ...extraEnv },
		encoding: 'utf8',
		timeout: 30000
	});
}

test('coverage: every table the fixture plan writes is in the snapshot selection derived from run.sh', () => {
	for (const t of planTables) assert.ok(selectedTables.includes(t), `${t} is written by the fixture plan but missing from run.sh's snapshot selection`);
	assert.ok(selectedTables.includes('project_milestones'), 'the attempt-9 correction is present in the selection');
});

test('the complete current fixture plan passes the REAL preflight against the derived-selection schema', () => {
	const r = runPreflight(buildSchema(selectedTables), { FIXTURES_PREFLIGHT_ONLY: '1' });
	assert.equal(r.status, 0, r.stderr);
	assert.match(r.stdout, /fixtures preflight: PASS/);
});

test('NEGATIVE CONTROL — the old selection (no project_milestones) reproduces attempt 8\'s failure exactly', () => {
	const oldSelection = selectedTables.filter((t) => t !== 'project_milestones');
	const r = runPreflight(buildSchema(oldSelection), { FIXTURES_PREFLIGHT_ONLY: '1' });
	assert.equal(r.status, 2);
	assert.match(r.stderr, /project_milestones: table missing from the schema snapshot/);
	assert.match(r.stderr, /fixtures preflight FAILED — no writes made/);
});

test('a preflight failure prevents ALL fixture writes (normal mode dies at validation, before any network call)', () => {
	const oldSelection = selectedTables.filter((t) => t !== 'project_milestones');
	const r = runPreflight(buildSchema(oldSelection), {
		SUPABASE_URL: 'http://127.0.0.1:1',
		SUPABASE_SERVICE_ROLE_KEY: 'unused-because-validation-fails-first'
	});
	assert.equal(r.status, 2, `expected exit 2 from validation, got ${r.status}: ${r.stdout} ${r.stderr}`);
	assert.match(r.stderr, /fixtures preflight FAILED — no writes made/);
});
