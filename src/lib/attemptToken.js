// src/lib/attemptToken.js
//
// Signed signup-attempt tokens (Fix 1). A page load that renders a signup
// form mints an attempt token: an attemptId (UUID), the moment the attempt
// was ISSUED (attemptIssuedAt), and an HMAC-SHA256 signature binding the
// two. The three values round-trip through hidden form fields; the signup
// action trusts the posted attemptId ONLY when the signature verifies and
// the issued-at stamp is fresh — freshness alone would prove nothing,
// because anyone can fabricate a recent timestamp. On any validation
// failure the action falls back to a fresh server-minted token for that
// request (per-request degraded mode); posted values are never trusted
// unsigned.
//
// Issuance is NOT consent: attemptIssuedAt records when the attempt was
// issued, never when the user accepted the terms. Acceptance is stamped
// by the action itself (consent_at) at submission time.
//
// Key derivation: the HMAC key is HMAC-SHA256(secret, DOMAIN_SEPARATOR)
// and signatures are HMAC-SHA256(derivedKey, `${attemptId}.${attemptIssuedAt}`),
// so the raw secret is never used directly as a signing key and these
// signatures cannot be confused with any other HMAC use of the secret.
// The secret is an existing server-only binding read via serverEnv() by
// the caller (STRIPE_SECRET_KEY) — never sent to the client; only the
// signature is. Signing uses Web Crypto (crypto.subtle), available on
// Workers and Node.
const DOMAIN_SEPARATOR = 'mise-attempt-token-v1';
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000; // issued-at may lead the clock by 5 min
const MAX_AGE_MS = 24 * 60 * 60 * 1000; // ... and lag it by at most 24 h

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIG_SHAPE = /^[0-9a-f]{64}$/;

const encoder = new TextEncoder();

/**
 * @param {BufferSource} keyBytes
 * @param {string} message
 * @returns {Promise<Uint8Array<ArrayBuffer>>} raw HMAC-SHA256 bytes
 */
async function hmacSha256(keyBytes, message) {
	const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
	return new Uint8Array(sig);
}

/**
 * @param {Uint8Array} bytes
 * @returns {string} lowercase hex
 */
function toHex(bytes) {
	let out = '';
	for (const b of bytes) out += b.toString(16).padStart(2, '0');
	return out;
}

/**
 * Signs an attempt token: HMAC over `${attemptId}.${attemptIssuedAt}`
 * with the domain-separated key derived from the server secret.
 *
 * @param {string} secret - server-only secret (never the derived key).
 * @param {string} attemptId
 * @param {string} attemptIssuedAt - ISO timestamp of attempt issuance.
 * @returns {Promise<string>} lowercase hex signature
 */
export async function signAttemptToken(secret, attemptId, attemptIssuedAt) {
	const derivedKey = await hmacSha256(encoder.encode(secret), DOMAIN_SEPARATOR);
	return toHex(await hmacSha256(derivedKey, `${attemptId}.${attemptIssuedAt}`));
}

/**
 * Mints a fresh attempt token (new UUID + issuance stamp + signature).
 * With no secret available the signature is empty and the token will
 * never validate — the action then stays in its per-request fallback,
 * and nothing unsigned is ever trusted.
 *
 * @param {string | undefined} secret
 * @returns {Promise<{ attemptId: string, attemptIssuedAt: string, attemptSig: string }>}
 */
export async function mintAttemptToken(secret) {
	const attemptId = crypto.randomUUID();
	const attemptIssuedAt = new Date().toISOString();
	const attemptSig = secret ? await signAttemptToken(secret, attemptId, attemptIssuedAt) : '';
	return { attemptId, attemptIssuedAt, attemptSig };
}

/**
 * Validates a posted attempt token: shapes, freshness window, and the
 * HMAC binding of issued-at to the attemptId. The signature comparison
 * runs in constant time over the hex form.
 *
 * @param {string | undefined} secret
 * @param {{ attemptId?: string, attemptIssuedAt?: string, attemptSig?: string }} token
 * @returns {Promise<boolean>}
 */
export async function validateAttemptToken(secret, token) {
	if (!secret || !token) return false;
	const { attemptId, attemptIssuedAt, attemptSig } = token;
	if (!attemptId || !UUID_SHAPE.test(attemptId)) return false;
	if (!attemptIssuedAt || !attemptSig || !SIG_SHAPE.test(attemptSig)) return false;
	const issuedMs = Date.parse(attemptIssuedAt);
	if (Number.isNaN(issuedMs)) return false;
	const now = Date.now();
	if (issuedMs > now + MAX_FUTURE_SKEW_MS) return false;
	if (issuedMs < now - MAX_AGE_MS) return false;
	const expected = await signAttemptToken(secret, attemptId, attemptIssuedAt);
	if (expected.length !== attemptSig.length) return false;
	let diff = 0;
	for (let i = 0; i < expected.length; i++) {
		diff |= expected.charCodeAt(i) ^ attemptSig.charCodeAt(i);
	}
	return diff === 0;
}
