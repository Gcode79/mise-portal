<!-- src/routes/project/[id]/+page.svelte -->
<script>
	let { data, form } = $props();

	const brand = $derived(data.branding ?? { studioName: null, brandColor: '#EA580C', logoUrl: null, whiteLabel: false });
	let activeTab = $state('vault');

	// Payment return banners + pay-now buttons. Runs once after mount ($effect
	// with no reactive dependencies); the page itself stays server-rendered,
	// with JS only where Stripe Checkout needs it.
	$effect(() => {
		const params = new URLSearchParams(window.location.search);
		const invoiceState = params.get('invoice');
		if (invoiceState === 'paid' || invoiceState === 'cancelled') {
			const note = /** @type {HTMLElement | null} */ (document.querySelector('[data-invoice-note]'));
			if (note) {
				note.textContent =
					invoiceState === 'paid'
						? 'Payment received — your files are unlocking now.'
						: 'Checkout was cancelled — no charge was made. You can try again below.';
				note.style.fontWeight = '600';
				note.style.color = invoiceState === 'paid' ? '#4ADE80' : '#FBBF24';
			}
			window.history.replaceState({}, '', window.location.pathname);
		}
		document.querySelectorAll('[data-pay-invoice]').forEach((el) => {
			const btn = /** @type {HTMLButtonElement} */ (el);
			btn.addEventListener('click', async () => {
				btn.disabled = true;
				btn.textContent = 'Starting checkout…';
				try {
					const res = await fetch(`/api/invoices/${btn.dataset.payInvoice}/checkout`, {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ project_id: btn.dataset.projectId })
					});
					const resData = await res.json();
					if (!res.ok) throw new Error(resData?.message || 'Checkout failed.');
					window.location.href = resData.url;
				} catch (err) {
					btn.disabled = false;
					btn.textContent = 'Pay now';
					alert(err instanceof Error ? err.message : 'Checkout failed.');
				}
			});
		});
	});
</script>

