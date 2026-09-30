// src/lib/cron.js
//
// Shared guard for scheduled sweep endpoints. Every cron route must refuse
// to run without a configured CRON_SECRET and reject wrong Bearer values
// with a constant-time compare.

/**
 * Constant-time string compare for the Bearer <redacted>
 * @param {string} a @param {string} b
 */
function safeEqual(a, b) {
	if (typeof a !== 'string' || typeof b !== 'string') return false;
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

/**
 * Enforce the CRON_SECRET guard on a sweep endpoint.
 * @param {Request} request
 * @param {{ CRON_SECRET?: string }} env
 * @returns {{ ok: true } | { ok: false, status: number, error: string }}
 */
export function requireCronSecret(request, env) {
	const secret = env?.CRON_SECRET;
	if (!secret) {
		console.error('cron: CRON_SECRET not configured');
		return { ok: false, status: 500, error: 'Cron job is not configured.' };
	}
	const auth = request.headers.get('authorization') || '';
	if (!safeEqual(auth, `Bearer ${secret}`)) {
		return { ok: false, status: 401, error: 'Unauthorized' };
	}
	return { ok: true };
}
