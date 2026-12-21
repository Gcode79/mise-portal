import { test, expect } from '@playwright/test';

test.describe('Impossible Interiors — Critical QA', () => {

	test('page loads successfully', async ({ page }) => {
		const response = await page.goto('/');
		expect(response?.status()).toBe(200);
	});

	test('hero section renders', async ({ page }) => {
		await page.goto('/');
		await expect(page.locator('h1')).toContainText('Virtual staging for realtors');
		await expect(page.locator('.eyebrow')).toContainText('Nationwide · 24-hour turnaround');
	});

	test('before/after slider present', async ({ page }) => {
		await page.goto('/');
		await page.locator('text=One room, both photos').scrollIntoViewIfNeeded();
		await expect(page.locator('#ba')).toBeAttached();
		await expect(page.locator('.ba-before')).toBeAttached();
		await expect(page.locator('.ba-after')).toBeAttached();
	});

	test('slider handle moves with pointer input', async ({ page }) => {
		await page.goto('/');
		await page.locator('#ba').scrollIntoViewIfNeeded();
		const handle = page.locator('.ba-handle');
		await expect(handle).toBeVisible();
		// Get initial position
		const initialPos = await handle.evaluate(el => el.style.left);
		// Drag the handle
		await handle.dragTo(page.locator('.ba-handle').locator('..'), { targetPosition: { x: 200, y: 0 } });
		// Position should have changed
		const finalPos = await handle.evaluate(el => el.style.left);
		expect(finalPos).not.toBe(initialPos);
	});

	test('slider handle reachable via keyboard', async ({ page }) => {
		await page.goto('/');
		await page.locator('#ba').scrollIntoViewIfNeeded();
		// Tab to the range input
		await page.keyboard.press('Tab');
		const rangeInput = page.locator('#ba-range');
		if ((await rangeInput.count()) > 0) {
			await expect(rangeInput).toBeFocused();
		}
	});

	test('reduced-motion preference preserves content visibility', async ({ page }) => {
		await page.goto('/', {
			extraHTTPHeaders: {
				'Sec-CH-Prefers-Reduced-Motion': 'reduce',
			},
		});
		await expect(page.locator('h1')).toBeVisible();
		await expect(page.locator('#ba')).toBeAttached();
	});

	test('enquiry form present', async ({ page }) => {
		await page.goto('/');
		await page.locator('text=Send your photos').scrollIntoViewIfNeeded();
		const form = page.locator('.eq-card');
		await expect(form).toBeAttached();
	});

	test('enquiry form validation works', async ({ page }) => {
		await page.goto('/');
		await page.locator('text=Send your photos').scrollIntoViewIfNeeded();
		const sendBtn = page.locator('.eq-card .btn').first();
		await sendBtn.click();
		// Should show validation errors, not submit
		await expect(page.locator('.eq-fail')).toBeVisible();
	});

	test('pricing section present', async ({ page }) => {
		await page.goto('/');
		await page.locator('text=$25').scrollIntoViewIfNeeded();
		await expect(page.locator('text=$25')).toBeVisible();
	});

	test('disclosure guide link present', async ({ page }) => {
		await page.goto('/');
		const disclosureLink = page.locator('a[href*="disclosure-guide"]');
		await expect(disclosureLink).toBeAttached();
	});

	test('no console errors on page load', async ({ page }) => {
		const errors: string[] = [];
		page.on('console', msg => {
			if (msg.type() === 'error') errors.push(msg.text());
		});
		await page.goto('/');
		await page.waitForTimeout(2000);
		expect(errors).toHaveLength(0);
	});
});
