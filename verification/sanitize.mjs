// sanitize.mjs — scrub registered secret values out of the raw
// evidence logs, by LITERAL string replacement (never a regular
// expression: a secret is data, not a pattern).
//
//   node sanitize.mjs --raw DIR --secrets FILE --out DIR --files a,b,c
//
// Reads the secrets file (one value per line — generated credentials,
// stack keys, fixture passwords, consumed OTPs, and every session
// cookie value the verify script registered, raw and decoded forms),
// then for each listed file present in the raw directory writes a
// scrubbed copy into the OUT directory (a private staging dir — the
// caller publishes from there only on success).
//
// Exit 0 = every listed file processed. Any failure (secrets file
// unreadable, a read/write error) exits non-zero and the caller
// withholds all evidence rather than publishing partial output.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
	args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
}
const { raw, secrets: secretsPath, out, files } = args;
if (!raw || !secretsPath || !out || !files) {
	console.error('usage: sanitize.mjs --raw DIR --secrets FILE --out DIR --files a,b,c');
	process.exit(2);
}

let secretValues;
try {
	secretValues = [...new Set(readFileSync(secretsPath, 'utf8').split('\n').map((s) => s.replace(/\r$/, '')).filter(Boolean))];
} catch (e) {
	console.error(`sanitize: cannot read secrets file: ${e.message}`);
	process.exit(2);
}
// Longest first, so a full token is replaced before any substring of
// it that might also be registered (e.g. a chunked cookie's parts).
secretValues.sort((a, b) => b.length - a.length);

mkdirSync(out, { recursive: true });
for (const name of files.split(',').map((s) => s.trim()).filter(Boolean)) {
	const src = join(raw, name);
	if (!existsSync(src)) continue;
	let content;
	try {
		content = readFileSync(src, 'utf8');
	} catch (e) {
		console.error(`sanitize: cannot read ${name}: ${e.message}`);
		process.exit(2);
	}
	for (const secret of secretValues) {
		content = content.split(secret).join('***');
	}
	try {
		writeFileSync(join(out, name), content);
	} catch (e) {
		console.error(`sanitize: cannot write ${name}: ${e.message}`);
		process.exit(2);
	}
}
console.log(`sanitize: scrubbed with ${secretValues.length} registered values`);
