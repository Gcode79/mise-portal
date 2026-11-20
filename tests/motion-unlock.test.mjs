// tests/motion-unlock.test.mjs
//
// Motion treatment — unlock settle (2026-11-20). Two layers:
//  1. Behavior tests against the real pure helper ($lib/unlockSettle.js):
//     the trigger contract — baseline-respecting flip computation,
//     one-shot claim across both confirmation paths, the application-
//     pass registry semantics (all representations in the pass animate
//     together; later mounts render settled), stagger cap, teardown.
//  2. Source pins on the wiring: the project page arms only inside the
//     payment-return path, captures the baseline BEFORE confirmPayment
//     runs, routes BOTH confirmed paths through the shared guarded
//     routine, rechecks reduced motion at application time, and disposes
//     on destroy; StatusPill carries the shared color transition and
//     theme.css's reduced-motion kill-switch collapses it.
//
// The flip set is an OBSERVATION against the baseline. Nothing here —
// in code, copy, or test names — claims an individual file was released
// by a specific invoice.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
	STAGGER_MAX,
	computeUnlockFlips,
	createUnlockConsumer,
	snapshotLockStates
} from '../src/lib/unlockSettle.js';

const page = await readFile(new URL('../src/routes/project/[id]/+page.svelte', import.meta.url), 'utf8');
const pill = await readFile(new URL('../src/lib/components/StatusPill.svelte', import.meta.url), 'utf8');
const theme = await readFile(new URL('../src/lib/theme.css', import.meta.url), 'utf8');
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

const locked = (id) => ({ id, released_at: null });
const released = (id) => ({ id, released_at: '2026-11-20T19:00:00Z' });

describe('snapshotLockStates', () => {
	it('maps ids to released booleans', () => {
		const snap = snapshotLockStates([locked('a'), released('b')]);
		assert.equal(snap.get('a'), false);
		assert.equal(snap.get('b'), true);
	});
	it('returns null for a missing or non-array file list (no baseline)', () => {
		assert.equal(snapshotLockStates(undefined), null);
		assert.equal(snapshotLockStates(null), null);
		assert.equal(snapshotLockStates('nope'), null);
	});
});

describe('computeUnlockFlips', () => {
	it('returns exactly the files observed flipping locked → released', () => {
		const baseline = snapshotLockStates([locked('a'), locked('b'), released('c')]);
		const flips = computeUnlockFlips(baseline, [released('a'), locked('b'), released('c')]);
		assert.deepEqual(flips, ['a']);
	});
	it('initial-load releases never flip: files released in the baseline stay settled', () => {
		const baseline = snapshotLockStates([released('a'), released('b')]);
		assert.deepEqual(computeUnlockFlips(baseline, [released('a'), released('b')]), []);
	});
	it('missing baseline yields no flips (per-observation fallback)', () => {
		assert.deepEqual(computeUnlockFlips(null, [released('a')]), []);
		assert.deepEqual(computeUnlockFlips(undefined, [released('a')]), []);
	});
	it('a file appearing already-released but absent from the baseline does not flip', () => {
		const baseline = snapshotLockStates([locked('a')]);
		assert.deepEqual(computeUnlockFlips(baseline, [released('a'), released('new-upload')]), ['a']);
	});
	it('files removed from the current list are ignored; re-render with same states flips nothing twice', () => {
		const baseline = snapshotLockStates([locked('a'), locked('gone')]);
		const current = [released('a')];
		assert.deepEqual(computeUnlockFlips(baseline, current), ['a']);
		// A second observation against the post-flip states: nothing new.
		const settled = snapshotLockStates(current);
		assert.deepEqual(computeUnlockFlips(settled, current), []);
	});
	it('non-array current data yields no flips', () => {
		const baseline = snapshotLockStates([locked('a')]);
		assert.deepEqual(computeUnlockFlips(baseline, undefined), []);
	});
});

describe('createUnlockConsumer — one-shot claim', () => {
	it('claim succeeds exactly once after arming, across both confirmation paths', () => {
		const c = createUnlockConsumer();
		assert.equal(c.claim(), false, 'not armed yet');
		c.arm();
		assert.equal(c.claim(), true, 'first confirmation path claims the flow');
		assert.equal(c.claim(), false, 'the other path can never run the comparison');
		assert.equal(c.claim(), false);
	});
	it('dispose makes claim and application permanently inert (teardown)', () => {
		const c = createUnlockConsumer();
		c.arm();
		c.dispose();
		assert.equal(c.isDisposed(), true);
		assert.equal(c.claim(), false);
		assert.deepEqual(c.beginApplication(['a']), []);
		assert.equal(c.claimForMount('a'), false);
	});
	it('dispose mid-flight: an armed, claimed flow applies nothing after disposal', () => {
		const c = createUnlockConsumer();
		c.arm();
		assert.equal(c.claim(), true);
		c.dispose();
		assert.deepEqual(c.beginApplication(['a']), []);
		assert.equal(c.claimForMount('a'), false);
	});
	it('beginApplication without a claim is inert', () => {
		const c = createUnlockConsumer();
		c.arm();
		assert.deepEqual(c.beginApplication(['a']), []);
		assert.equal(c.claimForMount('a'), false);
	});
});

