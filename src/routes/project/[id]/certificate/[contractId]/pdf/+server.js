// GET /project/[id]/certificate/[contractId]/pdf — download executed PDF
// Returns the executed contract PDF with signature + Certificate appended.
// Access: studio owner or signing client only.

import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getSignatureEvents } from '$lib/contracts.js';
import { loadProjectForUser, canAccessProject, canWriteProject } from '$lib/vault.js';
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

	// Access check on the USER-scoped client with the result checked —
	// the admin-client version of this gate never denied anyone (PR #76).
	const { project } = await loadProjectForUser(locals.supabase, locals.user, params.id);
	if (!project) {
		throw error(403, 'Access denied.');
	}

	// Pass 2 Item 2 remediation (2026-11-07): the verdict decides reads;
	// a support-view admin (opt-in + live session) may download.
	const access = await canAccessProject(locals.supabase, locals.user, project);
	if (!access.allowed) {
		throw error(403, 'Access denied.');
	}

	if (contract.status !== 'signed') {
		throw error(400, 'PDF is only available for signed contracts.');
	}

	const events = await getSignatureEvents(admin, params.id, contract.signature_hash);
	const pdfBytes = await generateExecutedPdf(contract, events);

	// Upload to vault bucket as [title-slug]_executed.pdf
	const slug = contract.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-|-$/g, '');
	const filename = `${slug}_executed.pdf`;
	const storagePath = `${params.id}/${filename}`;

	// The executed-PDF copy is persisted only for the owning-studio side.
	// Everyone else — the client, and a support-view admin above all —
	// is served the bytes WITHOUT the storage write: under support view
	// this route is read-only (Pass 2 Item 2 remediation, 2026-11-07).
	const mayPersist = canWriteProject(access) && project.agency_id === locals.user?.id;
	if (mayPersist) {
		const { error: uploadError } = await admin.storage
			.from('workspace_files')
			.upload(storagePath, pdfBytes, {
				contentType: 'application/pdf',
				upsert: true
			});

		if (uploadError) {
			throw error(500, `PDF upload failed: ${uploadError.message}`);
		}
	}

	// Downloads are not signature events — no audit-log write here
	// (see the certificate loader note, PR #76).
	return new Response(/** @type {BodyInit} */ (pdfBytes), {
		headers: {
			'Content-Type': 'application/pdf',
			'Content-Disposition': `attachment; filename="${filename}"`,
			'Content-Length': String(pdfBytes.length)
		}
	});
}
