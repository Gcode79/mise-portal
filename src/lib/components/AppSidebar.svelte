<!-- src/lib/components/AppSidebar.svelte
     UI mirror Phase 1 — the app shell's left sidebar (governing study
     anatomy): logo block, one search field under it, icon nav mapped to
     real features, a lower expandable group (Notifications, Settings),
     and the studio/user card pinned at the bottom. The shell is fixed;
     only `active` and the contextual project links change per section.
     Tokens only — no palette of its own. Hidden on narrow screens; the
     page's own chrome remains the mobile path. -->
<script>
	import { goto } from '$app/navigation';

	/**
	 * @type {{
	 *   active?: string,
	 *   studioName?: string,
	 *   logoUrl?: string | null,
	 *   cardSubline?: string,
	 *   foundingLabel?: string | null,
	 *   projectId?: string | null,
	 *   projectName?: string | null,
	 *   searchValue?: string,
	 *   onSearch?: ((term: string) => void) | null
	 * }}
	 */
	let {
		active = 'dashboard',
		studioName = 'Mise Portal',
		logoUrl = null,
		cardSubline = 'Studio',
		foundingLabel = null,
		projectId = null,
		projectName = null,
		searchValue = '',
		onSearch = null
	} = $props();

	let term = $state('');
	$effect(() => {
		term = searchValue;
	});

	let openGroup = $state(/** @type {string | null} */ (null));

	/* Feeling Standard (2026-11-03): the mobile drawer. Under the 900px
	   breakpoint the sidebar becomes an off-canvas drawer (the passed
	   mock-up's one behavior addition); G1 close set — scrim, Esc, and
	   any destination tap. Desktop never sees the trigger or scrim. */
	let drawerOpen = $state(false);
	/* Modal behavior set (2026-11-03, audit F1 — newly identified
	   requirements, implemented as ONE behavior): focus entry,
	   containment, restoration, closed-state inertness, scroll lock.
	   Desktop is untouched: inertness arms only under the 900px
	   breakpoint (mobileMq), where the closed drawer is off-canvas. */
	let burgerEl = $state(/** @type {HTMLButtonElement | null} */ (null));
	let asideEl = $state(/** @type {HTMLElement | null} */ (null));
	let mobileMq = $state(false);
	/** @returns {HTMLElement[]} */
	function drawerFocusables() {
		if (!asideEl) return [];
		return [...asideEl.querySelectorAll('a[href], button:not([disabled]), input:not([disabled])')]
			.map((el) => /** @type {HTMLElement} */ (el))
			.filter((el) => el.offsetParent !== null || el === document.activeElement);
	}
	function closeDrawer() {
		if (!drawerOpen) return;
		drawerOpen = false;
		burgerEl?.focus();
	}
	/** @param {KeyboardEvent} e */
	function onWinKey(e) {
		if (e.key === 'Escape') closeDrawer();
		if (e.key !== 'Tab' || !drawerOpen || !mobileMq) return;
		const items = drawerFocusables();
		if (items.length === 0) {
			e.preventDefault();
			return;
		}
		const first = items[0];
		const last = items[items.length - 1];
		const active = document.activeElement;
		if (e.shiftKey && (active === first || !asideEl?.contains(active))) {
			e.preventDefault();
			last.focus();
		} else if (!e.shiftKey && (active === last || !asideEl?.contains(active))) {
			e.preventDefault();
			first.focus();
		}
	}
	$effect(() => {
		if (!drawerOpen || !mobileMq) return;
		// Focus entry + scroll lock while the drawer is open (phone
		// width only — the modal lifecycle is breakpoint-aware: leaving
		// phone width runs this effect's cleanup, restoring scroll).
		drawerFocusables()[0]?.focus();
		const prevOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		return () => {
			document.body.style.overflow = prevOverflow;
		};
	});

	// The sidebar is fixed; the page shifts right to meet it. Managed here so
	// any surface that renders the shell gets the offset for free, and it is
	// removed again when the shell unmounts (flag flip, navigation away).
	// Breakpoint matches the sidebar's own hide rule (900px).
	$effect(() => {
		const mq = window.matchMedia('(max-width: 900px)');
		const apply = () => {
			mobileMq = mq.matches;
			// Breakpoint exit: an open drawer at phone width becomes the
			// desktop sidebar — reset the mobile-open state directly
			// (never via closeDrawer: the trigger is hidden here, and
			// focus must not be restored to it).
			if (!mq.matches && drawerOpen) drawerOpen = false;
			document.body.style.paddingLeft = mq.matches ? '' : '240px';
		};
		apply();
		mq.addEventListener('change', apply);
		return () => {
			mq.removeEventListener('change', apply);
			document.body.style.paddingLeft = '';
		};
	});

	/** @param {string} name */
	function toggleGroup(name) {
		openGroup = openGroup === name ? null : name;
	}

	/** @param {SubmitEvent} e */
	function submitSearch(e) {
		e.preventDefault();
		const q = term.trim();
		if (onSearch) onSearch(q);
		else goto(q ? `/dashboard?q=${encodeURIComponent(q)}` : '/dashboard');
	}

	const initials = $derived(
		studioName
			.split(/\s+/)
			.filter(Boolean)
			.slice(0, 2)
			.map((w) => w.charAt(0).toUpperCase())
			.join('') || 'M'
	);

	const projectHref = $derived(projectId ? `/project/${projectId}` : '/dashboard');
	/* F2 scope correction (2026-11-03): studio-wide destinations and
	   selected-project tools are SEPARATE groups. Dashboard is the one
	   studio-wide entry (the old duplicate 'Projects' item pointed at
	   the same /dashboard). The project tools render ONLY when a
	   project is selected, under a header link that NAMES it, and
	   their hrefs never fall back to /dashboard — where they read as
	   global views. No aggregate Messages / Contracts / Invoices /
	   Vault pages exist; the sidebar does not fake them. The old
	   'Client Portal' item was the project page itself under a
	   client's name; the group header (the project's name, linking
	   to the project) carries that destination now. */
	const studioNav = $derived([
		{ key: 'dashboard', label: 'Dashboard', href: '/dashboard', d: 'M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6' }
	]);
	const projectNav = $derived([
		{ key: 'messages', label: 'Messages', href: `${projectHref}#messages`, d: 'M8 12h8m-8 4h5M21 12a9 9 0 11-4.5-7.8L21 3l-1.2 4.3c.8 1.4 1.2 3 1.2 4.7z' },
		{ key: 'contracts', label: 'Contracts', href: `${projectHref}#agreements`, d: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z' },
		{ key: 'invoices', label: 'Invoices', href: `${projectHref}#invoices`, d: 'M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2z' },
		{ key: 'vault', label: 'Vault', href: `${projectHref}#vault`, d: 'M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z' }
	]);
</script>

<svelte:window onkeydown={onWinKey} />
<button type="button" class="sb-burger" bind:this={burgerEl} aria-label="Open menu" aria-expanded={drawerOpen} onclick={() => (drawerOpen = true)}>☰</button>
{#if drawerOpen}
	<button type="button" class="sb-scrim" aria-label="Close menu" onclick={closeDrawer}></button>
{/if}
<aside class="app-sidebar" bind:this={asideEl} inert={!drawerOpen && mobileMq} class:drawer-open={drawerOpen} aria-label="Studio">
	<div class="sb-logo">
		{#if logoUrl}
			<img class="sb-logo-img" src={logoUrl} alt="" />
			<span class="sb-wordmark">{studioName}</span>
		{:else}
			<img class="sb-mark-img logo-mark-dark" src="/images/mise-m-mark.svg" alt="" aria-hidden="true" /><img class="sb-mark-img logo-mark-light" src="/images/mise-m-mark-mono.svg" alt="" aria-hidden="true" />
			<span class="sb-wordmark">Mise Portal</span>
		{/if}
	</div>

	{#if foundingLabel}
		<!-- Ruling 3 (Wave 3 Item 3): the Founding marker in the
		     workspace header, studio seat only. This shell mounts
		     only on studio seats (dashboard studioShell, project's
		     !isClientViewer, studio-only /settings), and the label
		     itself is non-null only for a founding studio's row —
		     clients and non-founding studios never see it. -->
		<div class="sb-founding-row">
			<span class="sb-founding">{foundingLabel}</span>
		</div>
	{/if}

	<form class="sb-search" onsubmit={submitSearch} role="search">
		<input
			type="search"
			bind:value={term}
			placeholder="Search projects…"
			aria-label="Search projects"
		/>
		<button type="submit" class="sb-search-go" aria-label="Search">⌕</button>
	</form>

	<nav class="sb-nav">
		{#each studioNav as item}
			<a href={item.href} class="sb-item" class:active={active === item.key} aria-current={active === item.key ? 'page' : undefined} onclick={closeDrawer}>
				<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d={item.d} /></svg>
				{item.label}
			</a>
		{/each}

		{#if projectId}
			<a href={projectHref} class="sb-label sb-proj" class:active={active === 'projects'} aria-current={active === 'projects' ? 'page' : undefined} onclick={closeDrawer}>{projectName ?? 'Current project'}</a>
			{#each projectNav as item}
				<a href={item.href} class="sb-item" class:active={active === item.key} aria-current={active === item.key ? 'page' : undefined} onclick={closeDrawer}>
					<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d={item.d} /></svg>
					{item.label}
				</a>
			{/each}
		{/if}

		<p class="sb-label">Studio</p>

		<a href="/payouts" class="sb-item" onclick={closeDrawer}>
			<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
			Payouts
		</a>

		<button type="button" class="sb-item sb-group" onclick={() => toggleGroup('notifications')} aria-expanded={openGroup === 'notifications'}>
			<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 10-12 0v3.2a2 2 0 01-.6 1.4L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" /></svg>
			Notifications
			<span class="sb-chev" class:open={openGroup === 'notifications'}>›</span>
		</button>
		{#if openGroup === 'notifications'}
			<a href="/settings" class="sb-item sb-sub" onclick={closeDrawer}>Email notifications</a>
		{/if}

		<button type="button" class="sb-item sb-group" onclick={() => toggleGroup('settings')} aria-expanded={openGroup === 'settings'}>
			<svg fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10.3 4.3a1.7 1.7 0 013.4 0 1.7 1.7 0 001.6 1.1l1.7-.3a1.7 1.7 0 012 2l-.8 1.5a1.7 1.7 0 000 1.6l.8 1.5a1.7 1.7 0 01-2 2l-1.7-.3a1.7 1.7 0 00-1.6 1.1 1.7 1.7 0 01-3.4 0 1.7 1.7 0 00-1.6-1.1l-1.7.3a1.7 1.7 0 01-2-2l.8-1.5a1.7 1.7 0 000-1.6L3 8.1a1.7 1.7 0 012-2l1.7.3a1.7 1.7 0 001.6-1.1z" /><circle cx="12" cy="12" r="3" /></svg>
			Settings
			<span class="sb-chev" class:open={openGroup === 'settings'}>›</span>
		</button>
		{#if openGroup === 'settings'}
			<a href="/settings" class="sb-item sb-sub" onclick={closeDrawer}>General</a>
			<a href="/settings/client" class="sb-item sb-sub" onclick={closeDrawer}>Client view</a>
		{/if}
	</nav>

	<div class="sb-usercard">
		{#if logoUrl}
			<img class="sb-avatar-img" src={logoUrl} alt="" />
		{:else}
			<span class="sb-avatar" aria-hidden="true">{initials}</span>
		{/if}
		<span class="sb-usertext">
			<span class="sb-username">{studioName}</span>
			<span class="sb-usersub">{cardSubline}</span>
		</span>
	</div>
</aside>

<style>
	.app-sidebar {
		position: fixed;
		left: 0;
		top: 0;
		bottom: 0;
		width: 240px;
		z-index: 60;
		background: var(--bg-soft);
		border-right: 1px solid var(--border);
		display: flex;
		flex-direction: column;
	}
	.sb-logo {
		display: flex;
		align-items: center;
		gap: 0.625rem;
		padding: 1.25rem;
		border-bottom: 1px solid var(--border);
	}
	.sb-mark-img {
		width: 2rem;
		height: 2rem;
		object-fit: contain;
		flex-shrink: 0;
	}
	.sb-wordmark { font-size: var(--text-2lg); font-weight: 700; letter-spacing: -0.02em; color: var(--ink); }
	.sb-founding-row {
		padding: 0.75rem 1.25rem 0.25rem;
	}
	/* Gold-tinted pill in the shell's own token family (the raw-hex
	   ratchet: new styles use theme tokens; the Settings badge keeps
	   its solid-gold gradient as the census-grandfathered original). */
	.sb-founding {
		display: inline-block;
		border-radius: 9999px;
		font-size: var(--text-2xs);
		font-weight: 600;
		padding: 0.3rem 0.7rem;
		color: var(--accent);
		background: var(--accent-quiet);
		border: 1px solid var(--accent-line);
		white-space: nowrap;
	}
	.sb-logo-img {
		width: 2rem;
		height: 2rem;
		border-radius: 8px;
		object-fit: contain;
		background: var(--surface);
		border: 1px solid var(--border);
		flex-shrink: 0;
	}
	.sb-avatar-img {
		width: 34px;
		height: 34px;
		border-radius: 10px;
		object-fit: contain;
		background: var(--surface);
		border: 1px solid var(--border);
		flex-shrink: 0;
	}
	.sb-search {
		margin: 0.875rem 0.875rem 0.25rem;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		display: flex;
		align-items: center;
		padding: 0 0.25rem 0 0.75rem;
	}
	.sb-search input {
		flex: 1;
		min-width: 0;
		background: none;
		border: 0;
		outline: none;
		color: var(--ink);
		font: inherit;
		font-size: var(--text-sm);
		padding: 0.5rem 0;
	}
	.sb-search input::placeholder { color: var(--ink-4); }
	.sb-search-go {
		background: none;
		border: 0;
		color: var(--ink-4);
		cursor: pointer;
		font-size: var(--text-lg);
		padding: 0.375rem 0.5rem;
		line-height: 1;
	}
	.sb-nav {
		flex: 1;
		padding: 0.625rem 0.75rem;
		display: flex;
		flex-direction: column;
		gap: 2px;
		overflow-y: auto;
	}
	.sb-item {
		display: flex;
		align-items: center;
		gap: 0.625rem;
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius-control);
		font-size: var(--text-md);
		font-weight: 500;
		color: var(--ink-3);
		text-decoration: none;
		cursor: pointer;
		background: none;
		border: 0;
		font-family: inherit;
		text-align: left;
		width: 100%;
	}
	.sb-item:hover { color: var(--ink); background: var(--surface); }
	.sb-item.active { background: var(--accent-quiet); color: var(--accent); }
	/* Feeling Standard (2026-11-03): tactile press + the active marker
	   conducts in on the signature curve; items ride it on hover too. */
	.sb-item { position: relative; transition: background 0.3s var(--ease-cinema), color 0.3s var(--ease-cinema), transform 0.3s var(--ease-cinema); }
	.sb-item:active { transform: scale(0.985); }
	.sb-item.active::before {
		content: '';
		position: absolute;
		left: -0.75rem;
		top: 20%;
		height: 60%;
		width: 3px;
		border-radius: 3px;
		background: var(--accent);
		animation: sb-marker 0.45s var(--ease-cinema) both;
	}
	@keyframes sb-marker { from { transform: scaleY(0); opacity: 0; } to { transform: scaleY(1); opacity: 1; } }
	/* The shell conducts in: logo, pill, search, and user card rise on
	   the signature curve (transform/opacity only). Nav items do NOT
	   rise — they are present at mount (2026-11-03 correction; see the
	   note at the nav rules below). The global reduced-motion rule in
	   theme.css stills all of it. */
	@keyframes sb-rise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
	.sb-logo { animation: sb-rise 0.6s var(--ease-cinema) 0.02s both; }
	.sb-founding-row { animation: sb-rise 0.6s var(--ease-cinema) 0.08s both; }
	.sb-search { animation: sb-rise 0.6s var(--ease-cinema) 0.12s both; }
	/* Correction (2026-11-03, audit design-integrity item): nav items
	   carry NO entrance animation. The per-item sb-rise ladder (delays
	   0.16s -> 0.64s on every mount) made routine navigation arrive
	   late on repeat use; navigation is furniture — present and
	   interactive at mount. sb-rise remains on the logo, founding
	   pill, search, and user card only. */
	.sb-usercard { animation: sb-rise 0.6s var(--ease-cinema) 0.68s both; }
	.sb-burger { display: none; }
	.sb-scrim { display: none; }
	.sb-item svg { width: 18px; height: 18px; flex-shrink: 0; }
	.sb-sub { padding-left: 2.5rem; font-size: var(--text-sm); }
	.sb-chev { margin-left: auto; font-size: var(--text-2xs); color: var(--ink-4); transition: transform 0.38s var(--ease-cinema); }
	.sb-chev.open { transform: rotate(90deg); }
	a.sb-proj {
		display: block;
		text-decoration: none;
		color: var(--ink-3);
		font-size: var(--text-xs);
		font-weight: 600;
		letter-spacing: 0.02em;
		text-transform: none;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	a.sb-proj:hover { color: var(--ink); }
	a.sb-proj.active { color: var(--accent); }
	.sb-label {
		font-size: var(--text-2xs);
		font-weight: 700;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: var(--ink-4);
		padding: 0.875rem 0.75rem 0.25rem;
		margin: 0;
	}
	.sb-usercard {
		border-top: 1px solid var(--border);
		padding: 0.875rem 1rem;
		display: flex;
		align-items: center;
		gap: 0.625rem;
	}
	.sb-avatar {
		width: 34px;
		height: 34px;
		border-radius: 50%;
		background: var(--accent-quiet);
		border: 1px solid var(--accent-line);
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--accent);
		flex-shrink: 0;
	}
	.sb-usertext { display: flex; flex-direction: column; min-width: 0; }
	.sb-username { font-size: var(--text-sm); font-weight: 600; color: var(--ink); line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.sb-usersub { font-size: var(--text-2xs); color: var(--ink-4); }
	/* Feeling Standard (2026-11-03): under 900px the sidebar is a drawer,
	   not a disappearance — off-canvas on the signature curve, scrim +
	   Esc + destination tap close it (G1). */
	@media (max-width: 900px) {
		.app-sidebar {
			transform: translateX(-105%);
			transition: transform 0.42s var(--ease-cinema);
			box-shadow: var(--shadow-overlay);
		}
		.app-sidebar.drawer-open { transform: translateX(0); }
		.sb-burger {
			display: flex;
			align-items: center;
			justify-content: center;
			position: fixed;
			top: 0.7rem;
			left: 0.7rem;
			z-index: 70;
			width: 2.5rem;
			height: 2.5rem;
			border-radius: var(--radius-control);
			background: var(--bg-soft);
			border: 1px solid var(--border);
			color: var(--ink);
			font-size: var(--text-lg);
			cursor: pointer;
		}
		.sb-scrim {
			display: block;
			position: fixed;
			inset: 0;
			z-index: 59;
			background: rgba(0, 0, 0, 0.55);
			border: 0;
			cursor: pointer;
		}
	}
</style>
