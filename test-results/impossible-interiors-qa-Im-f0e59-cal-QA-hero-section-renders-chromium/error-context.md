# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: impossible-interiors-qa.spec.ts >> Impossible Interiors — Critical QA >> hero section renders
- Location: tests\e2e\impossible-interiors-qa.spec.ts:10:2

# Error details

```
Error: expect(locator).toContainText(expected) failed

Locator: locator('h1')
Expected substring: "Virtual staging for realtors"
Received string:    "The client portal creative studios deserve."
Timeout: 5000ms

Call log:
  - Expect "toContainText" locator('h1') with timeout 5000ms
  - waiting for locator('h1')
    14 × locator resolved to <h1 class="hero-h1 enter enter-h premium-scroll-reveal svelte-1uha8ag revealed">The client portal creative studios deserve.</h1>
       - unexpected value "The client portal creative studios deserve."

```

```yaml
- heading "The client portal creative studios deserve." [level=1]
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
> 12 | 		await expect(page.locator('h1')).toContainText('Virtual staging for realtors');
     |                                    ^ Error: expect(locator).toContainText(expected) failed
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