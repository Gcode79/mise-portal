import { errorText } from './log.js';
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
export const DEFAULT_TTL_DAYS = 14;
export const DEFAULT_MAX_USES = 5;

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
	if (error) { console.error('createInvite failed:', errorText(error)); throw new Error('createInvite failed.'); }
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
	if (error) { console.error('getInviteByToken failed:', errorText(error)); throw new Error('getInviteByToken failed.'); }
	return data;
}

/**
 * Detect the RPC's 'invite_not_usable' raise. PostgREST surfaces a
 * PL/pgSQL RAISE EXCEPTION as code P0001 with the message text.
 * @param {any} err
 */
export function isInviteNotUsableError(err) {
	return !!err && err.code === 'P0001' && /invite_not_usable/.test(err.message ?? '');
}

/**
 * Accept an invite for a signed-in user. Idempotent per user (re-joining is
 * a no-op).
 *
 * Atomicity: the member insert and the guarded capacity claim run inside
 * ONE PostgreSQL transaction (public.accept_project_invite, migration 022).
 * A crash between claim and insert is impossible — there is no between —
 * so a use can never be burned without its member row. The checks here are
 * fast fail-closed gates; the RPC re-validates everything (revoked, expiry,
 * capacity pin) inside the transaction as defense in depth.
 *
 * @param {any} admin
 * @param {InviteRow} invite
 * @param {{ id: string, email?: string | null }} user
 * @returns {Promise<{ joined: boolean, alreadyMember: boolean }>}
 */
export async function acceptInvite(admin, invite, user) {
	// Already a member? Nothing to do — do not burn a use. (Fast path; the
	// RPC enforces the same inside the transaction for the race case.)
	const { data: existing } = await admin
		.from('project_members')
		.select('project_id')
		.eq('project_id', invite.project_id)
		.eq('user_id', user.id)
		.maybeSingle();
	if (existing) return { joined: false, alreadyMember: true };

	if (!isInviteUsable(invite)) throw new Error('This invite link is no longer valid.');

	/** @param {number} claimedUses */
	const callRpc = async (claimedUses) => {
		const { data, error } = await admin.rpc('accept_project_invite', {
			p_invite_id: invite.id,
			p_project_id: invite.project_id,
			p_user_id: user.id,
			p_email: user.email ?? null,
			p_claimed_uses: claimedUses
		});
		if (error) {
			const wrapped = /** @type {Error & { code?: string }} */ (new Error(error.message || 'accept_project_invite failed'));
			wrapped.code = error.code;
			throw wrapped;
		}
		const row = Array.isArray(data) ? data[0] : data;
		return { joined: !!row?.joined, alreadyMember: !!row?.already_member };
	};

	try {
		return await callRpc(invite.uses ?? 0);
	} catch (err) {
		if (!isInviteNotUsableError(err)) throw err;
		// The claim didn't take: either a concurrent accept moved `uses`
		// past our pin (transient contention) or the row died between our
		// read and the call. Re-read once and retry transparently; if the
		// invite is genuinely dead, report it as invalid.
		const { data: fresh } = await admin
			.from('project_invites')
			.select('id, project_id, expires_at, revoked_at, max_uses, uses, created_at')
			.eq('id', invite.id)
			.maybeSingle();
		if (!isInviteUsable(fresh)) throw new Error('This invite link is no longer valid.');
		try {
			return await callRpc(fresh.uses ?? 0);
		} catch (retryErr) {
			if (isInviteNotUsableError(retryErr)) throw new Error('This invite link is no longer valid.');
			throw retryErr;
		}
	}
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
	if (error) { console.error('revokeInvite failed:', errorText(error)); throw new Error('revokeInvite failed.'); }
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
	if (error) { console.error('listInvites failed:', errorText(error)); throw new Error('listInvites failed.'); }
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
	if (error) { console.error('listMembers failed:', errorText(error)); throw new Error('listMembers failed.'); }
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
	if (error) { console.error('removeMember failed:', errorText(error)); throw new Error('removeMember failed.'); }
	return !!data;
}
