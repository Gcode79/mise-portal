// src/lib/vault.js
// Shared vault primitives: the single source of truth for project access,
// per-plan storage caps, and server-side content sniffing.
//
// The access gate here is deliberately the SAME logic used by
// project/[id] and dashboard/[id] (the "fix-3" pattern): the authoritative
// role comes from getUserRole(), and the client_email fallback is restricted
// to ROLE_CLIENT so an agency or admin can never ride it into someone else's
// project. Both of those routes now call canAccessProject() so the rule is
// defined once.
import { getUserRole, resolveUserRole, ROLE_ADMIN, ROLE_AGENCY, ROLE_CLIENT } from './roles.js';
import { findActiveSupportSession } from './supportAccess.js';
// NOTE: supabaseAdmin.js is imported lazily inside the functions that need
// it — a static import would pull serverEnv.js -> $app/server, which does
// not resolve outside SvelteKit (and breaks node --test).

// The caps themselves live in ./vaultCaps.js — a client-safe module
// with no imports — because this file statically pulls the server
// chain ($app/server via supabaseAdmin) and browser components that
// state caps (the landing plan cards, Settings usage) must be able
// to import the constant without it. Re-exported here so existing
// server imports from vault.js keep working unchanged.
import { PLAN_VAULT_BYTES } from './vaultCaps.js';
export { PLAN_VAULT_BYTES, formatVaultCap } from './vaultCaps.js';

/** Unknown/absent plan falls back to the lowest cap rather than to unlimited. */
export const DEFAULT_VAULT_PLAN = 'solo';

/**
 * Per-plan client cap: distinct client_email values across the studio's
 * projects. null = unlimited. Enforced atomically by the trg_client_cap
 * trigger (migration 015) — never count-then-insert in app code.
 * @type {Record<string, number | null>}
 */
export const PLAN_CLIENT_CAP = {
	solo: 5,
	studio: 25,
	whitelabel: null
};

/** @type {Record<string, string>} */
export const PLAN_LABEL = {
	solo: 'Solo',
	studio: 'Studio',
	whitelabel: 'White-Label'
};

/**
 * @param {string|null|undefined} plan @returns {number|null} null = unlimited
 */
export function clientCapForPlan(plan) {
	const key = plan ?? DEFAULT_VAULT_PLAN;
	return key in PLAN_CLIENT_CAP ? PLAN_CLIENT_CAP[key] : PLAN_CLIENT_CAP[DEFAULT_VAULT_PLAN];
}

/** @param {string|null|undefined} plan @returns {string} */
export function planLabel(plan) {
	const key = plan ?? DEFAULT_VAULT_PLAN;
	return PLAN_LABEL[key] ?? PLAN_LABEL[DEFAULT_VAULT_PLAN];
}

/**
 * Studio-wide storage usage in bytes: sum of file_size across EVERY project
 * the studio owns. Released files and client uploads count — bytes are
 * bytes. This is the number the 100 GB / 500 GB / 2 TB tier caps apply to.
 * @param {any} admin @param {string} agencyId @returns {Promise<number>}
 */
export async function studioUsage(admin, agencyId) {
	// soft-delete: intentional — trashed files still occupy storage bytes
	// until permanent delete, so they count toward the cap.
	const { data, error } = await admin
		.from('project_files')
		.select('file_size, projects!inner(agency_id)')
		.eq('projects.agency_id', agencyId);
	if (error) throw new Error(`studio usage lookup failed: ${error.message}`);
	return (data || []).reduce(
		/** @param {number} sum @param {{file_size: number}} r */
		(sum, r) => sum + Number(r.file_size || 0),
		0
	);
}

/** @param {string|null|undefined} plan @returns {number} */
export function vaultCapForPlan(plan) {
	const key = plan ?? DEFAULT_VAULT_PLAN;
	return PLAN_VAULT_BYTES[key] ?? PLAN_VAULT_BYTES[DEFAULT_VAULT_PLAN];
}

