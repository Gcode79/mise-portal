import { errorText } from './log.js';
// src/lib/intake.js — Client intake questionnaires, v1.
//
// One questionnaire per project. The studio defines questions (text /
// textarea / select); the client answers them in the portal. Submissions
// go through the submit_intake_answers() RPC, which validates and replaces
// the respondent's answers atomically (fail-closed on archived projects).
//
// validateIntakeAnswers() is the pure, unit-tested validator used for
// friendly field errors before the RPC call. The RPC re-validates in SQL
// as the authority — the two implement the same rules (required answers,
// select-option membership); if they ever disagree, the RPC wins.

export const QUESTION_TEXT = 'text';
export const QUESTION_TEXTAREA = 'textarea';
export const QUESTION_SELECT = 'select';
export const QUESTION_TYPES = [QUESTION_TEXT, QUESTION_TEXTAREA, QUESTION_SELECT];

const MAX_QUESTION_LENGTH = 500;
export const MAX_ANSWER_LENGTH = 5000;
const MAX_OPTIONS = 20;
const MIN_OPTIONS = 2;

/**
 * Parse a comma-separated options string into a clean array.
 * Returns { options } or { error }.
 * @param {any} raw
 * @param {string} questionType
 */
export function parseOptions(raw, questionType) {
	if (questionType !== QUESTION_SELECT) return { options: [] };
	const options = String(raw ?? '')
		.split(',')
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
	const unique = [...new Set(options)];
	if (unique.length < MIN_OPTIONS) {
		return { error: `Choice questions need at least ${MIN_OPTIONS} options.` };
	}
	if (unique.length > MAX_OPTIONS) {
		return { error: `Choice questions allow at most ${MAX_OPTIONS} options.` };
	}
	if (unique.some((o) => o.length > 120)) {
		return { error: 'Each option must be 120 characters or fewer.' };
	}
	return { options: unique };
}

/**
 * Validate a submission: questions[] rows, answers = { questionId: text }.
 * Returns an array of human-readable error strings (empty = valid).
 * Pure — no database, fully unit-tested.
 * @param {Array<{ id: string, is_required?: boolean, question_text?: string, question_type?: string, options?: string[] }>} questions
 * @param {Record<string, any>} answers
 */
export function validateIntakeAnswers(questions, answers) {
	const errors = [];
	const map = answers && typeof answers === 'object' ? answers : {};
	for (const q of questions || []) {
		const raw = map[q.id];
		const answer = typeof raw === 'string' ? raw.trim() : '';
		if (q.is_required && !answer) {
			errors.push(`"${truncate(q.question_text, 80)}" is required.`);
			continue;
		}
		if (answer && answer.length > MAX_ANSWER_LENGTH) {
			errors.push(`"${truncate(q.question_text, 80)}" is too long (max ${MAX_ANSWER_LENGTH} characters).`);
			continue;
		}
		if (q.question_type === QUESTION_SELECT && answer) {
			const options = Array.isArray(q.options) ? q.options : [];
			if (!options.includes(answer)) {
				errors.push(`"${truncate(q.question_text, 80)}" must be one of the offered choices.`);
			}
		}
	}
	return errors;
}

/**
 * @param {any} s
 * @param {number} n
 */
function truncate(s, n) {
	const t = String(s ?? '');
	return t.length > n ? t.slice(0, n) + '…' : t;
}

/** Next position for a new question on the project.
 * @param {any} admin
 * @param {string} projectId
 */
async function nextPosition(admin, projectId) {
	const { data } = await admin
		.from('intake_questions')
		.select('position')
		.eq('project_id', projectId)
		.order('position', { ascending: false })
		.limit(1)
		.maybeSingle();
	return (data?.position ?? -1) + 1;
}

/** Studio: add a question to the project's intake form.
 * @param {any} admin
 * @param {{ projectId: string, agencyId: string, text: string, type: string, optionsRaw: any, isRequired: boolean }} params
 */
export async function addIntakeQuestion(
	admin,
	{ projectId, agencyId, text, type, optionsRaw, isRequired }
) {
	const questionText = String(text ?? '').trim();
	if (!questionText) throw new Error('Enter the question text.');
	if (questionText.length > MAX_QUESTION_LENGTH) {
		throw new Error(`Question text must be ${MAX_QUESTION_LENGTH} characters or fewer.`);
	}
	if (!QUESTION_TYPES.includes(type)) throw new Error('Unknown question type.');
	const { options, error: optionsError } = parseOptions(optionsRaw, type);
	if (optionsError) throw new Error(optionsError);

	const { data: project } = await admin
		.from('projects')
		.select('id, is_archived')
		.eq('id', projectId)
		.maybeSingle();
	if (!project) throw new Error('Project not found.');
	if (project.is_archived) throw new Error('Project is archived.');

	const { data, error } = await admin
		.from('intake_questions')
		.insert({
			project_id: projectId,
			agency_id: agencyId,
			question_text: questionText,
			question_type: type,
			options,
			is_required: isRequired !== false,
			position: await nextPosition(admin, projectId)
		})
		.select('id')
		.single();
	if (error) { console.error('Could not add question:', errorText(error)); throw new Error('Could not add question.'); }

	await logProjectActivity(admin, {
		projectId,
		actorId: agencyId,
		action: 'intake_question_added',
		details: { question_id: data.id, question_type: type }
	});
	return data;
}

/** Studio: delete a question (its answers go with it via cascade).
 * @param {any} admin
 * @param {{ questionId: string, projectId: string, actorId: string }} params
 */
