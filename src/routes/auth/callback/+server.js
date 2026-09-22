// src/routes/auth/callback/+server.js
import { redirect } from '@sveltejs/kit';

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ url, locals: { supabase }, cookies }) => {
    const code = url.searchParams.get('code');
    const next = url.searchParams.get('next') ?? '/dashboard';
    const flowId = url.searchParams.get('sb_flow_id') ?? undefined;

    if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code, { flowId });
        if (!error) {
            throw redirect(303, `/${next.replace(/^\/+/, '')}`);
        }
        console.error('OAuth exchange failed:', error);
    }

    throw redirect(303, '/login?error=invalid-oauth');
};