/**
 * Per-plan client preview resolution (Google Flow mechanic: the K ladder).
 * Locked vault images are served to clients downscaled to the studio's plan
 * cap — sharp enough to review and approve, never the source file. The full
 * original releases only on payment, at every tier. Unknown/absent plan
 * falls back to the lowest rung, never to full resolution.
 *
 * The top rung is the upsell: White-Label alone reaches 4K. Never grant a
 * middle tier the top rung - the ceiling is what sells the upgrade.
 */
/** @type {Record<string, number>} */
export const PLAN_PREVIEW_IMAGE_PX = {
	solo: 1024,
	studio: 2048,
	whitelabel: 3840
};

/** @type {Record<number, string>} */
export const PREVIEW_PX_LABEL = {
	1024: '1K',
	2048: '2K',
	3840: '4K'
};

/** @param {string|null|undefined} plan @returns {number} */
export function previewImageCapForPlan(plan) {
	const key = plan ?? DEFAULT_VAULT_PLAN;
	return PLAN_PREVIEW_IMAGE_PX[key] ?? PLAN_PREVIEW_IMAGE_PX[DEFAULT_VAULT_PLAN];
}

/** @param {number} px @returns {string} */
export function previewImageLabel(px) {
	return PREVIEW_PX_LABEL[px] ?? `${px}px`;
}

