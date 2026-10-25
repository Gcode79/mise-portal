<svelte:head>
	<title>Dubsado vs Mise — the process, or the payment — Mise</title>
	<meta
		name="description"
		content="Dubsado runs the whole client business — proposals, contracts, workflows. Mise is the delivery portal: final files unlock when the invoice is paid. Trial, price, and what you hold if a client never pays, stated plainly for both."
	/>
</svelte:head>

<main class="vs-wrap">
	<a class="vs-brand" href="/" aria-label="Mise home">
		<img src="/images/mise-tunnel-mark.png" alt="" width="26" height="26" />
		<span>Mise</span>
	</a>

	<p class="vs-kick">Dubsado vs Mise</p>
	<h1>Dubsado manages the project. Mise delivers it when it's paid for.</h1>
	<p class="vs-lede">
		Dubsado is a full client-business system — leads, proposals, contracts, invoices, workflows —
		built to organize everything around the work. Mise is narrower on purpose: one portal per
		project where the client approves, pays, and receives the final files, which stay locked
		until the invoice clears.
	</p>

	<section class="vs-table" aria-label="Comparison">
		<div class="vs-head" aria-hidden="true">
			<span></span>
			<span>Dubsado</span>
			<span>Mise</span>
		</div>

		<div class="vs-row">
			<h2>What it is built for</h2>
			<div class="vs-cell">
				<span class="vs-who">Dubsado</span>
				<p>Running the client business: lead capture, proposals, contracts, invoicing, scheduling, and — on the Premier plan — automated workflows.</p>
			</div>
			<div class="vs-cell vs-cell-mise">
				<span class="vs-who">Mise</span>
				<p>Delivering the work: the project portal — approvals, invoices, milestones, and the locked file vault.</p>
			</div>
		</div>

		<div class="vs-row">
			<h2>What you hold if the client never pays</h2>
			<div class="vs-cell">
				<span class="vs-who">Dubsado</span>
				<p>The paperwork. Files shared through the portal or email stay shared — nothing in its published features ties a deliverable to an invoice.</p>
			</div>
			<div class="vs-cell vs-cell-mise">
				<span class="vs-who">Mise</span>
				<p>The final files. The client keeps the previews, and the vault opens when the invoice clears.</p>
			</div>
		</div>

		<div class="vs-row">
			<h2>The trial</h2>
			<div class="vs-cell">
				<span class="vs-who">Dubsado</span>
				<p>21 days of the full Premier plan, no credit card required.</p>
			</div>
			<div class="vs-cell vs-cell-mise">
				<span class="vs-who">Mise</span>
				<p>7 days, card required upfront.</p>
			</div>
		</div>

		<div class="vs-row">
			<h2>What it costs</h2>
			<div class="vs-cell">
				<span class="vs-who">Dubsado</span>
				<p>$335 a year for Starter or $525 a year for Premier, billed annually. Extra brands are $10 a month; extra users run up to $60 a month.</p>
			</div>
			<div class="vs-cell vs-cell-mise">
				<span class="vs-who">Mise</span>
				<p>$29, $49, or $99 a month — plus 3% when a client pays an invoice (2% on White-Label).</p>
			</div>
		</div>

		<div class="vs-row">
			<h2>How the client reaches the work</h2>
			<div class="vs-cell">
				<span class="vs-who">Dubsado</span>
				<p>A client portal for project access, alongside the proposals, forms, and emails the system sends.</p>
			</div>
			<div class="vs-cell vs-cell-mise">
				<span class="vs-who">Mise</span>
				<p>One link per project — no client account — where they approve the work, pay the invoice, and download the finals the moment it clears.</p>
			</div>
		</div>
	</section>

	<p class="vs-mech">
		If the problem is a business held together by inbox and memory, Dubsado is the bigger tool,
		and this page won't pretend otherwise. Mise answers a narrower question: how do the final
		files change hands? Here, they change hands when they're paid for — with the contract, the
		approvals, and the record in the same portal.
	</p>

	<a class="vs-cta" href="/signup">Start the 7-day free trial — card required, cancel anytime</a>

	<p class="vs-fine">
		Dubsado facts checked against dubsado.com on October 25, 2026. Mise is the client portal
		where final files unlock only when the invoice is paid.
	</p>
