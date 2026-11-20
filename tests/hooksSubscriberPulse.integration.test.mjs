// tests/hooksSubscriberPulse.integration.test.mjs
//
// Integration tests for the Subscriber Pulse activity touch in the REAL
// src/hooks.server.js handle() (pulse-v1-spec §2, remediated form:
// guarded conditional UPDATE + waitUntil/await completion).
//
// How the stubbing works: this file registers its own module
// customization hooks (the same node:module register() mechanism as
// tests/helpers/register-alias.mjs, scoped to this file's process
// because the shared helper is not ours to change) substituting
// $lib/supabaseClient.js and $lib/supabaseAdmin.js with fakes driven by
// globalThis.__pulseHookHarness — the same globalThis pattern as
// tests/helpers/fake-email.mjs. Everything else hooks.server.js imports
// is the real module ($lib/studioDomains.js, $lib/projectGuards.js,
// $lib/subscriberPulse.js, @sveltejs/kit).
//
// The admin fake is a stateful in-memory users store whose update path
// HONORS the WHERE guard (stored last_active_at IS NULL OR older than
// the cutoff parsed out of the .or() filter) and applies check+write as
// one synchronous step, modelling the database's row-lock
// serialization. These tests prove the hook issues the guarded form and
// handles both outcomes; they do not re-prove Postgres semantics.
//
// Run with: npm test  (node --test tests/)

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// ---------------------------------------------------------------------------
// Module substitution — must register BEFORE hooks.server.js is imported.
// ---------------------------------------------------------------------------

const fakeSessionModule = `
export function getSupabase() { return globalThis.__pulseHookHarness.sessionClient; }
`;
const fakeAdminModule = `
export function getAdminClient() { return globalThis.__pulseHookHarness.adminClient; }
`;
const substitutionHooks = `
const fakes = {
	'$lib/supabaseClient.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeSessionModule))},
	'$lib/supabaseAdmin.js': ${JSON.stringify('data:text/javascript,' + encodeURIComponent(fakeAdminModule))}
};
export async function resolve(specifier, context, nextResolve) {
	if (Object.prototype.hasOwnProperty.call(fakes, specifier)) {
		return { url: fakes[specifier], shortCircuit: true };
	}
	return nextResolve(specifier, context);
}
`;
register('data:text/javascript,' + encodeURIComponent(substitutionHooks));

const { handle } = await import('../src/hooks.server.js');

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

const HOUR_MS = 60 * 60 * 1000;

/**
 * Chainable PostgREST-shaped builder over the harness store. Supports
 * exactly the chains hooks.server.js issues: the users gate select
 * (.select().eq().single()) and the Pulse guarded update
 * (.update().eq().or().select(), awaited).
 */