/** @param {number} bytes @returns {string} */
export function formatBytes(bytes) {
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	let n = Number(bytes) || 0;
	let i = 0;
	while (n >= 1024 && i < units.length - 1) {
		n /= 1024;
		i += 1;
	}
	return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

/**
 * Canonical project access check.
 *
 * admin            -> always
 * agency           -> only the owning agency (project.agency_id === user.id)
 * client           -> only when their email matches project.client_email
 * anything else    -> denied
 *
 * @returns {Promise<{allowed: boolean, role: string|null, reason: string, supportView?: boolean, supportGate?: { agencyId: string, studioName: string, toggleOn: boolean }, supportSession?: { id: string, expiresAt: string }, studioName?: string, unresolved?: boolean}>}
 */
/**
 * @param {any} supabase @param {any} user @param {any} project
 * @returns {Promise<{allowed: boolean, role: string|null, reason: string, supportView?: boolean, supportGate?: { agencyId: string, studioName: string, toggleOn: boolean }, supportSession?: { id: string, expiresAt: string }, studioName?: string, unresolved?: boolean}>}
 */
export async function canAccessProject(supabase, user, project, adminOverride = null) {
	if (!user) return { allowed: false, role: null, reason: 'Not signed in.' };
	if (!project) return { allowed: false, role: null, reason: 'Project not found.' };

	const resolution = await resolveUserRole(supabase, user);
	const role = resolution.role;
	// R1 (auth-hardening 2026-12-03): an unresolved role lookup denies
	// at this gate — no leg below may grant on a defaulted role.
	if (!resolution.resolved) {
		return { allowed: false, role, reason: 'role unresolved', unresolved: true };
	}
	if (role === ROLE_ADMIN) {
		// Mode A (Oct 15 model) is untouched: inside the admin's OWN
		// workspace (projects carrying the admin's id as agency_id) the
		// admin keeps full working controls.
		if (project.agency_id === user.id) return { allowed: true, role, reason: 'admin' };
		// Support view (Ruling 2 + Architecture Addendum, 2026-10-29):
		// another studio's project renders for an admin only when the
		// studio opted in (allow_support_access) AND a live
		// support_sessions row exists for this (admin, agency) pair.
		// Without both, the verdict carries a supportGate so the route
		// renders the entry gate instead of project data. With both,
		// access is READ-ONLY: supportView rides the verdict and the
		// mutation gates (canManageVault, the hooks-level block, the
		// owner-only destructive predicates) refuse every write.
		try {
			const admin = adminOverride ?? (await import('./supabaseAdmin.js')).getAdminClient();
			const { data: studio } = await admin
				.from('users')
				.select('allow_support_access, studio_name, email')
				.eq('id', project.agency_id)
				.maybeSingle();
			const studioName = studio?.studio_name || studio?.email || 'this studio';
			if (!studio?.allow_support_access) {
				return {
					allowed: false,
					role,
					reason: 'support access off',
					supportGate: { agencyId: project.agency_id, studioName, toggleOn: false }
				};
			}
			const session = await findActiveSupportSession(admin, user.id, project.agency_id);
			if (!session) {
				return {
					allowed: false,
					role,
					reason: 'support session required',
					supportGate: { agencyId: project.agency_id, studioName, toggleOn: true }
				};
			}
			return {
				allowed: true,
				role,
				reason: 'support view',
				supportView: true,
				supportSession: { id: session.id, expiresAt: session.expires_at },
				studioName
			};
		} catch (e) {
			console.error('support access check failed:', e);
			return {
				allowed: false,
				role,
				reason: 'support check failed',
				supportGate: { agencyId: project.agency_id, studioName: 'this studio', toggleOn: false }
			};
		}
	}
	if (role === ROLE_AGENCY && project.agency_id === user.id) {
		return { allowed: true, role, reason: 'owning agency' };
	}
	if (role === ROLE_CLIENT && project.client_email && project.client_email.toLowerCase() === user.email?.toLowerCase()) {
		return { allowed: true, role, reason: 'project client' };
	}
	// Invite members: a signed-in user who accepted a magic invite link for
	// this project. Checked via the admin client because project_members is
	// deny-by-default under RLS. This is additive — the legacy client_email
	// match above keeps working for projects created before invites existed.
	//
	// SECURITY (N1, audit cycle 2): the membership leg caps the effective
	// role at 'client'. The caller's GLOBAL role (e.g. an agency subscriber
	// invited to another studio's project as a collaborator) must not carry
	// over — otherwise canManageVault() would let them upload/release from,
	// and issue invoices through, a studio they don't own, while
	// requireClientLeg() would 403 them on legitimate client actions.
	try {
		const admin = adminOverride ?? (await import('./supabaseAdmin.js')).getAdminClient();
		const { data: membership } = await admin
			.from('project_members')
			.select('project_id')
			.eq('project_id', project.id)
			.eq('user_id', user.id)
			.maybeSingle();
		if (membership) return { allowed: true, role: ROLE_CLIENT, reason: 'project member' };
	} catch (e) {
		console.error('canAccessProject membership check failed:', e);
	}
	return { allowed: false, role, reason: 'not entitled to this project' };
}

/** True when the caller may manage the vault (upload / release). */
/** @param {{allowed: boolean, role: string|null, reason: string, supportView?: boolean}} access */
export function canManageVault(access) {
	// Support view is read-only: a supportView verdict never manages.
	return access.allowed && !access.supportView && (access.role === ROLE_ADMIN || access.role === ROLE_AGENCY);
}

/**
 * True when the caller may perform management WRITES on the project
 * (Pass 2 Item 2 remediation, 2026-11-07): the generalized form of the
 * canManageVault shape. Support sessions NEVER authorize writes — a
 * supportView verdict is refused regardless of session state; the
 * admin's own workspace (verdict role admin, no supportView) and the
 * owning agency pass. Every project-keyed handler decides through
 * canAccessProject plus this predicate (writes), the verdict's allowed
 * flag (reads), or canRunDestructiveControls (destructive controls).
 * @param {{allowed: boolean, role: string|null, reason: string, supportView?: boolean}} access
 */
export function canWriteProject(access) {
	return access.allowed && !access.supportView && (access.role === ROLE_ADMIN || access.role === ROLE_AGENCY);
}

/**
 * Whether this access verdict is a read-only support view.
 * @param {any} access a canAccessProject verdict
 * @returns {boolean}
 */
export function isSupportView(access) {
	return !!access?.supportView;
}

/**
 * True when the caller's CLIENT leg is suspended for this project.
 *
 * Both client legs (client_email match and invite membership) resolve to
 * role ROLE_CLIENT in canAccessProject(), so one check covers both. Studio
 * legs (admin, owning agency) are never suspended — the studio keeps
 * working while the client sees the suspended wall.
 *
 * Pure — unit-tested in tests/vault.test.mjs.
 *
 * @param {{ client_suspended?: boolean } | null | undefined} project
 * @param {{allowed: boolean, role: string|null} | null | undefined} access
 */
export function isClientSuspended(project, access) {
	return !!project?.client_suspended && access?.allowed === true && access?.role === ROLE_CLIENT;
}

/**
 * Load a project row for a signed-in user.
 *
 * The user-scoped RLS policy on projects (`tenant_projects_select`) has no
 * member leg, so a magic-invite member's plain select returns nothing. This
 * helper tries the user-scoped load first, then falls back to an
 * admin-scoped load of THAT project id only, gated on a verified
 * project_members row for (project_id, user.id). Non-members learn nothing
 * new: the fallback returns null for them exactly like the RLS path.
 *
 * @param {any} supabase user-scoped client
 * @param {{ id?: string } | null} user
 * @param {string} projectId
 * @param {any} [adminOverride] test seam: injected admin client instead of getAdminClient()
 * @returns {Promise<{ project: any | null, viaMemberFallback: boolean }>}
 */
export async function loadProjectForUser(supabase, user, projectId, adminOverride = null) {
	const { data, error } = await supabase.from('projects').select('*').eq('id', projectId).single();
	if (!error && data) return { project: data, viaMemberFallback: false };
	if (!user?.id) return { project: null, viaMemberFallback: false };
	try {
		const admin = adminOverride ?? (await import('./supabaseAdmin.js')).getAdminClient();
		const { data: membership } = await admin
			.from('project_members')
			.select('project_id')
			.eq('project_id', projectId)
			.eq('user_id', user.id)
			.maybeSingle();
		if (!membership) {
			// Admin leg: an admin's user-scoped read finds only its own
			// projects, but support view needs the studio's project ROW
			// loaded so canAccessProject can render its verdict (gate or
			// read-only view). Loading is not entitlement — the access
			// check still decides, and its denial branches return no
			// project data to the client.
			const roleResolution = await resolveUserRole(supabase, user);
			if (roleResolution.role !== ROLE_ADMIN) return { project: null, viaMemberFallback: false };
			const { data: adminProj, error: adminErr } = await admin
				.from('projects')
				.select('*')
				.eq('id', projectId)
				.single();
			if (adminErr || !adminProj) return { project: null, viaMemberFallback: false };
			return { project: adminProj, viaMemberFallback: true };
		}
		const { data: proj, error: projErr } = await admin
			.from('projects')
			.select('*')
			.eq('id', projectId)
			.single();
		if (projErr || !proj) return { project: null, viaMemberFallback: false };
		return { project: proj, viaMemberFallback: true };
	} catch (e) {
		console.error('loadProjectForUser member fallback failed:', e);
		return { project: null, viaMemberFallback: false };
	}
}

// ---------------------------------------------------------------------------
// Server-side content sniffing
//
// The uploaded extension and the browser-supplied Content-Type are both
// attacker-controlled and are ignored. The type is derived from magic bytes
// only. Anything not provably safe to hand to a browser as inline content
// becomes `manifest`: the client sees name/size/type/icon and never the source.
// ---------------------------------------------------------------------------

/** @param {Uint8Array} b @param {number[]} sig @param {number} [offset] */
const startsWith = (b, sig, offset = 0) => {
	for (let i = 0; i < sig.length; i++) {
		if (b[offset + i] !== sig[i]) return false;
	}
	return true;
};

/** Types a browser may render inline from our origin without becoming a risk. */
const INLINE_SAFE = new Set([
	'image/png',
	'image/jpeg',
	'image/gif',
	'image/webp',
	'application/pdf',
	'video/mp4',
	'audio/mpeg'
]);

/**
 * @param {ArrayBuffer|Uint8Array} buffer first bytes of the uploaded file
 * @returns {{contentType: string, previewKind: 'image'|'pdf'|'video'|'audio'|'manifest'}}
 */
export function sniffContent(buffer) {
	const b = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || new ArrayBuffer(0));
	/** @param {number} n @param {number} [offset] */
	const ascii = (n, offset = 0) => {
		let s = '';
		for (let i = 0; i < n; i++) s += String.fromCharCode(b[offset + i] || 0);
		return s;
	};

	let contentType = 'application/octet-stream';

	if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) contentType = 'image/png';
	else if (startsWith(b, [0xff, 0xd8, 0xff])) contentType = 'image/jpeg';
	else if (ascii(4) === 'GIF8') contentType = 'image/gif';
	// RIFF container: 'RIFF' + 4 size bytes + form type at offset 8.
	else if (ascii(4) === 'RIFF' && ascii(4, 8) === 'WEBP') contentType = 'image/webp';
	else if (ascii(4) === '%PDF') contentType = 'application/pdf';
	else if (ascii(3) === 'ID3') contentType = 'audio/mpeg';
	else if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) contentType = 'audio/mpeg';
	// ISO-BMFF: 4 size bytes then 'ftyp' at offset 4.
	else if (ascii(4, 4) === 'ftyp') contentType = 'video/mp4';
	else if (startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) contentType = 'video/mp4';
	else if (startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || startsWith(b, [0x50, 0x4b, 0x05, 0x06])) {
		contentType = 'application/zip';
	} else if (startsWith(b, [0x1f, 0x8b])) contentType = 'application/gzip';
	else if (startsWith(b, [0x7f, 0x45, 0x4c, 0x46])) contentType = 'application/x-elf';
	else if (startsWith(b, [0x4d, 0x5a])) contentType = 'application/vnd.microsoft.portable-executable';
	else if (ascii(4) === '8BPS') contentType = 'image/vnd.adobe.photoshop';
	else if (ascii(7) === 'BLENDER') contentType = 'application/x-blender';

	// SVG and HTML are sniffed ONLY to keep them out of inline rendering. They
	// can carry <script>, so they are always downgraded to a manifest row and
	// are never handed to the browser as image/svg+xml or text/html.
	const head = ascii(512).trimStart().toLowerCase();
	if (
		head.startsWith('<svg') ||
		head.startsWith('<?xml') ||
		head.startsWith('<!doctype html') ||
		head.startsWith('<html')
	) {
		contentType = head.includes('<svg') ? 'image/svg+xml' : 'text/html';
		return { contentType, previewKind: 'manifest' };
	}

	const previewKind = INLINE_SAFE.has(contentType)
		? contentType === 'application/pdf'
			? 'pdf'
			: contentType.startsWith('image/')
				? 'image'
				: contentType.startsWith('video/')
					? 'video'
					: contentType.startsWith('audio/')
						? 'audio'
						: 'manifest'
		: 'manifest';

	return { contentType, previewKind };
}

/**
 * Headers for the single byte-serving path.
 *
 * Uploads are attacker-controlled and may be .html/.svg carrying script, an
 * .exe, or anything else. We therefore always:
 *   - force Content-Disposition: attachment (never inline)
 *   - set X-Content-Type-Options: nosniff (no MIME sniffing by the browser)
 *   - set an explicit Content-Type the browser cannot second-guess
 *   - apply a restrictive CSP and no-referrer as belt-and-braces
 */
/**
 * @param {string} contentType @param {string} fileName @param {string} [disposition]
 * @returns {Record<string, string>}
 */
export function vaultResponseHeaders(contentType, fileName, disposition = 'attachment') {
	const safeName = String(fileName || 'file').replace(/[^\w.\- ]+/g, '_').slice(0, 120);
	return {
		'Content-Type': contentType || 'application/octet-stream',
		'Content-Disposition': `${disposition}; filename="${safeName}"`,
		'X-Content-Type-Options': 'nosniff',
		'Content-Security-Policy': "default-src 'none'; sandbox",
		'X-Frame-Options': 'DENY',
		'Referrer-Policy': 'no-referrer',
		'Cache-Control': 'private, no-store'
	};
}
