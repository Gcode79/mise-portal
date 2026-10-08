// POST /api/zapier/disconnect
// Revokes the studio's Zapier token. Takes the same bearer token it revokes, so
// a studio can disconnect from the Zapier app UI or from Mise's settings.
import { json } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_ZAPIER_API } from '$lib/features.js';
import { authenticateZapier } from '$lib/zapier.js';

/** @type {import('./$types').RequestHandler} */
export const POST = async ({ request }) => {
	if (!(await isFeatureEnabled(FLAG_ZAPIER_API))) {
		return new Response(JSON.stringify({ error: 'zapier_api_disabled' }), { status: 404 });
	}

	const auth = await authenticateZapier(request);
	if ('error' in auth) {
		return new Response(JSON.stringify({ error: auth.error }), { status: 401 });
	}

	const { error } = await getAdminClient()
		.from('zapier_connections')
		.update({ revoked_at: new Date().toISOString() })
		.eq('agency_id', auth.agencyId);

	if (error) {
		return new Response(JSON.stringify({ error: 'revoke_failed' }), { status: 500 });
	}
	return json({ ok: true });
};