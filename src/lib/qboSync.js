// src/lib/qboSync.js
// Push Mise invoices to QuickBooks Online.
//
// HARD RULE: nothing in here may throw into a billing path. A QuickBooks
// outage must never fail an invoice issue, a payment, or a void — those are
// money paths and QuickBooks is a nice-to-have mirror. Every entry point here
// catches, records the outcome in quickbooks_sync_log, and returns.
import { isFeatureEnabled, FLAG_QUICKBOOKS_SYNC } from './features.js';
import {
	ensureQboAccessToken,
	qboRequest,
	getQboConnection
} from './quickbooks.js';
import {
	buildInvoicePayload,
	buildVoidPayload,
	buildCustomerPayload,
	customerQueryByEmail,
	miseDocNumber
} from './qboMapping.js';

/**
 * Is QuickBooks sync active for this studio?
 * @param {string|null|undefined} agencyId @returns {Promise<{ok: true, admin: any, conn: any}|{ok: false}>}
 */
async function activeFor(agencyId) {
	if (!agencyId) return { ok: false };
	if (!(await isFeatureEnabled(FLAG_QUICKBOOKS_SYNC))) return { ok: false };
	const { getAdminClient } = await import('./supabaseAdmin.js');
	const admin = getAdminClient();
	const conn = await getQboConnection(admin, agencyId);
	if (!conn) return { ok: false };
	return { ok: true, admin, conn };
}

/**
 * Record the outcome. Never throws — a log failure must not mask the real one.
 * @param {any} admin @param {{agencyId: string, invoiceId: string, event: string, status: string, qboInvoiceId?: string|null, docNumber?: string|null, error?: string|null}} row
 */
async function logResult(admin, row) {
	try {
		await admin.from('quickbooks_sync_log').upsert(
			{
				agency_id: row.agencyId,
				invoice_id: row.invoiceId,
				event: row.event,
				status: row.status,
				qbo_invoice_id: row.qboInvoiceId ?? null,
				doc_number: row.docNumber ?? null,
				error_message: row.error ? String(row.error).slice(0, 500) : null,
				updated_at: new Date().toISOString()
			},
			{ onConflict: 'invoice_id,event' }
		);
	} catch (e) {
		console.error('qbo sync log write failed:', /** @type {any} */ (e)?.message);
	}
}

/**
 * Resolve the QBO customer for this client, creating one when missing.
 * @param {string} accessToken @param {any} conn @param {any} project @param {string|null} clientName
 * @returns {Promise<string>} the QBO CustomerRef id
 */
async function resolveCustomer(accessToken, conn, project, clientName) {
	const email = project?.client_email;
	if (!email) throw new Error('project has no client email to match on');

	const query = customerQueryByEmail(email);
	const found = await qboRequest(accessToken, conn.environment, conn.realm_id, '/query', {
		query: `select * from Customer where ${query} maxresults 1`
	});
	const existing = found?.QueryResponse?.Customer?.[0];
	if (existing?.Id) return existing.Id;

	const created = await qboRequest(accessToken, conn.environment, conn.realm_id, '/customer', {
		body: buildCustomerPayload({ email, name: clientName })
	});
	if (!created?.Customer?.Id) throw new Error('QuickBooks did not return a created customer id');
	return created.Customer.Id;
}

/**
 * Find the QBO invoice we previously pushed, by our deterministic DocNumber.
 * @param {string} accessToken @param {any} conn @param {string} miseInvoiceId
 * @returns {Promise<string|null>}
 */
async function findPushedInvoice(accessToken, conn, miseInvoiceId) {
	const docNumber = miseDocNumber(miseInvoiceId);
	const found = await qboRequest(accessToken, conn.environment, conn.realm_id, '/query', {
		query: `select * from Invoice where DocNumber = '${docNumber}' maxresults 1`
	});
	return found?.QueryResponse?.Invoice?.[0]?.Id ?? null;
}

/**
 * Sync one Mise invoice to QuickBooks for the given event.
 * @param {{agencyId: string, invoice: any, project: any, event: 'created'|'paid'|'voided', clientName?: string|null}} args
 * @returns {Promise<{synced: boolean, qboInvoiceId?: string|null, reason?: string}>}
 */
export async function syncInvoiceToQbo({ agencyId, invoice, project, event, clientName = null }) {
	/** @type {any} */
	let admin = null;
	try {
		const state = await activeFor(agencyId);
		if (!state.ok) return { synced: false, reason: 'inactive' };
		admin = state.admin;
		const { conn } = state;

		const { serverEnv } = await import('./serverEnv.js');
		const { env } = serverEnv();
		if (!env.INTUIT_CLIENT_ID || !env.INTUIT_CLIENT_SECRET) {
			await logResult(admin, { agencyId, invoiceId: invoice.id, event, status: 'skipped', error: 'Intuit not configured' });
			return { synced: false, reason: 'not_configured' };
		}

		const accessToken = await ensureQboAccessToken(admin, agencyId, {
			clientId: env.INTUIT_CLIENT_ID,
			clientSecret: env.INTUIT_CLIENT_SECRET
		});

		// Void needs the doc we already pushed; nothing to push if there is none.
		if (event === 'voided') {
			const qboId = await findPushedInvoice(accessToken, conn, invoice.id);
			if (!qboId) {
				await logResult(admin, { agencyId, invoiceId: invoice.id, event, status: 'skipped', error: 'no pushed invoice to void' });
				return { synced: false, reason: 'not_previously_pushed' };
			}
			await qboRequest(accessToken, conn.environment, conn.realm_id, `/invoice/${qboId}`, {
				method: 'POST',
				body: buildVoidPayload()
			});
			await logResult(admin, { agencyId, invoiceId: invoice.id, event, status: 'synced', qboInvoiceId: qboId });
			return { synced: true };
		}

		const qboCustomerId = await resolveCustomer(accessToken, conn, project, clientName);
		const payload = buildInvoicePayload({ invoice, project, clientName, qboCustomerId });

		const existingId = await findPushedInvoice(accessToken, conn, invoice.id);
		let qboId = existingId;
		if (existingId) {
			// Idempotent replay: update the document we already created.
			const updated = await qboRequest(accessToken, conn.environment, conn.realm_id, `/invoice/${existingId}`, {
				method: 'POST',
				body: { ...payload, Id: existingId, SyncToken: undefined, sparse: true }
			});
			qboId = updated?.Invoice?.Id ?? existingId;
		} else {
			const created = await qboRequest(accessToken, conn.environment, conn.realm_id, '/invoice', {
				body: payload
			});
			qboId = created?.Invoice?.Id ?? null;
			if (!qboId) throw new Error('QuickBooks did not return a created invoice id');
		}

		await logResult(admin, {
			agencyId,
			invoiceId: invoice.id,
			event,
			status: 'synced',
			qboInvoiceId: qboId,
			docNumber: payload.DocNumber
		});
		return { synced: true, qboInvoiceId: qboId };
	} catch (e) {
		const message = /** @type {any} */ (e)?.message || 'sync failed';
		console.error(`qbo sync (${event}) failed for invoice ${invoice?.id}:`, message);
		if (admin) {
			await logResult(admin, { agencyId, invoiceId: invoice?.id, event, status: 'failed', error: message });
		}
		// Deliberately swallowed: billing must proceed regardless.
		return { synced: false, reason: 'failed' };
	}
}