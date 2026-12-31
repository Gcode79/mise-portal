<script>
	import { untrack } from 'svelte';
	import PublicHeader from '$lib/components/PublicHeader.svelte';
	import FormShell from '$lib/components/FormShell.svelte';
	import { track } from '$lib/track.js';
	import { slideover } from '$lib/slideover.svelte.js';

	/** @type {{ data: any, form: any }} */
	let { data, form } = $props();
	let { plans, planOrder, selectedPlan, refCode, partnersOn, whitelabelLive, noCardTrial } = $derived(data);
	// svelte-ignore state_referenced_locally -- intentional snapshot: user picks
	// a plan via radio buttons; must not reset if props update.
	let plan = $state(form?.plan ?? selectedPlan ?? 'studio');
	let agreed = $state(false);
	let referralCode = $state(untrack(() => form?.ref_code ?? refCode ?? ''));
</script>

<svelte:head>
	<title>Create account — Mise Portal</title>
</svelte:head>

<PublicHeader />
<div class="signup-page">
	<div class="signup-card">
		<h1 class="signup-title">Start your studio portal</h1>
		{#if noCardTrial}
			<p class="signup-subtitle">Start with a 7-day Studio trial — no card required. Or pick a plan and check out securely with Stripe.</p>
		{:else}
			<p class="signup-subtitle">Pick a plan, enter your work email, and check out securely with Stripe.</p>
		{/if}

		<FormShell
			action="?/signup"
			class="signup-form"
			surface="signup"
			onintent={(kind) => track('prd_trial_intent', { plan, card_required: kind === 'primary' })}
			disabled={!agreed}
			submitLabel="Continue to secure checkout"
			pendingLabel="Opening checkout…"
			submitClass="cta-btn"
			secondaryAction={noCardTrial ? '?/startTrial' : undefined}
			secondaryLabel={noCardTrial ? 'Start the 7-day Studio trial — no card' : undefined}
			secondaryClass="cta-btn trial-btn"
		>
			<div class="plan-grid">
				{#each planOrder as key}
					{@const p = plans[/** @type {keyof typeof plans} */ (key)]}
					{@const comingSoon = key === 'whitelabel' && !whitelabelLive}
					<label class="plan-card" class:selected={plan === key} class:disabled={comingSoon} class:hot={key === 'studio'}>
						{#if key === 'studio'}<span class="plan-tag">MOST POPULAR</span>{/if}
						<input type="radio" name="plan" value={key} checked={plan === key} onchange={() => { plan = key; track('prd_plan_selected', { plan: key }); }} disabled={comingSoon} />
						<span class="plan-name">{p.name}</span>
						<span class="plan-price tnum">${p.price}<span class="per">/mo</span></span>
						<span class="plan-tagline">{comingSoon ? 'Coming soon' : p.tagline}</span>
						<span class="plan-fee">{key === 'whitelabel' ? '2%' : '3%'} transaction fee — only when a client pays you</span>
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
				<p class="error-text" role="alert">{form.error}</p>
			{/if}

			{#if partnersOn}
				<input
					type="text"
					name="ref_code"
					placeholder="Referral code (optional)"
					bind:value={referralCode}
					class="signup-input"
					autocomplete="off"
					maxlength="24"
				/>
			{/if}

			<label class="clickwrap">
				<input type="checkbox" name="terms_agreed" bind:checked={agreed} required />
				<span>I agree to the <a href="/terms" use:slideover={{ title: 'Terms of Service' }}>Terms of Service</a> and <a href="/privacy" use:slideover={{ title: 'Privacy Policy' }}>Privacy Policy</a>.</span>
			</label>
			<p class="fee-line">Transaction fees apply only when a client pays: 3% for Solo and Studio, 2% for White-Label.</p>
		</FormShell>

		<ul class="assurances">
			<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>7-day free trial</li>
			{#if noCardTrial}
			<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>No card required to start</li>
			<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>Full Studio access during the trial</li>
			<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>Card asked only if you stay</li>
			{:else}
			<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>Card required upfront</li>
			<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>No charge until it ends</li>
			{/if}
			<li><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>Cancel anytime</li>
		</ul>

		<p class="next-steps">What happens next: secure checkout, then straight into your portal — no separate account step. You'll create your first project in about a minute.</p>

		<p class="fine-print">
			Already have an account?
			<a href="/login">Sign in</a>
		</p>
	</div>
</div>

<style>
	.signup-page { min-height: 100vh; display: flex; align-items: center; justify-content: center; background: var(--bg); padding: 5.5rem 2rem 2rem; }
	.signup-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: var(--highlight-inset); padding: 2.5rem; width: 100%; max-width: 560px; }
	.signup-title { font-size: var(--text-2xl); font-weight: 700; letter-spacing: -0.03em; margin: 0 0 0.5rem; color: var(--ink); text-align: center; }
	.signup-subtitle { color: var(--ink-3); margin: 0 0 1.5rem; font-size: var(--text-base); line-height: 1.5; text-align: center; }
	.signup-form { display: flex; flex-direction: column; gap: 1rem; }
	.plan-fee { font-size: var(--text-xs); color: var(--ink-3); line-height: 1.4; }
	.fee-line { text-align: center; font-size: var(--text-sm); color: var(--ink-3); margin: 0; }
	.next-steps { text-align: center; font-size: var(--text-sm); color: var(--ink-3); line-height: 1.5; margin: 1rem 0 0; }
	.plan-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.75rem; }
	.plan-card { position: relative; display: flex; flex-direction: column; gap: 0.25rem; padding: 1rem 0.75rem; border: 1px solid var(--border); border-radius: var(--radius-card); cursor: pointer; transition: border-color var(--dur-press) var(--ease-out), background var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out); }
	.plan-card:hover { border-color: var(--border-2); }
	.plan-card:has(input:focus-visible) { box-shadow: var(--focus-ring); }
	/* Q2-5: the radio fills its card, so the input's own box IS the tap
	   area (≥40px floor) — it stays invisible and click-through; the
	   label (the card) still receives the tap and activates the input. */
	.plan-card input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; pointer-events: none; }
	.plan-card.disabled { opacity: 0.55; cursor: not-allowed; }
	.plan-card.selected { border-color: var(--accent-line); background: var(--accent-quiet); }
	.plan-card.hot { border-color: var(--accent-line); box-shadow: 0 0 50px var(--accent-quiet); }
	.plan-card .plan-tag { position: absolute; top: -13px; left: 50%; transform: translateX(-50%); background: linear-gradient(135deg, var(--accent), var(--gold)); color: var(--coal); font-size: var(--text-xs); font-weight: 700; letter-spacing: 0.1em; padding: 0.3rem 0.9rem; border-radius: 999px; white-space: nowrap; }
	@media (max-width: 520px) { .plan-card.hot { margin-top: 0.375rem; } }
	.plan-name { color: var(--ink); font-weight: 600; font-size: var(--text-md); }
	.plan-price { color: var(--ink); font-weight: 700; font-size: var(--text-xl); }
	.plan-price .per { font-weight: 400; font-size: var(--text-xs); color: var(--ink-3); }
	.plan-tagline { color: var(--ink-3); font-size: var(--text-xs); line-height: 1.4; }
	.signup-input { background: var(--bg-raise); border: 1px solid var(--border); border-radius: var(--radius-control); padding: 0.75rem 1rem; color: var(--ink); font-size: var(--text-base); outline: none; transition: border-color var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out); width: 100%; box-sizing: border-box; }
	.signup-input:hover { border-color: var(--border-2); }
	.signup-input:focus-visible { border-color: var(--accent-line); box-shadow: var(--focus-ring); }
	.signup-input::placeholder { color: var(--ink-4); }
	.cta-btn { background: var(--accent); color: #06121f; padding: 0.875rem 2rem; border-radius: var(--radius-control); font-weight: 600; font-size: var(--text-lg); border: none; cursor: pointer; transition: transform var(--dur-press) var(--ease-out), filter var(--dur-press) var(--ease-out); }
	.cta-btn:hover { filter: brightness(1.08); transform: scale(1.02); }
	.cta-btn:active { transform: scale(0.97); }
	.cta-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
	.error-text { color: var(--err); font-size: var(--text-sm); margin: 0; text-align: center; }
	.clickwrap { display: flex; align-items: flex-start; gap: 0.625rem; cursor: pointer; font-size: var(--text-md); color: var(--ink-3); line-height: 1.5; }
	.clickwrap input[type="checkbox"] { margin-top: 0.2rem; accent-color: var(--accent); width: 1rem; height: 1rem; flex: none; cursor: pointer; }
	/* Premium V2 B1: in-text links take --accent-text and an underline
	   (axe link-in-text-block + color-contrast on the light theme). */
	.clickwrap a { color: var(--accent-text); text-decoration: underline; }
	.cta-btn:disabled { background: var(--surface-2); color: var(--ink-2); box-shadow: inset 0 0 0 1px var(--border-2); cursor: not-allowed; transform: none; }
	.trial-btn { background: transparent; color: var(--accent-text); border: 1px solid var(--accent-line); }
	.assurances { list-style: none; display: flex; justify-content: center; flex-wrap: wrap; gap: 0.5rem 1.25rem; margin: 1.25rem 0 0; padding: 0; }
	.assurances li { display: inline-flex; align-items: center; gap: 0.375rem; color: var(--ink-3); font-size: var(--text-sm); font-weight: 500; }
	.assurances svg { color: var(--ok); flex: none; }
	.fine-print { color: var(--ink-4); font-size: var(--text-sm); text-align: center; margin: 1.25rem 0 0; }
	.fine-print a { color: var(--accent-text); text-decoration: underline; }
	.fine-print a:focus-visible { outline: none; box-shadow: var(--focus-ring); border-radius: var(--radius-control); }
	@media (max-width: 520px) { .plan-grid { grid-template-columns: 1fr; } }
</style>
