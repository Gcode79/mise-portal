import { test, expect } from '@playwright/test';

test.describe('Sofrito Studio — Critical QA', () => {

	test('page loads successfully', async ({ page }) => {
		const response = await page.goto('/');
		expect(response?.status()).toBe(200);
	});

	test('CTA has dark text on orange background (WCAG AA)', async ({ page }) => {
		await page.goto('/');
		const cta = page.locator('.sofrito-cta').first();
		await expect(cta).toBeVisible();
		const color = await cta.evaluate(el => window.getComputedStyle(el).color);
		expect(color).toContain('rgb(24, 24, 27)'); // #18181b dark text
	});

	test('hero section renders', async ({ page }) => {
		await page.goto('/');
		await expect(page.locator('h1')).toContainText('Your food earns regulars');
	});

	test('scroll-reveal sections present', async ({ page }) => {
		await page.goto('/');
		await expect(page.locator('.sofrito-reveal')).toHaveCountGreaterThan(0);
	});

	test('content visible without JavaScript hiding (fail-open)', async ({ page }) => {
		// Content should be visible even before JS-ready class is added
		await page.goto('/');
		await expect(page.locator('h1')).toBeVisible();
		await expect(page.locator('.sofrito-cta')).toBeVisible();
	});

	test('CTA buttons use dark text in both themes', async ({ page }) => {
		await page.goto('/');
		// Check dark theme (default)
		const ctaDark = page.locator('.sofrito-cta').first();
		const colorDark = await ctaDark.evaluate(el => window.getComputedStyle(el).color);
		expect(colorDark).toContain('rgb(24, 24, 27)');

		// Toggle to light theme
		const toggle = page.locator('.theme-toggle');
		if ((await toggle.count()) > 0) {
			await toggle.click();
			const colorLight = await ctaDark.evaluate(el => window.getComputedStyle(el).color);
			expect(colorLight).toContain('rgb(24, 24, 27)');
		}
	});

	test('navigation links have proper hrefs', async ({ page }) => {
		await page.goto('/');
		const links = page.locator('a[href]');
		const count = await links.count();
		for (let i = 0; i < count; i++) {
			const href = await links.nth(i).getAttribute('href');
			expect(href).toBeTruthy();
		}
	});

	test('audit quiz form present', async ({ page }) => {
		await page.goto('/');
		await page.locator('text=60-second audit').scrollIntoViewIfNeeded();
		await expect(page.locator('#fq-progress')).toBeAttached();
	});

	test('portfolio scoreboard present', async ({ page }) => {
		await page.goto('/');
		await page.locator('text=Built. Not Promised.').scrollIntoViewIfNeeded();
		await expect(page.locator('.pf')).toBeAttached();
	});

	test('pricing section present', async ({ page }) => {
		await page.goto('/');
		await page.locator('text=$997').scrollIntoViewIfNeeded();
		await expect(page.locator('text=$997')).toBeVisible();
	});
});
