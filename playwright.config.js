// playwright.config.js
//
// E2E Auth-Matrix: tenant-boundary enforcement tests.
// Chromium only (saves CI minutes). Runs against the preview server.

import { defineConfig } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AUTH_DIR = path.join(__dirname, 'playwright', '.auth');

export default defineConfig({
	testDir: './tests/e2e',
	globalSetup: './tests/e2e/global.setup.js',
	timeout: 30000,
	fullyParallel: false, // Auth state is per-project; run serially for determinism
	retries: 0, // No retries — a flaky security test is a failed security test
	workers: 1,

	// Chromium only: saves GitHub Actions minutes
	projects: [
		{
			name: 'Studio',
			use: { storageState: path.join(AUTH_DIR, 'studio.json') },
		},
		{
			name: 'Client A',
			use: { storageState: path.join(AUTH_DIR, 'client_a.json') },
		},
		{
			name: 'Client B',
			use: { storageState: path.join(AUTH_DIR, 'client_b.json') },
		},
	],

	use: {
		baseURL: 'http://localhost:4173',
		trace: 'on-first-retry',
	},

	// Build and serve the app before tests
	webServer: {
		command: 'npm run build && npm run preview -- --port 4173',
		port: 4173,
		reuseExistingServer: !process.env.CI,
		timeout: 120000,
		env: {
			PUBLIC_SUPABASE_URL: process.env.PUBLIC_SUPABASE_URL || '',
			PUBLIC_SUPABASE_ANON_KEY: process.env.PUBLIC_SUPABASE_ANON_KEY || '',
			SUPABASE_URL: process.env.SUPABASE_URL || '',
			SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || '',
			SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
		},
	},
});
