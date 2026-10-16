// src/lib/contracts.js
//
// Contracts + e-signature (v1).
//
// A contract is a project-scoped agreement the client signs in the portal.
// Tight v1: no redlining/negotiation, no multiple signers, no third-party
// e-sign integration, no PDF generation (the signed view is printable).
//
// Tamper-evidence: signing stores a sha256 over the canonical signing string.
// verifyContract() recomputes it, so any post-sign edit to the body is
// detectable. Signed contracts are immutable at the app layer. Honest threat
// model: this detects app-level and accidental edits, not a malicious
// database writer (who could recompute the hash). HMAC with a server-side
// secret is the v2 hardening.

import { createHash } from 'node:crypto';
import { isArchivedProject } from '$lib/projectGuards.js';

/** Contract statuses. */
export const CONTRACT_DRAFT = 'draft';
export const CONTRACT_SENT = 'sent';
export const CONTRACT_SIGNED = 'signed';
export const CONTRACT_VOID = 'void';

/**
 * Human label for a contract status — the pill copy for both seats.
 * The raw enum never renders (cycle-3 board Q1-2).
 * @param {string} status @returns {string}
 */
export function contractStatusLabel(status) {
	switch (status) {
		case CONTRACT_DRAFT:
			return 'Draft';
		case CONTRACT_SENT:
			return 'Awaiting signature';
		case CONTRACT_SIGNED:
			return 'Signed';
		case CONTRACT_VOID:
			return 'Void';
		default:
			return status;
	}
}

/**
 * Log a signature lifecycle event to the append-only audit table.
 * Events are immutable — no updates or deletes.
/**
 * Log a signature event to the immutable audit table.
 * Schema: id, project_id, user_id, ip_address, user_agent, consent_timestamp, document_hash.
 * RLS enforces INSERT-only by authenticated clients, SELECT-only by studio owners.
 * @param {any} admin - Supabase client
 * @param {object} event
 * @param {string} event.projectId
 * @param {string} event.userId
 * @param {string | null} [event.ipAddress] - From CF-Connecting-IP header
 * @param {string | null} [event.userAgent]
 * @param {string} [event.consentTimestamp] - ISO timestamp
 * @param {string} event.documentHash
 */
export async function logSignatureEvent(admin, {
	projectId,
	userId,
	ipAddress = null,
	userAgent = null,
	consentTimestamp = new Date().toISOString(),
	documentHash
}) {
	const { error } = await admin
		.from('signature_audit_log')
		.insert({
			project_id: projectId,
			user_id: userId,
			ip_address: ipAddress,
			user_agent: userAgent ? String(userAgent).slice(0, 500) : null,
			consent_timestamp: consentTimestamp,
			document_hash: documentHash
		});
	// Tolerate pre-051 schema (table doesn't exist yet)
	if (error && !/signature_audit_log/i.test(error.message)) {
		throw new Error(`signature audit log failed: ${error.message}`);
	}
}

/**
 * Get the audit history for a project (for the Certificate). When a
 * document hash is given, the history is scoped to that document —
 * a certificate shows its own contract's events, never the whole
 * project's.
 * @param {any} admin
 * @param {string} projectId
 * @param {string} [documentHash]
 * @returns {Promise<Array<any>>}
 */
export async function getSignatureEvents(admin, projectId, documentHash) {
	let query = admin
		.from('signature_audit_log')
		.select('*')
		.eq('project_id', projectId);
	if (documentHash) query = query.eq('document_hash', documentHash);
	const { data, error } = await query.order('created_at', { ascending: true });
	if (error) {
		if (/signature_audit_log/i.test(error.message)) return [];
		throw new Error(`audit history failed: ${error.message}`);
	}
	return data ?? [];
}

/**
 * The canonical signing string. Every field that the signature attests to,
 * joined unambiguously. Pure — unit tested.
 * @param {{ id: string, body: string, signerName: string, signerEmail: string, signedAt: string }} params
 */
export function canonicalSigningString({ id, body, signerName, signerEmail, signedAt }) {
	// signed_at is a timestamptz. At signing time the value hashed is a
	// JS ISO string ("2026-10-10T14:26:00.123Z"); Postgres returns the
	// stored value reformatted ("2026-10-10T14:26:00.123+00:00"), so a
	// verbatim re-hash at verify time could NEVER match — every real
	// certificate reported VERIFICATION FAILED. Normalize through one
	// shared step so both sides hash the identical string. An
	// unparseable value falls back to verbatim (verification then
	// fails closed, as before, rather than throwing).
	const parsed = new Date(signedAt);
	const when = Number.isNaN(parsed.getTime()) ? signedAt : parsed.toISOString();
	return ['mise-contract-v1', id, body, signerName, signerEmail, when].join('\n');
}

