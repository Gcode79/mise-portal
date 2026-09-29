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
				note.style.color = invoiceState === 'paid' ? '#065f46' : '#92400e';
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

<div style="max-width: 56rem; margin: 0 auto; padding: 1.5rem; background-color: #f9fafb; min-height: 100vh; font-family: sans-serif; --brand: {brand.brandColor};">
	{#if data.error}
		<p class="error-text">{data.error}</p>
	{:else}
	<header style="margin-bottom: 1.5rem; border-bottom: 1px solid #e5e7eb; padding-bottom: 1rem;">
		<div style="display: flex; align-items: center; gap: 0.625rem; margin-bottom: 1rem;">
			{#if brand.logoUrl}
				<img src={brand.logoUrl} alt="" style="height: 1.75rem; width: auto; max-width: 8rem; object-fit: contain;" />
			{/if}
			<span style="font-size: 0.8125rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #6b7280;">
				{brand.studioName || 'Client Portal'}
			</span>
		</div>
		<div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; flex-wrap: wrap;">
			<div>
				<h1 style="font-size: 1.875rem; font-weight: bold; color: #111827; margin: 0;">
					{data.project?.project_name ?? 'Client Portal Project'}
				</h1>
				<p style="color: #6b7280; margin-top: 0.5rem;">Everything for your project, in one place.</p>
			</div>
			{#if data.project?.booking_url}
				<a
					href={data.project.booking_url}
					target="_blank"
					rel="noopener noreferrer"
					style="display: inline-flex; align-items: center; gap: 0.5rem; background: var(--brand); color: #fff; font-weight: 600; font-size: 0.875rem; padding: 0.625rem 1.25rem; border-radius: 8px; text-decoration: none;"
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

	<div style="background-color: white; border-radius: 0.5rem; box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.1); border: 1px solid #e5e7eb; padding: 1.5rem;">
		<h2 style="font-size: 1.25rem; font-weight: 600; margin-bottom: 1rem; color: #1f2937; margin-top: 0;">
			{data.deliverable?.title ?? 'Primary Logo v1'}
		</h2>

		<!-- The Asset Viewer -->
		<div style="background-color: #f3f4f6; border-radius: 0.5rem; aspect-ratio: 16 / 9; display: flex; align-items: center; justify-content: center; margin-bottom: 1.5rem; overflow: hidden;">
			{#if data.deliverable?.file_url}
				<img src={data.deliverable.file_url} alt="Deliverable Preview" style="object-fit: contain; width: 100%; height: 100%;" />
			{:else}
				<span style="color: #9ca3af;">Loading asset preview...</span>
			{/if}
		</div>

		<!-- The Approval Engine -->
		{#if data.deliverable?.status === 'pending_approval' && !form?.success}
			<div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 1rem;">
				<p style="font-size: 0.875rem; color: #4b5563; margin: 0; max-width: 60%;">
					Please review the asset above. If it meets your requirements, click approve.
				</p>

				<form method="POST" action="?/approve" style="display: flex; gap: 1rem; margin: 0;">
					<input type="hidden" name="deliverable_id" value={data.deliverable?.id} />

					<button type="button" style="padding: 0.5rem 1.5rem; border: 1px solid #d1d5db; border-radius: 0.25rem; color: #374151; font-weight: 500; background-color: transparent; cursor: pointer;">
						Request Revision
					</button>
					<!-- Submitting this triggers the server action, updating the DB and firing the Queue -->
					<button type="submit" style="padding: 0.5rem 1.5rem; background-color: var(--brand); color: white; font-weight: 600; border-radius: 0.25rem; border: none; cursor: pointer;">
						Approve Asset
					</button>
				</form>
			</div>

			{#if form?.error}
				<p style="color: #ef4444; margin-top: 1rem; font-size: 0.875rem; font-weight: 500;">{form.error}</p>
			{/if}

		{:else if form?.success || data.deliverable?.status === 'approved'}
			<!-- Post-Approval "Living Brand Guide" View -->
			<div style="display: flex; align-items: center; gap: 0.75rem; background-color: #f0fdf4; border: 1px solid #bbf7d0; padding: 1rem; border-radius: 0.5rem;">
				<div style="background-color: #d1fae5; color: #065f46; padding: 0.25rem 0.75rem; border-radius: 9999px; font-weight: bold; font-size: 0.875rem;">
					✓ Approved
				</div>
				<p style="font-size: 0.875rem; color: #065f46; margin: 0;">This asset has been approved and moved to your Living Brand Guide.</p>
			</div>
		{:else}
			<!-- Fallback if no pending deliverable is found -->
			<div style="padding: 2rem; text-align: center; color: #6b7280; font-size: 0.875rem;">
				No pending assets to review for this project.
			</div>
		{/if}
	</div>

	<!--
		Vault. Rows are metadata only: name, size, sniffed type, icon. A locked
		file shows a badge and NO source - not an <img>, not an <iframe>, not a
		link. Released files with a provably safe type get a native preview;
		everything else stays a manifest row so no upload can break this page.
	-->
	<section style="margin-top: 2rem;">
		<h2 style="font-size: 1.125rem; font-weight: 600; color: #1f2937; margin: 0 0 0.25rem;">Vault</h2>
		<p style="color: #6b7280; font-size: 0.875rem; margin: 0 0 1rem;">
			Finals unlock when your studio releases them.
		</p>

		{#if (data.vaultFiles ?? []).length === 0}
			<p style="color: #6b7280; font-size: 0.875rem;">Nothing in the vault yet.</p>
		{:else}
			<ul style="list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem;">
				{#each data.vaultFiles as f (f.id)}
					<li style="display: flex; align-items: center; gap: 0.75rem; background: white; border: 1px solid #e5e7eb; border-radius: 0.5rem; padding: 0.75rem; flex-wrap: wrap;">
						<span style="background: #f3f4f6; border: 1px solid #e5e7eb; border-radius: 0.375rem; padding: 0.375rem 0.5rem; font-size: 0.6875rem; font-weight: 700; color: #4b5563;">
							{f.preview_kind === 'image' ? 'IMG' : f.preview_kind === 'pdf' ? 'PDF' : f.preview_kind === 'video' ? 'VID' : f.preview_kind === 'audio' ? 'AUD' : 'FILE'}
						</span>
						<span style="display: flex; flex-direction: column; flex: 1; min-width: 12rem;">
							<span style="font-size: 0.875rem; color: #111827; word-break: break-all;">{f.file_name}</span>
							<span style="font-size: 0.75rem; color: #6b7280;">{f.content_type}</span>
						</span>
						{#if f.released_at}
							<span style="font-size: 0.6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; padding: 0.25rem 0.5rem; border-radius: 999px; background: #dcfce7; color: #166534;">Available</span>
							<a
								href="/vault/{data.project.id}/f/{f.id}"
								style="font-size: 0.75rem; font-weight: 600; color: #ffffff; background: #111827; padding: 0.25rem 0.625rem; border-radius: 0.375rem; text-decoration: none;"
							>Download</a>
						{:else}
							<span style="font-size: 0.6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; padding: 0.25rem 0.5rem; border-radius: 999px; background: #fef3c7; color: #92400e;">Locked</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</section>
	</div>

	<div hidden={activeTab !== 'bookings'}>
		<section style="background: white; border: 1px solid #e5e7eb; border-radius: 0.5rem; padding: 1.5rem;">
			<h2 style="font-size: 1.125rem; font-weight: 600; color: #1f2937; margin: 0 0 0.25rem;">Bookings</h2>
			{#if data.project?.booking_url}
				<p style="color: #6b7280; font-size: 0.875rem; margin: 0 0 1rem;">
					Need time with your studio? Grab a slot on their calendar.
				</p>
				<a
					href={data.project.booking_url}
					target="_blank"
					rel="noopener noreferrer"
					style="display: inline-flex; align-items: center; gap: 0.5rem; background: var(--brand); color: #fff; font-weight: 600; font-size: 0.875rem; padding: 0.75rem 1.5rem; border-radius: 8px; text-decoration: none;"
				>
					Book a call
				</a>
			{:else}
				<p style="color: #6b7280; font-size: 0.875rem; margin: 0;">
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
	<section style="margin-top: 0;">
		<h2 style="font-size: 1.125rem; font-weight: 600; color: #1f2937; margin: 0 0 0.25rem;">Invoices</h2>
		<p style="color: #6b7280; font-size: 0.875rem; margin: 0 0 1rem;" data-invoice-note>
			Paying an invoice unlocks the project's locked files automatically.
		</p>

		{#if data.canIssueInvoice}
			{#if !data.connectOnboarded}
				<div style="background: #fffbeb; border: 1px solid #fde68a; border-radius: 0.5rem; padding: 1rem; margin-bottom: 1rem;">
					<p style="font-size: 0.875rem; color: #92400e; margin: 0 0 0.5rem;">
						Connect Stripe to issue invoices and get paid through the portal.
					</p>
					<a href="/settings" style="font-size: 0.875rem; font-weight: 600; color: #b45309;">Go to Settings →</a>
				</div>
			{:else}
				<form method="POST" action="?/issueInvoice" style="display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: end; background: white; border: 1px solid #e5e7eb; border-radius: 0.5rem; padding: 1rem; margin-bottom: 1rem;">
					<label style="display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.75rem; font-weight: 600; color: #4b5563;">
						Amount (USD)
						<input type="number" name="amount" min="1" step="0.01" required placeholder="500.00"
							style="padding: 0.5rem; border: 1px solid #d1d5db; border-radius: 0.375rem; font-size: 0.875rem; width: 10rem;" />
					</label>
					<label style="display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.75rem; font-weight: 600; color: #4b5563;">
						Due date
						<input type="date" name="due_date"
							style="padding: 0.5rem; border: 1px solid #d1d5db; border-radius: 0.375rem; font-size: 0.875rem;" />
					</label>
					<button type="submit" style="padding: 0.5rem 1.25rem; background-color: #111827; color: white; font-weight: 600; border-radius: 0.375rem; border: none; cursor: pointer; font-size: 0.875rem;">
						Issue invoice
					</button>
				</form>
				{#if form?.issued}
					<p style="color: #065f46; font-size: 0.875rem; font-weight: 500;">Invoice issued — the client has been notified.</p>
				{/if}
				{#if form?.warning}
					<p style="color: #92400e; background: #fef3c7; border: 1px solid #fcd34d; border-radius: 0.5rem; padding: 0.6rem 0.8rem; font-size: 0.8125rem; font-weight: 500;">⚠️ {form.warning}</p>
				{/if}
				{#if form?.error && !form?.issued}
					<p style="color: #ef4444; font-size: 0.875rem; font-weight: 500;">{form.error}</p>
				{/if}
			{/if}
		{/if}

		{#if (data.invoices ?? []).length === 0}
			<p style="color: #6b7280; font-size: 0.875rem;">No invoices yet.</p>
		{:else}
			<ul style="list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem;">
				{#each data.invoices as inv (inv.id)}
					<li style="display: flex; align-items: center; gap: 0.75rem; background: white; border: 1px solid #e5e7eb; border-radius: 0.5rem; padding: 0.75rem; flex-wrap: wrap;">
						<span style="font-size: 1rem; font-weight: 700; color: #111827;">
							${(inv.amount_cents / 100).toFixed(2)}
						</span>
						<span style="font-size: 0.6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; padding: 0.25rem 0.5rem; border-radius: 999px; background: {inv.status === 'paid' ? '#dcfce7' : inv.status === 'overdue' ? '#fee2e2' : inv.status === 'sent' ? '#dbeafe' : '#f3f4f6'}; color: {inv.status === 'paid' ? '#166534' : inv.status === 'overdue' ? '#991b1b' : inv.status === 'sent' ? '#1e40af' : '#4b5563'};">
							{inv.status}
						</span>
						<span style="font-size: 0.75rem; color: #6b7280; flex: 1; min-width: 10rem;">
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
								style="font-size: 0.75rem; font-weight: 600; color: #ffffff; background: var(--brand); padding: 0.375rem 0.875rem; border-radius: 0.375rem; border: none; cursor: pointer;"
							>Pay now</button>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</section>
	</div>

	{#if !brand.whiteLabel}
		<footer style="margin-top: 2.5rem; padding-top: 1rem; border-top: 1px solid #e5e7eb; text-align: center;">
			<span style="font-size: 0.75rem; color: #9ca3af;">Powered by <strong style="color: #6b7280;">Mise</strong></span>
		</footer>
	{/if}
	{/if}
</div>

<style>
	.portal-tabs {
		display: flex;
		gap: 0.25rem;
		margin-bottom: 1.5rem;
		border-bottom: 1px solid #e5e7eb;
	}
	.portal-tab {
		background: none;
		border: none;
		padding: 0.625rem 1rem;
		font-size: 0.875rem;
		font-weight: 600;
		color: #6b7280;
		cursor: pointer;
		border-bottom: 2px solid transparent;
		margin-bottom: -1px;
	}
	.portal-tab:hover { color: #111827; }
	.portal-tab.active { color: var(--brand); border-bottom-color: var(--brand); }
	/* Matches this page's light theme, not the dark login shell. */
	.error-text {
		background: #fef2f2;
		border: 1px solid #fecaca;
		border-radius: 0.5rem;
		color: #b91c1c;
		font-size: 0.875rem;
		line-height: 1.5;
		margin: 0;
		padding: 1rem;
	}
</style>