// src/lib/unlockSettle.js
//
// Unlock settle — the pure logic behind the payment-return glyph settle
// on the project page (motion treatment, 2026-11-20). Framework-free so
// the whole trigger contract is unit-testable without a browser.
//
// The contract, in one paragraph: after a Stripe payment return, the
// page polls until the SERVER confirms the invoice is paid. Confirmation
// is an invoice-level fact and is the only thing that arms this module.
// The page captures a baseline of per-file lock states BEFORE the
// confirmation refresh; after the refresh, the files observed flipping
// locked → released form the animation set. That set is an observation
// against the baseline — it does NOT establish that this invoice's
// payment released any individual file, and nothing here claims it does.
//
// Claim semantics (deterministic, order-independent):
// - claim() reserves the confirmation handling exactly once across both
//   confirmation paths (normal poll success and the timeout-path final
//   recheck). The first path to reach a server-confirmed result claims
//   the flow; the other can never run the comparison.
// - The comparison is NOT computed at claim time. The page claims, then
//   awaits the refresh (invalidateAll + tick), then computes flips
//   against the UPDATED data and calls beginApplication(flips).
// - Application pass: beginApplication opens a short application window
//   holding the flipped ids in order. claimForMount(id) returns true for
//   EVERY representation of a flipped id that mounts or updates while
//   the window is open, so the Overview row and the Files-tab row of the
//   same file animate together — render order never picks a winner.
//   The page closes the window after the pass (one tick). Any
//   representation mounting after the pass (tab switch, panel reopen,
//   re-created element) finds the window closed and renders settled:
//   no animation, no replay.
// - Stagger: only the first STAGGER_MAX flipped files animate, with a
//   per-file delay of STAGGER_STEP_MS × index (applied by the action
//   from applicationDelay(id)). Files beyond the cap render settled.
// - dispose() (component teardown) makes every operation inert, and
//   isDisposed() lets async continuations bail after each await point
//   so nothing applies animation state after unmount.
//
// Fallback is per-observation: a missing baseline or an id absent from
// the baseline simply yields no flip for that observation. The normal
// confirmed path with a valid baseline always animates.

/** Files beyond this index in the flipped set render settled. */
export const STAGGER_MAX = 5;
/** Per-file stagger delay inside the application pass. */
export const STAGGER_STEP_MS = 40;

/**
 * Snapshot per-file lock states from a vault file list.
 * @param {Array<{ id: any, released_at: any }> | null | undefined} files
 * @returns {Map<any, boolean> | null} id → released; null when no usable
 *   file list exists (no baseline — the caller must not animate).
 */
export function snapshotLockStates(files) {
	if (!Array.isArray(files)) return null;
	const states = new Map();
	for (const f of files) {
		if (f && f.id != null) states.set(f.id, !!f.released_at);
	}
	return states;
}

/**
 * Compute the observed locked → released flips between a baseline
 * snapshot and the current file list. Only ids present in BOTH, locked
 * in the baseline and released now, flip. Ids new in the current list
 * (uploaded meanwhile, or no baseline observation) never flip; ids gone
 * from the current list are ignored.
 * @param {Map<any, boolean> | null | undefined} baseline
 * @param {Array<{ id: any, released_at: any }> | null | undefined} currentFiles
 * @returns {Array<any>} flipped ids, in current-list order.
 */
export function computeUnlockFlips(baseline, currentFiles) {
	if (!(baseline instanceof Map) || !Array.isArray(currentFiles)) return [];
	const flips = [];
	for (const f of currentFiles) {
		if (!f || f.id == null || !f.released_at) continue;
		if (baseline.get(f.id) === false) flips.push(f.id);
	}
	return flips;
}

/**
 * The one-shot consumer + application registry for a single page
 * session. See the header for the full claim semantics.
 */
export function createUnlockConsumer() {
	let armed = false;
	let claimed = false;
	let disposed = false;
	/** @type {Array<any>} flipped ids in application order */
	let flippedOrder = [];
	/** @type {Map<any, number>} id → index in flippedOrder */
	let flippedIndex = new Map();
	let applicationOpen = false;

	return {
		/** Enable the flow (payment-return mount, motion allowed). */
		arm() {
			if (!disposed) armed = true;
		},
		/**
		 * Reserve the confirmation handling. Returns true exactly once —
		 * for the first confirmation path to arrive after arming — and
		 * false forever after (including after dispose()).
		 */
		claim() {
			if (disposed || !armed || claimed) return false;
			claimed = true;
			return true;
		},
		/**
		 * Register the computed flip set and open the application window.
		 * Only meaningful after a successful claim(); otherwise inert.
		 * @param {Array<any>} flips
		 * @returns {Array<any>} the registered flips (possibly empty).
		 */
		beginApplication(flips) {
			if (disposed || !claimed) return [];
			flippedOrder = Array.isArray(flips) ? [...flips] : [];
			flippedIndex = new Map(flippedOrder.map((id, i) => [id, i]));
			applicationOpen = true;
			return [...flippedOrder];
		},
		/**
		 * May a representation of this id animate on mount/update right
		 * now? True only while the application window is open and the id
		 * is within the stagger cap. Every representation in the pass gets
		 * true; mounts after the pass get false.
		 * @param {any} id
		 */
		claimForMount(id) {
			if (disposed || !applicationOpen) return false;
			const idx = flippedIndex.get(id);
			return idx !== undefined && idx < STAGGER_MAX;
		},
		/**
		 * The stagger delay for a flipped id (0 for unknown ids).
		 * @param {any} id
		 */
		applicationDelay(id) {
			const idx = flippedIndex.get(id);
			return idx === undefined ? 0 : Math.min(idx, STAGGER_MAX - 1) * STAGGER_STEP_MS;
		},
		/** End the application pass; later mounts render settled. */
		closeApplication() {
			applicationOpen = false;
		},
		/** True after dispose() — async continuations must bail on this. */
		isDisposed() {
			return disposed;
		},
		/** Teardown: everything becomes inert, permanently. */
		dispose() {
			disposed = true;
			armed = false;
			applicationOpen = false;
			flippedOrder = [];
			flippedIndex = new Map();
		}
	};
}

/**
 * Build the Svelte action the page attaches to a flipped file's glyph
 * element. The action is a thin DOM shell over the consumer's registry:
 * whenever the element mounts or its param updates, it asks the registry
 * whether this representation is part of the live application pass and,
 * if so, adds the settle class (plus the per-file stagger delay). It
 * never removes the class to retrigger, and its destroy only cleans up
 * its own node.
 * @param {ReturnType<typeof createUnlockConsumer>} consumer
 * @returns {(node: HTMLElement, param: { id: any, active: boolean }) => { update: (param: { id: any, active: boolean }) => void, destroy: () => void }}
 */
export function createSettleAction(consumer) {
	return function unlockSettle(node, param) {
		/** @param {{ id: any, active: boolean } | null | undefined} p */
		const apply = (p) => {
			if (!p || !p.active) return;
			if (consumer.claimForMount(p.id)) {
				node.style.animationDelay = `${consumer.applicationDelay(p.id)}ms`;
				node.classList.add('unlock-settling');
			}
		};
		apply(param);
		return {
			update(next) {
				apply(next);
			},
			destroy() {
				node.classList.remove('unlock-settling');
				node.style.animationDelay = '';
			}
		};
	};
}
