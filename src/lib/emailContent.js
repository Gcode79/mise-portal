// src/lib/emailContent.js
//
// PURE email content builders. Zero imports — no SvelteKit, no env access —
// so they run in plain node for unit tests. The server wrapper in
// ./email.js injects the environment-derived base URL; tests pass it
// explicitly.
//
// @param {{ project: any, agency: any, invoice: any, milestoneTitle?: string | null, releasableCount?: number | null, baseUrl: string }} args
export function buildInvoiceEmail({ project, agency, invoice, milestoneTitle = null, releasableCount = null, baseUrl }) {
	const studioName = agency?.studio_name || 'Your studio';
	// White-label: the toggle only takes effect on the White-Label plan —
	// enforced here, mirroring the client portal.
	const whiteLabel = agency?.hide_mise_branding === true && agency?.plan === 'whitelabel';
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const dueAt = invoice.due_at;
	// The release promise is only made when files will actually unlock.
	// Zero locked files (or an uncountable state) gets honest copy instead of
	// the old unconditional "will be released automatically".
	const fileWord = releasableCount === 1 ? 'file' : 'files';
	const releaseLine =
		typeof releasableCount === 'number' && releasableCount > 0
			? milestoneTitle
				? `This invoice covers the milestone "${milestoneTitle}". Once your payment is complete, the ${releasableCount} locked ${fileWord} for that milestone will be released to you automatically.\n\n`
				: `Once your payment is complete, the ${releasableCount} locked ${fileWord} for this project will be released to you automatically.\n\n`
			: releasableCount === 0
				? `This invoice isn't linked to any locked files, so there's nothing waiting to unlock — your payment simply settles the balance.\n\n`
				: `Once your payment is complete, any locked files covered by this invoice will be released to you automatically.\n\n`;
	return {
		subject: `${studioName} — invoice for ${project.project_name}`,
		body:
			`Hello,\n\n${studioName} has prepared your invoice for ${project.project_name}.\n\n` +
			`Amount due: $${amount}\n` +
			(milestoneTitle ? `Milestone: ${milestoneTitle}\n` : '') +
			`${dueAt ? `Due: ${new Date(dueAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}\n` : ''}\n` +
			`You can review and pay securely through your client portal:\n` +
			`${baseUrl}/project/${project.id}?tab=invoices\n\n` +
			releaseLine +
			`Thank you,\n${studioName}` +
			(whiteLabel ? '' : '\nPowered by Mise'),
		fromName: whiteLabel ? studioName : 'Mise Portal',
		whiteLabel
	};
}
