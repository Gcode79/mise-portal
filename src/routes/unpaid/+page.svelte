<script>
	let amt = $state(1500);
	let count = $state(3);
	const total = $derived(Math.max(0, Number(amt) || 0) * Math.max(0, Number(count) || 0));
	const usd = new Intl.NumberFormat('en-US', {
		style: 'currency',
		currency: 'USD',
		minimumFractionDigits: 0,
		maximumFractionDigits: 2
	});
</script>

<svelte:head>
	<title>How much have you delivered without getting paid? — Mise</title>
	<link rel="canonical" href="https://miseportal.com/unpaid" />
	<meta
		name="description"
		content="Two of your numbers, one honest total: what you have handed over this year in finished work that was never paid for. The math happens on this page — nothing is stored or sent."
	/>
</svelte:head>

<main class="up-wrap">
	<a class="up-brand" href="/" aria-label="Mise home">
		<img class="logo-mark-dark" src="/images/mise-m-mark.svg" alt="" width="26" height="26" /><img class="logo-mark-light" src="/images/mise-m-mark-mono.svg" alt="" width="26" height="26" />
		<span>Mise</span>
	</a>

	<p class="up-kick">The unpaid-delivery calculator</p>
	<h1>How much have you delivered without getting paid?</h1>
	<p class="up-lede">
		Two of your numbers and one honest multiplication. Nothing you type is stored or sent — the
		math happens on this page.
	</p>

	<section class="up-panel" aria-label="Calculator">
		<div class="up-field">
			<label for="up-amt">Average project size</label>
			<div class="up-input">
				<span aria-hidden="true">$</span>
				<input
					id="up-amt"
					type="number"
					min="0"
					step="any"
					inputmode="decimal"
					bind:value={amt}
				/>
			</div>
		</div>
		<div class="up-field">
			<label for="up-count">Deliveries handed over this year without getting paid first</label>
			<input
				id="up-count"
				class="up-input-solo"
				type="number"
				min="0"
				step="1"
				inputmode="numeric"
				bind:value={count}
			/>
		</div>
		<p class="up-note">Example numbers — swap in your own.</p>
		<div class="up-rule" role="presentation"></div>
		<p class="up-out-label" id="up-out-label">Delivered, not yet paid</p>
		<p class="up-figure" aria-live="polite" aria-labelledby="up-out-label">{usd.format(total)}</p>
	</section>

	<p class="up-mech">
		Mise keeps that number at zero — final files stay locked in the vault until the invoice clears.
	</p>

	<a class="up-cta" href="/signup">Start the 7-day free trial — card required, cancel anytime</a>

	<p class="up-fine">
		Mise is the client portal where final files unlock only when the invoice is paid.
	</p>
</main>

<style>
	.up-wrap {
		max-width: 720px;
		margin: 0 auto;
		padding: 2.5rem 1.25rem 5rem;
		text-align: center;
	}
	.up-brand {
		display: inline-flex;
		align-items: center;
		gap: 0.55rem;
		font-family: 'Cormorant Garamond', serif;
		font-weight: 600;
		font-size: var(--text-xl);
		letter-spacing: -0.01em;
		margin-bottom: 3.5rem;
	}
	.up-kick {
		font-family: var(--font-ledger);
		font-size: var(--text-xs);
		font-weight: 600;
		letter-spacing: 0.22em;
		text-transform: uppercase;
		color: var(--gold);
		margin: 0 0 1.1rem;
	}
	h1 {
		font-family: 'Cormorant Garamond', serif;
		font-weight: 500;
		font-size: clamp(2.1rem, 6vw, 3.4rem);
		letter-spacing: -0.02em;
		line-height: 1.12;
		margin: 0 0 1.1rem;
	}
	.up-lede {
		color: var(--ink-2);
		font-size: var(--text-lg);
		line-height: 1.6;
		max-width: 34rem;
		margin: 0 auto 2.5rem;
	}
	.up-panel {
		background: var(--fx-s1);
		border: 1px solid var(--fx-line);
		border-radius: 18px;
		padding: 2rem;
		text-align: left;
	}
	.up-field {
		margin-bottom: 1.4rem;
	}
	.up-field label {
		display: block;
		font-size: var(--text-base);
		font-weight: 600;
		color: var(--ink-2);
		margin-bottom: 0.5rem;
	}
	.up-input {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		background: var(--fx-s3);
		border: 1px solid var(--fx-line);
		border-radius: 10px;
		padding: 0 0.9rem;
		min-width: 0;
	}
	.up-input input {
		flex: 1 1 auto;
	}
	.up-input span {
		font-family: var(--font-ledger);
		color: var(--fx-mut);
	}
	.up-input input,
	.up-input-solo {
		background: transparent;
		border: 0;
		color: var(--ink);
		font-family: var(--font-ledger);
		font-size: var(--text-lg);
		font-weight: 500;
		font-variant-numeric: tabular-nums;
		min-height: 52px;
		width: 100%;
		min-width: 0;
	}
	.up-input input:focus,
	.up-input-solo:focus {
		outline: none;
	}
	.up-input:focus-within,
	.up-input-solo:focus {
		border-color: var(--fx-amber-line);
	}
	.up-input-solo {
		background: var(--fx-s3);
		border: 1px solid var(--fx-line);
		border-radius: 10px;
		padding: 0 0.9rem;
	}
	.up-note {
		color: var(--fx-mut);
		font-size: var(--text-sm);
		margin: 0 0 1.5rem;
	}
	.up-rule {
		border-top: 1px solid var(--fx-line);
		margin-bottom: 1.5rem;
	}
	.up-out-label {
		font-family: var(--font-ledger);
		font-size: var(--text-xs);
		font-weight: 600;
		letter-spacing: 0.22em;
		text-transform: uppercase;
		color: var(--fx-mut);
		margin: 0 0 0.4rem;
	}
	.up-figure {
		font-family: 'Cormorant Garamond', serif;
		font-weight: 500;
		font-size: clamp(1.9rem, 12.5vw, 4.6rem);
		line-height: 1.05;
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
		margin: 0;
	}
	.up-mech {
		font-size: var(--text-2lg);
		line-height: 1.6;
		color: var(--ink);
		max-width: 36rem;
		margin: 2.5rem auto 2rem;
	}
	.up-cta {
		display: inline-block;
		background: var(--cream);
		color: var(--coal);
		font-weight: 600;
		font-size: var(--text-lg);
		line-height: 1.4;
		text-align: center;
		text-wrap: balance;
		padding: 1rem 1.9rem;
		border-radius: 999px;
		max-width: 100%;
	}
	.up-cta:hover {
		background: var(--ink);
	}
	.up-fine {
		color: var(--ink-3);
		font-size: var(--text-md);
		line-height: 1.6;
		max-width: 32rem;
		margin: 2rem auto 0;
	}
	@media (max-width: 480px) {
		.up-panel {
			padding: 1.5rem 1.25rem;
		}
		.up-brand {
			margin-bottom: 2.5rem;
		}
		.up-cta {
			padding: 1rem 1.25rem;
		}
	}
</style>
