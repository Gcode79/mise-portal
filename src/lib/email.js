// src/lib/email.js
// Resend helper, moved verbatim out of dashboard/[id]/+page.server.js so the
// vault can reuse it instead of adding a second mail path.
import { serverEnv } from './serverEnv.js';

/** @param {string} to @param {string} subject @param {string} text @param {string} [fromName] */
export const sendEmail = async (to, subject, text, fromName = 'Mise Portal') => {
	// Resolved per-request: `$env/dynamic/private` compiles to an empty object.
	const { env } = serverEnv();
	const apiKey = env.RESEND_API_KEY;
	if (!apiKey || !to) {
		console.log('Skipping email: Missing API key or recipient');
		return;
	}

	await fetch('https://api.resend.com/emails', {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${apiKey}`,
			'Content-Type': 'application/json'
		},
		body: JSON.stringify({
			// White-label: the studio's name is the sender; the sending
			// domain stays auth@miseportal.com until custom domains exist.
			from: `${fromName} <auth@miseportal.com>`,
			to: to,
			subject: subject,
			text: text
		})
	}).catch((err) => console.error('Resend fetch error:', err));
};
