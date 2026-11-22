// fixtures.mjs — synthetic fixtures for the isolated verification run.
//
// Creates, against the LOCAL Supabase stack only (127.0.0.1):
//   - four Auth users (studio + client + unrelated stranger + policy probe) via the
//     real GoTrue Admin API
//   - their public.users rows (role agency / client; the studio
//     carries the synthetic Connect account id the fabricated webhook
//     will use, and a fabricated 'active' subscription_status —
//     invented entitled-test-studio state, not production data)
//   - one project, two vault image files (bytes uploaded to Storage),
//     one legacy deliverable (unanchored, file_url set, pending), and
//     one unpaid invoice in the payable 'sent' state
// Writes verify-artifacts/fixtures.json with the ids and the test
// image's SHA-256. No secrets are written to that file; user passwords
// arrive via env (VERIFY_STUDIO_PASSWORD / VERIFY_CLIENT_PASSWORD /
// VERIFY_STRANGER_PASSWORD) and are never printed.
//
// Every payload field is explicit. There is no generic filler: any
// column the fixtures need is named here with a meaningful value,
// including the billing fields on the invoice (agency_id = the
// studio; take_rate_bps = 300, the platform default the studio's
// own users row carries).
//
// PAYLOAD/SCHEMA PREFLIGHT — runs before the first write of any
// kind, against the schema snapshot run.sh read from
// information_schema on the migrated database (FIXTURE_SCHEMA,
// default verification/schema.json). It checks:
//   1. every key of every planned insert payload, and of the
//      user-row PATCH extras, is a real column of its table
//      (the unknown-column class — attempt 2's invoices.title);
//   2. every NOT NULL column without a default is present in its
//      insert payload (the missing-column class — agency_id and
//      take_rate_bps were both absent in attempt 2);
//   3. the one relationship asserted structurally: the legacy
//      deliverable is unanchored, so its file_url must be present
//      and non-null (the production CHECK requires it).
// It does NOT prove value type coercion, foreign-key satisfaction
// against live rows, CHECK evaluation beyond assertion 3, Auth or
// Storage behavior, or any application behavior — those need the
// runtime. FIXTURES_PREFLIGHT_ONLY=1 validates and exits without
// touching the stack.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import zlib from 'node:zlib';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const OUT = process.env.FIXTURES_OUT || 'verify-artifacts/fixtures.json';
const PREFLIGHT_ONLY = process.env.FIXTURES_PREFLIGHT_ONLY === '1';
if (!PREFLIGHT_ONLY && (!SUPABASE_URL || !SERVICE_KEY)) {
	console.error('fixtures: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing');
	process.exit(2);
}
const schema = JSON.parse(readFileSync(process.env.FIXTURE_SCHEMA || 'verification/schema.json', 'utf8'));

const studioEmail = 'studio@verify.test';
const clientEmail = 'client@verify.test';
const strangerEmail = 'stranger@verify.test';
const probeEmail = 'probe@verify.test';
const CONNECT_ACCOUNT = 'acct_verify_local';
const AMOUNT_CENTS = 5000;
const TAKE_RATE_BPS = 300;

