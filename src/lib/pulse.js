// src/lib/pulse.js
//
// Pure computation for /admin/pulse (W2-7): the business pulse —
// trials, conversion, activation — from stored inputs only (users,
// projects, project_activities). Every metric carries its printed
// definition (DEFINITIONS) and the page renders the definition next
// to the number, so each figure can be traced to what it counts.
//
// The measurement plan these definitions implement is PR #137's:
// trial starts; conversion = reaching active-with-subscription
// within 14 days of trial end; day-1 activation = locking a first
// client file within 24h. Where the stored record can't carry the
// plan's exact form, the definition says what is actually counted
// (conversion DATE is not stored, so conversion is judged on
// cohorts whose 14-day window has fully elapsed; "locking a file"
// is counted as the first recorded vault_upload activity, the
// stored form of putting a client file under the payment lock).
//
// `now` is injected so the math is wall-clock-safe under test.

import { TRIAL_DAYS } from './noCardTrial.js';

export const DEFINITIONS = {
	trialsInFlight:
		'Studios whose no-card trial is running now: subscription_status is trialing and trial_ends_at is in the future.',
	trialConversion:
		'Of studios whose trial ended at least 14 days ago, the share holding an active paid subscription today (subscription_status active, with a Stripe customer on file). Studios still inside their 14-day window are excluded — their outcome is not final. The day a studio converted is not stored, so a conversion on day 1 and day 13 count the same.',
	day1Activation:
		'Of studios whose trial started at least 24 hours ago, the share whose first recorded vault upload landed within 24 hours of trial start. Trial start is trial_ends_at minus the 7-day trial length. A vault upload is the stored form of putting a client file under the payment lock.',
	signupToProject:
		'Of studio accounts (excluding deleted), the share that have created at least one project.',
	timeToFirstProject:
		'For studios that have created a project: the time from account creation to their first project. Studios without a project are not in this number.'
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** @param {string | Date} d @returns {number} */
const t = (d) => new Date(d).getTime();

/**
 * @param {{
 *   users: Array<{ id: string, email: string, studio_name?: string | null, created_at: string, subscription_status?: string | null, trial_ends_at?: string | null, stripe_customer_id?: string | null }>,
 *   projects: Array<{ id: string, agency_id: string, created_at: string }>,
 *   vaultUploads: Array<{ project_id: string, created_at: string }>,
 *   now: Date
 * }} input
 */
export function computePulse({ users, projects, vaultUploads, now }) {
	const nowMs = now.getTime();
	const agencies = users ?? [];

	// First project per studio + project ownership for activity joins.
	/** @type {Map<string, number>} */
	const firstProjectAt = new Map();
	/** @type {Map<string, string>} */
	const projectAgency = new Map();
	for (const p of projects ?? []) {
		projectAgency.set(p.id, p.agency_id);
		const at = t(p.created_at);
		if (!firstProjectAt.has(p.agency_id) || at < /** @type {number} */ (firstProjectAt.get(p.agency_id))) {
			firstProjectAt.set(p.agency_id, at);
		}
	}

	// Trials in flight.
	const trialsInFlight = agencies
		.filter((u) => u.subscription_status === 'trialing' && u.trial_ends_at && t(u.trial_ends_at) > nowMs)
		.map((u) => ({
			id: u.id,
			name: u.studio_name || u.email,
			endsAt: /** @type {string} */ (u.trial_ends_at),
			daysLeft: Math.max(0, Math.ceil((t(/** @type {string} */ (u.trial_ends_at)) - nowMs) / DAY_MS))
		}))
		.sort((a, b) => String(a.endsAt).localeCompare(String(b.endsAt)));

	// Trial conversion, cohort = trial window fully elapsed.
	const trialed = agencies.filter((u) => !!u.trial_ends_at);
	const cohort = trialed.filter((u) => t(/** @type {string} */ (u.trial_ends_at)) <= nowMs - 14 * DAY_MS);
	const converted = cohort.filter((u) => u.subscription_status === 'active' && !!u.stripe_customer_id);
	const trialConversion = {
		trialsStarted: trialed.length,
		eligible: cohort.length,
		converted: converted.length,
		rate: cohort.length > 0 ? converted.length / cohort.length : null
	};

	// Day-1 activation.
	/** @type {Map<string, number>} */
	const firstUploadByAgency = new Map();
	for (const a of vaultUploads ?? []) {
		const agencyId = projectAgency.get(a.project_id);
		if (!agencyId) continue;
		const at = t(a.created_at);
		if (!firstUploadByAgency.has(agencyId) || at < /** @type {number} */ (firstUploadByAgency.get(agencyId))) {
			firstUploadByAgency.set(agencyId, at);
		}
	}
	const activationCohort = trialed.filter((u) => t(/** @type {string} */ (u.trial_ends_at)) - TRIAL_DAYS * DAY_MS <= nowMs - DAY_MS);
	const activated = activationCohort.filter((u) => {
		const first = firstUploadByAgency.get(u.id);
		if (first === undefined) return false;
		const start = t(/** @type {string} */ (u.trial_ends_at)) - TRIAL_DAYS * DAY_MS;
		return first >= start && first <= start + DAY_MS;
	});
	const day1Activation = {
		eligible: activationCohort.length,
		activated: activated.length,
		rate: activationCohort.length > 0 ? activated.length / activationCohort.length : null
	};

	// Signup -> first project.
	const withProject = agencies.filter((u) => firstProjectAt.has(u.id));
	const signupToProject = {
		signups: agencies.length,
		withProject: withProject.length,
		rate: agencies.length > 0 ? withProject.length / agencies.length : null
	};

	// Time to first project.
	const gapsHours = withProject
		.map((u) => (/** @type {number} */ (firstProjectAt.get(u.id)) - t(u.created_at)) / (60 * 60 * 1000))
		.filter((h) => h >= 0)
		.sort((a, b) => a - b);
	const median = gapsHours.length
		? gapsHours.length % 2 === 1
			? gapsHours[(gapsHours.length - 1) / 2]
			: (gapsHours[gapsHours.length / 2 - 1] + gapsHours[gapsHours.length / 2]) / 2
		: null;
	const timeToFirstProject = {
		count: gapsHours.length,
		medianHours: median,
		meanHours: gapsHours.length ? gapsHours.reduce((s, h) => s + h, 0) / gapsHours.length : null
	};

	return { trialsInFlight, trialConversion, day1Activation, signupToProject, timeToFirstProject };
}
