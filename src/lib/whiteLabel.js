// White-label helpers. The toggle only takes effect on the White-Label
// plan — enforced in one place here, mirrored everywhere it's used.
// Pure functions (zero imports) so they run in plain node for unit tests.

/**
 * True when the studio's client-facing surfaces must show zero Mise branding.
 * @param {{ hide_mise_branding?: boolean | null, plan?: string | null } | null | undefined} agency
 * @returns {boolean}
 */
export function isWhiteLabel(agency) {
	return agency?.hide_mise_branding === true && agency?.plan === 'whitelabel';
}

/**
 * The display name for client-facing surfaces.
 * @param {{ studio_name?: string | null, hide_mise_branding?: boolean | null, plan?: string | null } | null | undefined} agency
 * @param {string} fallback
 * @returns {string}
 */
export function studioDisplayName(agency, fallback = 'Mise Portal') {
	if (isWhiteLabel(agency) && agency?.studio_name) return agency.studio_name;
	return fallback;
}

/**
 * Normalize + validate a custom domain. Returns the canonical form or null.
 * Rejects: miseportal.com and subdomains (reserved), invalid hostnames,
 * protocols/paths, overlong labels.
 * @param {any} raw
 * @returns {string | null}
 */
export function normalizeDomain(raw) {
	let d = String(raw || '').trim().toLowerCase();
	d = d.replace(/^https?:\/\//, '').split('/')[0].split('?')[0].split('#')[0].split(':')[0];
	if (!d || d.length > 253) return null;
	if (d === 'miseportal.com' || d.endsWith('.miseportal.com')) return null;
	const labels = d.split('.');
	if (labels.length < 2) return null;
	if (!labels.every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return null;
	return d;
}

/**
 * DNS records a studio must create to verify + serve a custom domain.
 * @param {string} domain canonical domain
 * @param {string} token verification token
 * @param {string} cnameTarget the hostname the CNAME must point at
 */
export function domainDnsRecords(domain, token, cnameTarget) {
	return [
		{
			type: 'CNAME',
			host: domain,
			value: cnameTarget,
			purpose: 'Routes your domain to your client portal.'
		},
		{
			type: 'TXT',
			host: `_mise-verify.${domain}`,
			value: token,
			purpose: 'Proves you own the domain.'
		}
	];
}
