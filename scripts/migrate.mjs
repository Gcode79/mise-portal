// scripts/migrate.mjs — the standard migration path (Joshua's doctrine,
// 2026-10-29): numbered, tracked, migrate-first.
//
//   npm run migrate          apply every unrecorded migration, in order
//   npm run migrate:status   read-only: files vs the tracking ledger
//
// Rules it enforces:
//   * The ledger is supabase_migrations.schema_migrations — the same
//     table the Supabase CLI keeps. One continuous record from 001.
//   * Each migration's SQL and its ledger row commit in the SAME
//     transaction. A statement failure rolls the file back and halts
//     the run nonzero — the deploy gate (`npm run deploy` =
//     `npm run migrate && npx wrangler deploy`) keys off that exit code,
//     so a failed migration makes the edge deploy impossible.
//   * 056/057/058 are recorded WITHOUT executing (RECORD_ONLY_PREFIXES
//     in migrateLogic.mjs — Joshua's option-ii ruling: their DDL went
//     live 2026-10-27 via MCP raw SQL; the ledger must say so truthfully
//     instead of pretending this runner executed them).
//   * DATABASE_URL comes from the deploy environment only. It is never
//     printed, logged, or written anywhere by this script. Absent, the
//     run fails immediately with a plain message.
//
// Raw SQL execution outside this runner never applies a numbered
// migration — that is the phantom-drift bar, and this file is why it
// can be kept: the tracked path now exists.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { listMigrationFiles, planRun, RECORD_ONLY_PREFIXES } from './migrateLogic.mjs';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const STATUS_ONLY = process.argv.includes('--status');

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
	console.error(
		'migrate: DATABASE_URL is not set. The migration runner needs the production ' +
			'Postgres connection string in the deploy environment (Supabase dashboard -> ' +
			'Project Settings -> Database -> Connection string). Nothing was applied.'
	);
	process.exit(2);
}

const files = listMigrationFiles(readdirSync(MIGRATIONS_DIR));
const client = new pg.Client({ connectionString });

async function readLedger() {
	const { rows } = await client.query(
		'select version, name from supabase_migrations.schema_migrations order by version'
	);
	return rows;
}

try {
	await client.connect();
} catch (e) {
	console.error(`migrate: could not connect to the database (${e.message}). Nothing was applied.`);
	process.exit(1);
}

let ledger;
try {
	ledger = await readLedger();
} catch (e) {
	console.error(
		`migrate: could not read the tracking table supabase_migrations.schema_migrations (${e.message}). Nothing was applied.`
	);
	await client.end();
	process.exit(1);
}

let plan;
try {
	plan = planRun(files, ledger);
} catch (e) {
	console.error(`migrate: ${e.message} Nothing was applied.`);
	await client.end();
	process.exit(2);
}

if (STATUS_ONLY) {
	console.log(`migrations: ${files.length} files, ${ledger.length} ledger rows`);
	for (const { file, action } of plan) {
		const label = action === 'skip' ? 'recorded' : action === 'record-only' ? 'RECORD-ONLY PENDING' : 'PENDING';
		console.log(`  ${file.version}  ${file.name}  — ${label}`);
	}
	await client.end();
	process.exit(0);
}

let applied = 0;
let recordedOnly = 0;
for (const { file, action } of plan) {
	if (action === 'skip') continue;
	const sql = readFileSync(join(MIGRATIONS_DIR, file.file), 'utf8');
	try {
		await client.query('begin');
		if (action === 'apply') {
			await client.query(sql);
		}
		await client.query(
			'insert into supabase_migrations.schema_migrations (version, name, statements) values ($1, $2, $3)',
			[file.version, file.name, [sql]]
		);
		await client.query('commit');
	} catch (e) {
		await client.query('rollback').catch(() => {});
		console.error(
			`migrate: FAILED on ${file.file} (${action}) — rolled back, run halted. ${e.message}`
		);
		await client.end();
		process.exit(1);
	}
	if (action === 'apply') {
		applied++;
		console.log(`migrate: applied ${file.name}`);
	} else {
		recordedOnly++;
		console.log(
			`migrate: recorded ${file.name} WITHOUT executing (applied 2026-10-27 via MCP; record-only backfill per ruling)`
		);
	}
}

const after = await readLedger();
console.log(
	`migrate: done — ${applied} applied, ${recordedOnly} recorded-only, ` +
		`${plan.filter((p) => p.action === 'skip').length} already recorded. Ledger now holds ${after.length} rows; last entries:`
);
for (const r of after.slice(-5)) console.log(`  ${r.version}  ${r.name}`);
if (RECORD_ONLY_PREFIXES.length) {
	console.log(`migrate: record-only set (inert once recorded): ${RECORD_ONLY_PREFIXES.join(', ')}`);
}
await client.end();
