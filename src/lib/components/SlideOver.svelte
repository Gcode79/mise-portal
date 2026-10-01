<!-- src/lib/components/SlideOver.svelte
     Site-wide slide-over panel. Rendered once in the root layout; any page
     opens it via the slideOver store or the `slideover` link action.
     Same panel language as the client-portal preview that proved it:
     right-docked, scrim behind, X / click-outside / Escape to dismiss,
     "Open in new tab" escape hatch, 220ms decisive entry, full-screen on
     mobile. Links inside the panel navigate the frame, so a back arrow
     appears once there is somewhere to go back to, and the title and
     "Open in new tab" always describe the frame's real location. -->
<script>
	import { slideOver } from '$lib/slideover.svelte.js';

	let /** @type {HTMLButtonElement | null} */ closeBtn = $state(null);
	let /** @type {HTMLIFrameElement | null} */ frame = $state(null);

	$effect(() => {
		if (!slideOver.isOpen) return;
		document.documentElement.style.overflow = 'hidden';
		closeBtn?.focus();
		/** @param {KeyboardEvent} e */
		const onKey = (e) => {
			if (e.key === 'Escape') slideOver.close();
		};
		window.addEventListener('keydown', onKey);
		return () => {
			document.documentElement.style.overflow = '';
			window.removeEventListener('keydown', onKey);
		};
	});

	// Keep the panel chrome honest: links inside the frame navigate it, so
	// the back arrow, title, and "Open in new tab" follow the frame's real
	// location. Same-origin only — a cross-origin frame keeps last known.
	function onFrameLoad() {
		let url = slideOver.currentUrl;
		let docTitle = '';
		try {
			url = frame?.contentWindow?.location.href ?? url;
			docTitle = frame?.contentDocument?.title ?? '';
		} catch {
			/* cross-origin: keep last known entry */
		}
		if (url) slideOver.trackNavigation(url, docTitle);
	}
</script>

{#if slideOver.isOpen}
	<div class="so-backdrop" role="presentation" onclick={() => slideOver.close()}></div>
	<div class="so-panel" role="dialog" aria-modal="true" aria-label={slideOver.title || 'Preview'}>
		<header class="so-panel-header">
			<div class="so-panel-title">
				{#if slideOver.canGoBack}
					<button
						type="button"
						class="so-back"
						onclick={() => slideOver.goBack()}
						aria-label="Back to previous view"
					>←</button>
				{/if}
				<div>
					<h2>{slideOver.title || 'Preview'}</h2>
					{#if slideOver.subtitle}<p>{slideOver.subtitle}</p>{/if}
				</div>
			</div>
			<div class="so-panel-actions">
				<a href={slideOver.currentUrl} target="_blank" rel="noopener" class="so-open-tab">Open in new tab</a>
				<button
					type="button"
					class="so-close"
					onclick={() => slideOver.close()}
					bind:this={closeBtn}
					aria-label="Close preview"
				>✕</button>
			</div>
		</header>
		<iframe
			bind:this={frame}
			src={slideOver.src}
			onload={onFrameLoad}
			title={slideOver.title || 'Preview'}
			class="so-frame"
		></iframe>
	</div>
{/if}

<style>
	.so-backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.6);
		backdrop-filter: blur(8px);
		z-index: 9990;
		animation: soFade 0.18s ease-out;
	}
	.so-panel {
		position: fixed;
		z-index: 9991;
		top: 1rem;
		right: 1rem;
		bottom: 1rem;
		width: min(880px, calc(100vw - 2rem));
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: 16px;
		box-shadow: 0 1.5rem 4rem rgba(0, 0, 0, 0.5);
		display: flex;
		flex-direction: column;
		overflow: hidden;
		animation: soSlideIn var(--dur-modal) var(--ease-out);
	}
	.so-panel-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding: 1rem 1.25rem;
		border-bottom: 1px solid var(--border);
		flex-shrink: 0;
	}
	.so-panel-header h2 { margin: 0; font-size: 1rem; font-weight: 600; color: var(--ink); }
	.so-panel-header p { margin: 0.15rem 0 0; font-size: 0.78rem; color: var(--ink-3); }
	.so-panel-title { display: flex; align-items: center; gap: 0.6rem; min-width: 0; }
	.so-back {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 2rem;
		height: 2rem;
		border-radius: 8px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--ink-3);
		font-size: 1rem;
		line-height: 1;
		cursor: pointer;
		flex-shrink: 0;
		transition: background 0.2s, color 0.2s, border-color 0.2s;
	}
	.so-back:hover { background: var(--surface-2); color: var(--ink); border-color: var(--border); }
	.so-panel-actions { display: flex; align-items: center; gap: 0.6rem; flex-shrink: 0; }
	.so-open-tab {
		background: var(--surface-2);
		color: var(--ink-3);
		border: 1px solid var(--border);
		padding: 0.4rem 0.8rem;
		border-radius: 8px;
		font-size: 0.8125rem;
		text-decoration: none;
		transition: background 0.2s, color 0.2s;
	}
	.so-open-tab:hover { background: var(--surface-3); color: var(--ink); }
	.so-close {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 2rem;
		height: 2rem;
		border-radius: 8px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--ink-3);
		font-size: 0.9rem;
		cursor: pointer;
		transition: background 0.2s, color 0.2s, border-color 0.2s;
	}
	.so-close:hover { background: var(--surface-2); color: var(--ink); border-color: var(--border); }
	.so-frame { flex: 1; width: 100%; min-height: 0; border: 0; background: var(--bg); }
	@keyframes soSlideIn { from { transform: translateX(4rem); opacity: 0; } to { transform: none; opacity: 1; } }
	@keyframes soFade { from { opacity: 0; } to { opacity: 1; } }
	@media (max-width: 640px) {
		.so-panel { top: 0; right: 0; bottom: 0; width: 100vw; border: 0; border-radius: 0; }
		.so-panel-header p { display: none; }
	}
</style>