class FakeBuilder {
	/** @param {any} harness @param {string} table */
	constructor(harness, table) {
		this.h = harness;
		this.table = table;
		/** @type {string | null} */ this.op = null;
		/** @type {Record<string, any> | null} */ this.updateObj = null;
		/** @type {[string, any][]} */ this.filters = [];
		/** @type {string | null} */ this.orFilter = null;
		this.selectAfterUpdate = false;
	}
	/** @param {string} _cols */
	select(_cols) {
		if (this.op === 'update') this.selectAfterUpdate = true;
		else this.op = 'select';
		return this;
	}
	/** @param {Record<string, any>} obj */
	update(obj) {
		this.op = 'update';
		this.updateObj = obj;
		return this;
	}
	/** @param {string} col @param {any} val */
	eq(col, val) {
		this.filters.push([col, val]);
		return this;
	}
	/** @param {string} str */
	or(str) {
		this.orFilter = str;
		return this;
	}
	async single() {
		const { rows, error } = await this.exec();
		return { data: rows[0] ?? null, error };
	}
	async maybeSingle() {
		const { rows, error } = await this.exec();
		return { data: rows[0] ?? null, error };
	}
	/** Thenable: awaiting the builder executes it, like supabase-js. */
	then(onFulfilled, onRejected) {
		return this.exec()
			.then(({ rows, error }) => ({
				data: this.op === 'update' ? (this.selectAfterUpdate ? rows : null) : rows,
				error
			}))
			.then(onFulfilled, onRejected);
	}
	async exec() {
		const h = this.h;
		const row = h.store.users.find((/** @type {any} */ u) =>
			this.filters.every(([c, v]) => u[c] === v)
		);
		if (this.op !== 'update') {
			return { rows: row ? [row] : [], error: null };
		}
		// Guarded update. The optional gate models a slow database so the
		// lifecycle tests can observe completion ordering.
		if (h.updateGate) await h.updateGate;
		if (h.updateBehavior === 'error') {
			h.updateLog.push({ setValue: this.updateObj?.last_active_at, rowsAffected: 0, errored: true });
			return { rows: [], error: { message: h.updateErrorMessage } };
		}
		if (h.updateBehavior === 'reject') {
			throw new Error(h.updateErrorMessage);
		}
		// Check + apply in ONE synchronous step (the row-lock model).
		let rowsAffected = 0;
		if (row && this.orFilter) {
			const cutoff = /last_active_at\.lt\.([^\s,]+)/.exec(this.orFilter)?.[1] ?? null;
			const nullOk = /last_active_at\.is\.null/.test(this.orFilter) && row.last_active_at == null;
			const ltOk =
				cutoff != null && row.last_active_at != null && row.last_active_at < cutoff;
			if (nullOk || ltOk) {
				Object.assign(row, this.updateObj);
				rowsAffected = 1;
			}
		}
		h.updateLog.push({
			setValue: this.updateObj?.last_active_at,
			orFilter: this.orFilter,
			filters: this.filters,
			rowsAffected
		});
		return { rows: rowsAffected ? [row] : [], error: null };
	}
}

/**
 * @param {{ authUser: any, record: Record<string, any>, storedLastActiveAt?: string | null }} opts
 */
function makeHarness({ authUser, record, storedLastActiveAt = null }) {
	/** @type {any} */
	const harness = {
		store: {
			users: [{ id: authUser.id, email: authUser.email, ...record, last_active_at: storedLastActiveAt }]
		},
		/** @type {{ setValue: string, orFilter?: string, filters?: [string, any][], rowsAffected: number, errored?: boolean }[]} */
		updateLog: [],
		/** @type {Promise<void> | null} */ updateGate: null,
		/** @type {'ok' | 'error' | 'reject'} */ updateBehavior: 'ok',
		updateErrorMessage: 'db down',
		sessionClient: null,
		adminClient: null
	};
	harness.sessionClient = {
		auth: {
			getUser: async () => ({ data: { user: authUser } }),
			signOut: async () => ({})
		},
		/** @param {string} t */
		from: (t) => new FakeBuilder(harness, t)
	};
	harness.adminClient = {
		/** @param {string} t */
		from: (t) => new FakeBuilder(harness, t)
	};
	return harness;
}

/** @param {string} [path] @param {any} [platform] */
function makeEvent(path = '/', platform = undefined) {
	const url = new URL(`https://miseportal.com${path}`);
	/** @type {any} */
	const event = {
		url,
		request: new Request(url, { method: 'GET' }),
		cookies: {},
		locals: {},
		params: {}
	};
	if (platform !== undefined) event.platform = platform;
	return event;
}

const resolveOk = async () => new Response('ok', { status: 200 });

function captureConsole() {
	const errors = /** @type {string[]} */ ([]);
	const logs = /** @type {string[]} */ ([]);
	const origError = console.error;
	const origLog = console.log;
	console.error = (...args) => errors.push(args.map(String).join(' '));
	console.log = (...args) => logs.push(args.map(String).join(' '));
	return {
		errors,
		logs,
		restore() {
			console.error = origError;
			console.log = origLog;
		}
	};
}

/** @returns {{ promise: Promise<void>, release: () => void }} */
function makeGate() {
	/** @type {() => void} */
	let release = () => {};
	const promise = new Promise((res) => {
		release = res;
	});
	return { promise, release };
}

const AGENCY = { id: 'u-agency', email: 'agency@example.com' };
const agencyRecord = { role: 'agency', deleted_at: null, suspended_at: null };

