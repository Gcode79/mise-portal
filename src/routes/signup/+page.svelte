<script>
	import PublicHeader from '$lib/components/PublicHeader.svelte';

	let { data, form } = $props();
	let { plans, planOrder, selectedPlan } = $derived(data);
	let plan = $state(form?.plan ?? selectedPlan ?? 'studio');
</script>

<PublicHeader />
<div class="signup-page">
	<div class="signup-card">
		<h1 class="signup-title">Start your agency portal</h1>
		<p class="signup-subtitle">Pick a plan, enter your work email, and check out securely with Stripe.</p>

		<form method="POST" action="?/signup" class="signup-form">
			<div class="plan-grid">
				{#each planOrder as key}
					{@const p = plans[key]}
					{@const comingSoon = key === 'whitelabel'}
					<label class="plan-card" class:selected={plan === key} class:disabled={comingSoon}>
						<input type="radio" name="plan" value={key} checked={plan === key} onchange={() => (plan = key)} disabled={comingSoon} />
						<span class="plan-name">{p.name}</span>
						<span class="plan-price">${p.price}<span class="per">/mo</span></span>
						<span class="plan-tagline">{comingSoon ? 'Coming soon' : p.tagline}</span>
					</label>
				{/each}
			</div>

			<input
				type="email"
				name="email"
				placeholder="you@youragency.com"
				value={form?.email ?? ''}
				class="signup-input"
				autocomplete="email"
			/>

			{#if form?.error}
				<p class="error-text">{form.error}</p>
			{/if}

			<button type="submit" class="cta-btn">Continue to secure checkout</button>
		</form>

		<ul class="assurances">
			<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>14-day free trial</li>
			<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>No charge until it ends</li>
			<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>Cancel anytime</li>
		</ul>

		<p class="fine-print">
			By continuing, you agree to our <a href="/terms">Terms of Service</a> and <a href="/privacy">Privacy Policy</a>.
		</p>

		<p class="fine-print">
			Already have an account?
			<a href="/login">Sign in</a>
		</p>
	</div>
</div>

<style>
	.signup-page { min-height: 100vh; display: flex; align-items: center; justify-content: center; background: var(--bg); padding: 5.5rem 2rem 2rem; }
	.signup-card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 2.5rem; width: 100%; max-width: 560px; }
	.signup-title { font-size: 1.75rem; font-weight: 700; letter-spacing: -0.03em; margin: 0 0 0.5rem; color: var(--ink); text-align: center; }
	.signup-subtitle { color: var(--ink-3); margin: 0 0 1.5rem; font-size: 0.9375rem; line-height: 1.5; text-align: center; }
	.signup-form { display: flex; flex-direction: column; gap: 1rem; }
	.plan-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.75rem; }
	.plan-card { position: relative; display: flex; flex-direction: column; gap: 0.25rem; padding: 1rem 0.75rem; border: 1px solid var(--border); border-radius: 12px; cursor: pointer; transition: border-color 0.2s, background 0.2s; }
	.plan-card input { position: absolute; opacity: 0; pointer-events: none; }
	.plan-card.disabled { opacity: 0.55; cursor: not-allowed; }
	.plan-card.selected { border-color: #6366F1; background: rgba(99, 102, 241, 0.10); }
	.plan-name { color: var(--ink); font-weight: 600; font-size: 0.875rem; }
	.plan-price { color: var(--ink); font-weight: 700; font-size: 1.25rem; }
	.plan-price .per { font-weight: 400; font-size: 0.75rem; color: var(--ink-3); }
	.plan-tagline { color: var(--ink-3); font-size: 0.75rem; line-height: 1.4; }
	.signup-input { background: var(--bg-raise); border: 1px solid var(--border-2); border-radius: 8px; padding: 0.75rem 1rem; color: var(--ink); font-size: 0.9375rem; outline: none; width: 100%; box-sizing: border-box; }
	.signup-input:focus { border-color: #6366F1; box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.25); }
	.signup-input::placeholder { color: var(--ink-4); }
	.cta-btn { background: linear-gradient(135deg, #7DD3FC, #6366F1); color: #06121f; padding: 0.875rem 2rem; border-radius: 8px; font-weight: 600; font-size: 1rem; border: none; cursor: pointer; transition: transform 0.2s, background 0.2s; }
	.cta-btn:hover { filter: brightness(1.08); transform: scale(1.02); }
	.error-text { color: #F87171; font-size: 0.8125rem; margin: 0; text-align: center; }
	.assurances { list-style: none; display: flex; justify-content: center; flex-wrap: wrap; gap: 0.5rem 1.25rem; margin: 1.25rem 0 0; padding: 0; }
	.assurances li { display: inline-flex; align-items: center; gap: 0.375rem; color: var(--ink-3); font-size: 0.8125rem; font-weight: 500; }
	.assurances svg { color: #34D399; flex: none; }
	.fine-print { color: var(--ink-4); font-size: 0.8125rem; text-align: center; margin: 1.25rem 0 0; }
	.fine-print a { color: #7DD3FC; text-decoration: none; }
	@media (max-width: 520px) { .plan-grid { grid-template-columns: 1fr; } }
</style>
