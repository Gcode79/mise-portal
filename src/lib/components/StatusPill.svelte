<!-- src/lib/components/StatusPill.svelte
     The status pill system (UI mirror Phase 1). Short-caps pills, theme
     tokens only. Variant = tone; label = the words. The set the product
     speaks in: PAID / PENDING / OVERDUE / DONE / LOCKED / RELEASED. -->
<script>
	/**
	 * @type {{
	 *   variant?: 'paid' | 'pending' | 'overdue' | 'done' | 'locked' | 'released' | 'neutral',
	 *   label: string
	 * }}
	 */
	let { variant = 'neutral', label } = $props();
</script>

<span class="status-pill" data-variant={variant}>{label}</span>

<style>
	.status-pill {
		display: inline-flex;
		align-items: center;
		font-size: var(--text-2xs);
		font-weight: 700;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		padding: 0.25rem 0.625rem;
		border-radius: 9999px;
		border: 1px solid var(--border-2);
		background: var(--surface-2);
		color: var(--ink-2);
		white-space: nowrap;
		line-height: 1;
		/* Variant changes (Locked → Released, Awaiting → Paid) settle
		   instead of snapping. Duration-based, so the theme.css global
		   reduced-motion kill-switch (transition-duration: 0.01ms
		   !important) collapses it for reduced-motion users. */
		transition: background-color var(--dur-pop) var(--ease-out), color var(--dur-pop) var(--ease-out);
	}
	.status-pill[data-variant='paid'],
	.status-pill[data-variant='released'] {
		background: var(--ok-quiet);
		color: var(--ok);
		border-color: var(--ok-line);
	}
	.status-pill[data-variant='pending'],
	.status-pill[data-variant='locked'] {
		background: var(--warn-quiet);
		color: var(--warn);
		border-color: var(--warn-line);
	}
	.status-pill[data-variant='overdue'] {
		background: var(--err-quiet);
		color: var(--err);
		border-color: var(--err-line);
	}
	.status-pill[data-variant='done'] {
		background: var(--surface-2);
		color: var(--ink-2);
		border-color: var(--border-2);
	}
</style>
