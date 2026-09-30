// tests/intake.test.mjs
//
// Intake questionnaire tests. Pure logic — no database, no network,
// no SvelteKit. Run with: npm test  (node --test tests/)
//
// Covers: option parsing and validateIntakeAnswers() (required answers,
// select-option membership, length caps). The DB half (migration 029
// tables + the atomic submit_intake_answers RPC) is verified by the deploy
// prompt's migration checks; the RPC's own validation is exercised against
// the real database by the deploy verification.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
	parseOptions,
	validateIntakeAnswers,
	QUESTION_TEXT,
	QUESTION_TEXTAREA,
	QUESTION_SELECT,
	MAX_ANSWER_LENGTH
} from '../src/lib/intake.js';

const Q_TEXT_REQ = {
	id: 'q1',
	question_text: 'What is your brand name?',
	question_type: QUESTION_TEXT,
	options: [],
	is_required: true
};
const Q_SELECT_REQ = {
	id: 'q2',
	question_text: 'Pick a vibe',
	question_type: QUESTION_SELECT,
	options: ['Bold', 'Minimal', 'Playful'],
	is_required: true
};
const Q_NOTES_OPT = {
	id: 'q3',
	question_text: 'Anything else?',
	question_type: QUESTION_TEXTAREA,
	options: [],
	is_required: false
};

describe('parseOptions', () => {
	it('parses comma-separated options, trimming and deduping', () => {
		assert.deepEqual(parseOptions('Bold, Minimal, Bold ,Playful', QUESTION_SELECT), {
			options: ['Bold', 'Minimal', 'Playful']
		});
	});

	it('rejects fewer than two options', () => {
		const { error } = parseOptions('Only one', QUESTION_SELECT);
		assert.match(error, /at least 2/);
	});

	it('rejects more than twenty options', () => {
		const { error } = parseOptions(Array.from({ length: 21 }, (_, i) => `o${i}`).join(','), QUESTION_SELECT);
		assert.match(error, /at most 20/);
	});

	it('returns an empty array for non-select types', () => {
		assert.deepEqual(parseOptions('a,b,c', QUESTION_TEXT), { options: [] });
	});
});

describe('validateIntakeAnswers', () => {
	const QUESTIONS = [Q_TEXT_REQ, Q_SELECT_REQ, Q_NOTES_OPT];

	it('accepts a complete valid submission', () => {
		const errors = validateIntakeAnswers(QUESTIONS, {
			q1: 'Acme Co',
			q2: 'Bold',
			q3: 'Ship it fast.'
		});
		assert.deepEqual(errors, []);
	});

	it('accepts a blank optional answer', () => {
		const errors = validateIntakeAnswers(QUESTIONS, { q1: 'Acme', q2: 'Minimal', q3: '   ' });
		assert.deepEqual(errors, []);
	});

	it('flags a missing required text answer', () => {
		const errors = validateIntakeAnswers(QUESTIONS, { q1: '  ', q2: 'Bold' });
		assert.equal(errors.length, 1);
		assert.match(errors[0], /brand name/i);
		assert.match(errors[0], /required/);
	});

	it('flags a missing required select answer', () => {
		const errors = validateIntakeAnswers(QUESTIONS, { q1: 'Acme' });
		assert.equal(errors.length, 1);
		assert.match(errors[0], /vibe/i);
	});

	it('rejects a select answer outside the offered options', () => {
		const errors = validateIntakeAnswers(QUESTIONS, { q1: 'Acme', q2: 'Chaotic' });
		assert.equal(errors.length, 1);
		assert.match(errors[0], /offered choices/);
	});

	it('rejects an over-long answer', () => {
		const errors = validateIntakeAnswers(QUESTIONS, {
			q1: 'x'.repeat(MAX_ANSWER_LENGTH + 1),
			q2: 'Bold'
		});
		assert.equal(errors.length, 1);
		assert.match(errors[0], /too long/);
	});

	it('collects multiple errors at once', () => {
		const errors = validateIntakeAnswers(QUESTIONS, { q2: 'Nope' });
		assert.equal(errors.length, 2);
	});

	it('handles empty question lists and null answers without throwing', () => {
		assert.deepEqual(validateIntakeAnswers([], {}), []);
		assert.deepEqual(validateIntakeAnswers(null, null), []);
	});
});
