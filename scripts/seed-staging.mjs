// scripts/seed-staging.mjs — synthetic staging data (PR-D1).
//
// Creates the minimum fake world the staging worker needs to render:
// one fake studio (agency user row) and one fake project. EVERY value
// is synthetic — example.invalid addresses, a fixed fake UUID, a
// studio named "Staging Studio". Production data is never copied
// into staging (spec section 5), and this script refuses to run
// against any database URL that carries the production project ref.
//
// Usage (staging only):
//   DATABASE_URL_STAGING=<staging pooler string> npm run seed:staging
//
// It deliberately does NOT create an auth user: sign-in accounts are
// made through the staging app's own signup with a synthetic email,
// so the auth path itself gets exercised. If the staging database
// rejects a row on a constraint, the error names it and the fix is a
// one-line change here — the seed fails loudly, never partially
// silently (each insert is its own statement with its result read).

import pg from 'pg';

const PROD_REF = 'zhfpvkiqumzemknpfitp';
const url = process.env.DATABASE_URL_STAGING;

if (!url) {
	console.error('seed:staging: DATABASE_URL_STAGING is not set. Refusing to guess a target database.');
	process.exit(1);
}
if (url.includes(PROD_REF)) {
	console.error('seed:staging: the target URL carries the PRODUCTION project ref. Refusing to run — staging never receives production data, and production never receives staging writes.');
	process.exit(1);
}

const STUDIO_ID = '00000000-0000-4000-8000-000000000001';
const PROJECT_ID = '00000000-0000-4000-8000-000000000002';

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
	const studio = await client.query(
		`INSERT INTO users (id, email) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING RETURNING id`,
		[STUDIO_ID, 'staging-studio@example.invalid']
	);
	console.log(studio.rowCount ? 'seed: created the synthetic studio row' : 'seed: studio row already present');

	const project = await client.query(
		`INSERT INTO projects (id, agency_id, project_name, client_email, client_name)
		 VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING RETURNING id`,
		[PROJECT_ID, STUDIO_ID, 'Staging Sample Project', 'staging-client@example.invalid', 'Staging Client']
	);
	console.log(project.rowCount ? 'seed: created the synthetic project row' : 'seed: project row already present');
	console.log('seed: staging world ready (all values synthetic).');
} finally {
	await client.end();
}
