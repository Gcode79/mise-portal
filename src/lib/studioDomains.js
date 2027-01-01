// White-label custom domains: DNS verification + Resend sending-domain mgmt.
// Pure helpers are unit-testable; network calls take an injected fetch.
import { normalizeDomain, domainDnsRecords } from './whiteLabel.js';

/** @param {string} host */
const RESERVED_HOSTS = new Set(['miseportal.com', 'www.miseportal.com', 'portal.miseportal.com']);

/**
 * Platform host suffixes that can never be a studio's custom domain:
 * Cloudflare workers.dev / pages.dev deployments (staging + previews
 * run there — wrangler.toml `mise-portal-staging.…workers.dev`) and
 * any *.miseportal.com subdomain (tenant domains are the studio's OWN
 * external domain via CNAME, never a miseportal subdomain). Checking
 * these here keeps the hot path off the database for every platform
 * host instead of only the three canonical names.
 */
const RESERVED_HOST_SUFFIXES = ['.workers.dev', '.pages.dev', '.miseportal.com'];

/**
 * @param {string} host lower-cased host without port
 * @returns {boolean} true when tenant resolution must be skipped entirely
 */
export function isReservedTenantHost(host) {
	if (!host || host === 'localhost') return true;
	if (RESERVED_HOSTS.has(host)) return true;
	if (RESERVED_HOST_SUFFIXES.some((s) => host.endsWith(s))) return true;
	// Bare IPv4 literals (port protection, health checks) are never tenants.
	if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
	return false;
}

/**
 * DNS-over-HTTPS TXT lookup (Cloudflare). Returns the set of TXT strings.
 * @param {string} name
 * @param {(url: string, init?: any) => Promise<any>} fetchImpl
 * @returns {Promise<string[]>}
 */
export async function dnsTxtRecords(name, fetchImpl = fetch) {
	const res = await fetchImpl(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`, {
		headers: { Accept: 'application/dns-json' }
	});
	if (!res.ok) throw new Error(`DNS lookup failed (HTTP ${res.status})`);
	const body = await res.json();
	return (body?.Answer || []).map((/** @type {any} */ a) => String(a?.data || '').replace(/^"|"$/g, ''));
}

/**
 * DNS-over-HTTPS: resolve a CNAME chain to its final target.
 * @param {string} name
 * @param {(url: string, init?: any) => Promise<any>} fetchImpl
 * @returns {Promise<string | null>}
 */
export async function dnsCnameTarget(name, fetchImpl = fetch) {
	const res = await fetchImpl(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=CNAME`, {
		headers: { Accept: 'application/dns-json' }
	});
	if (!res.ok) throw new Error(`DNS lookup failed (HTTP ${res.status})`);
	const body = await res.json();
	const ans = (body?.Answer || []).find((/** @type {any} */ a) => a?.type === 5);
	return ans ? String(ans.data).replace(/\.$/, '').toLowerCase() : null;
}

/**
 * Verify a studio domain: TXT token present AND CNAME pointing at target.
 * @param {string} domain canonical domain
 * @param {string} token verification token
 * @param {string} cnameTarget expected CNAME target (env WHITELABEL_CNAME_TARGET)
 * @param {(url: string, init?: any) => Promise<any>} fetchImpl
 * @returns {Promise<{ ok: boolean, txt: boolean, cname: boolean }>}
 */
export async function verifyDomainDns(domain, token, cnameTarget, fetchImpl = fetch) {
	const norm = normalizeDomain(domain);
	if (!norm) return { ok: false, txt: false, cname: false };
	let txt = false;
	let cname = false;
	try {
		const records = await dnsTxtRecords(`_mise-verify.${norm}`, fetchImpl);
		txt = records.includes(token);
	} catch (e) {
		console.error('domain TXT verify failed:', /** @type {any} */ (e)?.message);
	}
	try {
		const target = await dnsCnameTarget(norm, fetchImpl);
		cname = target === String(cnameTarget).toLowerCase().replace(/\.$/, '');
	} catch (e) {
		console.error('domain CNAME verify failed:', /** @type {any} */ (e)?.message);
	}
	return { ok: txt && cname, txt, cname };
}

/**
 * The studio's verified email sending domain, or null. Only returns a domain
 * whose email DNS (Resend) is verified — never a half-configured one.
 * @param {{ from: (table: string) => any }} admin service-role client
 * @param {string | null | undefined} agencyId
 * @returns {Promise<string | null>}
 */
export async function getVerifiedSendingDomain(admin, agencyId) {
	if (!agencyId) return null;
	const { data, error } = await admin
		.from('studio_domains')
		.select('domain')
		.eq('agency_id', agencyId)
		.eq('status', 'active')
		.eq('email_dns_verified', true)
		.limit(1)
		.maybeSingle();
	if (error || !data) return null;
	return data.domain;
}

/**
 * Resolve the tenant studio for a request Host. Returns null for the
 * canonical hosts (no extra query on the hot path).
 * @param {{ from: (table: string) => any }} admin service-role client
 * @param {string} host request Host header (no port)
 * @returns {Promise<{ agency_id: string, domain: string, studio_name: string | null } | null>}
 */
export async function resolveTenantByHost(admin, host) {
	const h = String(host || '').toLowerCase().split(':')[0];
	if (isReservedTenantHost(h)) return null;
	const { data, error } = await admin
		.from('studio_domains')
		.select('agency_id, domain, agency:users!inner(studio_name)')
		.eq('domain', h)
		.eq('status', 'active')
		.maybeSingle();
	if (error || !data) return null;
	return { agency_id: data.agency_id, domain: data.domain, studio_name: data.agency?.studio_name || null };
}

// --- Resend sending-domain management --------------------------------------
// Resend verifies a sending domain via SPF/DKIM/DMARC DNS records. We create
// the domain in Resend, show the studio the records, and poll status.

/**
 * @param {string} apiKey Resend API key
 * @param {string} domain
 * @param {(url: string, init?: any) => Promise<any>} fetchImpl
 */
export async function resendCreateDomain(apiKey, domain, fetchImpl = fetch) {
	const res = await fetchImpl('https://api.resend.com/domains', {
		method: 'POST',
		headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
		body: JSON.stringify({ name: domain })
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(body?.message || `Resend domain create failed (HTTP ${res.status})`);
	return body; // { id, name, status, records: [{record, name, type, ttl, value, ...}] }
}

/**
 * @param {string} apiKey Resend API key
 * @param {string} resendDomainId
 * @param {(url: string, init?: any) => Promise<any>} fetchImpl
 */
export async function resendDomainStatus(apiKey, resendDomainId, fetchImpl = fetch) {
	const res = await fetchImpl(`https://api.resend.com/domains/${resendDomainId}`, {
		headers: { Authorization: `Bearer ${apiKey}` }
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(body?.message || `Resend domain status failed (HTTP ${res.status})`);
	return body; // { id, name, status: 'pending'|'verified'|'failed', ... }
}

export { normalizeDomain, domainDnsRecords };
