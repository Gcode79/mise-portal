import { errorText } from '../../lib/log.js';
import { fail, redirect, error } from '@sveltejs/kit';
import Stripe from 'stripe';
import { getStripe } from '$lib/stripeMode.js';
import { serverEnv } from '$lib/serverEnv.js';
import { PLANS, PLAN_ORDER, PLAN_PRICE_ENV } from '$lib/pricing.js';
import { resolveSubscriptionPlan, subscriptionComped } from '$lib/stripePlans.js';
import { shapeBillingInvoices, shapePaymentMethod, defaultPaymentMethodRef } from '$lib/billingDocs.js';
import { platformStripe } from '$lib/connect.js';
import { balanceByCurrency, summarizePayouts, payoutScheduleLabel } from '$lib/payouts.js';
import { formatCents as formatMoneyCents } from '$lib/planChange.js';
import { createSubscribeCheckoutSession } from '$lib/subscribeSession.js';
import { supportSessionDurationLabel, isSessionLive } from '$lib/supportAccess.js';
import { validatePlanChange, assertSubscriptionChangeable, pendingScheduleId, subscriptionPeriodEnd, formatBillingDate, buildImmediateUpdateParams, buildDowngradeScheduleParams, downgradeMetadata, planChangeMessage, PRORATION_EXPLAINER } from '$lib/planChange.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY, ROLE_CLIENT } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { applyPendingGrants } from '$lib/grants.js';
import { softDeleteUser, canSelfDelete } from '$lib/accountDeletion.js';
import { getConnectState } from '$lib/connect.js';
import { takeRateBpsForAgency, FOUNDING_TAKE_RATE_BPS, foundingPillLabel } from '$lib/billing.js';
import { readAvatar } from '$lib/avatar.js';
import { isFeatureEnabled, FLAG_DRIVE_IMPORT, FLAG_GMAIL_SEND, FLAG_QUICKBOOKS_SYNC, FLAG_ZAPIER_API } from '$lib/features.js';
import { getConnection, GMAIL_TABLE } from '$lib/googleDrive.js';
import { getQboConnection } from '$lib/quickbooks.js';

// Public storage bucket for studio profile photos (see migration 017).
const AVATAR_BUCKET = 'avatars';

