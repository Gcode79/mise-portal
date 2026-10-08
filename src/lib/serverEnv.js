// src/lib/serverEnv.js
//
// Resolves Cloudflare bindings at REQUEST time from `platform.env`.
//
// Why this exists (2026-09-27): the build emitted
//   var private_env = {};
//   var public_env  = {};
// into .svelte-kit/output/server/chunks/shared-server.js, so every
// `import { env } from '$env/dynamic/private'` read resolved to
// `undefined` at runtime even though the bindings were correctly present
// on the Worker. getAdminClient() therefore threw
// "Missing PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY" and the
// Stripe webhook 500'd before it ever reached signature verification.
//
// `wrangler.toml` is consumed by `wrangler deploy`, not by `vite build`, so
// vars/secrets do not exist during the build. Anything read from
// `$env/dynamic/*` must therefore be sourced from the live request event
// instead of a build-time object.
//
// Usage (server-side only — never import from client code):
//   const { env } = serverEnv();      // throws loudly if no request context
//   const { env } = tryServerEnv();   // returns null instead of throwing
//
// Secrets are read from `platform.env` by name and are never logged,
// returned in errors, or included in error messages.
import { getRequestEvent } from '$app/server';

/** Binding names this app expects on the Worker. */
const REQUIRED_PRIVATE = [
	'SUPABASE_SERVICE_ROLE_KEY',
	'STRIPE_SECRET_KEY',
	'STRIPE_WEBHOOK_SECRET',
	'RESEND_API_KEY'
];

const REQUIRED_PUBLIC = ['PUBLIC_SUPABASE_URL', 'PUBLIC_SUPABASE_ANON_KEY'];

// Optional: Stripe publishable key for client-side card setup. Public by
// design — it identifies the account but cannot charge anything.
const OPTIONAL_PUBLIC = ['STRIPE_PUBLISHABLE_KEY'];

/**
 * Returns the live `platform.env` for the current request, or null when there
 * is no request context (module init, background work, or a test harness).
 */
function currentPlatformEnv() {
	try {
		const event = getRequestEvent();
		return event?.platform?.env ?? null;
	} catch {
		// getRequestEvent() throws outside a request. Treated as "no context".
		return null;
	}
}

/**
 * True when running under a platform that exposes bindings on
 * `platform.env` (Cloudflare Workers via the SvelteKit adapter).
 */
export function hasPlatformEnv() {
	return currentPlatformEnv() !== null;
}

/**
 * Reads a binding as a string. Non-string bindings (Queue, KV, R2, ...) are
 * present on platform.env but are not env vars, so they are exposed as
 * undefined here rather than widening the type to `unknown`.
 *
 * @param {Record<string, unknown>} source
 * @returns {Record<string, string | undefined>}
 */
function asEnvRecord(source) {
	/** @type {Record<string, string | undefined>} */
	const out = {};
	for (const k of Object.keys(source)) {
		const v = source[k];
		out[k] = typeof v === 'string' ? v : undefined;
	}
	return out;
}

/**
 * Resolves the env accessor for the current request.
 *
 * Resolution order:
 *   1. `platform.env` from the live request event (production Workers)
 *   2. `globalThis.process.env` (vite dev / wrangler dev / Node tooling)
 *
 * Throws a descriptive Error when neither is available. Callers that
 * legitimately run outside a request should use tryServerEnv() instead, so
 * a missing context can never masquerade as a missing secret.
 *
 * @returns {{ env: Record<string, string | undefined>, source: 'platform' | 'process' }}
 */
export function serverEnv() {
	const platform = currentPlatformEnv();
	if (platform) {
		return { env: asEnvRecord(platform), source: 'platform' };
	}

	const proc = globalThis.process?.env;
	if (proc) {
		return { env: asEnvRecord(proc), source: 'process' };
	}

	throw new Error(
		'serverEnv(): no request context and no process.env. ' +
			'This must be called during a SvelteKit request (load, action, or +server handler) ' +
			'or under vite dev / wrangler dev. Refusing to return empty env, because that ' +
			'silently turns into "missing secret" errors downstream.'
	);
}

/**
 * Non-throwing variant. Returns null when there is neither a request context
 * nor a process.env — for callers that must tolerate a missing context.
 *
 * @returns {{ env: Record<string, string | undefined>, source: 'platform' | 'process' } | null}
 */
export function tryServerEnv() {
	try {
		return serverEnv();
	} catch {
		return null;
	}
}

/**
 * Asserts the bindings this app depends on are present, without revealing any
 * value. Throws listing only the NAMES that are absent.
 *
 * @param {Record<string, string | undefined>} env
 * @param {{ private?: string[], public?: string[] }} [only]
 */
export function assertBindings(env, only = {}) {
	const priv = only.private ?? REQUIRED_PRIVATE;
	const pub = only.public ?? REQUIRED_PUBLIC;

	const missingPrivate = priv.filter((k) => !env?.[k]);
	const missingPublic = pub.filter((k) => !env?.[k]);

	if (missingPrivate.length || missingPublic.length) {
		const parts = [];
		if (missingPrivate.length) parts.push(`private: ${missingPrivate.join(', ')}`);
		if (missingPublic.length) parts.push(`public: ${missingPublic.join(', ')}`);
		throw new Error(
			`Missing Cloudflare binding(s) — ${parts.join(' | ')}. ` +
				'Set vars in wrangler.toml [vars] and secrets via `wrangler secret put`.'
		);
	}
}
