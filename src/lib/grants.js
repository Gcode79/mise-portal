// Applies pending agency grants created by the Stripe webhook.
// A brand-new agency pays on /signup before their public.users row exists
// (it is created by the handle_new_user trigger on first login), so the
// webhook parks their grant in pending_agency_grants and this applies it
// on their first authenticated page load.
// MUST run with the service-role client. Since migrations/003_rls_hardening.sql,
// `authenticated` holds column-level UPDATE on public.users for only
// (email, stripe_customer_id) — the table-level grant that 002 failed to
// override has been revoked and the column grant re-applied, so a normal
// client cannot write `role` at all. RLS alone would not be enough, since
// `own user update` only checks row identity.
/** @param {any} admin @param {{ id?: string, email?: string } | null | undefined} user */
export async function applyPendingGrants(admin, user) {
	if (!user?.id || !user?.email) return null;
	// Grants are parked with a lowercased email (see the Stripe webhook), and
	// lookup must match on the same form or a mixed-case auth email misses.
	const email = user.email.trim().toLowerCase();
	try {
		const { data: grant, error: grantError } = await admin
			.from('pending_agency_grants')
			.select('*')
			.eq('email', email)
			.single();
		if (grantError || !grant) return null;

		const { data: row } = await admin.from('users').select('role').eq('id', user.id).single();
		// Users row not created yet (handle_new_user runs on first login):
		// keep the grant so a later page load retries the promotion.
		// Deleting it here would destroy proof of payment with no promotion.
		if (!row) {
			console.warn(`applyPendingGrants: no users row for ${user.id} yet; keeping grant for retry`);
			return null;
		}
		// Never demote an admin. The grant has served its purpose — an
		// admin outranks it — so it can be cleared.
		if (row.role === 'admin') {
			await admin.from('pending_agency_grants').delete().eq('email', email);
			return null;
		}
		const { error: promoteErr } = await admin
			.from('users')
			.update({
				role: 'agency',
				plan: grant.plan,
				subscription_status: 'active',
				stripe_customer_id: grant.stripe_customer_id
			})
			.eq('id', user.id);
		if (promoteErr) {
			// Promotion failed: keep the grant so the next page load
			// retries instead of losing the paid plan.
			console.error('applyPendingGrants promotion failed:', promoteErr);
			return null;
		}
		await admin.from('pending_agency_grants').delete().eq('email', email);
		return grant.plan;
	} catch (err) {
		console.error('applyPendingGrants failed:', err);
		return null;
	}
}