export async function deleteIntakeQuestion(admin, { questionId, projectId, actorId }) {
	const { data: project } = await admin
		.from('projects')
		.select('id, is_archived')
		.eq('id', projectId)
		.maybeSingle();
	if (!project) throw new Error('Project not found.');
	if (project.is_archived) throw new Error('Project is archived.');

	const { data, error } = await admin
		.from('intake_questions')
		.delete()
		.eq('id', questionId)
		.eq('project_id', projectId)
		.select('id')
		.maybeSingle();
	if (error) { console.error('Could not delete question:', errorText(error)); throw new Error('Could not delete question.'); }
	if (!data) throw new Error('Question not found.');

	await logProjectActivity(admin, {
		projectId,
		actorId,
		action: 'intake_question_deleted',
		details: { question_id: questionId }
	});
	return data;
}

/** Questions for a project, in form order.
 * @param {any} admin
 * @param {string} projectId
 */
export async function listIntakeQuestions(admin, projectId) {
	const { data, error } = await admin
		.from('intake_questions')
		.select('id, question_text, question_type, options, is_required, position, created_at')
		.eq('project_id', projectId)
		.order('position', { ascending: true })
		.order('created_at', { ascending: true });
	if (error) { console.error('Could not load questions:', errorText(error)); throw new Error('Could not load questions.'); }
	return data || [];
}

/**
 * Answers grouped by respondent: [{ respondent_email, submitted_at, answers:
 * [{ question_id, question_text, answer_text }] }]. Studio-only view.
 * @param {any} admin
 * @param {string} projectId
 */
export async function listIntakeResponses(admin, projectId) {
	const questions = await listIntakeQuestions(admin, projectId);
	const { data, error } = await admin
		.from('intake_answers')
		.select('question_id, respondent_email, answer_text, updated_at')
		.eq('project_id', projectId)
		.order('updated_at', { ascending: false });
	if (error) { console.error('Could not load responses:', errorText(error)); throw new Error('Could not load responses.'); }
	const byEmail = new Map();
	for (const a of data || []) {
		if (!byEmail.has(a.respondent_email)) {
			byEmail.set(a.respondent_email, {
				respondent_email: a.respondent_email,
				submitted_at: a.updated_at,
				answers: []
			});
		}
		const q = questions.find(/** @param {{ id: string, question_text?: string }} qq */ (qq) => qq.id === a.question_id);
		byEmail.get(a.respondent_email).answers.push({
			question_id: a.question_id,
			question_text: q?.question_text ?? '(removed question)',
			answer_text: a.answer_text
		});
	}
	return [...byEmail.values()];
}

/** The respondent's current answers as { questionId: answer_text }.
 * @param {any} admin
 * @param {string} projectId
 * @param {string} respondentEmail
 */
export async function getRespondentAnswers(admin, projectId, respondentEmail) {
	const { data, error } = await admin
		.from('intake_answers')
		.select('question_id, answer_text')
		.eq('project_id', projectId)
		.eq('respondent_email', respondentEmail);
	if (error) { console.error('Could not load answers:', errorText(error)); throw new Error('Could not load answers.'); }
	/** @type {Record<string, any>} */
	const map = {};
	for (const a of data || []) map[a.question_id] = a.answer_text;
	return map;
}

/**
 * Client: submit the whole form atomically via the RPC. Pre-validates in JS
 * for friendly errors; the RPC re-validates as the authority and replaces
 * the respondent's answers in one transaction.
 * @param {any} admin
 * @param {{ projectId: string, respondentEmail: string, answers: Record<string, any>, actorId: string }} params
 */
export async function submitIntakeAnswers(admin, { projectId, respondentEmail, answers, actorId }) {
	const questions = await listIntakeQuestions(admin, projectId);
	const errors = validateIntakeAnswers(questions, answers);
	if (errors.length > 0) throw new Error(errors[0]);

	const { error } = await admin.rpc('submit_intake_answers', {
		p_project_id: projectId,
		p_respondent_email: respondentEmail,
		p_answers: answers && typeof answers === 'object' ? answers : {}
	});
	if (error) throw new Error(friendlyRpcError(error.message));

	await logProjectActivity(admin, {
		projectId,
		actorId,
		action: 'intake_submitted',
		details: { respondent_email: respondentEmail, question_count: questions.length }
	});
	return { questionCount: questions.length };
}

/** Strip the Postgres "raise exception" wrapping into a readable message.
 * @param {any} message
 */
function friendlyRpcError(message) {
	const m = String(message || '').match(/Project[^.]*\.|Question[^.]*\.|Answers[^.]*\.|Respondent[^.]*\.|Unknown question\./);
	return m ? m[0] : 'Could not submit answers.';
}

/**
 * @param {any} admin
 * @param {{ projectId: string, action: string, details: any, actorId?: string }} params
 */
async function logProjectActivity(admin, { projectId, action, details }) {
	try {
		// Build a human-readable description from the action and details,
		// matching the project_activities schema (project_id, action_type,
		// description). The old code wrote to a non-existent 'project_activity'
		// table with wrong column names, silently losing the audit trail.
		const detailStr = details && typeof details === 'object'
			? Object.entries(details).map(([k, v]) => `${k}: ${v}`).join(', ')
			: String(details ?? '');
		await admin.from('project_activities').insert({
			project_id: projectId,
			action_type: action,
			description: detailStr ? `${action} — ${detailStr}` : action
		});
	} catch (err) {
		console.error('intake activity log failed:', errorText(err));
	}
}