</main>

<style>
	.vs-wrap {
		max-width: 880px;
		margin: 0 auto;
		padding: 2.5rem 1.25rem 5rem;
		text-align: center;
	}
	.vs-brand {
		display: inline-flex;
		align-items: center;
		gap: 0.55rem;
		font-family: 'Fraunces', serif;
		font-weight: 600;
		font-size: var(--text-xl);
		letter-spacing: -0.01em;
		margin-bottom: 3.5rem;
	}
	.vs-kick {
		font-family: var(--font-ledger);
		font-size: var(--text-xs);
		font-weight: 600;
		letter-spacing: 0.22em;
		text-transform: uppercase;
		color: var(--gold);
		margin: 0 0 1.1rem;
	}
	h1 {
		font-family: 'Fraunces', serif;
		font-weight: 500;
		font-size: clamp(2rem, 5.4vw, 3.2rem);
		letter-spacing: -0.02em;
		line-height: 1.14;
		margin: 0 0 1.1rem;
	}
	.vs-lede {
		color: var(--ink-2);
		font-size: var(--text-lg);
		line-height: 1.6;
		max-width: 38rem;
		margin: 0 auto 2.5rem;
	}
	.vs-table {
		background: var(--fx-s1);
		border: 1px solid var(--fx-line);
		border-radius: 18px;
		padding: 1.5rem 2rem 2rem;
		text-align: left;
	}
	.vs-head {
		display: none;
	}
	.vs-row {
		padding: 1.4rem 0;
		border-bottom: 1px solid var(--fx-line);
	}
	.vs-row:last-child {
		border-bottom: 0;
		padding-bottom: 0.4rem;
	}
	.vs-row h2 {
		font-size: var(--text-2lg);
		font-weight: 600;
		line-height: 1.35;
		margin: 0 0 0.9rem;
	}
	.vs-cell {
		margin-bottom: 0.9rem;
	}
	.vs-cell:last-child {
		margin-bottom: 0;
	}
	.vs-who {
		display: block;
		font-family: var(--font-ledger);
		font-size: var(--text-xs);
		font-weight: 600;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--fx-mut);
		margin-bottom: 0.3rem;
	}
	.vs-cell-mise .vs-who {
		color: var(--gold);
	}
	.vs-cell p {
		color: var(--ink-2);
		font-size: var(--text-base);
		line-height: 1.55;
		margin: 0;
	}
	.vs-cell-mise p {
		color: var(--ink);
	}
	.vs-mech {
		font-size: var(--text-2lg);
		line-height: 1.6;
		color: var(--ink);
		max-width: 38rem;
		margin: 2.5rem auto 2rem;
	}
	.vs-cta {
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
	.vs-cta:hover {
		background: var(--ink);
	}
	.vs-fine {
		color: var(--ink-3);
		font-size: var(--text-md);
		line-height: 1.6;
		max-width: 34rem;
		margin: 2rem auto 0;
	}
	@media (min-width: 721px) {
		.vs-head {
			display: grid;
			grid-template-columns: 0.85fr 1fr 1fr;
			gap: 1.5rem;
			padding: 0.4rem 0 1rem;
			border-bottom: 1px solid var(--fx-line);
			font-family: var(--font-ledger);
			font-size: var(--text-xs);
			font-weight: 600;
			letter-spacing: 0.18em;
			text-transform: uppercase;
			color: var(--fx-mut);
		}
		.vs-row {
			display: grid;
			grid-template-columns: 0.85fr 1fr 1fr;
			gap: 1.5rem;
			align-items: start;
		}
		.vs-row h2 {
			margin: 0;
		}
		.vs-cell {
			margin-bottom: 0;
		}
		.vs-who {
			display: none;
		}
	}
	@media (max-width: 480px) {
		.vs-table {
			padding: 1.25rem 1.25rem 1.5rem;
		}
		.vs-brand {
			margin-bottom: 2.5rem;
		}
		.vs-cta {
			padding: 1rem 1.25rem;
		}
	}
</style>
