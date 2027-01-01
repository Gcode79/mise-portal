// tests/studioDomains.test.mjs
//
// White-label custom-domain tests. Pure logic + injected fake fetch/admin —
// no database, no network, no SvelteKit. Run with: npm test
//
// Covers: domain normalization, DNS record specs, DNS-over-HTTPS
// verification (TXT token + CNAME target, injected fetch), tenant
// resolution from the Host header, and the verified-sending-domain gate
// (only active + email-DNS-verified domains ever send mail).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isWhiteLabel, studioDisplayName, normalizeDomain, domainDnsRecords } from '../src/lib/whiteLabel.js';
import {
	dnsTxtRecords,
	dnsCnameTarget,
	verifyDomainDns,
	getVerifiedSendingDomain,
	resolveTenantByHost
} from '../src/lib/studioDomains.js';

function makeAdmin(domains) {
	return {
		from(table) {
			assert.equal(table, 'studio_domains');
			const q = {
				_eq: [],
				select() {
					return q;
				},
				eq(col, val) {
					q._eq.push([col, val]);
					return q;
				},
				limit() {
					return q;
				},
				maybeSingle() {
					const found = domains.find((d) => q._eq.every(([c, v]) => d[c] === v)) || null;
					return Promise.resolve({ data: found, error: null });
				}
			};
			return q;
		}
	};
}

// Fake DNS-over-HTTPS: txt map host→records, cname map host→target.
function fakeDns({ txt = {}, cname = {} } = {}) {
	return async (url) => {
		const u = new URL(url);
		const name = u.searchParams.get('name');
		const type = u.searchParams.get('type');
		if (type === 'TXT') {
			const records = txt[name] || [];
			return {
				ok: true,
				json: async () => ({ Answer: records.map((data) => ({ data: `"${data}"` })) })
			};
		}
		if (type === 'CNAME') {
			const target = cname[name];
			return {
				ok: true,
				json: async () => (target ? { Answer: [{ type: 5, data: `${target}.` }] } : {})
			};
		}
		return { ok: false, status: 400, json: async () => ({}) };
	};
}

describe('normalizeDomain', () => {
	it('canonicalizes protocol, path, case', () => {
		assert.equal(normalizeDomain('https://Portal.Studio.com/portal?x=1'), 'portal.studio.com');
		assert.equal(normalizeDomain('PORTAL.STUDIO.COM'), 'portal.studio.com');
	});
	it('rejects miseportal.com and its subdomains', () => {
		assert.equal(normalizeDomain('miseportal.com'), null);
		assert.equal(normalizeDomain('evil.miseportal.com'), null);
	});
	it('rejects invalid hostnames', () => {
		assert.equal(normalizeDomain('not a domain'), null);
		assert.equal(normalizeDomain('single'), null);
		assert.equal(normalizeDomain(''), null);
		assert.equal(normalizeDomain(null), null);
	});
});

describe('domainDnsRecords', () => {
	it('returns the CNAME + TXT pair the studio must create', () => {
		const records = domainDnsRecords('portal.studio.com', 'mise-abc123', 'portal.miseportal.com');
		assert.equal(records.length, 2);
		const cname = records.find((r) => r.type === 'CNAME');
		const txt = records.find((r) => r.type === 'TXT');
		assert.equal(cname.host, 'portal.studio.com');
		assert.equal(cname.value, 'portal.miseportal.com');
		assert.equal(txt.host, '_mise-verify.portal.studio.com');
		assert.equal(txt.value, 'mise-abc123');
	});
});

describe('verifyDomainDns', () => {
	const token = 'mise-abc123';
	const target = 'portal.miseportal.com';
	it('passes when the TXT token and CNAME target both resolve', async () => {
		const fetchImpl = fakeDns({
			txt: { '_mise-verify.portal.studio.com': [token] },
			cname: { 'portal.studio.com': target }
		});
		const r = await verifyDomainDns('portal.studio.com', token, target, fetchImpl);
		assert.deepEqual(r, { ok: true, txt: true, cname: true });
	});
	it('fails open (ok:false) when the TXT token is missing', async () => {
		const fetchImpl = fakeDns({ cname: { 'portal.studio.com': target } });
		const r = await verifyDomainDns('portal.studio.com', token, target, fetchImpl);
		assert.deepEqual(r, { ok: false, txt: false, cname: true });
	});
	it('fails open when the CNAME points elsewhere', async () => {
		const fetchImpl = fakeDns({
			txt: { '_mise-verify.portal.studio.com': [token] },
			cname: { 'portal.studio.com': 'someone-else.example.com' }
		});
		const r = await verifyDomainDns('portal.studio.com', token, target, fetchImpl);
		assert.deepEqual(r, { ok: false, txt: true, cname: false });
	});
	it('survives DNS errors without throwing', async () => {
		const failing = async () => ({ ok: false, status: 500, json: async () => ({}) });
		const r = await verifyDomainDns('portal.studio.com', token, target, failing);
		assert.deepEqual(r, { ok: false, txt: false, cname: false });
	});
	it('rejects invalid domains without any DNS lookup', async () => {
		let called = false;
		const spy = async (...a) => {
			called = true;
			return fakeDns()(...a);
		};
		const r = await verifyDomainDns('miseportal.com', token, target, spy);
		assert.deepEqual(r, { ok: false, txt: false, cname: false });
		assert.equal(called, false);
	});
});