/**
 * sha256 hex of the canonical signing string. Pure — unit tested.
 * @param {{ id: string, body: string, signerName: string, signerEmail: string, signedAt: string }} parts
 */
export function computeSignatureHash(parts) {
	return createHash('sha256').update(canonicalSigningString(parts), 'utf8').digest('hex');
}

/**
 * Recompute the signature hash and compare with the stored one. Returns false
 * for anything that is not a verifiable signed contract. Pure — unit tested.
 * @param {{ status: string, signature_hash?: string | null, body?: string, signer_name?: string | null, signer_email?: string | null, signed_at?: string | null, id?: string }} contract
 */
export function verifyContract(contract) {
	if (!contract || contract.status !== CONTRACT_SIGNED) return false;
	if (!contract.signature_hash || !contract.body || !contract.signer_name || !contract.signer_email || !contract.signed_at || !contract.id) {
		return false;
	}
	const recomputed = computeSignatureHash({
		id: contract.id,
		body: contract.body,
		signerName: contract.signer_name,
		signerEmail: contract.signer_email,
		signedAt: contract.signed_at
	});
	return recomputed === contract.signature_hash;
}

/**
 * Load the project for a contract mutation, failing closed on archived or
 * missing projects. Mirrors the retainer pattern: the archived check is a JS
 * property read, never a query filter.
 * @param {any} admin
 * @param {string} projectId
 */
async function loadWritableProject(admin, projectId) {
	const { data: project, error } = await admin
		.from('projects')
		.select('id, agency_id, client_email, project_name, is_archived')
		.eq('id', projectId)
		.maybeSingle();
	if (error) throw new Error(`project lookup failed: ${error.message}`);
	if (!project) throw new Error('Project not found.');
	if (isArchivedProject(project)) {
		/** @type {any} */
		const err = new Error('This project has been archived and is no longer mutable.');
		err.code = 'ARCHIVED';
		throw err;
	}
	return project;
}

/**
 * @param {any} admin
 * @param {string} projectId
 * @param {string} actionType
 * @param {string} description
 */
async function logActivity(admin, projectId, actionType, description) {
	await admin.from('project_activities').insert({
		project_id: projectId,
		action_type: actionType,
		description
	});
}

/**
 * Create a draft contract. Studio-only (enforced by the route).
 * @param {any} admin
 * @param {{ projectId: string, agencyId: string, title: string, body: string }} params
 */
export async function createContract(admin, { projectId, agencyId, title, body }) {
	const cleanTitle = String(title ?? '').trim();
	const cleanBody = String(body ?? '').trim();
	if (!cleanTitle) throw new Error('Contract title is required.');
	if (!cleanBody) throw new Error('Contract body is required.');
	if (cleanTitle.length > 200) throw new Error('Contract title is too long (max 200 characters).');
	if (cleanBody.length > 50000) throw new Error('Contract body is too long (max 50,000 characters).');

	const project = await loadWritableProject(admin, projectId);

	const { data, error } = await admin
		.from('contracts')
		.insert({
			agency_id: agencyId,
			project_id: project.id,
			title: cleanTitle,
			body: cleanBody,
			status: CONTRACT_DRAFT
		})
		.select()
		.single();
	if (error) throw new Error(`contract creation failed: ${error.message}`);

	await logActivity(admin, project.id, 'contract_created', `Contract drafted: ${cleanTitle}`);
	return data;
}

/**
 * Send a draft contract to the client. Draft -> sent only.
 * @param {any} admin
 * @param {string} contractId
 * @param {string | null} [projectId]
 */
export async function sendContract(admin, contractId, projectId = null) {
	const { data: contract, error: lookupError } = await admin
		.from('contracts')
		.select('id, project_id, title, status')
		.eq('id', contractId)
		.maybeSingle();
	if (lookupError) throw new Error(`contract lookup failed: ${lookupError.message}`);
	if (!contract) throw new Error('Contract not found.');
	if (projectId && contract.project_id !== projectId) {
		throw new Error('Contract not found.');
	}
	if (contract.status !== CONTRACT_DRAFT) {
		throw new Error(`Only draft contracts can be sent (current: ${contract.status}).`);
	}
	await loadWritableProject(admin, contract.project_id);

	const { data, error } = await admin
		.from('contracts')
		.update({ status: CONTRACT_SENT, sent_at: new Date().toISOString() })
		.eq('id', contractId)
		.eq('status', CONTRACT_DRAFT)
		.select()
		.single();
	if (error) throw new Error(`contract send failed: ${error.message}`);
	if (!data) throw new Error('Contract was modified concurrently; please retry.');

	await logActivity(admin, contract.project_id, 'contract_sent', `Contract sent for signing: ${contract.title}`);

	return data;
}

