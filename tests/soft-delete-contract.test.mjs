// tests/soft-delete-contract.test.mjs
//
// Static enforcement of the soft-delete contract (migration 018): every
// read or mutation of project_files must account for deleted_at, so a
// trashed file can never be listed, downloaded, previewed, assigned, or
// released on payment. The only exceptions are inserts and the two
// storage-usage sums, which intentionally count trash bytes because the
// bytes still exist until permanent delete (marked with
// "soft-delete: intentional" at the query site).
//
// Pure static scan — no database, no network. Run with: npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

// Marker placed directly above the usage-sum queries that intentionally
// count trashed bytes.
const INTENTIONAL_MARKER = 'soft-delete: intentional';

function* walk(dir) {
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) yield* walk(full);
		else if (/\.(js|svelte)$/.test(entry)) yield full;
	}
}

describe('soft-delete contract', () => {
	it("every project_files query accounts for deleted_at (or is an insert / marked intentional)", () => {
		const violations = [];
		const fromRe = /\.from\(\s*['"]project_files['"]\)/g;
		for (const file of walk(root)) {
			const src = readFileSync(file, 'utf8');
			let m;
			while ((m = fromRe.exec(src)) !== null) {
				const window = src.slice(m.index, m.index + 900);
				if (window.includes('.insert(')) continue; // inserts create live rows
				if (window.includes('deleted_at')) continue; // filtered, trash query, or the mutation itself
				// Intentional usage sums carry the marker comment just above.
				const before = src.slice(Math.max(0, m.index - 400), m.index);
				if (before.includes(INTENTIONAL_MARKER)) continue;
				const line = src.slice(0, m.index).split('\n').length;
				violations.push(`${file}:${line} queries project_files with no deleted_at handling`);
			}
		}
		assert.deepEqual(violations, []);
	});
});
