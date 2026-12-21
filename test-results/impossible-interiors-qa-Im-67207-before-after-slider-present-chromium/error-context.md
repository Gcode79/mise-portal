# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: impossible-interiors-qa.spec.ts >> Impossible Interiors — Critical QA >> before/after slider present
- Location: tests\e2e\impossible-interiors-qa.spec.ts:16:2

# Error details

```
Test timeout of 30000ms exceeded.
```

```
Error: locator.scrollIntoViewIfNeeded: Test timeout of 30000ms exceeded.
Call log:
  - waiting for locator('text=One room, both photos')

```

# Page snapshot

```yaml
- generic [ref=e2]:
  - navigation [ref=e3]:
    - generic [ref=e4]:
      - link "Mise home" [ref=e5] [cursor=pointer]:
        - /url: ""
        - img "Mise" [ref=e6]
        - generic [ref=e7]: Mise
      - generic [ref=e8]:
        - link "Story" [ref=e9] [cursor=pointer]:
          - /url: "#story"
        - link "Product" [ref=e10] [cursor=pointer]:
          - /url: "#product"
        - link "Pricing" [ref=e11] [cursor=pointer]:
          - /url: "#pricing"
        - link "Sign in" [ref=e12] [cursor=pointer]:
          - /url: login
        - link "Get started" [ref=e13] [cursor=pointer]:
          - /url: signup
        - button "Share Mise" [ref=e14] [cursor=pointer]
        - button "Switch to dark mode" [ref=e21] [cursor=pointer]
  - banner [ref=e24]:
    - generic [ref=e28]:
      - generic [ref=e29]:
        - generic [ref=e30]: Built for creative studios
        - heading "The client portal creative studios deserve." [level=1] [ref=e31]
        - paragraph [ref=e32]: Bookings, contracts, payments, and client files — one calm workspace, from first hello to final delivery.
        - generic [ref=e33]:
          - link "Get started" [ref=e34] [cursor=pointer]:
            - /url: signup
          - link "See how it works" [ref=e35] [cursor=pointer]:
            - /url: "#product"
        - paragraph [ref=e36]: 7-day free trial · Card required upfront · Cancel anytime
      - generic [ref=e38]:
        - generic [ref=e39]:
          - generic [ref=e40]: Client portal — Koto Studio
          - generic [ref=e41]: Awaiting payment
        - generic [ref=e43]:
          - generic [ref=e44]:
            - generic [ref=e45]: JPG
            - generic [ref=e46]:
              - generic [ref=e47]: FINAL_Gallery_042.jpg
              - generic [ref=e48]: Full-resolution deliverable · 24.1 MB
            - generic [ref=e49]: Locked
          - generic [ref=e50]:
            - generic [ref=e51]: PDF
            - generic [ref=e52]:
              - generic [ref=e53]: Brand_Board_v3.pdf
              - generic [ref=e54]: Final brand board · 8.4 MB
            - generic [ref=e55]: Locked
          - generic [ref=e56]:
            - generic [ref=e57]: ZIP
            - generic [ref=e58]:
              - generic [ref=e59]: Print_Package.zip
              - generic [ref=e60]: Print-ready files · 112.7 MB
            - generic [ref=e61]: Locked
  - region "Where does your studio leak time?" [ref=e62]:
    - generic [ref=e63]:
      - paragraph [ref=e64]: The Leak Check · 60 seconds
      - heading "Where does your studio leak time?" [level=2] [ref=e65]
      - generic [ref=e66]:
        - generic [ref=e67]:
          - paragraph [ref=e68]: Answer for how things actually run today — not how they are supposed to. Five questions → your score → the one fix that buys back the most hours. No email required to take the check.
          - button "Start the check" [ref=e69]
        - generic [ref=e70]:
          - button "Next question" [ref=e71]
          - button "← Back" [ref=e72]
        - generic [ref=e73]:
          - paragraph
          - generic [ref=e74]:
            - link "Start the 7-day free trial — card required, cancel anytime" [ref=e75] [cursor=pointer]:
              - /url: signup
            - link "See plans first" [ref=e76] [cursor=pointer]:
              - /url: "#pricing"
          - button "↻ Start over" [ref=e77]
  - generic [ref=e79]:
    - paragraph [ref=e80]: One portal, two points of view
    - heading "The same project, seen from each side of the table." [level=2] [ref=e81]
    - group "Point of view" [ref=e82]:
      - button "Studio side" [pressed] [ref=e83]
      - button "Client side" [ref=e84]
    - generic [ref=e85]:
      - generic [ref=e86]:
        - 'heading "Your side: send it and stop chasing." [level=3] [ref=e87]'
        - paragraph [ref=e88]: Upload the finals, send one link, and get on with the next job. The portal holds the files until the invoice clears — then it lets go on its own.
      - generic [ref=e89]:
        - generic [ref=e90]: Invoice INV-2026-089$1,200.00
        - generic [ref=e91]: Final filesLocked
        - generic [ref=e92]: Client linkSent
        - generic [ref=e93]: Your next stepNone
  - generic [ref=e95]:
    - paragraph [ref=e96]: How it works
    - heading "Three steps from scope to settled." [level=2] [ref=e97]
    - generic [ref=e98]:
      - generic [ref=e99]:
        - paragraph [ref=e100]: Step 01
        - heading "Send one link" [level=3] [ref=e101]
        - paragraph [ref=e102]: Your client gets a single portal link — bookings, contract, invoice, and the files, all behind it.
      - generic [ref=e103]:
        - paragraph [ref=e104]: Step 02
        - heading "Client pays through Stripe" [level=3] [ref=e105]
        - paragraph [ref=e106]: The invoice is paid by card through Stripe. Until it clears, the final files stay locked.
      - generic [ref=e107]:
        - paragraph [ref=e108]: Step 03
        - heading "Files unlock on their own" [level=3] [ref=e109]
        - paragraph [ref=e110]: The moment payment lands, the portal releases the files. No follow-up email. No “just checking in.”
    - generic [ref=e111]:
      - generic [ref=e112]: Client portal — Koto StudioAwaiting payment
      - generic [ref=e113]:
        - generic [ref=e114]: JPG
        - generic [ref=e115]: FINAL_Gallery_042.jpgFull-resolution deliverable · 24.1 MB
        - generic [ref=e116]: Locked
      - generic [ref=e117]:
        - generic [ref=e118]: PDF
        - generic [ref=e119]: Brand_Board_v3.pdfFinal brand board · 8.4 MB
        - generic [ref=e120]: Locked
      - generic [ref=e121]:
        - generic [ref=e122]: ZIP
        - generic [ref=e123]: Print_Package.zipPrint-ready files · 112.7 MB
        - generic [ref=e124]: Locked
      - generic [ref=e125]:
        - button "Simulate client payment" [ref=e126]
        - paragraph [ref=e127]: Watch the locks. Nothing here moves until the invoice clears.
      - generic [ref=e128]:
        - generic [ref=e129]: Invoice$1,200.00
        - generic [ref=e130]: Mise fee · 3%− $36.00
        - generic [ref=e131]: You receive$1,164.00
  - region "The receipts" [ref=e132]:
    - generic [ref=e133]:
      - paragraph [ref=e134]: •Final files release only when the invoice is paid.
      - paragraph [ref=e135]: •The Mise transaction fee is 3% on Solo and Studio, 2% on White-Label.
      - paragraph [ref=e136]: •Stripe processing fees and your monthly subscription are separate.
  - generic [ref=e138]:
    - paragraph [ref=e139]: WHO IT'S NOT FOR
    - heading [level=2] [ref=e140]:
      - text: If you
      - emphasis [ref=e141]: like
      - text: the chaos, keep it.
    - paragraph [ref=e142]: Mise isn't a chat app, an inbox, or another bloated project manager. It's the opposite of a Slack channel where finals go to die, an email thread nobody can search, and a Monday board your clients will never open. If your clients already pay on time and never lose a file — you genuinely don't need us. On Net-30 or POs? Set the terms; the vault holds finals until the invoice clears, on your schedule.
  - generic [ref=e144]:
    - paragraph [ref=e145]: HOW IT WORKS
    - heading "Convenient for creator and client." [level=2] [ref=e146]
    - generic [ref=e147]:
      - tablist "The workflow, step by step" [ref=e148]:
        - tab "1. Approve Contract" [selected] [ref=e149]
        - tab "2. Pay Invoice" [ref=e150]
        - tab "3. Auto-Unlock Vault" [ref=e151]
      - group "Point of view" [ref=e152]:
        - button "Studio View" [pressed] [ref=e153]
        - button "Client View" [ref=e154]
    - generic [ref=e156]:
      - generic [ref=e157]:
        - paragraph [ref=e158]: STUDIO SERVICES AGREEMENT
        - paragraph [ref=e159]: Brand identity & website design
        - paragraph [ref=e160]: Between your studio and your client — scope, milestones, and payment terms.
        - paragraph [ref=e161]: Signed Date
      - generic [ref=e162]: Sent to your client — they approve or ask for changes right here.
  - region "Product narrative in motion" [ref=e163]:
    - generic [ref=e164]:
      - generic [ref=e165]:
        - paragraph [ref=e166]: How your project moves
        - heading "From first upload to final delivery — files release when payment clears." [level=2] [ref=e167]
      - group "Narrative progress" [ref=e169]:
        - generic [ref=e170]: Project created
        - generic [ref=e173]: Agreement signed
        - generic [ref=e176]: Invoice issued
        - generic [ref=e179]: Payment clears
        - generic [ref=e182]: Deliverable released
      - generic [ref=e185]:
        - generic [ref=e186]:
          - generic [ref=e187]: Demo · Step one
          - generic [ref=e188]: "01"
          - heading "Project created" [level=3] [ref=e189]
          - paragraph [ref=e190]: The studio uploads final files and sends one portal link. Finals land in the vault — locked, not delivered.
          - button "Send link" [ref=e192]
        - img "Vault door state" [ref=e195]
      - generic [ref=e207]:
        - paragraph [ref=e208]:
          - generic [ref=e209]: How it works
          - text: Each step moves your project forward — files are locked until payment clears, then release automatically.
        - paragraph [ref=e210]:
          - generic [ref=e211]: What you see
          - text: The vault door reflects where your project is in the flow. Closed when awaiting payment, open when released.
        - paragraph [ref=e212]:
          - generic [ref=e213]: Your control
          - text: Tap through the steps or scroll — the state follows your project, not a timer.
        - paragraph [ref=e214]:
          - generic [ref=e215]: Reduced motion
          - text: All motion respects your system preference. The vault state is always clear without animation.
  - generic [ref=e217]:
    - generic [ref=e218]:
      - paragraph [ref=e219]: FOUNDING STUDIOS
      - heading "Fees apply only when a client pays." [level=2] [ref=e220]
      - paragraph [ref=e221]: Solo and Studio run at 3%. White-Label runs at 2%.
    - paragraph [ref=e222]: Portal live in a day — we set it up with you. · Direct line to the roadmap. · Founding badge in your studio settings.
    - link "Get founding access" [ref=e223] [cursor=pointer]:
      - /url: "#founding-watch"
  - generic [ref=e225]:
    - generic [ref=e226]:
      - generic [ref=e227]:
        - generic [ref=e228]:
          - paragraph [ref=e229]: PRICING
          - heading [level=2] [ref=e230]:
            - text: Simple plans,
            - emphasis [ref=e231]: serious
            - text: value.
        - generic [ref=e232]:
          - generic [ref=e233]:
            - heading "Solo" [level=3] [ref=e234]
            - paragraph [ref=e235]: For independent studios getting organized.
            - paragraph [ref=e236]: $29/month
            - list [ref=e237]:
              - listitem [ref=e238]: Up to 5 clients
              - listitem [ref=e239]: 100 GB file vault
              - listitem [ref=e240]: 3 payment milestones per project
              - listitem [ref=e241]: File sharing & approvals
            - link "Choose Solo" [ref=e242] [cursor=pointer]:
              - /url: signup?plan=solo
            - paragraph [ref=e243]: 3% fee when clients pay — $0 fee when they don’t
          - generic [ref=e244]:
            - text: MOST POPULAR
            - heading "Studio" [level=3] [ref=e245]
            - paragraph [ref=e246]: For growing studios with more clients.
            - paragraph [ref=e247]: $49/month
            - list [ref=e248]:
              - listitem [ref=e249]: Everything in Solo
              - listitem [ref=e250]: Up to 25 clients
              - listitem [ref=e251]: 500 GB file vault
              - listitem [ref=e252]: 10 payment milestones per project
              - listitem [ref=e253]: Priority support
            - link "Choose Studio" [ref=e254] [cursor=pointer]:
              - /url: signup?plan=studio
            - paragraph [ref=e255]: 3% fee when clients pay — $0 fee when they don’t
          - generic [ref=e256]:
            - heading "White-Label" [level=3] [ref=e257]
            - paragraph [ref=e258]: For studios that want it to look like theirs.
            - paragraph [ref=e259]: $99/month
            - list [ref=e260]:
              - listitem [ref=e261]: Everything in Studio
              - listitem [ref=e262]: Unlimited clients
              - listitem [ref=e263]: 2 TB file vault
              - listitem [ref=e264]: Unlimited payment milestones
              - listitem [ref=e265]: Remove Mise branding from your client portal
            - link "Choose White-Label" [ref=e266] [cursor=pointer]:
              - /url: signup?plan=whitelabel
            - paragraph [ref=e267]: 2% fee when clients pay — $0 fee when they don’t
      - generic [ref=e268]:
        - generic [ref=e269]:
          - text: Invoice amount ($)
          - spinbutton "Invoice amount ($)" [ref=e270]: "1200"
        - generic [ref=e271]:
          - text: Plan rate
          - combobox "Plan rate" [ref=e272]:
            - option "3% — Solo / Studio" [selected]
            - option "2% — White-Label"
        - generic [ref=e273]: Mise fee− $36.00
        - generic [ref=e274]: You receive$1,164.00
      - generic [ref=e275]:
        - button [ref=e276]:
          - heading "About the 3%." [level=3] [ref=e277]
          - text: +
        - generic [ref=e279]:
          - paragraph [ref=e280]: "Mise charges a transaction fee only when a client pays — 3% on Solo and Studio, 2% on White-Label. $0 in fees when you don't. On a $5,000 invoice, that's $150 (Solo/Studio) or $100 (White-Label), plus Stripe's 2.9% + 30¢. Subscriptions are separate: the transaction fee applies only to client payments processed through Mise. No setup fees, and no minimums — the fee only exists when a client pays."
          - paragraph [ref=e281]: Keep control of final deliverables until payment clears—with approvals, payment, and handoff in one place. You're not buying software. You're buying the end of chasing payments.
      - generic [ref=e282]:
        - paragraph [ref=e283]: FAIR QUESTIONS
        - heading [level=2] [ref=e284]:
          - text: What you're
          - emphasis [ref=e285]: actually
          - text: wondering.
        - generic [ref=e286]:
          - generic [ref=e287]:
            - heading [level=3] [ref=e288]:
              - button "Will my clients use this?" [expanded] [ref=e289]: Will my clients use this?+
            - paragraph [ref=e291]: One link per project. They open it, confirm their email with a quick code — or continue with Google — and they're in. No password to remember. They see their files, approve, and pay. If they can open an email, they can use Mise.
          - heading [level=3] [ref=e293]:
            - button "Is my work safe here?" [ref=e294]: Is my work safe here?+
          - heading [level=3] [ref=e296]:
            - button "What if a client won't pay?" [ref=e297]: What if a client won't pay?+
          - heading [level=3] [ref=e299]:
            - button "How hard is it to switch?" [ref=e300]: How hard is it to switch?+
          - heading [level=3] [ref=e302]:
            - button "Is Mise live?" [ref=e303]: Is Mise live?+
          - heading [level=3] [ref=e305]:
            - button "What does the 3% cover?" [ref=e306]: What does the 3% cover?+
          - heading [level=3] [ref=e308]:
            - button "How does the 7-day free trial work?" [ref=e309]: How does the 7-day free trial work?+
          - heading [level=3] [ref=e311]:
            - button "How do I cancel my subscription?" [ref=e312]: How do I cancel my subscription?+
          - heading [level=3] [ref=e314]:
            - button "What happens to my work if I cancel?" [ref=e315]: What happens to my work if I cancel?+
          - heading [level=3] [ref=e317]:
            - button "Where do I update my payment method or change plans?" [ref=e318]: Where do I update my payment method or change plans?+
          - heading [level=3] [ref=e320]:
            - button "Do my clients need accounts?" [ref=e321]: Do my clients need accounts?+
          - heading [level=3] [ref=e323]:
            - button "What if a client disputes an agreement or payment?" [ref=e324]: What if a client disputes an agreement or payment?+
    - link "Get started" [ref=e326] [cursor=pointer]:
      - /url: signup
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
> 18 | 		await page.locator('text=One room, both photos').scrollIntoViewIfNeeded();
     |                                                    ^ Error: locator.scrollIntoViewIfNeeded: Test timeout of 30000ms exceeded.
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
  56 | 		await expect(page.locator('#ba')).toBeAttached();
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