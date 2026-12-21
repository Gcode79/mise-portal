# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: impossible-interiors-qa.spec.ts >> Impossible Interiors — Critical QA >> reduced-motion preference preserves content visibility
- Location: tests\e2e\impossible-interiors-qa.spec.ts:49:2

# Error details

```
Error: expect(locator).toBeAttached() failed

Locator: locator('#ba')
Expected: attached
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeAttached" locator('#ba') with timeout 5000ms
  - waiting for locator('#ba')

```

```yaml
- navigation:
  - link "Mise home":
    - /url: /
    - img "Mise"
    - text: Mise
  - link "Story":
    - /url: "#story"
  - link "Product":
    - /url: "#product"
  - link "Pricing":
    - /url: "#pricing"
  - link "Sign in":
    - /url: /login
  - link "Get started":
    - /url: /signup
  - button "Share Mise"
  - button "Switch to dark mode"
- banner:
  - text: Built for creative studios
  - heading "The client portal creative studios deserve." [level=1]
  - paragraph: Bookings, contracts, payments, and client files — one calm workspace, from first hello to final delivery.
  - link "Get started":
    - /url: /signup
  - link "See how it works":
    - /url: "#product"
  - paragraph: 7-day free trial · Card required upfront · Cancel anytime
  - text: Client portal — Koto Studio Awaiting payment JPG FINAL_Gallery_042.jpg Full-resolution deliverable · 24.1 MB Locked PDF Brand_Board_v3.pdf Final brand board · 8.4 MB Locked ZIP Print_Package.zip Print-ready files · 112.7 MB Locked
- region "Where does your studio leak time?":
  - paragraph: The Leak Check · 60 seconds
  - heading "Where does your studio leak time?" [level=2]
  - paragraph: Answer for how things actually run today — not how they are supposed to. Five questions → your score → the one fix that buys back the most hours. No email required to take the check.
  - button "Start the check"
  - button "Next question"
  - button "← Back"
  - paragraph
  - link "Start the 7-day free trial — card required, cancel anytime":
    - /url: /signup
  - link "See plans first":
    - /url: "#pricing"
  - button "↻ Start over"
- paragraph: One portal, two points of view
- heading "The same project, seen from each side of the table." [level=2]
- group "Point of view":
  - button "Studio side" [pressed]
  - button "Client side"
- 'heading "Your side: send it and stop chasing." [level=3]'
- paragraph: Upload the finals, send one link, and get on with the next job. The portal holds the files until the invoice clears — then it lets go on its own.
- text: Invoice INV-2026-089$1,200.00 Final filesLocked Client linkSent Your next stepNone
- paragraph: How it works
- heading "Three steps from scope to settled." [level=2]
- paragraph: Step 01
- heading "Send one link" [level=3]
- paragraph: Your client gets a single portal link — bookings, contract, invoice, and the files, all behind it.
- paragraph: Step 02
- heading "Client pays through Stripe" [level=3]
- paragraph: The invoice is paid by card through Stripe. Until it clears, the final files stay locked.
- paragraph: Step 03
- heading "Files unlock on their own" [level=3]
- paragraph: The moment payment lands, the portal releases the files. No follow-up email. No “just checking in.”
- text: Client portal — Koto StudioAwaiting payment JPG FINAL_Gallery_042.jpgFull-resolution deliverable · 24.1 MB Locked PDF Brand_Board_v3.pdfFinal brand board · 8.4 MB Locked ZIP Print_Package.zipPrint-ready files · 112.7 MB Locked
- button "Simulate client payment"
- paragraph: Watch the locks. Nothing here moves until the invoice clears.
- text: Invoice$1,200.00 Mise fee · 3%− $36.00 You receive$1,164.00
- region "The receipts":
  - paragraph: •Final files release only when the invoice is paid.
  - paragraph: •The Mise transaction fee is 3% on Solo and Studio, 2% on White-Label.
  - paragraph: •Stripe processing fees and your monthly subscription are separate.
- paragraph: WHO IT'S NOT FOR
- heading "If you like the chaos, keep it." [level=2]:
  - text: If you
  - emphasis: like
  - text: the chaos, keep it.
- paragraph: Mise isn't a chat app, an inbox, or another bloated project manager. It's the opposite of a Slack channel where finals go to die, an email thread nobody can search, and a Monday board your clients will never open. If your clients already pay on time and never lose a file — you genuinely don't need us. On Net-30 or POs? Set the terms; the vault holds finals until the invoice clears, on your schedule.
- paragraph: HOW IT WORKS
- heading "Convenient for creator and client." [level=2]
- tablist "The workflow, step by step":
  - tab "1. Approve Contract" [selected]
  - tab "2. Pay Invoice"
  - tab "3. Auto-Unlock Vault"
- group "Point of view":
  - button "Studio View" [pressed]
  - button "Client View"
- paragraph: STUDIO SERVICES AGREEMENT
- paragraph: Brand identity & website design
- paragraph: Between your studio and your client — scope, milestones, and payment terms.
- paragraph: Signed Date
- text: Sent to your client — they approve or ask for changes right here.
- region "Product narrative in motion":
  - paragraph: How your project moves
  - heading "From first upload to final delivery — files release when payment clears." [level=2]
  - group "Narrative progress": Project created Agreement signed Invoice issued Payment clears Deliverable released
  - text: Demo · Step one 01
  - heading "Project created" [level=3]
  - paragraph: The studio uploads final files and sends one portal link. Finals land in the vault — locked, not delivered.
  - button "Send link"
  - img "Vault door state"
  - paragraph: How it works Each step moves your project forward — files are locked until payment clears, then release automatically.
  - paragraph: What you see The vault door reflects where your project is in the flow. Closed when awaiting payment, open when released.
  - paragraph: Your control Tap through the steps or scroll — the state follows your project, not a timer.
  - paragraph: Reduced motion All motion respects your system preference. The vault state is always clear without animation.
- paragraph: FOUNDING STUDIOS
- heading "Fees apply only when a client pays." [level=2]
- paragraph: Solo and Studio run at 3%. White-Label runs at 2%.
- paragraph: Portal live in a day — we set it up with you. · Direct line to the roadmap. · Founding badge in your studio settings.
- link "Get founding access":
  - /url: "#founding-watch"
- paragraph: PRICING
- heading "Simple plans, serious value." [level=2]:
  - text: Simple plans,
  - emphasis: serious
  - text: value.
- heading "Solo" [level=3]
- paragraph: For independent studios getting organized.
- paragraph: $29/month
- list:
  - listitem: Up to 5 clients
  - listitem: 100 GB file vault
  - listitem: 3 payment milestones per project
  - listitem: File sharing & approvals
- link "Choose Solo":
  - /url: /signup?plan=solo
- paragraph: 3% fee when clients pay — $0 fee when they don’t
- text: MOST POPULAR
- heading "Studio" [level=3]
- paragraph: For growing studios with more clients.
- paragraph: $49/month
- list:
  - listitem: Everything in Solo
  - listitem: Up to 25 clients
  - listitem: 500 GB file vault
  - listitem: 10 payment milestones per project
  - listitem: Priority support
- link "Choose Studio":
  - /url: /signup?plan=studio
- paragraph: 3% fee when clients pay — $0 fee when they don’t
- heading "White-Label" [level=3]
- paragraph: For studios that want it to look like theirs.
- paragraph: $99/month
- list:
  - listitem: Everything in Studio
  - listitem: Unlimited clients
  - listitem: 2 TB file vault
  - listitem: Unlimited payment milestones
  - listitem: Remove Mise branding from your client portal
- link "Choose White-Label":
  - /url: /signup?plan=whitelabel
- paragraph: 2% fee when clients pay — $0 fee when they don’t
- text: Invoice amount ($)
- spinbutton "Invoice amount ($)": "1200"
- text: Plan rate
- combobox "Plan rate":
  - option "3% — Solo / Studio" [selected]
  - option "2% — White-Label"
- text: Mise fee− $36.00 You receive$1,164.00
- button "About the 3%.":
  - heading "About the 3%." [level=3]
- paragraph: "Mise charges a transaction fee only when a client pays — 3% on Solo and Studio, 2% on White-Label. $0 in fees when you don't. On a $5,000 invoice, that's $150 (Solo/Studio) or $100 (White-Label), plus Stripe's 2.9% + 30¢. Subscriptions are separate: the transaction fee applies only to client payments processed through Mise. No setup fees, and no minimums — the fee only exists when a client pays."
- paragraph: Keep control of final deliverables until payment clears—with approvals, payment, and handoff in one place. You're not buying software. You're buying the end of chasing payments.
- paragraph: FAIR QUESTIONS
- heading "What you're actually wondering." [level=2]:
  - text: What you're
  - emphasis: actually
  - text: wondering.
- heading "Will my clients use this?" [level=3]:
  - button "Will my clients use this?" [expanded]
- paragraph: One link per project. They open it, confirm their email with a quick code — or continue with Google — and they're in. No password to remember. They see their files, approve, and pay. If they can open an email, they can use Mise.
- heading "Is my work safe here?" [level=3]:
  - button "Is my work safe here?"
- heading "What if a client won't pay?" [level=3]:
  - button "What if a client won't pay?"
- heading "How hard is it to switch?" [level=3]:
  - button "How hard is it to switch?"
- heading "Is Mise live?" [level=3]:
  - button "Is Mise live?"
- heading "What does the 3% cover?" [level=3]:
  - button "What does the 3% cover?"
- heading "How does the 7-day free trial work?" [level=3]:
  - button "How does the 7-day free trial work?"
- heading "How do I cancel my subscription?" [level=3]:
  - button "How do I cancel my subscription?"
- heading "What happens to my work if I cancel?" [level=3]:
  - button "What happens to my work if I cancel?"
- heading "Where do I update my payment method or change plans?" [level=3]:
  - button "Where do I update my payment method or change plans?"
- heading "Do my clients need accounts?" [level=3]:
  - button "Do my clients need accounts?"
- heading "What if a client disputes an agreement or payment?" [level=3]:
  - button "What if a client disputes an agreement or payment?"
- link "Get started":
  - /url: /signup
```

