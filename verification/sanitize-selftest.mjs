// sanitize-selftest.mjs — prove the sanitizer leaves no registered
// value in uploadable output. Builds synthetic raw logs embedding a
// fake API key, an OTP, session-cookie values (including a chunked
// pair and a URL-encoded value alongside its decoded form), and a
// JWT-shaped token; runs the real sanitize.mjs; asserts none of the
// values survive in any output file, that benign content survives,
// and that the failure path (unreadable secrets file) exits
// non-zero and publishes nothing. Values are synthetic; the test
// prints verdicts and counts only, never the values themselves.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const sanitizePath = join(here, 'sanitize.mjs');
const work = mkdtempSync(join(tmpdir(), 'sanitize-selftest-'));
const raw = join(work, 'raw');
const out = join(work, 'out');
await import('node:fs').then((fs) => fs.mkdirSync(raw, { recursive: true }));

const SECRETS = [
	'sk_test_SYNTHETIC0123456789abcdef',
	'482916', // synthetic OTP
	'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', // cookie chunk .0
	'eyJzdWIiOiJzeW50aGV0aWMtdXNlciIsImVtYWlsIjoic3ludGhldGljQHZlcmlmeS50ZXN0In0', // cookie chunk .1
	'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c', // signature chunk .2
	'session%40verify.test%2Fabc123', // URL-encoded cookie value
	'session@verify.test/abc123', // its decoded form (registered too)
	'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzeW50aGV0aWMifQ.signaturepart'
];
writeFileSync(join(work, 'secrets.txt'), SECRETS.join('\n') + '\n');

const log = [
	'INFO app started',
	`Set-Cookie: sb-miseverify-auth-token.0=${SECRETS[2]}; Path=/; HttpOnly`,
	`Set-Cookie: sb-miseverify-auth-token.1=${SECRETS[3]}; Path=/; HttpOnly`,
	`Set-Cookie: sb-miseverify-auth-token.2=${SECRETS[4]}; Path=/; HttpOnly`,
	`Set-Cookie: tracker=${SECRETS[5]}; Path=/`,
	`decoded echo: ${SECRETS[6]}`,
	`{"access_token":"${SECRETS[7]}","token_type":"bearer"}`,
	`stripe key in use: ${SECRETS[0]}`,
	`otp code ${SECRETS[1]} sent to studio@verify.test`,
	'INFO benign line with no secrets at all'
].join('\n');
writeFileSync(join(raw, 'run.log'), log);
writeFileSync(join(raw, 'app.log'), `cookie header: sb-miseverify-auth-token.0=${SECRETS[2]}; sb-miseverify-auth-token.1=${SECRETS[3]}\nrequest completed 200\n`);

