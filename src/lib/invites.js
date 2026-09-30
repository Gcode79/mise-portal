// src/lib/invites.js
//
// Magic invite links. Server-only: every helper takes the admin client
// (service_role) because project_invites / project_members are deny-by-
// default under RLS and all access is gated in code.
//
// Token contract:
//   * 256-bit random, base64url-encoded (~43 chars, unguessable).
//   * Only the SHA-256 hex hash is stored. The raw token exists only in the
//     issued URL — a database read never reveals a usable link.
//   * Web Crypto is used (not node:crypto) so this runs on Cloudflare
//     Workers, Node, and the browser alike.

const TOKEN_BYTES = 32;
const DEFAULT_TTL_DAYS = 14;
const DEFAULT_MAX_USES = 5;

/** @param {Uint8Array} bytes */
function base64url(bytes) {
	let s = '';
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Generate a fresh 256-bit invite token. */
export async function newInviteToken() {
	return base64url(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));
}

/** SHA-256 hex of a token — the only form ever stored.
 * @param {string} token
 */
export async function hashInviteToken(token) {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * @typedef {object} InviteRow
 * @property {string} id
 * @property {string} project_id
 * @property {string | null} [expires_at]
 * @property {string | null} [revoked_at]
 * @property {number} [uses]
 * @property {number} [max_uses]
 * @property {string} [created_at]
 */

/**
 * Whether an invite row is currently usable.
 * Pure — unit-tested in tests/invites.test.mjs.
 * @param {InviteRow | null | undefined} invite
 * @param {Date} [now]
 */
export function isInviteUsable(invite, now = new Date()) {
	if (!invite) return false;
	if (invite.revoked_at) return false;
	if (invite.expires_at && new Date(invite.expires_at) <= now) return false;
	if (
		typeof invite.uses === 'number' &&
		typeof invite.max_uses === 'number' &&
		invite.uses >= invite.max_uses
	) {
		return false;
	}
	return true;
}

/**
 * Create an invite for a project. The caller must have verified the actor
 * owns the project (agency_id === user.id).
 * @param {any} admin
 * @param {{ projectId: string, createdBy: string, ttlDays?: number, maxUses?: number }} args
 * @returns the row plus the raw token (shown once — never stored).
 */
export async function createInvite(
	admin,
	{ projectId, createdBy, ttlDays = DEFAULT_TTL_DAYS, maxUses = DEFAULT_MAX_USES }
) {
	const token = await newInviteToken();
	const token_hash = await hashInviteToken(token);
	const expires_at = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000).toISOString();

	const { data, error } = await admin
		.from('project_invites')
		.insert({ project_id: projectId, token_hash, expires_at, max_uses: maxUses, created_by: createdBy })
		.select('id, project_id, expires_at, max_uses, uses, created_at')
		.single();
	if (error) throw new Error(`createInvite failed: ${error.message}`);
	return { invite: data, token };
}

/** Load an invite by raw token, or null when unknown.
 * @param {any} admin
 * @param {string} token
 * @returns {Promise<InviteRow | null>}
 */
export async function getInviteByToken(admin, token) {
	const token_hash = await hashInviteToken(token);
	const { data, error } = await admin
		.from('project_invites')
		.select('id, project_id, expires_at, revoked_at, max_uses, uses, created_at')
		.eq('token_hash', token_hash)
		.maybeSingle();
	if (error) throw new Error(`getInviteByToken failed: ${error.message}`);
	return data;
}

/**
 * PostgREST filter for the guarded invite claim: the row must not be expired
 * at claim time. A NULL expires_at means "never expires" (same rule as
 * isInviteUsable). Pure — unit-tested.
 * @param {Date} [now]
 */
export function inviteClaimExpiryFilter(now = new Date()) {
	return `expires_at.is.null,expires_at.gt.${now.toISOString()}`;
}

/**
 * Accept an invite for a signed-in user. Idempotent per user (re-joining is
 * a no-op), and the uses increment is guarded so concurrent accepts cannot
 * overshoot max_uses.
 *
 * A failed membership write must never burn a use: the claim is released
 * with a guarded decrement (only when no concurrent claim moved `uses`
 * further — otherwise the row is left untouched rather than clobbered).
 *
 * @param {any} admin
 * @param {InviteRow} invite
 * @param {{ id: string, email?: string | null }} user
 * @returns {Promise<{ joined: boolean, alreadyMember: boolean }>}
 */
