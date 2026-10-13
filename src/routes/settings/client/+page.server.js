// Client settings — /settings/client
//
// The client-facing settings experience. Clients see only:
//   - Profile (display name, photo)
//   - Notifications (email preference toggles)
//   - Payment methods (saved cards via Stripe + payment history)
//
// Studio admin settings live at /settings (agency/admin only). A client who
// lands there is redirected here; an agency/admin who lands here is sent back.
import { fail, redirect, error } from '@sveltejs/kit';
import Stripe from 'stripe';
import { serverEnv } from '$lib/serverEnv.js';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY, ROLE_CLIENT } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_UI_MIRROR } from '$lib/features.js';
import { readAvatar } from '$lib/avatar.js';
import { loadClientPayments } from '$lib/clientPayments.js';

const AVATAR_BUCKET = 'avatars';

function clientStripe() {
 const key = serverEnv().env.STRIPE_SECRET_KEY;
 if (!key) throw error(503, 'Payments are not configured.');
 return new Stripe(key);
}

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ locals }) => {
	const user = locals.user;
	if (!user) throw redirect(303, '/login');

	const role = await getUserRole(locals.supabase, user);
	if (role === ROLE_ADMIN || role === ROLE_AGENCY) {
		throw redirect(303, '/settings');
	}

	const admin = getAdminClient();
	const { data: profile, error: profileError } = await admin
		.from('users')
		.select('studio_name, avatar_url, pref_notify_invoice, pref_notify_vault, pref_notify_project, stripe_client_customer_id')
		.eq('id', user.id)
		.maybeSingle();

	if (profileError) throw error(503, 'Could not load settings. Please try again.');

	// Saved payment methods (read-only list; mutations go through actions).
	/** @type {{id: string, brand: string, last4: string, expMonth?: number, expYear?: number}[]} */
	let paymentMethods = [];
	let paymentMethodsError = false;
	let stripeCustomerId = profile?.stripe_client_customer_id ?? null;
	if (stripeCustomerId) {
		try {
			const stripe = clientStripe();
			const pms = await stripe.paymentMethods.list({
				customer: stripeCustomerId,
				type: 'card',
				limit: 10
			});
			paymentMethods = pms.data.map((pm) => ({
				id: pm.id,
				brand: pm.card?.brand ?? 'card',
				last4: pm.card?.last4 ?? '••••',
				expMonth: pm.card?.exp_month,
				expYear: pm.card?.exp_year
			}));
		} catch (e) {
			paymentMethodsError = true;
			console.error('client payment methods list failed:', /** @type {any} */ (e)?.message);
		}
	}

	/** @type {Awaited<ReturnType<typeof loadClientPayments>>} */
	let paidInvoices = [];
	let paymentHistoryError = false;
	try { paidInvoices = await loadClientPayments(admin, user); }
	catch (e) {
		paymentHistoryError = true;
		console.error('client invoice history failed:', e);
	}

	return {
		user: { email: user.email },
		// UI mirror: client settings takes the mirror's fluid layout and
		// display face when the flag is on (no studio sidebar — clients
		// never see studio chrome). Flag off renders exactly as before.
		uiMirror: await isFeatureEnabled(FLAG_UI_MIRROR),
		profile: {
			displayName: profile?.studio_name ?? '',
			avatarUrl: profile?.avatar_url ?? user.user_metadata?.avatar_url ?? user.user_metadata?.picture ?? null,
			notifyInvoice: profile?.pref_notify_invoice !== false,
			notifyVault: profile?.pref_notify_vault !== false,
			notifyProject: profile?.pref_notify_project !== false
		},
		paymentMethods,
		paidInvoices,
		paymentHistoryError,
		paymentMethodsError,
		hasStripeCustomer: !!stripeCustomerId
	};
};

