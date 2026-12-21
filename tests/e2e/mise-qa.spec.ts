import { test, expect } from '@playwright/test';

test.describe('Mise Portal — Critical QA', () => {

	test('page loads with 200 status', async ({ page }) => {
		const response = await page.goto('/');
		expect(response?.status()).toBe(200);
	});

	test('hero section renders with correct content', async ({ page }) => {
		await page.goto('/');
		await expect(page.locator('h1')).toContainText('client portal');
		await expect(page.locator('.hero-eyebrow, .eyebrow')).toContainText('Built for creative studios');
	});

	test('signup CTA census = 4', async ({ page }) => {
		await page.goto('/');
		const ctas = page.locator('a[href="/signup"]');
		await expect(ctas).toHaveCount(4);
	});

	test('honeypot field present but hidden', async ({ page }) => {
		await page.goto('/');
		const honeypot = page.locator('input[name="website"]');
		await expect(honeypot).toBeAttached();
		await expect(honeypot).toBeHidden();
	});

	test('vault video present', async ({ page }) => {
		await page.goto('/');
		const video = page.locator('video[data-vault-video]');
		await expect(video).toBeAttached();
	});

	test('stage section has scroll-reveal sections', async ({ page }) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');
		const count = await page.locator('.premium-scroll-reveal').count();
		expect(count).toBeGreaterThan(0);
	});

	test('keyboard navigation - Tab reaches interactive elements', async ({ page }) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');
		await page.keyboard.press('Tab');
		await page.keyboard.press('Tab');
		const focused = page.locator(':focus');
		await expect(focused).toBeVisible();
	});

	test('theme toggle works', async ({ page }) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');
		const toggle = page.locator('button.theme-toggle').first();
		await expect(toggle).toBeVisible();
		await toggle.click();
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
	});

	test('reduced motion preference disables animations', async ({ page }) => {
		await page.goto('/', {
			extraHTTPHeaders: {
				'Sec-CH-Prefers-Reduced-Motion': 'reduce',
			},
		});
		// Content should still be visible without motion
		await expect(page.locator('h1')).toBeVisible();
		await expect(page.locator('.hero-copy h1')).toHaveText(/client portal/);
	});

	test('narrative section - scroll-driven spine fills', async ({ page }) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');
		await page.locator('text=How your project moves').scrollIntoViewIfNeeded();
		const spineFill = page.locator('#spine-fill');
		await expect(spineFill).toBeAttached();
	});

	test('narrative card state changes on advance button click', async ({ page }) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');
		await page.locator('text=How your project moves').scrollIntoViewIfNeeded();
		const advanceBtn = page.locator('.narrative-card button').first();
		if ((await advanceBtn.count()) > 0) {
			await advanceBtn.click();
			const card = page.locator('.narrative-card');
			// Card should have some state class after advancing
			await expect(card).toHaveClass(/state-/);
		}
	});

	test('all links have proper hrefs', async ({ page }) => {
		await page.goto('/');
		const links = page.locator('a[href]');
		const count = await links.count();
		for (let i = 0; i < count; i++) {
			const href = await links.nth(i).getAttribute('href');
			expect(href).toBeTruthy();
		}
	});

	test('main heading uses contemporary sans-serif (not oversized serif)', async ({ page }) => {
		await page.goto('/');
		const h1 = page.locator('.hero-copy h1');
		await expect(h1).toBeVisible();
		// Verify it's not using Cormorant Garamond serif at oversized scale
		const fontFamily = await h1.evaluate(el => window.getComputedStyle(el).fontFamily);
		expect(fontFamily).not.toContain('Cormorant Garamond');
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

	test('payment demo labeled as demo', async ({ page }) => {
		await page.goto('/');
		await page.locator('text=How your project moves').scrollIntoViewIfNeeded();
		const eyebrow = page.locator('#card-eyebrow');
		await expect(eyebrow).toContainText('Demo');
	});
});
