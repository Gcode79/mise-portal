// src/routes/auth/callback/+server.js
import { errorText } from '../../../lib/log.js';
import { redirect } from '@sveltejs/kit';

/**
 * OAuth / magic-link completion.
 *
 * DIAGNOSIS (buyer-path QA, 2026-09-28): clicking a Supabase sign-in link
 * confirmed the address but produced no session, bouncing to
 * /login?error=invalid-oauth. Evidence: auth.users.email_confirmed_at was set
 * while auth.users.last_sign_in_at stayed null.
 *
 * CAUSE: this route can only read the query string. A Cloudflare Worker never
 * receives the URL fragment, so when Supabase completes a link with implicit-
 * flow tokens (`#access_token=...&refresh_token=...`) there is nothing to
 * exchange here — `code` is null, so the exchange is skipped entirely. The
 * email still gets confirmed by Supabase's own verify endpoint, which is
 * exactly the "confirmed but never signed in" signature we observed.
 *
 * The PKCE path (`?code=`) IS handled below and does work — that is the path
 * the 6-digit code form uses, and it is what makes sign-in succeed today.
 * When `code` is present but redemption fails, the usual cause is a missing
 * `code_verifier` cookie, which happens when the link is opened in a different
 * browser or after cookies were cleared. The two cases are reported
 * separately so the login page can give an actionable message instead of a
 * silent bounce.
 *
 * NOT FIXED HERE: making the link path establish a session server-side needs
 * PKCE enabled for the project (Dashboard → Authentication → Providers → Email
 * → "Use PKCE", or set the auth flow type to pkce). With implicit flow the
 * tokens live in the fragment and are unreachable from a Worker by design.
 * That is a Supabase project setting, deliberately not changed by this commit.
 */
export const GET = async ({ url, locals: { supabase } }) => {
    const code = url.searchParams.get('code');
    // Re-validate: the redirect sink must only ever send same-origin paths.
    // Single leading slash, never // or /\ (browsers normalize backslashes).
    const rawNext = url.searchParams.get('next');
    const next = rawNext && /^\/[^/\\]/.test(rawNext) ? rawNext : '/dashboard';
    const flowId = url.searchParams.get('sb_flow_id') ?? undefined;

    // Supabase reports its own failures here (otp_expired, access_denied, ...).
    const upstreamError = url.searchParams.get('error_code') ?? url.searchParams.get('error');

    if (code) {
        const { error } = await supabase.auth.exchangeCodeForSession(code, { flowId });
        if (!error) {
            throw redirect(303, next);
        }
        console.error('OAuth exchange failed:', errorText(error));
        // A code arrived but would not redeem — almost always a missing
        // code_verifier cookie from opening the link in another browser.
        throw redirect(303, '/login?error=link-failed&reason=exchange');
    }

    if (upstreamError) {
        throw redirect(303, `/login?error=link-failed&reason=${encodeURIComponent(upstreamError)}`);
    }

    // No code and no upstream error: the link completed in implicit flow and
    // the tokens are sitting in the fragment, which never reaches a Worker.
    throw redirect(303, '/login?error=link-failed&reason=no-code');
};
