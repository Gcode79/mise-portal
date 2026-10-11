// tests/e2e/global.setup.js
//
// Playwright global setup: authenticates three test actors via the Supabase
// GoTrue API (bypasses the UI for speed and reliability) and saves their
// session states to disk for test files to consume.
//
// Actors:
// - studio@test.local (agency owner)
// - client_a@test.local (belongs to Project A)
// - client_b@test.local (belongs to Project B)
//
// All use password 'password123' (see supabase/seed.sql).

import { request } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
import path from 'node:path';

const SUPABASE_URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || '';
const AUTH_DIR = path.join(__dirname, '..', '..', 'playwright', '.auth');

const ACTORS = [
	{ email: 'studio@test.local', file: 'studio.json' },
	{ email: 'client_a@test.local', file: 'client_a.json' },
	{ email: 'client_b@test.local', file: 'client_b.json' },
];

async function globalSetup() {
	fs.mkdirSync(AUTH_DIR, { recursive: true });

	const ctx = await request.newContext();

	for (const actor of ACTORS) {
		const res = await ctx.post(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
			headers: {
				apikey: SUPABASE_ANON_KEY,
				'Content-Type': 'application/json',
			},
			data: {
				email: actor.email,
				password: 'password123',
			},
		});

		if (!res.ok()) {
			const body = await res.text();
			throw new Error(`Auth failed for ${actor.email}: ${res.status()} ${body}`);
		}

		const { access_token, refresh_token } = await res.json();

		// Save as Playwright storage state.
		// Supabase JS client stores the session in localStorage; we replicate
		// the shape so the app's auth logic picks it up.
		const storageState = {
			cookies: [],
			origins: [
				{
					origin: 'http://localhost:4173',
					localStorage: [
						{
							name: 'supabase.auth.token',
							value: JSON.stringify({
								access_token,
								refresh_token,
								user: { email: actor.email },
							}),
						},
					],
				},
			],
		};

		fs.writeFileSync(path.join(AUTH_DIR, actor.file), JSON.stringify(storageState, null, 2));
		console.log(`✓ Auth cached: ${actor.email} → ${actor.file}`);
	}

	await ctx.dispose();
}

export default globalSetup;
