<script>
	let released = $state(false);
</script>

<section class="proof" class:released aria-label="Interactive delivery example">
	<div class="bar">
		<span class="example"><span class="dot"></span> Sample project</span>
		<span>Client view</span>
	</div>
	<div class="inside">
		<div class="heading">
			<h2>Solstice Studio</h2>
			<svg aria-hidden="true" viewBox="0 0 32 32" width="32" height="32">
				{#each Array(20) as _, i}
					<path d="M16 1V10" stroke="currentColor" stroke-width="1.6" transform={'rotate(' + i*18 + ' 16 16)'} />
				{/each}
			</svg>
		</div>
		<p class="caption">Summer campaign &nbsp; / &nbsp; Final delivery</p>
		<div class="art" aria-hidden="true">
			<img src="/images/solstice-series.svg" width="600" height="208" alt="" />
			<div class="status">
				<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<rect x="4" y="10" width="16" height="12" rx="3"/>
					<path d={released ? 'M7 10V7a5 5 0 0 1 10 0' : 'M7 10V7a5 5 0 0 1 10 0v3'}/>
				</svg>
				{released ? 'Finals released' : 'Preview only'}
			</div>
		</div>
		<div class="row">
			<span>Contract</span><span class="complete">✓ &nbsp; Signed</span>
		</div>
		<div class="row">
			<span>Final invoice</span><strong>$1,200.00 <span class="state">{released ? 'Paid' : 'Due'}</span></strong>
		</div>
		<div class="delivery" aria-live="polite" aria-atomic="true">
			<span class="symbol" aria-hidden="true">{released ? '✓' : '↓'}</span>
			<div><b>{released ? 'Final files available' : 'Final files locked'}</b>
				<p>{released ? 'Payment confirmed. The client can download.' : 'The vault unlocks when payment clears.'}</p>
			</div>
		</div>
		<button type="button" onclick={() => released = !released}>
			{released ? 'Reset demo' : 'Simulate payment'}
			<span aria-hidden="true">{released ? '↺' : '→'}</span>
		</button>
	</div>
</section>

<style>
	* {box-sizing:border-box;margin:0}
	.proof{--pad:clamp(18px,2vw,30px);width:100%;color:var(--sample-ink);background:var(--sample-canvas);border-radius:20px;overflow:hidden;box-shadow:0 0 0 1px var(--sample-rim),0 0 0 8px var(--sample-halo),0 32px 75px var(--sample-shadow);font:500 .88rem/1.45 Montserrat,sans-serif;text-align:left}
	.bar,.heading,.row,.example,.status,.delivery,button{display:flex;align-items:center}
	.bar,.heading,.row,button{justify-content:space-between}
	.bar{padding:13px var(--pad);font-size:var(--text-2xs);letter-spacing:.12em;text-transform:uppercase;font-weight:650;background:var(--sample-dark);color:var(--sample-cream)}
	.dot{display:inline-block;background:var(--sample-dot);width:7px;height:7px;border-radius:50%;margin-right:10px}
	.inside{padding:var(--pad);padding-top:20px}
	h2{font:600 clamp(1.85rem,3vw,2.55rem)/1.05 'Cormorant Garamond',serif;letter-spacing:-.045em}
	.heading svg{color:var(--sample-sun)}
	.caption,.delivery p{font-size:var(--text-sm);color:var(--sample-muted)}
	.caption{margin-top:4px}
	.art{position:relative;margin:18px 0 8px;border-radius:8px;overflow:hidden}
	img{display:block;width:100%;height:auto;transition:filter .45s}
	.status{position:absolute;bottom:10px;left:10px;gap:6px;color:white;background:var(--sample-overlay);border-radius:6px;padding:6px 10px;font-size:var(--text-xs);font-weight:600}
	.row{border-bottom:1px solid var(--sample-border);padding:13px 0;gap:10px;flex-wrap:wrap}
	.complete,.released .state{color:var(--sample-success-text);font-weight:650}
	.state{background:var(--sample-sand);color:var(--sample-due);font:600 .74rem Montserrat,sans-serif;padding:4px 9px;border-radius:20px;margin-left:5px}
	.delivery{gap:12px;padding:17px 0}
	.symbol{display:grid;place-items:center;flex:none;width:36px;height:36px;border-radius:50%;background:var(--sample-paper);font-size:var(--text-xl)}
	.released .symbol,.released .state{background:var(--sample-mint);color:var(--sample-success-text)}
	.released .status,.released button{background:var(--sample-success)}
	button{background:var(--sample-dark);color:white;cursor:pointer;border:none;padding:10px 18px;border-radius:9px;min-height:48px;width:100%;font:600 .89rem Montserrat,sans-serif;transition:background .25s}
	button:hover{background:var(--sample-body)}
	button:focus-visible{outline:3px solid var(--sample-focus);outline-offset:3px}
	button span{font-size:var(--text-xl)}
	@media(prefers-reduced-motion:no-preference){
		.released .symbol{animation:confirm .4s ease-out}
		.released img{filter:saturate(1.2) brightness(1.05)}
		@keyframes confirm{from{transform:scale(.7)}70%{transform:scale(1.1)}}
	}
	@media(max-width:540px){
		.proof{--pad:16px;font-size:var(--text-sm);border-radius:14px}
		.bar{font-size:var(--text-2xs);padding-block:11px}
		.heading svg{width:26px}
		.inside{padding-top:14px}
		.art{margin:12px 0 4px}
		.row{padding:10px 0}
		.delivery{padding:13px 0;gap:9px}
		.delivery p,.caption{font-size:var(--text-xs)}
		.symbol{width:29px;height:29px}
	}
</style>
