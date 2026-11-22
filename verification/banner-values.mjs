// banner-values.mjs — extract the stack's banner-printed credential
// values from `supabase start` output, by row label.
//
// The CLI banner prints credential fields that `supabase status
// -o env` does not hand run.sh under a masked name — the
// sb_publishable_/sb_secret_ pair and the storage S3 pair exist only
// as banner table rows. Attempt 3's sanitized artifact kept them
// because nothing registered them, and nothing NOTICED: a registration
// step that silently finds nothing is the defect this file removes.
//
// Usage: node banner-values.mjs <banner-file>
// Stdout: one value per line, label order: Publishable, Secret,
//   Access Key, Secret Key. Consumed by run.sh's mask() only; this
//   script never logs a value.
// Exit 1 (fail-closed): any expected label is missing or its value
//   cell is empty. The missing label NAMES go to stderr (names only,
//   never values), and nothing is written to stdout — a partial set
//   is never registered as if it were complete.
import { readFileSync } from 'node:fs';

const LABELS = ['Publishable', 'Secret', 'Access Key', 'Secret Key'];
const path = process.argv[2];
if (!path) {
	console.error('usage: banner-values.mjs <banner-file>');
	process.exit(2);
}
const text = readFileSync(path, 'utf8');
const missing = [];
const values = [];
for (const label of LABELS) {
	let found = null;
	for (const line of text.split('\n')) {
		const cells = line.split('│').map((c) => c.trim());
		if (cells[1] === label) {
			found = cells[2] || '';
			break;
		}
	}
	if (!found) missing.push(label);
	else values.push(found);
}
if (missing.length > 0) {
	console.error(`banner-values: missing or empty banner field(s): ${missing.join(', ')}`);
	process.exit(1);
}
process.stdout.write(values.join('\n') + '\n');
