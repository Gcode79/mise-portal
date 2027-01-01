// tests/no-db-error-leakage.test.mjs — raw database/SDK error text
// must never reach the client. Two shapes are pinned:
//
//   (a) Routes: a fail(500, ...) whose error string interpolates a
//       DB error's .message/.code (or assigns it bare). The detail
//       belongs in the server log via errorText(); the client gets a
//       curated sentence. (Migration-missing branches that regex-test
//       error.message and return a curated string are fine — the
//       message is never IN the returned string.)
//
//   (b) Lib: `throw new Error(\`...${err.message}\`)` — lib throws are
//       surfaced verbatim by curated-pattern callers
//       (`e instanceof Error ? e.message : 'generic'`), so a DB
//       interpolation in a throw is a client leak one frame later.
//       Lib throws log errorText(err) and throw the curated prefix.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const walkJs = async (rel) => {
	const { readdirSync } = await import('node:fs');
	const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
		e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]);
	return walk(new URL(rel, import.meta.url).pathname).filter((x) => x.endsWith('.js'));
};

describe('no raw DB error text reaches clients', () => {
	it('no fail(500) response interpolates .message/.code', async () => {
		const offenders = [];
		for (const f of await walkJs('../src/routes')) {
			const lines = (await readFile(f, 'utf8')).split('\n');
			lines.forEach((line, i) => {
				if (!line.includes('fail(500')) return;
				const interpolates = /\$\{[^}]*\.(message|code)\}/.test(line) ||
					/\{\s*(error|controlError):\s*[A-Za-z_][\w.]*\.message/.test(line);
				if (interpolates) offenders.push(`${f.split('/src/').pop()}:${i + 1}: ${line.trim().slice(0, 110)}`);
			});
		}
		assert.deepEqual(offenders, [], `fail(500) leaks DB error text:\n${offenders.join('\n')}`);
	});

	it('no lib throw interpolates a caught error\'s .message', async () => {
		const offenders = [];
		for (const f of await walkJs('../src/lib')) {
			const text = await readFile(f, 'utf8');
			if (/throw new Error\([\s\S]{0,160}?\.message\}`\)/.test(text)) {
				offenders.push(f.split('/src/').pop());
			}
		}
		assert.deepEqual(offenders, [], `lib throws still interpolate DB errors: ${offenders.join(', ')}`);
	});
});