describe('createUnlockConsumer — application pass semantics', () => {
	it('every representation in the pass may animate: repeated claimForMount in the window returns true', () => {
		const c = createUnlockConsumer();
		c.arm();
		c.claim();
		c.beginApplication(['a', 'b']);
		assert.equal(c.claimForMount('a'), true, 'Overview representation');
		assert.equal(c.claimForMount('a'), true, 'Files-tab representation of the same file, same pass');
		assert.equal(c.claimForMount('b'), true);
		assert.equal(c.claimForMount('not-flipped'), false);
	});
	it('mounts after the pass render settled: claimForMount is false once closed (tab switch / panel reopen never replay)', () => {
		const c = createUnlockConsumer();
		c.arm();
		c.claim();
		c.beginApplication(['a']);
		assert.equal(c.claimForMount('a'), true);
		c.closeApplication();
		assert.equal(c.claimForMount('a'), false);
		assert.equal(c.claimForMount('a'), false);
	});
	it('stagger cap: files beyond the cap never animate, delays grow by index up to the cap', () => {
		const c = createUnlockConsumer();
		c.arm();
		c.claim();
		const ids = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7'];
		c.beginApplication(ids);
		for (const id of ids.slice(0, STAGGER_MAX)) assert.equal(c.claimForMount(id), true, id);
		for (const id of ids.slice(STAGGER_MAX)) assert.equal(c.claimForMount(id), false, `${id} beyond cap renders settled`);
		assert.equal(c.applicationDelay('f1'), 0);
		assert.equal(c.applicationDelay('f2'), 40);
		assert.equal(c.applicationDelay('f5'), 160);
		assert.equal(c.applicationDelay('unknown'), 0);
	});
});

describe('project page wiring (source pins)', () => {
	it('captures the baseline before confirmPayment runs in the payment-return mount flow', () => {
		const baselineIdx = page.indexOf('unlockBaseline = untrack(() => snapshotLockStates(data.vaultFiles));');
		const callIdx = page.indexOf('confirmPayment(/** @type {string} */ (returnInvoiceId));');
		assert.ok(baselineIdx > -1, 'baseline capture present');
		assert.ok(callIdx > -1, 'confirmPayment call present');
		assert.ok(baselineIdx < callIdx, 'baseline is captured before the poll starts');
	});
	it('arms the consumer only in the paid return branch, gated on reduced motion at arm time', () => {
		assert.match(page, /if \(!window\.matchMedia\('\(prefers-reduced-motion:reduce\)'\)\.matches\) unlockConsumer\.arm\(\);/);
	});
	it('both confirmation paths route through the one shared guarded routine', () => {
		assert.match(page, /async function settleAfterConfirmation\(\)/);
		const calls = page.match(/void settleAfterConfirmation\(\);/g) ?? [];
		assert.equal(calls.length, 2, 'normal poll success + timeout-path final recheck');
		assert.match(page, /if \(!unlockConsumer\.claim\(\)\) return;/);
	});
	it('rechecks reduced motion at application time (the poll can run ~30s)', () => {
		const gates = page.match(/window\.matchMedia\('\(prefers-reduced-motion:reduce\)'\)\.matches/g) ?? [];
		assert.ok(gates.length >= 2, 'arm-time gate + application-time recheck');
	});
	it('checks disposal after await points and disposes on destroy (in-flight async teardown)', () => {
		assert.match(page, /onDestroy\(\(\) => \{\s*unlockConsumer\.dispose\(\);/);
		const disposedChecks = page.match(/unlockConsumer\.isDisposed\(\)/g) ?? [];
		assert.ok(disposedChecks.length >= 2, 'checked after each tick in settleAfterConfirmation');
	});
	it('the glyph hook is the existing .mirror-fic element with the settle action; pinned markup intact', () => {
		assert.match(page, /class="mirror-fic" class:open=\{!!f\.released_at\}/);
		assert.match(page, /use:unlockSettleAction=\{\{ id: f\.id, active: justReleasedIds\.has\(f\.id\) \}\}/);
	});
	it('the settle keyframes are restrained and token-driven', () => {
		assert.match(page, /@keyframes unlock-settle/);
		assert.match(page, /\.mirror-fic:global\(\.unlock-settling\) \{ animation: unlock-settle var\(--dur-pop\) var\(--ease-out\) backwards; \}/);
	});
});

describe('StatusPill transition + reduced motion', () => {
	it('the shared pill carries the color settle on the existing tokens', () => {
		assert.match(
			pill,
			/transition: background-color var\(--dur-pop\) var\(--ease-out\), color var\(--dur-pop\) var\(--ease-out\);/
		);
	});
	it('the transition is duration-based and the theme kill-switch collapses it under reduced motion', () => {
		// The pill transition names durations via --dur-pop (no keyframe
		// trickery), so theme.css's global reduced-motion rule —
		// transition-duration: 0.01ms !important on every element —
		// collapses it. This pin keeps that coverage explicit.
		assert.match(theme, /@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{\s*animation-duration: 0\.01ms !important;\s*transition-duration: 0\.01ms !important;/);
	});
	it('no animation dependency was introduced', () => {
		const deps = { ...pkg.dependencies, ...pkg.devDependencies };
		for (const name of Object.keys(deps)) {
			assert.doesNotMatch(name, /gsap|animejs|framer|motion|lottie|tween/i);
		}
	});
});
