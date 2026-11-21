// src/routes/vault/[projectId]/preview/[fileId]/+server.js
// The ONLY sanctioned way a client sees a locked image before payment.
//
// Policy (decided 2026-09-29, Google Flow mechanic):
// - The byte route (/vault/[projectId]/f/[fileId]) still never serves a locked
//   original to a client. This route is the deliberate exception: it serves a
//   DOWNSCALED, watermarked-at-display preview, never the source file.
// - Resolution follows the studio's plan ladder (K ladder for stills):
//   Solo 1K / Studio 2K / White-Label 4K. The full original releases only on
//   payment, at every tier.
// - Served via a 1-hour signed URL with a Supabase image transform. If the
//   transform fails (e.g. Image Transformations not enabled), the route fails
//   CLOSED with a 502 - it must never silently fall back to full resolution.
// - Non-image files have no preview: metadata-only until release, as before.

import { error, redirect } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { canAccessProject, isClientSuspended, loadProjectForUser, previewImageCapForPlan, previewImageLabel } from '$lib/vault.js';

const BUCKET = 'workspace_files';
const PREVIEW_TTL_SECONDS = 3600;

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ params, locals, url }) => {
	if (!locals.user) throw error(401, 'Not signed in.');

	const client = locals.supabase;

	// Same member fallback as the byte route: magic-invite members have no
	// leg in the user-scoped projects RLS policy.
	const { project } = await loadProjectForUser(client, locals.user, params.projectId);

	// Same collapse as the byte route: unentitled callers can't distinguish
	// "no such project" from "not yours".
	if (!project) throw error(404, 'Not found.');

	const access = await canAccessProject(client, locals.user, project);
	if (!access.allowed) throw error(403, 'You do not have access to this vault.');
	if (isClientSuspended(project, access)) throw error(403, 'Client access to this project is suspended.');

	const admin = getAdminClient();
	const { data: file } = await admin
		.from('project_files')
		.select('id, file_path, file_name, content_type, preview_kind, is_vault, released_at')
		.eq('id', params.fileId)
		.eq('project_id', params.projectId)
		.eq('is_vault', true)
		.is('deleted_at', null)
		.maybeSingle();

	if (!file || !file.file_path) throw error(404, 'Not found.');

	const isOwnerSide = access.role === 'admin' || access.role === 'agency';

	// The studio always sees its own work at full resolution - the ladder only
	// constrains what the CLIENT sees pre-payment.
	if (isOwnerSide) {
		const { data: signed, error: signError } = await admin.storage
			.from(BUCKET)
			.createSignedUrl(file.file_path, PREVIEW_TTL_SECONDS);
		if (signError || !signed?.signedUrl) {
			console.error('preview full-res sign failed:', signError);
			throw error(502, 'Could not prepare the preview. Try again.');
		}
		throw redirect(302, signed.signedUrl);
	}

	// Released files go through the byte route - full download, as before.
	// Approval-review exception: the approval surface's <img> asks with
	// ?intent=approval, and this branch sits on the client leg only
	// (owner-side callers returned above). If the file was released
	// between the review page loading and this image request, the
	// redirect below would hand the review surface the original bytes
	// — so an approval-intent request fails closed with 409 instead of
	// following the release redirect. Requests without the flag are
	// unchanged.
	if (file.released_at) {
		if (url.searchParams.get('intent') === 'approval') {
			throw error(409, 'This file has been released.');
		}
		throw redirect(302, `/vault/${params.projectId}/f/${params.fileId}`);
	}

	// Locked non-images: no preview. Metadata-only until release.
	const isImage =
		file.preview_kind === 'image' || (file.content_type || '').startsWith('image/');
	if (!isImage) {
		throw error(403, 'A preview of this file is available after release.');
	}

	// The studio's plan sets the rung. Unknown plan -> lowest rung (fail safe).
	let plan = null;
	try {
		const { data: agency } = await admin
			.from('users')
			.select('plan')
			.eq('id', project.agency_id)
			.maybeSingle();
		plan = agency?.plan ?? null;
	} catch (err) {
		console.error('preview plan lookup failed, using lowest rung:', err);
	}
	const capPx = previewImageCapForPlan(plan);

	let signedUrl;
	try {
		const { data: signed, error: signError } = await admin.storage
			.from(BUCKET)
			.createSignedUrl(file.file_path, PREVIEW_TTL_SECONDS, {
				transform: { width: capPx, height: capPx, resize: 'contain' }
			});
		if (signError || !signed?.signedUrl) throw signError ?? new Error('empty signed URL');
		signedUrl = signed.signedUrl;
	} catch (err) {
		// FAIL CLOSED: a broken transform must never degrade into serving the
		// full-resolution original. Log loudly so the missing Supabase
		// "Image Transformations" toggle gets noticed immediately.
		console.error(
			`preview transform failed (plan=${plan ?? 'unknown'}, cap=${capPx}px ${previewImageLabel(capPx)}). ` +
				`Is Image Transformations enabled in Supabase Storage settings?`,
			err
		);
		throw error(502, 'Preview rendering is not available right now. Try again later.');
	}

	throw redirect(302, signedUrl);
};
