// fixtures.mjs — synthetic fixtures for the isolated verification run.
//
// Creates, against the LOCAL Supabase stack only (127.0.0.1):
//   - two Auth users (studio + client) via the real GoTrue Admin API
//   - their public.users rows (role agency / client; the studio carries
//     the synthetic Connect account id the fabricated webhook will use)
//   - one project, two vault image files (bytes uploaded to Storage),
//     one legacy deliverable (unanchored, file_url set, pending), and
//     one unpaid invoice in the payable 'sent' state
// Writes verify-artifacts/fixtures.json with the ids and the test
// image's SHA-256. No secrets are written to that file; user passwords
// arrive via env (VERIFY_STUDIO_PASSWORD / VERIFY_CLIENT_PASSWORD) and
// are never printed.
//
// Required-column filler: run.sh supplies verification/required.json
// (NOT NULL columns without defaults for the fixture tables, read from
// information_schema on the migrated local database). Any such column
// not set explicitly below is filled with a benign type-appropriate
// value so the fixtures track the real schema instead of assuming it.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import zlib from 'node:zlib';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const OUT = process.env.FIXTURES_OUT || 'verify-artifacts/fixtures.json';
if (!SUPABASE_URL || !SERVICE_KEY) {
	console.error('fixtures: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing');
	process.exit(2);
}
const required = JSON.parse(readFileSync('verification/required.json', 'utf8'));

const H = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };
async function call(path, init = {}) {
	const res = await fetch(`${SUPABASE_URL}${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } });
	const text = await res.text();
	let body = null;
	try { body = JSON.parse(text); } catch { body = text; }
	return { status: res.status, body };
}
function fill(table, payload) {
	for (const col of required[table] || []) {
		if (col.column in payload) continue;
		if (col.type.includes('int') || col.type.includes('numeric') || col.type === 'double precision') payload[col.column] = 0;
		else if (col.type === 'boolean') payload[col.column] = false;
		else if (col.type.includes('timestamp') || col.type === 'date') payload[col.column] = new Date().toISOString();
		else if (col.type === 'uuid') payload[col.column] = randomUUID();
		else if (col.type === 'jsonb' || col.type === 'json') payload[col.column] = {};
		else payload[col.column] = '';
	}
	return payload;
}
async function insert(table, payload) {
	const { status, body } = await call(`/rest/v1/${table}`, {
		method: 'POST',
		headers: { Prefer: 'return=representation' },
		body: JSON.stringify(fill(table, payload))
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
const studioEmail = 'studio@verify.test';
const clientEmail = 'client@verify.test';
const CONNECT_ACCOUNT = 'acct_verify_local';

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
const strangerEmail = 'stranger@verify.test';
const strangerId = await createUser(strangerEmail, process.env.VERIFY_STRANGER_PASSWORD);

// public.users rows (an auth trigger may have created them already).
async function ensureUserRow(id, email, extra) {
	const existing = await call(`/rest/v1/users?id=eq.${id}&select=id`, {});
	if (Array.isArray(existing.body) && existing.body.length > 0) {
		await call(`/rest/v1/users?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify(extra) });
	} else {
		await insert('users', { id, email, ...extra });
	}
}
await ensureUserRow(studioId, studioEmail, {
	role: 'agency',
	stripe_connect_account_id: CONNECT_ACCOUNT,
	stripe_connect_onboarded: true
});
await ensureUserRow(clientId, clientEmail, { role: 'client' });
// The stranger is a real signed-in user with no relation to the
// project — the unrelated-user denial checks act as them.
await ensureUserRow(strangerId, strangerEmail, { role: 'client' });

const projectId = randomUUID();
await insert('projects', {
	id: projectId,
	agency_id: studioId,
	client_id: clientId,
	client_email: clientEmail,
	project_name: 'Verification Project'
});

// Storage bucket + the test image (two vault files share the bytes).
await call('/storage/v1/bucket', {
	method: 'POST',
	body: JSON.stringify({ id: 'workspace_files', name: 'workspace_files', public: false })
});
const png = makePng(1600, 1200);
const imageSha256 = createHash('sha256').update(png).digest('hex');

async function addVaultFile(label) {
	const fileId = randomUUID();
	const filePath = `${projectId}/${fileId}.png`;
	const up = await fetch(`${SUPABASE_URL}/storage/v1/object/workspace_files/${filePath}`, {
		method: 'POST',
		headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'image/png' },
		body: png
	});
	if (up.status >= 300) {
		console.error(`fixtures: storage upload failed (${up.status}):`, (await up.text()).slice(0, 300));
		process.exit(2);
	}
	await insert('project_files', {
		id: fileId,
		project_id: projectId,
		file_path: filePath,
		file_name: label,
		content_type: 'image/png',
		preview_kind: 'image',
		is_vault: true,
		released_at: null
	});
	return fileId;
}
const fileId1 = await addVaultFile('verify-image-one.png');
const fileId2 = await addVaultFile('verify-image-two.png');

const legacy = await insert('deliverables', {
	id: randomUUID(),
	project_id: projectId,
	title: 'Legacy Menu',
	file_url: 'https://verify.test/legacy-menu.png',
	status: 'pending_approval'
});

const invoice = await insert('invoices', {
	id: randomUUID(),
	project_id: projectId,
	amount_cents: 5000,
	status: 'sent',
	title: 'Verification invoice'
});

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(
	OUT,
	JSON.stringify(
		{
			projectId,
			studioId,
			clientId,
			strangerId,
			studioEmail,
			clientEmail,
			strangerEmail,
			fileId1,
			fileId2,
			legacyDeliverableId: legacy.id,
			invoiceId: invoice.id,
			amountCents: 5000,
			connectAccount: CONNECT_ACCOUNT,
			imageSha256,
			imageBytes: png.length
		},
		null,
		2
	)
);
console.log('fixtures: created project', projectId, '| files', fileId1, fileId2, '| legacy', legacy.id, '| invoice', invoice.id);
