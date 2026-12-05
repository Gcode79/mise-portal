// src/lib/errorCapture.js
//
// Application-level exception capture (auth-incident commission,
// 2026-12-03): SvelteKit's handleError hook lives in hooks.server.js and
// delegates here. Until this existed, a server exception was rendered by
// the framework's default error path with NO log record at all — Workers
// observability (enabled 2026-12-03) had nothing to capture, which is
// why the b154ea83 500 produced zero telemetry.
//
// SANITIZATION (the observability exclusion discipline): the log record
// carries ONLY a correlation id, the HTTP status, the route id, the
// error's class name, and — when it matches a strict safe pattern — the
// provider error CODE (e.g. PGRST116, 42P01). The error MESSAGE is never
// logged: provider messages can embed row data, addresses, and other
// customer content. No stack, no request data, no headers, no cookies.

const SAFE_CODE = /^[A-Za-z0-9_]{2,16}$/;

/** @returns {string} a fresh correlation id for one error event. */
export function createErrorId() {
	return crypto.randomUUID();
}

/**
 * Build the sanitized log record for one exception.
 * @param {{ error: any, status: number, routeId?: string | null, errorId: string }} args
 * @returns {Record<string, string | number>}
 */
export function buildErrorLogRecord({ error, status, routeId, errorId }) {
	/** @type {Record<string, string | number>} */
	const record = {
		kind: 'server_error',
		errorId,
		status,
		route: routeId || 'unknown',
		errorName: (error && error.name) || 'Error'
	};
	const code = error && error.code;
	if (typeof code === 'string' && SAFE_CODE.test(code)) {
		record.errorCode = code;
	}
	return record;
}

/**
 * The handleError implementation. Logs unexpected errors (status >= 500)
 * as one JSON line on console.error — the channel Workers observability
 * captures as custom logs — and returns the public error body carrying
 * the SAME errorId, so a user-reported reference id finds its log record.
 * Expected errors (status < 500) keep the framework's default handling:
 * this returns undefined for them and logs nothing.
 * @type {import('@sveltejs/kit').HandleServerError}
 */
export function handleServerError({ error, status, event }) {
	if (!status || status < 500) return undefined;
	const errorId = createErrorId();
	const record = buildErrorLogRecord({ error, status, routeId: event?.route?.id, errorId });
	console.error(JSON.stringify(record));
	return { message: 'Internal Error', errorId };
}
