// Certificate of Completion — server loader
// Returns the contract, its signature event history, and verification status.
// Access: studio owner or the signing client only.

import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getSignatureEvents, verifyContract } from '$lib/contracts.js';
import { loadProjectForUser, canAccessProject } from '$lib/vault.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ params, locals, request }) {
	const admin = getAdminClient();

	// Load contract with project
	const { data: contract, error: contractError } = await admin
		.from('contracts')
		.select('id, project_id, title, body, status, signer_name, signer_email, signed_at, signature_hash, signature_image, sent_at, created_at')
		.eq('id', params.contractId)
		.eq('project_id', params.id)
		.maybeSingle();

	if (contractError || !contract) {
		throw error(404, 'Certificate not found.');
	}

	// Access check: must have project access (studio or client).
	// loadProjectForUser is an RLS test — it must run on the USER-scoped
	// client and its result must be checked. Passing the admin client
	// made this gate decorative: any signed-in account could read any
	// project's certificate (security batch, PR #76).
	const { project } = await loadProjectForUser(locals.supabase, locals.user, params.id);
	if (!project) {
		throw error(403, 'Access denied.');
	}

	// Pass 2 Item 2 remediation (2026-11-07): the verdict decides reads;
	// a support-view admin (opt-in + live session) may view the certificate.
	const access = await canAccessProject(locals.supabase, locals.user, project);
	if (!access.allowed) {
		throw error(403, 'Access denied.');
	}

	// Only signed contracts have certificates
	if (contract.status !== 'signed') {
		throw error(400, 'Certificate is only available for signed contracts.');
	}

	// Audit history for THIS contract (chronological) — scoped to the
	// contract's own document hash, not every event on the project.
	const events = await getSignatureEvents(admin, params.id, contract.signature_hash);

	// Verify document integrity
	const verification = verifyContract(contract);

	// NOTE: a certificate VIEW is not a signature event. Views are no
	// longer written to signature_audit_log (the log has no event-type
	// column, so views rendered as fabricated "Signature recorded"
	// rows in this certificate's history). PR #76.
	return {
		contract,
		events,
		verification,
		generatedAt: new Date().toISOString(),
		// C1: mirror flag — the certificate presents as the product's
		// paper card when the mirror is on.
	};
}