export async function acceptInvite(admin, invite, user) {
	// Already a member? Nothing to do — do not burn a use.
	const { data: existing } = await admin
		.from('project_members')
		.select('project_id')
		.eq('project_id', invite.project_id)
		.eq('user_id', user.id)
		.maybeSingle();
	if (existing) return { joined: false, alreadyMember: true };

	if (!isInviteUsable(invite)) throw new Error('This invite link is no longer valid.');

	// Guarded increment: only succeeds while uses < max_uses, not revoked, and
	// not expired. The expiry re-check closes the race between the
	// isInviteUsable() check above and this write.
	const claimedUses = (invite.uses ?? 0) + 1;
	const { data: claimed, error: claimErr } = await admin
		.from('project_invites')
		.update({ uses: claimedUses })
		.eq('id', invite.id)
		.eq('uses', invite.uses ?? 0)
		.is('revoked_at', null)
		.or(inviteClaimExpiryFilter())
		.select('id')
		.maybeSingle();
	if (claimErr) throw new Error(`acceptInvite claim failed: ${claimErr.message}`);
	if (!claimed) throw new Error('This invite link is no longer valid.');

	const { error: memberErr } = await admin.from('project_members').upsert(
		{ project_id: invite.project_id, user_id: user.id, email: user.email ?? null },
		{ onConflict: 'project_id,user_id' }
	);
	if (memberErr) {
		// Release the claimed use so a transient membership failure does not
		// burn it and lock the invitee out. Guarded: only decrements when
		// `uses` is still exactly what we claimed (no concurrent accept moved
		// it) — otherwise the row is left alone rather than clobbered.
		const { error: releaseErr } = await admin
			.from('project_invites')
			.update({ uses: claimedUses - 1 })
			.eq('id', invite.id)
			.eq('uses', claimedUses);
		if (releaseErr) console.error('acceptInvite claim release failed:', releaseErr);
		throw new Error(`acceptInvite member insert failed: ${memberErr.message}`);
	}
	return { joined: true, alreadyMember: false };
}

/** Revoke an invite (sets revoked_at). Returns true when a row was revoked.
 * @param {any} admin
 * @param {string} inviteId
 * @param {string} projectId
 */
export async function revokeInvite(admin, inviteId, projectId) {
	const { data, error } = await admin
		.from('project_invites')
		.update({ revoked_at: new Date().toISOString() })
		.eq('id', inviteId)
		.eq('project_id', projectId)
		.is('revoked_at', null)
		.select('id')
		.maybeSingle();
	if (error) throw new Error(`revokeInvite failed: ${error.message}`);
	return !!data;
}

/** Active (non-revoked) invites for a project, newest first.
 * @param {any} admin
 * @param {string} projectId
 * @returns {Promise<InviteRow[]>}
 */
export async function listInvites(admin, projectId) {
	const { data, error } = await admin
		.from('project_invites')
		.select('id, expires_at, revoked_at, max_uses, uses, created_at')
		.eq('project_id', projectId)
		.order('created_at', { ascending: false });
	if (error) throw new Error(`listInvites failed: ${error.message}`);
	return data ?? [];
}

/** Members of a project.
 * @param {any} admin
 * @param {string} projectId
 */
export async function listMembers(admin, projectId) {
	const { data, error } = await admin
		.from('project_members')
		.select('user_id, email, joined_at')
		.eq('project_id', projectId)
		.order('joined_at', { ascending: true });
	if (error) throw new Error(`listMembers failed: ${error.message}`);
	return data ?? [];
}

/** Remove a member from a project. Returns true when a row was removed.
 * @param {any} admin
 * @param {string} projectId
 * @param {string} userId
 */
export async function removeMember(admin, projectId, userId) {
	const { data, error } = await admin
		.from('project_members')
		.delete()
		.eq('project_id', projectId)
		.eq('user_id', userId)
		.select('user_id')
		.maybeSingle();
	if (error) throw new Error(`removeMember failed: ${error.message}`);
	return !!data;
}