// ---------------------------------------------------------------------------
// Role gating
// ---------------------------------------------------------------------------

describe('pulse touch — role gating', () => {
	it('agency session issues exactly one guarded update from a single captured timestamp', async () => {
		const cap = captureConsole();
		try {
			const harness = makeHarness({ authUser: AGENCY, record: agencyRecord });
			globalThis.__pulseHookHarness = harness;
			const event = makeEvent('/');
			const res = await handle({ event, resolve: resolveOk });
			assert.equal(res.status, 200);
			assert.equal(event.locals.user?.email, AGENCY.email);
			assert.equal(harness.updateLog.length, 1);
			const call = harness.updateLog[0];
			assert.equal(call.rowsAffected, 1);
			assert.deepEqual(call.filters, [['email', AGENCY.email]]);
			// The guarded form: NULL-or-older-than-cutoff, and the cutoff
			// is exactly one hour before the SET value — proof that one
			// captured timestamp drove both.
			const m = /^last_active_at\.is\.null,last_active_at\.lt\.(.+)$/.exec(call.orFilter ?? '');
			assert.ok(m, `unexpected or-filter: ${call.orFilter}`);
			assert.equal(Date.parse(call.setValue) - Date.parse(m[1]), HOUR_MS);
			assert.equal(harness.store.users[0].last_active_at, call.setValue);
			assert.deepEqual(cap.errors, []);
		} finally {
			cap.restore();
		}
	});

	it('client session issues no update', async () => {
		const harness = makeHarness({
			authUser: { id: 'u-client', email: 'client@example.com' },
			record: { role: 'client', deleted_at: null, suspended_at: null }
		});
		globalThis.__pulseHookHarness = harness;
		const event = makeEvent('/');
		const res = await handle({ event, resolve: resolveOk });
		assert.equal(res.status, 200);
		assert.equal(harness.updateLog.length, 0);
		assert.equal(harness.store.users[0].last_active_at, null);
	});

	it('admin session issues no update', async () => {
		const harness = makeHarness({
			authUser: { id: 'u-admin', email: 'admin@example.com' },
			record: { role: 'admin', deleted_at: null, suspended_at: null }
		});
		globalThis.__pulseHookHarness = harness;
		const event = makeEvent('/');
		const res = await handle({ event, resolve: resolveOk });
		assert.equal(res.status, 200);
		assert.equal(event.locals.user?.role, 'admin');
		assert.equal(harness.updateLog.length, 0);
	});
});

// ---------------------------------------------------------------------------
// Deleted / suspended sessions (gate nulled the session before the touch)
// ---------------------------------------------------------------------------

describe('pulse touch — deleted / suspended sessions', () => {
	it('deleted account: no update issued, session nulled', async () => {
		const cap = captureConsole();
		try {
			const harness = makeHarness({
				authUser: AGENCY,
				record: { role: 'agency', deleted_at: '2026-11-01T00:00:00.000Z', suspended_at: null }
			});
			globalThis.__pulseHookHarness = harness;
			// /login path: the deletion gate nulls the session without
			// throwing the redirect, so handle() completes.
			const event = makeEvent('/login');
			const res = await handle({ event, resolve: resolveOk });
			assert.equal(res.status, 200);
			assert.equal(event.locals.user, null);
			assert.equal(harness.updateLog.length, 0);
		} finally {
			cap.restore();
		}
	});

	it('suspended account: no update issued, session nulled', async () => {
		const cap = captureConsole();
		try {
			const harness = makeHarness({
				authUser: AGENCY,
				record: { role: 'agency', deleted_at: null, suspended_at: '2026-11-01T00:00:00.000Z' }
			});
			globalThis.__pulseHookHarness = harness;
			const event = makeEvent('/login');
			const res = await handle({ event, resolve: resolveOk });
			assert.equal(res.status, 200);
			assert.equal(event.locals.user, null);
			assert.equal(harness.updateLog.length, 0);
		} finally {
			cap.restore();
		}
	});
});