<div class="portal-page" style="--brand: {brand.brandColor};">
	<div class="background-mesh"></div>
	<div class="portal-inner">
	{#if data.error}
		<p class="error-text">{data.error}</p>
	{:else}
	<header class="portal-header">
		<div class="brand-row">
			{#if brand.logoUrl}
				<img src={brand.logoUrl} alt="" class="brand-logo-img" />
			{/if}
			<span class="brand-eyebrow">
				{brand.studioName || 'Client Portal'}
			</span>
		</div>
		<div class="title-row">
			<div>
				<h1 class="project-title">
					{data.project?.project_name ?? 'Client Portal Project'}
				</h1>
				<p class="project-sub">Everything for your project, in one place.</p>
			</div>
			{#if data.project?.booking_url}
				<a
					href={data.project.booking_url}
					target="_blank"
					rel="noopener noreferrer"
					class="btn-brand"
				>
					Book a call
				</a>
			{/if}
		</div>
	</header>

	<nav class="portal-tabs" aria-label="Project sections">
		{#each [['vault', 'Vault'], ['bookings', 'Bookings'], ['invoices', 'Invoices']] as [key, label]}
			<button
				type="button"
				class="portal-tab"
				class:active={activeTab === key}
				onclick={() => (activeTab = key)}
			>{label}</button>
		{/each}
	</nav>

	<div hidden={activeTab !== 'vault'}>

	{#if data.deliverable}
	<div class="card">
		<h2 class="card-title">
			{data.deliverable.title ?? 'Primary Logo v1'}
		</h2>

		<!-- The Asset Viewer -->
		<div class="asset-viewer">
			{#if data.deliverable.file_url}
				<img src={data.deliverable.file_url} alt="Deliverable Preview" class="asset-img" />
			{:else}
				<span class="muted">No asset submitted for review yet.</span>
			{/if}
		</div>

		<!-- The Approval Engine -->
		{#if data.deliverable?.status === 'pending_approval' && !form?.deliverableId}
			<div class="approval-row">
				<p class="approval-text">
					Please review the asset above. If it meets your requirements, click approve.
				</p>

				<form method="POST" action="?/approve" class="approval-form">
					<input type="hidden" name="deliverable_id" value={data.deliverable?.id} />

					<button type="button" class="btn-ghost">
						Request Revision
					</button>
					<!-- Submitting this triggers the server action, updating the DB and firing the Queue -->
					<button type="submit" class="btn-brand">
						Approve Asset
					</button>
				</form>
			</div>

			{#if form?.error}
				<p class="form-error">{form.error}</p>
			{/if}

		{:else if form?.deliverableId || data.deliverable?.status === 'approved'}
			<!-- Post-Approval "Living Brand Guide" View -->
			<div class="approved-banner">
				<div class="pill pill-success">
					✓ Approved
				</div>
				<p class="approved-text">This asset has been approved and moved to your Living Brand Guide.</p>
			</div>
		{:else}
			<!-- Fallback if no pending deliverable is found -->
			<div class="empty-state">
				No pending assets to review for this project.
			</div>
		{/if}
	</div>
	{/if}

	<!--
		Vault. Rows are metadata only: name, size, sniffed type, icon. A locked
		file shows a badge and NO source - not an <img>, not an <iframe>, not a
		link. Released files with a provably safe type get a native preview;
		everything else stays a manifest row so no upload can break this page.
	-->
	<section class="vault-section">
		<h2 class="section-title">Vault</h2>
		<p class="section-sub">
			Finals unlock when your studio releases them.
		</p>

		{#if (data.vaultFiles ?? []).length === 0}
			<p class="muted-sm">Nothing in the vault yet.</p>
		{:else}
			<ul class="file-list">
				{#each data.vaultFiles as f (f.id)}
					<li class="file-row">
						<span class="file-kind">
							{f.preview_kind === 'image' ? 'IMG' : f.preview_kind === 'pdf' ? 'PDF' : f.preview_kind === 'video' ? 'VID' : f.preview_kind === 'audio' ? 'AUD' : 'FILE'}
						</span>
						<span class="file-meta">
							<span class="file-name">{f.file_name}</span>
							<span class="file-type">{f.content_type}</span>
						</span>
						{#if f.released_at}
							<span class="pill pill-success">Available</span>
							<a
								href="/vault/{data.project.id}/f/{f.id}"
								class="btn-download"
							>Download</a>
						{:else}
							<span class="pill pill-warning">Locked</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</section>
	</div>

	<div hidden={activeTab !== 'bookings'}>
		<section class="card">
			<h2 class="section-title">Bookings</h2>
			{#if data.project?.booking_url}
				<p class="section-sub">
					Need time with your studio? Grab a slot on their calendar.
				</p>
				<a
					href={data.project.booking_url}
					target="_blank"
					rel="noopener noreferrer"
					class="btn-brand btn-lg"
				>
					Book a call
				</a>
			{:else}
				<p class="muted-sm">
					Your studio hasn't shared a booking link yet.
				</p>
			{/if}
		</section>
	</div>

	<div hidden={activeTab !== 'invoices'}>
	<!--
		Invoices. The studio issues against the project; the client pays through
		Stripe Checkout. A verified payment flips the invoice to paid and
		releases the project's locked vault files automatically.
	-->
	<section>
		<h2 class="section-title">Invoices</h2>
		<p class="section-sub" data-invoice-note>
			Paying an invoice unlocks the project's locked files automatically.
		</p>

		{#if data.canIssueInvoice}
			{#if !data.connectOnboarded}
				<div class="notice-warning">
					<p class="notice-text">
						Connect Stripe to issue invoices and get paid through the portal.
					</p>
					<a href="/settings" class="notice-link">Go to Settings →</a>
				</div>
			{:else}
				<form method="POST" action="?/issueInvoice" class="invoice-form">
					<label class="field">
						Amount (USD)
						<input type="number" name="amount" min="1" step="0.01" required placeholder="500.00"
							class="input" style="width: 10rem;" />
					</label>
					<label class="field">
						Due date
						<input type="date" name="due_date" class="input" />
					</label>
					<button type="submit" class="btn-dark">
						Issue invoice
					</button>
				</form>
				{#if form?.issued}
					<p class="form-success">Invoice issued — the client has been notified.</p>
				{/if}
				{#if form?.warning}
					<p class="form-warning">⚠️ {form.warning}</p>
				{/if}
				{#if form?.error && !form?.issued}
					<p class="form-error">{form.error}</p>
				{/if}
			{/if}
		{/if}

		{#if (data.invoices ?? []).length === 0}
			<p class="muted-sm">No invoices yet.</p>
		{:else}
			<ul class="file-list">
				{#each data.invoices as inv (inv.id)}
					<li class="file-row">
						<span class="invoice-amount">
							${(inv.amount_cents / 100).toFixed(2)}
						</span>
						<span class="pill {inv.status === 'paid' ? 'pill-success' : inv.status === 'overdue' ? 'pill-error' : inv.status === 'sent' ? 'pill-info' : 'pill-neutral'}">
							{inv.status}
						</span>
						<span class="invoice-meta">
							{#if inv.status === 'paid' && inv.paid_at}
								Paid {new Date(inv.paid_at).toLocaleDateString()}
							{:else if inv.due_at}
								Due {new Date(inv.due_at).toLocaleDateString()}
							{:else}
								Due on receipt
							{/if}
						</span>
						{#if (inv.status === 'sent' || inv.status === 'overdue') && !data.canIssueInvoice}
							<button
								type="button"
								data-pay-invoice={inv.id}
								data-project-id={data.project.id}
								class="btn-brand btn-sm"
							>Pay now</button>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</section>
	</div>

	{#if !brand.whiteLabel}
		<footer class="portal-footer">
			<span class="powered">Powered by <strong>Mise</strong></span>
		</footer>
	{/if}
	{/if}
	</div>
</div>

<style>
	.portal-page {
		background: #0a0a0a;
		min-height: 100vh;
		font-family: 'Inter', -apple-system, sans-serif;
		color: #fff;
		position: relative;
	}
	.background-mesh {
		position: fixed;
		inset: 0;
		pointer-events: none;
		background: radial-gradient(circle at 50% 0%, rgba(255,255,255,0.03) 0%, rgba(10,10,10,0) 100%);
	}
	.portal-inner {
		max-width: 56rem;
		margin: 0 auto;
		padding: 1.5rem;
		position: relative;
	}
	.portal-header {
		margin-bottom: 1.5rem;
		border-bottom: 1px solid rgba(255,255,255,0.08);
		padding-bottom: 1rem;
	}
	.brand-row {
		display: flex;
		align-items: center;
		gap: 0.625rem;
		margin-bottom: 1rem;
	}
	.brand-logo-img {
		height: 1.75rem;
		width: auto;
		max-width: 8rem;
		object-fit: contain;
	}
	.brand-eyebrow {
		font-size: 0.8125rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: rgba(255,255,255,0.6);
	}
	.title-row {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.project-title {
		font-size: 1.875rem;
		font-weight: bold;
		color: #fff;
		margin: 0;
	}
	.project-sub {
		color: rgba(255,255,255,0.6);
		margin-top: 0.5rem;
	}
	.portal-tabs {
		display: flex;
		gap: 0.25rem;
		margin-bottom: 1.5rem;
		border-bottom: 1px solid rgba(255,255,255,0.08);
	}
	.portal-tab {
		background: none;
		border: none;
		padding: 0.625rem 1rem;
		font-size: 0.875rem;
		font-weight: 600;
		color: rgba(255,255,255,0.6);
		cursor: pointer;
		border-bottom: 2px solid transparent;
		margin-bottom: -1px;
		font-family: inherit;
	}
	.portal-tab:hover { color: #fff; }
	.portal-tab.active { color: var(--brand); border-bottom-color: var(--brand); }
	.card {
		background: rgba(255,255,255,0.03);
		border: 1px solid rgba(255,255,255,0.08);
		border-radius: 0.5rem;
		padding: 1.5rem;
	}
	.card-title {
		font-size: 1.25rem;
		font-weight: 600;
		margin: 0 0 1rem;
		color: #fff;
	}
	.asset-viewer {
		background: rgba(255,255,255,0.03);
		border: 1px solid rgba(255,255,255,0.08);
		border-radius: 0.5rem;
		aspect-ratio: 16 / 9;
		display: flex;
		align-items: center;
		justify-content: center;
		margin-bottom: 1.5rem;
		overflow: hidden;
	}
	.asset-img {
		object-fit: contain;
		width: 100%;
		height: 100%;
	}
	.approval-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 1rem;
	}
	.approval-text {
		font-size: 0.875rem;
		color: rgba(255,255,255,0.6);
		margin: 0;
		max-width: 60%;
	}
	.approval-form {
		display: flex;
		gap: 1rem;
		margin: 0;
	}
	.vault-section { margin-top: 2rem; }
	.section-title {
		font-size: 1.125rem;
		font-weight: 600;
		color: #fff;
		margin: 0 0 0.25rem;
	}
	.section-sub {
		color: rgba(255,255,255,0.6);
		font-size: 0.875rem;
		margin: 0 0 1rem;
	}
	.muted { color: rgba(255,255,255,0.4); }
	.muted-sm {
		color: rgba(255,255,255,0.6);
		font-size: 0.875rem;
	}
	.file-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.file-row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		background: rgba(255,255,255,0.03);
		border: 1px solid rgba(255,255,255,0.08);
		border-radius: 0.5rem;
		padding: 0.75rem;
		flex-wrap: wrap;
	}
	.file-kind {
		background: rgba(255,255,255,0.06);
		border: 1px solid rgba(255,255,255,0.1);
		border-radius: 0.375rem;
		padding: 0.375rem 0.5rem;
		font-size: 0.6875rem;
		font-weight: 700;
		color: rgba(255,255,255,0.7);
	}
	.file-meta {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 12rem;
	}
	.file-name {
		font-size: 0.875rem;
		color: #fff;
		word-break: break-all;
	}
	.file-type {
		font-size: 0.75rem;
		color: rgba(255,255,255,0.5);
	}
	.invoice-amount {
		font-size: 1rem;
		font-weight: 700;
		color: #fff;
	}
	.invoice-meta {
		font-size: 0.75rem;
		color: rgba(255,255,255,0.6);
		flex: 1;
		min-width: 10rem;
	}
	.pill {
		font-size: 0.6875rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		padding: 0.25rem 0.5rem;
		border-radius: 999px;
		border: 1px solid transparent;
	}
	.pill-success { background: rgba(22,163,74,0.15); color: #4ADE80; border-color: rgba(22,163,74,0.3); }
	.pill-warning { background: rgba(245,158,11,0.15); color: #FBBF24; border-color: rgba(245,158,11,0.3); }
	.pill-error { background: rgba(239,68,68,0.15); color: #F87171; border-color: rgba(239,68,68,0.3); }
	.pill-info { background: rgba(59,130,246,0.15); color: #60A5FA; border-color: rgba(59,130,246,0.3); }
	.pill-neutral { background: rgba(255,255,255,0.06); color: rgba(255,255,255,0.6); border-color: rgba(255,255,255,0.1); }
	.btn-brand {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		background: var(--brand);
		color: #fff;
		font-weight: 600;
		font-size: 0.875rem;
		padding: 0.625rem 1.25rem;
		border-radius: 8px;
		text-decoration: none;
		border: none;
		cursor: pointer;
		font-family: inherit;
	}
	.btn-brand:hover { filter: brightness(1.1); }
	.btn-brand:disabled { opacity: 0.6; cursor: wait; }
	.btn-brand.btn-lg { padding: 0.75rem 1.5rem; }
	.btn-brand.btn-sm {
		font-size: 0.75rem;
		padding: 0.375rem 0.875rem;
		border-radius: 0.375rem;
	}
	.btn-ghost {
		padding: 0.5rem 1.5rem;
		border: 1px solid rgba(255,255,255,0.15);
		border-radius: 0.25rem;
		color: rgba(255,255,255,0.8);
		font-weight: 500;
		background: transparent;
		cursor: pointer;
		font-family: inherit;
	}
	.btn-ghost:hover { background: rgba(255,255,255,0.06); }
	.btn-dark {
		padding: 0.5rem 1.25rem;
		background: rgba(255,255,255,0.1);
		color: #fff;
		font-weight: 600;
		border-radius: 0.375rem;
		border: 1px solid rgba(255,255,255,0.12);
		cursor: pointer;
		font-size: 0.875rem;
		font-family: inherit;
	}
	.btn-dark:hover { background: rgba(255,255,255,0.16); }
	.btn-download {
		font-size: 0.75rem;
		font-weight: 600;
		color: #fff;
		background: rgba(255,255,255,0.1);
		border: 1px solid rgba(255,255,255,0.12);
		padding: 0.25rem 0.625rem;
		border-radius: 0.375rem;
		text-decoration: none;
	}
	.btn-download:hover { background: rgba(255,255,255,0.18); }
	.approved-banner {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		background: rgba(22,163,74,0.1);
		border: 1px solid rgba(22,163,74,0.3);
		padding: 1rem;
		border-radius: 0.5rem;
	}
	.approved-text {
		font-size: 0.875rem;
		color: #4ADE80;
		margin: 0;
	}
	.empty-state {
		padding: 2rem;
		text-align: center;
		color: rgba(255,255,255,0.5);
		font-size: 0.875rem;
	}
	.notice-warning {
		background: rgba(245,158,11,0.1);
		border: 1px solid rgba(245,158,11,0.3);
		border-radius: 0.5rem;
		padding: 1rem;
		margin-bottom: 1rem;
	}
	.notice-text {
		font-size: 0.875rem;
		color: #FBBF24;
		margin: 0 0 0.5rem;
	}
	.notice-link {
		font-size: 0.875rem;
		font-weight: 600;
		color: #FBBF24;
	}
	.invoice-form {
		display: flex;
		gap: 0.75rem;
		flex-wrap: wrap;
		align-items: end;
		background: rgba(255,255,255,0.03);
		border: 1px solid rgba(255,255,255,0.08);
		border-radius: 0.5rem;
		padding: 1rem;
		margin-bottom: 1rem;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		font-size: 0.75rem;
		font-weight: 600;
		color: rgba(255,255,255,0.6);
	}
	.input {
		padding: 0.5rem;
		border: 1px solid rgba(255,255,255,0.15);
		border-radius: 0.375rem;
		font-size: 0.875rem;
		background: rgba(255,255,255,0.05);
		color: #fff;
		font-family: inherit;
		color-scheme: dark;
	}
	.input::placeholder { color: rgba(255,255,255,0.3); }
	.form-error {
		color: #F87171;
		margin-top: 1rem;
		font-size: 0.875rem;
		font-weight: 500;
	}
	.form-success {
		color: #4ADE80;
		font-size: 0.875rem;
		font-weight: 500;
	}
	.form-warning {
		color: #FBBF24;
		background: rgba(245,158,11,0.1);
		border: 1px solid rgba(245,158,11,0.3);
		border-radius: 0.5rem;
		padding: 0.6rem 0.8rem;
		font-size: 0.8125rem;
		font-weight: 500;
	}
	.portal-footer {
		margin-top: 2.5rem;
		padding-top: 1rem;
		border-top: 1px solid rgba(255,255,255,0.08);
		text-align: center;
	}
	.powered {
		font-size: 0.75rem;
		color: rgba(255,255,255,0.4);
	}
	.powered strong { color: rgba(255,255,255,0.6); }
	.error-text {
		background: rgba(239,68,68,0.1);
		border: 1px solid rgba(239,68,68,0.3);
		border-radius: 0.5rem;
		color: #F87171;
		font-size: 0.875rem;
		line-height: 1.5;
		margin: 0;
		padding: 1rem;
	}
</style>
