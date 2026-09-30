// workers/invoice-reminder-scheduler.js
//
// Tiny scheduled worker that fires the invoice-reminder sweep. The main
// SvelteKit worker cannot receive Cloudflare cron triggers (the adapter
// generates its own entrypoint with no `scheduled` handler), so this
// separate worker exists for one job: POST the guarded sweep endpoint on
// a schedule.
//
// Deploy (Joshua's terminal):
//   npx wrangler deploy --config wrangler.scheduler.toml
// Secrets (same value as the app's CRON_SECRET — the sweep endpoint
// verifies `Authorization: Bearer <CRON_SECRET>`):
//   npx wrangler secret put CRON_SECRET --config wrangler.scheduler.toml
//
// The endpoint refuses to run without the secret, and refuses a wrong
// bearer token, so a misconfigured deploy fails closed.
export default {
	/**
	 * @param {any} event @param {{ CRON_SECRET?: string, PORTAL_ORIGIN?: string }} env
	 */
	async scheduled(event, env) {
		const origin = (env.PORTAL_ORIGIN || 'https://miseportal.com').replace(/\/+$/, '');
		if (!env.CRON_SECRET) {
			console.error('invoice-reminder-scheduler: CRON_SECRET not set — sweep skipped');
			return;
		}
		let res;
		try {
			res = await fetch(`${origin}/api/cron/invoice-reminders`, {
				method: 'POST',
				headers: { Authorization: `Bearer ${env.CRON_SECRET}` }
			});
		} catch (err) {
			console.error('invoice-reminder-scheduler: sweep request failed:', err);
			return;
		}
		const body = await res.text().catch(() => '');
		console.log(`invoice-reminder-scheduler: sweep answered ${res.status}`, body.slice(0, 200));
	}
};