/** @type {import('./$types').Actions} */
export const actions = {
	updateProfile: async ({ request, locals }) => {
		const user = locals.user;
		if (!user) throw error(401, 'Not signed in.');
		const role = await getUserRole(locals.supabase, user);
		if (role !== ROLE_CLIENT) throw error(403, 'Client settings only.');

		const form = await request.formData();
		const displayName = String(form.get('display_name') || '').trim().slice(0, 120);

		const { error: upErr } = await getAdminClient()
			.from('users')
			.update({ studio_name: displayName || null })
			.eq('id', user.id);
		if (upErr) return fail(500, { error: 'Could not save profile.' });
		return { success: true };
	},

	updateNotifications: async ({ request, locals }) => {
		const user = locals.user;
		if (!user) throw error(401, 'Not signed in.');
		const role = await getUserRole(locals.supabase, user);
		if (role !== ROLE_CLIENT) throw error(403, 'Client settings only.');

		const form = await request.formData();
		const { error: upErr } = await getAdminClient()
			.from('users')
			.update({
				pref_notify_invoice: form.get('notify_invoice') === 'on',
				pref_notify_vault: form.get('notify_vault') === 'on',
				pref_notify_project: form.get('notify_project') === 'on'
			})
			.eq('id', user.id);
		if (upErr) return fail(500, { error: 'Could not save notification preferences.' });
		return { success: true };
	},

	uploadAvatar: async ({ request, locals }) => {
		const user = locals.user;
		if (!user) throw error(401, 'Not signed in.');
		const role = await getUserRole(locals.supabase, user);
		if (role !== ROLE_CLIENT) throw error(403, 'Client settings only.');

		const form = await request.formData();
		const file = form.get('avatar');
		if (!file || typeof file === 'string') return fail(400, { error: 'No file uploaded.' });

		let avatar;
		try { avatar = await readAvatar(file); }
		catch (err) { return fail(400, { error: err instanceof Error ? err.message : 'Could not read photo.' }); }
		const admin = getAdminClient();
		const path = `${user.id}/avatar`;
		const { error: upErr } = await admin.storage.from(AVATAR_BUCKET).upload(path, avatar.bytes, {
			contentType: avatar.contentType, upsert: true
		});
		if (upErr) return fail(500, { error: 'Could not upload photo.' });

		const { data: urlData } = admin.storage.from(AVATAR_BUCKET).getPublicUrl(path);
		const { error: saveError } = await admin.from('users').update({ avatar_url: `${urlData.publicUrl}?t=${Date.now()}` }).eq('id', user.id);
		if (saveError) return fail(500, { error: 'Photo uploaded, but the profile could not be saved. Please retry.' });
		return { success: true };
	},

	removeAvatar: async ({ locals }) => {
		const user = locals.user;
		if (!user) throw error(401, 'Not signed in.');
		const { error: upErr } = await getAdminClient()
			.from('users')
			.update({ avatar_url: null })
			.eq('id', user.id);
		if (upErr) return fail(500, { error: 'Could not remove photo.' });
		return { success: true };
	},

	// Create a Stripe SetupIntent so the client can save a card without a charge.
	// Returns the client_secret for Stripe.js on the page.
	createSetupIntent: async ({ locals }) => {
		const user = locals.user;
		if (!user) throw error(401, 'Not signed in.');
		const role = await getUserRole(locals.supabase, user);
		if (role !== ROLE_CLIENT) throw error(403, 'Client settings only.');

		const stripe = clientStripe();
		const admin = getAdminClient();

		const { data: row, error: lookupError } = await admin
			.from('users')
			.select('stripe_client_customer_id')
			.eq('id', user.id)
			.maybeSingle();

		if (lookupError) return fail(503, { error: 'Could not load payment settings.' });
		let customerId = row?.stripe_client_customer_id;
		if (!customerId) {
			const customer = await stripe.customers.create({
				email: user.email ?? undefined,
				metadata: { mise_user_id: user.id, mise_role: 'client' }
			}, { idempotencyKey: `client-customer-${user.id}` });
			customerId = customer.id;
			const { data: saved, error: saveError } = await admin.from('users').update({ stripe_client_customer_id: customerId }).eq('id', user.id).select('id').single();
			if (saveError || !saved) return fail(500, { error: 'Could not save payment settings. Please retry.' });
		}

		const si = await stripe.setupIntents.create({
			customer: customerId,
			payment_method_types: ['card'],
			usage: 'off_session'
		});
		return { clientSecret: si.client_secret };
	},

	detachPaymentMethod: async ({ request, locals }) => {
		const user = locals.user;
		if (!user) throw error(401, 'Not signed in.');
		const role = await getUserRole(locals.supabase, user);
		if (role !== ROLE_CLIENT) throw error(403, 'Client settings only.');

		const form = await request.formData();
		const pmId = String(form.get('payment_method_id') || '');
		if (!pmId.startsWith('pm_')) return fail(400, { error: 'Invalid payment method.' });

		// Verify the payment method belongs to this client's Stripe customer
		// before detaching — never trust the client-supplied ID alone.
		const admin = getAdminClient();
		const { data: row } = await admin
			.from('users')
			.select('stripe_client_customer_id')
			.eq('id', user.id)
			.maybeSingle();
		if (!row?.stripe_client_customer_id) return fail(400, { error: 'No payment methods on file.' });

		const stripe = clientStripe();
		try {
			const pm = await stripe.paymentMethods.retrieve(pmId);
			if (pm.customer !== row.stripe_client_customer_id) {
				return fail(403, { error: 'That card does not belong to this account.' });
			}
			await stripe.paymentMethods.detach(pmId);
		} catch (e) {
			console.error('detach failed:', /** @type {any} */ (e)?.message);
			return fail(500, { error: 'Could not remove card.' });
		}
		return { success: true };
	}
};
