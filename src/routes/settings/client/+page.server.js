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
import { sniffContent } from '$lib/vault.js';

const AVATAR_BUCKET = 'avatars';

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ locals }) => {
	const user = locals.user;
	if (!user) throw redirect(303, '/login');

	const role = await getUserRole(locals.supabase, user);
	if (role === ROLE_ADMIN || role === ROLE_AGENCY) {
		throw redirect(303, '/settings');
	}

	const admin = getAdminClient();
	const { data: profile } = await admin
		.from('users')
		.select('studio_name, avatar_url, pref_notify_invoice, pref_notify_vault, pref_notify_project, stripe_client_customer_id')
		.eq('id', user.id)
		.maybeSingle();

	// Saved payment methods (read-only list; mutations go through actions).
	let paymentMethods = [];
	let stripeCustomerId = profile?.stripe_client_customer_id ?? null;
	if (stripeCustomerId) {
		try {
			const { env } = serverEnv();
			const stripe = new Stripe(env.STRIPE_SECRET_KEY);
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
			console.error('client payment methods list failed:', /** @type {any} */ (e)?.message);
		}
	}

	// Payment history: invoices this client has paid.
	let paidInvoices = [];
	try {
		const { data: invoices } = await admin
			.from('invoices')
			.select('id, amount_cents, paid_at, project_id, projects(name)')
			.eq('client_id', user.id)
			.eq('status', 'paid')
			.order('paid_at', { ascending: false })
			.limit(20);
		paidInvoices = (invoices ?? []).map((inv) => ({
			id: inv.id,
			amount: inv.amount_cents,
			paidAt: inv.paid_at,
			projectName: /** @type {any} */ (inv.projects)?.name ?? 'Project'
		}));
	} catch (e) {
		console.error('client invoice history failed:', /** @type {any} */ (e)?.message);
	}

	return {
		user: { email: user.email },
		profile: {
			displayName: profile?.studio_name ?? '',
			avatarUrl: profile?.avatar_url ?? user.user_metadata?.avatar_url ?? user.user_metadata?.picture ?? null,
			notifyInvoice: profile?.pref_notify_invoice !== false,
			notifyVault: profile?.pref_notify_vault !== false,
			notifyProject: profile?.pref_notify_project !== false
		},
		paymentMethods,
		paidInvoices,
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

		const sniffed = await sniffContent(file);
		if (!sniffed.ok) return fail(400, { error: 'That file is not a supported image.' });
		if (file.size > 2 * 1024 * 1024) return fail(400, { error: 'Image must be under 2 MB.' });

		const admin = getAdminClient();
		const path = `${user.id}/avatar-${Date.now()}.${sniffed.ext}`;
		const { error: upErr } = await admin.storage.from(AVATAR_BUCKET).upload(path, file, {
			contentType: sniffed.mime,
			upsert: true
		});
		if (upErr) return fail(500, { error: 'Could not upload photo.' });

		const { data: urlData } = admin.storage.from(AVATAR_BUCKET).getPublicUrl(path);
		await admin.from('users').update({ avatar_url: urlData.publicUrl }).eq('id', user.id);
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

		const { env } = serverEnv();
		const stripe = new Stripe(env.STRIPE_SECRET_KEY);
		const admin = getAdminClient();

		let { data: row } = await admin
			.from('users')
			.select('stripe_client_customer_id')
			.eq('id', user.id)
			.maybeSingle();

		let customerId = row?.stripe_client_customer_id;
		if (!customerId) {
			const customer = await stripe.customers.create({
				email: user.email ?? undefined,
				metadata: { mise_user_id: user.id, mise_role: 'client' }
			});
			customerId = customer.id;
			await admin.from('users').update({ stripe_client_customer_id: customerId }).eq('id', user.id);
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

		const { env } = serverEnv();
		const stripe = new Stripe(env.STRIPE_SECRET_KEY);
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