# Test source

```ts
  1  | import { test, expect } from '@playwright/test';
  2  | 
  3  | test.describe('Impossible Interiors — Critical QA', () => {
  4  | 
  5  | 	test('page loads successfully', async ({ page }) => {
  6  | 		const response = await page.goto('/');
  7  | 		expect(response?.status()).toBe(200);
  8  | 	});
  9  | 
  10 | 	test('hero section renders', async ({ page }) => {
  11 | 		await page.goto('/');
  12 | 		await expect(page.locator('h1')).toContainText('Virtual staging for realtors');
  13 | 		await expect(page.locator('.eyebrow')).toContainText('Nationwide · 24-hour turnaround');
  14 | 	});
  15 | 
  16 | 	test('before/after slider present', async ({ page }) => {
  17 | 		await page.goto('/');
  18 | 		await page.locator('text=One room, both photos').scrollIntoViewIfNeeded();
  19 | 		await expect(page.locator('#ba')).toBeAttached();
  20 | 		await expect(page.locator('.ba-before')).toBeAttached();
  21 | 		await expect(page.locator('.ba-after')).toBeAttached();
  22 | 	});
  23 | 
  24 | 	test('slider handle moves with pointer input', async ({ page }) => {
  25 | 		await page.goto('/');
  26 | 		await page.locator('#ba').scrollIntoViewIfNeeded();
  27 | 		const handle = page.locator('.ba-handle');
  28 | 		await expect(handle).toBeVisible();
  29 | 		// Get initial position
  30 | 		const initialPos = await handle.evaluate(el => el.style.left);
  31 | 		// Drag the handle
  32 | 		await handle.dragTo(page.locator('.ba-handle').locator('..'), { targetPosition: { x: 200, y: 0 } });
  33 | 		// Position should have changed
  34 | 		const finalPos = await handle.evaluate(el => el.style.left);
  35 | 		expect(finalPos).not.toBe(initialPos);
  36 | 	});
  37 | 
  38 | 	test('slider handle reachable via keyboard', async ({ page }) => {
  39 | 		await page.goto('/');
  40 | 		await page.locator('#ba').scrollIntoViewIfNeeded();
  41 | 		// Tab to the range input
  42 | 		await page.keyboard.press('Tab');
  43 | 		const rangeInput = page.locator('#ba-range');
  44 | 		if ((await rangeInput.count()) > 0) {
  45 | 			await expect(rangeInput).toBeFocused();
  46 | 		}
  47 | 	});
  48 | 
  49 | 	test('reduced-motion preference preserves content visibility', async ({ page }) => {
  50 | 		await page.goto('/', {
  51 | 			extraHTTPHeaders: {
  52 | 				'Sec-CH-Prefers-Reduced-Motion': 'reduce',
  53 | 			},
  54 | 		});
  55 | 		await expect(page.locator('h1')).toBeVisible();
> 56 | 		await expect(page.locator('#ba')).toBeAttached();
     |                                     ^ Error: expect(locator).toBeAttached() failed
  57 | 	});
  58 | 
  59 | 	test('enquiry form present', async ({ page }) => {
  60 | 		await page.goto('/');
  61 | 		await page.locator('text=Send your photos').scrollIntoViewIfNeeded();
  62 | 		const form = page.locator('.eq-card');
  63 | 		await expect(form).toBeAttached();
  64 | 	});
  65 | 
  66 | 	test('enquiry form validation works', async ({ page }) => {
  67 | 		await page.goto('/');
  68 | 		await page.locator('text=Send your photos').scrollIntoViewIfNeeded();
  69 | 		const sendBtn = page.locator('.eq-card .btn').first();
  70 | 		await sendBtn.click();
  71 | 		// Should show validation errors, not submit
  72 | 		await expect(page.locator('.eq-fail')).toBeVisible();
  73 | 	});
  74 | 
  75 | 	test('pricing section present', async ({ page }) => {
  76 | 		await page.goto('/');
  77 | 		await page.locator('text=$25').scrollIntoViewIfNeeded();
  78 | 		await expect(page.locator('text=$25')).toBeVisible();
  79 | 	});
  80 | 
  81 | 	test('disclosure guide link present', async ({ page }) => {
  82 | 		await page.goto('/');
  83 | 		const disclosureLink = page.locator('a[href*="disclosure-guide"]');
  84 | 		await expect(disclosureLink).toBeAttached();
  85 | 	});
  86 | 
  87 | 	test('no console errors on page load', async ({ page }) => {
  88 | 		const errors: string[] = [];
  89 | 		page.on('console', msg => {
  90 | 			if (msg.type() === 'error') errors.push(msg.text());
  91 | 		});
  92 | 		await page.goto('/');
  93 | 		await page.waitForTimeout(2000);
  94 | 		expect(errors).toHaveLength(0);
  95 | 	});
  96 | });
  97 | 
```