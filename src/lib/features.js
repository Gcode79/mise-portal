// Feature flags — the on-switch. Going live is a single row flip in the
// feature_flags table (admin UI at /admin/flags), not a deploy.
//
//   mise_partners     — Mise Partners affiliate program (/partners, tracking, attribution)
//   whitelabel_launch — White-Label tier purchasable + public claims live
//   drive_import      — Google Drive connect + import straight into a vault
//
// All ship OFF. Env vars override the DB
// when set — useful for local dev; unset in production so the DB is the
// single source of truth.
import { serverEnv } from './serverEnv.js';
import { getAdminClient } from './supabaseAdmin.js';

export const FLAG_MISE_PARTNERS = 'mise_partners';
export const FLAG_WHITELABEL_LAUNCH = 'whitelabel_launch';
export const FLAG_DRIVE_IMPORT = 'drive_import';

const ENV_OVERRIDE = {
	[FLAG_MISE_PARTNERS]: 'FEATURE_MISE_PARTNERS',
	[FLAG_WHITELABEL_LAUNCH]: 'FEATURE_WHITELABEL_LAUNCH',
	[FLAG_DRIVE_IMPORT]: 'FEATURE_DRIVE_IMPORT'
};

/** @param {string} key @returns {Promise<boolean>} */
export async function isFeatureEnabled(key) {
	try {
		const { env } = serverEnv();
		const overrideVar = ENV_OVERRIDE[key];
		if (overrideVar && typeof env[overrideVar] === 'string' && env[overrideVar].length > 0) {
			return /^(1|true|on|yes)$/i.test(env[overrideVar].trim());
		}
	} catch {
		// serverEnv unavailable (unit tests) — fall through to DB.
	}
	try {
		const admin = getAdminClient();
		const { data, error } = await admin.from('feature_flags').select('enabled').eq('key', key).maybeSingle();
		if (error) {
			// Table missing (migration not applied yet) — fail closed.
			console.error(`feature flag lookup failed for ${key}:`, error.message);
			return false;
		}
		return data?.enabled === true;
	} catch (e) {
		console.error(`feature flag lookup failed for ${key}:`, /** @type {any} */ (e)?.message);
		return false;
	}
}
