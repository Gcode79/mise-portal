// src/lib/contractPdf.js
//
// Edge-safe PDF generation for executed contracts.
// Uses pdf-lib (pure JavaScript, no Node APIs) — safe in Cloudflare Workers V8 isolate.
// Generates: executed contract PDF with signature stamped + Certificate of Completion appended.

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/**
 * Generate the executed contract PDF with signature and certificate.
 * @param {any} contract - Contract record with title, body, signer info, signature_image
 * @param {Array<any>} events - Chronological signature audit events
 * @returns {Promise<Uint8Array>} PDF bytes
 */
export async function generateExecutedPdf(contract, events) {
	const pdfDoc = await PDFDocument.create();
	const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
	const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

	const MARGIN = 50;
	const PAGE_WIDTH = 612; // Letter
	const PAGE_HEIGHT = 792;
	const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

	let page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
	let y = PAGE_HEIGHT - MARGIN;

	/**
	 * Add a new page if needed, returns updated y.
	 * @param {number} needed - vertical space needed
	 */
	function ensureSpace(needed) {
		if (y - needed < MARGIN) {
			page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
			y = PAGE_HEIGHT - MARGIN;
		}
	}

	/**
	 * Draw wrapped text.
	 * @param {string} text
	 * @param {{ font?: any, size?: number, color?: any, gap?: number }} [opts]
	 */
	function drawText(text, { font = helvetica, size = 11, color = rgb(0, 0, 0), gap = 4 } = {}) {
		const lines = wrapText(text, font, size, CONTENT_WIDTH);
		for (const line of lines) {
			ensureSpace(size + gap);
			page.drawText(line, { x: MARGIN, y: y - size, font, size, color });
			y -= size + gap;
		}
		return y;
	}

	/**
	 * Word-wrap text to fit width.
	 * @param {string} text
	 * @param {any} font
	 * @param {number} size
	 * @param {number} maxWidth
	 */
	function wrapText(text, font, size, maxWidth) {
		const words = String(text ?? '').split(/\s+/);
		const lines = [];
		let current = '';
		for (const word of words) {
			const test = current ? `${current} ${word}` : word;
			if (font.widthOfTextAtSize(test, size) > maxWidth && current) {
				lines.push(current);
				current = word;
			} else {
				current = test;
			}
		}
		if (current) lines.push(current);
		return lines.length ? lines : [''];
	}

	// === EXECUTED CONTRACT ===
	drawText(contract.title, { font: helveticaBold, size: 20, gap: 12 });
	y -= 8;

	// Contract body (may be long — paginates automatically)
	const bodyParagraphs = String(contract.body ?? '').split(/\n\n+/);
	for (const para of bodyParagraphs) {
		if (para.trim()) {
			drawText(para.trim(), { size: 11, gap: 6 });
			y -= 6;
		}
	}

	y -= 16;
	ensureSpace(120);

	// === SIGNATURE BLOCK ===
	drawText('Signed', { font: helveticaBold, size: 14, gap: 8 });

	// Embed signature image if present (PNG data URL)
	if (contract.signature_image && String(contract.signature_image).startsWith('data:image/png;base64,')) {
		try {
			const base64 = String(contract.signature_image).split(',')[1];
			const pngBytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
			const pngImage = await pdfDoc.embedPng(pngBytes);
			const sigWidth = 200;
			const sigHeight = (pngImage.height / pngImage.width) * sigWidth;
			ensureSpace(sigHeight + 10);
			page.drawImage(pngImage, {
				x: MARGIN,
				y: y - sigHeight,
				width: sigWidth,
				height: sigHeight
			});
			y -= sigHeight + 8;
		} catch {
			// If image embed fails, fall back to typed name only
		}
	}

	drawText(`Signed by: ${contract.signer_name}`, { size: 11 });
	drawText(`Email: ${contract.signer_email}`, { size: 11 });
	if (contract.signed_at) {
		drawText(`Date: ${new Date(contract.signed_at).toLocaleString('en-US')}`, { size: 11 });
	}
	if (contract.signature_hash) {
		drawText(`Document hash: ${contract.signature_hash.slice(0, 32)}…`, { size: 9, color: rgb(0.4, 0.4, 0.4) });
	}

	// === CERTIFICATE OF COMPLETION (new page) ===
	page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
	y = PAGE_HEIGHT - MARGIN;

	drawText('Certificate of Completion', { font: helveticaBold, size: 20, gap: 12 });
	drawText('Electronic signature audit trail', { size: 11, color: rgb(0.4, 0.4, 0.4), gap: 8 });
	y -= 12;

	drawText('Event History', { font: helveticaBold, size: 14, gap: 8 });

	for (const ev of events) {
		ensureSpace(60);

		drawText('Signature recorded', { font: helveticaBold, size: 11, gap: 2 });
		if (ev.consent_timestamp) drawText(`  At: ${new Date(ev.consent_timestamp).toLocaleString('en-US')}`, { size: 10, gap: 2 });
		drawText('  Electronic consent recorded', { size: 10, gap: 2 });
		if (ev.ip_address) drawText(`  IP: ${ev.ip_address}`, { size: 10, gap: 2 });
		if (ev.document_hash) drawText(`  Document hash: ${ev.document_hash.slice(0, 32)}…`, { size: 10, gap: 2 });
		y -= 8;
	}

	y -= 12;
	drawText(`Generated: ${new Date().toLocaleString('en-US')}`, { size: 9, color: rgb(0.4, 0.4, 0.4) });
	drawText('This certificate is a tamper-evident record of the electronic signing process.', {
		size: 9, color: rgb(0.4, 0.4, 0.4)
	});

	return await pdfDoc.save();
}
