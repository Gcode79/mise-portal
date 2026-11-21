// http-verify.mjs — the four live-HTTP observations for the approval
// loop candidate, run against the candidate app + the isolated local
// Supabase stack. Every assertion is recorded with its expected
// outcome; the process exits 0 only if all pass. A failed assertion
// is reported as observed — this script never retries an action into
// a pass.
//
//   V1  locked-image review + decision round-trip: the client page
//       carries the review surface with the ?intent=approval image
//       URL; that URL serves a downscaled preview, never the original
//       bytes; the decision round-trips; approval does NOT release
//       the file, and downloading it while locked is refused.
//   V2  a FRESH pending review is established, then payment release
//       (fabricated, locally signed Stripe TEST event through the
//       app's real Connect webhook); afterwards the approval-intent
//       preview answers 409 with NO Location header at all.
//   V3  ordinary authorized downloads: the released file serves the
//       exact original bytes; a still-locked file refuses the client;
//       an unrelated signed-in user is denied the page, the preview,
//       the download, and the decision action.
//   V4  legacy / loop separation exercised by the entitled CLIENT
//       (the legacy actions live on the client leg): approve,
//       unapprove and requestRevision against the loop-managed row
//       must fail with the boundary's own outcomes (500 / 400 / 404)
//       and change nothing — no row change, no activity, no email
//       attempt (observed at the local mail sink) — while the same
//       three succeed against the legacy row, with the revision's
//       studio notification attempt recorded at the sink.
//
// Sign-in uses the app's real OTP flow: the app emails a 6-digit
// code, the local mail catcher (Mailpit) receives it, and the script
// posts it to the app's own verify action — real Auth, real session
// cookies. Each consumed OTP is appended to the run's secrets file
// so artifact sanitization scrubs it like any other credential.
import { createHash, createHmac } from 'node:crypto';
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, existsSync } from 'node:fs';

const APP = process.env.APP_URL || 'http://127.0.0.1:5173';
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const MAIL = process.env.MAILPIT_URL || 'http://127.0.0.1:54324';
const WHSEC = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
const SINK_LOG = process.env.MAIL_SINK_LOG;
const SECRETS_FILE = process.env.VERIFY_SECRETS_FILE;
const OUT = process.env.RESULTS_OUT || 'verify-artifacts/results.json';
const fx = JSON.parse(readFileSync(process.env.FIXTURES || 'verify-artifacts/fixtures.json', 'utf8'));

const results = [];
function record(id, check, pass, detail) {
	results.push({ id, check, pass: !!pass, detail: String(detail).slice(0, 600) });
	console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${check} — ${String(detail).slice(0, 200)}`);
}

// ── Secret registration for artifact sanitization ────────────────────
// Every credential value this process receives — including every
// session-cookie value, on first receipt AND on replacement, chunked
// cookies included — is appended to the run's secrets file so the
// sanitizer scrubs it from the evidence. Both the raw value and its
// URL-decoded form are registered, since either can appear in a log.
// Values are never printed.
function registerSecret(value) {
	if (!SECRETS_FILE || !value) return;
	try {
		appendFileSync(SECRETS_FILE, value + '\n');
		const decoded = decodeURIComponent(value);
		if (decoded !== value) appendFileSync(SECRETS_FILE, decoded + '\n');
	} catch {
		/* undecodable or unregistrable: the raw value above still counts */
	}
}

// ── Minimal cookie jar ───────────────────────────────────────────────
function makeJar() {
	const jar = new Map();
	return {
		absorb(res) {
			for (const c of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
				const pair = c.split(';')[0];
				const eq = pair.indexOf('=');
				if (eq > 0) {
					const value = pair.slice(eq + 1).trim();
					jar.set(pair.slice(0, eq).trim(), value);
					registerSecret(value);
				}
			}
		},
		header() {
			return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
		}
	};
}
async function req(jar, url, init = {}) {
	const headers = { ...(init.headers || {}) };
	if (jar) headers.Cookie = jar.header();
	const res = await fetch(url, { redirect: 'manual', ...init, headers });
	if (jar) jar.absorb(res);
	return res;
}
async function action(jar, path, fields) {
	return req(jar, `${APP}${path}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', Origin: APP },
		body: new URLSearchParams(fields).toString()
	});
}
async function followGet(jar, url, max = 6) {
	const chain = [];
	let current = url;
	for (let i = 0; i <= max; i++) {
		const res = await req(jar, current, {});
		chain.push(res.status);
		const loc = res.headers.get('location');
		if (res.status >= 300 && res.status < 400 && loc) {
			current = new URL(loc, current).toString();
			continue;
		}
		const buf = Buffer.from(await res.arrayBuffer());
		return { status: res.status, chain, headers: res.headers, buf, finalUrl: current };
	}
	return { status: 0, chain, headers: new Headers(), buf: Buffer.alloc(0), finalUrl: current };
}

