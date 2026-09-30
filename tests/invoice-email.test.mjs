// tests/invoice-email.test.mjs
//
// Invoice email content tests. Pure logic — no database, no network, no
// SvelteKit. Run with: npm test  (node --test tests/)
//
// Covers the gap-fill work: the invoice email builder is shared by issue
// and resend (they can never drift), portal links use the caller's base
// URL (preview builds stop pointing clients at production), and
// white-label gating is consistent.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildInvoiceEmail } from '../src/lib/emailContent.js';

const project = { id: 'proj-123', project_name: 'Brand Sprint', client_email: 'client@example.com' };
const invoice = { amount_cents: 15000, due_at: '2026-10-15' };
const baseUrl = 'https://miseportal.com';

describe('buildInvoiceEmail', () => {
	it('includes amount, due date, and portal link', () => {
		const { subject, body } = buildInvoiceEmail({
			project,
			agency: { studio_name: 'Studio One', plan: 'studio' },
			invoice,
			baseUrl
		});
		assert.match(subject, /Studio One/);
		assert.match(body, /\$150\.00/);
		assert.match(body, /https:\/\/miseportal\.com\/project\/proj-123/);
	});

	it('uses the caller-supplied base URL (preview-safe links)', () => {
		const { body } = buildInvoiceEmail({
			project,
			agency: { studio_name: 'Studio One', plan: 'studio' },
			invoice,
			baseUrl: 'https://preview.example.workers.dev'
		});
		assert.match(body, /https:\/\/preview\.example\.workers\.dev\/project\/proj-123/);
		assert.doesNotMatch(body, /miseportal\.com/);
	});

	it('names the milestone when one is attached', () => {
		const { body } = buildInvoiceEmail({
			project,
			agency: { studio_name: 'Studio One', plan: 'studio' },
			invoice,
			milestoneTitle: 'Homepage design',
			releasableCount: 3,
			baseUrl
		});
		assert.match(body, /Milestone: Homepage design/);
		assert.match(body, /the 3 locked files for that milestone will be released/);
	});

	it('promises release only for the counted files (singular safe)', () => {
		const { body } = buildInvoiceEmail({
			project,
			agency: { studio_name: 'Studio One', plan: 'studio' },
			invoice,
			releasableCount: 1,
			baseUrl
		});
		assert.match(body, /the 1 locked file for this project will be released/);
	});

	it('makes no release promise when zero files would unlock', () => {
		const { body } = buildInvoiceEmail({
			project,
			agency: { studio_name: 'Studio One', plan: 'studio' },
			invoice,
			milestoneTitle: 'Homepage design',
			releasableCount: 0,
			baseUrl
		});
		assert.match(body, /isn't linked to any locked files/);
		assert.doesNotMatch(body, /will be released/);
	});

	it('uses neutral copy when the file count could not be read', () => {
		const { body } = buildInvoiceEmail({
			project,
			agency: { studio_name: 'Studio One', plan: 'studio' },
			invoice,
			baseUrl
		});
		assert.match(body, /any locked files covered by this invoice will be released/);
	});

	it('is white-label aware only on the whitelabel plan with the toggle', () => {
		const wl = buildInvoiceEmail({
			project,
			agency: { studio_name: 'Studio One', plan: 'whitelabel', hide_mise_branding: true },
			invoice,
			baseUrl
		});
		assert.equal(wl.fromName, 'Studio One');
		assert.doesNotMatch(wl.body, /Powered by Mise/);

		const notWl = buildInvoiceEmail({
			project,
			agency: { studio_name: 'Studio One', plan: 'studio', hide_mise_branding: true },
			invoice,
			baseUrl
		});
		assert.equal(notWl.fromName, 'Mise Portal');
		assert.match(notWl.body, /Powered by Mise/);
	});
});
