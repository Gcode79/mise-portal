<script>
	import { tick, onDestroy } from 'svelte';
	import { enhance, deserialize } from '$app/forms';
	import { invalidateAll } from '$app/navigation';

	let { data, form } = $props();

	let saving = $state(false);
	let setupBusy = $state(false);
	let setupError = $state('');

	/** @param {number} cents */
	const formatDollars = (cents) => `$${(Number(cents ?? 0) / 100).toFixed(2)}`;

	/** @param {string | null} iso */
	const formatDate = (iso) => {
		if (!iso) return '—';
		return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
	};

	// Stripe.js for the "add card" flow. Loaded lazily — no Stripe code runs
	// until the client clicks "Add a card".
	/** @type {Promise<any> | null} */
	let stripePromise = null;
	async function loadStripe() {
		if (stripePromise) return stripePromise;
		stripePromise = (async () => {
			// Publishable key is public by design.
			const res = await fetch('/api/stripe/publishable-key');
			const { key } = await res.json();
			if (!res.ok || !key) throw new Error('Payments are not available. Please try again.');
			const script = document.createElement('script');
			script.src = 'https://js.stripe.com/v3/';
			await new Promise((resolve, reject) => {
				script.onload = resolve;
				script.onerror = reject;
				document.head.appendChild(script);
			});
			return /** @type {any} */ (window).Stripe(key);
		})().catch((err) => { stripePromise = null; throw err; });
		return stripePromise;
	}

	let showCardForm = $state(false);
	/** @type {{stripe: any, card: any, clientSecret: string} | null} */
	let cardElement = $state(null);
	onDestroy(() => cardElement?.card.destroy());
	let cardMounted = $state(false);

	async function startAddCard() {
		if (setupBusy) return;
		setupBusy = true;
		setupError = '';
		try {
			const stripe = await loadStripe();
			const actionRes = await fetch(window.location.pathname + '?/createSetupIntent', {
				method: 'POST', headers: { Accept: 'application/json', 'x-sveltekit-action': 'true' }, body: new FormData()
			});
			const result = deserialize(await actionRes.text());
			if (result.type !== 'success') {
				throw new Error(result.type === 'failure' && typeof result.data?.error === 'string'
					? result.data.error : 'Could not start card setup. Please try again.');
			}
			const clientSecret = result.data?.clientSecret;
			if (typeof clientSecret !== 'string' || !clientSecret) throw new Error('Could not start card setup.');
			cardElement?.card.destroy();

			showCardForm = true;
			// Wait a tick for the DOM, then mount.
			await tick();
			const elements = stripe.elements();
			const card = elements.create('card');
			card.mount('#card-element');
			cardElement = { stripe, card, clientSecret };
			cardMounted = true;
		} catch (e) {
			setupError = e instanceof Error ? e.message : 'Could not start card setup.';
		} finally {
			setupBusy = false;
		}
	}

	async function confirmCard() {
		if (!cardElement) return;
		setupBusy = true;
		setupError = '';
		try {
			const { stripe, card, clientSecret } = cardElement;
			const { error, setupIntent } = await stripe.confirmCardSetup(clientSecret, {
				payment_method: { card }
			});
			if (error) throw new Error(error.message);
			if (setupIntent?.status === 'succeeded') {
				card.destroy();
				cardElement = null;
				showCardForm = false;
				cardMounted = false;
				await invalidateAll();
			}
		} catch (e) {
			setupError = e instanceof Error ? e.message : 'Card could not be saved.';
		} finally {
			setupBusy = false;
		}
	}
</script>

<svelte:head>
	<title>Settings — Mise Portal</title>
</svelte:head>

