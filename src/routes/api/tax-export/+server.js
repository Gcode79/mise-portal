// GET /api/tax-export?year=2026 | ?from=YYYY-MM-DD&to=YYYY-MM-DD
//
// Tax-time income export: paid invoices in the range → CSV download.
// Tenant isolation: agencies see only their own invoices; admins see all.
// Only paid invoices with a paid_at timestamp are included — income the
// studio actually received. Refunds/adjustments are not in v1 (stated in
// the dashboard copy).
import { error } from '@sveltejs/kit';
import { getAdminClient } from '$lib/supabaseAdmin.js';
import { getUserRole, ROLE_ADMIN, ROLE_AGENCY } from '$lib/roles.js';
import {
	parseExportRange,
	toTaxRows,
	appendTotals,
	toCsv,
	exportFilename
} from '$lib/taxExport.js';

export const GET = async ({ url, locals }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Not signed in.');
	const role = await getUserRole(locals.supabase, user);
	if (role !== ROLE_ADMIN && role !== ROLE_AGENCY) {
		throw error(403, 'Agencies only.');
	}

	let range;
	try {
		range = parseExportRange(url.searchParams);
	} catch (err) {
		throw error(400, err instanceof Error ? err.message : 'Invalid range.');
	}

	const admin = getAdminClient();
	// Fetch one row past the cap: a tax document must never silently omit
	// income. If the range holds more than EXPORT_ROW_LIMIT paid invoices,
	// refuse with a clear message instead of shipping a truncated file.
	const EXPORT_ROW_LIMIT = 5000;
	let query = admin
		.from('invoices')
		.select(
			'id, amount_cents, currency, paid_at, projects(project_name, client_email), project_milestones(title)'
		)
		.eq('status', 'paid')
		.not('paid_at', 'is', null)
		.gte('paid_at', range.from.toISOString())
		.lt('paid_at', range.to.toISOString())
		.order('paid_at', { ascending: true })
		.limit(EXPORT_ROW_LIMIT + 1);
	if (role === ROLE_AGENCY) {
		query = query.eq('agency_id', user.id);
	}
	const { data, error: dbError } = await query;
	if (dbError) {
		console.error('tax export query failed:', dbError.message);
		throw error(500, 'Could not build the export.');
	}
	if ((data || []).length > EXPORT_ROW_LIMIT) {
		throw error(
			400,
			`This range has more than ${EXPORT_ROW_LIMIT.toLocaleString()} paid invoices. Narrow the date range and export in parts — a tax export never silently drops rows.`
		);
	}

	const csv = toCsv(appendTotals(toTaxRows(data || [])));
	return new Response(csv, {
		headers: {
			'Content-Type': 'text/csv; charset=utf-8',
			'Content-Disposition': `attachment; filename="${exportFilename(range.label)}"`,
			'Cache-Control': 'no-store'
		}
	});
};
