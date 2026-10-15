// Loop window pinning for a <video data-loop-start data-loop-end>: the
// video plays only its window — it seeks to the start on entry and wraps
// back to the start at the end (the hero's vault OPENING on a loop).
//
// Seek discipline (the 2026-10-15 production seek-storm fix): a seek is
// ASYNC. Re-issuing `currentTime` while a seek is in flight aborts the
// in-flight seek, so a handler that seeks on every tick (timeupdate /
// requestVideoFrameCallback) can starve the seek forever whenever its
// latency exceeds a frame — currentTime flatlines and 'seeking' events
// pile up (production: 84 seeking vs 27 seeked in 3s). Loopback serving
// masks it: local seeks land within a frame. The rules here:
//   - never seek while `v.seeking` is true;
//   - an explicit seek-pending flag: set when a seek is issued, cleared
//     on 'seeked'; pin() is a no-op while it is set (belt and braces).
/**
 * @param {HTMLVideoElement} v
 */
export function attachLoopWindow(v) {
	const start = parseFloat(v.dataset.loopStart || '0');
	const end = parseFloat(v.dataset.loopEnd || '0');
	if (!(end > start)) return;
	let seekPending = false;
	const pin = () => {
		if (seekPending || v.seeking) return;
		if (v.currentTime < start - 0.05 || v.currentTime >= end) {
			seekPending = true;
			v.currentTime = start;
		}
	};
	v.addEventListener('seeked', () => {
		seekPending = false;
	});
	v.addEventListener('loadedmetadata', pin);
	v.addEventListener('timeupdate', pin);
	if (typeof v.requestVideoFrameCallback === 'function') {
		const tick = () => {
			pin();
			v.requestVideoFrameCallback(tick);
		};
		v.requestVideoFrameCallback(tick);
	}
	if (v.readyState >= 1) pin();
}
