#!/usr/bin/env node
// Classify `npm audit --json` output for CI's report-only security job.
//
// The classifier is deliberately strict. A result is CLEAN or FINDINGS
// only when the audit command produced parseable JSON whose
// metadata.vulnerabilities object contains every expected count as a
// non-negative integer and whose severity counts sum exactly to the
// reported total. Empty, malformed, incomplete, inconsistent, or
// command-failed output is UNAVAILABLE — never a silent zero.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const COUNT_FIELDS = ['info', 'low', 'moderate', 'high', 'critical', 'total'];

function unavailable(reason, exitStatus) {
	return { status: 'UNAVAILABLE', reason, exitStatus, counts: null };
}

/**
 * @param {unknown} raw the audit file's text (or a non-string on read failure)
 * @param {unknown} exitStatus the preserved `npm audit` process exit status
 * @returns {{ status: 'CLEAN' | 'FINDINGS' | 'UNAVAILABLE', reason: string | null, exitStatus: number | null, counts: Record<string, number> | null }}
 */
export function evaluateNpmAuditOutput(raw, exitStatus) {
	if (!Number.isInteger(exitStatus) || exitStatus < 0) {
		return unavailable('the npm audit exit status was missing or invalid', null);
	}
	if (typeof raw !== 'string' || raw.trim() === '') {
		return unavailable('npm audit produced no output', exitStatus);
	}

	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return unavailable('npm audit output was not valid JSON', exitStatus);
	}

	const vulnerabilities = parsed?.metadata?.vulnerabilities;
	if (!vulnerabilities || typeof vulnerabilities !== 'object' || Array.isArray(vulnerabilities)) {
		return unavailable('npm audit output lacked metadata.vulnerabilities', exitStatus);
	}

	for (const field of COUNT_FIELDS) {
		if (!Number.isInteger(vulnerabilities[field]) || vulnerabilities[field] < 0) {
			return unavailable(`npm audit vulnerability count '${field}' was missing or invalid`, exitStatus);
		}
	}

	const counts = Object.fromEntries(COUNT_FIELDS.map((field) => [field, vulnerabilities[field]]));
	const severityTotal = counts.info + counts.low + counts.moderate + counts.high + counts.critical;
	if (severityTotal !== counts.total) {
		return unavailable(
			`npm audit vulnerability counts were inconsistent (severities sum to ${severityTotal}, total says ${counts.total})`,
			exitStatus
		);
	}
	if (exitStatus !== 0 && counts.total === 0) {
		return unavailable(`npm audit exited ${exitStatus} while reporting no vulnerabilities`, exitStatus);
	}

	return {
		status: counts.total > 0 ? 'FINDINGS' : 'CLEAN',
		reason: null,
		exitStatus,
		counts
	};
}

export function formatNpmAuditStatus(result) {
	if (result.status === 'UNAVAILABLE') {
		return `AUDIT STATUS: UNAVAILABLE (report-only) — ${result.reason}. This is NOT a clean result.`;
	}
	const c = result.counts;
	return `AUDIT STATUS: ${result.status} (report-only): critical=${c.critical} high=${c.high} moderate=${c.moderate} low=${c.low} info=${c.info} total=${c.total}`;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
	const [auditPath, rawExitStatus] = process.argv.slice(2);
	let raw = '';
	try {
		raw = auditPath ? readFileSync(auditPath, 'utf8') : '';
	} catch {
		raw = '';
	}
	const exitStatus = rawExitStatus === undefined ? Number.NaN : Number(rawExitStatus);
	console.log(formatNpmAuditStatus(evaluateNpmAuditOutput(raw, exitStatus)));
	// Report-only policy: classification informs the reader; it never
	// turns this script into a build gate.
	process.exitCode = 0;
}
