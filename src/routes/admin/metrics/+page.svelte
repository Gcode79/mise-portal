<script>
	import { formatMoney, formatPercent } from '$lib/metrics.js';

	/** @type {{ data: import('./$types').PageData }} */
	let { data } = $props();
</script>

<svelte:head>
	<title>Metrics — Mise Admin</title>
</svelte:head>

<main class="metrics">
	<h1>Business Metrics</h1>
	<p class="sub">Due diligence tracking — updated in real time from live data.</p>

	<section class="grid">
		<div class="card">
			<h2>MRR</h2>
			<p class="big">{formatMoney(data.mrrCents)}</p>
			<p class="note">Monthly Recurring Revenue</p>
		</div>
		<div class="card">
			<h2>ARR</h2>
			<p class="big">{formatMoney(data.arrCents)}</p>
			<p class="note">Annual Recurring Revenue</p>
		</div>
		<div class="card">
			<h2>Active Customers</h2>
			<p class="big">{data.activeCustomers}</p>
			<p class="note">of {data.totalUsers} total users</p>
		</div>
		<div class="card">
			<h2>Gross Margin</h2>
			<p class="big">{formatPercent(data.grossMargin)}</p>
			<p class="note">Target: 70–90%</p>
		</div>
	</section>

	<section>
		<h2>Plan Breakdown</h2>
		<table>
			<thead>
				<tr><th>Plan</th><th>Price/mo</th><th>Active</th><th>MRR</th></tr>
			</thead>
			<tbody>
				{#each Object.entries(data.planPrices) as [plan, cents]}
					<tr>
						<td>{plan}</td>
						<td>{formatMoney(cents)}</td>
						<td>{data.planCounts[plan] || 0}</td>
						<td>{formatMoney((data.planCounts[plan] || 0) * cents)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</section>

	<section>
		<h2>Post-Launch Metrics</h2>
		<p class="note">These require historical data and populate as it accumulates:</p>
		<ul>
			<li>Customer churn rate: {formatPercent(data.churnRate)} <span class="target">(target: &lt;7%/mo)</span></li>
			<li>Net Revenue Retention: {formatPercent(data.nrr)} <span class="target">(target: &gt;100%)</span></li>
			<li>LTV:CAC ratio: {data.ltvCac ?? '—'} <span class="target">(target: 3:1)</span></li>
			<li>DAU/MAU: {data.dauMau ?? '—'} <span class="target">(needs analytics)</span></li>
			<li>NPS: {data.nps ?? '—'} <span class="target">(target: &gt;30)</span></li>
		</ul>
	</section>
</main>

<style>
	.metrics { max-width: 900px; margin: 0 auto; padding: 2rem; }
	.sub { color: var(--muted); margin-bottom: 2rem; }
	.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 1rem; margin-bottom: 2rem; }
	.card { border: 1px solid var(--border); border-radius: 12px; padding: 1.5rem; background: var(--surface); }
	.card h2 { font-size: var(--text-md); text-transform: uppercase; color: var(--muted); margin: 0 0 0.5rem; }
	.big { font-size: 2rem; font-weight: 700; margin: 0; }
	.note { color: var(--muted); font-size: var(--text-md); margin: 0.5rem 0 0; }
	.target { color: var(--muted); font-size: var(--text-md); }
	table { width: 100%; border-collapse: collapse; margin: 1rem 0 2rem; }
	th, td { text-align: left; padding: 0.75rem; border-bottom: 1px solid var(--border); }
	th { color: var(--muted); font-size: var(--text-md); text-transform: uppercase; }
	ul { list-style: none; padding: 0; }
	li { padding: 0.5rem 0; border-bottom: 1px solid var(--border); }
</style>
