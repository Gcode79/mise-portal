// Certificate of Completion — server loader
// Returns the contract, its signature event history, and verification status.
// Access: studio owner or the signing client only.

import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getSignatureEvents, verifyContract } from '$lib/contracts.js';
import { loadProjectForUser } from '$lib/vault.js';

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

	// Access check: must have project access (studio or client)
	try {
		await loadProjectForUser(admin, locals.user, params.id);
	} catch {
		throw error(403, 'Access denied.');
	}

	// Only signed contracts have certificates
	if (contract.status !== 'signed') {
		throw error(400, 'Certificate is only available for signed contracts.');
	}

	// Event history (chronological)
	const events = await getSignatureEvents(admin, contract.id);

	// Verify document integrity
	const verification = verifyContract(contract);

	// Log the download event (non-blocking)
	try {
		const { logSignatureEvent } = await import('$lib/contracts.js');
		await logSignatureEvent(admin, {
			contractId: contract.id,
			eventType: 'downloaded',
			actorRole: 'studio',
			actorName: locals.user?.email ?? null,
			ipAddress: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
			userAgent: request.headers.get('user-agent'),
			metadata: { document: 'certificate' }
		});
	} catch {
		// Non-critical: certificate still renders
	}

	return {
		contract,
		events,
		verification,
		generatedAt: new Date().toISOString()
	};
}
