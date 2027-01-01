// LINKAGE CONTAINMENT (2026-11-15): the flow described below is SUSPENDED.
// applyPendingGrants is frozen (see the function body); existing grants are
// preserved for admin-verification review. Original design, for the record:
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
	// LINKAGE CONTAINMENT (2026-11-15): automatic consumption of email-only
	// pending grants is FROZEN. Existing grants are preserved unchanged for
	// disposition through the documented admin verification process: this
	// function applies nothing, writes nothing, and deletes nothing. A grant
	// row's presence is evidence of a purchase claim, not verified ownership.
	if (user?.email) {
		console.log('applyPendingGrants: containment freeze — any grant for user', user.id, 'is preserved for admin review, not auto-consumed');
	}
	return null;
}
