<!-- src/routes/vault/[projectId]/+page.svelte -->
<script>
	import { invalidateAll } from '$app/navigation';

	let { data, form } = $props();

	let uploading = $state(false);
	// In-page release confirmation — never a native dialog (ENG-11, 2026-11-30).
	let releaseConfirmId = $state(null);
	let progress = $state(0);
	/** @type {HTMLInputElement | null} */
	let fileInput = $state(null);
	// Inline upload failure — a native alert() on mobile feels broken and
	// gives no retry path. Rendered next to the upload control below.
	let uploadError = $state('');

	// --- Google Drive import (behind the drive_import flag) ---
	let driveOpen = $state(false);
	let driveFolder = $state('root');
	let /** @type {any[]} */ driveItems = $state([]);
	let drivePicking = $state(false);
	let driveImporting = $state(false);
	/** @type {string[]} */
	let driveQueue = $state([]);
	/** @type {{id: string, name: string}[]} */
	let driveTrail = $state([]);
	/** @type {string | null} */
	let driveNextPage = $state(null);
	let driveDone = $state(0);
	let driveError = $state('');
	let /** @type {any[]} */ driveSkipped = $state([]);

	/** @param {any[]} items @param {number} index */
	function buildTrail(items, index) {
		return items.slice(0, index + 1).map((i) => ({ id: i.id, name: i.name }));
	}

	/** @param {string} folderId @param {string|null} pageToken @param {{id: string, name: string}[]|null} trail */
	async function openFolder(folderId = 'root', pageToken = null, trail = null) {
		drivePicking = true;
		driveError = '';
		try {
			const res = await fetch('/api/drive/list', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ folderId, pageToken })
			});
			if (res.status === 409) {
				driveError = 'Connect Google Drive in settings first.';
				driveItems = [];
				return;
			}
			if (!res.ok) throw new Error(`list failed (${res.status})`);
			const body = await res.json();
			driveFolder = folderId;
			if (trail) driveTrail = trail;
			// Append when paging deeper so the current view is not replaced.
			driveItems = pageToken ? [...driveItems, ...body.items] : body.items;
			driveNextPage = body.nextPageToken;
		} catch {
			driveError = 'Could not read your Drive. Try again.';
		} finally {
			drivePicking = false;
		}
	}

	/** @param {any} item @param {boolean} on */
	function toggleSelect(item, on) {
		const id = item.id;
		driveQueue = on
			? driveQueue.includes(id)
				? driveQueue
				: [...driveQueue, id]
			: driveQueue.filter((x) => x !== id);
	}

	/** @param {any} item */
	function onItemClick(item) {
		if (item.isFolder) {
			openFolder(item.id, null, [...buildTrail(driveItems, driveItems.indexOf(item)), item]);
			return;
		}
		toggleSelect(item, !driveQueue.includes(item.id));
	}

	async function importSelected() {
		if (driveQueue.length === 0) return;
		driveImporting = true;
		driveError = '';
		driveDone = 0;
		/** @type {any[]} */
		const skipped = [];
		try {
			for (const fileId of driveQueue) {
				const item = driveItems.find((i) => i.id === fileId);
				const res = await fetch('/api/drive/import', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						projectId: data.project.id,
						fileId,
						isFolder: item?.isFolder === true
					})
				});
				if (!res.ok) {
					const body = await res.json().catch(() => ({}));
					skipped.push({ name: item?.name ?? 'File', reason: body?.message ?? 'Import failed.' });
				} else {
					const body = await res.json();
					skipped.push(...(body.skipped ?? []));
				}
				driveDone += 1;
			}
			driveSkipped = skipped;
			driveQueue = [];
			await invalidateAll();
			if (skipped.length === 0) {
				driveOpen = false;
			}
		} catch {
			driveError = 'Import stopped. Try again.';
		} finally {
			driveImporting = false;
		}
	}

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

	{#if data.drive?.enabled}
		<div class="drive-entry">
				{#if data.drive.connected}
					<button type="button" class="btn ghost" onclick={() => {
						driveOpen = !driveOpen;
						if (driveOpen && driveItems.length === 0) openFolder('root');
					}}>
						{driveOpen ? 'Close Drive picker' : 'Import from Google Drive'}
					</button>
				{:else}
					<a class="btn ghost" href="/settings#drive">Connect Google Drive in settings</a>
				{/if}

				{#if driveOpen}
					<div class="drive-panel">
						{#if drivePicking && driveItems.length === 0}
							<p class="hint">Loading your Drive…</p>
						{/if}

						{#if driveTrail.length > 0}
							<nav class="drive-crumbs" aria-label="Drive folder path">
								<button type="button" onclick={() => { driveTrail = []; openFolder('root'); }}>My Drive</button>
								{#each driveTrail as crumb, i (crumb.id)}
									<span class="sep">/</span>
									<button type="button" onclick={() => openFolder(crumb.id, null, driveTrail.slice(0, i))}>{crumb.name}</button>
								{/each}
							</nav>
						{/if}

						<ul class="drive-list">
							{#each driveItems as item (item.id)}
								<li>
									{#if item.isFolder}
										<button type="button" class="drive-row" onclick={() => openFolder(item.id, null, [...buildTrail(driveItems, driveItems.indexOf(item)), item])}>
											<span class="icon">DIR</span>
											<span class="name">{item.name}</span>
										</button>
									{:else}
										<label class="drive-row" class:disabled={!item.importable}>
											<input
												type="checkbox"
												checked={driveQueue.includes(item.id)}
												disabled={!item.importable || driveImporting}
												onchange={(e) => toggleSelect(item, e.currentTarget.checked)}
											/>
											<span class="icon">{iconFor('manifest', item.mimeType)}</span>
											<span class="name">{item.name}</span>
											<span class="sub">{fmt(item.size)}</span>
										</label>
										{#if item.blockedReason}<p class="hint block">{item.blockedReason}</p>{/if}
									{/if}
								</li>
							{/each}
						</ul>

						{#if driveNextPage}
							<button type="button" class="btn ghost" onclick={() => openFolder(driveFolder, driveNextPage)}>Load more</button>
						{/if}

						{#if driveError}<p class="error" role="alert">{driveError}</p>{/if}

						{#if driveImporting || driveDone > 0}
							<div class="bar">
								<div class="fill" style="width:{driveQueue.length ? Math.round((driveDone / (driveDone + driveQueue.length)) * 100) : 100}%"></div>
							</div>
							<p class="hint">Imported {driveDone} of {driveDone + driveQueue.length}…</p>
						{/if}

						{#if driveSkipped.length > 0}
							<ul class="drive-skipped">
								{#each driveSkipped as s, i (i)}
									<li><strong>{s.name}</strong> — {s.reason}</li>
								{/each}
							</ul>
						{/if}

						<button
							type="button"
							class="btn pri"
							onclick={importSelected}
							disabled={driveQueue.length === 0 || driveImporting}
						>
							{driveImporting ? 'Importing…' : `Import ${driveQueue.length || ''} selected`}
						</button>
					</div>
				{/if}
			</div>
		{/if}

	{#if form?.error}<p class="error">{form.error}</p>{/if}
	{#if form?.releaseFailed && form?.error}<p class="error" role="alert">{form.error}</p>{/if}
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
							<form method="POST" action="?/release">
								<input type="hidden" name="file_id" value={f.id} />
								{#if releaseConfirmId === f.id}
									<span class="release-confirm-note">Release {f.file_name}? Permanent — the client can download it immediately.</span>
									<button class="btn pri tiny" type="submit">Confirm release</button>
									<button class="btn tiny" type="button" onclick={() => (releaseConfirmId = null)}>Cancel</button>
								{:else}
									<button class="btn pri tiny" type="submit" onclick={(e) => { e.preventDefault(); releaseConfirmId = f.id; }}>Mark paid &amp; release</button>
								{/if}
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
	h1 { font-size: var(--text-2xl); color: var(--ink); margin: 0; }
	.sub { color: var(--ink-3); font-size: var(--text-md); margin: 0.25rem 0 0; }
	.usage { background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: var(--highlight-inset); padding: 1rem; margin-bottom: 1.25rem; }
	.usage-row { display: flex; justify-content: space-between; font-size: var(--text-sm); color: var(--ink-2); margin-bottom: 0.5rem; }
	.plan { text-transform: uppercase; letter-spacing: 0.05em; color: var(--ink-3); }
	.bar { background: var(--surface-3); border-radius: var(--radius-control); height: 6px; overflow: hidden; }
	.fill { background: var(--ink-2); height: 100%; transition: width var(--dur-press) var(--ease-out); }
	.drop { background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: var(--highlight-inset); padding: 1rem; margin-bottom: 1.25rem; }
	.hint { color: var(--ink-3); font-size: var(--text-sm); margin: 0.5rem 0 0; }
	.files { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
	.files li { display: flex; align-items: center; gap: 0.75rem; background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: var(--highlight-inset); padding: 0.75rem; flex-wrap: wrap; }
	.icon { background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--radius-control); padding: 0.375rem 0.5rem; font-size: var(--text-2xs); font-weight: 700; color: var(--ink-2); }
	.meta { display: flex; flex-direction: column; flex: 1; min-width: 12rem; }
	.name { font-size: var(--text-md); color: var(--ink); word-break: break-all; }
	.badge { font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; padding: 0.25rem 0.5rem; border-radius: 999px; border: 1px solid transparent; }
	.badge.locked { background: var(--warn-quiet); color: var(--warn); border-color: var(--warn-line); }
	.badge.released { background: var(--ok-quiet); color: var(--ok); border-color: var(--ok-line); }
	.acts { display: flex; gap: 0.5rem; align-items: center; }
	.empty, .error, .ok { font-size: var(--text-md); color: var(--ink-3); }
	.error { color: var(--err); }
	.ok { color: var(--ok); }
	.btn { display: inline-block; background: var(--surface-3); color: var(--ink); padding: 0.5rem 1rem; border-radius: var(--radius-control); border: 1px solid var(--border-2); font-size: var(--text-md); font-weight: 600; text-decoration: none; cursor: pointer; font-family: inherit; transition: filter var(--dur-press) var(--ease-out), transform var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out); }
	.btn:hover { filter: brightness(1.15); }
	.btn:active { transform: scale(0.97); }
	.btn:focus-visible { box-shadow: var(--focus-ring); outline: none; }
	.btn.pri { background: var(--accent); color: var(--bg); border: none; }
	.btn.ghost { background: transparent; color: var(--ink); border: 1px solid var(--border-2); }
	.btn.tiny { padding: 0.25rem 0.625rem; font-size: var(--text-xs); }

	/* Google Drive picker */
	.drive-entry { margin-top: 1rem; }
	.drive-panel { margin-top: 0.75rem; padding: 1rem; border: 1px solid var(--border); border-radius: var(--radius-control); background: var(--surface-2); }
	.drive-list { list-style: none; margin: 0.5rem 0; padding: 0; display: flex; flex-direction: column; gap: 0.25rem; max-height: 22rem; overflow-y: auto; }
	.drive-row { display: flex; align-items: center; gap: 0.625rem; width: 100%; padding: 0.5rem 0.625rem; border-radius: 6px; background: none; border: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
	.drive-row:hover { background: var(--surface-3); }
	.drive-row.disabled { opacity: 0.5; cursor: not-allowed; }
	.drive-row .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.drive-row .sub { color: var(--ink-3); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
	.drive-crumbs { display: flex; flex-wrap: wrap; align-items: center; gap: 0.375rem; margin-bottom: 0.5rem; }
	.drive-crumbs button { background: none; border: none; color: var(--accent); cursor: pointer; font: inherit; padding: 0; }
	.drive-crumbs .sep { color: var(--ink-3); }
	.drive-skipped { list-style: none; margin: 0.75rem 0 0; padding: 0.75rem; border-radius: 6px; background: var(--surface-3); font-size: var(--text-sm); display: flex; flex-direction: column; gap: 0.25rem; }
	.hint.block { margin: 0 0 0.5rem 1.75rem; }
</style>
