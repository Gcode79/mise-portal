// tests/helpers/fake-admin-client.mjs
//
// Test double for $lib/supabaseAdmin.js, used ONLY by
// tests/webhook-money-paths.test.mjs through its own module hooks.
// An in-memory PostgREST-shaped client: table state lives on
// globalThis.__fakeAdmin so a test can seed rows, drive the real
// webhook handler, and inspect what the handler actually did —
// which RPCs it called with which arguments, which rows it updated
// directly, which claims it inserted, which activities it wrote.
//
// The RPC responder is set by the test; by default it returns the
// post-fix row shapes. State TRUTH for the RPCs themselves lives in
// the SQL fixtures (tests/webhook-rpc-sql.test.mjs) — this double
// never pretends to be the database functions.

function state() {
	if (!globalThis.__fakeAdmin) {
		globalThis.__fakeAdmin = {
			tables: {
				invoices: new Map(),
				projects: new Map(),
				users: new Map(),
				project_files: [],
				processed_stripe_events: new Set(),
				project_activities: []
			},
			rpcCalls: [],
			directUpdates: [],
			rpcResponder: null
		};
	}
	return globalThis.__fakeAdmin;
}

export function resetFakeAdmin() {
	const s = state();
	s.tables.invoices.clear();
	s.tables.projects.clear();
	s.tables.users.clear();
	s.tables.project_files = [];
	s.tables.processed_stripe_events = new Set();
	s.tables.project_activities = [];
	s.rpcCalls = [];
	s.directUpdates = [];
	s.rpcResponder = null;
	return s;
}

function matches(row, filters) {
	return filters.every(([col, val]) => {
		if (val && typeof val === 'object' && '__in' in val) return val.__in.includes(row[col]);
		return row[col] === val;
	});
}

function builder(table) {
	const s = state();
	const filters = [];
	let mode = 'select';
	let payload = null;
	const b = {
		select: () => b,
		eq: (col, val) => {
			filters.push([col, val]);
			return b;
		},
		in: (col, vals) => {
			filters.push([col, { __in: vals }]);
			return b;
		},
		update: (obj) => {
			mode = 'update';
			payload = obj;
			return b;
		},
		insert: (row) => {
			mode = 'insert';
			payload = row;
			return b;
		},
		maybeSingle: async () => {
			if (mode === 'update') {
				s.directUpdates.push({ table, payload, filters });
				const rows = [...(s.tables[table]?.values?.() ?? s.tables[table] ?? [])].filter((r) =>
					matches(r, filters)
				);
				for (const r of rows) Object.assign(r, payload);
				return { data: rows[0] ?? null, error: null };
			}
			const rows = [...(s.tables[table]?.values?.() ?? s.tables[table] ?? [])].filter((r) =>
				matches(r, filters)
			);
			return { data: rows[0] ?? null, error: null };
		},
		single: async () => {
			const rows = [...(s.tables[table]?.values?.() ?? s.tables[table] ?? [])].filter((r) =>
				matches(r, filters)
			);
			return { data: rows[0] ?? null, error: null };
		},
		then: (resolve) => {
			if (mode === 'insert') {
				if (table === 'processed_stripe_events') {
					if (s.tables.processed_stripe_events.has(payload.event_id)) {
						return resolve({
							data: null,
							error: { code: '23505', message: 'duplicate key value violates unique constraint' }
						});
					}
					s.tables.processed_stripe_events.add(payload.event_id);
					return resolve({ data: [payload], error: null });
				}
				if (table === 'project_activities') {
					s.tables.project_activities.push(payload);
					return resolve({ data: [payload], error: null });
				}
				return resolve({ data: [payload], error: null });
			}
			if (mode === 'update') {
				s.directUpdates.push({ table, payload, filters });
				const rows = [...(s.tables[table]?.values?.() ?? s.tables[table] ?? [])].filter((r) =>
					matches(r, filters)
				);
				for (const r of rows) Object.assign(r, payload);
				return resolve({ data: rows, error: null });
			}
			const rows = [...(s.tables[table]?.values?.() ?? s.tables[table] ?? [])].filter((r) =>
				matches(r, filters)
			);
			return resolve({ data: rows, error: null });
		}
	};
	return b;
}

export function getAdminClient() {
	const s = state();
	return {
		from: (table) => builder(table),
		rpc: async (name, args) => {
			s.rpcCalls.push({ name, args });
			if (s.rpcResponder) return s.rpcResponder(name, args);
			if (name === 'apply_invoice_payment')
				return {
					data: [{ claimed: true, already_paid: false, released_count: 0, file_names: [] }],
					error: null
				};
			if (name === 'apply_invoice_refund')
				return { data: [{ claimed: true, transitioned: false, relocked_count: 0, notice: null }], error: null };
			if (name === 'apply_invoice_dispute')
				return {
					data: [{ claimed: true, transitioned: false, relocked_count: 0, new_status: 'paid', notice: null }],
					error: null
				};
			return { data: [], error: null };
		}
	};
}
