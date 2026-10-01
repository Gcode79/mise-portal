import { fail, redirect } from '@sveltejs/kit';
import Stripe from 'stripe';
import { serverEnv } from '$lib/serverEnv.js';
import { PLANS, PLAN_ORDER, PLAN_PRICE_ENV } from '$lib/pricing.js';
import { validatePlanChange, buildPlanUpdateParams, planChangeMessage } from '$lib/planChange.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { applyPendingGrants } from '$lib/grants.js';
import { softDeleteUser, canSelfDelete } from '$lib/accountDeletion.js';
import { getConnectState } from '$lib/connect.js';
import { takeRateBpsForAgency } from '$lib/billing.js';
import { sniffContent } from '$lib/vault.js';

// Public storage bucket for studio profile photos (see migration 017).
const AVATAR_BUCKET = 'avatars';

const planKeyFromPriceId = (priceId, env) =>
	Object.keys(PLAN_PRICE_ENV).find((k) => env[PLAN_PRICE_ENV[k]] === priceId) ?? null;

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ locals }) => {
	const { env } = serverEnv();
	const user = locals.user;
	if (!user) throw redirect(303, '/login');

	// Promote brand-new agencies whose grant is waiting (paid before first login).
	try {
		await applyPendingGrants(getAdminClient(), user);
	} catch (e) {
		console.error('grant apply failed:', e);
	}

	const role = await getUserRole(locals.supabase, user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Workspace settings are for agency accounts.');

	const { data: userRecord } = await locals.supabase
		.from('users')
		.select('subscription_status, stripe_customer_id, plan, is_founding, founding_take_rate_bps, take_rate_bps')
		.eq('email', user.email)
		.single();

	// Studio identity for the branding section. Best-effort: before migration
	// 011 is applied these columns do not exist, so a failed select leaves
	// the form empty rather than failing the page.
	let branding = { studioName: '', hideMiseBranding: false, mediaLightbox: true, brandColor: null, logoUrl: null };
	let avatarUrl = null;
	let avatarIsUpload = false;
	try {
		const { data: brandRow, error: brandErr } = await getAdminClient()
			.from('users')
			.select('studio_name, hide_mise_branding, pref_media_lightbox, avatar_url')
			.eq('id', user.id)
			.maybeSingle();
		if (!brandErr && brandRow) {
			branding = {
				studioName: brandRow.studio_name ?? '',
				hideMiseBranding: brandRow.hide_mise_branding === true,
				mediaLightbox: brandRow.pref_media_lightbox !== false,
				brandColor: null,
				logoUrl: null
			};
			// Google OAuth fallback: Supabase stores the provider picture in
			// user_metadata (avatar_url or picture), so linked accounts show
			// something before they upload a photo.
			if (brandRow.avatar_url) {
				avatarUrl = brandRow.avatar_url;
				avatarIsUpload = true;
			} else {
				avatarUrl =
					user.user_metadata?.avatar_url ??
					user.user_metadata?.picture ??
					null;
			}
		}
	} catch (err) {
		console.error('branding lookup failed:', err);
	}

	// Current studio-wide brand color/logo for the form's initial values.
	// updateBranding applies these to every project at once, so any project
	// carries the current values. Best-effort: a failed read leaves the
	// form on its defaults rather than failing the page.
	try {
		const { data: projRow } = await getAdminClient()
			.from('projects')
			.select('brand_color, logo_url')
			.eq('agency_id', user.id)
			.order('created_at', { ascending: false })
			.limit(1)
			.maybeSingle();
		if (projRow) {
			branding.brandColor = projRow.brand_color ?? null;
			branding.logoUrl = projRow.logo_url ?? null;
		}
	} catch (err) {
		console.error('branding project lookup failed:', err);
	}

	let currentPlan = userRecord?.plan ?? null;
	let subscription = null;

	// Billing is optional here: if Stripe is not configured, skip the lookup and
	// leave `subscription` null rather than failing the whole settings page.
	if (userRecord?.stripe_customer_id && env.STRIPE_SECRET_KEY) {
		try {
			const stripe = new Stripe(env.STRIPE_SECRET_KEY);
			const subs = await stripe.subscriptions.list({
				customer: userRecord.stripe_customer_id,
				limit: 1
			});
			if (subs.data.length > 0) {
				subscription = subs.data[0];
				currentPlan =
					subscription.metadata?.plan ??
					planKeyFromPriceId(subscription.items.data[0]?.price?.id) ??
					currentPlan;
			}
		} catch (err) {
			console.error('Stripe subscription lookup failed:', err);
		}
	}

	// Connect state: whether the studio can accept client payments yet.
	// Best-effort — a lookup failure leaves the card in the unconnected state
	// rather than failing the whole settings page.
	let connectState = { onboarded: false, accountId: null };
	try {
		const row = await getConnectState(getAdminClient(), user.email);
		if (row) {
			connectState = {
				onboarded: row.stripe_connect_onboarded === true,
				accountId: row.stripe_connect_account_id
			};
		}
	} catch (err) {
		console.error('connect state lookup failed:', err);
	}

	// Usage: active clients (distinct client emails across the agency's
	// projects) and vault storage used. Best-effort — a failure leaves the
	// usage section empty rather than failing the whole settings page.
	let usage = { clients: 0, storageBytes: 0 };
	try {
		const admin = getAdminClient();
		const { data: projects } = await admin
			.from('projects')
			.select('id, client_email')
			.eq('agency_id', user.id);
		const emails = new Set(
			(projects ?? [])
				.map((p) => (p.client_email || '').toLowerCase().trim())
				.filter(Boolean)
		);
		let storageBytes = 0;
		const projectIds = (projects ?? []).map((p) => p.id);
		if (projectIds.length > 0) {
			// soft-delete: intentional — trashed files still occupy storage bytes
			// until permanent delete, so they count toward usage.
			const { data: files } = await admin
				.from('project_files')
				.select('file_size')
				.in('project_id', projectIds);
			for (const f of files ?? []) storageBytes += f.file_size ?? 0;
		}
		usage = { clients: emails.size, storageBytes };
	} catch (err) {
		console.error('settings usage lookup failed:', err);
	}

	const planDef = currentPlan ? PLANS[currentPlan] : null;
	const membership = {
		planKey: currentPlan,
		planName: planDef?.name ?? null,
		planPrice: planDef?.price ?? null,
		clientLimit: planDef?.clientLimit ?? null,
		takeRateBps: takeRateBpsForAgency({
			is_founding: userRecord?.is_founding,
			founding_take_rate_bps: userRecord?.founding_take_rate_bps,
			plan: currentPlan
		}),
		isFounding: userRecord?.is_founding === true,
		subscriptionStatus: userRecord?.subscription_status ?? 'none',
		billingPeriodEnd: subscription?.current_period_end
			? new Date(subscription.current_period_end * 1000).toISOString()
			: null,
		cancelAtPeriodEnd: subscription?.cancel_at_period_end ?? false
	};

	return {
		user,
		role,
		plans: PLANS,
		planOrder: PLAN_ORDER,
		currentPlan,
		membership,
		usage,
		connectState,
		branding,
		profile: { avatarUrl, isUpload: avatarIsUpload },
		subscription: subscription
			? {
					id: subscription.id,
					status: subscription.status,
					current_period_end: subscription.current_period_end,
					cancel_at_period_end: subscription.cancel_at_period_end
				}
			: null
	};
};

/** @type {import('./$types').Actions} */
export const actions = {
	updateBranding: async ({ request, locals }) => {
		const role = await getUserRole(locals.supabase, locals.user);
		requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);
		const formData = await request.formData();
		const studioName = (formData.get('agency_name') || '').toString().trim() || null;
		// The color TEXT field is authoritative: a color picker always
		// submits a value, so only the text field can express "cleared".
		// Empty text (or empty logo URL) clears the value on every project.
		const brandColor = (formData.get('brand_color_text') || '').toString().trim() || null;
		const logoUrl = (formData.get('logo_url') || '').toString().trim() || null;
		if (studioName && studioName.length > 120) {
			return fail(400, { error: 'Studio name too long (120 characters max).' });
		}
		if (brandColor && !/^#[0-9A-Fa-f]{6}$/.test(brandColor)) {
			return fail(400, { error: 'Invalid brand color format — use #RRGGBB, or empty to clear.' });
		}
		if (logoUrl && logoUrl.length > 500) {
			return fail(400, { error: 'Logo URL too long.' });
		}
		if (logoUrl && !/^https:\/\//i.test(logoUrl)) {
			return fail(400, { error: 'Logo URL must start with https://' });
		}
		const admin = getAdminClient();
		// Read the current name first so a later failure can roll the
		// branding save back instead of leaving a half-saved state.
		const { data: before } = await admin
			.from('users')
			.select('studio_name')
			.eq('id', locals.user.id)
			.maybeSingle();
		// Studio name is studio-wide. Color + logo apply to every project so
		// the whole client base rebrands at once; per-project overrides stay
		// in each workspace's settings.
		const { error: nameErr } = await admin
			.from('users')
			.update({ studio_name: studioName })
			.eq('id', locals.user.id);
		if (nameErr) {
			if (/studio_name/i.test(nameErr.message)) {
				return fail(500, { error: 'Studio names need migration 011 applied first.' });
			}
			return fail(500, { error: nameErr.message });
		}
		// Explicit nulls: clearing a field wipes it on every project. The
		// fields are always present in this form, so the update always runs.
		// Archived projects are read-only history — leave their branding
		// alone. is_archived may not exist pre-migration-016, and a
		// missing-column filter would 500 the whole save, so resolve the
		// live project ids tolerantly instead of filtering in the update.
		let liveIds = null; // null = is_archived unknown (pre-016); fall back to unfiltered
		const { data: idRows, error: idErr } = await admin
			.from('projects')
			.select('id, is_archived')
			.eq('agency_id', locals.user.id);
		if (!idErr && idRows) liveIds = idRows.filter((r) => !r.is_archived).map((r) => r.id);
		let projErr = null;
		if (liveIds && liveIds.length === 0) {
			// Every project is archived — nothing to rebrand; the name save stands.
		} else {
			let q = admin.from('projects').update({ brand_color: brandColor, logo_url: logoUrl });
			q = liveIds ? q.in('id', liveIds) : q.eq('agency_id', locals.user.id);
			({ error: projErr } = await q);
		}
		if (projErr) {
			// Best-effort rollback of the name change: report honestly
			// either way, never claim success on a half-saved brand.
			// N4 edge: if the pre-read failed (before is undefined) we do
			// NOT guess — writing null would wipe a name we never saw.
			if (!before) {
				console.error('updateBranding: project update failed and the prior name was never read; skipping rollback.');
				return fail(500, {
					error: 'Branding partially saved (studio name updated, project colors/logos not). Please retry.'
				});
			}
			const { error: revertErr } = await admin
				.from('users')
				.update({ studio_name: before.studio_name ?? null })
				.eq('id', locals.user.id);
			if (revertErr) {
				console.error('updateBranding rollback failed:', revertErr);
				return fail(500, {
					error: 'Branding partially saved (studio name updated, project colors/logos not). Please retry.'
				});
			}
			return fail(500, { error: 'Could not save branding — nothing was changed.' });
		}
		return { success: true, message: 'Branding updated successfully!' };
	},

	updateWhiteLabel: async ({ request, locals }) => {
		const role = await getUserRole(locals.supabase, locals.user);
		requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);
		const admin = getAdminClient();
		const { data: planRow } = await admin
			.from('users')
			.select('plan')
			.eq('id', locals.user.id)
			.maybeSingle();
		if (planRow?.plan !== 'whitelabel' && role !== ROLE_ADMIN) {
			return fail(403, { error: 'Removing Mise branding is a White-Label plan feature.' });
		}
		const formData = await request.formData();
		const hide = formData.get('remove_mise_branding') === 'on';
		const { error } = await admin
			.from('users')
			.update({ hide_mise_branding: hide })
			.eq('id', locals.user.id);
		if (error) {
			if (/hide_mise_branding/i.test(error.message)) {
				return fail(500, { error: 'White-label settings need migration 011 applied first.' });
			}
			return fail(500, { error: error.message });
		}
		return { success: true, message: 'White-label settings updated!' };
	},

	// Profile photo: validated image bytes only (magic-byte sniffed, never
	// trusting the browser's MIME type or the file extension). Stored at
	// avatars/<uid>/avatar with upsert so re-uploads replace the old photo.
	// SVG/HTML are rejected outright — they can carry scripts.
	uploadAvatar: async ({ request, locals }) => {
		const role = await getUserRole(locals.supabase, locals.user);
		requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);
		const formData = await request.formData();
		const file = formData.get('avatar');
		if (!file || typeof file === 'string' || file.size === 0) {
			return fail(400, { error: 'Choose a photo to upload.' });
		}
		const MAX_BYTES = 2 * 1024 * 1024;
		if (file.size > MAX_BYTES) {
			return fail(400, { error: 'Photo must be 2 MB or smaller.' });
		}
		const bytes = new Uint8Array(await file.arrayBuffer());
		const { contentType } = sniffContent(bytes.buffer);
		if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(contentType)) {
			return fail(400, { error: 'Upload a PNG, JPEG, GIF, or WebP photo.' });
		}
		const admin = getAdminClient();
		const objectPath = `${locals.user.id}/avatar`;
		const { error: upErr } = await admin.storage
			.from(AVATAR_BUCKET)
			.upload(objectPath, bytes, { contentType, upsert: true });
		if (upErr) {
			return fail(500, { error: `Photo upload failed: ${upErr.message}` });
		}
		// Cache-buster so a replaced photo shows up immediately everywhere.
		const supabaseUrl = serverEnv().env.PUBLIC_SUPABASE_URL;
		const publicUrl =
			`${supabaseUrl}/storage/v1/object/public/${AVATAR_BUCKET}/${objectPath}` +
			`?t=${Date.now()}`;
		const { error: dbErr } = await admin
			.from('users')
			.update({ avatar_url: publicUrl })
			.eq('id', locals.user.id);
		if (dbErr) {
			if (/avatar_url/i.test(dbErr.message)) {
				return fail(500, { error: 'Profile photos need migration 017 applied first.' });
			}
			return fail(500, { error: dbErr.message });
		}
		return { success: true, message: 'Profile photo updated.' };
	},

	removeAvatar: async ({ locals }) => {
		const role = await getUserRole(locals.supabase, locals.user);
		requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);
		const admin = getAdminClient();
		const prefix = `${locals.user.id}/`;
		const { data: listed } = await admin.storage.from(AVATAR_BUCKET).list(prefix);
		const paths = (listed ?? []).map((o) => `${prefix}${o.name}`);
		if (paths.length > 0) {
			const { error: delErr } = await admin.storage.from(AVATAR_BUCKET).remove(paths);
			if (delErr) return fail(500, { error: `Could not remove photo: ${delErr.message}` });
		}
		const { error: dbErr } = await admin
			.from('users')
			.update({ avatar_url: null })
			.eq('id', locals.user.id);
		if (dbErr) {
			if (/avatar_url/i.test(dbErr.message)) {
				return fail(500, { error: 'Profile photos need migration 017 applied first.' });
			}
			return fail(500, { error: dbErr.message });
		}
		return { success: true, message: 'Profile photo removed.' };
	},

	updatePreferences: async ({ request, locals }) => {
		const role = await getUserRole(locals.supabase, locals.user);
		requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);
		const formData = await request.formData();
		const lightbox = formData.get('enable_media_lightbox') === 'on';
		const { error } = await getAdminClient()
			.from('users')
			.update({ pref_media_lightbox: lightbox })
			.eq('id', locals.user.id);
		if (error) {
			if (/pref_media_lightbox/i.test(error.message)) {
				return fail(500, { error: 'Preferences need migration 011 applied first.' });
			}
			return fail(500, { error: error.message });
		}
		return { success: true, message: 'Preferences saved.' };
	},

	subscribe: async ({ request, locals, url }) => {
		const { env } = serverEnv();
		const user = locals.user;
		const role = await getUserRole(locals.supabase, user);
		requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);

		const formData = await request.formData();
		const planKey = (formData.get('plan') || '').toString();
		if (!PLANS[planKey]) return fail(400, { error: 'Choose a valid plan.' });

		const priceId = env[PLAN_PRICE_ENV[planKey]];
		if (!priceId) {
			console.error(`Missing ${PLAN_PRICE_ENV[planKey]} env var`);
			return fail(500, { error: 'Billing is not configured for this plan yet.' });
		}

		// Constructed inside the action (not at module scope) so a missing
		// or invalid key fails here with a friendly message instead of
		// crashing the whole route at import time.
		if (!env.STRIPE_SECRET_KEY) {
			console.error('Subscribe: missing STRIPE_SECRET_KEY env var');
			return fail(500, { error: 'Billing is not configured yet.' });
		}
		const stripe = new Stripe(env.STRIPE_SECRET_KEY);

		try {
			const { data: userRecord } = await locals.supabase
				.from('users')
				.select('stripe_customer_id')
				.eq('email', user.email)
				.single();

			let customerId = userRecord?.stripe_customer_id;
			if (!customerId) {
				const customer = await stripe.customers.create({ email: user.email });
				customerId = customer.id;
				await locals.supabase
					.from('users')
					.upsert({ email: user.email, stripe_customer_id: customerId }, { onConflict: 'email' });
			}

			const session = await stripe.checkout.sessions.create({
				customer: customerId,
				mode: 'subscription',
				line_items: [{ price: priceId, quantity: 1 }],
				success_url: `${url.origin}/settings?success=true`,
				cancel_url: `${url.origin}/settings?canceled=true`,
				metadata: { plan: planKey, email: user.email },
				subscription_data: { metadata: { plan: planKey, email: user.email } }
			});

			throw redirect(303, session.url);
		} catch (err) {
			if (err && typeof err === 'object' && 'status' in err && err.status === 303) throw err;
			console.error('Subscribe error:', err);
			return fail(500, { error: 'Failed to create checkout session.' });
		}
	},

	customerPortal: async ({ locals, url }) => {
		const { env } = serverEnv();
		const user = locals.user;
		const role = await getUserRole(locals.supabase, user);
		requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);

		// Constructed inside the action (not at module scope) so a missing
		// or invalid key fails here with a friendly message instead of
		// crashing the whole route at import time.
		if (!env.STRIPE_SECRET_KEY) {
			console.error('Portal: missing STRIPE_SECRET_KEY env var');
			return fail(500, { error: 'Billing is not configured yet.' });
		}
		const stripe = new Stripe(env.STRIPE_SECRET_KEY);

		try {
			const { data: userRecord } = await locals.supabase
				.from('users')
				.select('stripe_customer_id')
				.eq('email', user.email)
				.single();

			let customerId = userRecord?.stripe_customer_id;
			if (!customerId) {
				const customers = await stripe.customers.list({ email: user.email, limit: 1 });
				if (customers.data.length > 0) {
					customerId = customers.data[0].id;
					await locals.supabase
						.from('users')
						.upsert({ email: user.email, stripe_customer_id: customerId }, { onConflict: 'email' });
				}
			}

			if (!customerId) return fail(400, { error: 'No Stripe customer found.' });

			const session = await stripe.billingPortal.sessions.create({
				customer: customerId,
				return_url: `${url.origin}/settings`
			});
			throw redirect(303, session.url);
		} catch (err) {
			if (err && typeof err === 'object' && 'status' in err && err.status === 303) throw err;
			console.error('Portal error:', err);
			return fail(500, { error: 'Failed to launch billing portal.' });
		}
	},

	// Self-service plan change: Solo <-> Studio <-> White-Label on the live
	// Stripe subscription. Proration is handled by Stripe
	// (create_prorations): upgrades charge the difference immediately,
	// downgrades credit the next invoice. The customer.subscription.updated
	// webhook re-confirms the plan from subscription metadata, so the
	// immediate DB write below is an optimistic fast-path, not the
	// source of truth.
	changePlan: async ({ request, locals }) => {
		const { env } = serverEnv();
		const user = locals.user;
		const role = await getUserRole(locals.supabase, user);
		requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);

		const formData = await request.formData();
		const requestedPlan = (formData.get('plan') || '').toString();

		const { data: userRecord } = await locals.supabase
			.from('users')
			.select('stripe_customer_id, plan')
			.eq('email', user.email)
			.single();

		const customerId = userRecord?.stripe_customer_id;
		if (!customerId) return fail(400, { error: 'No billing customer found.', planChange: true });

		const validation = validatePlanChange({
			currentPlan: userRecord?.plan ?? null,
			requestedPlan,
			env
		});
		if (!validation.ok) return fail(400, { error: validation.error, planChange: true });

		if (!env.STRIPE_SECRET_KEY) {
			console.error('changePlan: missing STRIPE_SECRET_KEY env var');
			return fail(500, { error: 'Billing is not configured yet.', planChange: true });
		}
		const stripe = new Stripe(env.STRIPE_SECRET_KEY);

		let subscription = null;
		try {
			const subs = await stripe.subscriptions.list({ customer: customerId, limit: 1 });
			subscription = subs.data[0] ?? null;
		} catch (err) {
			console.error('changePlan: subscription lookup failed:', err);
			return fail(500, { error: 'Could not reach the billing provider. Try again.', planChange: true });
		}

		const built = buildPlanUpdateParams({
			subscription,
			priceId: validation.priceId,
			planKey: validation.planKey
		});
		if (!built.ok) return fail(400, { error: built.error, planChange: true });

		try {
			await stripe.subscriptions.update(subscription.id, built.params);
		} catch (err) {
			console.error('changePlan: Stripe update failed:', err);
			return fail(500, {
				error: 'The plan change failed at the billing provider. No charge was made.',
				planChange: true
			});
		}

		// Optimistic plan write: the webhook confirms it moments later from
		// subscription metadata. plan is not client-writable (see grants.js),
		// so this must go through the admin client.
		const { error: dbErr } = await getAdminClient()
			.from('users')
			.update({ plan: validation.planKey })
			.eq('id', user.id);
		if (dbErr) {
			console.error('changePlan: plan write failed, webhook will sync:', dbErr);
		}

		return {
			success: true,
			planChange: true,
			message: planChangeMessage(validation.planKey, validation.direction)
		};
	},

	// Self-service account deletion → soft-delete. The row stays (so all
	// invoices, retainers, and project history remain for the admin) and
	// the login gate in hooks.server.js locks the account out. Blocked
	// while a billable subscription is live — deletion must never
	// silently keep charging someone who can no longer log in to cancel.
	deleteAccount: async ({ request, locals }) => {
		const user = locals.user;
		if (!user) throw redirect(303, '/login');
		const formData = await request.formData();
		const confirmEmail = (formData.get('confirm_email') || '').toString().trim().toLowerCase();
		if (!confirmEmail || confirmEmail !== (user.email || '').toLowerCase()) {
			return fail(400, { error: 'Type your account email exactly to confirm deletion.', deleteAccount: true });
		}
		const admin = getAdminClient();
		const { data: record } = await admin
			.from('users')
			.select('subscription_status, role')
			.eq('id', user.id)
			.maybeSingle();
		const refusal = canSelfDelete({ subscriptionStatus: record?.subscription_status });
		if (refusal) {
			return fail(400, { error: refusal, deleteAccount: true });
		}
		// Last-admin guard: deleting the only active admin would orphan the
		// admin panel with no one left to restore accounts.
		if (record?.role === 'admin') {
			const { count: otherAdmins, error: countError } = await admin
				.from('users')
				.select('id', { count: 'exact', head: true })
				.eq('role', 'admin')
				.is('deleted_at', null)
				.neq('id', user.id);
			if (countError) {
				console.error('last-admin check failed:', countError.message);
				return fail(500, { error: 'Could not verify admin coverage. Try again.', deleteAccount: true });
			}
			if ((otherAdmins ?? 0) === 0) {
				return fail(400, {
					error: 'You are the only admin. Promote another admin first — otherwise no one could manage accounts afterward.',
					deleteAccount: true
				});
			}
		}
		try {
			await softDeleteUser(admin, user.id);
		} catch (err) {
			const message = err instanceof Error ? err.message : 'Could not delete account.';
			return fail(400, { error: message, deleteAccount: true });
		}
		try {
			await locals.supabase.auth.signOut();
		} catch (signOutError) {
			console.error('post-delete sign-out failed:', signOutError);
		}
		throw redirect(303, '/login?error=account-deleted');
	}
};
