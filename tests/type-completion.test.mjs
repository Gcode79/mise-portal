// Type completion (audit #2: VH-5, VH-2 reopened, VH-6, VH-8, AC-6).
// The pairing law is Cormorant Garamond + Montserrat (Fraunces + Inter
// before the 2026-10-27 brand system). Pass #1 declared "zero
// Georgia" from rendered states while FIVE first-position Georgia
// rules hid in states the census never opens (invite error page,
// settings billing panel, the client seat's settings). Hence the
// source-level pin: it walks src with Node fs (Windows-clean, no
// shelling out) and fails if Georgia is the FIRST family of any
// font-family stack. ANY-POSITION (tightened 2026-10-15, cycle-3
// board Q1-6): the fallback-position exception this file originally
// carried was RETIRED when Joshua restated the law — zero Georgia
// fallbacks, no positional exception. The walk now fails on
// Georgia in ANY position of any font-family stack in src.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// fileURLToPath, never URL.pathname: on Windows .pathname yields
// /C:/... and path.join() then doubles the drive (C:\C:\...) — the
// deploy-#9 gate failure. fileURLToPath is correct on both platforms.
const SRC = fileURLToPath(new URL('../src/', import.meta.url));

function walk(dir, out = []) {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) walk(p, out);
		else if (/\.(svelte|css)$/.test(name)) out.push(p);
	}
	return out;
}

function firstFamilies(source) {
	const firsts = [];
	for (const m of source.matchAll(/font-family\s*:\s*([^;]+);/g)) {
		const first = m[1].split(',')[0].trim().replace(/^['"]|['"]$/g, '');
		firsts.push(first);
	}
	return firsts;
}

const homepage = readFileSync(new URL('../src/routes/+page.svelte', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/routes/settings/+page.svelte', import.meta.url), 'utf8');
const settingsClient = readFileSync(new URL('../src/routes/settings/client/+page.svelte', import.meta.url), 'utf8');
const invite = readFileSync(new URL('../src/routes/invite/[token]/+page.svelte', import.meta.url), 'utf8');
const dashNew = readFileSync(new URL('../src/routes/dashboard/new/+page.svelte', import.meta.url), 'utf8');
const dash = readFileSync(new URL('../src/routes/dashboard/+page.svelte', import.meta.url), 'utf8');

describe('VH-5 — no first-position Georgia anywhere in src', () => {
	it('the walk finds the source files (sanity)', () => {
		assert.ok(walk(SRC).length > 25);
	});
	it('Georgia is never the first family of a stack', () => {
		for (const file of walk(SRC)) {
			for (const first of firstFamilies(readFileSync(file, 'utf8'))) {
				assert.notEqual(first.toLowerCase(), 'georgia', `${file}: first-position Georgia`);
			}
		}
	});
	it('Georgia appears in NO position of any font-family stack (the fallback exception is retired)', () => {
		for (const file of walk(SRC)) {
			const src = readFileSync(file, 'utf8');
			for (const m of src.matchAll(/font-family\s*:\s*([^;]+);/g)) {
				assert.ok(!/georgia/i.test(m[1]), `${file}: Georgia in stack "${m[1].trim()}"`);
			}
		}
	});
	it('the five converted rules are on the unified scale', () => {
		assert.match(invite, /h1 \{\s*font-family: 'Montserrat', sans-serif;\s*font-size: var\(--text-2xl\);/);
		assert.match(settings, /\.plan-name \{\s*font-family: 'Montserrat', sans-serif;\s*font-size: var\(--text-xl\);\s*font-weight: 600;/);
		assert.match(settings, /\.panel h2 \{\s*font-family: 'Montserrat', sans-serif;/);
		assert.match(settingsClient, /\.settings-header h1 \{\s*font-family: 'Montserrat', sans-serif;\s*font-size: var\(--text-2xl\);/);
		assert.match(settingsClient, /\.panel h2 \{\s*font-family: 'Montserrat', sans-serif;/);
	});
});

describe('VH-2 reopened — the section kickers are the fixed elements', () => {
	it('.kicker carries the per-theme Champagne (the .eyebrow step, applied to the finding’s own class)', () => {
		assert.match(homepage, /\.kicker \{[^}]*color: var\(--champ\);/);
	});
});

describe('VH-6 — settings mobile title no longer inverts', () => {
	it('no .settings-header h1 rule sets 1.75rem anywhere in settings', () => {
		assert.doesNotMatch(settings, /\.settings-header h1 \{\s*font-size: 1\.75rem/);
	});
});

describe('VH-8 — create-project page has an H1', () => {
	it('the title is an h1, styled by the h1 rule', () => {
		assert.match(dashNew, /<h1>New project<\/h1>/);
		assert.doesNotMatch(dashNew, /<h2>New project<\/h2>/);
		assert.match(dashNew, /h1 \{ font-size: var\(--text-2xl\);/);
	});
});

describe('AC-6 — the workspace row anchor cannot compute UA blue', () => {
	it('.da-row declares color: inherit', () => {
		assert.match(dash, /\.da-row \{[^}]*color: inherit;/);
	});
	it('the global base rule makes UA-blue impossible for any anchor (no lingering text links)', () => {
		const layout = readFileSync(new URL('../src/routes/+layout.svelte', import.meta.url), 'utf8');
		assert.match(layout, /:global\(a\) \{\s*color: inherit;\s*text-decoration: inherit;\s*\}/);
	});
	it('the legal pages declare their own in-body link treatment (the global rule’s one designed casualty, PR-A2 amendment)', () => {
		for (const f of ['../src/routes/privacy/+page.svelte', '../src/routes/terms/+page.svelte']) {
			const src = readFileSync(new URL(f, import.meta.url), 'utf8');
			assert.match(src, /\.legal-wrap p a \{ color: var\(--accent\); text-decoration: none; transition: filter var\(--dur-pop\) var\(--ease-out\); \}/, f);
			assert.match(src, /\.legal-wrap p a:hover \{ filter: brightness\(1\.2\); \}/, f);
		}
	});
});
