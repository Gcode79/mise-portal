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
//
// The stem match exists for those MCP-era rows — tightening it to
// version+name pairs would make the runner RE-APPLY migrations that are
// already live. The phantom-skip risk that loose matching creates (a
// future file whose stem collides with an old row) is instead closed
// structurally: findMigrationConflicts() rejects any file set with a
// duplicate stem or a duplicate numeric version, so a colliding future
// migration halts the run loudly instead of being silently skipped.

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

/** @param {string} name full base name, e.g. '031_project_delete_rpc' */
export function migrationStem(name) {
	return name.replace(/^\d+_/, '');
}

/**
 * Structural conflicts in a migration file set. A set with conflicts can
 * never be planned safely: duplicate stems defeat the MCP-era stem
 * matching in isRecorded (one file could be skipped as "recorded" by a
 * row that belongs to the other), and duplicate numeric versions make
 * execution order ambiguous ('066_x' vs '66_y').
 *
 * Legacy exemption: the pre-runner base files 0_/00_/000_ all carry the
 * numeric value 0 in different zero-padded spellings and predate this
 * guard; they are recorded history, so the duplicate-version check only
 * applies to numeric values > 0. The duplicate-stem check has no
 * exemption — the real set's stems are unique.
 * @param {{ version: string, name: string, file: string }[]} files
 * @returns {string[]} human-readable conflict descriptions (empty = clean)
 */
export function findMigrationConflicts(files) {
	/** @type {string[]} */
	const problems = [];
	/** @type {Map<string, string[]>} */
	const byStem = new Map();
	/** @type {Map<string, string[]>} */
	const byVersionValue = new Map();
	for (const f of files) {
		const stem = migrationStem(f.name);
		byStem.set(stem, [...(byStem.get(stem) ?? []), f.file]);
		const value = BigInt(f.version).toString();
		if (value !== '0') byVersionValue.set(value, [...(byVersionValue.get(value) ?? []), f.file]);
	}
	for (const [stem, group] of byStem) {
		if (group.length > 1)
			problems.push(`duplicate migration stem '${stem}': ${group.join(', ')}`);
	}
	for (const [value, group] of byVersionValue) {
		if (group.length > 1)
			problems.push(`duplicate migration version ${value}: ${group.join(', ')}`);
	}
	return problems;
}

/**
 * @param {{ version: string, name: string }} file
 * @param {{ version: string, name: string }[]} ledgerRows
 */
export function isRecorded(file, ledgerRows) {
	const stem = migrationStem(file.name);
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
	const conflicts = findMigrationConflicts(files);
	if (conflicts.length > 0) {
		throw new Error(
			`migration set conflicts — nothing was planned or applied:\n  ${conflicts.join('\n  ')}`
		);
	}
	return files.map((file) => {
		if (isRecorded(file, ledgerRows)) return { file, action: 'skip' };
		if (RECORD_ONLY_PREFIXES.includes(file.version)) return { file, action: 'record-only' };
		return { file, action: 'apply' };
	});
}
