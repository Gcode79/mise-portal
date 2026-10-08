// POST /api/gmail/test
// Sends one real email through the studio's connected Gmail so they can prove
// it arrives from their own address before trusting it with client mail.
//
// Recipient is the STUDIO'S OWN connected mailbox — this endpoint will not send
// to an arbitrary address, so it cannot be used as an open relay.
import { error, json } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { getUserRole, requireRoles, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { isFeatureEnabled, FLAG_GMAIL_SEND } from '$lib/features.js';
import { ensureAccessToken, getConnection, GMAIL_TABLE } from '$lib/googleDrive.js';
import { sendViaGmail } from '$lib/gmail.js';

/** @type {import('./$types').RequestHandler} */
export const POST = async ({ locals }) => {
	if (!locals.user) throw error(401, 'Not signed in.');
	if (!(await isFeatureEnabled(FLAG_GMAIL_SEND))) {
		throw error(404, 'Gmail sending is not available.');
	}

	const role = await getUserRole(locals.supabase, locals.user);
	requireRoles(role, [ROLE_ADMIN, ROLE_AGENCY], 'Gmail sending is for studio accounts.');

	const { env } = serverEnv();
	if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
		throw error(503, 'Google is not configured on this deployment.');
	}

	const admin = getAdminClient();
	const conn = await getConnection(admin, locals.user.id, GMAIL_TABLE);
	if (!conn?.google_account_email) {
		throw error(409, 'Connect Gmail first.');
	}

	const accessToken = await ensureAccessToken(
		admin,
		locals.user.id,
		{ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
		GMAIL_TABLE
	);

	try {
		await sendViaGmail(accessToken, {
			// To the studio's own address only — never an arbitrary recipient.
			to: conn.google_account_email,
			subject: 'Mise — Gmail sending is connected',
			body:
				`This message was sent through your own Gmail via Mise.\n\n` +
				`If it arrived in this mailbox, client emails — invoices, payment ` +
				`notices, vault releases — will now come from this address.\n\n` +
				`Disconnect any time from Settings.`,
			from: conn.google_account_email,
			fromName: conn.google_account_name || conn.google_account_email,
			replyTo: conn.google_account_email
		});
	} catch (e) {
		console.error('gmail test send failed:', /** @type {any} */ (e)?.message);
		throw error(502, 'Gmail rejected the test email. Check the connection and try again.');
	}

	return json({ ok: true, sentTo: conn.google_account_email });
};