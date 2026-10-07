// GET /partners — Mise Partners enrollment page.
// Flag-gated: 404s while the mise_partners flag is OFF (parked posture).
import { error } from '@sveltejs/kit';
import { isFeatureEnabled, FLAG_MISE_PARTNERS } from '$lib/features.js';

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ url }) => {
	const enabled = await isFeatureEnabled(FLAG_MISE_PARTNERS);
	if (!enabled) throw error(404, 'Not found');
	return { ref: url.searchParams.get('ref') || '' };
};
