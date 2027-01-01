<!-- src/lib/components/FormShell.svelte
     The one form contract (Premium V2 — docs/interaction-states.md).
     Generalizes the dashboard/new + admin pattern: use:enhance drives
     idle → submitting → success | failure. While submitting, the whole
     fieldset disables — double-click, Enter-mashing, and
     refresh-resubmit cannot re-fire the action — the submit button
     swaps to a spinner + pending label, and aria-busy announces the
     state. Failure stays with the caller: the action's fail() payload
     re-renders through update(), and the page's own bindings preserve
     the entered values. An optional secondary submit (login's "Create
     account") rides the same form via formaction and disables with it.
     Button styling stays with the page (pass the page's button class);
     this component owns only the state machine, the fieldset reset,
     and the spinner. Theme tokens only. -->
<script>
	import { enhance } from '$app/forms';
	import { track } from '$lib/track.js';

	/**
	 * @type {{
	 *   action?: string,
	 *   submitLabel: string,
	 *   disabled?: boolean,
	 *   surface?: string,
	 *   onintent?: (kind: 'primary' | 'secondary') => void,
	 *   pendingLabel?: string,
	 *   submitClass?: string,
	 *   submitAction?: string,
	 *   secondaryAction?: string,
	 *   secondaryLabel?: string,
	 *   secondaryClass?: string,
	 *   class?: string,
	 *   children?: import('svelte').Snippet,
	 *   footer?: import('svelte').Snippet
	 * }}
	 */
	let {
		action = undefined,
		submitLabel,
		disabled = false,
		surface = undefined,
		onintent = undefined,
		pendingLabel = 'Working…',
		submitClass = '',
		submitAction = undefined,
		secondaryAction = undefined,
		secondaryLabel = undefined,
		secondaryClass = '',
		class: className = '',
		children,
		footer
	} = $props();

	let submitting = $state(false);
	/** Which submit button started the in-flight submit (intent events). */
	let intentKind = /** @type {'primary' | 'secondary'} */ ('primary');
</script>

<form
	method="POST"
	{action}
	class="form-shell {className}"
	aria-busy={submitting}
	use:enhance={() => {
		submitting = true;
		onintent?.(intentKind);
		return async ({ result, update }) => {
			// prd_error_shown (INSTRUMENTATION.md §2.3): the failure
			// state is a taxonomy event — error_code is the fail()
			// status class, NEVER the message text.
			if (result.type === 'failure') {
				track('prd_error_shown', { surface: surface ?? 'form', error_code: String(result.status ?? 'unknown') });
			}
			await update();
			submitting = false;
		};
	}}
>
	<!-- The page-level `disabled` gate (e.g. signup's terms checkbox)
	     disables only the submit buttons — never the fieldset, or the
	     very inputs the gate waits on would freeze with it. The
	     fieldset disables while submitting, and only then. -->
	<fieldset class="fs-fields" disabled={submitting}>
		{@render children?.()}
		<button type="submit" class={submitClass} formaction={submitAction} disabled={submitting || disabled} onclick={() => (intentKind = 'primary')}>
			{#if submitting}
				<span class="fs-spinner" aria-hidden="true"></span>
				{pendingLabel}
			{:else}
				{submitLabel}
			{/if}
		</button>
		{#if secondaryAction && secondaryLabel}
			<button type="submit" class={secondaryClass} formaction={secondaryAction} disabled={submitting || disabled} onclick={() => (intentKind = 'secondary')}>
				{secondaryLabel}
			</button>
		{/if}
		{@render footer?.()}
	</fieldset>
</form>

<style>
	.fs-fields {
		border: 0;
		margin: 0;
		padding: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: var(--fs-gap, 1rem);
	}
	.fs-spinner {
		display: inline-block;
		width: 14px;
		height: 14px;
		margin-right: 0.5rem;
		vertical-align: -2px;
		border: 2px solid var(--border-2);
		border-top-color: transparent;
		border-radius: 50%;
		animation: fs-spin 0.8s linear infinite;
	}
	@keyframes fs-spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
