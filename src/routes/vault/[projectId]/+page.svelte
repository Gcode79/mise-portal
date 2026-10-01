<!-- src/routes/vault/[projectId]/+page.svelte -->
<script>
	import { invalidateAll } from '$app/navigation';

	let { data, form } = $props();

	let uploading = $state(false);
	let progress = $state(0);
	/** @type {HTMLInputElement | null} */
	let fileInput = $state(null);
	// Inline upload failure — a native alert() on mobile feels broken and
	// gives no retry path. Rendered next to the upload control below.
	let uploadError = $state('');

	// fetch() cannot report upload progress, so the upload uses XHR.
	/** @param {File} file @returns {Promise<void>} */
	function uploadWithProgress(file) {
		return new Promise((resolve, reject) => {
			const fd = new FormData();
			fd.append('file', file);

			const xhr = new XMLHttpRequest();
			xhr.open('POST', `?/upload`);
			xhr.upload.onprogress = (e) => {
				if (e.lengthComputable) progress = Math.round((e.loaded / e.total) * 100);
			};
			xhr.onload = () => {
				progress = 100;
				resolve();
			};
			xhr.onerror = () => reject(new Error('network'));
			xhr.send(fd);
		});
	}

	/** @param {Event} e */
	async function onPick(e) {
		const input = /** @type {HTMLInputElement} */ (e.target);
		const file = input.files?.[0];
		if (!file) return;
		uploading = true;
		progress = 0;
		uploadError = '';
		try {
			await uploadWithProgress(file);
			await invalidateAll();
		} catch {
			uploadError = 'Upload failed. Check your connection and try again.';
		} finally {
			uploading = false;
			progress = 0;
			if (fileInput) fileInput.value = '';
		}
	}

	/** @param {number} bytes @returns {string} */
	const fmt = (bytes) => {
		const u = ['B', 'KB', 'MB', 'GB', 'TB'];
		let n = Number(bytes) || 0;
		let i = 0;
		while (n >= 1024 && i < u.length - 1) { n /= 1024; i += 1; }
		return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
	};

	/** @param {string} kind @param {string} type @returns {string} */
	const iconFor = (kind, type) =>
		kind === 'image' ? 'IMG' : kind === 'pdf' ? 'PDF' : kind === 'video' ? 'VID'
		: kind === 'audio' ? 'AUD' : ((type || 'FILE').split('/').pop() || 'FILE').toUpperCase().slice(0, 4);

	const pct = $derived(
		(data.usage && data.usage.cap > 0)
			? Math.min(100, Math.round((data.usage.used / data.usage.cap) * 100))
			: 0
	);
</script>

<svelte:head>
	<title>Vault — {data.project.project_name} — Mise Portal</title>
</svelte:head>

