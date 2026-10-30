// src/lib/webhookHealth.js
//
// Pure shaping for /admin/webhooks (W2-6). Two stored feeds:
//   processed_stripe_events — delivery claims, aggregated by the
//     webhook_event_stats view (migration 063) in SQL, shaped here.
//   platform_dunning_events — the W2-2 ledger, counted here.
// Nothing else about webhook health is stored anywhere, and the
// page says so — these functions invent nothing: no health score,
// no failure counts (failures leave no claim row by design).

/**
 * @param {Array<{ type: string, total: number | string, last_24h: number | string, last_7d: number | string, last_at: string }>} rows view rows
 * @returns {{ types: Array<any>, totalEvents: number, last24h: number, last7d: number, typeCount: number, lastEventAt: string | null }}
 */
export function shapeWebhookStats(rows) {
	const types = (rows ?? [])
		.map((r) => ({
			type: r.type,
			total: Number(r.total) || 0,
			last24h: Number(r.last_24h) || 0,
			last7d: Number(r.last_7d) || 0,
			lastAt: r.last_at
		}))
		.sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
	return {
		types,
		totalEvents: types.reduce((s, t) => s + t.total, 0),
		last24h: types.reduce((s, t) => s + t.last24h, 0),
		last7d: types.reduce((s, t) => s + t.last7d, 0),
		typeCount: types.length,
		lastEventAt: types[0]?.lastAt ?? null
	};
}

/**
 * @param {Array<{ event_type: string, event_created_at: string }>} rows dunning ledger rows
 * @returns {Array<{ type: string, count: number, lastAt: string }>}
 */
export function summarizeLedgerEvents(rows) {
	/** @type {Map<string, { type: string, count: number, lastAt: string }>} */
	const byType = new Map();
	for (const r of rows ?? []) {
		const entry = byType.get(r.event_type) ?? { type: r.event_type, count: 0, lastAt: r.event_created_at };
		entry.count += 1;
		if (r.event_created_at > entry.lastAt) entry.lastAt = r.event_created_at;
		byType.set(r.event_type, entry);
	}
	return [...byType.values()].sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt)));
}