// ── Planned payloads (single source for preflight AND execution) ──
function studioExtras() {
	// subscription_status 'active': a FABRICATED entitled test
	// studio — invented subscription state for a synthetic
	// identity, not observed production subscription data. The
	// candidate's studio write-access gate (requireStudioManage)
	// refuses a studio whose status is the migration default
	// 'none' before any send logic runs (attempt 5's send died
	// there); a studio that can manage deliverables at all
	// carries an active or trialing status, so the fixture
	// studio is given one. Studio only — no other fixture user
	// carries a subscription_status.
	return { role: 'agency', subscription_status: 'active', stripe_connect_account_id: CONNECT_ACCOUNT, stripe_connect_onboarded: true };
}
function buildPlan(ids) {
	const filePayload = (fileId, label, milestoneId = null) => ({
		id: fileId,
		project_id: ids.projectId,
		file_path: `${ids.projectId}/${fileId}.png`,
		file_name: label,
		content_type: 'image/png',
		preview_kind: 'image',
		is_vault: true,
		released_at: null,
		// Explicit assignment (migration 014): a milestone-
		// assigned file NEVER releases via a general invoice —
		// only that milestone's own paid invoice is the key.
		// File 1 stays unassigned (the general invoice releases
		// it); file 2 is assigned to the unpaid fixture
		// milestone, so it must survive the general payment
		// still locked (the attempt-7 V3 premise correction:
		// attempt 7's unassigned file 2 was correctly released
		// by the general invoice alongside file 1).
		...(milestoneId ? { milestone_id: milestoneId } : {})
	});
	return {
		inserts: [
			{ table: 'users', payload: { id: ids.studioId, email: studioEmail, ...studioExtras() } },
			{ table: 'users', payload: { id: ids.clientId, email: clientEmail, role: 'client' } },
			{ table: 'users', payload: { id: ids.strangerId, email: strangerEmail, role: 'client' } },
			{ table: 'users', payload: { id: ids.probeId, email: probeEmail, role: 'client' } },
			{
				table: 'projects',
				payload: {
					id: ids.projectId,
					agency_id: ids.studioId,
					client_id: ids.clientId,
					client_email: clientEmail,
					project_name: 'Verification Project'
				}
			},
			{
				table: 'project_milestones',
				payload: {
					id: ids.milestoneId,
					project_id: ids.projectId,
					title: 'Verification Milestone (unpaid)',
					status: 'pending',
					amount_cents: AMOUNT_CENTS
					// paid_at stays NULL and NO invoice references
					// this milestone: it is never paid in the run.
				}
			},
			{ table: 'project_files', payload: filePayload(ids.fileId1, 'verify-image-one.png') },
			{ table: 'project_files', payload: filePayload(ids.fileId2, 'verify-image-two.png', ids.milestoneId) },
			{
				table: 'deliverables',
				payload: {
					id: ids.legacyId,
					project_id: ids.projectId,
					title: 'Legacy Menu',
					file_url: 'https://verify.test/legacy-menu.png',
					status: 'pending_approval'
				}
			},
			{
				table: 'invoices',
				payload: {
					id: ids.invoiceId,
					project_id: ids.projectId,
					agency_id: ids.studioId,
					// The account this invoice was issued against: the
					// webhook classifier (and the apply RPC) refuse a
					// Connect event whose account does not match the
					// invoice's — attempt 6's invoice carried no
					// account and would have been ignored on that
					// gate next. The studio's synthetic Connect id.
					stripe_connected_account_id: CONNECT_ACCOUNT,
					amount_cents: AMOUNT_CENTS,
					take_rate_bps: TAKE_RATE_BPS,
					status: 'sent'
				}
			}
		],
		patches: [
			{ table: 'users', payload: studioExtras() },
			{ table: 'users', payload: { role: 'client' } }
		]
	};
}

function validatePlan(plan) {
	const problems = [];
	const columnsOf = (table) => (schema[table] || []).map((c) => c.column);
	const requiredOf = (table) =>
		(schema[table] || []).filter((c) => c.nullable === 'NO' && c.default === null).map((c) => c.column);
	for (const { table, payload } of plan.inserts) {
		const cols = columnsOf(table);
		if (cols.length === 0) problems.push(`${table}: table missing from the schema snapshot`);
		for (const key of Object.keys(payload))
			if (!cols.includes(key)) problems.push(`${table}.${key}: not a column of ${table}`);
		for (const req of requiredOf(table))
			if (!(req in payload)) problems.push(`${table}.${req}: NOT NULL without a default, missing from the payload`);
	}
	for (const { table, payload } of plan.patches) {
		const cols = columnsOf(table);
		for (const key of Object.keys(payload))
			if (!cols.includes(key)) problems.push(`${table}.${key} (patch): not a column of ${table}`);
	}
	const legacy = plan.inserts.find((i) => i.table === 'deliverables')?.payload || {};
	if (!('project_file_id' in legacy) && !legacy.file_url)
		problems.push('deliverables.file_url: an unanchored (legacy) row must carry a non-null file_url');
	return problems;
}

const placeholderIds = {
	studioId: randomUUID(),
	clientId: randomUUID(),
	strangerId: randomUUID(),
	probeId: randomUUID(),
	projectId: randomUUID(),
	fileId1: randomUUID(),
	fileId2: randomUUID(),
	milestoneId: randomUUID(),
	legacyId: randomUUID(),
	invoiceId: randomUUID()
};
const problems = validatePlan(buildPlan(placeholderIds));
if (problems.length > 0) {
	console.error('fixtures preflight FAILED — no writes made:');
	for (const p of problems) console.error('  -', p);
	process.exit(2);
}
console.log('fixtures preflight: PASS — payload keys and required columns match the migrated schema');
if (PREFLIGHT_ONLY) process.exit(0);

