// tests/deploy-lanes.test.mjs
//
// PR-D1 — deploy decoupling (spec 2026-10-30). The lanes' safety
// properties are pinned here so a future edit cannot quietly break
// them:
//   * staging isolation — no production identifier (Supabase ref,
//     live Stripe price IDs, the production queue) may appear in the
//     staging env block, the staging workflow, or the seed script;
//   * production integrity — the top of wrangler.toml (everything
//     above [env.staging]) keeps the account pin (exactly one) and
//     the production values;
//   * the mechanical chain — deploy needs migrate, migrate needs
//     test, one production concurrency group; Lane C dispatch exists;
//     Lane A migrates the STAGING database and comments the URL.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

const toml = read('../wrangler.toml');
const stagingBlock = toml.slice(toml.indexOf('[env.staging]'));
const prodBlock = toml.slice(0, toml.indexOf('[env.staging]'));
const deployYml = read('../.github/workflows/deploy.yml');
const stagingYml = read('../.github/workflows/staging.yml');
const ciYml = read('../.github/workflows/ci.yml');
const seed = read('../scripts/seed-staging.mjs');

const LIVE_PRICE_IDS = [
	'price_1ULwaLRWLMU0M2J3PsXrxrZf',
	'price_1ULwaLRWLMU0M2J33MZEKqlc',
	'price_1ULwaLRWLMU0M2J3b3a76Z4j',
	'price_1UVGuWRWLMU0M2J3UXhY9Iru',
	'price_1UVGuXRWLMU0M2J3k9GSPGg1',
	'price_1UVGuZRWLMU0M2J37dkDRVug'
];

describe('staging isolation (spec section 5)', () => {
	it('no production identifier appears in the staging block, Lane A, or the seed', () => {
		for (const [name, text] of [['wrangler [env.staging]', stagingBlock], ['staging.yml', stagingYml]]) {
			assert.ok(!text.includes('zhfpvkiqumzemknpfitp'), `${name} must not carry the production Supabase ref`);
			for (const id of LIVE_PRICE_IDS) assert.ok(!text.includes(id), `${name} must not carry live price ${id}`);
		}
		// The seed is the one lawful exception: the production ref may
		// appear EXACTLY ONCE in it — as the refusal guard's constant,
		// never as data. Any second appearance fails here.
		const seedRefs = seed.match(/zhfpvkiqumzemknpfitp/g) ?? [];
		assert.equal(seedRefs.length, 1, 'the prod ref appears in the seed only as the guard');
		assert.match(seed, /const PROD_REF = 'zhfpvkiqumzemknpfitp'/);
		for (const id of LIVE_PRICE_IDS) assert.ok(!seed.includes(id), `seed must not carry live price ${id}`);
	});
	it('staging binds its OWN queue, never the production queue', () => {
		assert.match(stagingBlock, /queue = "portal-events-staging"/);
		assert.ok(!stagingBlock.includes('queue = "portal-events-queue"'), 'the production queue binding must not appear in staging');
	});
	it('staging has no custom domains (production routes are not inherited)', () => {
		assert.match(stagingBlock, /routes = \[\]/);
		assert.ok(!stagingBlock.includes('custom_domain'), 'no custom domain may be claimed by staging');
		assert.match(stagingBlock, /name = "mise-portal-staging"/);
		assert.match(stagingBlock, /workers_dev = true/);
	});
	it('the seed refuses the production database by ref, and synthetic values only', () => {
		assert.match(seed, /PROD_REF = 'zhfpvkiqumzemknpfitp'/);
		assert.match(seed, /url\.includes\(PROD_REF\)/);
		assert.match(seed, /example\.invalid/);
		assert.ok(!seed.includes('joshortiz56'), 'no real person appears in the seed');
	});
});