/**
 * Client signs a sent contract. The typed name must be non-empty and the
 * signer email must match the authenticated client's email — no signing as
 * someone else. Sent -> signed only; the body is frozen from here on.
 * @param {any} admin
 * @param {{ contractId: string, projectId?: string | null, signerName: string, signerEmail: string, ip?: string | null, userAgent?: string | null }} params
 */
/**
 * @param {any} admin
 * @param {{ contractId: string, projectId?: string | null, signerName: string, signerEmail: string, ip?: string | null, userAgent?: string | null, signatureImage?: string | null, userId?: string | null, consentTimestamp?: string | null }} params
 */
export async function signContract(admin, { contractId, projectId = null, signerName, signerEmail, ip = null, userAgent = null, signatureImage = null, userId = null, consentTimestamp = null }) {
	const cleanName = String(signerName ?? '').trim();
	const cleanEmail = String(signerEmail ?? '').trim().toLowerCase();
	if (!cleanName) throw new Error('Please type your full name to sign.');
	if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('A valid signer email is required.');

	const { data: contract, error: lookupError } = await admin
		.from('contracts')
		.select('id, project_id, title, body, status')
		.eq('id', contractId)
		.maybeSingle();
	if (lookupError) throw new Error(`contract lookup failed: ${lookupError.message}`);
	if (!contract) throw new Error('Contract not found.');
	// Verify the contract belongs to the project in the URL before mutating
	// anything — a mismatched id is rejected here, never signed-then-rejected.
	if (projectId && contract.project_id !== projectId) {
		throw new Error('Contract not found.');
	}
	if (contract.status !== CONTRACT_SENT) {
		throw new Error(`Only sent contracts can be signed (current: ${contract.status}).`);
	}
	const project = await loadWritableProject(admin, contract.project_id);
	// The signer must be the project's client — compare against the project
	// record, not caller-supplied data.
	const projectClientEmail = String(project.client_email ?? '').trim().toLowerCase();
	if (!projectClientEmail || projectClientEmail !== cleanEmail) {
		throw new Error('The signer email does not match this project\u2019s client.');
	}

	const signedAt = new Date().toISOString();
	const signatureHash = computeSignatureHash({
		id: contract.id,
		body: contract.body,
		signerName: cleanName,
		signerEmail: cleanEmail,
		signedAt
	});

	/** @type {Record<string, any>} */
	const updatePayload = {
			status: CONTRACT_SIGNED,
			signed_at: signedAt,
			signer_name: cleanName,
			signer_email: cleanEmail,
			signature_hash: signatureHash,
			signed_ip: ip,
			signed_user_agent: userAgent ? String(userAgent).slice(0, 500) : null
		};
		// signature_image column exists from migration 049; tolerate pre-049 schema
		if (signatureImage) {
			updatePayload.signature_image = signatureImage;
		}
		const { data, error } = await admin
			.from('contracts')
			.update(updatePayload)
			.eq('id', contractId)
			.eq('status', CONTRACT_SENT)
			.select()
			.single();
		if (error) {
			// If the column doesn't exist yet (pre-049), retry without it
			if (signatureImage && /signature_image/i.test(error.message)) {
				delete updatePayload.signature_image;
				const retry = await admin
					.from('contracts')
					.update(updatePayload)
					.eq('id', contractId)
					.eq('status', CONTRACT_SENT)
					.select()
					.single();
				if (retry.error) throw new Error(`contract signing failed: ${retry.error.message}`);
				if (!retry.data) throw new Error('Contract was modified concurrently; please retry.');
				return retry.data;
			}
			throw new Error(`contract signing failed: ${error.message}`);
		}
	if (!data) throw new Error('Contract was modified concurrently; please retry.');

	await logActivity(
		admin,
		contract.project_id,
		'contract_signed',
		`Contract signed by ${cleanName}: ${contract.title}`
	);

	// Immutable audit log: project_id, user_id, IP (CF-Connecting-IP), consent, document hash
	// RLS enforces INSERT-only by the authenticated signer.
	if (userId) {
		await logSignatureEvent(admin, {
			projectId: contract.project_id,
			userId,
			ipAddress: ip,
			userAgent,
			consentTimestamp: consentTimestamp ?? signedAt,
			documentHash: signatureHash
		});
	}

	return data;
}

/**
 * Void a contract. Drafts and sent contracts can be voided; signed contracts
 * are immutable (the legal record must not be rewritable).
 * @param {any} admin
 * @param {string} contractId
 * @param {string | null} [projectId]
 */
