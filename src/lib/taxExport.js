// src/lib/taxExport.js — Tax-time income export, v1.
//
// Paid invoices → CSV for a year or custom date range. Pure functions —
// no database, no network, fully unit-tested. The API route owns auth and
// the invoice query; this module owns range parsing, row shaping, totals,
// and RFC 4180 CSV generation.
//
// Tight v1 scope: paid invoices only (refunds/adjustments not included),
// UTC day boundaries (stated in the UI), no accounting integrations, no PDF.

import { csvField as csvCell } from './messages.js';

export const TAX_CSV_HEADERS = [
	'Paid date',
	'Invoice ID',
	'Project',
	'Client email',
	'Milestone',
	'Amount',
	'Currency'
];

/**
 * Parse the export range from URL search params. Accepts:
 *   ?year=2026            → the full calendar year (UTC)
 *   ?from=2026-01-01&to=2026-12-31  → inclusive custom range (UTC)
 * Returns { from: Date, to: Date, label } where the range is
 * [from, to) — to is the day after the last included date.
 * Throws on invalid input.
 */
/**
 * @param {URLSearchParams} searchParams
 * @returns {{ from: Date, to: Date, label: string }}
 */
export function parseExportRange(searchParams) {
	/** @param {string} k @returns {string} */
	const get = (k) => (searchParams.get(k) || '').trim();
	const yearRaw = get('year');
	const fromRaw = get('from');
	const toRaw = get('to');

	if (yearRaw) {
		if (!/^\d{4}$/.test(yearRaw)) throw new Error('Year must be YYYY.');
		const year = Number(yearRaw);
		if (year < 2000 || year > 2100) throw new Error('Year out of range.');
		return {
			from: new Date(Date.UTC(year, 0, 1)),
			to: new Date(Date.UTC(year + 1, 0, 1)),
			label: String(year)
		};
	}
	if (fromRaw || toRaw) {
		if (!fromRaw || !toRaw) throw new Error('Both from and to dates are required.');
		if (!/^\d{4}-\d{2}-\d{2}$/.test(fromRaw) || !/^\d{4}-\d{2}-\d{2}$/.test(toRaw)) {
			throw new Error('Dates must be YYYY-MM-DD.');
		}
		const from = new Date(`${fromRaw}T00:00:00Z`);
		const to = new Date(`${toRaw}T00:00:00Z`);
		if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
			throw new Error('Invalid date.');
		}
		if (to < from) throw new Error('The end date must not be before the start date.');
		// Cap custom ranges at 366 days — a runaway range is a slow query.
		if (to.getTime() - from.getTime() > 366 * 86400 * 1000) {
			throw new Error('Custom ranges are capped at one year; use the year export for more.');
		}
		to.setUTCDate(to.getUTCDate() + 1); // inclusive end → exclusive bound
		return { from, to, label: `${fromRaw}_to_${toRaw}` };
	}
	// Default: the current UTC year.
	const year = new Date().getUTCFullYear();
	return {
		from: new Date(Date.UTC(year, 0, 1)),
		to: new Date(Date.UTC(year + 1, 0, 1)),
		label: String(year)
	};
}

/**
 * Shape raw invoice rows (with projects + project_milestones joins) into
 * export rows. Pure — the cents→dollars math is unit-tested.
 * @param {any[]} invoices
 * @returns {any[]}
 */
export function toTaxRows(invoices) {
	return (invoices || []).map(
		/** @param {any} inv @returns {any} */
		(inv) => ({
		paidDate: isoDate(inv.paid_at),
		invoiceId: inv.id,
		project: inv.projects?.project_name ?? '',
		clientEmail: inv.projects?.client_email ?? '',
		milestone: inv.project_milestones?.title ?? '',
		amountCents: inv.amount_cents,
		currency: (inv.currency || 'usd').toUpperCase()
	}));
}

/** @param {any} timestamptz @returns {string} */
function isoDate(timestamptz) {
	if (!timestamptz) return '';
	const d = new Date(timestamptz);
	return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

/** Append one TOTAL row per currency present. Pure. @param {any[]} rows @returns {any[]} */
export function appendTotals(rows) {
	const totals = new Map();
	for (const r of rows) {
		totals.set(r.currency, (totals.get(r.currency) || 0) + r.amountCents);
	}
	const out = [...rows];
	for (const [currency, cents] of [...totals.entries()].sort()) {
		out.push({
			paidDate: '',
			invoiceId: '',
			project: `TOTAL (${currency})`,
			clientEmail: '',
			milestone: '',
			amountCents: cents,
			currency,
			isTotal: true
		});
	}
	return out;
}

/**
 * RFC 4180 CSV. Fields containing comma/quote/newline are quoted with
 * internal quotes doubled. As spreadsheet formula-injection mitigation,
 * text fields starting with = + - @ (or tab/CR) get a leading single
 * quote — Excel/Sheets treat it as a text marker and hide it.
 * @param {any[]} rows @returns {string}
 */
export function toCsv(rows) {
	const lines = [TAX_CSV_HEADERS.map(csvCell).join(',')];
	for (const r of rows) {
		lines.push(
			[
				r.paidDate,
				r.invoiceId,
				r.project,
				r.clientEmail,
				r.milestone,
				(r.amountCents / 100).toFixed(2),
				r.currency
			]
				.map(csvCell)
				.join(',')
		);
	}
	return lines.join('\r\n') + '\r\n';
}

// csvCell is imported from ./messages.js (findings #6): the transcript
// export and this tax export share ONE cell escaper — RFC 4180 quoting
// plus the spreadsheet formula-injection guard — so the two CSV
// surfaces can never drift apart again. Behaviour is unchanged.

/** Safe download filename for the range label. @param {any} label @returns {string} */
export function exportFilename(label) {
	const safe = String(label).replace(/[^0-9a-zA-Z_-]/g, '');
	return `mise-income-${safe || 'export'}.csv`;
}
