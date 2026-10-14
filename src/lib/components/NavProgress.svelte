<script>
	// Route-change progress (affordance batch, 2026-10-13): the
	// dashboard→project transition measured ~2s with zero interim
	// feedback. A 2px Sky bar rides the top edge during REAL route
	// navigations, driven by SvelteKit's navigating state. Hash-only
	// hops — the project page's tab panels open via #hash — are
	// explicitly suppressed: panels have their own motion and must
	// never flash the bar.
	import { navigating } from '$app/state';

	/** @type {'idle' | 'loading' | 'done'} */
	let phase = $state('idle');
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let hideTimer;

	$effect(() => {
		// $app/state's navigating is a stable object — never null.
		// A navigation is in flight iff its `to` getter is non-null.
		const to = navigating.to;
		const from = navigating.from;
		const hashOnly =
			!!from &&
			!!to &&
			from.url.pathname === to.url.pathname &&
			from.url.search === to.url.search &&
			from.url.hash !== to.url.hash;
		if (to && !hashOnly) {
			clearTimeout(hideTimer);
			phase = 'loading';
		} else if (!to && phase === 'loading') {
			phase = 'done';
			hideTimer = setTimeout(() => {
				phase = 'idle';
			}, 240);
		}
	});
</script>

{#if phase !== 'idle'}
	<div class="nav-progress" class:done={phase === 'done'} aria-hidden="true">
		<div class="np-fill"></div>
	</div>
{/if}

<style>
	.nav-progress {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		height: 2px;
		z-index: 3000;
		pointer-events: none;
		opacity: 1;
		transition: opacity 150ms ease 60ms;
	}
	.nav-progress.done {
		opacity: 0;
	}
	.np-fill {
		height: 100%;
		/* --accent is the Sky action color: #7DD3FC dark, sky-600
		   (#0284C7) light — the prescribed values in both themes. */
		background: var(--accent);
		transform-origin: left;
		transform: scaleX(0);
		animation: np-creep 1100ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
	}
	.done .np-fill {
		animation: none;
		transform: scaleX(1);
		transition: transform 150ms cubic-bezier(0.22, 1, 0.36, 1);
	}
	@keyframes np-creep {
		0% {
			transform: scaleX(0);
		}
		30% {
			transform: scaleX(0.45);
		}
		100% {
			transform: scaleX(0.82);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.np-fill {
			animation: none;
			transform: scaleX(0.4);
		}
		.done .np-fill {
			transform: scaleX(1);
			transition: none;
		}
	}
</style>
