<!-- Certificate of Completion — printable -->
<svelte:head>
	<title>Certificate of Completion — {data.contract.title}</title>
</svelte:head>

<script>
	import StatusPill from '$lib/components/StatusPill.svelte';
	/** @type {{ data: any }} */
	let { data } = $props();

	/** @param {string} iso */
	function fmtDate(iso) {
		if (!iso) return '—';
		return new Date(iso).toLocaleString('en-US', {
			month: 'long', day: 'numeric', year: 'numeric',
			hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
		});
	}

</script>

{#if data.uiMirror}
	<nav class="cert-nav no-print">
		<a href="/project/{data.contract.project_id}" class="cert-back">← Back to project</a>
	</nav>
{/if}

<main class="cert" class:mirror-on={data.uiMirror}>
	<header class="cert-header">
		<h1>Certificate of Completion</h1>
		<p class="cert-sub">Electronic signature audit trail</p>
	</header>

	<section class="cert-doc" aria-label="Document details">
		<h2>Document</h2>
		<dl>
			<div><dt>Title</dt><dd>{data.contract.title}</dd></div>
			<div><dt>Status</dt><dd>{#if data.uiMirror}<span class="pill-screen"><StatusPill variant="paid" label="Signed" /></span><span class="pill-print pill pill-success">Signed</span>{:else}<span class="pill pill-success">Signed</span>{/if}</dd></div>
			<div><dt>Signed by</dt><dd>{data.contract.signer_name} ({data.contract.signer_email})</dd></div>
			<div><dt>Signed at</dt><dd>{fmtDate(data.contract.signed_at)}</dd></div>
			<div><dt>Document hash</dt><dd><code>{data.contract.signature_hash}</code></dd></div>
			<div><dt>Integrity</dt><dd>
				{#if data.verification}
					{#if data.uiMirror}<span class="pill-screen"><StatusPill variant="paid" label="Verified — document unmodified since signing" /></span><span class="pill-print pill pill-success">Verified — document unmodified since signing</span>{:else}<span class="pill pill-success">Verified — document unmodified since signing</span>{/if}
				{:else}
					{#if data.uiMirror}<span class="pill-screen"><StatusPill variant="overdue" label="Verification failed" /></span><span class="pill-print pill pill-error">Verification failed</span>{:else}<span class="pill pill-error">Verification failed</span>{/if}
				{/if}
			</dd></div>
		</dl>
	</section>

	{#if data.contract.signature_image}
		<section class="cert-sig" aria-label="Signature">
			<h2>Signature</h2>
			<img src={data.contract.signature_image} alt="Signer signature" class="sig-img" />
		</section>
	{/if}

	<section class="cert-events" aria-label="Event history">
		<h2>Event history</h2>
		<ol class="event-list">
			{#each data.events as ev (ev.id)}
				<li class="event">
					<div class="event-main">
						<strong>Signature recorded</strong>
					</div>
					<div class="event-meta">
						<span>{fmtDate(ev.consent_timestamp)}</span>
						<span>· Electronic consent recorded</span>
						{#if ev.ip_address}<span>· IP {ev.ip_address}</span>{/if}
						{#if ev.document_hash}<span>· Hash <code>{ev.document_hash.slice(0, 16)}…</code></span>{/if}
					</div>
				</li>
			{/each}
		</ol>
	</section>

	<footer class="cert-footer">
		<p>Generated {fmtDate(data.generatedAt)}</p>
		<p class="muted">This certificate is a tamper-evident record of the electronic signing process.</p>
		<div class="no-print cert-actions">
			<a href="/project/{data.contract.project_id}/certificate/{data.contract.id}/pdf" class="btn-dark">Download executed PDF</a>
			<button type="button" class="btn-ghost" onclick={() => window.print()}>Print / Save as PDF</button>
		</div>
	</footer>
</main>

<style>
	.cert {
		max-width: 720px;
		margin: 2rem auto;
		padding: 2rem;
		font-family: var(--font-sans);
		color: var(--ink);
		background: var(--bg);
	}
	.cert-header { text-align: center; margin-bottom: 2rem; border-bottom: 2px solid var(--border); padding-bottom: 1.5rem; }
	.cert-header h1 { font-size: var(--text-2xl); font-weight: 700; margin: 0 0 0.25rem; }
	.cert-sub { color: var(--ink-3); margin: 0; }
	.cert-doc, .cert-sig, .cert-events { margin-bottom: 2rem; }
	.cert-doc h2, .cert-sig h2, .cert-events h2 { font-size: var(--text-lg); font-weight: 600; margin: 0 0 1rem; }
	.cert-doc dl { display: grid; gap: 0.75rem; margin: 0; }
	.cert-doc dl > div { display: grid; grid-template-columns: 140px 1fr; gap: 1rem; }
	.cert-doc dt { font-weight: 600; color: var(--ink-3); font-size: var(--text-sm); }
	.cert-doc dd { margin: 0; font-size: var(--text-sm); }
	.cert-doc code { font-family: var(--font-mono); font-size: var(--text-xs); word-break: break-all; }
	.sig-img { max-width: 300px; border: 1px solid var(--border); border-radius: var(--radius-card); background: #fff; }
	.event-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 1rem; }
	.event { border-left: 3px solid var(--accent); padding-left: 1rem; }
	.event-main { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
	.event-meta { font-size: var(--text-sm); color: var(--ink-3); margin-top: 0.25rem; }
	.cert-footer { border-top: 1px solid var(--border); padding-top: 1.5rem; text-align: center; }
	.cert-footer .muted { color: var(--ink-3); font-size: var(--text-sm); }
	/* C1 (ui_mirror): the certificate presents as the product's paper —
	   the same surface/border/radius card language as the mirror cards,
	   with a way back to the project. The print block at the END of this
	   stylesheet restores the legacy paper exactly (see below). */
	.cert.mirror-on {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		box-shadow: var(--highlight-inset);
		padding: 2.5rem;
	}
	.cert-nav { max-width: 720px; margin: 1.5rem auto 0; padding: 0 2rem; }
	.btn-dark { padding: 0.5rem 1.25rem; background: var(--accent); color: #06121f; font-weight: 600; border-radius: var(--radius-control); border: none; cursor: pointer; font-size: var(--text-md); font-family: inherit; white-space: nowrap; text-decoration: none; display: inline-block; }
	.btn-ghost { padding: 0.5rem 1.5rem; border: 1px solid var(--border-2); border-radius: var(--radius-control); color: var(--ink-2); font-weight: 500; background: transparent; cursor: pointer; font-family: inherit; }
	.cert-back { color: var(--ink-3); text-decoration: none; font-size: var(--text-sm); font-family: var(--font-sans); }
	.cert-back:hover { color: var(--ink); }
	/* The print twin of each mirror pill: hidden on screen, shown in
	   print so the paper document renders the legacy pills. */
	.cert .pill-print { display: none; }

	/* Print: the legacy document, exactly. This block comes LAST and its
	   resets target .cert.mirror-on itself (specificity 0,2,0 — a plain
	   .cert reset loses to the card rule, the defect QC caught on the
	   first C1 submission: padding survived and the card chrome
	   overrode the transparent resets by source order). */
	@media print {
		.no-print { display: none; }
		.cert { margin: 0; padding: 0; }
		.cert.mirror-on { padding: 0; background: transparent; border: none; box-shadow: none; border-radius: 0; }
		.cert .pill-screen { display: none; }
		.cert .pill-print { display: inline; }
	}
</style>