// ---------------------------------------------------------------------------
// Failure handling — a failed touch is logged, the request never fails
// ---------------------------------------------------------------------------

describe('pulse touch — failure handling', () => {
	it('update error result: request still resolves, failure logged, exactly one attempt', async () => {
		const cap = captureConsole();
		try {
			const harness = makeHarness({ authUser: AGENCY, record: agencyRecord });
			harness.updateBehavior = 'error';
			harness.updateErrorMessage = 'db down';
			globalThis.__pulseHookHarness = harness;
			const event = makeEvent('/');
			const res = await handle({ event, resolve: resolveOk });
			assert.equal(res.status, 200);
			assert.equal(event.locals.user?.email, AGENCY.email);
			assert.equal(harness.updateLog.length, 1);
			assert.ok(
				cap.errors.some((e) => e.includes('pulse activity touch failed:') && e.includes('db down')),
				`expected touch failure log, got: ${JSON.stringify(cap.errors)}`
			);
			assert.equal(harness.store.users[0].last_active_at, null);
		} finally {
			cap.restore();
		}
	});

	it('update rejection: request still resolves, failure logged', async () => {
		const cap = captureConsole();
		try {
			const harness = makeHarness({ authUser: AGENCY, record: agencyRecord });
			harness.updateBehavior = 'reject';
			harness.updateErrorMessage = 'connection reset';
			globalThis.__pulseHookHarness = harness;
			const event = makeEvent('/');
			const res = await handle({ event, resolve: resolveOk });
			assert.equal(res.status, 200);
			assert.ok(
				cap.errors.some((e) => e.includes('pulse activity touch failed:')),
				`expected touch failure log, got: ${JSON.stringify(cap.errors)}`
			);
			assert.equal(harness.store.users[0].last_active_at, null);
		} finally {
			cap.restore();
		}
	});
});

// ---------------------------------------------------------------------------
// Guard outcomes — zero rows is a success-no-op
// ---------------------------------------------------------------------------

describe('pulse touch — guard outcomes', () => {
	it('zero-row (stored value still fresh): no error logged, no retry, value unchanged', async () => {
		const cap = captureConsole();
		try {
			const fresh = new Date(Date.now() - 5 * 60 * 1000).toISOString();
			const harness = makeHarness({
				authUser: AGENCY,
				record: agencyRecord,
				storedLastActiveAt: fresh
			});
			globalThis.__pulseHookHarness = harness;
			const event = makeEvent('/');
			const res = await handle({ event, resolve: resolveOk });
			assert.equal(res.status, 200);
			assert.equal(harness.updateLog.length, 1, 'exactly one guarded attempt, no retry');
			assert.equal(harness.updateLog[0].rowsAffected, 0);
			assert.equal(harness.store.users[0].last_active_at, fresh);
			assert.deepEqual(
				cap.errors.filter((e) => e.includes('pulse activity touch failed')),
				[]
			);
		} finally {
			cap.restore();
		}
	});
});

// ---------------------------------------------------------------------------
// Completion lifecycle
// ---------------------------------------------------------------------------

