// project-page-null-states.test.mjs — Tier B render cases for the
// project page's designed null states. Renders the REAL page
// component (SSR, via Vite's module loader with $app stubs — no
// app server, no stack) against the five load shapes exactly as
// +page.server.js returns them, and asserts the intended state
// renders without exposing project content. Also renders the
// login page and checks the AUTHZ checker's pinned login marker.
// Run via the repo suite (npm test) or standalone:
//   node --test tests/project-page-null-states.test.mjs
import { createServer } from 'vite';
// NOTE: `render` is loaded through the Vite pipeline below (not a
// bare import) so the test and the components share ONE Svelte
// runtime instance; two copies break SSR context passing.
import { writeFileSync, mkdirSync } from 'node:fs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const stubDir = join(tmpdir(), 'mise-tierb-stubs');
mkdirSync(stubDir, { recursive: true });
writeFileSync(join(stubDir, 'navigation.js'), 'export const invalidateAll = async () => {}; export const goto = async () => {}; export const beforeNavigate = () => {}; export const afterNavigate = () => {};');
writeFileSync(join(stubDir, 'state.js'), 'export const page = { url: new URL("http://localhost/") }; export const navigating = null; export const updated = { current: false };');
writeFileSync(join(stubDir, 'environment.js'), 'export const browser = false; export const dev = false; export const building = false;');
writeFileSync(join(stubDir, 'paths.js'), 'export const base = ""; export const assets = "";');
writeFileSync(join(stubDir, 'forms.js'), 'export const enhance = () => {}; export const applyAction = async () => {}; export const deserialize = (x) => x;');

const { svelte } = await import('@sveltejs/vite-plugin-svelte');
let render;
const vite = await createServer({
	configFile: false,
	logLevel: 'silent',
	appType: 'custom',
	server: { middlewareMode: true },
	// The project's kit config forces runes mode for all non-library
	// files (vite.config.js); mirror it or the components miscompile.
	plugins: [svelte({ compilerOptions: { runes: true } })],
	resolve: {
		alias: [
			{ find: /^\$app\/navigation$/, replacement: join(stubDir, 'navigation.js') },
			{ find: /^\$app\/state$/, replacement: join(stubDir, 'state.js') },
			{ find: /^\$app\/environment$/, replacement: join(stubDir, 'environment.js') },
			{ find: /^\$app\/paths$/, replacement: join(stubDir, 'paths.js') },
			{ find: /^\$app\/forms$/, replacement: join(stubDir, 'forms.js') },
			{ find: /^\$lib\//, replacement: join(process.cwd(), 'src/lib') + '/' }
		]
	}
});
render = (await vite.ssrLoadModule('svelte/server')).render;
const entry = await vite.ssrLoadModule('/tests/project-page-null-states.entry.js');
const Page = entry.ProjectPage;
const LoginPage = entry.LoginPage;
after(async () => { await vite.close(); });

const check = (name, fn) => test(name, () => fn());
const assert2 = (cond, msg) => { if (!cond) throw new Error(msg); };

const PROJECT = {
	id: '2a978d72-8e26-42ad-b24d-5afc7ca9dc2b',
	project_name: 'Verification Project',
	brand_color: '#123456',
	client_email: 'client@verify.test',
	agency_id: 'a4092d06-0000-4000-8000-000000000001',
	client_id: '3a1d4d4e-0000-4000-8000-000000000002',
	status: 'active',
	intake_enabled: false
};
const fullData = {
	project: PROJECT,
	canDestructive: false, canManageProject: true, projectInvites: [],
	trashedFiles: [], intakeFiles: [], intakeEnabled: false, usage: null,
	drive: null, liveInvoiceMilestoneIds: [], activities: [],
	clientSuspended: false, deliverable: null, pendingApprovals: [],
	approvalHistory: [], vaultFiles: [], milestones: [], vaultRole: 'agency',
	supportView: false, supportStudioName: null, supportSessionExpiresAt: null,
	vaultLoadFailed: false, userId: PROJECT.agency_id, invoices: [],
	retainer: null, contracts: [], intakeQuestions: [], intakeResponses: [],
	intakeAnswers: [], failedInvoiceIds: [], canIssueInvoice: false,
	connectOnboarded: true, bookings: [],
	branding: { studioName: 'Verify Studio', brandColor: '#123456', logoUrl: null, whiteLabel: false, foundingLabel: null }
};

const renderPage = (data) => render(Page, { props: { data, form: null } }).html;

// 1. Full project renders with its content.
check('full project: renders, project name present', () => {
	const html = renderPage(fullData);
	assert2(html.includes('Verification Project'), 'project name missing from the full render');
});

// 2. Not-found: the designed message renders; no project content.
check('not-found: message renders, no project content, no throw', () => {
	const html = renderPage({ project: null, deliverable: null, vaultFiles: [], milestones: [], error: 'Project not found.' });
	assert2(html.includes('Project not found.'), 'not-found message missing');
	assert2(!html.includes('Verification Project'), 'project content leaked into the not-found render');
});

// 3. Wrong-email / access-denied: the designed message renders; no project content.
check('wrong-email: message renders, no project content, no throw', () => {
	const html = renderPage({
		project: null, deliverable: null, vaultFiles: [], milestones: [],
		error: "You're signed in as stranger@verify.test, but this project was shared with a different email address. Ask your studio which email they have on file, or sign in with that address."
	});
	assert2(html.includes('shared with a different email address'), 'wrong-email message missing');
	assert2(!html.includes('Verification Project'), 'project content leaked into the denial render');
});

// 4. Support gate: the gate renders; no project content.
check('support gate: gate renders, no project content, no throw', () => {
	const html = renderPage({
		project: null, deliverable: null, vaultFiles: [], milestones: [],
		supportGate: { agencyId: PROJECT.agency_id, studioName: 'Verify Studio', toggleOn: true }
	});
	assert2(html.includes('support session'), 'support-gate text missing');
	assert2(!html.includes('Verification Project'), 'project content leaked into the gate render');
});

// 5. Intake stand-in: the drop zone renders with the zone's own names.
check('intake stand-in: drop zone renders, no throw', () => {
	const html = renderPage({
		project: { id: PROJECT.id, project_name: 'Verification Project', brand_color: null },
		intakeOnly: true,
		intakeZone: { projectId: PROJECT.id, projectName: 'Verification Project', studioName: 'Verify Studio', remainingBytes: 1000000 }
	});
	assert2(html.includes('Send files for Verification Project'), 'intake drop-zone heading missing');
});

// 6. Login marker: the pinned subtitle is in the rendered login page.
check('login marker: pinned subtitle present in the rendered login page', () => {
	const html = render(LoginPage, { props: { data: {}, form: null } }).html;
	assert2(html.includes('Use your email to sign in or create an account.'), 'pinned login subtitle missing from the rendered login page');
});
