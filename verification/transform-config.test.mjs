// transform-config.test.mjs — static wiring tests for the
// transform configuration correction. Runtime behavior of the
// corrected stack is NOT RUN in this package (no stack startup);
// these tests pin the wiring that the pinned CLI's own source
// says is required:
//
//   - the config key is [storage.image_transformation] enabled
//     (CLI 3.2.0, packages/config/src/storage.ts — the key's
//     decoding default is FALSE; an absent section disables
//     image transformation, which is the state attempt 5 ran in);
//   - with the key enabled, the CLI composes the imgproxy
//     service in, and Storage receives IMGPROXY_URL +
//     IMAGE_TRANSFORMATION_ENABLED (packages/stack composition
//     + services/Storage.ts);
//   - run.sh must not exclude imgproxy from the stack it starts;
//   - the preview fixture image and the byte/hash assertion the
//     correction exists to satisfy are untouched.
// Run: node --test verification/transform-config.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const config = readFileSync(new URL('./supabase-config.toml', import.meta.url), 'utf8');
const runSh = readFileSync(new URL('./run.sh', import.meta.url), 'utf8');
const fixtures = readFileSync(new URL('./fixtures.mjs', import.meta.url), 'utf8');
const httpVerify = readFileSync(new URL('./http-verify.mjs', import.meta.url), 'utf8');

test('the pinned local config enables image transformation under the exact CLI key', () => {
	const section = config.slice(config.indexOf('[storage.image_transformation]'));
	assert.match(section, /^\[storage\.image_transformation\]/m);
	assert.match(section, /^enabled = true$/m);
});

test('the config records why: the pinned CLI default is disabled', () => {
	assert.match(config, /default is\s*\n?#?\s*false/);
	assert.match(config, /packages\/config\/src\/storage\.ts/);
});

test('run.sh does not exclude imgproxy from the stack it starts', () => {
	const startLine = runSh.split('\n').find((l) => l.includes('supabase start'));
	assert.ok(startLine, 'supabase start line present');
	assert.match(startLine, /supabase start -x /);
	assert.equal(startLine.includes('imgproxy'), false);
});

test('run.sh installs this config as the stack config (the wiring reaches the CLI)', () => {
	assert.match(runSh, /cp verification\/supabase-config\.toml "\$STACK\/supabase\/config\.toml"/);
});

test('the preview fixture image is unchanged (a real 1600x1200 PNG)', () => {
	assert.match(fixtures, /1600x1200/);
});

test('the preview byte/hash assertion is unweakened', () => {
	assert.match(httpVerify, /previewSha !== fx\.imageSha256/);
	assert.match(httpVerify, /preview\.buf\.length < fx\.imageBytes/);
	assert.match(httpVerify, /the approval image URL serves a downscaled preview, never the original bytes/);
});
