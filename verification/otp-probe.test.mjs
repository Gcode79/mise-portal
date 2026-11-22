// otp-probe.test.mjs — synthetic end-to-end tests of otp-probe.mjs
// against stub HTTP servers (a fake Mailpit and a fake app login
// endpoint on 127.0.0.1). No Supabase stack, no real mail. Covers:
//   A. a failed mailbox baseline prevents the OTP request entirely
//      (the app stub must record ZERO requests) and exits nonzero;
//   B. a successful observation: the app answers with a failure
//      envelope, a correlated message arrives, the probe exits 0;
//   C. a transport failure on the OTP request itself is an
//      execution failure (nonzero exit).
// Run: node verification/otp-probe.test.mjs
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const probePath = join(here, 'otp-probe.mjs');

const checks = [];
const check = (name, pass, detail) => {
	checks.push({ name, pass });
	console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

function listen(server) {
	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}
function runProbe(env) {
	return new Promise((resolve) => {
		execFile(process.execPath, [probePath], { env: { ...process.env, ...env }, timeout: 30000 }, (err, stdout) => {
			resolve({ code: err ? (err.code ?? 1) : 0, out: stdout.toString() });
		});
	});
}

// Stub Mailpit: mutable message list; detail behavior is selectable:
// 'code' (a detail carrying a code), 'nocode' (a valid detail with no
// code in it), 'destroy' (connection dropped — transport), 'http500',
// 'schema' (an array body, not a message detail).
function stubMailpit(state, detailBehavior = 'code') {
	return createServer((req, res) => {
		if (req.url.startsWith('/api/v1/messages')) {
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ messages: state.messages }));
		} else if (req.url.startsWith('/api/v1/message/')) {
			if (detailBehavior === 'destroy') return res.socket.destroy();
			if (detailBehavior === 'http500') {
				res.writeHead(500);
				return res.end('stub detail failure');
			}
			res.writeHead(200, { 'Content-Type': 'application/json' });
			if (detailBehavior === 'schema') return res.end(JSON.stringify([]));
			if (detailBehavior === 'nocode') return res.end(JSON.stringify({ Text: 'Your receipt is ready', HTML: '' }));
			res.end(JSON.stringify({ Text: 'Your code is 482916', HTML: '' }));
		} else {
			res.writeHead(404);
			res.end();
		}
	});
}
// Stub app: counts login POSTs, answers a failure envelope, and (in
// case B) delivers a message into the stub Mailpit on request.
function stubApp(state, mailState) {
	return createServer((req, res) => {
		if (req.method === 'POST' && req.url.startsWith('/login')) {
			state.hits++;
			if (mailState) {
				mailState.messages.push({
					ID: 'msg-correlated-1',
					To: [{ Address: 'studio@verify.test' }],
					Subject: 'Your sign-in code'
				});
			}
			const data = JSON.stringify([{ error: 1 }, 'No account found for this email.']);
			res.writeHead(400, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ type: 'failure', status: 400, data }));
		} else {
			res.writeHead(404);
			res.end();
		}
	});
}

// A free-but-closed port for unreachable endpoints: bind, record,
// release — afterwards nothing listens there.
const tmpServer = createServer();
const closedPort = await listen(tmpServer);
await new Promise((r) => tmpServer.close(r));

// Case A — baseline down: no OTP request may be made.
{
	const appState = { hits: 0 };
	const app = stubApp(appState, null);
	const appPort = await listen(app);
	const r = await runProbe({
		APP_URL: `http://127.0.0.1:${appPort}`,
		MAILPIT_URL: `http://127.0.0.1:${closedPort}`
	});
	check('failed mailbox baseline exits nonzero', r.code !== 0, `exit ${r.code}`);
	check('failed mailbox baseline prevents the OTP request (app received 0 requests)', appState.hits === 0, `hits ${appState.hits}`);
	check('baseline failure is reported as classified', r.out.includes('mailbox baseline failed [list/transport]'));
	app.close();
}

// Case B — observation succeeds: envelope failure + correlated mail.
{
	const mailState = { messages: [] };
	const mail = stubMailpit(mailState);
	const mailPort = await listen(mail);
	const appState = { hits: 0 };
	const app = stubApp(appState, mailState);
	const appPort = await listen(app);
	const r = await runProbe({
		APP_URL: `http://127.0.0.1:${appPort}`,
		MAILPIT_URL: `http://127.0.0.1:${mailPort}`
	});
	check('completed observation exits 0', r.code === 0, `exit ${r.code}`);
	check('app failure envelope is observed', r.out.includes('envelope type failure'));
	check('correlated message is reported by ID', r.out.includes('correlated message id msg-correlated-1'));
	check('code presence is reported as a boolean', r.out.includes('6-digit code present: true'));
	app.close();
	mail.close();
}

// Case C — OTP request transport failure is an execution failure.
{
	const mailState = { messages: [] };
	const mail = stubMailpit(mailState);
	const mailPort = await listen(mail);
	const r = await runProbe({
		APP_URL: `http://127.0.0.1:${closedPort}`,
		MAILPIT_URL: `http://127.0.0.1:${mailPort}`
	});
	check('request transport failure exits nonzero', r.code !== 0, `exit ${r.code}`);
	check('request transport failure is reported as an execution failure', r.out.includes('EXECUTION failure'));
	mail.close();
}


// Cases D–F — the correlated message is observed but its detail
// fetch fails: partial observation, code presence unknown, the
// classification retained, exit 3.
for (const [behavior, kind] of [['destroy', 'transport'], ['http500', 'http'], ['schema', 'schema']]) {
	const mailState = { messages: [] };
	const mail = stubMailpit(mailState, behavior);
	const mailPort = await listen(mail);
	const appState = { hits: 0 };
	const app = stubApp(appState, mailState);
	const appPort = await listen(app);
	const r = await runProbe({
		APP_URL: `http://127.0.0.1:${appPort}`,
		MAILPIT_URL: `http://127.0.0.1:${mailPort}`
	});
	check(`detail ${kind} failure: exit 3 (execution failure)`, r.code === 3, `exit ${r.code}`);
	check(`detail ${kind} failure: correlated message reported as observed`, r.out.includes('correlated message observed'));
	check(`detail ${kind} failure: content observation reported partial, code presence unknown`,
		r.out.includes('content observation partial') && r.out.includes('6-digit code presence unknown'));
	check(`detail ${kind} failure: classification retained [detail/${kind}]`, r.out.includes(`[detail/${kind}]`));
	app.close();
	mail.close();
}

// Case G — a valid message WITHOUT a code is a completed observation
// (code present: false), not an execution failure.
{
	const mailState = { messages: [] };
	const mail = stubMailpit(mailState, 'nocode');
	const mailPort = await listen(mail);
	const appState = { hits: 0 };
	const app = stubApp(appState, mailState);
	const appPort = await listen(app);
	const r = await runProbe({
		APP_URL: `http://127.0.0.1:${appPort}`,
		MAILPIT_URL: `http://127.0.0.1:${mailPort}`
	});
	check('valid message without a code: exit 0 (completed observation)', r.code === 0, `exit ${r.code}`);
	check('valid message without a code: code present reported false', r.out.includes('6-digit code present: false'));
	app.close();
	mail.close();
}

const passed = checks.filter((c) => c.pass).length;
console.log(`\n${passed}/${checks.length} probe checks passed`);
process.exit(passed === checks.length ? 0 : 1);
