// src/lib/emailContent.js
//
// PURE email content builders. Zero imports — no SvelteKit, no env access —
// so they run in plain node for unit tests. The server wrapper in
// ./email.js injects the environment-derived base URL; tests pass it
// explicitly.
//
// @param {{ project: any, agency: any, invoice: any, milestoneTitle?: string | null, baseUrl: string }} args
export function buildInvoiceEmail({ project, agency, invoice, milestoneTitle = null, baseUrl }) {
	const studioName = agency?.studio_name || 'Your studio';
	// White-label: the toggle only takes effect on the White-Label plan —
	// enforced here, mirroring the client portal.
	const whiteLabel = agency?.hide_mise_branding === true && agency?.plan === 'whitelabel';
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const dueAt = invoice.due_at;
	return {
		subject: `${studioName} — invoice for ${project.project_name}`,
		body:
			`Hello,\n\n${studioName} has prepared your invoice for ${project.project_name}.\n\n` +
			`Amount due: $${amount}\n` +
			(milestoneTitle ? `Milestone: ${milestoneTitle}\n` : '') +
			`${dueAt ? `Due: ${new Date(dueAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}\n` : ''}\n` +
			`You can review and pay securely through your client portal:\n` +
			`${baseUrl}/project/${project.id}\n\n` +
			(milestoneTitle
				? `This invoice covers the milestone "${milestoneTitle}". Once your payment is complete, the locked files for that milestone will be released to you automatically.\n\n`
				: `Once your payment is complete, any locked files for this project that aren't assigned to a milestone will be released to you automatically.\n\n`) +
			`Thank you,\n${studioName}` +
			(whiteLabel ? '' : '\nPowered by Mise'),
		fromName: whiteLabel ? studioName : 'Mise Portal',
		whiteLabel
	};
}
