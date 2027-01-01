// L4 (landing compression wave, audit pattern 5): .pricing +
// .objections + .faq collapse into ONE closing section — pricing
// left, a merged single-open accordion right, #pricing on the
// section — and .founding compresses to a band above it. The
// accordion carries the pre-existing Q&As (4 objections + 8 FAQ;
// the audit/commission count of 16 did not match source) PLUS the
// restored switch Q&A whose copy L1 displaced. The founding-access
// form (#founding-watch) survives, relocated into the closing
// section — its two CTAs still resolve.
// AMENDED (Joshua's cut-one ruling, post-L4): the duplicate dispute
// Q&A inherited from the objections (qa-disputes) is REMOVED; the
// FAQ's dispute item (qa-dispute-faq) stays, byte-verbatim. 13 -> 12
// items; counts below updated accordingly.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../src/routes/+page.svelte', import.meta.url), 'utf8');

const QUESTIONS = ["Will my clients use this?", "Is my work safe here?", "What if a client won't pay?", "How hard is it to switch?", "Is Mise live?", "What does the 3% cover?", "How does the 7-day free trial work?", "How do I cancel my subscription?", "What happens to my work if I cancel?", "Where do I update my payment method or change plans?", "Do my clients need accounts?", "What if a client disputes an agreement or payment?"];
const ANSWERS = ["One link per project. They open it, confirm their email with a quick code — or continue with Google — and they're in. No password to remember. They see their files, approve, and pay. If they can open an email, they can use Mise.", "Files are encrypted in transit and at rest. Only you and the client you invite can see a project. We never use your work for anything.", "That's the point. Your final files stay locked until you are paid. No more sending finals and hoping.", "No migration project, no export rituals. Download your files from Drive or Dropbox, drag them into your vault, and send each client an invite link — they sign in by magic link (a quick email code or Google), no password to remember. You can be running the same afternoon; your clients install nothing.", "Yes — studios are running client work through Mise today. Fees apply only when a client pays.", "Payment processing through the vault, final files release only when the invoice is paid, dunning for overdue invoices, and milestone management. You pay $0 in fees when clients don't pay.", "You get full access for 7 days. A card is required upfront, but you're not charged until the trial ends — cancel anytime during the trial from Settings → Manage billing and you pay nothing.", "Go to Settings → Manage billing to open your billing portal, and cancel there. Your subscription stays active until the end of the billing period. No fees, no lock-in, no phone call required.", "Nothing is deleted. Your portal becomes read-only — no new projects, uploads, or invoices — but your clients keep full access to their portals and everything you've already released.", "Settings → Manage billing. The same billing portal handles payment methods, plan changes, and your invoice history.", "No signup form and no password. They open their project link, confirm their email with a code — or continue with Google — and from that link they view, approve, and pay. That confirmation is the whole sign-in.", "Every approval, revision, contract signature, and payment lives in one thread per project — not scattered across email. When a dispute comes up, your record is right there."];

describe('L4 — closing viewport + founding band', () => {
	it('UX P1 (2026-11-01): the Plan rate field carries a flex share wide enough for its option text', () => {
		// Measured live: the select's options need ~205px (147px text
		// + padding + native arrow); the equal 160px share rendered
		// ~190px and clipped the last character of both labels.
		assert.match(page, /<div class="fx-rate">\s*<label for="calc-rate">/);
		assert.match(page, /\.fx-calc > \.fx-rate \{ flex: 1\.35 1 220px; \}/);
	});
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
	it('no COMING SOON tag on the White-Label card (removed 2026-10-15: the absolutely-positioned tag had no positioned ancestor and escaped to the page top)', () => {
		assert.ok(!page.includes('<span class="tag">COMING SOON</span>'));
		assert.ok(!page.includes('>COMING SOON<'), 'no rendered COMING SOON text anywhere in the page markup');
	});
	it('all 12 questions render in the accordion', () => {
		assert.equal(page.split('class="qa-item"').length - 1, 12);
		for (const q of QUESTIONS) assert.ok(page.includes(q), q);
	});
	it('all 12 answers survive verbatim (11 pre-existing + restored switch)', () => {
		for (const a of ANSWERS) assert.ok(page.includes(a), a.slice(0, 48));
	});
	it('the cut duplicate stays cut (item 4 removed, FAQ dispute item kept)', () => {
		assert.ok(!page.includes('What if a client disputes what was agreed?'));
		assert.ok(!page.includes('tamper-evident'));
		assert.ok(!page.includes('qa-disputes'));
		assert.ok(page.includes('What if a client disputes an agreement or payment?'));
	});
	it('single-open state: one openQa state, toggle closes the previous', () => {
		assert.ok(page.includes("let openQa = $state('qa-clients');"));
		assert.match(page, /\*\* @type \{string \| null\} \*\/\s*let openQa/);
		assert.equal(page.split('? null :').length - 1, 12, 'every item toggles through the one state');
		assert.equal(page.split('aria-expanded={openQa ===').length - 1, 12);
	});
	it('the retired sections are gone', () => {
		for (const dead of ['class="objections"', 'class="faq"', 'obj-grid', 'faq-item', 'fee-blocks', 'found-list', 'id="objections"', 'id="faq"'])
			assert.ok(!page.includes(dead), dead);
	});
	it('founding is a band: fee line verbatim, slim padding, form anchor target kept', () => {
		assert.ok(page.includes('<h2>Fees apply only when a client pays.</h2>'));
		assert.match(page, /\.founding \{ padding: 1\.4rem 0; \}/);
		assert.equal(page.split('href="#founding-watch"').length - 1, 2);
		assert.equal(page.split('id="founding-watch"').length - 1, 1);
	});
	it('plans + founding form machinery untouched in substance', () => {
		for (const v of [29, 49, 99]) assert.ok(page.includes(`<span>$${v}</span>`), `plan $${v} static numeral`);
		assert.ok(page.includes('onsubmit={submitInterest}'));
		assert.ok(page.includes('id="founding-email"'));
	});
	it('no new hex colors (census stays <= 33)', () => {
		// Re-based 2026-10-29 with L1/L2 (6-digit census) at 55 for the
		// Leak Check quiz block; tightened to the measured 33 by the quiz
		// hex cleanup (scoped --mq-* tokens). See L1's note.
		const hexes = page.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
		assert.ok(hexes.length <= 33, `hex census ${hexes.length}`);
	});
});
