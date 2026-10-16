// src/lib/vaultCaps.js
// Per-plan vault storage caps — the single source of truth, in a
// CLIENT-SAFE module on purpose: vault.js statically imports the
// server chain (supabaseAdmin -> serverEnv -> $app/server), so any
// browser component importing the caps from vault.js fails the
// build (the SvelteKit guard caught exactly that in Deploy #20
// PR-A). This module imports nothing. vault.js re-exports both
// names, so server code and tests keep importing them from
// vault.js as before.
//
// The caps MATCH the landing copy by Joshua's ruling (2026-10-15:
// "Backend has to match the site copy") — 100 GB / 500 GB / 2 TB.
// Surfaces state caps by deriving from PLAN_VAULT_BYTES through
// formatVaultCap, never by literal, so the numbers cannot drift
// again (pin: tests/static-numerals.test.mjs).

/** Per-plan vault capacity in bytes. Caps only — no format allowlist. */
/** @type {Record<string, number>} */
export const PLAN_VAULT_BYTES = {
	solo: 100 * 1024 * 1024 * 1024,
	studio: 500 * 1024 * 1024 * 1024,
	whitelabel: 2048 * 1024 * 1024 * 1024
};

/**
 * Display form of a plan's vault cap for public copy — whole TB
 * when the cap is an exact multiple, else GB (100 GB / 500 GB /
 * 2 TB).
 * @param {number} bytes @returns {string}
 */
export function formatVaultCap(bytes) {
	const gb = bytes / 1024 ** 3;
	return gb >= 1024 && gb % 1024 === 0 ? `${gb / 1024} TB` : `${gb} GB`;
}
