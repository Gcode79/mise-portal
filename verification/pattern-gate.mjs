#!/usr/bin/env node
// pattern-gate.mjs — fail-closed credential-class scan of a sanitized
// evidence directory, run by run.sh AFTER literal sanitization and
// BEFORE publication. The literal sanitizer can only replace values
// that were registered; this gate catches credential CLASSES that no
// registration covered (the attempt-3 miss: the `supabase start`
// banner's own keys survived in stack-start.log).
//
// Classes detected (names only — a matched value is NEVER printed):
//   sb-secret-key        sb_secret_<token> anywhere
//   sb-publishable-key   sb_publishable_<token> anywhere
//   db-url-password      postgresql://user:password@ anywhere
//   stack-banner-row     a `supabase start` banner table row labelled
//                        Publishable / Secret / Access Key / Secret Key
//                        whose value cell is neither empty nor the
//                        sanitizer's *** replacement
//
// Usage: node pattern-gate.mjs <dir>
// Exit 0 = clean. Exit 1 = at least one finding (one line per finding:
// class + file only). Exit 2 = usage / unreadable directory.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
	console.error('usage: pattern-gate.mjs <dir>');
	process.exit(2);
}

const ANYWHERE = [
	['sb-secret-key', /sb_secret_[A-Za-z0-9_-]{8,}/],
	['sb-publishable-key', /sb_publishable_[A-Za-z0-9_-]{8,}/],
	['db-url-password', /postgresql:\/\/[^\s:/]+:[^\s@]+@/]
];
const BANNER_LABELS = new Set(['Publishable', 'Secret', 'Access Key', 'Secret Key']);

let findings = 0;
let files;
try {
	files = readdirSync(dir).filter((f) => statSync(join(dir, f)).isFile());
} catch {
	console.error(`pattern-gate: cannot read directory ${dir}`);
	process.exit(2);
}
for (const name of files) {
	const text = readFileSync(join(dir, name), 'utf8');
	for (const [cls, re] of ANYWHERE) {
		if (re.test(text)) {
			console.log(`PATTERN-GATE FAIL ${cls} in ${name}`);
			findings++;
		}
	}
	for (const line of text.split('\n')) {
		if (!line.includes('│')) continue;
		const cells = line.split('│').map((s) => s.trim());
		// Banner row shape: │ Label │ value │  -> cells[1]=label, cells[2]=value
		if (BANNER_LABELS.has(cells[1]) && cells[2] && cells[2] !== '***') {
			console.log(`PATTERN-GATE FAIL stack-banner-row (${cells[1]}) in ${name}`);
			findings++;
		}
	}
}
if (findings > 0) process.exit(1);
console.log(`pattern-gate: clean (${files.length} files scanned)`);
