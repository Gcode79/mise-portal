// GET /project/[id]/certificate/[contractId]/pdf — download executed PDF
// Returns the executed contract PDF with signature + Certificate appended.
// Access: studio owner or signing client only.

import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getSignatureEvents, logSignatureEvent } from '$lib/contracts.js';
import { loadProjectForUser } from '$lib/vault.js';
import { generateExecutedPdf } from '$lib/contractPdf.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ params, locals, request }) {
	const admin = getAdminClient();

	const { data: contract, error: contractError } = await admin
		.from('contracts')
		.select('id, project_id, title, body, status, signer_name, signer_email, signed_at, signature_hash, signature_image')
		.eq('id', params.contractId)
		.eq('project_id', params.id)
		.maybeSingle();

	if (contractError || !contract) {
		throw error(404, 'Document not found.');
	}

	try {
		await loadProjectForUser(admin, locals.user, params.id);
	} catch {
		throw error(403, 'Access denied.');
	}

	if (contract.status !== 'signed') {
		throw error(400, 'PDF is only available for signed contracts.');
	}

	const events = await getSignatureEvents(admin, params.id);
	const pdfBytes = await generateExecutedPdf(contract, events);

	// Upload to vault bucket as [title-slug]_executed.pdf
	const slug = contract.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-|-$/g, '');
	const filename = `${slug}_executed.pdf`;
	const storagePath = `${params.id}/${filename}`;

	const { error: uploadError } = await admin.storage
		.from('workspace_files')
		.upload(storagePath, pdfBytes, {
			contentType: 'application/pdf',
			upsert: true
		});

	if (uploadError) {
		throw error(500, `PDF upload failed: ${uploadError.message}`);
	}

	// Log download (non-blocking)
	try {
		await logSignatureEvent(admin, {
			projectId: params.id,
			userId: locals.user?.id ?? '',
			ipAddress: request.headers.get('cf-connecting-ip') ?? null,
			userAgent: request.headers.get('user-agent'),
			documentHash: contract.signature_hash
		});
	} catch {
		// Non-critical
	}

	return new Response(/** @type {BodyInit} */ (pdfBytes), {
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Disposition': `attachment; filename="${filename}"`,
			'Content-Length': String(pdfBytes.length)
		}
	});
}