// Expired-session threading (Premium V2 B3): every bounce to /login
// from this route carries the destination, so re-authentication lands
// the user back on Settings (login's safeNext validates the path).
const LOGIN_NEXT = '/login?next=%2Fsettings';

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ locals, platform, url }) => {
	const { env } = serverEnv();
	const user = locals.user;
	if (!user) throw redirect(303, LOGIN_NEXT);

	// The studio's local timezone for Billing-panel dates (W3-2 walk
	// Finding 2, 2026-10-31): Cloudflare carries the visitor's IANA
	// zone on the request. Anywhere else (local dev, tests) it is
	// absent and billing dates stay on the UTC pin.
	const billingTimeZone = platform?.cf?.timezone ?? 'UTC';

	// Promote brand-new agencies whose grant is waiting (paid before first login).
	try {
		await applyPendingGrants(getAdminClient(), user);
	} catch (e) {
		console.error('grant apply failed:', errorText(e));
	}

	const role = await getUserRole(locals.supabase, user);
	// Role-specific settings: clients get their own experience at
	// /settings/client (profile, notifications, payment methods). Studio
	// settings stay agency/admin only.
	if (role === ROLE_CLIENT) {
		throw redirect(303, '/settings/client');
	}
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Workspace settings are for agency accounts.');

	// PERF-1: every read below is independent (user row by email, branding
	// rows, Connect state, usage, the four integration statuses, the
	// mirror flag) — launch them all now; the sequential code below
	// awaits the pre-launched promises in its original order, so error
	// handling and composition are unchanged while the round-trips
	// overlap instead of stacking.
	const userRecordP = locals.supabase
		.from('users')
		.select('subscription_status, stripe_customer_id, plan, is_founding, founding_take_rate_bps, take_rate_bps')
		.eq('id', user.id)
		.single();
	const brandP = getAdminClient()
		.from('users')
		.select('studio_name, hide_mise_branding, pref_media_lightbox, avatar_url')
		.eq('id', user.id)
		.maybeSingle();
	const projP = getAdminClient()
		.from('projects')
		.select('brand_color, logo_url')
		.eq('agency_id', user.id)
		.order('created_at', { ascending: false })
		.limit(1)
		.maybeSingle();
	const connectP = getConnectState(getAdminClient(), user.id);
	const driveTask = (async () => {
			if (!(await isFeatureEnabled(FLAG_DRIVE_IMPORT))) return { enabled: false, connected: false };
			const { env } = serverEnv();
			const configured = !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
			if (!configured) return { enabled: true, connected: false, configured: false };
			const conn = await getConnection(getAdminClient(), user.id);
			return {
				enabled: true,
				configured: true,
				connected: !!conn,
				email: conn?.google_account_email ?? null,
				name: conn?.google_account_name ?? null
			};
	})();
	const gmailTask = (async () => {
			if (!(await isFeatureEnabled(FLAG_GMAIL_SEND))) return { enabled: false, connected: false };
			const { env } = serverEnv();
			const configured = !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
			if (!configured) return { enabled: true, connected: false, configured: false };
			const conn = await getConnection(getAdminClient(), user.id, GMAIL_TABLE);
			return {
				enabled: true,
				configured: true,
				connected: !!conn,
				email: conn?.google_account_email ?? null,
				name: conn?.google_account_name ?? null
			};
	})();
	const quickbooksTask = (async () => {
			if (!(await isFeatureEnabled(FLAG_QUICKBOOKS_SYNC))) return { enabled: false, connected: false };
			const { env } = serverEnv();
			const configured = !!(env.INTUIT_CLIENT_ID && env.INTUIT_CLIENT_SECRET);
			if (!configured) return { enabled: true, connected: false, configured: false };
			const conn = await getQboConnection(getAdminClient(), user.id);
			return {
				enabled: true,
				configured: true,
				connected: !!conn,
				companyName: conn?.company_name ?? null,
				environment: conn?.environment ?? null
			};
	})();
	const zapierTask = (async () => {
			if (!(await isFeatureEnabled(FLAG_ZAPIER_API))) return { enabled: false, connected: false };
			const admin = getAdminClient();
			const { data: conn } = await admin
				.from('zapier_connections')
				.select('scopes, studio_email, created_at, revoked_at')
				.eq('agency_id', user.id)
				.maybeSingle();
			// Zapier supplies client_id on connect; settings needs one to offer a
			// direct "Connect" link before the app is published.
			const { data: client } = await admin
				.from('zapier_clients')
				.select('client_id, display_name')
				.eq('active', true)
				.limit(1)
				.maybeSingle();
			return {
				enabled: true,
				connected: !!conn && !conn.revoked_at,
				revoked: !!conn?.revoked_at,
				scopes: conn?.scopes ?? null,
				connectedAt: conn?.created_at ?? null,
				clientId: client?.client_id ?? null,
				clientName: client?.display_name ?? null
			};
	})();

	const { data: userRecord } = await userRecordP;

	// Studio identity for the branding section. Best-effort: before migration
	// 011 is applied these columns do not exist, so a failed select leaves
	// the form empty rather than failing the page.
	let branding = { studioName: '', hideMiseBranding: false, mediaLightbox: true, brandColor: null, logoUrl: null };
	let avatarUrl = null;
	let avatarIsUpload = false;
	try {
		const { data: brandRow, error: brandErr } = await brandP;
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
		console.error('branding lookup failed:', errorText(err));
	}

	// Current studio-wide brand color/logo for the form's initial values.
	// updateBranding applies these to every project at once, so any project
	// carries the current values. Best-effort: a failed read leaves the
	// form on its defaults rather than failing the page.
	try {
		const { data: projRow } = await projP;
		if (projRow) {
			branding.brandColor = projRow.brand_color ?? null;
			branding.logoUrl = projRow.logo_url ?? null;
		}
	} catch (err) {
		console.error('branding project lookup failed:', errorText(err));
	}

	/** @type {string | null} */
	let currentPlan = userRecord?.plan ?? null;
	/** @type {any} */ let subscription = null;

	const subscriptionTask = (async () => {
		// Billing is optional here: if Stripe is not configured, skip the lookup and
		// leave `subscription` null rather than failing the whole settings page.
		if (userRecord?.stripe_customer_id && env.STRIPE_SECRET_KEY) {
			try {
				const stripe = getStripe();
				const subs = await stripe.subscriptions.list({
					customer: userRecord.stripe_customer_id,
					limit: 10,
					// Current API responses carry subscription discounts as
					// unexpanded ids; without the expansion the coupon
					// objects never arrive and comp detection reads "no
					// discount" on a fully comped subscription (W3-2 walk
					// Finding 3, 2026-10-31).
					expand: ['data.discounts']
				});
				if (subs.data.length > 0) {
					// Bind to the LIVE subscription: the newest record can be
					// a canceled leftover shadowing the active one.
					subscription =
						subs.data.find((s) => s.status === 'active' || s.status === 'trialing') ??
						subs.data[0];
					// The shared resolver (the webhook's own rule): the ACTIVE
					// PRICE is the source of truth, metadata.plan only as a
					// fallback, the local users.plan row last. This page used
					// to re-implement the lookup inline — metadata first, and
					// the price helper called WITHOUT env, so the price path
					// never matched and a stale local row won (W1-3: a
					// White-Label subscription displayed as Studio $49).
					currentPlan = resolveSubscriptionPlan(subscription, env) ?? currentPlan;
				}
			} catch (err) {
				console.error('Stripe subscription lookup failed:', errorText(err));
			}
		}
	})();

	// Billing documents (Wave 3 item 2): the studio's Mise-issued
	// invoices + the payment method on file, for the Billing panel.
	// Fail-soft like the subscription lookup: nulls mean unavailable,
	// never a fabricated record.
	//
	// The payment method resolves DEFAULT-FIRST (W3-2 walk Finding 1,
	// 2026-10-31): the customer's invoice-settings default, then the
	// subscription's own default, each retrieved directly by id. The
	// card list is only the fallback — the walk caught the list
	// reading empty while a default Visa sat attached on the record,
	// and the panel printed a false "No payment method on file".
	/** @type {{ invoices: any[] | null, paymentMethod: any | null }} */
	let billingDocs = { invoices: null, paymentMethod: null };
	const billingDocsTask = (async () => {
		if (userRecord?.stripe_customer_id && env.STRIPE_SECRET_KEY) {
			try {
				const stripe = getStripe();
				const [invRes, custRes] = await Promise.allSettled([
					stripe.invoices.list({ customer: userRecord.stripe_customer_id, limit: 5 }),
					stripe.customers.retrieve(userRecord.stripe_customer_id)
				]);
				/** @type {any} */
				let pm = null;
				/** @param {any} ref a default-PM reference: id string or expanded object */
				const resolvePmRef = async (ref) => {
					if (!ref) return null;
					if (typeof ref === 'object') return ref;
					try {
						return await stripe.paymentMethods.retrieve(ref);
					} catch {
						return null;
					}
				};
				pm = await resolvePmRef(defaultPaymentMethodRef(custRes.status === 'fulfilled' ? custRes.value : null));
				if (!pm) {
					// The subscription's own default is the second source.
					await subscriptionTask;
					pm = await resolvePmRef(defaultPaymentMethodRef(null, subscription));
				}
				if (!pm) {
					try {
						const list = await stripe.paymentMethods.list({ customer: userRecord.stripe_customer_id, type: 'card', limit: 1 });
						pm = (list.data ?? [])[0] ?? null;
					} catch {
						pm = null;
					}
				}
				billingDocs = {
					invoices: invRes.status === 'fulfilled' ? shapeBillingInvoices(invRes.value.data ?? [], billingTimeZone) : null,
					paymentMethod: shapePaymentMethod(pm)
				};
			} catch (err) {
				console.error('billing docs lookup failed:', errorText(err));
			}
		}
	})();

	// Connect state: whether the studio can accept client payments yet.
	// Best-effort — a lookup failure leaves the card in the unconnected state
	// rather than failing the whole settings page.
	let connectState = { onboarded: false, accountId: null };
	try {
		const row = await connectP;
		if (row) {
			connectState = {
				onboarded: row.stripe_connect_onboarded === true,
				accountId: row.stripe_connect_account_id
			};
		}
	} catch (err) {
		console.error('connect state lookup failed:', errorText(err));
	}

	// Payout summary (Wave 3 item 2): the studio's Connect money for
	// the Payouts panel — the same reads the /payouts page makes,
	// shaped by the same pure module. Fail-soft null: the panel says
	// the record lives on the Payouts page rather than printing a
	// fabricated zero.
	/** @type {any} */
	let payoutSummary = null;
	const payoutSummaryTask = (async () => {
		if (connectState.onboarded && connectState.accountId) {
			try {
				const stripe = platformStripe();
				const opts = { stripeAccount: connectState.accountId };
				const account = await stripe.accounts.retrieve(connectState.accountId);
				const [balanceRes, payoutsRes] = await Promise.allSettled([
					stripe.balance.retrieve({}, opts),
					stripe.payouts.list({ limit: 50 }, opts)
				]);
				if (balanceRes.status === 'fulfilled' && payoutsRes.status === 'fulfilled') {
					const balances = balanceByCurrency(balanceRes.value);
					const sum = summarizePayouts(payoutsRes.value.data ?? []);
					payoutSummary = {
						balances: balances.map((b) => ({
							currency: b.currency,
							availableLabel: formatMoneyCents(b.availableCents),
							pendingLabel: formatMoneyCents(b.pendingCents)
						})),
						inFlightLabel: formatMoneyCents(sum.inFlightCents),
						nextArrivalLabel: sum.nextArrival ? formatBillingDate(Date.parse(sum.nextArrival) / 1000) : null,
						paidTotalLabel: formatMoneyCents(sum.paidTotalCents),
						hasPaid: sum.paidTotalCents > 0,
						scheduleLabel: payoutScheduleLabel(account)
					};
				}
			} catch (err) {
				console.error('payout summary lookup failed:', errorText(err));
			}
		}
	})();

	// Usage: active clients (distinct client emails across the agency's
	// projects) and vault storage used. Best-effort — a failure leaves the
	// usage section empty rather than failing the whole settings page.
	/** @type {{ clients: number, storageBytes: number }} */ let usage = { clients: 0, storageBytes: 0 };
	const usageTask = (async () => {
		usage = { clients: 0, storageBytes: 0 };
		try {
			const admin = getAdminClient();
			const { data: projects } = await admin
				.from('projects')
				.select('id, client_email')
				.eq('agency_id', user.id);
			const emails = new Set(
				(projects ?? [])
					.map(/** @param {{ client_email: any }} p */ (p) => (p.client_email || '').toLowerCase().trim())
					.filter(Boolean)
			);
			let storageBytes = 0;
			const projectIds = (projects ?? []).map(/** @param {{ id: any }} p */ (p) => p.id);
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
			console.error('settings usage lookup failed:', errorText(err));
		}
	})();

	await Promise.all([subscriptionTask, usageTask, driveTask, gmailTask, quickbooksTask, zapierTask, billingDocsTask, payoutSummaryTask]);
	const drive = await driveTask;
	const gmail = await gmailTask;
	const quickbooks = await quickbooksTask;
	const zapier = await zapierTask;

	const planDef = currentPlan ? PLANS[/** @type {keyof typeof PLANS} */ (currentPlan)] : null;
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
		comped: subscriptionComped(subscription),
		// What the studio actually owes on this plan, beside the face
		// price (W3-2 walk Finding 3, 2026-10-31): a fully comped
		// subscription owes $0.00, and the panel says so in figures —
		// not only in the comp note below.
		amountDueLabel: subscriptionComped(subscription) ? '$0.00' : null,
		billingTimeZone,
		subscriptionStatus: userRecord?.subscription_status ?? 'none',
		billingPeriodEnd: (() => {
			const end = subscriptionPeriodEnd(subscription);
			return end ? new Date(end * 1000).toISOString() : null;
		})(),
		cancelAtPeriodEnd: subscription?.cancel_at_period_end ?? false,
		// A downgrade scheduled for period end (subscription metadata
		// pending_plan). Shown on the card so the user sees what's coming.
		pendingPlan: subscription?.metadata?.pending_plan || null
	};

	// Support access (Ruling 2): the studio's opt-in toggle state + their
	// Support Access Log. support_sessions is service_role-only; the read
	// is scoped to this studio's id, so a studio only ever sees its own
	// sessions. Best-effort like the usage block — a failure leaves the
	// panel at its defaults rather than failing Settings.
	/** @type {{ allowed: boolean, sessions: Array<{ startedAt: string, reason: string, duration: string, live: boolean }> }} */
	let supportAccess = { allowed: false, sessions: [] };
	try {
		const admin = getAdminClient();
		const { data: me } = await admin.from('users').select('allow_support_access').eq('id', user.id).maybeSingle();
		const { data: sess } = await admin
			.from('support_sessions')
			.select('started_at, reason, expires_at, ended_at')
			.eq('agency_id', user.id)
			.order('started_at', { ascending: false })
			.limit(50);
		supportAccess = {
			allowed: me?.allow_support_access === true,
			sessions: (sess ?? []).map(
				/** @param {{ started_at: string, reason: string, expires_at: string, ended_at: string | null }} s */
				(s) => ({
					startedAt: s.started_at,
					reason: s.reason,
					duration: supportSessionDurationLabel(s),
					live: isSessionLive(s)
				})
			)
		};
	} catch (e) {
		console.error('support access load failed:', errorText(e));
	}


	return {
		user,
		role,
		// Stripe Checkout return (Premium V2 B3 — fixes the dead banners):
		// the subscribe action returns to /settings?success=true or
		// ?canceled=true. The flag only tells the page WHICH return
		// happened; the success banner's wording derives from the live
		// subscription state (PendingConfirm polls it), never the flag.
		checkoutReturn: url.searchParams.get('success') === 'true' ? 'success' : url.searchParams.get('canceled') === 'true' ? 'canceled' : null,
		plans: PLANS,
		planOrder: PLAN_ORDER,
		drive,
		// Gmail sending status. Same posture as Drive: only the account email is
		// ever rendered; the tokens behind it never leave the server.
		gmail,
		// QuickBooks connection status. Realm id and tokens stay server-side;
		// only the company name and environment are safe to render.
		quickbooks,
		// Zapier connection status. Only the studio email and scopes are safe to
		// render; the bearer token is hashed at rest and never leaves the server.
		zapier,
		// Which plans can actually be selected in the change-plan panel.
		// White-Label is waitlist-only (product decision 2026-09-30) and
		// never selectable here, even if its price env var exists.
		planAvailable: {
			solo: !!env.STRIPE_PRICE_SOLO,
			studio: !!env.STRIPE_PRICE_STUDIO,
			whitelabel: false
		},
		prorationExplainer: PRORATION_EXPLAINER,
		currentPlan,
		membership,
		billingDocs,
		payoutSummary,
		// The Billing badge's founding figure: the founding LOCK
		// rate, carried as its own field because it is a founding-
		// STATUS marker, not the effective fee. Since Joshua's
		// 2026-11-01 ruling the effective rate (membership
		// .takeRateBps, the platform's one rate root) is tier-first —
		// a founding White-Label studio's fee is 2% while its badge
		// still reads the founding 3%. Two facts, two fields, no
		// bleed in either direction.
		foundingTakeRateBps: userRecord?.is_founding ? (userRecord?.founding_take_rate_bps ?? FOUNDING_TAKE_RATE_BPS) : null,
		// Wave 3 Item 3 (Ruling 3): the header pill label, from the
		// same row and the same founding figure as the badge below.
		foundingPillLabel: foundingPillLabel(userRecord),
		supportAccess,
		usage,
		connectState,
		branding,
		profile: { avatarUrl, isUpload: avatarIsUpload },
		subscription: subscription
			? {
					id: subscription.id,
					status: subscription.status,
					current_period_end: subscriptionPeriodEnd(subscription),
					cancel_at_period_end: subscription.cancel_at_period_end
				}
			: null
	};
};