describe('pulse touch — completion lifecycle', () => {
	it('waitUntil: promise registered, handle returns without awaiting it, the touch still settles and writes', async () => {
		const cap = captureConsole();
		try {
			const harness = makeHarness({ authUser: AGENCY, record: agencyRecord });
			const gate = makeGate();
			harness.updateGate = gate.promise;
			globalThis.__pulseHookHarness = harness;
			/** @type {Promise<any>[]} */
			const registered = [];
			const platform = {
				ctx: {
					/** @param {Promise<any>} p */
					waitUntil(p) {
						registered.push(p);
					}
				}
			};
			const event = makeEvent('/', platform);
			const res = await handle({ event, resolve: resolveOk });
			assert.equal(res.status, 200);
			assert.equal(registered.length, 1, 'touch promise registered with waitUntil exactly once');
			// handle() returned while the touch was still gated/pending.
			assert.equal(harness.updateLog.length, 0);
			assert.equal(harness.store.users[0].last_active_at, null);
			gate.release();
			await registered[0];
			assert.equal(harness.updateLog.length, 1);
			assert.equal(harness.updateLog[0].rowsAffected, 1);
			assert.equal(harness.store.users[0].last_active_at, harness.updateLog[0].setValue);
		} finally {
			cap.restore();
		}
	});

	it('no platform context: the fallback waits — handle returns only after the touch settles', async () => {
		const harness = makeHarness({ authUser: AGENCY, record: agencyRecord });
		const gate = makeGate();
		harness.updateGate = gate.promise;
		globalThis.__pulseHookHarness = harness;
		const event = makeEvent('/');
		let settled = false;
		const pending = handle({ event, resolve: resolveOk }).then((r) => {
			settled = true;
			return r;
		});
		await new Promise((r) => setTimeout(r, 25));
		assert.equal(settled, false, 'handle must not return while the touch is gated');
		assert.equal(harness.store.users[0].last_active_at, null);
		gate.release();
		const res = await pending;
		assert.equal(res.status, 200);
		assert.equal(settled, true);
		// By the time handle() returned, the touch had fully landed.
		assert.equal(harness.updateLog.length, 1);
		assert.equal(harness.store.users[0].last_active_at, harness.updateLog[0].setValue);
	});

	it('rejecting touch under waitUntil: no request error, no unhandled rejection', async () => {
		const cap = captureConsole();
		/** @type {any[]} */
		const unhandled = [];
		const onUnhandled = (/** @type {any} */ e) => unhandled.push(e);
		process.on('unhandledRejection', onUnhandled);
		try {
			const harness = makeHarness({ authUser: AGENCY, record: agencyRecord });
			harness.updateBehavior = 'reject';
			harness.updateErrorMessage = 'connection reset';
			globalThis.__pulseHookHarness = harness;
			/** @type {Promise<any>[]} */
			const registered = [];
			const platform = {
				ctx: {
					/** @param {Promise<any>} p */
					waitUntil(p) {
						registered.push(p);
					}
				}
			};
			const event = makeEvent('/', platform);
			const res = await handle({ event, resolve: resolveOk });
			assert.equal(res.status, 200);
			assert.equal(registered.length, 1);
			// The registered promise itself must resolve (the touch
			// catches its own failures) — awaiting it must not throw.
			await registered[0];
			await new Promise((r) => setTimeout(r, 10));
			assert.ok(
				cap.errors.some((e) => e.includes('pulse activity touch failed:')),
				`expected touch failure log, got: ${JSON.stringify(cap.errors)}`
			);
			assert.deepEqual(unhandled, []);
		} finally {
			process.off('unhandledRejection', onUnhandled);
			cap.restore();
		}
	});
});

// ---------------------------------------------------------------------------
// Concurrency — the guard serializes racing requests
// ---------------------------------------------------------------------------

describe('pulse touch — concurrency', () => {
	it('two simultaneous agency requests: exactly one effective write, loser sees zero rows, value never moves backward', async () => {
		const cap = captureConsole();
		try {
			const harness = makeHarness({ authUser: AGENCY, record: agencyRecord });
			globalThis.__pulseHookHarness = harness;
			const [r1, r2] = await Promise.all([
				handle({ event: makeEvent('/'), resolve: resolveOk }),
				handle({ event: makeEvent('/'), resolve: resolveOk })
			]);
			assert.equal(r1.status, 200);
			assert.equal(r2.status, 200);
			assert.equal(harness.updateLog.length, 2, 'both requests attempted the guarded update');
			const winners = harness.updateLog.filter((u) => u.rowsAffected === 1);
			const losers = harness.updateLog.filter((u) => u.rowsAffected === 0);
			assert.equal(winners.length, 1, 'exactly one effective write');
			assert.equal(losers.length, 1, 'the loser observed the zero-row outcome');
			// The stored value is the winner's — the loser's (possibly
			// earlier-captured) timestamp never overwrote it.
			assert.equal(harness.store.users[0].last_active_at, winners[0].setValue);
			assert.deepEqual(
				cap.errors.filter((e) => e.includes('pulse activity touch failed')),
				[]
			);
		} finally {
			cap.restore();
		}
	});
});
