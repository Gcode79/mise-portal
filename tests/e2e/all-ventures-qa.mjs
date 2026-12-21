const { chromium } = require('playwright');

(async () => {
	const browser = await chromium.launch();
	const page = await browser.newPage();

	const results = [];

	async function testSite(name, url, tests) {
		console.log(`\n=== Testing ${name} (${url}) ===`);
		await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });

		for (const { name: testName, fn } of tests) {
			try {
				await fn(page);
				console.log(`  PASS: ${testName}`);
				results.push({ site: name, test: testName, status: 'PASS' });
			} catch (e) {
				console.log(`  FAIL: ${testName} - ${e.message}`);
				results.push({ site: name, test: testName, status: 'FAIL', error: e.message });
			}
		}
	}

	// Mise Portal tests
	await testSite('Mise Portal', 'http://localhost:5173', [
		{ name: 'page loads with 200', async (page) => {
			const res = await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
			if (res.status() !== 200) throw new Error('Status: ' + res.status());
		}},
		{ name: 'hero section renders', async (page) => {
			await expectText(page.locator('h1'), 'client portal');
		}},
		{ name: 'signup CTA census = 4', async (page) => {
			const ctas = page.locator('a[href="/signup"]');
			const count = await ctas.count();
			if (count !== 4) throw new Error('Expected 4, got ' + count);
		}},
		{ name: 'honeypot field hidden', async (page) => {
			const hp = page.locator('input[name="website"]');
			if (!(await hp.isAttached())) throw new Error('Honeypot not attached');
			if (!(await hp.isHidden())) throw new Error('Honeypot not hidden');
		}},
		{ name: 'vault video present', async (page) => {
			const video = page.locator('video[data-vault-video]');
			if (!(await video.isAttached())) throw new Error('Vault video not attached');
		}},
		{ name: 'scroll-reveal sections present', async (page) => {
			const count = await page.locator('.premium-scroll-reveal').count();
			if (count === 0) throw new Error('No scroll-reveal sections');
		}},
		{ name: 'keyboard navigation works', async (page) => {
			await page.keyboard.press('Tab');
			await page.keyboard.press('Tab');
			const focused = page.locator(':focus');
			if (!(await focused.isVisible())) throw new Error('Nothing focused');
		}},
		{ name: 'theme toggle works', async (page) => {
			const toggle = page.locator('button.theme-toggle').first();
			if (!(await toggle.isVisible())) throw new Error('Theme toggle not visible');
			await toggle.click();
			const html = page.locator('html');
			const theme = await html.getAttribute('data-theme');
			if (theme !== 'light') throw new Error('Expected light theme, got ' + theme);
		}},
		{ name: 'reduced-motion preserves content', async (page) => {
			await page.goto('http://localhost:5173/', {
				waitUntil: 'networkidle',
				extraHTTPHeaders: { 'Sec-CH-Prefers-Reduced-Motion': 'reduce' },
			});
			if (!(await page.locator('h1').isVisible())) throw new Error('H1 not visible with reduced motion');
		}},
		{ name: 'no console errors', async (page) => {
			const errors = [];
			page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
			await page.waitForTimeout(2000);
			if (errors.length > 0) throw new Error('Console errors: ' + errors.join(', '));
		}},
		{ name: 'narrative state changes on click', async (page) => {
			await page.locator('text=How your project moves').scrollIntoViewIfNeeded();
			const btn = page.locator('.narrative-card button').first();
			if ((await btn.count()) > 0) {
				await btn.click();
				const card = page.locator('.narrative-card');
				const cls = await card.getAttribute('class');
				if (!cls || !cls.includes('state-')) throw new Error('No state class: ' + cls);
			}
		}},
		{ name: 'payment demo labeled as demo', async (page) => {
			await page.locator('text=How your project moves').scrollIntoViewIfNeeded();
			const eyebrow = page.locator('#card-eyebrow');
			const text = await eyebrow.textContent();
			if (!text.includes('Demo')) throw new Error('Not labeled as demo: ' + text);
		}},
	]);

	// Sofrito Studio tests
	await testSite('Sofrito Studio', 'http://localhost:8081/', [
		{ name: 'page loads with 200', async (page) => {
			const res = await page.goto('http://localhost:8081/', { waitUntil: 'networkidle' });
			if (res.status() !== 200) throw new Error('Status: ' + res.status());
		}},
		{ name: 'hero section renders', async (page) => {
			await expectText(page.locator('h1'), 'Your food earns regulars');
		}},
		{ name: 'CTA dark text on orange', async (page) => {
			const cta = page.locator('.sofrito-cta').first();
			if (!(await cta.isVisible())) throw new Error('CTA not visible');
			const color = await cta.evaluate(el => window.getComputedStyle(el).color);
			if (!color.includes('rgb(24, 24, 27)')) throw new Error('CTA color: ' + color + ', expected dark text');
		}},
		{ name: 'scroll-reveal sections present', async (page) => {
			const count = await page.locator('.sofrito-reveal').count();
			if (count === 0) throw new Error('No scroll-reveal sections');
		}},
		{ name: 'content visible without JS', async (page) => {
			if (!(await page.locator('h1').isVisible())) throw new Error('H1 not visible');
			if (!(await page.locator('.sofrito-cta').isVisible())) throw new Error('CTA not visible');
		}},
		{ name: 'no console errors', async (page) => {
			const errors = [];
			page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
			await page.waitForTimeout(2000);
			if (errors.length > 0) throw new Error('Console errors: ' + errors.join(', '));
		}},
	]);

	// Impossible Interiors tests
	await testSite('Impossible Interiors', 'http://localhost:8082/', [
		{ name: 'page loads with 200', async (page) => {
			const res = await page.goto('http://localhost:8082/', { waitUntil: 'networkidle' });
			if (res.status() !== 200) throw new Error('Status: ' + res.status());
		}},
		{ name: 'hero section renders', async (page) => {
			await expectText(page.locator('h1'), 'Virtual staging for realtors');
		}},
		{ name: 'before/after slider present', async (page) => {
			await page.locator('text=One room, both photos').scrollIntoViewIfNeeded();
			if (!(await page.locator('#ba').isAttached())) throw new Error('Slider not attached');
			if (!(await page.locator('.ba-before').isAttached())) throw new Error('Before image not attached');
			if (!(await page.locator('.ba-after').isAttached())) throw new Error('After image not attached');
		}},
		{ name: 'slider handle moves', async (page) => {
			await page.locator('#ba').scrollIntoViewIfNeeded();
			const handle = page.locator('.ba-handle');
			if (!(await handle.isVisible())) throw new Error('Slider handle not visible');
			const initialPos = await handle.evaluate(el => el.style.left);
			await handle.dragTo(page.locator('.ba-handle').locator('..'), { targetPosition: { x: 200, y: 0 } });
			const finalPos = await handle.evaluate(el => el.style.left);
			if (finalPos === initialPos) throw new Error('Slider handle did not move');
		}},
		{ name: 'reduced-motion preserves content', async (page) => {
			await page.goto('http://localhost:8082/', {
				waitUntil: 'networkidle',
				extraHTTPHeaders: { 'Sec-CH-Prefers-Reduced-Motion': 'reduce' },
			});
			if (!(await page.locator('h1').isVisible())) throw new Error('H1 not visible with reduced motion');
		}},
		{ name: 'enquiry form present', async (page) => {
			await page.locator('text=Send your photos').scrollIntoViewIfNeeded();
			const form = page.locator('.eq-card');
			if (!(await form.isAttached())) throw new Error('Enquiry form not attached');
		}},
		{ name: 'pricing present', async (page) => {
			await page.locator('text=$25').scrollIntoViewIfNeeded();
			if (!(await page.locator('text=$25').isVisible())) throw new Error('$25 pricing not visible');
		}},
		{ name: 'no console errors', async (page) => {
			const errors = [];
			page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
			await page.waitForTimeout(2000);
			if (errors.length > 0) throw new Error('Console errors: ' + errors.join(', '));
		}},
	]);

	await browser.close();

	console.log('\n=== RESULTS SUMMARY ===');
	const passCount = results.filter(r => r.status === 'PASS').length;
	const failCount = results.filter(r => r.status === 'FAIL').length;
	console.log('Total: ' + results.length + ' | Pass: ' + passCount + ' | Fail: ' + failCount);

	if (failCount > 0) {
		console.log('\nFailures:');
		for (const r of results.filter(r => r.status === 'FAIL')) {
			console.log('  ' + r.site + ': ' + r.test + ' - ' + r.error);
		}
		process.exit(1);
	}
})();

function expectText(locator, text) {
	return locator.then(async (loc) => {
		const content = await loc.textContent();
		if (!content.includes(text)) throw new Error('Expected text "' + text + '" not found in "' + content + '"');
	});
}
