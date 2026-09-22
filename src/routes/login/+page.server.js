// src/routes/login/+page.server.js
import { fail, redirect } from '@sveltejs/kit';

/** @type {import('./$types').Actions} */
export const actions = {
	login: async ({ request, locals }) => {
		try {
			const formData = await request.formData();
			const email = formData.get('email');

			if (!email || typeof email !== 'string') {
				return fail(400, { error: 'Email is required', email });
			}

			const { error } = await locals.supabase.auth.signInWithOtp({
				email: email,
				options: {
					shouldCreateUser: true
				}
			});

			if (error) {
				console.error('Supabase OTP error:', JSON.stringify(error));
				return fail(500, { error: error?.message || 'Failed to send code.', rawError: error?.message || 'Failed to send code.', stack: JSON.stringify(error) });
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