/**
 * @typedef {object} PlanChangeValidation
 * @property {true} ok
 * @property {string} planKey
 * @property {string} priceId
 * @property {'upgrade' | 'downgrade'} direction
 * @property {any} delta
 */
/**
 * @typedef {{ ok: false, error: string } | PlanChangeValidation} PlanValidationResult
 */
/**
 * @typedef {{ ok: false, error: string } | { ok: true, item: any, currentPriceId: string }} ChangeableResult
 */
/**
 * @typedef {object} PlanChangeContextOk
 * @property {true} ok
 * @property {Record<string, string | undefined>} env
 * @property {NonNullable<App.Locals['user']>} user
 * @property {any} stripe
 * @property {string} customerId
 * @property {string | null} currentPlanKey
 * @property {PlanChangeValidation} validation
 * @property {any} subscription
 * @property {any} item
 * @property {string} currentPriceId
 */
/**
 * @typedef {object} PlanChangeContextErr
 * @property {false} ok
 * @property {any} response
 */
/**
 * @param {App.Locals} locals
 * @param {string} requestedPlan
 * @returns {Promise<PlanChangeContextOk | PlanChangeContextErr>}
 */
async function getPlanChangeContext(locals, requestedPlan) {
	const { env } = serverEnv();
	const user = /** @type {NonNullable<App.Locals['user']>} */ (locals.user);
	const role = await getUserRole(locals.supabase, user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);

	const { data: userRecord } = await locals.supabase
		.from('users')
		.select('stripe_customer_id, plan')
		.eq('id', user.id)
		.single();

	const customerId = userRecord?.stripe_customer_id;
	if (!customerId) {
		return { ok: false, response: fail(400, { error: 'No billing customer found.', planChange: true }) };
	}

	const validation = /** @type {PlanValidationResult} */ (validatePlanChange({
		currentPlan: userRecord?.plan ?? null,
		requestedPlan,
		env
	}));
	if (!validation.ok) {
		return { ok: false, response: fail(400, { error: validation.error, planChange: true }) };
	}

	if (!env.STRIPE_SECRET_KEY) {
		console.error('planChange: missing STRIPE_SECRET_KEY env var');
		return { ok: false, response: fail(500, { error: 'Billing is not configured yet.', planChange: true }) };
	}
	const stripe = getStripe();

	/** @type {any} */ let subscription = null;
	try {
		const subs = await stripe.subscriptions.list({ customer: customerId, limit: 1 });
		subscription = subs.data[0] ?? null;
	} catch (err) {
		console.error('planChange: subscription lookup failed:', errorText(err));
		return { ok: false, response: fail(500, { error: 'Could not reach the billing provider. Try again.', planChange: true }) };
	}

	const changeable = /** @type {ChangeableResult} */ (assertSubscriptionChangeable({ subscription, priceId: validation.priceId }));
	if (!changeable.ok) {
		return { ok: false, response: fail(400, { error: changeable.error, planChange: true }) };
	}

	return {
		ok: true,
		env,
		user,
		stripe,
		customerId,
		currentPlanKey: userRecord?.plan ?? null,
		validation,
		subscription,
		item: changeable.item,
		currentPriceId: changeable.currentPriceId
	};
}