export async function voidContract(admin, contractId, projectId = null) {
	const { data: contract, error: lookupError } = await admin
		.from('contracts')
		.select('id, project_id, title, status')
		.eq('id', contractId)
		.maybeSingle();
	if (lookupError) throw new Error(`contract lookup failed: ${lookupError.message}`);
	if (!contract) throw new Error('Contract not found.');
	if (projectId && contract.project_id !== projectId) {
		throw new Error('Contract not found.');
	}
	if (contract.status === CONTRACT_SIGNED) {
		throw new Error('Signed contracts are immutable and cannot be voided.');
	}
	if (contract.status === CONTRACT_VOID) {
		throw new Error('Contract is already void.');
	}
	await loadWritableProject(admin, contract.project_id);

	const { data, error } = await admin
		.from('contracts')
		.update({ status: CONTRACT_VOID, voided_at: new Date().toISOString() })
		.eq('id', contractId)
		.in('status', [CONTRACT_DRAFT, CONTRACT_SENT])
		.select()
		.single();
	if (error) throw new Error(`contract void failed: ${error.message}`);
	if (!data) throw new Error('Contract was modified concurrently; please retry.');

	await logActivity(admin, contract.project_id, 'contract_voided', `Contract voided: ${contract.title}`);
	return data;
}

/**
 * Update a draft contract's title/body. Rejected for any non-draft status —
 * the body is frozen once sent (and the signature covers it once signed).
 * @param {any} admin
 * @param {string} contractId
 * @param {{ title?: string, body?: string }} params
 */
export async function updateDraftContract(admin, contractId, { title, body }) {
	const { data: contract, error: lookupError } = await admin
		.from('contracts')
		.select('id, project_id, status')
		.eq('id', contractId)
		.maybeSingle();
	if (lookupError) throw new Error(`contract lookup failed: ${lookupError.message}`);
	if (!contract) throw new Error('Contract not found.');
	if (contract.status !== CONTRACT_DRAFT) {
		throw new Error(`Only draft contracts can be edited (current: ${contract.status}).`);
	}
	await loadWritableProject(admin, contract.project_id);

	const patch = {};
	if (title !== undefined) {
		const cleanTitle = String(title).trim();
		if (!cleanTitle) throw new Error('Contract title is required.');
		if (cleanTitle.length > 200) throw new Error('Contract title is too long (max 200 characters).');
		patch.title = cleanTitle;
	}
	if (body !== undefined) {
		const cleanBody = String(body).trim();
		if (!cleanBody) throw new Error('Contract body is required.');
		if (cleanBody.length > 50000) throw new Error('Contract body is too long (max 50,000 characters).');
		patch.body = cleanBody;
	}
	if (Object.keys(patch).length === 0) throw new Error('Nothing to update.');

	const { data, error } = await admin
		.from('contracts')
		.update(patch)
		.eq('id', contractId)
		.eq('status', CONTRACT_DRAFT)
		.select()
		.single();
	if (error) throw new Error(`contract update failed: ${error.message}`);
	if (!data) throw new Error('Contract was modified concurrently; please retry.');
	return data;
}

/** List a project's contracts, newest first. Includes the body so the client
 * can read before signing (access is gated by canAccessProject in the
 * callers, same as invoices).
 * @param {any} admin
 * @param {string} projectId
 */
export async function listContracts(admin, projectId) {
	// signature_image from migration 049; tolerate pre-049 schema
	let selectCols = 'id, title, body, status, created_at, sent_at, signed_at, signer_name, signer_email, signature_hash, signature_image';
	let { data, error } = await admin
		.from('contracts')
		.select(selectCols)
		.eq('project_id', projectId)
		.order('created_at', { ascending: false });
	if (error && /signature_image/i.test(error.message)) {
		// Pre-049 schema: retry without the new column
		selectCols = 'id, title, body, status, created_at, sent_at, signed_at, signer_name, signer_email, signature_hash';
		const retry = await admin
			.from('contracts')
			.select(selectCols)
			.eq('project_id', projectId)
			.order('created_at', { ascending: false });
		data = retry.data;
		error = retry.error;
	}
	if (error) throw new Error(`contract listing failed: ${error.message}`);
	return data ?? [];
}

/** Get a single contract with its full signing record.
 * @param {any} admin
 * @param {string} contractId
 */
export async function getContract(admin, contractId) {
	const { data, error } = await admin
		.from('contracts')
		.select('*')
		.eq('id', contractId)
		.maybeSingle();
	if (error) throw new Error(`contract lookup failed: ${error.message}`);
	return data;
}
