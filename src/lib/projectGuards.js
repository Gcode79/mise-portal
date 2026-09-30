// src/lib/projectGuards.js
//
// Pure project-state predicates. Zero imports — safe to use from any server
// module and from unit tests (no $app/server chain).
//
// ARCHIVED = READ-ONLY HISTORY. Every mutation that writes into a project
// must fail closed on archived projects. The check is ALWAYS a JS property
// read (never a `.eq('is_archived', …)` query filter): is_archived may not
// exist pre-migration-016, and a filter on a missing column would 500,
// while a read of a possibly-undefined property is safe.

/**
 * Whether the project is archived. Single source of truth for the
 * archived check — use this everywhere instead of re-implementing it.
 * @param {{ is_archived?: boolean } | null | undefined} project
 * @returns {boolean}
 */
export function isArchivedProject(project) {
	return !!project?.is_archived;
}
