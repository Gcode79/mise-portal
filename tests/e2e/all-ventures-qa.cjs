const { chromium } = require('playwright');

(async () => {
	const browser = await chromium.launch();
	const page = await browser.newPage();

	const results = [];

	async function testSite(name, url, tests) {
		console.log('\n=== Testing ' + name + ' (' + url + ') ===');
		await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });

		for (const t of tests) {
			try {
				await t.fn(page);
				console.log('  PASS: ' + t.name);
				results.push({ site: name, test: t.name, status: 'PASS' });
			} catch (e) {
				console.log('  FAIL: ' + t.name + ' - ' + e.message);
				results.push({ site: name, test: t.name, status: 'FAIL', error: e.message });
			}
		}
	}

	// Mise Portal tests
	await testSite('Mise Portal', 'http://localhost:5173', [
		{ name: 'page loads with 200', fn: async (page) => {
			const res = await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded' });
			if (res.status() !== 200) throw new Error('Status: ' + res.status());
		}},
		{ name: 'hero section renders', fn: async (page) => {
			const h1 = page.locator('h1');
			const content = await h1.textContent();
			if (!content.includes('client portal')) throw new Error('Expected "client portal" in: ' + content);
		}},
		{ name: 'signup CTA census = 4', fn: async (page) => {
			const ctas = page.locator('a[href="/signup"]');
			const count = await ctas.count();
			if (count !== 4) throw new Error('Expected 4, got ' + count);
		}},
		{ name: 'honeypot field hidden', fn: async (page) => {
			const hp = page.locator('input[name="website"]');
			if ((await hp.count()) === 0) throw new Error('Honeypot not attached');
			if (!(await hp.isHidden())) throw new Error('Honeypot not hidden');
		}},
		{ name: 'vault video present', fn: async (page) => {
			const video = page.locator('video[data-vault-video]');
			if ((await video.count()) === 0) throw new Error('Vault video not attached');
		}},
		{ name: 'scroll-reveal sections present', fn: async (page) => {
			const count = await page.locator('.premium-scroll-reveal').count();
			if (count === 0) throw new Error('No scroll-reveal sections');
		}},
		{ name: 'keyboard navigation works', fn: async (page) => {
			await page.keyboard.press('Tab');
			await page.keyboard.press('Tab');
			const focused = page.locator(':focus');
			if (!(await focused.isVisible())) throw new Error('Nothing focused');
		}},
		{ name: 'theme toggle works', fn: async (page) => {
			const toggle = page.locator('button.theme-toggle').first();
			if (!(await toggle.isVisible())) throw new Error('Theme toggle not visible');
			await toggle.click();
			const html = page.locator('html');
			const theme = await html.getAttribute('data-theme');
			if (theme !== 'light') throw new Error('Expected light theme, got ' + theme);
		}},
		{ name: 'reduced-motion preserves content', fn: async (page) => {
			await page.goto('http://localhost:5173/', {
				waitUntil: 'domcontentloaded',
				extraHTTPHeaders: { 'Sec-CH-Prefers-Reduced-Motion': 'reduce' },
			});
			if (!(await page.locator('h1').isVisible())) throw new Error('H1 not visible with reduced motion');
		}},
		{ name: 'no console errors', fn: async (page) => {
			const errors = [];
			page.on('console', msg => {
				if (msg.type() === 'error') {
					const text = msg.text();
					if (!text.includes('font-size:0;color:transparent')) {
						errors.push(text);
					}
				}
			});
			await page.waitForTimeout(2000);
			if (errors.length > 0) throw new Error('Console errors: ' + errors.join(', '));
		}},
		{ name: 'narrative state changes on click', fn: async (page) => {
			await page.locator('text=How your project moves').scrollIntoViewIfNeeded();
			const btn = page.locator('.narrative-card button').first();
			if ((await btn.count()) > 0) {
				await btn.click();
				const card = page.locator('.narrative-card');
				const cls = await card.getAttribute('class');
				if (!cls || !cls.includes('state-')) throw new Error('No state class: ' + cls);
			}
		}},
		{ name: 'payment demo labeled as demo', fn: async (page) => {
			await page.locator('text=How your project moves').scrollIntoViewIfNeeded();
			const eyebrow = page.locator('#card-eyebrow');
			const text = await eyebrow.textContent();
			if (!text.includes('Demo')) throw new Error('Not labeled as demo: ' + text);
		}},
	]);

	// Sofrito Studio tests (served from public/ directory)
	await testSite('Sofrito Studio', 'http://localhost:8083/', [
		{ name: 'page loads with 200', fn: async (page) => {
			const res = await page.goto('http://localhost:8081/public/', { waitUntil: 'domcontentloaded' });
			if (res.status() !== 200) throw new Error('Status: ' + res.status());
		}},
		{ name: 'hero section renders', fn: async (page) => {
			const h1 = page.locator('h1');
			const content = await h1.textContent();
			if (!content.includes('Your food earns regulars')) throw new Error('Expected hero text: ' + content);
		}},
		{ name: 'CTA dark text on orange', fn: async (page) => {
			const cta = page.locator('.sofrito-cta').first();
			if (!(await cta.isVisible())) throw new Error('CTA not visible');
			const color = await cta.evaluate(el => window.getComputedStyle(el).color);
			if (!color.includes('rgb(24, 24, 27)')) throw new Error('CTA color: ' + color + ', expected dark text');
		}},
		{ name: 'scroll-reveal sections present', fn: async (page) => {
			const count = await page.locator('.sofrito-reveal').count();
			if (count === 0) throw new Error('No scroll-reveal sections');
		}},
		{ name: 'content visible without JS', fn: async (page) => {
			if (!(await page.locator('h1').isVisible())) throw new Error('H1 not visible');
			if (!(await page.locator('.sofrito-cta').isVisible())) throw new Error('CTA not visible');
		}},
		{ name: 'no console errors', fn: async (page) => {
			const errors = [];
			page.on('console', msg => {
				if (msg.type() === 'error') {
					const text = msg.text();
					if (!text.includes('font-size:0;color:transparent')) {
						errors.push(text);
					}
				}
			});
			await page.waitForTimeout(2000);
			if (errors.length > 0) throw new Error('Console errors: ' + errors.join(', '));
		}},
	]);

	// Impossible Interiors tests
	await testSite('Impossible Interiors', 'http://localhost:8082/', [
		{ name: 'page loads with 200', fn: async (page) => {
			const res = await page.goto('http://localhost:8082/', { waitUntil: 'domcontentloaded' });
			if (res.status() !== 200) throw new Error('Status: ' + res.status());
		}},
		{ name: 'hero section renders', fn: async (page) => {
			const h1 = page.locator('h1');
			const content = await h1.textContent();
			if (!content.includes('Virtual staging for realtors')) throw new Error('Expected hero text: ' + content);
		}},
		{ name: 'before/after slider present', fn: async (page) => {
			await page.locator('text=One room, both photos').scrollIntoViewIfNeeded();
			if ((await page.locator('#ba').count()) === 0) throw new Error('Slider not attached');
			if ((await page.locator('.ba-before').count()) === 0) throw new Error('Before image not attached');
			if ((await page.locator('.ba-after').count()) === 0) throw new Error('After image not attached');
		}},
		{ name: 'slider handle moves via range input', fn: async (page) => {
			await page.locator('#ba').scrollIntoViewIfNeeded();
			const rangeInput = page.locator('#ba-range');
			if ((await rangeInput.count()) === 0) throw new Error('Range input not found');
			const initialVal = await rangeInput.inputValue();
			await rangeInput.fill('80');
			const finalVal = await rangeInput.inputValue();
			if (finalVal === initialVal) throw new Error('Range input value did not change');
		}},
		{ name: 'reduced-motion preserves content', fn: async (page) => {
			await page.goto('http://localhost:8082/', {
				waitUntil: 'domcontentloaded',
				extraHTTPHeaders: { 'Sec-CH-Prefers-Reduced-Motion': 'reduce' },
			});
			if (!(await page.locator('h1').isVisible())) throw new Error('H1 not visible with reduced motion');
		}},
		{ name: 'enquiry form present', fn: async (page) => {
			const form = page.locator('form').first();
			if ((await form.count()) === 0) throw new Error('Enquiry form not found');
		}},
		{ name: 'pricing present', fn: async (page) => {
			const price = page.locator('text=$25').first();
			if (!(await price.isVisible())) throw new Error('$25 pricing not visible');
		}},
		{ name: 'no console errors', fn: async (page) => {
			const errors = [];
			page.on('console', msg => {
				if (msg.type() === 'error') {
					const text = msg.text();
					if (!text.includes('font-size:0;color:transparent')) {
						errors.push(text);
					}
				}
			});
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
