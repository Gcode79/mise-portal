// tests/migrate.test.mjs
//
// The migration runner's planning logic + wiring contract (Joshua's
// doctrine, 2026-10-29: numbered, tracked, migrate-first). Pure logic —
// no database. The SQL execution path is verified at the first real run
// (Kilo, Joshua present); everything decidable without a database is
// decided here.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
	parseMigrationFile,
	listMigrationFiles,
	isRecorded,
	planRun,
	RECORD_ONLY_PREFIXES
} from '../scripts/migrateLogic.mjs';

describe('parseMigrationFile', () => {
	it('parses the NNN form', () => {
		assert.deepEqual(parseMigrationFile('059_delete_project_owner_only.sql'), {
			version: '059',
			name: '059_delete_project_owner_only',
			file: '059_delete_project_owner_only.sql'
		});
	});
	it('parses the timestamp form that already exists in the folder', () => {
		const f = parseMigrationFile('20260920195409_add_subscription_fields_to_users.sql');
		assert.equal(f.version, '20260920195409');
		assert.equal(f.name, '20260920195409_add_subscription_fields_to_users');
	});
	it('ignores non-migration files', () => {
		assert.equal(parseMigrationFile('README.md'), null);
		assert.equal(parseMigrationFile('notes.sql'), null);
	});
});

describe('listMigrationFiles', () => {
	it('sorts in strict numerical order, timestamp versions last', () => {
		const out = listMigrationFiles([
			'059_b.sql',
			'20260920195409_ts.sql',
			'003_c.sql',
			'056_a.sql',
			'README.md'
		]).map((f) => f.version);
		assert.deepEqual(out, ['003', '056', '059', '20260920195409']);
	});
});

describe('isRecorded', () => {
	const file = parseMigrationFile('031_project_delete_rpc.sql');
	it('matches by version', () => {
		assert.equal(isRecorded(file, [{ version: '031', name: 'anything' }]), true);
	});
	it('matches by full base name', () => {
		assert.equal(isRecorded(file, [{ version: '20251001000000', name: '031_project_delete_rpc' }]), true);
	});
	it('matches by name without the version prefix (MCP-era rows)', () => {
		assert.equal(isRecorded(file, [{ version: '20251001000000', name: 'project_delete_rpc' }]), true);
	});
	it('does not match strangers', () => {
		assert.equal(isRecorded(file, [{ version: '032', name: 'other' }]), false);
		assert.equal(isRecorded(file, []), false);
	});
});

describe('planRun', () => {
	const files = listMigrationFiles([
		'055_a.sql',
		'056_no_card_trial.sql',
		'057_feature_flags_seed.sql',
		'058_ui_mirror_retire.sql',
		'059_delete_project_owner_only.sql'
	]);
	it('skips recorded, records-only the ruled three, applies the rest', () => {
		const plan = planRun(files, [{ version: '055', name: '055_a' }]);
		assert.deepEqual(
			plan.map((p) => [p.file.version, p.action]),
			[
				['055', 'skip'],
				['056', 'record-only'],
				['057', 'record-only'],
				['058', 'record-only'],
				['059', 'apply']
			]
		);
	});
	it('the record-only set is exactly 056/057/058 (Joshua option ii, 2026-10-29)', () => {
		assert.deepEqual(RECORD_ONLY_PREFIXES, ['056', '057', '058']);
	});
	it('once recorded, the three skip like everything else', () => {
		const plan = planRun(files, [
			{ version: '055', name: '055_a' },
			{ version: '056', name: '056_no_card_trial' },
			{ version: '057', name: '057_feature_flags_seed' },
			{ version: '058', name: '058_ui_mirror_retire' },
			{ version: '059', name: '059_delete_project_owner_only' }
		]);
		assert.ok(plan.every((p) => p.action === 'skip'));
	});
});

describe('runner wiring contract', () => {
	const runner = readFileSync(new URL('../scripts/migrate.mjs', import.meta.url), 'utf8');
	const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

	it('deploy is migrate-first by construction (&&)', () => {
		assert.equal(pkg.scripts.deploy, 'npm run migrate && npx wrangler deploy');
		assert.equal(pkg.scripts.migrate, 'node scripts/migrate.mjs');
		assert.equal(pkg.scripts['migrate:status'], 'node scripts/migrate.mjs --status');
	});
	it('DATABASE_URL comes from env, fails plainly when absent, is never printed', () => {
		assert.match(runner, /process\.env\.DATABASE_URL/);
		assert.match(runner, /DATABASE_URL is not set/);
		assert.ok(!/console\.log\([^)]*connectionString/.test(runner), 'connection string never logged');
		assert.ok(!/console\.error\([^)]*connectionString/.test(runner), 'connection string never error-logged');
	});
	it('writes the Supabase ledger table, file SQL + ledger row in one transaction', () => {
		assert.match(runner, /supabase_migrations\.schema_migrations/);
		assert.match(runner, /insert into supabase_migrations\.schema_migrations/);
		assert.ok(runner.indexOf("query('begin')") < runner.indexOf('insert into supabase_migrations'), 'ledger insert inside the transaction');
	});
});
