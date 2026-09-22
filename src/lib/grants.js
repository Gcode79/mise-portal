// Applies pending agency grants created by the Stripe webhook.
// A brand-new agency pays on /signup before their public.users row exists
// (it is created by the handle_new_user trigger on first login), so the
// webhook parks their grant in pending_agency_grants and this applies it
// on their first authenticated page load.
// MUST run with the service-role client: it changes `role`, which normal
// clients are revoked from updating (see migrations/002_multitenant.sql).
export async function applyPendingGrants(admin, user) {
	if (!user?.id || !user?.email) return null;
	try {
		const { data: grant, error: grantError } = await admin
			.from('pending_agency_grants')
			.select('*')
			.eq('email', user.email)
			.single();
		if (grantError || !grant) return null;

		const { data: row } = await admin.from('users').select('role').eq('id', user.id).single();
		// Never demote an admin.
		if (row && row.role !== 'admin') {
			await admin
				.from('users')
				.update({
					role: 'agency',
					plan: grant.plan,
					subscription_status: 'active',
					stripe_customer_id: grant.stripe_customer_id
				})
				.eq('id', user.id);
		}
		await admin.from('pending_agency_grants').delete().eq('email', user.email);
		return grant.plan;
	} catch (err) {
		console.error('applyPendingGrants failed:', err);
		return null;
	}
}
