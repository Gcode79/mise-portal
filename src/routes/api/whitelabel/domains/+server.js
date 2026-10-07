// White-label custom domain management (agency-only).
// POST { action: 'add'|'verify'|'check-email'|'remove', ... }
// GET → list the caller's domains with DNS instructions.
// Requires the White-Label plan. TLS termination for custom hostnames needs
// Cloudflare for SaaS on the miseportal.com zone (Joshua's account step —
// the CNAME target below must match that configuration).
import { json } from '@sveltejs/kit';
import { serverEnv } from '$lib/serverEnv.js';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, requireRoles, ROLE_AGENCY } from '$lib/roles.js';
import { normalizeDomain, domainDnsRecords } from '$lib/whiteLabel.js';
import {
	verifyDomainDns,
	resendCreateDomain,
	resendDomainStatus
} from '$lib/studioDomains.js';

/** @param {any} locals @returns {Promise<{ id: string, plan: string | null }>} */
async function agencyOf(locals) {
	const user = locals.user;
	if (!user) throw json({ error: 'Sign in required.' }, { status: 401 });
	const role = await getUserRole(locals.supabase, user);
	requireRoles(role, [ROLE_AGENCY]);
	const admin = getAdminClient();
	const { data } = await admin.from('users').select('plan').eq('id', user.id).maybeSingle();
	return { id: user.id, plan: data?.plan || null };
}

const cnameTarget = () => {
	try {
		return serverEnv().env.WHITELABEL_CNAME_TARGET || 'portal.miseportal.com';
	} catch {
		return 'portal.miseportal.com';
	}
};

export const GET = async ({ locals }) => {
	const { id } = await agencyOf(locals);
	const admin = getAdminClient();
	const { data, error } = await admin
		.from('studio_domains')
		.select('id, domain, status, verified_at, email_dns_verified, created_at')
		.eq('agency_id', id)
		.order('created_at', { ascending: false });
	if (error) return json({ error: 'Could not load domains.' }, { status: 500 });
	const target = cnameTarget();
	return json({
		domains: (data || []).map((/** @type {any} */ d) => ({
			...d,
			dns_records: d.status === 'active' ? [] : domainDnsRecords(d.domain, '', target)
		})),
		cname_target: target
	});
};

export const POST = async ({ request, locals }) => {
	const { id: agencyId, plan } = await agencyOf(locals);
	if (plan !== 'whitelabel') {
		return json({ error: 'Custom domains need the White-Label plan.' }, { status: 403 });
	}
	let body;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Invalid request body.' }, { status: 400 });
	}
	const admin = getAdminClient();
	const { env } = (() => {
		try {
			return serverEnv();
		} catch {
			return { env: /** @type {Record<string, string | undefined>} */ ({}) };
		}
	})();

	if (body.action === 'add') {
		const domain = normalizeDomain(body.domain);
		if (!domain) return json({ error: 'Enter a valid domain, like portal.yourstudio.com.' }, { status: 400 });
		const token = `mise-${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
		const rowId = `dom_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;

		// Register the sending domain in Resend (best-effort: DNS records are
		// shown from our own spec when Resend is unreachable; verification
		// still gates on Resend status before any mail sends from it).
		let resendDomainId = null;
		if (env.RESEND_API_KEY) {
			try {
				const created = await resendCreateDomain(env.RESEND_API_KEY, domain);
				resendDomainId = created?.id || null;
			} catch (e) {
				console.error('resend domain create failed:', /** @type {any} */ (e)?.message);
			}
		}
		const { error } = await admin.from('studio_domains').insert({
			id: rowId,
			agency_id: agencyId,
			domain,
			status: 'dns_pending',
			verification_token: token,
			resend_domain_id: resendDomainId
		});
		if (error) {
			if (/duplicate|unique/i.test(error.message || '')) {
				return json({ error: 'That domain is already registered.' }, { status: 409 });
			}
			return json({ error: 'Could not save the domain.' }, { status: 500 });
		}
		return json(
			{ ok: true, id: rowId, domain, dns_records: domainDnsRecords(domain, token, cnameTarget()) },
			{ status: 201 }
		);
	}

	if (body.action === 'verify') {
		const { data: row } = await admin
			.from('studio_domains')
			.select('id, domain, verification_token, status')
			.eq('id', body.id)
			.eq('agency_id', agencyId)
			.maybeSingle();
		if (!row) return json({ error: 'Domain not found.' }, { status: 404 });
		const result = await verifyDomainDns(row.domain, row.verification_token, cnameTarget());
		if (result.ok) {
			await admin
				.from('studio_domains')
				.update({ status: 'active', verified_at: new Date().toISOString() })
				.eq('id', row.id);
		}
		return json({ ok: result.ok, checks: { txt: result.txt, cname: result.cname } });
	}

	if (body.action === 'check-email') {
		const { data: row } = await admin
			.from('studio_domains')
			.select('id, domain, resend_domain_id, email_dns_verified')
			.eq('id', body.id)
			.eq('agency_id', agencyId)
			.maybeSingle();
		if (!row) return json({ error: 'Domain not found.' }, { status: 404 });
		if (!row.resend_domain_id || !env.RESEND_API_KEY) {
			return json({ ok: false, status: 'pending', detail: 'Resend domain not registered yet.' });
		}
		try {
			const st = await resendDomainStatus(env.RESEND_API_KEY, row.resend_domain_id);
			const verified = st?.status === 'verified';
			if (verified && !row.email_dns_verified) {
				await admin.from('studio_domains').update({ email_dns_verified: true }).eq('id', row.id);
			}
			return json({ ok: verified, status: st?.status || 'pending', records: st?.records || [] });
		} catch (e) {
			return json({ error: 'Could not check Resend status.' }, { status: 502 });
		}
	}

	if (body.action === 'remove') {
		const { data: row } = await admin
			.from('studio_domains')
			.select('id, resend_domain_id')
			.eq('id', body.id)
			.eq('agency_id', agencyId)
			.maybeSingle();
		if (!row) return json({ error: 'Domain not found.' }, { status: 404 });
		if (row.resend_domain_id && env.RESEND_API_KEY) {
			try {
				await fetch(`https://api.resend.com/domains/${row.resend_domain_id}`, {
					method: 'DELETE',
					headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` }
				});
			} catch (e) {
				console.error('resend domain delete failed:', /** @type {any} */ (e)?.message);
			}
		}
		await admin.from('studio_domains').delete().eq('id', row.id);
		return json({ ok: true });
	}

	return json({ error: 'Unknown action.' }, { status: 400 });
};
