// src/lib/studioControls.js
//
// W2-5: the guards and shared facts for the admin studio controls
// (suspend / reinstate, comp, plan change), which live on the
// per-studio drill-down. Building the controls is engineering; USING
// them on a real account stays the operator's deliberate act — every
// control action re-runs canControlStudio server-side, and every
// successful use writes an admin_actions row (migration 060).

/** The platform comp coupon: 100% off, forever, one shared coupon. */
export const COMP_COUPON_ID = 'mise-comp-100';

/**
 * Who may be controlled, and by whom. A control target must be a
 * studio (agency) account; an admin account is never a target, and
 * nobody controls their own account from the drill-down.
 * @param {{ id?: string, role?: string } | null} actor the signed-in admin
 * @param {{ id?: string, role?: string } | null} studio the target row
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function canControlStudio(actor, studio) {
	if (!actor?.id) return { ok: false, error: 'Not signed in.' };
	if (!studio?.id) return { ok: false, error: 'Studio not found.' };
	if (studio.role !== 'agency') return { ok: false, error: 'Controls apply to studio accounts only.' };
	if (studio.id === actor.id) return { ok: false, error: 'You cannot run controls on your own account.' };
	return { ok: true };
}

/**
 * Find the shared comp coupon, creating it on first use. The fixed
 * id makes the find-or-create idempotent across admins and retries.
 * @param {any} stripe platform Stripe client
 * @returns {Promise<string>} the coupon id
 */
export async function findOrCreateCompCoupon(stripe) {
	try {
		const existing = await stripe.coupons.retrieve(COMP_COUPON_ID);
		if (existing?.id) return existing.id;
	} catch (e) {
		const code = /** @type {any} */ (e)?.code ?? /** @type {any} */ (e)?.raw?.code;
		if (code !== 'resource_missing') throw e;
	}
	const created = await stripe.coupons.create({
		id: COMP_COUPON_ID,
		percent_off: 100,
		duration: 'forever',
		name: 'Mise comp (100% off)'
	});
	return created.id;
}