describe('production integrity (spec section 6)', () => {
	it('the account_id pin appears exactly once in the whole file', () => {
		const count = (toml.match(/account_id = "b10d2ee39fa75abc3de1799de8903ebc"/g) ?? []).length;
		assert.equal(count, 1);
	});
	it('the production block keeps its worker, routes, bindings, and values', () => {
		assert.match(prodBlock, /name = "mise-portal"/);
		assert.match(prodBlock, /miseportal\.com", custom_domain = true/);
		assert.match(prodBlock, /binding = "PORTAL_EVENTS_QUEUE"/);
		assert.match(prodBlock, /queue = "portal-events-queue"/);
		assert.match(prodBlock, /zhfpvkiqumzemknpfitp\.supabase\.co/);
		for (const id of LIVE_PRICE_IDS) assert.ok(prodBlock.includes(id), `production keeps live price ${id}`);
	});
});

describe('the mechanical chain (spec sections 3 + 7)', () => {
	it('CI is reusable and both lanes gate on it', () => {
		assert.match(ciYml, /workflow_call:/);
		assert.match(deployYml, /uses: \.\/\.github\/workflows\/ci\.yml/);
		assert.match(stagingYml, /uses: \.\/\.github\/workflows\/ci\.yml/);
	});
	it('Lane B: migrate needs test, deploy needs migrate, one concurrency group', () => {
		assert.match(deployYml, /group: production-deploy/);
		assert.match(deployYml, /cancel-in-progress: false/);
		const migrateJob = deployYml.slice(deployYml.indexOf('  migrate:'), deployYml.indexOf('  deploy:'));
		// 2026-11-04 audit remediation: migrate additionally needs the
		// resolve-ref job — the chain order (test before migrate) is
		// unchanged, and both jobs now also consume the one resolved SHA.
		assert.match(migrateJob, /needs: \[test, resolve-ref\]/);
		assert.match(migrateJob, /DATABASE_URL: \$\{\{ secrets\.DATABASE_URL \}\}/);
		const deployJob = deployYml.slice(deployYml.indexOf('  deploy:'));
		assert.match(deployJob, /needs: \[migrate, resolve-ref\]/);
		assert.match(deployJob, /cloudflare\/wrangler-action@v4/);
		// 2026-11-04 audit remediation: the smoke logic moved out of the
		// workflow into scripts/smoke.sh (so it is fixture-testable);
		// the deploy job invokes it, and the guest-door assertions live
		// in the script.
		assert.match(deployJob, /bash scripts\/smoke\.sh https:\/\/miseportal\.com/, 'the deploy job runs the smoke script');
		const smoke = read('../scripts/smoke.sh');
		assert.match(smoke, /intake-zone/, 'the smoke check inspects the guest door');
		// The deployments readout at the end of the smoke script is
		// diagnostic only (fix 2026-10-31): `curl | head -c 600` died
		// with exit 23 when head closed the pipe, false-reddening a
		// fully-passing Lane B run. The capture must stay non-fatal.
		const smokeCode = smoke.split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
		assert.ok(!/\|\s*head\s+-c/.test(smokeCode), 'no curl|head pipe in the smoke script — it false-reds on SIGPIPE (exit 23)');
		assert.match(smoke, /deployments=\$\(curl[\s\S]*?\|\| true\)/, 'the deployments diagnostic is captured under || true');
	});
	it('Lane C: dispatch offers migrate-status (read-only) and redeploy', () => {
		assert.match(deployYml, /workflow_dispatch:/);
		assert.match(deployYml, /options: \[migrate-status, redeploy\]/);
		assert.match(deployYml, /npm run migrate:status/);
	});
	it('Lane A: PR trigger, staging-database migrate, staging deploy, URL comment', () => {
		assert.match(stagingYml, /pull_request:/);
		assert.match(stagingYml, /DATABASE_URL: \$\{\{ secrets\.DATABASE_URL_STAGING \}\}/);
		assert.match(stagingYml, /deploy --env staging/);
		assert.match(stagingYml, /gh pr comment/);
		assert.match(stagingYml, /group: staging/);
	});
	it('no workflow prints a secret value (names only)', () => {
		for (const yml of [deployYml, stagingYml]) {
			assert.ok(!/echo.*secrets\./.test(yml), 'a secret must never be echoed');
		}
	});
});

describe('migration 000 — the chain bootstraps itself (Lane A finding, 2026-10-31)', () => {
	const base = read('../migrations/000_base_schema.sql');
	const sqlOnly = base.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

	it('creates the six pre-chain tables, each IF NOT EXISTS', async () => {
		for (const t of ['users', 'projects', 'project_files', 'project_milestones', 'project_activities', 'deliverables']) {
			assert.match(sqlOnly, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${t} \\(`), `000 must create ${t}`);
		}
	});
	it('carries NO data statements — the production no-op is by construction, not by promise', () => {
		assert.ok(!/\binsert\s+into\b/i.test(sqlOnly), '000 must not insert data');
		assert.ok(!/\bupdate\s+public\./i.test(sqlOnly), '000 must not update data');
		assert.ok(!/\bdelete\s+from\b/i.test(sqlOnly), '000 must not delete data');
		assert.ok(!/\bdrop\s+(table|column|policy)\b/i.test(sqlOnly), '000 must not drop anything');
	});
	it('carries the two columns 001 reads before the timestamp file can add them', () => {
		assert.match(sqlOnly, /subscription_status text/);
		assert.match(sqlOnly, /stripe_customer_id text/);
	});
	it('parses as version 000 and sorts FIRST in the real chain', async () => {
		const { listMigrationFiles } = await import('../scripts/migrateLogic.mjs');
		const { readdirSync } = await import('node:fs');
		const files = listMigrationFiles(readdirSync(new URL('../migrations/', import.meta.url)));
		assert.equal(files[0].file, '000_base_schema.sql');
		assert.equal(files[1].file, '00_base_functions_align.sql'); // since 2026-10-31: the production-fidelity alignment sorts second (name tiebreak at version 0)
		assert.equal(files[2].file, '0_base_functions.sql'); // the base function layer (name tiebreak at version 0)
		assert.equal(files[3].file, '001_add_plan.sql');
		assert.equal(files.at(-1).file, '20260920195409_add_subscription_fields_to_users.sql');
	});
});

describe('migration 0 — the base function layer is its own file (Lane A finding #3, 2026-10-31)', () => {
	const fns = read('../migrations/0_base_functions.sql');
	const fnsSql = fns.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

	it('is NOT recorded where 000 already is — the regression pin for the dead-letter failure', async () => {
		const { parseMigrationFile, isRecorded } = await import('../scripts/migrateLogic.mjs');
		const file = parseMigrationFile('0_base_functions.sql');
		assert.equal(file.version, '0');
		// staging's exact state after the tables-only 000 run:
		const stagingLedger = [{ version: '000', name: '000_base_schema' }];
		assert.equal(isRecorded(file, stagingLedger), false, 'a fix inside 000 could never run here; this file can');
		// and once it has run, it IS recorded (no double execution):
		assert.equal(isRecorded(file, [...stagingLedger, { version: '0', name: '0_base_functions' }]), true);
	});
	it('creates the pair only behind existence guards — never CREATE OR REPLACE', () => {
		assert.ok(!/create\s+or\s+replace\s+function\s+public\.handle_new_user/i.test(fnsSql),
			'replacing the live function body would be a rewrite, not a no-op');
		const fnAt = fnsSql.indexOf('CREATE FUNCTION public.handle_new_user()');
		const guardAt = fnsSql.indexOf("p.proname = 'handle_new_user'");
		assert.ok(guardAt !== -1 && fnAt > guardAt, 'the pg_proc existence check precedes the creation');
		assert.match(fnsSql, /IF NOT EXISTS \(\s*SELECT 1 FROM pg_trigger t/);
		assert.match(fnsSql, /p\.oid = t\.tgfoid/);
		assert.match(fnsSql, /CREATE TRIGGER on_auth_user_created\s+AFTER INSERT ON auth\.users/);
		assert.match(fnsSql, /SECURITY DEFINER/);
		const inserts = fnsSql.match(/\binsert\s+into\b/gi) || [];
		assert.equal(inserts.length, 1, "the function body carries the file's only INSERT");
		assert.ok(!/\bdrop\s+(table|column|policy|function|trigger)\b/i.test(fnsSql), 'nothing drops');
	});
});

describe('migration 00 — production-fidelity alignment for handle_new_user (main cross-check, 2026-10-31)', () => {
	const al = read('../migrations/00_base_functions_align.sql');
	const alSql = al.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');

	it('is its own ledger key — unrecorded where 000 and 0 already are', async () => {
		const { parseMigrationFile, isRecorded } = await import('../scripts/migrateLogic.mjs');
		const file = parseMigrationFile('00_base_functions_align.sql');
		assert.equal(file.version, '00');
		const ledger = [
			{ version: '000', name: '000_base_schema' },
			{ version: '0', name: '0_base_functions' }
		];
		assert.equal(isRecorded(file, ledger), false, 'must run on staging AND production despite both base files being recorded');
		assert.equal(isRecorded(file, [...ledger, { version: '00', name: '00_base_functions_align' }]), true);
	});
	it('reads the live definition back and keys on the reconstruction fingerprint', () => {
		assert.match(alSql, /pg_get_functiondef\(p\.oid\)/);
		assert.match(alSql, /fn_def LIKE '%ON CONFLICT%'/);
		assert.match(alSql, /fn_def LIKE '%lower\(NEW\.email\)%'/);
	});
	it('the aligned body is production verbatim — explicit role, email as-is, no conflict swallow', () => {
		const body = alSql.slice(alSql.indexOf('CREATE OR REPLACE FUNCTION'));
		assert.match(body, /INSERT INTO public\.users \(id, email, role\) VALUES \(NEW\.id, NEW\.email, 'client'\)/);
		assert.match(body, /SET search_path TO 'public'/);
		assert.ok(!/lower\(/i.test(body), "the replacement body must not lowercase (the guard's fingerprint LIKE is outside the body slice)");
		assert.ok(!/ON CONFLICT/i.test(body), 'the replacement body must not swallow duplicates');
	});
	it('the replace is conditional — no unconditional CREATE OR REPLACE, nothing drops, no data statements', () => {
		const doAt = alSql.indexOf('DO $$');
		const createAt = alSql.indexOf('CREATE OR REPLACE FUNCTION');
		const guardAt = alSql.indexOf('fn_def IS NULL');
		assert.ok(doAt !== -1 && createAt > doAt && guardAt !== -1 && guardAt < createAt,
			'the only CREATE OR REPLACE sits inside the guarded DO block, after the fingerprint test');
		assert.equal((alSql.match(/CREATE OR REPLACE FUNCTION/g) || []).length, 1, 'exactly one replacement statement');
		assert.ok(!/\bdrop\s+(table|column|policy|function|trigger)\b/i.test(alSql), 'nothing drops');
		assert.ok(!/\bupdate\s+public\./i.test(alSql) && !/\bdelete\s+from\b/i.test(alSql), 'no data mutation');
		assert.ok(!/CREATE TRIGGER/.test(alSql), 'the trigger is not this file’s business — 0_base_functions owns it');
	});
});
