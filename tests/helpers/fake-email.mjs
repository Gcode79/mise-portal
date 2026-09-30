// tests/helpers/fake-email.mjs
//
// Test double for $lib/email.js. sendEmail() records into
// globalThis.__sentEmails (reset per test) instead of calling Resend.

export function portalBaseUrl() {
	return 'https://test.example';
}

export async function sendEmail(to, subject, text, fromName, replyTo) {
	globalThis.__sentEmails.push({ to, subject, text, fromName, replyTo });
}

export function buildInvoiceEmail() {
	return { subject: 'test subject', body: 'test body', fromName: 'Test' };
}

export async function sendInvoiceEmail() {}
