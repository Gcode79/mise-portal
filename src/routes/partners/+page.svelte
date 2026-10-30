<script>
	import { PLANS, PLAN_ORDER } from '$lib/pricing.js';
	import {
		commissionForAttribution,
		BOUNTY_MONTHLY_PCT,
		BOUNTY_ANNUAL_PCT,
		REF_COOKIE_DAYS,
		PAYOUT_QUALIFY_DAYS,
		CLAWBACK_DAYS
	} from '$lib/affiliates.js';

	let { data } = $props();

	// Every number on this page derives from the config of record
	// (PLANS + the affiliates rule) — the bounty table used to be typed
	// by hand, six rows of prices and payouts that could drift from the
	// amounts the webhook actually pays (W1-3 audit).
	const monthlyRows = PLAN_ORDER.map((k) => {
		const p = PLANS[/** @type {keyof typeof PLANS} */ (k)];
		return { name: p.name, price: p.price, bounty: commissionForAttribution(p.price * 100, 'month') / 100 };
	});
	const annualRows = PLAN_ORDER.map((k) => {
		const p = PLANS[/** @type {keyof typeof PLANS} */ (k)];
		return { name: p.name, price: p.yearly, bounty: commissionForAttribution(p.yearly * 100, 'year') / 100 };
	});
	let name = $state('');
	let email = $state('');
	let payoutMethod = $state('cashapp');
	let payoutDetails = $state('');
	let status = $state('idle'); // idle | sending | done | error
	let message = $state('');
	let code = $state('');
	let link = $state('');

	async function submit(/** @type {SubmitEvent} */ e) {
		e.preventDefault();
		status = 'sending';
		message = '';
		try {
			const res = await fetch('/api/partners/signup', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name, email, payout_method: payoutMethod, payout_details: payoutDetails })
			});
			const body = await res.json();
			if (!res.ok) {
				status = 'error';
				message = body.error || 'Something went wrong.';
				return;
			}
			status = 'done';
			code = body.code;
			link = body.link;
			message = body.returning ? 'Welcome back — here is your existing code.' : 'You are in. Here is your code.';
		} catch {
			status = 'error';
			message = 'Could not reach the server. Try again.';
		}
	}

	async function copyLink() {
		try {
			await navigator.clipboard.writeText(link);
			message = 'Link copied.';
		} catch {
			message = 'Copy this link manually: ' + link;
		}
	}
</script>

<svelte:head>
	<title>Mise Partners — Refer studios, earn bounties</title>
	<meta name="description" content="Refer a studio to Mise and earn a one-time bounty when they pay: {BOUNTY_MONTHLY_PCT}% of their first monthly payment." />
	<link rel="canonical" href="https://miseportal.com/partners" />
	<meta property="og:type" content="website" />
	<meta property="og:site_name" content="Mise" />
	<meta property="og:title" content="Mise Partners — Refer studios, earn bounties" />
	<meta property="og:description" content="Refer a studio to Mise and earn a one-time bounty when they pay: {BOUNTY_MONTHLY_PCT}% of their first monthly payment." />
	<meta property="og:url" content="https://miseportal.com/partners" />
	<meta property="og:image" content="https://miseportal.com/images/mise-tunnel-3d-hero-cropped.png" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content="Mise Partners — Refer studios, earn bounties" />
	<meta name="twitter:description" content="Refer a studio to Mise and earn a one-time bounty when they pay: {BOUNTY_MONTHLY_PCT}% of their first monthly payment." />
	<meta name="twitter:image" content="https://miseportal.com/images/mise-tunnel-3d-hero-cropped.png" />
</svelte:head>

