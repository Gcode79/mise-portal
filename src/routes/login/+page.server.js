// src/routes/login/+page.server.js
import { fail, redirect } from '@sveltejs/kit';

/** @type {import('./$types').Actions} */
export const actions = {
	login: async ({ request, url, locals }) => {
		try {
			const formData = await request.formData();
			const email = formData.get('email');

			if (!email || typeof email !== 'string') {
				return fail(400, { error: 'Email is required', email });
			}

			// shouldCreateUser:false — OTP codes only go to confirmed accounts.
			// New users get a clear error routing them to signup instead of a
			// confusing confirmation link. emailRedirectTo keeps any link-type
			// email on this deployment's origin (preview vs production), so
			// preview users are never bounced to the production site.
			const { error } = await locals.supabase.auth.signInWithOtp({
				email: email,
				options: {
					shouldCreateUser: false,
					emailRedirectTo: `${url.origin}/auth/callback`
				}
			});

			if (error) {
				console.error('Supabase OTP error:', JSON.stringify(error));
				return fail(400, {
					error: 'No confirmed account found for this email. If you signed up already, check your inbox for the confirmation link — otherwise create your account first.',
					email
				});
			}

			return { success: true, message: 'Check your email for the 6-digit code.', email, requireOtp: true };
		} catch (err) {
			return fail(500, { error: err?.message || 'Internal server error', rawError: err?.message || 'Internal server error', stack: err?.stack || '' });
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
				console.error('Supabase verify error:', JSON.stringify(error));
				return fail(500, { error: error?.message || 'Invalid or expired code. Please try again.', rawError: error?.message || 'Invalid or expired code.', stack: JSON.stringify(error) });
			}

			return { success: true, session: data };
		} catch (err) {
			return fail(500, { error: err?.message || 'Internal server error', rawError: err?.message || 'Internal server error', stack: err?.stack || '' });
		}
	},

	googleAuth: async ({ url, locals: { supabase } }) => {
		const { data, error } = await supabase.auth.signInWithOAuth({
			provider: 'google',
			options: {
				redirectTo: `${url.origin}/auth/callback`
			}
		});

		if (data?.url) {
			throw redirect(303, data.url);
		}

		return { error: 'Failed to initialize Google login.' };
	}
};