// ── HTTP helpers ─────────────────────────────────────────────────────
const H = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };
async function call(path, init = {}) {
	const res = await fetch(`${SUPABASE_URL}${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } });
	const text = await res.text();
	let body = null;
	try { body = JSON.parse(text); } catch { body = text; }
	return { status: res.status, body };
}
async function insert(table, payload) {
	const { status, body } = await call(`/rest/v1/${table}`, {
		method: 'POST',
		headers: { Prefer: 'return=representation' },
		body: JSON.stringify(payload)
	});
	if (status >= 300) {
		console.error(`fixtures: insert into ${table} failed (${status}):`, JSON.stringify(body).slice(0, 400));
		process.exit(2);
	}
	return Array.isArray(body) ? body[0] : body;
}

// ── A real PNG, 1600x1200, deterministic pattern ─────────────────────
function crc32(buf) {
	let table = crc32.table;
	if (!table) {
		table = new Int32Array(256);
		for (let n = 0; n < 256; n++) {
			let c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			table[n] = c;
		}
		crc32.table = table;
	}
	let c = 0xffffffff;
	for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([len, body, crc]);
}
function makePng(width, height) {
	const raw = Buffer.alloc((width * 3 + 1) * height);
	for (let y = 0; y < height; y++) {
		const row = y * (width * 3 + 1);
		raw[row] = 0;
		for (let x = 0; x < width; x++) {
			const o = row + 1 + x * 3;
			raw[o] = (x * 255) / width;
			raw[o + 1] = (y * 255) / height;
			raw[o + 2] = ((x + y) * 255) / (width + height);
		}
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 2; // truecolor
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
		chunk('IEND', Buffer.alloc(0))
	]);
}

// ── Build the fixtures ───────────────────────────────────────────────
async function createUser(email, password) {
	const { status, body } = await call('/auth/v1/admin/users', {
		method: 'POST',
		body: JSON.stringify({ email, password, email_confirm: true })
	});
	if (status >= 300) {
		console.error(`fixtures: admin create user failed (${status}):`, JSON.stringify(body).slice(0, 300));
		process.exit(2);
	}
	return body.id;
}

const studioId = await createUser(studioEmail, process.env.VERIFY_STUDIO_PASSWORD);
const clientId = await createUser(clientEmail, process.env.VERIFY_CLIENT_PASSWORD);
const strangerId = await createUser(strangerEmail, process.env.VERIFY_STRANGER_PASSWORD);
const probeId = await createUser(probeEmail, process.env.VERIFY_PROBE_PASSWORD);

const ids = { ...placeholderIds, studioId, clientId, strangerId, probeId };
const plan = buildPlan(ids);
const byTable = (table) => plan.inserts.filter((i) => i.table === table).map((i) => i.payload);
const userPayload = (email) => byTable('users').find((p) => p.email === email);

// public.users rows (an auth trigger may have created them already).
async function ensureUserRow(id, payload) {
	const existing = await call(`/rest/v1/users?id=eq.${id}&select=id`, {});
	if (Array.isArray(existing.body) && existing.body.length > 0) {
		const extras = { ...payload };
		delete extras.id;
		delete extras.email;
		await call(`/rest/v1/users?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(extras) });
	} else {
		await insert('users', payload);
	}
}
await ensureUserRow(studioId, userPayload(studioEmail));
await ensureUserRow(clientId, userPayload(clientEmail));
// The stranger is a real signed-in user with no relation to the
// project — the unrelated-user denial checks act as them.
await ensureUserRow(strangerId, userPayload(strangerEmail));
// The probe is a fourth identity with NO project membership,
// created solely for the T3 write-protection probe (its own role
// escalation attempt, judged by stored state). It appears in no
// project, invite, or deliverable fixture.
await ensureUserRow(probeId, userPayload(probeEmail));

const projectPayload = byTable('projects')[0];
await insert('projects', projectPayload);
const projectId = ids.projectId;

// Storage bucket + the test image (two vault files share the bytes).
await call('/storage/v1/bucket', {
	method: 'POST',
	body: JSON.stringify({ id: 'workspace_files', name: 'workspace_files', public: false })
});
const png = makePng(1600, 1200);
const imageSha256 = createHash('sha256').update(png).digest('hex');

await insert('project_milestones', byTable('project_milestones')[0]);

for (const payload of byTable('project_files')) {
	const up = await fetch(`${SUPABASE_URL}/storage/v1/object/workspace_files/${payload.file_path}`, {
		method: 'POST',
		headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'image/png' },
		body: png
	});
	if (up.status >= 300) {
		console.error(`fixtures: storage upload failed (${up.status}):`, (await up.text()).slice(0, 300));
		process.exit(2);
	}
	await insert('project_files', payload);
}

const legacy = await insert('deliverables', byTable('deliverables')[0]);
const invoice = await insert('invoices', byTable('invoices')[0]);

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(
	OUT,
	JSON.stringify(
		{
			projectId,
			projectName: 'Verification Project',
			studioId,
			clientId,
			strangerId,
			probeId,
			studioEmail,
			clientEmail,
			strangerEmail,
			probeEmail,
			fileId1: ids.fileId1,
			fileId2: ids.fileId2,
			milestoneId: ids.milestoneId,
			legacyDeliverableId: legacy.id,
			invoiceId: invoice.id,
			amountCents: AMOUNT_CENTS,
			connectAccount: CONNECT_ACCOUNT,
			imageSha256,
			imageBytes: png.length
		},
		null,
		2
	)
);
console.log('fixtures: created project', projectId, '| files', ids.fileId1, ids.fileId2, '| legacy', legacy.id, '| invoice', invoice.id);
