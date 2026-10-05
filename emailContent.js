// src/lib/emailContent.js
//
// PURE email content builders. Zero imports — no SvelteKit, no env access —
// so they run in plain node for unit tests. The server wrapper in
// ./email.js injects the environment-derived base URL; tests pass it
// explicitly.
//
/** @param {{ project: any, agency: any, invoice: any, milestoneTitle?: string | null, releasableCount?: number | null, retainerLabel?: string | null, baseUrl: string }} args */
export function buildInvoiceEmail({ project, agency, invoice, milestoneTitle = null, releasableCount = null, retainerLabel = null, baseUrl }) {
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
			(retainerLabel ? `${retainerLabel}\n` : '') +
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

/**
 * Dunning ladder emails. Pure — zero imports, unit tested.
 *
 * Four escalating touches for an overdue invoice:
 *   stage 0 — friendly nudge
 *   stage 1 — firm notice, warns the 5% late fee lands in 3 days
 *   stage 2 — late fee just applied, states the new total
 *   stage 3 — final notice before the studio pursues directly
 *
 * White-labeling mirrors buildInvoiceEmail: the toggle only takes effect on
 * the White-Label plan. The late-fee percentage is passed in so copy and math
 * can never drift apart.
 *
 * @param {{ stage: number, project: any, agency: any, invoice: any, milestoneTitle?: string | null, releasableCount?: number | null, baseUrl: string, lateFeeBps?: number }} args
 */
export function buildDunningEmail({
	stage,
	project,
	agency,
	invoice,
	milestoneTitle = null,
	releasableCount = null,
	baseUrl,
	lateFeeBps = 500
}) {
	const studioName = agency?.studio_name || 'Your studio';
	const whiteLabel = agency?.hide_mise_branding === true && agency?.plan === 'whitelabel';
	const amount = (invoice.amount_cents / 100).toFixed(2);
	const due = invoice.due_at
		? new Date(invoice.due_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
		: 'recently';
	const invoiceLabel = milestoneTitle ? `"${milestoneTitle}" ($${amount})` : `$${amount}`;
	const payLine =
		`You can review and pay securely through your client portal:\n` +
		`${baseUrl}/project/${project.id}?tab=invoices\n\n`;
	const unlockLine =
		typeof releasableCount === 'number' && releasableCount > 0
			? `Once your payment is complete, your locked files will be released to you automatically.\n\n`
			: '';
	const signoff = `Thank you,\n${studioName}` + (whiteLabel ? '' : '\nPowered by Mise');
	const feePct = (lateFeeBps / 100).toFixed(lateFeeBps % 100 === 0 ? 0 : 1);

	let subject;
	let body;
	if (stage === 0) {
		subject = `${studioName} — friendly reminder: invoice for ${project.project_name} was due ${due}`;
		body =
			`Hello,\n\nJust a heads-up that your invoice for ${project.project_name} was due ${due}.\n\n` +
			`Amount due: ${invoiceLabel}\n\n` +
			payLine +
			unlockLine +
			signoff;
	} else if (stage === 1) {
		subject = `${studioName} — second notice: invoice for ${project.project_name} is overdue`;
		body =
			`Hello,\n\nThis is a second notice that your invoice for ${project.project_name} (${invoiceLabel}) was due ${due} and remains unpaid.\n\n` +
			`Please settle the balance within 3 days. After that, a ${feePct}% late fee will be added to the invoice automatically.\n\n` +
			`Amount due: $${amount}\n\n` +
			payLine +
			unlockLine +
			signoff;
	} else if (stage === 2) {
		const fee = (invoice.late_fee_cents / 100).toFixed(2);
		const subtotal = ((invoice.amount_cents - invoice.late_fee_cents) / 100).toFixed(2);
		subject = `${studioName} — late fee applied to your overdue invoice`;
		body =
			`Hello,\n\nYour invoice for ${project.project_name} (${milestoneTitle ? `"${milestoneTitle}" ` : ''}due ${due}) is now 6+ days overdue, so a ${feePct}% late fee has been applied as previously notified.\n\n` +
			`Subtotal: $${subtotal}\nLate fee (${feePct}%): $${fee}\nNew total due: $${amount}\n\n` +
			payLine +
			unlockLine +
			signoff;
	} else {
		subject = `${studioName} — final notice for overdue invoice`;
		body =
			`Hello,\n\nThis is the final notice for your overdue invoice for ${project.project_name} (${invoiceLabel}, due ${due}).\n\n` +
			`If the balance of $${amount} is not settled within 3 days, ${studioName} will pursue collection directly and no further reminders will be sent from this system.\n\n` +
			payLine +
			signoff;
	}
	return { subject, body, fromName: whiteLabel ? studioName : 'Mise Portal', whiteLabel };
}