// ── State reads through PostgREST with the service key ───────────────
async function rest(path) {
	const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
		headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
	});
	return res.json();
}
const one = async (path) => (await rest(path))[0] || null;

// ── Mail sink observations ───────────────────────────────────────────
function sinkAttempts() {
	if (!SINK_LOG || !existsSync(SINK_LOG)) return [];
	return readFileSync(SINK_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

// ── OTP sign-in through the app's own actions + local mail ───────────
async function waitForOtp(email) {
	for (let i = 0; i < 30; i++) {
		const list = await (await fetch(`${MAIL}/api/v1/messages?limit=20`)).json().catch(() => null);
		const msgs = list?.messages || [];
		for (const m of msgs) {
			const to = JSON.stringify(m.To || []).toLowerCase();
			if (!to.includes(email.toLowerCase())) continue;
			const full = await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json().catch(() => null);
			const text = `${full?.Text || ''} ${full?.HTML || ''}`;
			const match = text.match(/\b(\d{6})\b/);
			if (match) return match[1];
		}
		await new Promise((r) => setTimeout(r, 2000));
	}
	return null;
}
async function login(email) {
	const jar = makeJar();
	const sent = await action(jar, '/login?/login', { email });
	if (sent.status >= 500) throw new Error(`login action HTTP ${sent.status} for ${email}`);
	const otp = await waitForOtp(email);
	if (!otp) throw new Error(`no OTP email arrived for ${email}`);
	if (SECRETS_FILE) appendFileSync(SECRETS_FILE, otp + '\n');
	const verified = await action(jar, '/login?/verify', { email, token: otp });
	if (verified.status >= 500) throw new Error(`verify action HTTP ${verified.status} for ${email}`);
	return jar;
}

// ── Run ──────────────────────────────────────────────────────────────
let studio, client, stranger;
try {
	studio = await login(fx.studioEmail);
	client = await login(fx.clientEmail);
	stranger = await login(fx.strangerEmail);
	record('AUTH', 'all three fixture users sign in through the app OTP flow', true, 'studio + client + stranger sessions established');
} catch (e) {
	record('AUTH', 'all three fixture users sign in through the app OTP flow', false, e.message);
	finish();
}

const P = fx.projectId;
const approvalUrl = `/vault/${P}/preview/${fx.fileId1}?intent=approval`;

// V1 — locked review + decision round-trip.
const sendRes = await action(studio, `/project/${P}?/sendForApproval`, { file_id: fx.fileId1 });
const pending1 = await rest(`deliverable_versions?project_file_id=eq.${fx.fileId1}&status=eq.pending&select=id,deliverable_id,status`);
record('V1', 'studio sends the locked image for approval', sendRes.status < 500 && pending1.length === 1,
	`action HTTP ${sendRes.status}; pending versions for file: ${pending1.length}`);
const version1 = pending1[0];

const pageRes = await req(client, `${APP}/project/${P}`, {});
const pageHtml = await pageRes.text();
record('V1', 'client project page renders the review surface with the approval image URL',
	pageRes.status === 200 && pageHtml.includes(approvalUrl),
	`HTTP ${pageRes.status}; page contains "${approvalUrl}": ${pageHtml.includes(approvalUrl)}`);

const preview = await followGet(client, `${APP}${approvalUrl}`);
const previewSha = createHash('sha256').update(preview.buf).digest('hex');
record('V1', 'the approval image URL serves a downscaled preview, never the original bytes',
	preview.status === 200 &&
		(preview.headers.get('content-type') || '').startsWith('image/') &&
		previewSha !== fx.imageSha256 &&
		preview.buf.length < fx.imageBytes,
	`chain ${preview.chain.join('>')} final ${preview.status}, ${preview.buf.length} of ${fx.imageBytes} bytes, sha differs: ${previewSha !== fx.imageSha256}`);

const decideRes = await action(client, `/project/${P}?/decideApproval`, { version_id: version1.id, decision: 'approved' });
const decided = await one(`deliverable_versions?id=eq.${version1.id}&select=status,decided_by,decided_at`);
record('V1', 'client decision round-trips (approved, identity + timestamp recorded)',
	decideRes.status < 500 && decided?.status === 'approved' && decided?.decided_by === fx.clientId && !!decided?.decided_at,
	`action HTTP ${decideRes.status}; row: ${JSON.stringify(decided)}`);
const fileAfterDecision = await one(`project_files?id=eq.${fx.fileId1}&select=released_at`);
record('V1', 'approval does NOT release the file', fileAfterDecision?.released_at === null,
	`released_at = ${fileAfterDecision?.released_at}`);
const lockedDownload = await req(client, `${APP}/vault/${P}/f/${fx.fileId1}`, {});
record('V1', 'downloading the approved-but-still-locked file is refused', lockedDownload.status === 403,
	`HTTP ${lockedDownload.status}`);

// V2 — fresh pending review, then release, then the race.
const resendRes = await action(studio, `/project/${P}?/sendForApproval`, { file_id: fx.fileId1 });
const pending2 = await rest(`deliverable_versions?project_file_id=eq.${fx.fileId1}&status=eq.pending&select=id,deliverable_id,status`);
record('V2', 'a fresh pending review exists before release', resendRes.status < 500 && pending2.length === 1,
	`action HTTP ${resendRes.status}; pending versions now: ${pending2.length}`);
const version2 = pending2[0] || version1;

const eventPayload = JSON.stringify({
	id: 'evt_verify_local',
	type: 'checkout.session.completed',
	account: fx.connectAccount,
	data: {
		object: {
			id: 'cs_verify_local',
			amount_total: fx.amountCents,
			payment_intent: 'pi_verify_local',
			metadata: { invoice_id: fx.invoiceId, project_id: P },
			customer_details: { email: fx.clientEmail }
		}
	}
});
const ts = Math.floor(Date.now() / 1000);
const sig = createHmac('sha256', WHSEC).update(`${ts}.${eventPayload}`).digest('hex');
const hookRes = await fetch(`${APP}/api/webhooks/stripe-connect`, {
	method: 'POST',
	headers: { 'Content-Type': 'application/json', 'stripe-signature': `t=${ts},v1=${sig}` },
	body: eventPayload
});
const invoiceAfter = await one(`invoices?id=eq.${fx.invoiceId}&select=status`);
const fileAfterPay = await one(`project_files?id=eq.${fx.fileId1}&select=released_at`);
record('V2', 'locally signed TEST payment event releases the file through the real webhook path',
	invoiceAfter?.status === 'paid' && !!fileAfterPay?.released_at,
	`webhook HTTP ${hookRes.status}; invoice status = ${invoiceAfter?.status}; released_at = ${fileAfterPay?.released_at}`);

const raceRes = await req(client, `${APP}${approvalUrl}`, {});
const raceLoc = raceRes.headers.get('location');
record('V2', 'approval-intent preview after release answers 409 with no Location header',
	raceRes.status === 409 && raceLoc === null,
	`HTTP ${raceRes.status}; Location: ${raceLoc}`);

// V3 — ordinary downloads + unrelated-user denials.
const dl = await followGet(client, `${APP}/vault/${P}/f/${fx.fileId1}`);
const dlSha = createHash('sha256').update(dl.buf).digest('hex');
record('V3', 'released file downloads with the exact original bytes',
	dl.status === 200 && dlSha === fx.imageSha256,
	`chain ${dl.chain.join('>')} final ${dl.status}; sha match: ${dlSha === fx.imageSha256}`);
const lockedRes = await req(client, `${APP}/vault/${P}/f/${fx.fileId2}`, {});
record('V3', 'still-locked file refuses the entitled client', lockedRes.status === 403, `HTTP ${lockedRes.status}`);

const strangerPage = await req(stranger, `${APP}/project/${P}`, {});
record('V3', 'unrelated user is denied the project page', strangerPage.status !== 200, `HTTP ${strangerPage.status}`);
const strangerPreview = await req(stranger, `${APP}${approvalUrl}`, {});
record('V3', 'unrelated user is denied the approval preview', strangerPreview.status !== 200, `HTTP ${strangerPreview.status}`);
const strangerDownload = await req(stranger, `${APP}/vault/${P}/f/${fx.fileId1}`, {});
record('V3', 'unrelated user is denied the download', strangerDownload.status !== 200, `HTTP ${strangerDownload.status}`);
const v2Before = await one(`deliverable_versions?id=eq.${version2.id}&select=status,decided_by,decided_at`);
const strangerDecide = await action(stranger, `/project/${P}?/decideApproval`, { version_id: version2.id, decision: 'approved' });
const v2After = await one(`deliverable_versions?id=eq.${version2.id}&select=status,decided_by,decided_at`);
record('V3', 'unrelated user cannot decide the pending version',
	strangerDecide.status >= 400 && JSON.stringify(v2After) === JSON.stringify(v2Before),
	`action HTTP ${strangerDecide.status}; version unchanged: ${JSON.stringify(v2After) === JSON.stringify(v2Before)}`);

// V4 — legacy / loop separation, exercised by the entitled CLIENT.
const anchoredId = version1.deliverable_id;
const snapAnchored = await one(`deliverables?id=eq.${anchoredId}&select=status`);
const snapVersion = await one(`deliverable_versions?id=eq.${version1.id}&select=status,decided_by,decided_at`);
const countActivities = async () => (await rest(`project_activities?project_id=eq.${P}&select=id`)).length;
const activitiesBefore = await countActivities();
const sinkBefore = sinkAttempts().length;

const expectedBoundary = { approve: 500, unapprove: 400, requestRevision: 404 };
for (const name of ['approve', 'unapprove', 'requestRevision']) {
	const fields = { deliverable_id: anchoredId };
	if (name === 'requestRevision') fields.notes = 'Please revise this.';
	const res = await action(client, `/project/${P}?/${name}`, fields);
	const afterRow = await one(`deliverables?id=eq.${anchoredId}&select=status`);
	const afterVersion = await one(`deliverable_versions?id=eq.${version1.id}&select=status,decided_by,decided_at`);
	record('V4', `legacy ${name} on the loop row fails at the boundary (expected HTTP ${expectedBoundary[name]}) and changes nothing`,
		res.status === expectedBoundary[name] &&
			JSON.stringify(afterRow) === JSON.stringify(snapAnchored) &&
			JSON.stringify(afterVersion) === JSON.stringify(snapVersion),
		`action HTTP ${res.status}; anchored status before/after: ${snapAnchored?.status}/${afterRow?.status}; version unchanged: ${JSON.stringify(afterVersion) === JSON.stringify(snapVersion)}`);
}
const activitiesAfterLoop = await countActivities();
const sinkAfterLoop = sinkAttempts();
record('V4', 'boundary rejections create no activity rows and attempt no notification',
	activitiesAfterLoop === activitiesBefore && sinkAfterLoop.length === sinkBefore,
	`activities ${activitiesBefore} -> ${activitiesAfterLoop}; mail attempts ${sinkBefore} -> ${sinkAfterLoop.length}`);

const legacyApprove = await action(client, `/project/${P}?/approve`, { deliverable_id: fx.legacyDeliverableId });
const legacyAfterApprove = await one(`deliverables?id=eq.${fx.legacyDeliverableId}&select=status`);
record('V4', 'legacy approve succeeds for the client on the legacy row (HTTP 200)',
	legacyApprove.status === 200 && legacyAfterApprove?.status === 'approved',
	`action HTTP ${legacyApprove.status}; status = ${legacyAfterApprove?.status}`);
const legacyUnapprove = await action(client, `/project/${P}?/unapprove`, { deliverable_id: fx.legacyDeliverableId });
const legacyAfterUnapprove = await one(`deliverables?id=eq.${fx.legacyDeliverableId}&select=status`);
record('V4', 'legacy unapprove succeeds for the client on the legacy row (HTTP 200)',
	legacyUnapprove.status === 200 && legacyAfterUnapprove?.status === 'pending_approval',
	`action HTTP ${legacyUnapprove.status}; status = ${legacyAfterUnapprove?.status}`);
const sinkBeforeRevision = sinkAttempts().length;
const legacyRevision = await action(client, `/project/${P}?/requestRevision`, {
	deliverable_id: fx.legacyDeliverableId,
	notes: 'Please revise this.'
});
const activitiesFinal = await countActivities();
const revisionAttempts = sinkAttempts().slice(sinkBeforeRevision);
record('V4', 'legacy requestRevision succeeds (HTTP 200), records activity, and attempts the studio notification',
	legacyRevision.status === 200 &&
		activitiesFinal > activitiesAfterLoop &&
		revisionAttempts.some((a) => JSON.stringify(a.to || '').includes(fx.studioEmail)),
	`action HTTP ${legacyRevision.status}; activities ${activitiesAfterLoop} -> ${activitiesFinal}; sink attempts in window: ${revisionAttempts.length}, to studio: ${revisionAttempts.some((a) => JSON.stringify(a.to || '').includes(fx.studioEmail))}`);

finish();

function finish() {
	const passed = results.filter((r) => r.pass).length;
	mkdirSync('verify-artifacts', { recursive: true });
	writeFileSync(OUT, JSON.stringify({ passed, total: results.length, results }, null, 2));
	console.log(`\n${passed}/${results.length} assertions passed. Results: ${OUT}`);
	process.exit(passed === results.length ? 0 : 1);
}