const checks = [];
const check = (name, pass, detail) => {
	checks.push({ name, pass });
	console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

// Success path.
execFileSync(process.execPath, [sanitizePath, '--raw', raw, '--secrets', join(work, 'secrets.txt'), '--out', out, '--files', 'run.log,app.log'], { stdio: 'pipe' });
const outputs = readdirSync(out).map((f) => readFileSync(join(out, f), 'utf8'));
check('sanitizer exits 0 and produces both files', outputs.length === 2, `${outputs.length} files`);
const survivors = SECRETS.filter((s) => outputs.some((o) => o.includes(s)));
check('no registered value survives in uploadable output', survivors.length === 0, `${survivors.length} survivors of ${SECRETS.length} values`);
check('replacement marker present', outputs.some((o) => o.includes('***')));
check('benign content survives untouched', outputs.some((o) => o.includes('INFO benign line with no secrets at all')));

// Failure path: unreadable secrets file -> non-zero exit, no output.
const out2 = join(work, 'out2');
let failedAsExpected = false;
try {
	execFileSync(process.execPath, [sanitizePath, '--raw', raw, '--secrets', join(work, 'does-not-exist.txt'), '--out', out2, '--files', 'run.log'], { stdio: 'pipe' });
} catch {
	failedAsExpected = true;
}
check('unreadable secrets file fails closed (non-zero exit)', failedAsExpected);
check('failure path publishes nothing', !existsSync(out2) || readdirSync(out2).length === 0);

// ── Publication wrapper (publish.sh) ────────────────────────────────
// Exercises the real publication step run.sh uses: allowlist-only
// copies, stale-output removal, and fail-closed marker-only output
// on any publication failure.
const publishPath = join(here, 'publish.sh');
const MARKER = 'Sanitization failed; evidence withheld.\n';
function publishCase(setup) {
	const dir = mkdtempSync(join(tmpdir(), 'publish-selftest-'));
	const rawD = join(dir, 'raw');
	const sanD = join(dir, 'sanitized');
	const outD = join(dir, 'upload');
	for (const d of [rawD, sanD, outD]) mkdirSync(d, { recursive: true });
	setup({ rawD, sanD, outD });
	let code = 0;
	try {
		execFileSync('bash', [publishPath, rawD, sanD, outD, 'run.log,app.log'], { stdio: 'pipe' });
	} catch (e) {
		code = e.status ?? 1;
	}
	return { code, outD };
}

// P1: success publishes the staged allowlist and removes stale files.
{
	const { code, outD } = publishCase(({ rawD, sanD, outD }) => {
		writeFileSync(join(rawD, 'run.log'), 'raw run log');
		writeFileSync(join(sanD, 'run.log'), 'scrubbed run log');
		writeFileSync(join(outD, 'stale-old.log'), 'stale output from an earlier pass');
		writeFileSync(join(outD, 'run.log'), 'outdated copy');
	});
	const files = readdirSync(outD).sort();
	check('publication succeeds and removes stale outputs',
		code === 0 && files.length === 1 && files[0] === 'run.log' &&
			readFileSync(join(outD, 'run.log'), 'utf8') === 'scrubbed run log',
		`exit ${code}; upload holds: ${files.join(', ')}`);
}
// P2: an allowlisted raw file with no staged copy fails closed.
{
	const { code, outD } = publishCase(({ rawD, sanD }) => {
		writeFileSync(join(rawD, 'run.log'), 'raw run log');
		writeFileSync(join(rawD, 'app.log'), 'raw app log');
		writeFileSync(join(sanD, 'run.log'), 'scrubbed run log');
		// app.log deliberately has no staged copy
	});
	const files = readdirSync(outD);
	check('missing staged copy fails closed (marker only)',
		code !== 0 && files.length === 1 && files[0] === 'SANITIZATION-FAILED.txt' &&
			readFileSync(join(outD, 'SANITIZATION-FAILED.txt'), 'utf8') === MARKER,
		`exit ${code}; upload holds: ${files.join(', ')}`);
}
// P3: a copy failure (staged entry is a directory) fails closed.
{
	const { code, outD } = publishCase(({ rawD, sanD }) => {
		writeFileSync(join(rawD, 'run.log'), 'raw run log');
		mkdirSync(join(sanD, 'run.log')); // cp cannot copy a directory as a file
	});
	const files = readdirSync(outD);
	check('copy failure fails closed (marker only)',
		code !== 0 && files.length === 1 && files[0] === 'SANITIZATION-FAILED.txt' &&
			readFileSync(join(outD, 'SANITIZATION-FAILED.txt'), 'utf8') === MARKER,
		`exit ${code}; upload holds: ${files.join(', ')}`);
}


// ── Credential-class negative controls (pattern gate) ───────────────
// Attempt 3's artifact kept the `supabase start` banner's own
// credential fields: they were never REGISTERED, and the literal
// sanitizer can only replace registered values. Each class below is
// tested INDEPENDENTLY, in three parts:
//   1. negative control — with the canary UNREGISTERED, the literal
//      sanitizer leaves it in place (proves registration is
//      load-bearing and documents the original gap permanently);
//   2. the pattern gate flags the staged output and names the class;
//   3. with the canary registered (what run.sh's Phase C extraction
//      now does), the sanitizer removes it and the gate is clean.
// Removing one class from pattern-gate.mjs fails exactly that
// class's part-2 check and no other.
const gatePath = join(here, 'pattern-gate.mjs');
function runGate(dir) {
	try {
		const out = execFileSync(process.execPath, [gatePath, dir], { stdio: 'pipe' });
		return { code: 0, out: out.toString() };
	} catch (e) {
		return { code: e.status ?? 1, out: (e.stdout || '').toString() };
	}
}
function sanitizeInto(rawD, secretsFile, outD) {
	execFileSync(process.execPath, [sanitizePath, '--raw', rawD, '--secrets', secretsFile, '--out', outD, '--files', 'stack-start.log'], { stdio: 'pipe' });
	return readFileSync(join(outD, 'stack-start.log'), 'utf8');
}
const CLASS_CASES = [
	{ cls: 'sb-publishable-key', canary: 'sb_publishable_SYNTHETICcanary0123456789', line: (c) => `banner key line: ${c}` },
	{ cls: 'sb-secret-key', canary: 'sb_secret_SYNTHETICcanary0123456789', line: (c) => `banner key line: ${c}` },
	{ cls: 'db-url-password', canary: 'postgresql://postgres:canary-password@127.0.0.1:54322/postgres', line: (c) => `db url: ${c}` },
	{ cls: 'stack-banner-row', canary: 'ab'.repeat(16), line: (c) => `│ Access Key │ ${c} │` },
	{ cls: 'stack-banner-row', canary: 'cd'.repeat(32), line: (c) => `│ Secret Key │ ${c} │` }
];
for (const { cls, canary, line } of CLASS_CASES) {
	const dir = mkdtempSync(join(tmpdir(), 'gate-selftest-'));
	const rawD = join(dir, 'raw');
	mkdirSync(rawD, { recursive: true });
	writeFileSync(join(rawD, 'stack-start.log'), line(canary) + '\nbenign line\n');
	const noSecrets = join(dir, 'empty-secrets.txt');
	writeFileSync(noSecrets, '');
	const withSecrets = join(dir, 'secrets.txt');
	writeFileSync(withSecrets, canary + '\n');

	const unreg = sanitizeInto(rawD, noSecrets, join(dir, 'out-unreg'));
	check(`negative control [${cls}]: unregistered canary survives the literal sanitizer`, unreg.includes(canary));
	const g1 = runGate(join(dir, 'out-unreg'));
	check(`pattern gate flags the missed class [${cls}]`, g1.code !== 0 && g1.out.includes(cls), g1.out.trim().split('\n')[0] || '');

	const reg = sanitizeInto(rawD, withSecrets, join(dir, 'out-reg'));
	const g2 = runGate(join(dir, 'out-reg'));
	check(`registered canary is scrubbed and the gate is clean [${cls}]`, !reg.includes(canary) && g2.code === 0);
}


// ── Banner registration failure tests ───────────────────────────────
// Registration must FAIL LOUDLY when an expected field is absent —
// silently extracting nothing is the attempt-3 defect. Each missing
// label is tested independently: the extractor must exit non-zero,
// name exactly the missing field(s), and print NO values (a partial
// set is never registered as if complete).
const bannerPath = join(here, 'banner-values.mjs');
function runBanner(file) {
	try {
		const out = execFileSync(process.execPath, [bannerPath, file], { stdio: 'pipe' });
		return { code: 0, out: out.toString(), err: '' };
	} catch (e) {
		return { code: e.status ?? 1, out: (e.stdout || '').toString(), err: (e.stderr || '').toString() };
	}
}
const BANNER_ROWS = [
	['Publishable', 'sb_publishable_SYNTHETICcanary'],
	['Secret', 'sb_secret_SYNTHETICcanary'],
	['Access Key', 'ab'.repeat(16)],
	['Secret Key', 'cd'.repeat(32)]
];
const bannerText = (rows) => rows.map(([l, v]) => `│ ${l} │ ${v} │`).join('\n') + '\n';
{
	const f = join(work, 'banner-ok.log');
	writeFileSync(f, bannerText(BANNER_ROWS));
	const r = runBanner(f);
	check('banner extraction returns all four values', r.code === 0 && r.out.trim().split('\n').length === 4, `exit ${r.code}`);
}
for (const [label] of BANNER_ROWS) {
	const f = join(work, `banner-missing-${label.replace(/\s/g, '')}.log`);
	writeFileSync(f, bannerText(BANNER_ROWS.filter(([l]) => l !== label)));
	const r = runBanner(f);
	check(`missing banner field fails closed and is named [${label}]`,
		r.code !== 0 && r.err.includes(label) && r.out.trim() === '',
		`exit ${r.code}`);
}
{
	const f = join(work, 'banner-empty.log');
	writeFileSync(f, bannerText(BANNER_ROWS.map(([l, v]) => (l === 'Secret' ? [l, ''] : [l, v]))));
	const r = runBanner(f);
	check('empty banner value cell fails closed [Secret]', r.code !== 0 && r.err.includes('Secret'), `exit ${r.code}`);
}

const passed = checks.filter((c) => c.pass).length;
console.log(`\n${passed}/${checks.length} self-test checks passed`);
process.exit(passed === checks.length ? 0 : 1);