describe('dnsTxtRecords', () => {
	it('strips the quotes DNS-over-HTTPS wraps around TXT values', async () => {
		const fetchImpl = fakeDns({ txt: { '_mise-verify.x.com': ['mise-tok1', 'v=spf1 include:x'] } });
		const records = await dnsTxtRecords('_mise-verify.x.com', fetchImpl);
		assert.deepEqual(records, ['mise-tok1', 'v=spf1 include:x']);
	});
});

describe('dnsCnameTarget', () => {
	it('strips the trailing dot and lowercases', async () => {
		const fetchImpl = fakeDns({ cname: { 'x.com': 'Portal.MisePortal.com' } });
		assert.equal(await dnsCnameTarget('x.com', fetchImpl), 'portal.miseportal.com');
	});
	it('returns null when there is no CNAME', async () => {
		assert.equal(await dnsCnameTarget('x.com', fakeDns()), null);
	});
});

describe('getVerifiedSendingDomain', () => {
	it('returns the domain only when active AND email DNS verified', async () => {
		const admin = makeAdmin([
			{ agency_id: 'a1', domain: 'portal.studio.com', status: 'active', email_dns_verified: true }
		]);
		assert.equal(await getVerifiedSendingDomain(admin, 'a1'), 'portal.studio.com');
	});
	it('returns null when email DNS is not verified yet', async () => {
		const admin = makeAdmin([
			{ agency_id: 'a1', domain: 'portal.studio.com', status: 'active', email_dns_verified: false }
		]);
		assert.equal(await getVerifiedSendingDomain(admin, 'a1'), null);
	});
	it('returns null for dns_pending domains', async () => {
		const admin = makeAdmin([
			{ agency_id: 'a1', domain: 'portal.studio.com', status: 'dns_pending', email_dns_verified: false }
		]);
		assert.equal(await getVerifiedSendingDomain(admin, 'a1'), null);
	});
	it('returns null for unknown agencies', async () => {
		const admin = makeAdmin([]);
		assert.equal(await getVerifiedSendingDomain(admin, 'nobody'), null);
		assert.equal(await getVerifiedSendingDomain(admin, null), null);
	});
});

describe('resolveTenantByHost', () => {
	const domains = [
		{ agency_id: 'a1', domain: 'portal.studio.com', status: 'active', agency: { studio_name: 'Studio One' } }
	];
	it('maps a verified custom domain to its studio', async () => {
		const t = await resolveTenantByHost(makeAdmin(domains), 'portal.studio.com');
		assert.equal(t?.agency_id, 'a1');
		assert.equal(t?.studio_name, 'Studio One');
	});
	it('skips the DB entirely for canonical hosts', async () => {
		let queried = false;
		const admin = {
			from() {
				queried = true;
				throw new Error('should not query');
			}
		};
		for (const host of ['miseportal.com', 'www.miseportal.com', 'portal.miseportal.com', 'localhost']) {
			assert.equal(await resolveTenantByHost(admin, host), null);
		}
		assert.equal(queried, false);
	});
	it('skips the DB for platform hosts (workers.dev/pages.dev/preview subdomains, IPs)', async () => {
		let queried = false;
		const admin = {
			from() {
				queried = true;
				throw new Error('should not query');
			}
		};
		for (const host of [
			'mise-portal-staging.j-ortiz1148.workers.dev',
			'mise-portal.pages.dev',
			'preview-x.mise-portal.pages.dev',
			'staging.miseportal.com',
			'127.0.0.1',
			'192.168.1.20:5173'
		]) {
			assert.equal(await resolveTenantByHost(admin, host), null, host);
		}
		assert.equal(queried, false, 'no platform host may reach the studio_domains query');
	});
	it('strips ports from the Host header', async () => {
		const t = await resolveTenantByHost(makeAdmin(domains), 'portal.studio.com:5173');
		assert.equal(t?.agency_id, 'a1');
	});
	it('returns null for unregistered domains', async () => {
		assert.equal(await resolveTenantByHost(makeAdmin(domains), 'unknown.example.com'), null);
	});
});

describe('isWhiteLabel / studioDisplayName', () => {
	it('the toggle only takes effect on the White-Label plan', () => {
		assert.equal(isWhiteLabel({ hide_mise_branding: true, plan: 'whitelabel' }), true);
		assert.equal(isWhiteLabel({ hide_mise_branding: true, plan: 'studio' }), false);
		assert.equal(isWhiteLabel({ hide_mise_branding: false, plan: 'whitelabel' }), false);
		assert.equal(isWhiteLabel(null), false);
	});
	it('client surfaces show the studio name only when white-labeled', () => {
		assert.equal(
			studioDisplayName({ studio_name: 'Studio One', hide_mise_branding: true, plan: 'whitelabel' }),
			'Studio One'
		);
		assert.equal(
			studioDisplayName({ studio_name: 'Studio One', hide_mise_branding: false, plan: 'studio' }),
			'Mise Portal'
		);
	});
});
