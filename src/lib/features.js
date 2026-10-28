// Feature flags — the on-switch. Going live is a single row flip in the
// feature_flags table (admin UI at /admin/flags), not a deploy.
//
//   mise_partners     — Mise Partners affiliate program (/partners, tracking, attribution)
//   whitelabel_launch — White-Label tier purchasable + public claims live
//   drive_import      — Google Drive connect + import straight into a vault
//   gmail_send        — send client email from the studio's own Gmail
//   quickbooks_sync   — push Mise invoices to QuickBooks Online
//   zapier_api        — Zapier triggers/actions + OAuth connect
//   ui_mirror         — UI mirror Phase 1: sidebar shell, workspace tab row,
//                       centered pop-out panels, status pills (existing palette)
//   no_card_trial     — no-card trial test: Studio-tier local trial, card
//                       asked at conversion (existing path untouched when off)
//
// All ship OFF. Env vars override the DB
// when set — useful for local dev; unset in production so the DB is the
// single source of truth.
import { serverEnv } from './serverEnv.js';
// NOTE: getAdminClient is imported LAZILY inside isFeatureEnabled, not at the
// top. features.js is imported by client components (+page.svelte), and a
// static import here dragged supabaseAdmin.js — and its service-role code
// path — into the browser bundle. Matches the lazy pattern in vault.js.

export const FLAG_MISE_PARTNERS = 'mise_partners';
export const FLAG_WHITELABEL_LAUNCH = 'whitelabel_launch';
export const FLAG_DRIVE_IMPORT = 'drive_import';
export const FLAG_GMAIL_SEND = 'gmail_send';
export const FLAG_QUICKBOOKS_SYNC = 'quickbooks_sync';
export const FLAG_ZAPIER_API = 'zapier_api';
export const FLAG_UI_MIRROR = 'ui_mirror';
export const FLAG_NO_CARD_TRIAL = 'no_card_trial';

/** @type {Record<string, string>} */
const ENV_OVERRIDE = {
	[FLAG_MISE_PARTNERS]: 'FEATURE_MISE_PARTNERS',
	[FLAG_WHITELABEL_LAUNCH]: 'FEATURE_WHITELABEL_LAUNCH',
	[FLAG_DRIVE_IMPORT]: 'FEATURE_DRIVE_IMPORT',
	[FLAG_GMAIL_SEND]: 'FEATURE_GMAIL_SEND',
[FLAG_QUICKBOOKS_SYNC]: 'FEATURE_QUICKBOOKS_SYNC',
	[FLAG_ZAPIER_API]: 'FEATURE_ZAPIER_API',
	[FLAG_UI_MIRROR]: 'FEATURE_UI_MIRROR',
	[FLAG_NO_CARD_TRIAL]: 'FEATURE_NO_CARD_TRIAL'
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
		const { getAdminClient } = await import('./supabaseAdmin.js');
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
