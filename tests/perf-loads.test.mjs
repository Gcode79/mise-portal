// PERF-1 — the server loads' waterfalls are collapsed. The audit
// (files/phase1-review/full-audit-20261013/perf.json) isolated the cost:
// TTFB dominates and DCL trails it by only ~60–250ms — the loads were
// long SEQUENTIAL chains of independent round-trips. These pins hold
// the concurrent structure: each load launches its independent blocks
// as tasks and settles them together. Behavior is unchanged (the suite
// guards that); this file guards the shape that makes it fast.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const project = readFileSync(new URL('../src/routes/project/[id]/+page.server.js', import.meta.url), 'utf8');
const dashboard = readFileSync(new URL('../src/routes/dashboard/+page.server.js', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../src/routes/settings/+page.server.js', import.meta.url), 'utf8');
const legacy = readFileSync(new URL('../src/routes/dashboard/[id]/+page.server.js', import.meta.url), 'utf8');
const appHtml = readFileSync(new URL('../src/app.html', import.meta.url), 'utf8');

describe('PERF-1 — load waterfalls collapsed', () => {
	it('project load settles its section tasks together (seventeen since the approval loop added approvalsTask (was sixteen since Wave 3 added intakeFiles))', () => {
		// Task list amended deliberately, 2026-11-20 (approval loop,
		// migration 066): approvalsTask feeds the pending-approval
		// action card and the read-only version history.
		assert.match(
			project,
			/await Promise\.all\(\[deliverableTask, vaultTask, milestonesTask, invoicesTask, connectTask, brandingTask, failedTask, retainerTask, contractsTask, intakeTask, activitiesTask, ownerTask, trashTask, usageTask, intakeFilesTask, approvalsTask\]\)/
		);
	});

	it('the one true dependency chains explicitly: failed-payment match awaits the invoices task', () => {
		assert.match(project, /const failedTask = \(async \(\) => \{\n\t\tawait invoicesTask;/);
	});

	it('the entitlement spine stays sequential (project → access → suspension)', () => {
		const iProject = project.indexOf('await loadProjectForUser(supabase, locals.user, params.id)');
		const iAccess = project.indexOf('await canAccessProject(supabase, locals.user, project)');
		const iTasks = project.indexOf('const deliverableTask');
		assert.ok(iProject > -1 && iAccess > iProject && iTasks > iAccess);
	});

	it('dashboard launches profile/projects/activities together, then the role blocks together', () => {
		assert.match(dashboard, /await Promise\.all\(\[profileTask, projectsTask, activitiesTask\]\)/);
		assert.match(dashboard, /await Promise\.all\(\[onboardingTask, moneyTask, actionItemsTask, archivedTask, outstandingTask\]\)/);
		// Grants still precede the role read — they can change the role.
		assert.ok(dashboard.indexOf('await applyPendingGrants') < dashboard.indexOf('await getUserRole'));
	});

	it('settings pre-launches its independent reads and settles the launched tasks together', () => {
		for (const p of ['userRecordP', 'brandP', 'projP', 'connectP']) {
			assert.ok(settings.includes(`const ${p} =`), `missing pre-launch ${p}`);
		}
		// Task list amended deliberately, 2026-10-30 (Wave 3 item 2):
		// billingDocsTask + payoutSummaryTask feed the separated
		// Billing / Payouts panels.
		assert.match(settings, /await Promise\.all\(\[subscriptionTask, usageTask, driveTask, gmailTask, quickbooksTask, zapierTask, billingDocsTask, payoutSummaryTask\]\)/);
	});

	it('legacy project view launches its section reads together', () => {
		assert.match(legacy, /await Promise\.all\(\[filesTask, trashTask, milestonesTask, liveInvTask, invoicesTask, activitiesTask\]\)/);
	});

	it('hover preload is global (shell nav, project rows) — the speedup makes it land', () => {
		assert.match(appHtml, /<body data-sveltekit-preload-data="hover">/);
	});
});
