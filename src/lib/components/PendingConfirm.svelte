<!-- src/lib/components/PendingConfirm.svelte
     Money-return confirmation (Premium V2 — docs/interaction-states.md).
     Extracts the project page's checkout-return poll
     (routes/project/[id]/+page.svelte) into the shared component for
     any Stripe return. INVARIANT (MER-126): success renders ONLY on a
     server-confirmed state flip — the caller mounts this component
     because a return parameter was present, and the parameter starts
     the poll; it never asserts the outcome. The poll endpoint answers
     { confirmed: boolean } from backend state. On confirmation the
     component invalidateAll()s so the page re-renders from the same
     backend state. On timeout it says so honestly and offers a manual
     re-check — it never upgrades itself to success. A cancelled
     return renders cancelledText immediately: closing a checkout is
     not a claim about money, so there is nothing to confirm.
     Theme tokens only. -->
<script>
	import { invalidateAll } from '$app/navigation';

	/**
	 * @type {{
	 *   pollUrl: string,
	 *   pendingText: string,
	 *   confirmedText: string,
	 *   cancelledText?: string,
	 *   cancelled?: boolean,
	 *   timeoutText?: string,
	 *   intervalMs?: number,
	 *   maxAttempts?: number
	 * }}
	 */
	let {
		pollUrl,
		pendingText,
		confirmedText,
		cancelledText = 'Checkout was canceled. No charges were made.',
		cancelled = false,
		timeoutText = 'Still confirming with our payment provider — this can take a moment. Your plan activates as soon as the payment lands; you can keep working.',
		intervalMs = 2500,
		maxAttempts = 12
	} = $props();

	/** @type {'cancelled' | 'pending' | 'confirmed' | 'unconfirmed'} */
	let state = $state(cancelled ? 'cancelled' : 'pending');
	let runId = 0;

	async function poll(/** @type {number} */ id) {
		state = 'pending';
		for (let attempt = 0; attempt < maxAttempts; attempt++) {
			if (id !== runId) return;
			try {
				const res = await fetch(pollUrl);
				if (res.ok) {
					const body = await res.json();
					if (body?.confirmed) {
						state = 'confirmed';
						// Re-render the page from the same backend state,
						// THEN strip the return parameters: the parent
						// mounts this component from those parameters, so
						// stripping first would unmount the confirmation.
						// (The project page strips up front because its
						// banner is DOM-driven, not data-driven.)
						await invalidateAll();
						window.history.replaceState({}, '', window.location.pathname);
						return;
					}
				}
			} catch {
				// Transient failure — keep polling until the attempts run out.
			}
			await new Promise((r) => setTimeout(r, intervalMs));
		}
		if (id !== runId) return;
		// One last re-read before the honest timeout copy — the flip may
		// have landed between the final poll and now (project pattern).
		// The return parameters stay: a refresh re-runs the poll.
		await invalidateAll();
		state = 'unconfirmed';
	}

	$effect(() => {
		if (cancelled) {
			state = 'cancelled';
			// Nothing to confirm and nothing to re-read — strip the
			// return parameter so a refresh doesn't replay the banner.
			window.history.replaceState({}, '', window.location.pathname);
			return;
		}
		const id = ++runId;
		poll(id);
		return () => {
			runId++;
		};
	});
</script>

{#if state === 'confirmed'}
	<div class="pc-banner pc-success" role="status">{confirmedText}</div>
{:else if state === 'cancelled'}
	<div class="pc-banner pc-cancelled" role="status">{cancelledText}</div>
{:else if state === 'unconfirmed'}
	<div class="pc-banner pc-pending" role="status">
		<span>{timeoutText}</span>
		<button type="button" class="pc-recheck" onclick={() => poll(++runId)}>Check again</button>
	</div>
{:else}
	<div class="pc-banner pc-pending" role="status">
		<span class="pc-spinner" aria-hidden="true"></span>
		<span>{pendingText}</span>
	</div>
{/if}

<style>
	.pc-banner {
		padding: 0.75rem 1rem;
		border-radius: var(--radius-control);
		font-size: var(--text-md);
		border: 1px solid var(--border);
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.pc-success {
		background: var(--ok-quiet);
		color: var(--ok);
		border-color: var(--ok-line);
	}
	.pc-pending {
		background: var(--warn-quiet);
		color: var(--warn);
		border-color: var(--warn-line);
	}
	.pc-cancelled {
		background: var(--err-quiet);
		color: var(--err);
		border-color: var(--err-line);
	}
	.pc-spinner {
		display: inline-block;
		width: 14px;
		height: 14px;
		flex: none;
		border: 2px solid var(--warn-line);
		border-top-color: transparent;
		border-radius: 50%;
		animation: pc-spin 0.8s linear infinite;
	}
	@keyframes pc-spin {
		to {
			transform: rotate(360deg);
		}
	}
	.pc-recheck {
		background: none;
		border: 1px solid var(--warn-line);
		border-radius: var(--radius-control);
		color: inherit;
		font: inherit;
		font-weight: 600;
		padding: 0.25rem 0.75rem;
		cursor: pointer;
	}
</style>