// Step 1 of the plan change: show the exact billing effect BEFORE
// anything is charged. Upgrades get a real Stripe proration preview
// ("Due today: $X"); downgrades show the date the new plan starts.

/** @type {import('./$types').Actions} */
export const actions = {
	updateSupportAccess: async ({ request, locals }) => {
		if (!locals.user) throw redirect(303, LOGIN_NEXT);
		const role = await getUserRole(locals.supabase, locals.user);
		requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);
		const formData = await request.formData();
		const allowed = formData.get('allow_support_access') === 'on';
		const admin = getAdminClient();
		const { error } = await admin
			.from('users')
			.update({ allow_support_access: allowed })
			.eq('id', locals.user.id);
		if (error) {
			console.error('support access toggle failed:', errorText(error));
			return fail(500, { error: 'Could not save the support access setting.', supportAccess: true });
		}
		return { supportAccessSaved: true };
	},

	updateBranding: async ({ request, locals }) => {
		if (!locals.user) throw redirect(303, LOGIN_NEXT);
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
			console.error('studio name save failed:', errorText(nameErr));
			return fail(500, { error: 'Could not save the studio name. Please try again.' });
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
		if (!idErr && idRows) liveIds = idRows.filter(/** @param {{ is_archived: any }} r */ (r) => !r.is_archived).map(/** @param {{ id: any }} r */ (r) => r.id);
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
				console.error('updateBranding rollback failed:', errorText(revertErr));
				return fail(500, {
					error: 'Branding partially saved (studio name updated, project colors/logos not). Please retry.'
				});
			}
			return fail(500, { error: 'Could not save branding — nothing was changed.' });
		}
		return { success: true, message: 'Branding updated successfully!' };
	},

	updateWhiteLabel: async ({ request, locals }) => {
		if (!locals.user) throw redirect(303, LOGIN_NEXT);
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
			console.error('white-label settings save failed:', errorText(error));
			return fail(500, { error: 'Could not save white-label settings. Please try again.' });
		}
		return { success: true, message: 'White-label settings updated!' };
	},

	// Profile photo: validated image bytes only (magic-byte sniffed, never
	// trusting the browser's MIME type or the file extension). Stored at
	// avatars/<uid>/avatar with upsert so re-uploads replace the old photo.
	// SVG/HTML are rejected outright — they can carry scripts.
	uploadAvatar: async ({ request, locals }) => {
		if (!locals.user) throw redirect(303, LOGIN_NEXT);
		const role = await getUserRole(locals.supabase, locals.user);
		requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);
		const formData = await request.formData();
		const file = formData.get('avatar');
		if (!file || typeof file === 'string' || file.size === 0) {
			return fail(400, { error: 'Choose a photo to upload.' });
		}
		let avatar;
		try { avatar = await readAvatar(file); }
		catch (err) { return fail(400, { error: err instanceof Error ? err.message : 'Could not read photo.' }); }
		const { bytes, contentType } = avatar;
		const admin = getAdminClient();
		const objectPath = `${locals.user.id}/avatar`;
		const { error: upErr } = await admin.storage
			.from(AVATAR_BUCKET)
			.upload(objectPath, bytes, { contentType, upsert: true });
		if (upErr) {
			console.error('avatar upload failed:', errorText(upErr));
			return fail(500, { error: 'Photo upload failed. Please try again.' });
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
			console.error('avatar save failed:', errorText(dbErr));
			return fail(500, { error: 'Could not save the profile photo. Please try again.' });
		}
		return { success: true, message: 'Profile photo updated.' };
	},

	removeAvatar: async ({ locals }) => {
		if (!locals.user) throw redirect(303, LOGIN_NEXT);
		const role = await getUserRole(locals.supabase, locals.user);
		requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);
		const admin = getAdminClient();
		const prefix = `${locals.user.id}/`;
		const { data: listed } = await admin.storage.from(AVATAR_BUCKET).list(prefix);
		const paths = (listed ?? []).map(/** @param {{ name: string }} o */ (o) => `${prefix}${o.name}`);
		if (paths.length > 0) {
			const { error: delErr } = await admin.storage.from(AVATAR_BUCKET).remove(paths);
			if (delErr) { console.error('avatar removal failed:', errorText(delErr)); return fail(500, { error: 'Could not remove photo. Please try again.' }); }
		}
		const { error: dbErr } = await admin
			.from('users')
			.update({ avatar_url: null })
			.eq('id', locals.user.id);
		if (dbErr) {
			if (/avatar_url/i.test(dbErr.message)) {
				return fail(500, { error: 'Profile photos need migration 017 applied first.' });
			}
			console.error('avatar removal save failed:', errorText(dbErr));
			return fail(500, { error: 'Could not remove the profile photo. Please try again.' });
		}
		return { success: true, message: 'Profile photo removed.' };
	},

	updatePreferences: async ({ request, locals }) => {
		if (!locals.user) throw redirect(303, LOGIN_NEXT);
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
			console.error('preferences save failed:', errorText(error));
			return fail(500, { error: 'Could not save preferences. Please try again.' });
		}
		return { success: true, message: 'Preferences saved.' };
	},

	subscribe: async ({ request, locals, url }) => {
		if (!locals.user) throw redirect(303, LOGIN_NEXT);
		const { env } = serverEnv();
		const user = locals.user;
		const role = await getUserRole(locals.supabase, user);
		requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY]);

		const formData = await request.formData();
		const planKey = (formData.get('plan') || '').toString();
		if (!PLANS[/** @type {keyof typeof PLANS} */ (planKey)]) return fail(400, { subscribe: true, error: 'Choose a valid plan.' });

		const priceId = env[PLAN_PRICE_ENV[/** @type {keyof typeof PLAN_PRICE_ENV} */ (planKey)]];
		if (!priceId) {
			console.error(`Missing ${PLAN_PRICE_ENV[/** @type {keyof typeof PLAN_PRICE_ENV} */ (planKey)]} env var`);
			return fail(500, { subscribe: true, error: 'Billing is not configured for this plan yet.' });
		}

		// Constructed inside the action (not at module scope) so a missing
		// or invalid key fails here with a friendly message instead of
		// crashing the whole route at import time.
		if (!env.STRIPE_SECRET_KEY) {
			console.error('Subscribe: missing STRIPE_SECRET_KEY env var');
			return fail(500, { subscribe: true, error: 'Billing is not configured yet.' });
		}
		const stripe = getStripe();

		try {
			const { data: userRecord } = await locals.supabase
				.from('users')
				.select('stripe_customer_id')
				.eq('id', user.id)
				.single();

			let customerId = userRecord?.stripe_customer_id;
			// LINKAGE CONTAINMENT (2026-11-15): automatic first-binding is
			// suspended. An account with no stored binding cannot create-and-
			// bind a customer here; first bindings are made only through the
			// documented admin verification process.
			if (!customerId) {
				return fail(400, { subscribe: true, error: 'Billing is not linked to your account yet. Contact support so we can verify and link your purchase.' });
			}

			// Idempotency (Premium V2 B3): session creation lives in
			// $lib/subscribeSession.js with the deterministic house key
			// (subscribe-<userId>-<priceId>) — a repeat submit inside
			// Stripe's window replays THIS session instead of minting
			// an orphan.
			const session = await createSubscribeCheckoutSession(stripe, {
				customerId,
				userId: user.id,
				email: /** @type {string} */ (user.email),
				planKey,
				priceId,
				origin: url.origin
			});

			throw redirect(303, /** @type {string} */ (session.url));
		} catch (err) {
			if (err && typeof err === 'object' && 'status' in err && err.status === 303) throw err;
			// Same posture as invoices.js: a concurrent request is using
			// this idempotency key right now — never mint another session
			// blindly; the in-flight one will redirect when it lands.
			if ((/** @type {any} */ (err))?.code === 'idempotency_key_in_use') {
				return fail(409, { subscribe: true, error: 'Your checkout is already being prepared — give it a moment, then continue.' });
			}
			console.error('Subscribe error:', errorText(err));
			return fail(500, { subscribe: true, error: 'Failed to create checkout session.' });
		}
	},

	customerPortal: async ({ locals, url }) => {
		if (!locals.user) throw redirect(303, LOGIN_NEXT);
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
		const stripe = getStripe();

		try {
			const { data: userRecord } = await locals.supabase
				.from('users')
				.select('stripe_customer_id')
				.eq('id', user.id)
				.single();

			let customerId = userRecord?.stripe_customer_id;

			// LINKAGE CONTAINMENT (2026-11-15): the portal resolves ONLY the
			// account's stored binding. An email-selected customer must never
			// be used for portal creation or written back as a binding, and a
			// stale binding is an admin-verification matter — it is never
			// healed from an email lookup.
			if (customerId) {
				try {
					await stripe.customers.retrieve(customerId);
				} catch {
					customerId = null; // Stale — fail safe below; no email fallback.
				}
			}

			if (!customerId) return fail(400, { error: 'No Stripe customer found for this account.', planChange: true });

			const session = await stripe.billingPortal.sessions.create({
				customer: customerId,
				return_url: `${url.origin}/settings`
			});
			throw redirect(303, session.url);
		} catch (err) {
			if (err && typeof err === 'object' && 'status' in err && err.status === 303) throw err;
			console.error('Portal error:', errorText(err));
			const stripeMsg = /** @type {any} */ (err)?.message;
			return fail(500, {
				error: stripeMsg
					? `Billing portal error: ${stripeMsg}`
					: 'Failed to launch billing portal. Check that the customer portal is enabled in your Stripe Dashboard.',
				planChange: true
			});
		}
	},

	// Shared loader for the plan-change actions: validates the requested plan
	// and fetches the live Stripe subscription. Returns { ok: true, ...ctx }
	// or { ok: false, response } where response is a fail() payload.
	previewPlanChange: async ({ request, locals }) => {
		if (!locals.user) throw redirect(303, LOGIN_NEXT);
		const formData = await request.formData();
		const requestedPlan = (formData.get('plan') || '').toString();
		const ctx = await getPlanChangeContext(locals, requestedPlan);
		if (!ctx.ok) return ctx.response;
		const { validation, subscription, stripe, customerId, item } = ctx;

		const currentPlanName = (ctx.currentPlanKey && PLANS[/** @type {keyof typeof PLANS} */ (ctx.currentPlanKey)]?.name) ?? 'Current';
		const planName = PLANS[/** @type {keyof typeof PLANS} */ (validation.planKey)].name;

		if (validation.direction === 'upgrade' || subscription.status === 'trialing') {
			let preview;
			try {
				preview = await stripe.invoices.createPreview({
					customer: customerId,
					subscription: subscription.id,
					subscription_details: {
						items: [{ id: item.id, price: validation.priceId }],
						proration_behavior: subscription.status === 'trialing' ? 'create_prorations' : 'always_invoice',
						proration_date: Math.floor(Date.now() / 1000)
					}
				});
			} catch (err) {
				console.error('previewPlanChange: proration preview failed:', errorText(err));
				return fail(500, { error: 'Could not preview the billing effect. Try again.', planChange: true });
			}
			return {
				planPreview: {
					planKey: validation.planKey,
					planName,
					currentPlanName,
					direction: 'upgrade',
					trialing: subscription.status === 'trialing',
					dueTodayCents: preview.amount_due ?? 0
				}
			};
		}

		const downgradePeriodEnd = subscriptionPeriodEnd(subscription);
		const startsOn = formatBillingDate(downgradePeriodEnd);
		if (!startsOn) {
			return fail(400, { error: 'Could not read your billing period — try again.', planChange: true });
		}
		return {
			planPreview: {
				planKey: validation.planKey,
				planName,
				currentPlanName,
				direction: 'downgrade',
				startsOn
			}
		};
	},

	// Step 2 of the plan change: execute after the user reviewed the
	// preview. Upgrades apply immediately and charge today — a declined
	// card throws (payment_behavior 'error_if_incomplete') and the plan
	// does NOT change. Downgrades are scheduled at the next billing date
	// via a subscription schedule; users.plan flips only when the new
	// phase starts, through the customer.subscription.updated webhook.
	changePlan: async ({ request, locals }) => {
		if (!locals.user) throw redirect(303, LOGIN_NEXT);
		const formData = await request.formData();
		const requestedPlan = (formData.get('plan') || '').toString();
		const ctx = await getPlanChangeContext(locals, requestedPlan);
		if (!ctx.ok) return ctx.response;
		const { validation, subscription, stripe, customerId, item, currentPriceId, currentPlanKey } = ctx;

		// A pending scheduled change (e.g. a downgrade waiting for period
		// end) is released first so the new choice supersedes it cleanly.
		// The markers are cleared proactively: a release-triggered
		// subscription.updated must not flip the plan transiently.
		const pendingId = pendingScheduleId(subscription);
		if (pendingId) {
			try {
				await stripe.subscriptionSchedules.release(pendingId);
			} catch (err) {
				console.error('changePlan: pending schedule release failed (proceeding):', /** @type {any} */ (err)?.message ?? err);
			}
			try {
				await stripe.subscriptions.update(subscription.id, {
					metadata: { ...(subscription.metadata ?? {}), pending_plan: '', pending_schedule: '' }
				});
			} catch (err) {
				console.error('changePlan: pending marker clear failed (proceeding):', /** @type {any} */ (err)?.message ?? err);
			}
		}

		const currentPlanName = (currentPlanKey && PLANS[/** @type {keyof typeof PLANS} */ (currentPlanKey)]?.name) ?? 'Current';
		const immediate = validation.direction === 'upgrade' || subscription.status === 'trialing';

		if (immediate) {
			const { params, idempotencyKey } = /** @type {{ params: any, idempotencyKey: string }} */ (buildImmediateUpdateParams({
				subscription,
				item,
				priceId: validation.priceId,
				planKey: validation.planKey,
				direction: validation.direction
			}));
			try {
				await stripe.subscriptions.update(subscription.id, params, { idempotencyKey });
			} catch (err) {
				console.error('changePlan: Stripe update failed:', /** @type {any} */ (err)?.message ?? err);
				const cardProblem = /** @type {any} */ (err)?.type === 'StripeCardError';
				return fail(cardProblem ? 402 : 500, {
					error: cardProblem
						? 'Your card could not be charged — update your payment method in Manage billing, then try again. Your plan has not changed.'
						: 'The plan change failed at the billing provider. No charge was made.',
					planChange: true
				});
			}

			// Optimistic plan write: the webhook confirms it moments later
			// from subscription metadata. plan is not client-writable (see
			// grants.js), so this must go through the admin client.
			const { error: dbErr } = await getAdminClient()
				.from('users')
				.update({ plan: validation.planKey })
				.eq('id', ctx.user.id);
			if (dbErr) {
				console.error('changePlan: plan write failed, webhook will sync:', errorText(dbErr));
			}

			return {
				success: true,
				planChange: true,
				message: planChangeMessage(validation.planKey, 'upgrade', {
					trialing: subscription.status === 'trialing'
				})
			};
		}

		// Scheduled downgrade at period end.
		const built = /** @type {{ ok: boolean, error?: string, scheduleParams?: any }} */ (buildDowngradeScheduleParams({
			customerId,
			currentPriceId,
			priceId: validation.priceId,
			planKey: validation.planKey,
			periodEnd: subscriptionPeriodEnd(subscription)
		}));
		if (!built.ok) return fail(400, { error: built.error, planChange: true });

		let schedule;
		try {
			schedule = await stripe.subscriptionSchedules.create(built.scheduleParams);
		} catch (err) {
			console.error('changePlan: schedule creation failed:', /** @type {any} */ (err)?.message ?? err);
			return fail(500, { error: 'The plan change failed at the billing provider. Nothing was scheduled.', planChange: true });
		}

		// Mark the subscription so the webhook resolves the plan from the
		// ACTIVE price while the schedule is pending (metadata.plan stays
		// on the current plan — entitlements don't change until period end).
		try {
			await stripe.subscriptions.update(subscription.id, {
				metadata: downgradeMetadata({
					subscription,
					planKey: validation.planKey,
					currentPlanKey,
					scheduleId: schedule.id
				})
			});
		} catch (err) {
			console.error('changePlan: pending-plan marker failed (schedule still valid):', /** @type {any} */ (err)?.message ?? err);
		}

		// No users.plan write here: the webhook flips it when the new phase starts.
		// periodEnd was validated by buildDowngradeScheduleParams above, so the
		// helper is guaranteed non-null here.
		const startsOn = formatBillingDate(subscriptionPeriodEnd(subscription));
		return {
			success: true,
			planChange: true,
			message: planChangeMessage(validation.planKey, 'downgrade', { startsOn, currentName: currentPlanName })
		};
	},

	// Self-service account deletion → soft-delete. The row stays (so all
	// invoices, retainers, and project history remain for the admin) and
	// the login gate in hooks.server.js locks the account out. Blocked
	// while a billable subscription is live — deletion must never
	// silently keep charging someone who can no longer log in to cancel.
	deleteAccount: async ({ request, locals }) => {
		if (!locals.user) throw redirect(303, LOGIN_NEXT);
		const user = locals.user;
		if (!user) throw redirect(303, LOGIN_NEXT);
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
			console.error('post-delete sign-out failed:', errorText(signOutError));
		}
		throw redirect(303, '/login?error=account-deleted');
	}
};