<div class="vault">
	<header class="head">
		<div>
			<h1>Vault — {data.project.project_name}</h1>
			<p class="sub">Finals stay locked until you release them.</p>
		</div>
		<a class="btn ghost" href="/dashboard/{data.project.id}">Back to workspace</a>
	</header>

	<section class="usage">
		<div class="usage-row tnum">
			<span>{data.usage.usedLabel} of {data.usage.capLabel} used across all projects</span>
			<span class="plan">{data.usage.plan}</span>
		</div>
		<div class="bar"><div class="fill" style="width:{pct}%"></div></div>
	</section>

	{#if data.canManage}
		<section class="drop">
			<label class="btn pri" for="vault-file">
				{uploading ? `Uploading… ${progress}%` : 'Upload to vault'}
			</label>
			<input
				id="vault-file"
				type="file"
				bind:this={fileInput}
				onchange={onPick}
				disabled={uploading}
				style="display:none"
			/>
			<p class="hint">Any format. Files are locked on upload and only you can see them until released.</p>
			{#if uploading}
				<div class="bar"><div class="fill" style="width:{progress}%"></div></div>
			{/if}
			{#if uploadError}<p class="error" role="alert">{uploadError}</p>{/if}
		</section>
	{/if}

	{#if form?.error}<p class="error">{form.error}</p>{/if}
	{#if form?.success}<p class="ok">Done.</p>{/if}

	{#if data.files.length === 0}
		<p class="empty">Nothing in the vault yet.</p>
	{:else}
		<ul class="files">
			{#each data.files as f (f.id)}
				<li>
					<span class="icon">{iconFor(f.preview_kind, f.content_type)}</span>
					<span class="meta">
						<span class="name">{f.file_name}</span>
						<span class="sub">{fmt(f.file_size)} · {f.content_type}</span>
					</span>
					{#if f.released_at}
						<span class="badge released">Released</span>
					{:else}
						<span class="badge locked">Locked</span>
					{/if}
					<span class="acts">
						<a class="btn tiny" href="/vault/{data.project.id}/f/{f.id}">Download</a>
						{#if data.canManage && !f.released_at}
							<!-- Releasing is permanent — the client can download
							     immediately — so it always asks first. -->
							<form
								method="POST"
								action="?/release"
								onsubmit={(e) => { if (!confirm(`Release "${f.file_name}" to the client? This is permanent — the client can download it immediately.`)) e.preventDefault(); }}
							>
								<input type="hidden" name="file_id" value={f.id} />
								<button class="btn pri tiny" type="submit">Mark paid &amp; release</button>
							</form>
						{/if}
					</span>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.vault { max-width: 56rem; margin: 0 auto; padding: 1.5rem; background: var(--bg-soft); min-height: 100vh; font-family: sans-serif; }
	.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; flex-wrap: wrap; margin-bottom: 1.5rem; }
	h1 { font-size: 1.5rem; color: var(--ink); margin: 0; }
	.sub { color: var(--ink-3); font-size: 0.875rem; margin: 0.25rem 0 0; }
	.usage { background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: var(--highlight-inset); padding: 1rem; margin-bottom: 1.25rem; }
	.usage-row { display: flex; justify-content: space-between; font-size: 0.8125rem; color: var(--ink-2); margin-bottom: 0.5rem; }
	.plan { text-transform: uppercase; letter-spacing: 0.05em; color: var(--ink-3); }
	.bar { background: var(--surface-3); border-radius: var(--radius-control); height: 6px; overflow: hidden; }
	.fill { background: var(--ink-2); height: 100%; transition: width var(--dur-press) var(--ease-out); }
	.drop { background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: var(--highlight-inset); padding: 1rem; margin-bottom: 1.25rem; }
	.hint { color: var(--ink-3); font-size: 0.8125rem; margin: 0.5rem 0 0; }
	.files { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
	.files li { display: flex; align-items: center; gap: 0.75rem; background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: var(--highlight-inset); padding: 0.75rem; flex-wrap: wrap; }
	.icon { background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--radius-control); padding: 0.375rem 0.5rem; font-size: 0.6875rem; font-weight: 700; color: var(--ink-2); }
	.meta { display: flex; flex-direction: column; flex: 1; min-width: 12rem; }
	.name { font-size: 0.875rem; color: var(--ink); word-break: break-all; }
	.badge { font-size: 0.6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; padding: 0.25rem 0.5rem; border-radius: 999px; border: 1px solid transparent; }
	.badge.locked { background: var(--warn-quiet); color: var(--warn); border-color: var(--warn-line); }
	.badge.released { background: var(--ok-quiet); color: var(--ok); border-color: var(--ok-line); }
	.acts { display: flex; gap: 0.5rem; align-items: center; }
	.empty, .error, .ok { font-size: 0.875rem; color: var(--ink-3); }
	.error { color: var(--err); }
	.ok { color: var(--ok); }
	.btn { display: inline-block; background: var(--surface-3); color: var(--ink); padding: 0.5rem 1rem; border-radius: var(--radius-control); border: 1px solid var(--border-2); font-size: 0.875rem; font-weight: 600; text-decoration: none; cursor: pointer; font-family: inherit; transition: filter var(--dur-press) var(--ease-out), transform var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out); }
	.btn:hover { filter: brightness(1.15); }
	.btn:active { transform: scale(0.97); }
	.btn:focus-visible { box-shadow: var(--focus-ring); outline: none; }
	.btn.pri { background: var(--accent); color: var(--bg); border: none; }
	.btn.ghost { background: transparent; color: var(--ink); border: 1px solid var(--border-2); }
	.btn.tiny { padding: 0.25rem 0.625rem; font-size: 0.75rem; }
</style>
