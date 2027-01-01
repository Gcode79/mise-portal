// POST /api/projects/[id]/sign — process client e-signature
// Authenticated clients only (ROLE_CLIENT). Extracts IP from CF-Connecting-IP.
// Logs to signature_audit_log (INSERT-only RLS), updates contract to signed.

import { json, error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { signContract } from '$lib/contracts.js';
import { loadProjectForUser, canAccessProject, isClientSuspended } from '$lib/vault.js';
import { ROLE_CLIENT } from '$lib/roles.js';
import { getClientIp } from '$lib/clientIp.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ params, request, locals }) {
	const admin = getAdminClient();

	// Must be authenticated
	if (!locals.user?.id) {
		throw error(401, 'Authentication required.');
	}

	// Must have project access. USER-scoped client, result checked —
	// the admin-client version never denied anyone, and the
	// certificate route prints the signer email this gate's backstop
	// (signContract's email match) relies on staying unknown. Signing
	// is then narrowed to the client leg below: project membership
	// alone (studio owner or team member) must not affix the client's
	// signature — parity with contracts/[contractId]/sign.
	const { project } = await loadProjectForUser(locals.supabase, locals.user, params.id);
	if (!project) {
		throw error(403, 'Access denied.');
	}
	// Client-leg only: the signer must be the project's client, exactly
	// as contracts/[contractId]/sign enforces.
	const access = await canAccessProject(locals.supabase, locals.user, project);
	if (!access.allowed) throw error(403, access.reason || 'Not allowed.');
	if (access.role !== ROLE_CLIENT) throw error(403, 'Only the project client can sign.');
	if (isClientSuspended(project, access)) throw error(403, 'Client access to this project is suspended.');

	// Parse request
	let body;
	try {
		body = await request.json();
	} catch {
		throw error(400, 'Invalid JSON body.');
	}

	const { contractId, signerName, signatureImage, consentGiven } = body;

	if (!contractId) throw error(400, 'contractId is required.');
	if (!signerName?.trim()) throw error(400, 'Signer name is required.');
	if (!consentGiven) throw error(400, 'Electronic consent is required.');

	// Audit IP via the central helper: CF-Connecting-IP only, never a
	// client-supplied x-forwarded-for entry (findings #13).
	const ipAddress = getClientIp(request);
	const userAgent = request.headers.get('user-agent') ?? null;

	try {
		// signContract handles: validation, hash computation, status transition,
		// and audit logging to signature_audit_log
		const contract = await signContract(admin, {
			contractId,
			projectId: params.id,
			signerName: signerName.trim(),
			signerEmail: locals.user.email ?? '', // session identity, never body-supplied (parity with contracts sign)
			ip: ipAddress,
			userAgent,
			signatureImage: signatureImage || null,
			userId: locals.user.id,
			consentTimestamp: new Date().toISOString()
		});

		return json({
			success: true,
			contractId: contract.id,
			signedAt: contract.signed_at
		});
	} catch (e) {
		// signContract throws with user-safe messages
		throw error(400, /** @type {Error} */ (e).message);
	}
}
