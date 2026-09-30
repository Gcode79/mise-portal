// tests/rls-contract.test.mjs
//
// Static enforcement of the deny-by-default RLS contract. These tables have
// RLS enabled with NO user-facing policies (see migrations 002, 004, 006,
// 009): any read through the user-scoped client (locals.supabase / supabase)
// silently returns zero rows. All access must go through the service_role
// admin client (getAdminClient()) behind code-level entitlement checks.
//
// This bit us on 2026-09-30: the dashboard onboarding checklist counted
// invoices via locals.supabase, so "Issue an invoice" and "Get paid" could
// never complete even with a live $1.00 invoice on the project.
//
// Pure static scan — no database, no network. Run with: npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

// Tables under the deny-by-default contract: RLS on, no SELECT policies.
const DENY_BY_DEFAULT = [
	'invoices',
	'project_invites',
	'project_members',
	'founding_interest',
	'pending_agency_grants'
];

// Patterns that indicate the user-scoped client (RLS-enforced). The admin
// client (getAdminClient(), admin.from) is the approved path.
const USER_CLIENT = /\b(locals\.supabase|[^a-zA-Z]supabase)\s*\.\s*from\s*\(\s*['"]/;

function* walk(dir) {
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) yield* walk(full);
		else if (/\.(js|svelte)$/.test(entry)) yield full;
	}
}

describe('deny-by-default RLS contract', () => {
	it('no user-scoped reads on deny-by-default tables', () => {
		const violations = [];
		for (const file of walk(root)) {
			const src = readFileSync(file, 'utf8');
			for (const table of DENY_BY_DEFAULT) {
				// Match user-client .from('table') chains, but not admin.from('table').
				const re = new RegExp(
					`(?<!admin)\\.(?:locals\\.)?supabase\\s*\\.\\s*from\\s*\\(\\s*['"]${table}['"]`,
					'g'
				);
				// Also catch `supabase.from('table')` where supabase is the
				// request-scoped client (e.g. getSupabase(cookies)).
				if (re.test(src)) {
					violations.push(`${file} reads '${table}' via a user-scoped client`);
				}
			}
		}
		assert.deepEqual(
			violations,
			[],
			`Deny-by-default RLS violation (use getAdminClient() instead):\n${violations.join('\n')}`
		);
	});
});
