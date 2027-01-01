// src/routes/vault/[projectId]/f/[fileId]/+server.js
// THE ONLY path that returns vault bytes.
//
// There is no public URL and no permanent link: the storage bucket is private
// and only the service-role key can read it, so every byte leaves through this
// handler, which re-checks identity, entitlement and lock state on each request.
//
// Headers are set here rather than delegated to the storage provider because
// the requirement is that an uploaded .html/.svg/.exe is never executable and
// never sniffed by the browser. Content-Disposition: attachment plus nosniff
// means even a mislabelled file downloads instead of running.
import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { canAccessProject, isClientSuspended, loadProjectForUser, vaultResponseHeaders } from '$lib/vault.js';
import { errorText } from '$lib/log.js';

const BUCKET = 'workspace_files';

/** @type {import('./$types').RequestHandler} */
export const GET = async ({ params, locals, setHeaders }) => {
	// hooks.server.js already 303s anonymous requests to /login on /project,
	// /dashboard and /settings. /vault is not in that list, so re-check here
	// rather than relying on a list someone has to remember to update.
	if (!locals.user) throw error(401, 'Not signed in.');

	// locals.supabase is the request-scoped, cookie-authed client set by
	// hooks.server.js, so RLS applies to this read.
	const client = locals.supabase;

	// Magic-invite members have no leg in the user-scoped projects RLS
	// policy, so loadProjectForUser() falls back to a membership-gated
	// admin read of this project id only. Non-members keep the original
	// soft-fail "Not found."
	const { project } = await loadProjectForUser(client, locals.user, params.projectId);

	// An unentitled caller must not be able to distinguish "no such project"
	// from "not yours" - both collapse to the same refusal.
	if (!project) throw error(404, 'Not found.');

	const access = await canAccessProject(client, locals.user, project);
	if (!access.allowed) throw error(403, 'You do not have access to this vault.');
	if (isClientSuspended(project, access)) throw error(403, 'Client access to this project is suspended.');

	const admin = getAdminClient();
	const { data: file } = await admin
		.from('project_files')
		.select('*')
		.eq('id', params.fileId)
		.eq('project_id', params.projectId)
		.eq('is_vault', true)
		.is('deleted_at', null)
		.maybeSingle();

	if (!file) throw error(404, 'Not found.');

	// The lock. A client may never receive a locked original - not a preview,
	// not a thumbnail, not a range request. The studio that owns the project can
	// always see its own work.
	//
	// Sanctioned exception: /vault/[projectId]/preview/[fileId] serves clients a
	// DOWNSCALED, plan-tiered preview of locked images - never the original.
	// That route is the only place a locked file's pixels leave the vault.
	const isClient = access.role === 'client';
	if (isClient && !file.released_at) {
		throw error(403, 'This file has not been released yet.');
	}

	const { data: blob, error: dlError } = await admin.storage
		.from(BUCKET)
		.download(file.file_path);

	if (dlError || !blob) {
		console.error('vault download failed:', errorText(dlError));
		throw error(500, 'Could not read that file.');
	}

	const buffer = await blob.arrayBuffer();

	// Always attachment + nosniff, even for types the client may preview.
	// Inline rendering is the studio's choice on their own origin; from here the
	// browser is told to download.
	const headers = vaultResponseHeaders(file.content_type, file.file_name, 'attachment');
	setHeaders(headers);

	return new Response(buffer, { status: 200, headers });
};
