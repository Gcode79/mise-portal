// GET /admin/flags — the on-switch. One flip per workstream, no deploy.
// Admin only.
import { fail } from '@sveltejs/kit';
import { getUserRole, requireRoles, ROLE_ADMIN } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { FLAG_MISE_PARTNERS, FLAG_WHITELABEL_LAUNCH, FLAG_DRIVE_IMPORT, FLAG_GMAIL_SEND, FLAG_QUICKBOOKS_SYNC, FLAG_ZAPIER_API, FLAG_UI_MIRROR } from '$lib/features.js';

const FLAGS = [
	{ key: FLAG_UI_MIRROR, name: 'UI Mirror (new look)', desc: 'The new workspace: sidebar shell, tab row with centered panels, status pills, and the Activity Timeline rail. Off = the legacy UI.' },	{ key: FLAG_MISE_PARTNERS, name: 'Mise Partners', desc: 'Affiliate program: /partners page, click tracking, attribution, payout ledger.' },
	{ key: FLAG_WHITELABEL_LAUNCH, name: 'White-Label launch', desc: 'White-Label tier purchasable; coming-soon posture lifts; custom domains live.' },
	{ key: FLAG_DRIVE_IMPORT, name: 'Google Drive import', desc: 'Connect Google Drive in settings and import files straight into a vault.' },
	{ key: FLAG_GMAIL_SEND, name: 'Gmail sending', desc: "Send client email from the studio's own Gmail instead of the system mailbox." },
	{ key: FLAG_QUICKBOOKS_SYNC, name: 'QuickBooks sync', desc: 'Push Mise invoices to QuickBooks Online so the studio stops doing double entry.' },
	{ key: FLAG_ZAPIER_API, name: 'Zapier API', desc: 'Triggers and actions for Zapier across 9,000+ apps.' }
];

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ locals }) => {
	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN]);
	const admin = getAdminClient();
	const { data, error } = await admin.from('feature_flags').select('key, enabled, updated_at');
	if (error) console.error('flags load failed:', error.message);
	const state = new Map((data || []).map(/** @param {{key: string, enabled: boolean, updated_at: string|null}} r */ (r) => [r.key, r]));
	return { flags: FLAGS.map((f) => ({ ...f, ...(state.get(f.key) || { enabled: false, updated_at: null }) })) };
};

/** @type {import('./$types').Actions} */
export const actions = {
	toggle: async ({ locals, request }) => {
		const role = await getUserRole(locals.supabase, locals.user);
		requireRoles(role, [ROLE_ADMIN]);
		const form = await request.formData();
		const key = String(form.get('key') || '');
		if (!FLAGS.some((f) => f.key === key)) return fail(400, { error: 'Unknown flag.' });
		const admin = getAdminClient();
		const { data: row } = await admin.from('feature_flags').select('enabled').eq('key', key).maybeSingle();
		const next = !(row?.enabled === true);
		const { error } = await admin
			.from('feature_flags')
			.update({ enabled: next, updated_at: new Date().toISOString() })
			.eq('key', key);
		if (error) return fail(500, { error: 'Could not flip the flag. Try again.' });
		console.log(`feature flag ${key} -> ${next ? 'ON' : 'OFF'}`);
		return { ok: true };
	}
};
