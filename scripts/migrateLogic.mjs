// scripts/migrateLogic.mjs
//
// Pure planning logic for the migration runner (scripts/migrate.mjs).
// No I/O, no database — unit-tested in tests/migrate.test.mjs.
//
// The ledger is Supabase's table, supabase_migrations.schema_migrations
// (version, name, statements) — the same record the CLI would keep, so
// history stays continuous from 001. A migration file counts as RECORDED
// when the ledger holds a row matching it by version, by full base name,
// or by base name without the version prefix (historical rows were
// written by more than one tool and do not all key the same way).

/**
 * Migrations whose DDL is already live but which predate the tracked
 * runner: applied 2026-10-27 via the Supabase MCP's raw-SQL path, which
 * writes no ledger row. Joshua's ruling (2026-10-29, option ii): the
 * runner RECORDS these — inserts their ledger rows WITHOUT re-executing
 * the DDL — so the ledger reflects the true state. Any other unrecorded
 * file executes normally. Once recorded, this list is inert.
 */
export const RECORD_ONLY_PREFIXES = ['056', '057', '058'];

const FILE_RE = /^(\d+)_(.+)\.sql$/;

/**
 * @param {string} filename
 * @returns {{ version: string, name: string, file: string } | null}
 *   version = the leading numeric run ('059', or the timestamp form
 *   '20260920195409'); name = the full base name without '.sql'.
 */
export function parseMigrationFile(filename) {
	const m = FILE_RE.exec(filename);
	if (!m) return null;
	return { version: m[1], name: filename.slice(0, -4), file: filename };
}

/**
 * Numeric order by version (BigInt: timestamp versions overflow the
 * NNN range and must still sort deterministically), name as tiebreak.
 * @param {string[]} filenames
 * @returns {{ version: string, name: string, file: string }[]}
 */
export function listMigrationFiles(filenames) {
	return filenames
		.map(parseMigrationFile)
		.filter((x) => x !== null)
		.sort((a, b) => {
			const d = BigInt(a.version) - BigInt(b.version);
			if (d !== 0n) return d < 0n ? -1 : 1;
			return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
		});
}

/**
 * @param {{ version: string, name: string }} file
 * @param {{ version: string, name: string }[]} ledgerRows
 */
export function isRecorded(file, ledgerRows) {
	const stem = file.name.replace(/^\d+_/, '');
	return ledgerRows.some(
		(r) => r.version === file.version || r.name === file.name || r.name === stem
	);
}

/**
 * The run plan, in execution order.
 * @param {{ version: string, name: string, file: string }[]} files
 * @param {{ version: string, name: string }[]} ledgerRows
 * @returns {{ file: object, action: 'skip' | 'record-only' | 'apply' }[]}
 */
export function planRun(files, ledgerRows) {
	return files.map((file) => {
		if (isRecorded(file, ledgerRows)) return { file, action: 'skip' };
		if (RECORD_ONLY_PREFIXES.includes(file.version)) return { file, action: 'record-only' };
		return { file, action: 'apply' };
	});
}
