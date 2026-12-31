// src/routes/vault/[projectId]/+page.server.js
//
// RETIRED PAGE (AC-5 completed): the vault is a panel on
// /project/[id] now, not a page — the storage meter, upload, Drive
// import, and manual release live in that page's Files panel
// (?/uploadFile, ?/releaseFile). This route is a redirect only.
//
// The former upload/release actions and the unreachable load body
// that sat below the redirect were deleted deliberately: form
// actions are a separate entry path from load, so the redirect did
// not gate them, and keeping a second copy of the cap/sniff/insert
// logic alive only invited drift from the project-page originals.
//
// The byte routes (/vault/[projectId]/f/[fileId]) and the preview
// route (/vault/[projectId]/preview/[fileId]) are separate routes
// and are NOT affected — they stay exactly as they are.
import { redirect } from '@sveltejs/kit';

/** @type {import('./$types').PageServerLoad} */
export const load = async ({ params }) => {
	throw redirect(303, `/project/${params.projectId}#vault`);
};
