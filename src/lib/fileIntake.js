// src/lib/fileIntake.js
//
// Wave 3, Ruling 4 + B5: the pure rules of the client file intake
// drop zone (/project/[id], write-only, no login).
//
// B5's two limits, in the order a guest hits them:
//   1. the single-file ceiling below — an unauthenticated link must
//      not hold an open socket for an unbounded file;
//   2. the studio's tier storage cap: used_bytes + batch_bytes must
//      stay within it. Intake rows live in project_files, so
//      studioUsage() already counts them (and the migration-015
//      trigger backstops the insert atomically).
// The client-facing refusal is B5's neutral copy, verbatim in
// shape: it names the portal's remaining allowance, never the
// studio's plan or storage state.

/** Single-file ceiling for guest uploads (100 MiB). */
export const MAX_INTAKE_FILE_BYTES = 100 * 1024 * 1024;

/**
 * Human units for the zone's allowance line — the same format the
 * vault meter uses (src/lib/vault.js formatBytes), so a 2 TB cap
 * reads "2.0 TB", never "2097147 MB". (Rider, 2026-10-30.)
 * @param {number} bytes
 * @returns {string}
 */
export function formatAllowance(bytes) {
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	let n = Number(bytes) || 0;
	let i = 0;
	while (n >= 1024 && i < units.length - 1) {
		n /= 1024;
		i += 1;
	}
	return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

/**
 * B5's neutral limit message, verbatim in shape.
 * @param {number} remainingBytes the portal's remaining allowance
 * @param {string} studioName
 * @returns {string}
 */
export function intakeLimitMessage(remainingBytes, studioName) {
	const mb = Math.max(0, Math.floor(remainingBytes / (1024 * 1024)));
	return `This file exceeds the maximum upload allowance for this portal (${mb} MB remaining). Please contact ${studioName} or upload a smaller batch.`;
}

/**
 * Judge a batch before any bytes move.
 * @param {Array<{ size: number }>} files
 * @param {{ usedBytes: number, capBytes: number }} budget
 * @returns {{ ok: true, totalBytes: number } | { ok: false, reason: 'empty' | 'file_too_large' | 'cap_exceeded', totalBytes: number }}
 */
export function planIntakeBatch(files, { usedBytes, capBytes }) {
	const list = files ?? [];
	const totalBytes = list.reduce((s, f) => s + (f?.size ?? 0), 0);
	if (list.length === 0 || totalBytes === 0) return { ok: false, reason: 'empty', totalBytes };
	if (list.some((f) => (f?.size ?? 0) > MAX_INTAKE_FILE_BYTES)) {
		return { ok: false, reason: 'file_too_large', totalBytes };
	}
	if (usedBytes + totalBytes > capBytes) return { ok: false, reason: 'cap_exceeded', totalBytes };
	return { ok: true, totalBytes };
}
