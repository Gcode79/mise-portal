<!-- src/lib/components/ActivityRail.svelte
     UI mirror — the Activity Timeline rail (governing study, addendum #3).
     A FULL-HEIGHT side panel: header + collapse chevron; entries carry the
     time in its own left column, a node on one continuous line, a bold
     title, and a 1–2 line detail truncated with ellipsis. Dense by design
     (~9–10 milestones visible at once); the list scrolls internally, the
     page never scrolls for the rail. Events are project_activities rows —
     server-written facts only; client viewers get the client-safe subset
     (see activityFeed.js). On narrow screens the rail stacks in flow and
     starts collapsed to a header bar. -->
<script>
	import { onMount } from 'svelte';
	import { buildRailEntries } from '$lib/activityFeed.js';

	/**
	 * @type {{
	 *   activities?: Array<any>,
	 *   isClient?: boolean,
	 *   title?: string
	 * }}
	 */
	let { activities = [], isClient = false, title = 'Activity' } = $props();

	let entries = $derived(buildRailEntries(activities, { isClient }));
	let collapsed = $state(false);

	onMount(() => {
		if (window.matchMedia('(max-width: 1100px)').matches) collapsed = true;
	});

	// Desktop: the rail owns the right edge, so the page composes beside it
	// (edge to edge: sidebar + content + rail) and the PAGE does not scroll —
	// the content column scrolls internally (H1, demo shell: viewport
	// height, overflow hidden). Narrow screens render the rail in flow —
	// no body offset, no scroll lock there.
	$effect(() => {
		const mq = window.matchMedia('(min-width: 1101px)');
		const apply = () => {
			document.body.style.paddingRight = mq.matches ? (collapsed ? '52px' : '320px') : '';
			document.body.style.overflow = mq.matches ? 'hidden' : '';
		};
		apply();
		mq.addEventListener('change', apply);
		return () => {
			mq.removeEventListener('change', apply);
			document.body.style.paddingRight = '';
			document.body.style.overflow = '';
		};
	});
</script>

<aside class="activity-rail" class:collapsed aria-label="Activity timeline">
	<header class="ar-head">
		<h2>{title}</h2>
		<button
			type="button"
			class="ar-chev"
			onclick={() => (collapsed = !collapsed)}
			aria-expanded={!collapsed}
			aria-label={collapsed ? 'Expand activity timeline' : 'Collapse activity timeline'}
		>{collapsed ? '‹' : '›'}</button>
	</header>

	{#if !collapsed}
		<div class="ar-list">
			{#if entries.length === 0}
				<p class="ar-empty">{#if isClient}No activity yet. Updates from your studio will appear here.{:else}No activity yet. Upload a file, issue an invoice, or send a contract — it lands here.{/if}</p>
			{:else}
				{#each entries as e, i (e.id ?? i)}
					<div class="ar-entry">
						<div class="ar-time">{e.day === 'Today' ? e.time : e.day}</div>
						<div class="ar-spine">
							<span class="ar-dot" data-tone={e.tone} class:live={i === 0 && e.tone === 'success'}></span>
						</div>
						<div class="ar-body">
							<p class="ar-title">{e.title}</p>
							{#if e.detail}<p class="ar-detail">{e.detail}</p>{/if}
						</div>
					</div>
				{/each}
			{/if}
		</div>
	{/if}
</aside>

<style>
	.activity-rail {
		position: fixed;
		right: 0;
		top: 0;
		bottom: 0;
		width: 320px;
		z-index: 40;
		background: var(--bg-soft);
		border-left: 1px solid var(--border);
		display: flex;
		flex-direction: column;
	}
	.activity-rail.collapsed { width: 52px; }
	.ar-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 1.125rem 1.25rem 1rem;
		flex-shrink: 0;
	}
	/* Desktop collapsed = a slim strip: chevron only, title hidden. */
	@media (min-width: 1101px) {
		.activity-rail.collapsed .ar-head { justify-content: center; padding: 1.125rem 0.25rem 0.875rem; }
		.activity-rail.collapsed .ar-head h2 { display: none; }
	}
	.ar-head h2 { margin: 0; font-size: var(--text-base); font-weight: 600; color: var(--ink); }
	.ar-chev {
		background: var(--surface-2);
		border: 1px solid var(--border-2);
		color: var(--ink-3);
		width: 26px;
		height: 26px;
		border-radius: 7px;
		cursor: pointer;
		font-size: var(--text-md);
		line-height: 1;
		flex-shrink: 0;
	}
	.ar-chev:hover { color: var(--ink); }
	.ar-list { flex: 1; overflow-y: auto; padding: 0.25rem 1.25rem 1.25rem; }
	.ar-empty { margin: 0; font-size: var(--text-sm); color: var(--ink-4); }
	/* Preview v3.3 density (R1): 48px time + 24px spine grid, 7px
	   vertical rhythm, one continuous green-tinted line at the
	   preview's exact 59px offset, 11px nodes, single-line time. */
	.ar-entry {
		display: grid;
		grid-template-columns: 3rem 1.5rem 1fr;
		gap: 0;
		position: relative;
		padding: 0.4375rem 0;
	}
	/* The one continuous line: runs through the spine column, stopping at
	   the last node. */
	.ar-entry::before {
		content: '';
		position: absolute;
		left: calc(3rem + 0.75rem - 1px);
		top: 0.55rem;
		bottom: -0.2rem;
		width: 2px;
		background: var(--border-2);
	}
	.ar-entry:last-child::before { display: none; }
	.ar-time {
		font-size: var(--text-2xs);
		color: var(--ink-4);
		text-align: right;
		white-space: nowrap;
		padding-top: 0.0625rem;
	}
	.ar-spine { display: flex; justify-content: center; position: relative; z-index: 1; }
	.ar-dot {
		width: 11px;
		height: 11px;
		border-radius: 50%;
		border: 2px solid var(--bg-soft);
		background: #3f3f46;
		margin-top: 0.125rem;
		flex-shrink: 0;
		box-sizing: content-box;
	}
	.ar-dot[data-tone='success'] { background: var(--ok); }
	.ar-dot[data-tone='warning'] { background: var(--warn); }
	.ar-dot[data-tone='danger'] { background: var(--err); }
	.ar-dot[data-tone='info'] { background: var(--accent); }
	.ar-dot.live { box-shadow: 0 0 0 3px var(--ok-quiet); }
	.ar-body { min-width: 0; }
	.ar-title { margin: 0; font-size: var(--text-sm); font-weight: 600; color: var(--ink); line-height: 1.35; }
	.ar-detail {
		margin: 0.15rem 0 0;
		font-size: var(--text-xs);
		line-height: 1.45;
		color: var(--ink-4);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	@media (max-width: 1100px) {
		.activity-rail {
			/* IF-4: at this breakpoint the page shells become flex
			   columns; order 99 puts the rail AFTER the primary
			   content instead of ahead of it (its DOM position
			   precedes the main column). Desktop's fixed rail
			   never sees this rule. */
			order: 99;
			position: static;
			width: auto;
			height: auto;
			max-height: 480px;
			border-left: 0;
			border: 1px solid var(--border);
			border-radius: var(--radius-card);
			margin-top: 1.375rem;
		}
		.activity-rail.collapsed { width: auto; max-height: none; }
	}
</style>
