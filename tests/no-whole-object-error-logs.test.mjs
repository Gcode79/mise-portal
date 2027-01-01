// tests/no-whole-object-error-logs.test.mjs — src/lib/log.js house
// rule: whole error OBJECTS must never reach console.* — Supabase /
// Stripe / Resend error objects embed request payloads (recipients,
// names, tokens). The sanctioned forms are errorText(err) or
// err?.message. This sweep pins the rule: any console.* line whose
// argument is a bare *Err/*Error variable (two-arg `'…:', err)` or
// single-arg `(err)`) fails. `err.message` access stays legal — the
// patterns require the closing paren right after the variable name.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const TWO_ARG = /console\.(?:error|log|warn)\([^\n]*,\s*[A-Za-z_][A-Za-z0-9_]*?(?:Err|Error)\s*\)/;
const SINGLE_ARG = /console\.(?:error|log|warn)\(\s*[A-Za-z_][A-Za-z0-9_]*?(?:Err|Error)\s*\)/;

describe('no whole-object error logging in src', () => {
	it('every console.* error log goes through errorText() or .message', async () => {
		const { readdirSync, readFileSync } = await import('node:fs');
		const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
			e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]);
		const offenders = [];
		for (const f of walk(new URL('../src', import.meta.url).pathname).filter((x) => x.endsWith('.js'))) {
			const lines = readFileSync(f, 'utf8').split('\n');
			lines.forEach((line, i) => {
				if (line.includes('errorText(')) return;
				if (TWO_ARG.test(line) || SINGLE_ARG.test(line)) {
					offenders.push(`${f.replace(/.*\/src\//, 'src/')}:${i + 1}: ${line.trim().slice(0, 100)}`);
				}
			});
		}
		assert.deepEqual(offenders, [], `whole-object error logs remain:\n${offenders.join('\n')}`);
	});
});
