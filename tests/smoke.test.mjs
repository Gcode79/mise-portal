// Smoke-step regression fixtures (audit fix 2026-11-04).
//
// Runs scripts/smoke.sh — the exact script deploy.yml executes —
// against a local stub server. The pre-fix inline smoke step let a
// missing intake-zone marker pass green (the assertion sat on the left
// of an && list, exempt from set -e). Every negative fixture here must
// exit nonzero; the valid guest fixture must exit zero.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';

let mode = 'valid';
const server = createServer((req, res) => {
	if (req.url === '/' && mode === 'front500') {
		res.writeHead(500, { 'content-type': 'text/html' });
		res.end('<html>error</html>');
		return;
	}
	if (req.url === '/login' && mode === 'login500') {
		res.writeHead(500, { 'content-type': 'text/html' });
		res.end('<html>error</html>');
		return;
	}
	if (req.url === '/' || req.url === '/login') {
		res.writeHead(200, { 'content-type': 'text/html' });
		res.end('<html>ok</html>');
		return;
	}
	if (req.url.startsWith('/project/')) {
		if (mode === 'status500') {
			res.writeHead(500, { 'content-type': 'text/html' });
			res.end('<html>error</html>');
			return;
		}
		res.writeHead(200, { 'content-type': 'text/html' });
		if (mode === 'missing') res.end('<html><div>no drop zone here</div></html>');
		else if (mode === 'leak') res.end('<html><div class="intake-zone">x</div><span>amount_paid</span></html>');
		// Every other mode (valid, front500, login500) serves the valid
		// guest view — the failure under test lives on another route.
		else res.end('<html><div class="intake-zone">drop files</div></html>');
		return;
	}
	res.writeHead(404);
	res.end();
});

let base;
before(async () => {
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function runSmoke(url) {
	return new Promise((resolve) => {
		execFile('bash', ['scripts/smoke.sh', url], { timeout: 60000 }, (err, stdout, stderr) => {
			resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr });
		});
	});
}

describe('smoke.sh — hard gates', () => {
	it('valid guest view passes', async () => {
		mode = 'valid';
		const r = await runSmoke(base);
		assert.equal(r.code, 0, r.stderr || r.stdout);
		assert.match(r.stdout, /drop zone renders cookieless/);
	});

	it('missing drop-zone marker fails', async () => {
		mode = 'missing';
		const r = await runSmoke(base);
		assert.notEqual(r.code, 0);
		assert.match(r.stderr, /SMOKE FAIL: guest drop zone/);
	});

	it('HTTP 500 on the guest page fails', async () => {
		mode = 'status500';
		const r = await runSmoke(base);
		assert.notEqual(r.code, 0);
		assert.match(r.stderr, /SMOKE FAIL: guest project page returned HTTP 500/);
	});

	it('leaked project data fails', async () => {
		mode = 'leak';
		const r = await runSmoke(base);
		assert.notEqual(r.code, 0);
		assert.match(r.stderr, /SMOKE FAIL: project data leaked/);
	});

	it('unreachable host fails', async () => {
		mode = 'valid';
		const r = await runSmoke('http://127.0.0.1:1');
		assert.notEqual(r.code, 0);
	});

	it('HTTP 500 on the front door fails', async () => {
		mode = 'front500';
		const r = await runSmoke(base);
		assert.notEqual(r.code, 0);
		assert.match(r.stderr, /SMOKE FAIL: front door returned HTTP 500/);
	});

	it('HTTP 500 on the login page fails', async () => {
		mode = 'login500';
		const r = await runSmoke(base);
		assert.notEqual(r.code, 0);
		assert.match(r.stderr, /SMOKE FAIL: login returned HTTP 500/);
	});
});
