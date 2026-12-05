// src/routes/login/+page.server.js
import { logAuthDiagnostic } from '$lib/authDiag.js';
import { fail, redirect } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { resolveContextBrand } from '$lib/loginBrand.js';

/**
 * Post-login destination. Same-origin paths only — never an absolute URL
 * (open-redirect guard). Accepts `redirect` as an alias because the invite
 * flow links /login?redirect=... — without this, invited clients signed in
 * and were never returned to accept their invite.
 * @param {URL} url
 * @returns {string | null}
 */
function safeNext(url) {
	const raw = url.searchParams.get('next') ?? url.searchParams.get('redirect');
	// Single leading slash, never // or /\ (browsers normalize backslashes).
	// Mirrors the sink validation in auth/callback/+server.js.
	return raw && /^\/[^/\\]/.test(raw) ? raw : null;
}

/** @type {import('./$types').Actions} */
/** @type {import('./$types').PageServerLoad} */
export const load = async ({ url, locals }) => {
	// Post-login destination, threaded through from the auth guard (?next=).
	const next = safeNext(url);
	// White-label: a verified custom domain brands the sign-in page with the
	// studio's name instead of Mise. Canonical hosts get the default brand.
	const tenant = /** @type {{ studio_name?: string | null } | null} */ (locals.tenant);
	let brandName = tenant?.studio_name || null;
	let brandLogoUrl = null;
	// Audit M-5: no custom domain (the common case) — carry the studio's
	// identity through the journey context instead: an invite token or a
	// /project/<id> next resolves to the owning studio, and a White-Label
	// studio's client meets the STUDIO's name/mark at the wall, not Mise.
	if (!brandName && next) {
		const ctx = await resolveContextBrand(getAdminClient(), next);
		brandName = ctx.brandName;
		brandLogoUrl = ctx.brandLogoUrl;
	}
	// hooks.server.js bounces soft-deleted accounts here after destroying
	// their session — explain why they landed on the login page.
	if (url.searchParams.get('error') === 'account-suspended') {
		return {
			linkError: 'This studio account is suspended. Contact support@miseportal.com if you think this was a mistake.',
			next,
			brandName,
			brandLogoUrl
		};
	}
	if (url.searchParams.get('error') === 'account-deleted') {
		return {
			linkError: 'This account has been deleted. Contact support@miseportal.com if this was a mistake.',
			next,
			brandName,
			brandLogoUrl
		};
	}
	// /auth/callback lands here when a sign-in link could not complete. Without
	// this the user saw a bare /login?error=... with no explanation and no next
	// step. See the diagnosis in auth/callback/+server.js.
	if (url.searchParams.get('error') !== 'link-failed') return { linkError: null, next, brandName, brandLogoUrl };

	const reason = url.searchParams.get('reason');
	const RETRY = 'Request a new code below and enter it on this page.';

	/** @type {Record<string, string>} */
	const messages = {
		exchange:
			'That sign-in link was opened in a different browser, or after cookies were cleared, so it could not complete. ' + RETRY,
		'no-code': 'That sign-in link could not complete. ' + RETRY,
		otp_expired: 'That sign-in link has expired. ' + RETRY,
		access_denied: 'That sign-in link was rejected. ' + RETRY
	};

	return { linkError: (reason && messages[reason]) ?? 'That sign-in link could not complete. ' + RETRY, next, brandName, brandLogoUrl };
};

