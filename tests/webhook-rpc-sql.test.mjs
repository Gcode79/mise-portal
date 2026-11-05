// tests/webhook-rpc-sql.test.mjs
//
// Pass 2A remediation — SQL-layer proofs (Rev. 6: state outcomes
// are decided inside the SQL functions, so the red→green proof
// lives here). Spins up a throwaway local Postgres, builds the
// minimal fixture schema, applies migration 021 (the current
// production function bodies) and then migrations 065/066 when
// present, and runs the scenario files in
// tests/sql-fixtures/money-paths/.
//
// On the base commit (no 065/066) the behavior scenarios FAIL —
// that is the recorded red. On the fix candidate they pass.
// When no local Postgres binaries exist (e.g. a CI runner without
// them), the suite skips rather than failing blind.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const fixtures = path.join(here, 'sql-fixtures', 'money-paths');

function pgBin() {
	const base = '/usr/lib/postgresql';
	if (!existsSync(base)) return null;
	const versions = readdirSync(base).sort().reverse();
	for (const v of versions) {
		const bin = path.join(base, v, 'bin');
		if (existsSync(path.join(bin, 'initdb')) && existsSync(path.join(bin, 'psql'))) return bin;
	}
	return null;
}

const bin = pgBin();
const PORT = '55441';
let work = null;
let sock = null;

// Postgres refuses to run as root; when the suite runs as root
// (sandbox), drop to the postgres system user for the binaries.
const AS_PG = process.getuid?.() === 0;
function pgSync(file, args) {
	if (AS_PG) return execFileSync('runuser', ['-u', 'postgres', '--', file, ...args], { stdio: 'pipe' });
	return execFileSync(file, args, { stdio: 'pipe' });
}
async function pgAsync(file, args, opts = {}) {
	if (AS_PG) return run('runuser', ['-u', 'postgres', '--', file, ...args], opts);
	return run(file, args, opts);
}

async function psqlFile(file, { expectFail = false, needle = '' } = {}) {
	const args = ['-h', sock, '-p', PORT, '-U', 'postgres', '-d', 'moneypaths', '-v', 'ON_ERROR_STOP=1', '-f', file];
	try {
		const { stdout, stderr } = await pgAsync(path.join(bin, 'psql'), args, { maxBuffer: 4 * 1024 * 1024 });
		if (expectFail) throw new Error(`expected failure but succeeded: ${file}\n${stdout}\n${stderr}`);
		return stdout;
	} catch (err) {
		if (expectFail) {
			const out = `${err.stdout ?? ''}\n${err.stderr ?? ''}`;
			assert.ok(out.includes(needle), `expected error containing "${needle}", got: ${out.slice(0, 600)}`);
			return out;
		}
		throw new Error(`psql failed for ${path.basename(file)}:\n${err.stdout ?? ''}\n${err.stderr ?? ''}`);
	}
}

const maybe = bin ? describe : describe.skip;

maybe('money-path RPC fixtures (throwaway Postgres)', () => {
	before(async () => {
		work = mkdtempSync(path.join(tmpdir(), 'moneypaths-pg-'));
		sock = path.join(work, 'sock');
		execFileSync('mkdir', ['-p', sock]);
		if (AS_PG) execFileSync('chown', ['-R', 'postgres', work]);
		pgSync(path.join(bin, 'initdb'), ['-D', path.join(work, 'data'), '-U', 'postgres', '--auth=trust']);
		pgSync(path.join(bin, 'pg_ctl'), [
			'-D', path.join(work, 'data'),
			'-o', `-k ${sock} -p ${PORT} -c listen_addresses=''`,
			'-l', path.join(work, 'pg.log'),
			'start'
		]);
		await pgAsync(path.join(bin, 'createdb'), ['-h', sock, '-p', PORT, '-U', 'postgres', 'moneypaths']);
		// The postgres user cannot read the repo tree (home perms) —
		// stage copies of everything psql must open inside the
		// throwaway work dir.
		const stage = path.join(work, 'sql');
		execFileSync('mkdir', ['-p', stage]);
		const stageFile = (src) => {
			const dst = path.join(stage, path.basename(src));
			execFileSync('cp', [src, dst]);
			if (AS_PG) execFileSync('chown', ['postgres', dst]);
			return dst;
		};
		globalThis.__fixtureStage = {
			scenario: (name) => stageFile(path.join(fixtures, name))
		};
		if (AS_PG) execFileSync('chown', ['-R', 'postgres', stage]);
		await psqlFile(stageFile(path.join(fixtures, 'schema.sql')));
		await psqlFile(stageFile(path.join(root, 'migrations', '021_refund_dispute_states.sql')));
		for (const m of ['065_invoice_refund_dispute_pi_binding.sql', '066_invoice_payment_fee_waiver.sql']) {
			const p = path.join(root, 'migrations', m);
			if (existsSync(p)) await psqlFile(stageFile(p));
		}
	});

	after(() => {
		if (work) {
			try {
				pgSync(path.join(bin, 'pg_ctl'), ['-D', path.join(work, 'data'), 'stop', '-m', 'immediate']);
			} catch { /* already stopped */ }
			rmSync(work, { recursive: true, force: true });
		}
	});

	it('S1: exactly one signature per function, hardened grants', async () => {
		await psqlFile(globalThis.__fixtureStage.scenario('s1_signature_count.sql'));
	});
	it('S2: duplicate-charge refund does not flip the paid invoice', async () => {
		await psqlFile(globalThis.__fixtureStage.scenario('s2_duplicate_refund.sql'));
	});
	it('S3: the paying charge\u2019s refund still transitions + re-locks', async () => {
		await psqlFile(globalThis.__fixtureStage.scenario('s3_matching_refund.sql'));
	});
	it('S4: legacy invoice (no stored PI) is unmatchable, claimed, recorded', async () => {
		await psqlFile(globalThis.__fixtureStage.scenario('s4_legacy_refund.sql'));
	});
	it('S5: void-invoice refund takes the soft path (no raise)', async () => {
		await psqlFile(globalThis.__fixtureStage.scenario('s5_void_refund_soft.sql'));
	});
	it('S6: an unknown dispute outcome still raises', async () => {
		await psqlFile(globalThis.__fixtureStage.scenario('s6_unexpected_error_raises.sql'), {
			expectFail: true,
			needle: 'unknown dispute outcome'
		});
	});
	it('S7: fee-race payment applies atomically with the waiver inside', async () => {
		await psqlFile(globalThis.__fixtureStage.scenario('s7_fee_waiver.sql'));
	});
	it('S8: a draft invoice is never waived or paid', async () => {
		await psqlFile(globalThis.__fixtureStage.scenario('s8_waiver_gate_draft.sql'), {
			expectFail: true,
			needle: 'cannot transition'
		});
	});
	it('S9: duplicate-charge lost dispute does not flip the paid invoice', async () => {
		await psqlFile(globalThis.__fixtureStage.scenario('s9_duplicate_dispute.sql'));
	});
});
