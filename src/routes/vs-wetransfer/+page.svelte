<svelte:head>
	<title>WeTransfer vs Mise — when the files change hands — Mise</title>
	<meta
		name="description"
		content="WeTransfer delivers the files when the link is sent. Mise delivers them when they're paid for. One honest contrast: what the client can download before paying, and what you hold if they don't."
	/>
</svelte:head>

<main class="vs-wrap">
	<a class="vs-brand" href="/" aria-label="Mise home">
		<img src="/images/mise-tunnel-mark.png" alt="" width="26" height="26" />
		<span>Mise</span>
	</a>

	<p class="vs-kick">WeTransfer vs Mise</p>
	<h1>WeTransfer delivers the files. Mise delivers them when they're paid for.</h1>
	<p class="vs-lede">
		Send a transfer link and the delivery is finished — the client has the files, and the invoice
		becomes a separate errand, paid on trust. Mise keeps the two in one place: the client watches
		previews in their portal, and the final files unlock the moment the invoice clears.
	</p>

	<section class="vs-table" aria-label="Comparison">
		<div class="vs-head" aria-hidden="true">
			<span></span>
			<span>WeTransfer</span>
			<span>Mise</span>
		</div>

		<div class="vs-row">
			<h2>What the client can download before paying</h2>
			<div class="vs-cell">
				<span class="vs-who">WeTransfer</span>
				<p>The full files, through the download link — no account needed to receive them. Unless you price the transfer — that's the next row.</p>
			</div>
			<div class="vs-cell vs-cell-mise">
				<span class="vs-who">Mise</span>
				<p>Previews only. The final files stay locked in the vault.</p>
			</div>
		</div>

		<div class="vs-row">
			<h2>Getting paid before the files move</h2>
			<div class="vs-cell">
				<span class="vs-who">WeTransfer</span>
				<p>Now built in: add a price to a transfer and the recipient pays before it downloads. Their pricing table lists it with "No platform fees" on every plan, Free included — though the Free plan's own terms say it is for non-commercial use.</p>
			</div>
			<div class="vs-cell vs-cell-mise">
				<span class="vs-who">Mise</span>
				<p>The same idea, at project scale: the invoice itself is the gate, and it lives inside the project — with the contract, the approvals, the milestones, and the record of all of it.</p>
			</div>
		</div>

		<div class="vs-row">
			<h2>When final files change hands</h2>
			<div class="vs-cell">
				<span class="vs-who">WeTransfer</span>
				<p>As soon as the link is sent — delivery is the first step, payment a later one.</p>
			</div>
			<div class="vs-cell vs-cell-mise">
				<span class="vs-who">Mise</span>
				<p>When the invoice clears. Delivery and payment are the same event.</p>
			</div>
		</div>

		<div class="vs-row">
			<h2>What you hold if the client never pays</h2>
			<div class="vs-cell">
				<span class="vs-who">WeTransfer</span>
				<p>Nothing — the finished files are already delivered.</p>
			</div>
			<div class="vs-cell vs-cell-mise">
				<span class="vs-who">Mise</span>
				<p>The final files. The client keeps the previews, and nothing more moves.</p>
			</div>
		</div>

		<div class="vs-row">
			<h2>What it is built for</h2>
			<div class="vs-cell">
				<span class="vs-who">WeTransfer</span>
				<p>Moving files — send and share with anyone via email or a download link.</p>
			</div>
			<div class="vs-cell vs-cell-mise">
				<span class="vs-who">Mise</span>
				<p>The studio's client portal — the project, its invoices, and the locked vault in one place.</p>
			</div>
		</div>

		<div class="vs-row">
			<h2>What it costs</h2>
			<div class="vs-cell">
				<span class="vs-who">WeTransfer</span>
				<p>A free tier (up to 3 GB a month, 10 transfers), with paid plans from $10 a month.</p>
			</div>
			<div class="vs-cell vs-cell-mise">
				<span class="vs-who">Mise</span>
				<p>From $29 a month, and 3% when a client pays an invoice.</p>
			</div>
		</div>
	</section>

	<p class="vs-mech">
		Nothing here knocks a good transfer tool doing its job — and priced transfers close the
		timing gap for a single link. What they don't carry is the project around the payment: the
		signed contract, the approvals, the milestones, the record. In Mise the payment that unlocks
		the files is the project's own invoice, inside the same portal — not a toll on a download.
	</p>

	<a class="vs-cta" href="/signup">Start the 7-day free trial — card required, cancel anytime</a>

	<p class="vs-fine">
		WeTransfer facts checked against wetransfer.com on October 23 and 25, 2026. Mise is the client portal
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