export const actions = {
	login: async ({ request, url, locals }) => {
		try {
			const formData = await request.formData();
			const email = formData.get('email');

			if (!email || typeof email !== 'string') {
				return fail(400, { error: 'Email is required.', email });
			}

			// shouldCreateUser:false — this action is for existing accounts only.
			// New users use the createAccount action below, which sends the
			// signup OTP instead. emailRedirectTo keeps any link-type email on
			// this deployment's origin (preview vs production), so preview
			// users are never bounced to the production site. The validated
			// ?next= rides along so the callback can return the user to their
			// deep link (e.g. an invoice) after the link sign-in.
			const next = safeNext(url);
			const { error } = await locals.supabase.auth.signInWithOtp({
				email: email,
				options: {
					shouldCreateUser: false,
					emailRedirectTo: `${url.origin}/auth/callback${next ? `?next=${encodeURIComponent(next)}` : ''}`
				}
			});

			if (error) {
				console.error('Supabase OTP error:', JSON.stringify(error));
				return fail(400, {
					error: 'No account found for this email. If you already signed up, check your inbox for the code — otherwise use "Create account" below.',
					email
				});
			}

			return { success: true, message: 'Check your email — click the sign-in link or enter the 6-digit code.', email, requireOtp: true };
		} catch (err) {
			console.error('Login action failed:', err);
			return fail(500, { error: 'Something went wrong. Please try again.' });
		}
	},

	// Self-serve account creation. This is the missing link for buyers who
	// paid (Payment Link or /signup checkout) but never had an account: the
	// webhook parks their agency grant by email, and the dashboard load
	// applies it on first login via applyPendingGrants(). Without this
	// action, a non-Google buyer had no way in at all.
	createAccount: async ({ request, url, locals }) => {
		try {
			const formData = await request.formData();
			const rawEmail = formData.get('email');

			if (!rawEmail || typeof rawEmail !== 'string') {
				return fail(400, { error: 'Email is required.' });
			}
			const email = rawEmail.trim().toLowerCase();
			if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
				return fail(400, { error: 'Enter a valid email address.', email });
			}

			const next = safeNext(url);
			const { error } = await locals.supabase.auth.signInWithOtp({
				email,
				options: {
					shouldCreateUser: true,
					emailRedirectTo: `${url.origin}/auth/callback${next ? `?next=${encodeURIComponent(next)}` : ''}`
				}
			});

			if (error) {
				console.error('Supabase signup OTP error:', JSON.stringify(error));
				return fail(400, { error: 'Could not create your account. Please try again.', email });
			}

			// NOTE: Supabase's "Confirm signup" email template sends a link
			// only — no 6-digit code (unlike the sign-in magic-link template).
			// Don't promise a code the email doesn't contain. If the template
			// is later updated to include {{ .Token }}, the ?/verify action
			// already falls back to type:'signup' and the code card can return.
			return { success: true, signupLinkSent: true, email, message: 'Account created — check your email and click the confirmation link to verify and sign in.' };
		} catch (err) {
			console.error('CreateAccount action failed:', err);
			return fail(500, { error: 'Something went wrong. Please try again.' });
		}
	},

	verify: async ({ request, locals }) => {
		try {
			const formData = await request.formData();
			const email = formData.get('email');
			const token = formData.get('token');

			if (!email || typeof email !== 'string' || !token || typeof token !== 'string') {
				return fail(400, { error: 'Email and 6-digit code are required' });
			}

			let { data, error } = await locals.supabase.auth.verifyOtp({
				email: email,
				token: token,
				type: 'email'
			});

			if (error) {
				const retry = await locals.supabase.auth.verifyOtp({
					email: email,
					token: token,
					type: 'signup'
				});
				data = retry.data;
				error = retry.error;
			}

			if (error) {
				// R2: diagnose by provider code only — the raw error object
				// can carry request context and is never logged whole.
				logAuthDiagnostic('otp_verify_failed', { code: error?.code });
				return fail(400, { error: 'Invalid or expired code. Please try again.' });
			}

			// R3 (auth-hardening 2026-12-03): a verify response without a
			// session is NOT a success — the flow must not report success
			// (or establish a half-session the client then bounces off).
			if (!data?.session) {
				logAuthDiagnostic('otp_session_missing', { code: 'no_session' });
				return fail(400, { error: 'Invalid or expired code. Please try again.' });
			}

			return { success: true, session: data };
		} catch (err) {
			console.error('Verify action failed:', err);
			return fail(500, { error: 'Something went wrong. Please try again.' });
		}
	},

	googleAuth: async ({ url, locals: { supabase } }) => {
		// The validated ?next= rides along so the callback can return the
		// user to their deep link after the OAuth round-trip.
		const next = safeNext(url);
		const { data, error } = await supabase.auth.signInWithOAuth({
			provider: 'google',
			options: {
				redirectTo: `${url.origin}/auth/callback${next ? `?next=${encodeURIComponent(next)}` : ''}`
			}
		});

		if (data?.url) {
			throw redirect(303, data.url);
		}

		return { error: 'Failed to initialize Google login.' };
	}
};
