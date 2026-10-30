// GET /admin/partners — Mise Partners payout ledger (admin only).
// Pending attributions grouped by affiliate; mark-paid action.
// Flag-gated: 404s while the mise_partners flag is OFF.
import { error, fail } from '@sveltejs/kit';
import { getUserRole, requireRoles, ROLE_ADMIN } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { logAdminAction } from '$lib/adminAudit.js';
import { isFeatureEnabled, FLAG_MISE_PARTNERS } from '$lib/features.js';

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ locals }) => {
	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN]);
	if (!(await isFeatureEnabled(FLAG_MISE_PARTNERS))) throw error(404, 'Not found');

	const admin = getAdminClient();
	const { data: pending, error: pErr } = await admin
		.from('affiliate_attributions')
		.select('id, created_at, plan, billing_interval, amount_cents, commission_cents, payable_at, affiliate:affiliates!inner(code, name, email, payout_method, payout_details)')
		.eq('status', 'pending')
		.order('created_at', { ascending: true });
	if (pErr) console.error('admin partners pending load failed:', pErr.message);

	const { data: totals, error: tErr } = await admin
		.from('affiliate_attributions')
		.select('status, commission_cents, affiliate:affiliates!inner(code, name, email)')
		.order('created_at', { ascending: false })
		.limit(500);
	if (tErr) console.error('admin partners totals load failed:', tErr.message);

	return { pending: pending || [], attributions: totals || [] };
};

/** @type {import('./$types').Actions} */
export const actions = {
	markPaid: async ({ locals, request }) => {
		const role = await getUserRole(locals.supabase, locals.user);
		requireRoles(role, [ROLE_ADMIN]);
		if (!(await isFeatureEnabled(FLAG_MISE_PARTNERS))) throw error(404, 'Not found');
		const form = await request.formData();
		const id = String(form.get('id') || '');
		if (!id) return fail(400, { error: 'Missing attribution id.' });
		const admin = getAdminClient();
		// Only pending attributions whose 60-day qualification has passed can
		// be marked paid — the UI hides the button otherwise, this enforces it.
		const { data: row } = await admin
			.from('affiliate_attributions')
			.select('id, status, payable_at')
			.eq('id', id)
			.maybeSingle();
		if (!row) return fail(404, { error: 'Attribution not found.' });
		if (row.status !== 'pending') return fail(400, { error: 'Only pending attributions can be marked paid.' });
		if (row.payable_at && new Date(row.payable_at) > new Date()) {
			return fail(400, { error: 'The 60-day qualification has not passed yet.' });
		}
		const { error: uErr } = await admin
			.from('affiliate_attributions')
			.update({ status: 'paid', paid_at: new Date().toISOString() })
			.eq('id', id)
			.eq('status', 'pending');
		if (uErr) return fail(500, { error: 'Could not update. Try again.' });
		await logAdminAction(admin, {
			adminId: locals.user?.id,
			action: 'Partner payout marked paid',
			target: `attribution ${id}`
		});
		return { ok: true };
	}
};