<section class="settings-page" class:mirror-on={data.uiMirror === true}>
	<div class="settings-inner">
		<header class="settings-header">
			<p class="eyebrow">Account</p>
			<h1>Settings</h1>
			<p class="lede">Your profile, notifications, and payment methods.</p>
		</header>

		<!-- Profile -->
		<section class="panel" aria-label="Profile">
			<p class="eyebrow">Profile</p>
			<h2>Your profile</h2>
			<div class="avatar-row">
				{#if data.profile?.avatarUrl}
					<img src={data.profile.avatarUrl} alt="Your profile" class="avatar-preview" />
				{:else}
					<span class="avatar-preview avatar-fallback" aria-hidden="true">
						{(data.user?.email ?? '?').trim().charAt(0).toUpperCase()}
					</span>
				{/if}
				<form
					method="POST"
					action="?/uploadAvatar"
					enctype="multipart/form-data"
					class="avatar-form"
					use:enhance={() => {
						saving = true;
						return async ({ update }) => {
							await update();
							saving = false;
						};
					}}
				>
					<label class="btn btn-primary" for="avatar-file">
						{saving ? 'Uploading…' : 'Upload photo'}
					</label>
					<input
						type="file"
						id="avatar-file"
						name="avatar"
						accept="image/png,image/jpeg,image/gif,image/webp"
						hidden
						disabled={saving}
						onchange={(e) => {
							if (e.currentTarget.files?.length) e.currentTarget.form?.requestSubmit();
						}}
					/>
				</form>
				{#if data.profile?.avatarUrl}
					<form method="POST" action="?/removeAvatar" use:enhance>
						<button type="submit" class="btn">Remove</button>
					</form>
				{/if}
			</div>
			<form
				method="POST"
				action="?/updateProfile"
				class="profile-form"
				use:enhance={() => {
					saving = true;
					return async ({ update }) => {
						await update();
						saving = false;
					};
				}}
			>
				<div class="form-group">
					<label for="display_name">Display name</label>
					<input
						type="text"
						id="display_name"
						name="display_name"
						placeholder="Your name"
						value={data.profile?.displayName ?? ''}
						maxlength="120"
						disabled={saving}
					/>
				</div>
				<div class="info-row">
					<span class="info-label">Email</span>
					<span class="info-value">{data.user?.email}</span>
				</div>
				{#if form?.error}
					<div class="banner banner-error">{form.error}</div>
				{/if}
				{#if form?.success}
					<div class="banner banner-success">Saved.</div>
				{/if}
				<button type="submit" class="btn btn-primary" disabled={saving}>
					{saving ? 'Saving…' : 'Save profile'}
				</button>
			</form>
		</section>

		<!-- Notifications -->
		<section class="panel" aria-label="Notifications">
			<p class="eyebrow">Notifications</p>
			<h2>Email notifications</h2>
			<p class="panel-lede">Choose what lands in your inbox. Everything is on by default.</p>
			<form
				method="POST"
				action="?/updateNotifications"
				use:enhance={() => {
					saving = true;
					return async ({ update }) => {
						await update();
						saving = false;
					};
				}}
			>
				<label class="toggle-row">
					<div class="toggle-text">
						<span class="toggle-title">Invoices</span>
						<span class="toggle-desc">New invoices, payment confirmations, and receipts.</span>
					</div>
					<input
						type="checkbox"
						name="notify_invoice"
						class="toggle-checkbox"
						checked={data.profile?.notifyInvoice}
					/>
				</label>
				<label class="toggle-row">
					<div class="toggle-text">
						<span class="toggle-title">Vault releases</span>
						<span class="toggle-desc">When your studio releases files for download.</span>
					</div>
					<input
						type="checkbox"
						name="notify_vault"
						class="toggle-checkbox"
						checked={data.profile?.notifyVault}
					/>
				</label>
				<label class="toggle-row">
					<div class="toggle-text">
						<span class="toggle-title">Project updates</span>
						<span class="toggle-desc">Status changes and messages from your studio.</span>
					</div>
					<input
						type="checkbox"
						name="notify_project"
						class="toggle-checkbox"
						checked={data.profile?.notifyProject}
					/>
				</label>
				{#if form?.error}
					<div class="banner banner-error">{form.error}</div>
				{/if}
				{#if form?.success}
					<div class="banner banner-success">Preferences saved.</div>
				{/if}
				<button type="submit" class="btn btn-primary" disabled={saving}>
					{saving ? 'Saving…' : 'Save preferences'}
				</button>
			</form>
		</section>

		<!-- Payment methods -->
		<section class="panel" aria-label="Payment methods">
			<p class="eyebrow">Billing</p>
			<h2>Payment methods</h2>
			<p class="panel-lede">
				Cards saved here can be used for faster checkout. Your studio still
				sends each invoice — nothing is ever charged without one.
			</p>

			{#if data.paymentMethodsError}
				<p class="banner banner-error">Could not load saved cards. Please reload to try again.</p>
			{:else if data.paymentMethods.length}
				<ul class="card-list">
					{#each data.paymentMethods as pm}
						<li class="card-item">
							<span class="card-brand">{pm.brand}</span>
							<span class="card-number">•••• {pm.last4}</span>
							<span class="card-exp">{pm.expMonth}/{pm.expYear}</span>
							<form method="POST" action="?/detachPaymentMethod" use:enhance>
								<input type="hidden" name="payment_method_id" value={pm.id} />
								<button type="submit" class="btn-ghost btn-danger-ghost">Remove</button>
							</form>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="panel-lede muted">No cards saved yet.</p>
			{/if}

			{#if !showCardForm}
				<button type="button" class="btn btn-primary" onclick={startAddCard} disabled={setupBusy}>
					{setupBusy ? 'Working…' : 'Add a card'}
				</button>
			{:else}
				<div class="card-form">
					<div id="card-element" class="stripe-card"></div>
					{#if setupError}<p class="error" role="alert">{setupError}</p>{/if}
					<div class="row-gap">
						<button type="button" class="btn btn-primary" onclick={confirmCard} disabled={setupBusy || !cardMounted}>
							{setupBusy ? 'Saving…' : 'Save card'}
						</button>
						<button
							type="button"
							class="btn"
							disabled={setupBusy}
							onclick={() => {
								cardElement?.card.destroy();
								cardElement = null;
								showCardForm = false;
								cardMounted = false;
							}}
						>
							Cancel
						</button>
					</div>
				</div>
			{/if}
			{#if setupError && !showCardForm}<p class="error" role="alert">{setupError}</p>{/if}

			{#if data.paymentHistoryError}
				<p class="banner banner-error">Could not load payment history. Please reload to try again.</p>
			{:else if data.paidInvoices.length}
				<h3 class="subhead">Payment history</h3>
				<table class="history-table">
					<thead>
						<tr><th scope="col">Project</th><th scope="col" class="num">Amount</th><th scope="col" class="num">Date paid</th></tr>
					</thead>
					<tbody>
						{#each data.paidInvoices as inv}
							<tr>
								<td class="history-project">{inv.projectName}</td>
								<td class="num history-amount tnum">{formatDollars(inv.amount)}</td>
								<td class="num history-date">{formatDate(inv.paidAt)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
		</section>
	</div>
</section>

<style>
	.settings-page {
		min-height: 100vh;
		background: var(--bg);
		color: var(--ink);
		padding: 2.5rem 1.25rem 5rem;
	}
	/* UI mirror treatment: fluid layout + the mirror display face.
	   Flag off: none of this applies. */
	.settings-page.mirror-on { padding: 2rem 2.5rem 4rem; }
	.settings-page.mirror-on .settings-inner { max-width: none; }
	.settings-page.mirror-on .settings-header h1,
	.settings-page.mirror-on .panel h2 { font-family: 'Montserrat', -apple-system, sans-serif; }
	.settings-inner {
		max-width: 680px;
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
	}
	.eyebrow {
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--accent);
		margin: 0 0 0.5rem;
		font-family: 'Montserrat', sans-serif;
	}
	.settings-header h1 {
		font-family: 'Montserrat', sans-serif;
		font-size: var(--text-2xl);
		font-weight: 700;
		letter-spacing: -0.025em;
		margin: 0 0 0.25rem;
	}
	.lede {
		color: var(--ink-3);
		margin: 0;
	}
	.panel {
		background: var(--bg-soft);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		padding: 1.5rem;
	}
	.panel h2 {
		font-family: 'Montserrat', sans-serif;
		font-size: var(--text-xl);
		margin: 0 0 0.5rem;
	}
	.panel-lede {
		color: var(--ink-3);
		font-size: var(--text-base);
		margin: 0 0 1rem;
	}
	.panel-lede.muted {
		color: var(--ink-3);
	}
	.subhead {
		font-size: var(--text-lg);
		margin: 1.5rem 0 0.75rem;
	}
	.avatar-row {
		display: flex;
		align-items: center;
		gap: 1rem;
		margin-bottom: 1.25rem;
	}
	.avatar-preview {
		width: 64px;
		height: 64px;
		border-radius: 50%;
		object-fit: cover;
	}
	.avatar-fallback {
		display: flex;
		align-items: center;
		justify-content: center;
		background: var(--surface-2);
		color: var(--ink-3);
		font-size: var(--text-2xl);
		font-weight: 600;
	}
	.form-group {
		margin-bottom: 1rem;
	}
	.form-group label {
		display: block;
		font-size: var(--text-md);
		font-weight: 600;
		margin-bottom: 0.375rem;
	}
	.form-group input[type='text'] {
		width: 100%;
		padding: 0.625rem 0.875rem;
		border: 1px solid var(--border-2);
		border-radius: 8px;
		background: var(--bg);
		color: var(--ink);
		font-size: var(--text-lg);
	}
	.info-row {
		display: flex;
		justify-content: space-between;
		padding: 0.625rem 0;
		border-bottom: 1px solid var(--border);
		margin-bottom: 1rem;
	}
	.info-label {
		color: var(--ink-3);
		font-size: var(--text-md);
	}
	.info-value {
		font-size: var(--text-md);
	}
	.toggle-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
		padding: 0.875rem 0;
		border-bottom: 1px solid var(--border);
		cursor: pointer;
	}
	.toggle-text {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
	}
	.toggle-title {
		font-weight: 600;
		font-size: var(--text-base);
	}
	.toggle-desc {
		color: var(--ink-3);
		font-size: var(--text-md);
	}
	.toggle-checkbox {
		width: 1.25rem;
		height: 1.25rem;
		flex-shrink: 0;
	}
	.card-list {
		list-style: none;
		padding: 0;
		margin: 0 0 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.625rem;
	}
	.card-item {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.75rem 1rem;
		border: 1px solid var(--border);
		border-radius: 8px;
	}
	.card-brand {
		font-weight: 600;
		text-transform: capitalize;
		font-size: var(--text-md);
	}
	.card-number {
		font-family: monospace;
		font-size: var(--text-md);
		color: var(--ink-2);
	}
	.card-exp {
		font-size: var(--text-md);
		color: var(--ink-3);
		margin-left: auto;
	}
	.card-form {
		margin: 1rem 0;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.stripe-card {
		padding: 0.75rem;
		border: 1px solid var(--border-2);
		border-radius: 8px;
		background: var(--bg);
	}
	.history-table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-base);
	}
	.history-table th {
		text-align: left;
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-3);
		padding: 0 0.75rem 0.5rem 0;
		border-bottom: 1px solid var(--border);
	}
	.history-table td {
		padding: 0.625rem 0.75rem 0.625rem 0;
		border-bottom: 1px solid var(--border);
		vertical-align: baseline;
	}
	.history-table th.num, .history-table td.num { text-align: right; }
	.history-table th:last-child, .history-table td:last-child { padding-right: 0; }
	.history-amount {
		font-weight: 600;
		white-space: nowrap;
	}
	.history-date {
		color: var(--ink-3);
		font-size: var(--text-md);
		white-space: nowrap;
	}
	.row-gap {
		display: flex;
		gap: 0.625rem;
		flex-wrap: wrap;
	}
	.btn {
		display: inline-block;
		padding: 0.625rem 1.25rem;
		border-radius: 8px;
		border: 1px solid var(--border-2);
		background: var(--surface-2);
		color: var(--ink);
		font-size: var(--text-base);
		font-weight: 600;
		cursor: pointer;
		text-decoration: none;
	}
	.btn-primary {
		background: var(--accent);
		border-color: var(--accent);
		color: white;
	}
	.btn-ghost {
		background: none;
		border: none;
		color: var(--ink-2);
		font-size: var(--text-md);
		cursor: pointer;
		padding: 0.25rem 0;
	}
	.btn-danger-ghost {
		color: var(--err);
	}
	.banner {
		padding: 0.75rem 1rem;
		border-radius: 8px;
		margin: 0.75rem 0;
		font-size: var(--text-base);
	}
	.banner-error {
		background: var(--err-quiet);
		border: 1px solid var(--err-line);
		color: var(--err);
	}
	.banner-success {
		background: var(--ok-quiet);
		border: 1px solid var(--ok-line);
		color: var(--ok);
	}
	.error {
		color: var(--err);
		font-size: var(--text-md);
	}
	.profile-form {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}
</style>
