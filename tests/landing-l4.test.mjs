// L4 (landing compression wave, audit pattern 5): .pricing +
// .objections + .faq collapse into ONE closing section — pricing
// left, a merged single-open accordion right, #pricing on the
// section — and .founding compresses to a band above it. The
// accordion carries all 12 pre-existing Q&As (4 objections + 8 FAQ;
// the audit/commission count of 16 did not match source) PLUS the
// restored switch Q&A whose copy L1 displaced. The founding-access
// form (#founding-watch) survives, relocated into the closing
// section — its two CTAs still resolve.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../src/routes/+page.svelte', import.meta.url), 'utf8');

const QUESTIONS = [" (openQa = openQa === 'qa-clients' ? null : 'qa-clients')}>Will my clients use this?", " (openQa = openQa === 'qa-safe' ? null : 'qa-safe')}>Is my work safe here?", " (openQa = openQa === 'qa-wontpay' ? null : 'qa-wontpay')}>What if a client won't pay?", " (openQa = openQa === 'qa-disputes' ? null : 'qa-disputes')}>What if a client disputes what was agreed?", " (openQa = openQa === 'qa-switch' ? null : 'qa-switch')}>How hard is it to switch?", " (openQa = openQa === 'qa-live' ? null : 'qa-live')}>Is Mise live?", " (openQa = openQa === 'qa-cover' ? null : 'qa-cover')}>What does the 3% cover?", " (openQa = openQa === 'qa-trial' ? null : 'qa-trial')}>How does the 7-day free trial work?", " (openQa = openQa === 'qa-cancel' ? null : 'qa-cancel')}>How do I cancel my subscription?", " (openQa = openQa === 'qa-work-cancel' ? null : 'qa-work-cancel')}>What happens to my work if I cancel?", " (openQa = openQa === 'qa-billing' ? null : 'qa-billing')}>Where do I update my payment method or change plans?", " (openQa = openQa === 'qa-accounts' ? null : 'qa-accounts')}>Do my clients need accounts?", " (openQa = openQa === 'qa-dispute-faq' ? null : 'qa-dispute-faq')}>What if a client disputes an agreement or payment?"];
const ANSWERS = ["They don't need an account. One link, no login — they see their files, approve, and pay. If they can open an email, they can use Mise.", "Files are encrypted in transit and at rest. Only you and the client you invite can see a project. We never use your work for anything.", "That's the point. The vault holds their files until payment clears. No more sending finals and hoping.", "Approvals, revision requests, contracts, and payments all live in one thread per project — not scattered across email and texts. When a client says \"I never approved that,\" the record is right there. Contract signatures are tamper-evident.", "No migration project, no export rituals. Download your files from Drive or Dropbox, drag them into your vault, and send each client a magic link — you can be running the same afternoon. Your clients install nothing; they open a link.", "Yes — studios are running client work through Mise today. Founding studios lock the 3% rate for life.", "Payment processing through the vault, automatic file release on payment, dunning for overdue invoices, and milestone management. You pay $0 when clients don't pay.", "You get full access for 7 days. A card is required upfront, but you're not charged until the trial ends — cancel anytime during the trial from Settings → Manage billing and you pay nothing.", "Go to Settings → Manage billing to open your billing portal, and cancel there. Your subscription stays active until the end of the billing period. No fees, no lock-in, no phone call required.", "Nothing is deleted. Your portal becomes read-only — no new projects, uploads, or invoices — but your clients keep full access to their portals and everything you've already released.", "Settings → Manage billing. The same billing portal handles payment methods, plan changes, and your invoice history.", "No. They get a single link per project — no signup, no password. They view, approve, and pay from that link.", "Every approval, revision, contract signature, and payment lives in one thread per project — not scattered across email. When a dispute comes up, your record is right there."];

describe('L4 — closing viewport + founding band', () => {
	it('#pricing lands on the closing section, exactly once', () => {
		assert.equal(page.split('id="pricing"').length - 1, 1);
		assert.ok(page.includes('<section class="closing" id="pricing">'));
	});
	it('pricing and the accordion share the closing section', () => {
		const closing = page.slice(page.indexOf('<section class="closing"'), page.indexOf('<section class="final"'));
		assert.ok(closing.includes('class="plans"'));
		assert.ok(closing.includes('class="qa-list"'));
		assert.ok(closing.includes('id="founding-watch"'), 'founding form relocated here, intact');
	});
	it('all 13 questions render in the accordion', () => {
		assert.equal(page.split('class="qa-item"').length - 1, 13);
		for (const q of QUESTIONS) assert.ok(page.includes(q), q);
	});
	it('all 13 answers survive verbatim (12 pre-existing + restored switch)', () => {
		for (const a of ANSWERS) assert.ok(page.includes(a), a.slice(0, 48));
	});
	it('single-open state: one openQa state, toggle closes the previous', () => {
		assert.ok(page.includes("let openQa = $state('qa-clients');"));
		assert.match(page, /\/\*\* @type \{string \| null\} \*\/\s*let openQa/);
		assert.equal(page.split('? null :').length - 1, 13, 'every item toggles through the one state');
		assert.equal(page.split('aria-expanded={openQa ===').length - 1, 13);
	});
	it('the retired sections are gone', () => {
		for (const dead of ['class="objections"', 'class="faq"', 'obj-grid', 'faq-item', 'fee-blocks', 'found-list', 'id="objections"', 'id="faq"'])
			assert.ok(!page.includes(dead), dead);
	});
	it('founding is a band: lock line verbatim, slim padding, form anchor target kept', () => {
		assert.ok(page.includes('Lock <em><span use:countup={{ value: 3, format: (n) => `${n}%` }}>3%</span></em> for life.'));
		assert.match(page, /\.founding \{ padding: 1\.4rem 0; \}/);
		assert.equal(page.split('href="#founding-watch"').length - 1, 2);
		assert.equal(page.split('id="founding-watch"').length - 1, 1);
	});
	it('plans + founding form machinery untouched in substance', () => {
		for (const v of [29, 49, 99]) assert.ok(page.includes(`use:countup={{ value: ${v},`), `plan $${v}`);
		assert.ok(page.includes('onsubmit={submitInterest}'));
		assert.ok(page.includes('id="founding-email"'));
	});
	it('no new hex colors (census stays <= 25)', () => {
		const hexes = page.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
		assert.ok(hexes.length <= 25, `hex census ${hexes.length}`);
	});
});