<main class="wrap">
	<p class="kicker">MISE PARTNERS</p>
	<h1>Studios you send us pay <em>you</em>.</h1>
	<p class="lede">Refer a studio. When they pay for Mise, you earn a one-time bounty. No tiers, no points, no fine print — the math is below, in plain numbers.</p>

	<section class="math">
		<h2>The bounty</h2>
		<ul>
			<li><strong>{BOUNTY_MONTHLY_PCT}%</strong> of their first monthly payment — whichever plan they choose.</li>
			<li><strong>{BOUNTY_ANNUAL_PCT}%</strong> of their first annual payment — if they choose an annual plan.</li>
		</ul>
		<div class="examples">
			{#each monthlyRows as r}
				<div><span>{r.name} monthly (${r.price})</span><strong>${r.bounty}</strong></div>
			{/each}
		</div>
		<div class="examples">
			{#each annualRows as r}
				<div><span>{r.name} annual (${r.price})</span><strong>${r.bounty}</strong></div>
			{/each}
		</div>
		<p class="fine">One bounty per referred customer, ever. Paid after {PAYOUT_QUALIFY_DAYS} days of their paid subscription; refunded payments within {CLAWBACK_DAYS} days are voided.</p>
	</section>

	<section class="how">
		<h2>How it works</h2>
		<ol>
			<li>Sign up below — you get a personal code and link.</li>
			<li>Share it. Anyone who lands on it is tracked for {REF_COOKIE_DAYS} days.</li>
			<li>They sign up and pay. The bounty lands in your ledger.</li>
			<li>After {PAYOUT_QUALIFY_DAYS} days, we pay you out — Cash App, Venmo, Zelle, or bank.</li>
		</ol>
	</section>

	<section class="form-card">
		<h2>Get your code</h2>
		{#if status === 'done'}
			<p class="ok">{message}</p>
			<p class="code">{code}</p>
			<p class="link">{link}</p>
			<button class="btn btn-pri" onclick={copyLink}>Copy link</button>
		{:else}
			<form onsubmit={submit}>
				<label>Your name
					<input type="text" bind:value={name} maxlength="120" required autocomplete="name" />
				</label>
				<label>Email
					<input type="email" bind:value={email} maxlength="254" required autocomplete="email" />
				</label>
				<label>How should we pay you?
					<select bind:value={payoutMethod}>
						<option value="cashapp">Cash App</option>
						<option value="venmo">Venmo</option>
						<option value="zelle">Zelle</option>
						<option value="bank">Bank transfer</option>
						<option value="other">Other</option>
					</select>
				</label>
				<label>Payment details <span class="opt">(your $cashtag, handle, or account info)</span>
					<input type="text" bind:value={payoutDetails} maxlength="200" />
				</label>
				{#if status === 'error'}<p class="err">{message}</p>{/if}
				<button class="btn btn-pri" type="submit" disabled={status === 'sending'}>
					{status === 'sending' ? 'Saving…' : 'Get my code'}
				</button>
			</form>
		{/if}
	</section>
</main>

<style>
	/* Mobile-first: base styles are the phone layout. Desktop enhances. */
	.wrap { max-width: 640px; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
	.kicker { font-size: var(--text-xs); letter-spacing: 0.18em; color: var(--ink-3, #888); margin: 0 0 0.75rem; }
	h1 { font-size: 2rem; line-height: 1.15; margin: 0 0 1rem; }
	h1 em { font-style: italic; }
	.lede { font-size: var(--text-2lg); line-height: 1.6; color: var(--ink-2, #bbb); margin: 0 0 2.5rem; }
	section { margin-bottom: 2.5rem; }
	h2 { font-size: var(--text-xl); margin: 0 0 1rem; }
	.math ul { list-style: none; padding: 0; margin: 0 0 1.25rem; display: grid; gap: 0.5rem; }
	.math li { font-size: var(--text-2lg); }
	.examples { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; margin-bottom: 1.25rem; }
	.examples div { border: 1px solid var(--border, #2a2a2a); border-radius: 10px; padding: 0.9rem; display: grid; gap: 0.25rem; }
	.examples span { font-size: var(--text-sm); color: var(--ink-3, #888); }
	.examples strong { font-size: var(--text-2xl); }
	.fine { font-size: var(--text-md); line-height: 1.55; color: var(--ink-3, #888); margin: 0; }
	.how ol { margin: 0 0 1rem; padding-left: 1.25rem; display: grid; gap: 0.6rem; line-height: 1.55; }
	.form-card { border: 1px solid var(--border, #2a2a2a); border-radius: 14px; padding: 1.5rem; }
	form { display: grid; gap: 1rem; }
	label { display: grid; gap: 0.4rem; font-size: var(--text-base); }
	.opt { color: var(--ink-3, #888); font-weight: normal; }
	input, select { width: 100%; box-sizing: border-box; font-size: var(--text-lg); padding: 0.8rem; border-radius: 8px; border: 1px solid var(--border, #2a2a2a); background: var(--bg-2, #111); color: inherit; min-height: 44px; }
	.btn { display: inline-block; min-height: 48px; padding: 0.85rem 1.5rem; border-radius: 10px; font-size: var(--text-lg); font-weight: 600; border: 0; cursor: pointer; text-align: center; }
	.btn-pri { background: #fff; color: #000; width: 100%; }
	.btn:disabled { opacity: 0.6; }
	.err { color: #ff7a7a; font-size: var(--text-base); margin: 0; }
	.ok { color: #7dff9e; font-size: var(--text-base); }
	.code { font-size: 2rem; font-weight: 700; letter-spacing: 0.08em; margin: 0.75rem 0 0.25rem; }
	.link { font-size: var(--text-base); word-break: break-all; color: var(--ink-2, #bbb); }

	/* Desktop enhancement */
	@media (min-width: 720px) {
		.wrap { padding-top: 4rem; }
		h1 { font-size: 2.75rem; }
		.examples { grid-template-columns: repeat(4, 1fr); }
		.btn-pri { width: auto; }
	}
</style>
