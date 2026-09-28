<!-- src/routes/project/[id]/+page.svelte -->
<script>
	let { data, form } = $props();
</script>

<div style="max-width: 56rem; margin: 0 auto; padding: 1.5rem; background-color: #f9fafb; min-height: 100vh; font-family: sans-serif;">
	{#if data.error}
		<p class="error-text">{data.error}</p>
	{:else}
	<header style="margin-bottom: 2rem; border-bottom: 1px solid #e5e7eb; padding-bottom: 1rem;">
		<h1 style="font-size: 1.875rem; font-weight: bold; color: #111827; margin: 0;">
			{data.project?.project_name ?? 'Client Portal Project'}
		</h1>
		<p style="color: #6b7280; margin-top: 0.5rem;">Review your latest uploaded files and documents.</p>
	</header>

	<div style="background-color: white; border-radius: 0.5rem; box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.1); border: 1px solid #e5e7eb; padding: 1.5rem;">
		<h2 style="font-size: 1.25rem; font-weight: 600; margin-bottom: 1rem; color: #1f2937; margin-top: 0;">
			{data.deliverable?.title ?? 'Primary Logo v1'}
		</h2>

		<!-- The Asset Viewer -->
		<div style="background-color: #f3f4f6; border-radius: 0.5rem; aspect-ratio: 16 / 9; display: flex; align-items: center; justify-content: center; margin-bottom: 1.5rem; overflow: hidden;">
			{#if data.deliverable?.file_url}
				<img src={data.deliverable.file_url} alt="Deliverable Preview" style="object-fit: contain; width: 100%; height: 100%;" />
			{:else}
				<span style="color: #9ca3af;">Loading asset preview...</span>
			{/if}
		</div>

		<!-- The Approval Engine -->
		{#if data.deliverable?.status === 'pending_approval' && !form?.success}
			<div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 1rem;">
				<p style="font-size: 0.875rem; color: #4b5563; margin: 0; max-width: 60%;">
					Please review the asset above. If it meets your requirements, click approve.
				</p>

				<form method="POST" action="?/approve" style="display: flex; gap: 1rem; margin: 0;">
					<input type="hidden" name="deliverable_id" value={data.deliverable?.id} />

					<button type="button" style="padding: 0.5rem 1.5rem; border: 1px solid #d1d5db; border-radius: 0.25rem; color: #374151; font-weight: 500; background-color: transparent; cursor: pointer;">
						Request Revision
					</button>
					<!-- Submitting this triggers the server action, updating the DB and firing the Queue -->
					<button type="submit" style="padding: 0.5rem 1.5rem; background-color: #2563eb; color: white; font-weight: 600; border-radius: 0.25rem; border: none; cursor: pointer;">
						Approve Asset
					</button>
				</form>
			</div>

			{#if form?.error}
				<p style="color: #ef4444; margin-top: 1rem; font-size: 0.875rem; font-weight: 500;">{form.error}</p>
			{/if}

		{:else if form?.success || data.deliverable?.status === 'approved'}
			<!-- Post-Approval "Living Brand Guide" View -->
			<div style="display: flex; align-items: center; gap: 0.75rem; background-color: #f0fdf4; border: 1px solid #bbf7d0; padding: 1rem; border-radius: 0.5rem;">
				<div style="background-color: #d1fae5; color: #065f46; padding: 0.25rem 0.75rem; border-radius: 9999px; font-weight: bold; font-size: 0.875rem;">
					✓ Approved
				</div>
				<p style="font-size: 0.875rem; color: #065f46; margin: 0;">This asset has been approved and moved to your Living Brand Guide.</p>
			</div>
		{:else}
			<!-- Fallback if no pending deliverable is found -->
			<div style="padding: 2rem; text-align: center; color: #6b7280; font-size: 0.875rem;">
				No pending assets to review for this project.
			</div>
		{/if}
	</div>
	{/if}
</div>

<style>
	/* Matches this page's light theme, not the dark login shell. */
	.error-text {
		background: #fef2f2;
		border: 1px solid #fecaca;
		border-radius: 0.5rem;
		color: #b91c1c;
		font-size: 0.875rem;
		line-height: 1.5;
		margin: 0;
		padding: 1rem;
	}
</style>