// template-config.test.mjs — synthetic tests for the local-stack
// magic-link template correction. No stack, no network.
//
// The path checks model the ASSEMBLED stack directory and the
// pinned CLI's resolution rule — not the verification source
// folder. Pinned rule (supabase/cli v3.2.0,
// apps/cli/src/command-internal/config-validate.ts,
// emailTemplateCandidatePath): for section "template", a relative
// content_path resolves as path.join(base, contentPath) where base
// is the start working directory (the project root, $STACK), with
// containment inside that root; start.handler.ts passes
// base: workdir. run.sh runs `supabase start` from $STACK and
// assembles $STACK/supabase/config.toml +
// $STACK/supabase/templates/magic-link.html.
//
// The render checks substitute the two placeholders GoTrue
// supplies, wrap the result in a Mailpit-shaped detail object, and
// read it back through the harness's own detail validator and the
// same 6-digit extraction the probes and waitForOtp use. The
// DEFAULT template quoted below is verbatim from the pinned
// implementation (supabase/auth v2.198.0, defaultMagicLinkMail) —
// the negative control reproducing the diagnostic observation.
// Run: node verification/template-config.test.mjs
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchMessageDetail } from './mail-poll.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const checks = [];
const check = (name, pass, detail) => {
	checks.push({ name, pass });
	console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const config = readFileSync(join(here, 'supabase-config.toml'), 'utf8');
const corrected = readFileSync(join(here, 'templates', 'magic-link.html'), 'utf8');
const runSh = readFileSync(join(here, 'run.sh'), 'utf8');

// ── Assemble the stack directory the way run.sh does ───────────────
const STACK = mkdtempSync(join(tmpdir(), 'stack-model-'));
mkdirSync(join(STACK, 'supabase', 'templates'), { recursive: true });
writeFileSync(join(STACK, 'supabase', 'config.toml'), config);
writeFileSync(join(STACK, 'supabase', 'templates', 'magic-link.html'), corrected);
check('run.sh copies the config to $STACK/supabase/config.toml',
	runSh.includes('cp verification/supabase-config.toml "$STACK/supabase/config.toml"'));
check('run.sh copies the template to $STACK/supabase/templates/magic-link.html',
	runSh.includes('cp verification/templates/magic-link.html "$STACK/supabase/templates/magic-link.html"'));

// ── Resolve content_path by the pinned CLI rule ────────────────────
check('config defines [auth.email.template.magic_link]', config.includes('[auth.email.template.magic_link]'));
const pathMatch = config.match(/content_path\s*=\s*"([^"]+)"/);
check('config declares a content_path', !!pathMatch);
const declared = pathMatch ? pathMatch[1] : '';
// emailTemplateCandidatePath (template section): absolute stays;
// relative joins the base (the start working directory = $STACK).
const resolved = isAbsolute(declared) ? declared : join(STACK, declared);
const copyDestination = join(STACK, 'supabase', 'templates', 'magic-link.html');
check('CLI resolution of content_path lands exactly on the copy destination',
	resolved === copyDestination, resolved.replace(STACK, '$STACK'));
check('the resolved path exists in the assembled stack', existsSync(resolved));
check('the resolved template renders the token ({{ .Token }})',
	existsSync(resolved) && readFileSync(resolved, 'utf8').includes('{{ .Token }}'));
check('the resolved template keeps the sign-in link ({{ .ConfirmationURL }})',
	existsSync(resolved) && readFileSync(resolved, 'utf8').includes('{{ .ConfirmationURL }}'));

// ── Rendered + read through the harness path ────────────────────────
const TOKEN = '482916';
const CONFIRMATION_URL =
	'http://127.0.0.1:5173/auth/callback?token_hash=9f2ac41bd708e3f5a1c6d2b8e4f7a0c3d5b6e8f1a2c4d6e8b0a1c3e5f7&next=/';
const render = (tpl) =>
	tpl.replaceAll('{{ .Token }}', TOKEN).replaceAll('{{ .ConfirmationURL }}', CONFIRMATION_URL);
const extract = (detail) => {
	const m = `${detail.Text || ''} ${detail.HTML || ''}`.match(/\b(\d{6})\b/);
	return m ? m[1] : null;
};
const asDetail = async (html) => {
	const fetchImpl = async () => ({
		ok: true,
		status: 200,
		json: async () => ({ Text: html.replace(/<[^>]+>/g, ' '), HTML: html })
	});
	return fetchMessageDetail('http://mailpit.invalid', 'm1', fetchImpl);
};
{
	const detail = await asDetail(render(corrected));
	check('corrected template: extractor finds the exact token', extract(detail) === TOKEN);
}
{
	const DEFAULT_MAGIC_LINK = `<h2>Your sign-in link</h2>

<p>Follow the link below to sign in. This link expires shortly and can only be used once.</p>
<p><a href="{{ .ConfirmationURL }}">Sign in</a></p>`;
	const detail = await asDetail(render(DEFAULT_MAGIC_LINK));
	check('pinned default template: extractor finds NO code (the observed result, reproduced)',
		extract(detail) === null);
	check('pinned default template: the token was supplied to the render but never printed',
		!render(DEFAULT_MAGIC_LINK).includes(TOKEN));
}

const passed = checks.filter((c) => c.pass).length;
console.log(`\n${passed}/${checks.length} template-config checks passed`);
process.exit(passed === checks.length ? 0 : 1);
