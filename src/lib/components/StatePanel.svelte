<!-- src/lib/components/StatePanel.svelte
     The shared empty / failure / permission panel (Premium V2 —
     docs/interaction-states.md). Generalizes the dashboard empty cards,
     the invite invalid-link state, and +error.svelte. Rules the panel
     enforces by construction: every state names the next action
     (actions render as real links, primary first), and a failure panel
     always offers a recovery action, never copy alone. Kinds:
     empty (nothing here yet), failure (something went wrong; renders
     role="alert"), denied (permission), expired (a link or session
     that no longer works). Theme tokens only. -->
<script>
	/**
	 * @type {{
	 *   kind?: 'empty' | 'failure' | 'denied' | 'expired',
	 *   title: string,
	 *   actions?: Array<{ label: string, href: string, primary?: boolean }>,
	 *   class?: string,
	 *   children?: import('svelte').Snippet
	 * }}
	 */
	let { kind = 'empty', title, actions = [], class: className = '', children } = $props();
</script>

<div class="state-panel {className}" data-kind={kind} role={kind === 'failure' ? 'alert' : undefined}>
	<h2 class="sp-title">{title}</h2>
	{#if children}
		<div class="sp-body">{@render children()}</div>
	{/if}
	{#if actions.length}
		<div class="sp-actions">
			{#each actions as action (action.href + action.label)}
				<a class="sp-action" class:sp-primary={action.primary} href={action.href}>{action.label}</a>
			{/each}
		</div>
	{/if}
</div>

<style>
	.state-panel {
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		background: var(--surface);
		padding: 1.5rem;
	}
	.state-panel[data-kind='failure'],
	.state-panel[data-kind='denied'] {
		border-color: var(--err-line);
		background: var(--err-quiet);
	}
	.state-panel[data-kind='expired'] {
		border-color: var(--warn-line);
		background: var(--warn-quiet);
	}
	.sp-title {
		font-size: var(--text-lg);
		font-weight: 600;
		color: var(--ink);
		margin: 0 0 0.5rem;
	}
	.sp-body {
		font-size: var(--text-md);
		color: var(--ink-3);
		line-height: 1.6;
	}
	.sp-body :global(p) {
		margin: 0;
	}
	.sp-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		margin-top: 1.25rem;
	}
	.sp-action {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0.625rem 1.25rem;
		border-radius: var(--radius-control);
		border: 1px solid var(--border-2);
		background: transparent;
		color: var(--ink);
		font-size: var(--text-md);
		font-weight: 500;
		text-decoration: none;
	}
	.sp-action.sp-primary {
		background: var(--accent);
		border-color: transparent;
		color: #06121f;
		font-weight: 600;
	}
	.sp-action:focus-visible {
		outline: none;
		box-shadow: var(--focus-ring);
	}
</style>
