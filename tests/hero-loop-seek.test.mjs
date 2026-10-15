// Seek-storm regression (2026-10-15, production-verified defect): the
// hero loop handler re-issued `currentTime = start` on every tick while
// a seek was in flight; each assignment ABORTS the in-flight seek, so
// under real seek latency the seek never lands (production: currentTime
// flat 0 over 15s+, 84 'seeking' vs 27 'seeked' in 3s). This test models
// an async seek faithfully — seeking stays true for N frame ticks after
// each assignment, Chrome-style — and asserts the fixed pinning in
// src/lib/loop-window.js issues EXACTLY ONE seek per window-exit.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { attachLoopWindow } from '../src/lib/loop-window.js';

class FakeVideo {
	constructor({ seekTicks = 5 } = {}) {
		this.dataset = { loopStart: '3', loopEnd: '8.2' };
		this.readyState = 1;
		this.seeking = false;
		this.seekCount = 0;
		this._t = 0;
		this._target = null;
		this._ticksLeft = 0;
		this._seekTicks = seekTicks;
		this._listeners = {};
		this._rvfc = [];
	}
	get currentTime() {
		return this._t;
	}
	set currentTime(t) {
		// an assignment while seeking aborts the in-flight seek (the storm)
		this.seekCount++;
		this.seeking = true;
		this._target = t;
		this._ticksLeft = this._seekTicks;
	}
	addEventListener(name, fn) {
		(this._listeners[name] ||= []).push(fn);
	}
	dispatch(name) {
		(this._listeners[name] || []).forEach((f) => f());
	}
	requestVideoFrameCallback(fn) {
		this._rvfc.push(fn);
	}
	/** one frame passes: handlers run first (the storm window), then an in-flight seek counts down */
	tick() {
		this._rvfc.splice(0).forEach((f) => f());
		if (this.seeking && --this._ticksLeft <= 0) {
			this.seeking = false;
			this._t = this._target;
			this.dispatch('seeked');
		}
	}
	/** playback advances into a new position (fires timeupdate like a real element) */
	playTo(t) {
		this._t = t;
		this.dispatch('timeupdate');
	}
}

describe('loop window — one seek per window-exit, however slow the seek', () => {
	it('entry from below the window: one seek to start, ticks during the seek add none', () => {
		const v = new FakeVideo({ seekTicks: 5 });
		v.playTo(0); // before attach: sitting at the sealed head
		attachLoopWindow(v); // readyState >= 1 -> pin() fires
		assert.equal(v.seekCount, 1);
		for (let i = 0; i < 12; i++) v.tick(); // rVFC ticks while the seek is in flight
		assert.equal(v.seekCount, 1, 'no re-issue while the seek is pending');
		assert.equal(v.currentTime, 3, 'the single seek landed on the window start');
	});
	it('exit past the end: exactly one wrap seek; the flag clears on seeked so the next exit seeks again', () => {
		const v = new FakeVideo({ seekTicks: 4 });
		attachLoopWindow(v);
		for (let i = 0; i < 6; i++) v.tick(); // entry seek completes, t = 3
		assert.equal(v.currentTime, 3);
		const before = v.seekCount;
		v.playTo(8.5); // past the end -> wrap
		assert.equal(v.seekCount, before + 1);
		for (let i = 0; i < 10; i++) v.tick();
		assert.equal(v.seekCount, before + 1, 'the wrap seek was issued once');
		assert.equal(v.currentTime, 3);
		v.playTo(9.0); // a later exit seeks again (pending was cleared by seeked)
		assert.equal(v.seekCount, before + 2);
	});
	it('inside the window, timeupdate never seeks', () => {
		const v = new FakeVideo();
		attachLoopWindow(v);
		for (let i = 0; i < 6; i++) v.tick();
		const n = v.seekCount;
		v.playTo(5.0);
		v.playTo(8.19);
		assert.equal(v.seekCount, n);
	});
	it('control: the pre-fix pin (seek on every tick, no guards) storms on this same model', () => {
		// The shipped #115 handler, replicated: pin() seeks whenever out of
		// window, on rVFC + timeupdate, with no seeking/pending guard.
		const v = new FakeVideo({ seekTicks: 5 });
		const pin = () => {
			if (v.currentTime < 2.95 || v.currentTime >= 8.2) v.currentTime = 3;
		};
		v.addEventListener('timeupdate', pin);
		const tick = () => {
			pin();
			v.requestVideoFrameCallback(tick);
		};
		v.requestVideoFrameCallback(tick);
		pin(); // the loadedmetadata/entry call
		for (let i = 0; i < 12; i++) v.tick();
		assert.ok(v.seekCount >= 10, `pre-fix pin re-issued seeks (${v.seekCount}) — the storm this fix removes`);
		assert.equal(v.seeking, true, 'the pre-fix seek never lands');
	});
});
