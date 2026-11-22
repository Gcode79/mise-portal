// mail-sink.mjs — a local recording sink for the app's email API.
//
// The app sends mail by POSTing to https://api.resend.com/emails.
// run.sh maps api.resend.com to 127.0.0.1 in the runner's hosts file
// and gives the app a locally generated CA certificate to trust, so
// those requests land HERE instead of leaving the runner. Every
// attempt is recorded as one JSON line — timestamp, recipient,
// subject — and answered with a plausible success body so the app's
// own success path runs. The Authorization header and the message
// body are never recorded or logged.
//
// This is what lets the verification OBSERVE notification attempts
// (in particular: that a boundary-rejected requestRevision attempts
// none, and a legitimate one attempts the studio email) instead of
// merely preventing delivery.
import { createServer } from 'node:https';
import { readFileSync, appendFileSync } from 'node:fs';

const key = readFileSync(process.env.SINK_KEY);
const cert = readFileSync(process.env.SINK_CERT);
const logPath = process.env.MAIL_SINK_LOG;

createServer({ key, cert }, (req, res) => {
	let raw = '';
	req.on('data', (c) => (raw += c));
	req.on('end', () => {
		let to = null;
		let subject = null;
		try {
			const body = JSON.parse(raw);
			to = body.to ?? null;
			subject = body.subject ?? null;
		} catch {
			/* non-JSON body: record the attempt with null fields */
		}
		appendFileSync(logPath, JSON.stringify({ ts: new Date().toISOString(), method: req.method, url: req.url, to, subject }) + '\n');
		res.writeHead(200, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify({ id: 'sink-recorded' }));
	});
}).listen(443, '127.0.0.1', () => console.log('mail sink listening on 127.0.0.1:443'));
