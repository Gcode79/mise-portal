<!-- src/routes/project/[id]/+page.svelte -->
<svelte:head>
	<title>{brand.studioName ? `${brand.studioName} — ${data.project?.project_name ?? 'Client Portal'}` : (data.project?.project_name ?? 'Client Portal')}</title>
</svelte:head>
<script>
	/** @type {{ data: any, form: any }} */
	let { data, form } = $props();

	import { inkForBrand } from '$lib/contrast.js';
	import { DEFAULT_TTL_DAYS, DEFAULT_MAX_USES } from '$lib/invites.js';
	import { timeAgo } from '$lib/standing.js';
	import { invalidateAll } from '$app/navigation';
	import { getClientActionState, getMirrorTabs, isMirrorPanelTab } from '$lib/clientPortal.js';
	import { isApprovalPreviewable } from '$lib/approvals.js';
	import { computeUnlockFlips, createSettleAction, createUnlockConsumer, snapshotLockStates } from '$lib/unlockSettle.js';
	import AppSidebar from '$lib/components/AppSidebar.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import { invoiceStatusLabel, invoiceStatusVariant } from '$lib/invoiceLabels.js';
	import { SUPPORT_VIEW_BLOCK_REASON } from '$lib/projectGuards.js';
	import { formatAllowance } from '$lib/fileIntake.js';
	import ActivityRail from '$lib/components/ActivityRail.svelte';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { DEFAULT_BRAND_COLOR } from '$lib/brandDefaults.js';
	const brand = $derived(data.branding ?? { studioName: null, brandColor: DEFAULT_BRAND_COLOR, logoUrl: null, whiteLabel: false });
	// Contrast-safe text for brand-colored surfaces (the studio can pick any
	// brand color — white text on a light brand would be unreadable).
	let brandInk = $derived(inkForBrand(brand.brandColor));
	// The workspace UI is locked in (the feature flag retired 2026-10-27):
	// Overview is the base page and the other workspace tabs present as
	// centered panels. There is no legacy tab mode.
	let activeTab = $state('overview');
	let previewOpen = $state(false);
	// Tab indicator — sliding underline (250ms, research-backed)
	/** @type {HTMLElement | null} */
	let tabsNav = $state(null);
	/** @type {HTMLElement | null} */
	let tabIndicator = $state(null);
	$effect(() => {
		// Re-run when activeTab or the tab set changes
		activeTab;
		mirrorTabs;
		if (!tabsNav || !tabIndicator) return;
		const activeBtn = tabsNav.querySelector(`[data-tab="${activeTab}"]`);
		if (!activeBtn) return;
		const navRect = tabsNav.getBoundingClientRect();
		const btnRect = activeBtn.getBoundingClientRect();
		tabIndicator.style.left = `${btnRect.left - navRect.left}px`;
		tabIndicator.style.width = `${btnRect.width}px`;
	});
	let showRevisionForm = $state(false);
	// PR-E: creation forms live behind their actions, never as the
	// window's face; one agreement document open at a time.
	let showCreateForm = $state(false);
	let showIntakeForm = $state(false);
	let openContractId = $state(null);
	// Q2-1/Q2-2/Q2-3 (cycle 3): the Invoices forms, the milestone editor,
	// and the contract sign form rest closed behind their header/row
	// actions — the Contracts pattern (showCreateForm above).
	let showIssueForm = $state(false);
	let showRetainerForm = $state(false);
	let showAddMilestone = $state(false);
	/** @type {string | null} */
	let editingMilestoneId = $state(null);
	/** @type {string | null} */
	let signBarOpenId = $state(null);

	// ── P2/AC-5: vault upload + Drive import, homed from /vault/[projectId].
	let fvUploading = $state(false);
	let fvProgress = $state(0);
	/** @type {HTMLInputElement | null} */
	let fvFileInput = $state(null);
	let fvUploadError = $state('');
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
	function fvUploadWithProgress(file) {
		return new Promise((resolve, reject) => {
			const fd = new FormData();
			fd.append('file', file);
			const xhr = new XMLHttpRequest();
			xhr.open('POST', `?/uploadFile`);
			xhr.upload.onprogress = (e) => {
				if (e.lengthComputable) fvProgress = Math.round((e.loaded / e.total) * 100);
			};
			xhr.onload = () => {
				fvProgress = 100;
				resolve();
			};
			xhr.onerror = () => reject(new Error('network'));
			xhr.send(fd);
		});
	}

	/** @param {Event} e */
	async function fvOnPick(e) {
		const input = /** @type {HTMLInputElement} */ (e.target);
		const file = input.files?.[0];
		if (!file) return;
		fvUploading = true;
		fvProgress = 0;
		fvUploadError = '';
		try {
			await fvUploadWithProgress(file);
			await invalidateAll();
		} catch {
			fvUploadError = 'Upload failed. Check your connection and try again.';
		} finally {
			fvUploading = false;
			fvProgress = 0;
			if (fvFileInput) fvFileInput.value = '';
		}
	}

	/** @param {string} kind @param {string} type @returns {string} */
	const fvIconFor = (kind, type) =>
		kind === 'image' ? 'IMG' : kind === 'pdf' ? 'PDF' : kind === 'video' ? 'VID'
		: kind === 'audio' ? 'AUD' : ((type || 'FILE').split('/').pop() || 'FILE').toUpperCase().slice(0, 4);
	let confirmingApprove = $state(false);
	let confirmingUnapprove = $state(false);
	// Signature pad state
	let sigMode = $state('draw');
	/** @type {HTMLCanvasElement | null} */
	let sigCanvas = $state(null);
	let signatureDataUrl = $state('');
	let isDrawing = $state(false);
	/** @param {PointerEvent} e */
	function startSig(e) {
		if (!sigCanvas) return;
		isDrawing = true;
		const rect = sigCanvas.getBoundingClientRect();
		/** @type {CanvasRenderingContext2D} */ (sigCanvas.getContext('2d')).beginPath();
		/** @type {CanvasRenderingContext2D} */ (sigCanvas.getContext('2d')).moveTo(e.clientX - rect.left, e.clientY - rect.top);
		sigCanvas.setPointerCapture(e.pointerId);
	}
	/** @param {PointerEvent} e */
	function drawSig(e) {
		if (!isDrawing || !sigCanvas) return;
		const rect = sigCanvas.getBoundingClientRect();
		const ctx = /** @type {CanvasRenderingContext2D} */ (sigCanvas.getContext('2d'));
		ctx.lineWidth = 2;
		ctx.lineCap = 'round';
		ctx.strokeStyle = '#fff';
		ctx.lineTo(e.clientX - rect.left, e.clientY - rect.top);
		ctx.stroke();
	}
	function endSig() {
		isDrawing = false;
	}
	function clearSig() {
		if (!sigCanvas) return;
		/** @type {CanvasRenderingContext2D} */ (sigCanvas.getContext('2d')).clearRect(0, 0, sigCanvas.width, sigCanvas.height);
		signatureDataUrl = '';
	}
	/** @param {Event} e */
	function handleSigUpload(e) {
		const file = /** @type {HTMLInputElement} */ (e.target).files?.[0];
		if (!file) return;
		if (file.size > 200 * 1024) {
			alert('Image must be under 200KB.');
			return;
		}
		const reader = new FileReader();
		reader.onload = () => {
			signatureDataUrl = /** @type {string} */ (reader.result);
		};
		reader.readAsDataURL(file);
	}
	function captureSignature() {
		if (sigMode === 'draw' && sigCanvas) {
			signatureDataUrl = sigCanvas.toDataURL('image/png');
		}
	}
	// Double-submit guard: the server also dedups identical revision requests
	// inside 60 seconds, but disabling the button is the immediate feedback.
	let sendingRevision = $state(false);
	// Checkout state: which invoice is starting checkout, and any inline
	// failure message. Inline, not alert() — a native dialog on mobile
	// feels broken and gives no retry path.
	/** @type {string | null} */
	let checkingOut = $state(null);
	let checkoutError = $state('');
	// Forced confirming state: when Stripe returns the client with
	// ?invoice=paid, the webhook may not have flipped the invoice yet. Force
	// THIS invoice's row into "Confirming payment" immediately so the client
	// never sees a "Pay now" button after paying. Optimistic UI only — the
	// confirmPayment poll below still verifies with the server before any
	// "Payment received" claim, and the flag clears on every outcome.
	/** @type {string | null} */
	let forceProcessingId = $state(null);
	// Unlock settle (motion treatment, 2026-11-20): after a server-
	// confirmed payment return, files observed flipping locked → released
	// in the confirmation refresh get a one-shot glyph settle. The full
	// trigger contract lives in $lib/unlockSettle.js — confirmation is an
	// invoice-level fact that only ARMS the flow; the flip set is a
	// client-side observation against the baseline captured at mount and
	// claims no per-file attribution to the invoice. justReleasedIds is
	// only the render signal; the consumer's registry is the claim
	// authority (representations mounting after the application pass
	// render settled, never replay).
	/** @type {Set<string>} */
	let justReleasedIds = $state(new Set());
	const unlockConsumer = createUnlockConsumer();
	const unlockSettleAction = createSettleAction(unlockConsumer);
	/** @type {Map<string, boolean> | null} */
	let unlockBaseline = null;
	// Invoice pills speak the client's language, not the studio's internal
	// state machine: "sent" describes our action, not their next step.
	// Q2-4: the label + variant mapping lives in $lib/invoiceLabels.js —
	// the one source every seat and mode renders from (imported above).
	/** @param {number} bytes */
	const formatFileSize = (bytes) => {
		if (!Number.isFinite(bytes) || bytes <= 0) return '';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	};
	// Relative "Sent yesterday" timestamps for the Acme-card file rows (pure
	// helper in $lib/standing.js so it can be unit-tested).

	/** @param {string} invoiceId */
	async function startCheckout(invoiceId) {
		checkingOut = invoiceId;
		checkoutError = '';
		try {
			const res = await fetch(`/api/invoices/${invoiceId}/checkout`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ project_id: data.project.id })
			});
			const resData = await res.json();
			if (!res.ok) throw new Error(resData?.message || 'Checkout failed.');
			// Stripe can return a session with no URL — never navigate to
			// "/null". Treat it as a failed start with a human message.
			if (!resData?.url) throw new Error('Stripe did not return a checkout link.');
			// When previewed in the owner's portal slide-over (iframe), a
			// payment must break out to the full tab — Stripe refuses to be
			// framed, and paying inside the little panel is broken UX.
			if (window.self !== window.top) /** @type {Window} */ (window.top).location.href = resData.url;
			else window.location.href = resData.url;
		} catch (err) {
			checkingOut = null;
			const raw = err instanceof Error ? err.message : '';
			if (/invoice is paid/i.test(raw)) {
				// Authoritative: the server re-read the invoice and it is
				// paid — "try again" would be a lie. Refresh so the pill
				// and file locks re-render from paid state.
				checkoutError = 'This invoice is already paid. Refreshing…';
				await invalidateAll();
				checkoutError = 'This invoice is already paid — no further action needed.';
			} else {
				// Server messages are sanitized (raw Stripe errors never reach
				// the client) — display as-is, with a generic fallback.
				checkoutError = raw || "Checkout couldn't start — try again, or contact your studio if it keeps failing.";
			}
		}
	}
	// Vault image preview (locked files, tiered resolution via the preview
	// route). Separate from the legacy deliverable panel below.
	/** @type {{ src: string, name: string, locked: boolean } | null} */
	let vaultPreview = $state(null);
	let isClientViewer = $derived(data.vaultRole === 'client');

	// Phase 29: Smart tabs + action card (pure logic in $lib/clientPortal.js)
	let clientActionState = $derived(
		isClientViewer ? getClientActionState(data.invoices ?? [], data.contracts ?? [], data.vaultFiles ?? [], data.pendingApprovals ?? []) : null
	);

	// ── Workspace panels (locked-in UI) ───────────────────────────────────
	// Tab rule: Overview is the base page (everything in play); Messages,
	// Invoices, Files, Contracts are centered pop-out panels over it. The
	// tabs stay real routes — the hash IS the route (#messages etc.), so a
	// panel is deep-linkable and the back button dismisses it. Panel
	// presentation follows the SlideOver contract: honestly chromed,
	// dismissal restores the exact prior state, ESC/backdrop close, and the
	// page beneath never navigates while a panel lives.
	let mirrorTabs = $derived(getMirrorTabs());
	let panelOpen = $derived(isMirrorPanelTab(activeTab));
	let panelTitle = $derived(mirrorTabs.find(([k]) => k === activeTab)?.[1] ?? '');
	const PANEL_SUBTITLES = {
		messages: 'Questions / feedback for this project',
		invoices: 'Billing for this project',
		vault: 'Project files & deliverables',
		agreements: 'Agreements & intake for this project'
	};
	let panelSubtitle = $derived(PANEL_SUBTITLES[/** @type {keyof typeof PANEL_SUBTITLES} */ (activeTab)] ?? '');

	/** @type {HTMLDivElement | null} */
	let panelBodyEl = $state(null);
	/** @type {HTMLButtonElement | null} */
	let panelCloseBtn = $state(null);
	/** Section elements by tab key, for the panel teleport. @type {Record<string, HTMLElement>} */
	const sectionEls = {};
	/** Original DOM homes of teleported sections. @type {Record<string, { parent: Node | null, next: Node | null }>} */
	const sectionHome = {};

	function closeMirrorPanel() {
		activeTab = 'overview';
		history.replaceState(null, '', window.location.pathname + window.location.search);
	}
	/** @param {string} key */
	function openMirrorTab(key) {
		activeTab = key;
		const url = key === 'overview' ? window.location.pathname + window.location.search : `#${key}`;
		history.pushState(null, '', url);
	}

	// Hash is the panel route (mirror only): load + back/forward + sidebar
	// deep links all sync through here.
	onMount(() => {
		const applyHash = () => {
			const hash = window.location.hash.replace('#', '');
			const keys = getMirrorTabs().map(([k]) => k);
			if (hash && keys.includes(hash)) activeTab = hash;
			else if (!hash) activeTab = 'overview';
		};
		applyHash();
		window.addEventListener('hashchange', applyHash);
		return () => window.removeEventListener('hashchange', applyHash);
	});

	// Teleport the active section into the centered panel; restore it to its
	// exact home on close. The section's own state, forms, and timers are
	// untouched — only its parent changes.
	$effect(() => {
		if (!panelOpen || !panelBodyEl) return;
		const key = activeTab;
		const el = sectionEls[key];
		if (!el) return;
		if (!sectionHome[key]) sectionHome[key] = { parent: el.parentNode, next: el.nextSibling };
		panelBodyEl.appendChild(el);
		document.documentElement.style.overflow = 'hidden';
		panelCloseBtn?.focus();
		return () => {
			document.documentElement.style.overflow = '';
			const home = sectionHome[key];
			if (home?.parent) home.parent.insertBefore(el, home.next);
		};
	});

	// Scroll restoration (SlideOver contract: dismissal restores the exact
	// prior state). Opening a panel unmounts the Overview base, which
	// collapses the page height and clamps window scroll to the top; the
	// position is captured when the first panel opens and restored after
	// the closing flush settles. Tab-to-tab swaps keep the panel open, so
	// the capture is taken only once per panel session.
	const mirrorScroll = { saved: false, y: 0 };
	// Capture BEFORE the DOM updates: the moment a panel opens, the
	// Overview base unmounts and the page's scroll position is clamped
	// away, so a post-update read would only ever see the top.
	$effect.pre(() => {
		if (panelOpen && !mirrorScroll.saved) {
			mirrorScroll.y = window.scrollY;
			mirrorScroll.saved = true;
		}
	});
	$effect(() => {
		if (panelOpen || !mirrorScroll.saved) return;
		mirrorScroll.saved = false;
		const y = mirrorScroll.y;
		requestAnimationFrame(() => window.scrollTo(0, y));
	});

	// ESC dismisses the panel (SlideOver contract rule 3).
	$effect(() => {
		if (!panelOpen) return;
		/** @param {KeyboardEvent} e */
		const onKey = (e) => {
			if (e.key === 'Escape') closeMirrorPanel();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	// Overview derivations — everything in play, from data already loaded.
	let overviewInvoices = $derived(/** @type {Array<any>} */ (data.invoices ?? []));
	let overviewContracts = $derived(/** @type {Array<any>} */ (data.contracts ?? []));
	let overviewVaultFiles = $derived(/** @type {Array<any>} */ (data.vaultFiles ?? []));
	let overviewRevenueCents = $derived(
		overviewInvoices.filter((i) => i.status === 'paid').reduce((sum, i) => sum + (i.amount_cents ?? 0), 0)
	);
	let overviewPendingCount = $derived(
		overviewInvoices.filter((i) => i.status === 'sent' || i.status === 'overdue').length
	);
	let overviewActiveContracts = $derived(
		overviewContracts.filter((c) => c.status === 'signed' || c.status === 'sent').length
	);
	let overviewRecentInvoices = $derived(overviewInvoices.slice(0, 3));
	// V1: the Overview Vault card lists real file rows (newest first as
	// loaded), not a locked/released summary count.
	let overviewVaultPreview = $derived(overviewVaultFiles.slice(0, 4));

	// ── P1: project management + client invites (owner-only, mirror) ────
	// Homed from the legacy project view (dashboard/[id]) when project
	// entry stopped routing through it. Actions post to this page's own
	// server actions (same names/semantics as the legacy view's).
	/** @type {import('$lib/invites.js').InviteRow[]} */
	let p1Invites = $derived(data.projectInvites ?? []);
	let p1InviteUrl = $state('');
	let p1InviteBusy = $state(false);
	let p1InviteError = $state('');
	let p1Copied = $state(false);
	let p1EditOpen = $state(false);
	let p1BrandColor = $state(untrack(() => data.project?.brand_color || '#171717'));

	/** @param {any} inv */
	function p1InviteStatus(inv) {
		if (inv.revoked_at) return 'revoked';
		if (new Date(inv.expires_at) <= new Date()) return 'expired';
		if ((inv.uses ?? 0) >= (inv.max_uses ?? 0)) return 'used up';
		return 'active';
	}

	async function p1CreateInvite() {
		p1InviteBusy = true;
		p1InviteError = '';
		p1InviteUrl = '';
		p1Copied = false;
		try {
			const res = await fetch(`/api/projects/${data.project.id}/invites`, { method: 'POST' });
			const body = await res.json().catch(() => null);
			if (!res.ok) throw new Error(body?.message || 'Could not create invite.');
			p1InviteUrl = body.url;
			p1Invites = [
				{
					id: body.invite.id,
					project_id: data.project.id,
					expires_at: body.invite.expires_at,
					revoked_at: null,
					max_uses: body.invite.max_uses,
					uses: body.invite.uses,
					created_at: new Date().toISOString()
				},
				...p1Invites
			];
		} catch (e) {
			p1InviteError = e instanceof Error ? e.message : 'Could not create invite.';
		} finally {
			p1InviteBusy = false;
		}
	}

	async function p1CopyInvite() {
		try {
			await navigator.clipboard.writeText(p1InviteUrl);
			p1Copied = true;
		} catch { /* clipboard unavailable — the field is selectable */ }
	}

	/** @param {string} inviteId */
	async function p1RevokeInvite(inviteId) {
		if (!confirm('Revoke this invite link? It will stop working immediately.')) return;
		const res = await fetch(`/api/projects/${data.project.id}/invites/${inviteId}`, { method: 'DELETE' });
		if (res.ok) {
			p1Invites = p1Invites.map((i) => (i.id === inviteId ? { ...i, revoked_at: new Date().toISOString() } : i));
		} else {
			// Never silent (W1-1): the server's reason reaches the user.
			const body = await res.json().catch(() => null);
			p1InviteError = body?.message || 'Revoke failed — the link is still active.';
		}
	}
	// Bookings has no mirror tab — its section joins the Overview base under
	// the same visibility rule the old tab list used.
	let bookingsInOverview = $derived(!isClientViewer || (data.bookings ?? []).length > 0);
	/** @param {number} cents */
	function formatMoneyCents(cents) {
		return `$${(cents / 100).toFixed(2)}`;
	}

	// Guard: if the active tab isn't in the visible list (e.g., Bookings removed
	// for clients), fall back to Vault so the content area never goes blank.
	// Under the mirror, valid keys are the mirror tabs (plus 'bookings', whose
	// section lives in the Overview base) and the fallback is Overview.
	$effect(() => {
		const keys = getMirrorTabs().map((t) => t[0]);
		if (!keys.includes(activeTab) && activeTab !== 'bookings') {
			activeTab = 'overview';
		}
	});

	// Phase 31: deep-linking — a #tab hash (e.g., #invoices from the dashboard
	// Command Center) activates that tab on load.
	onMount(() => {
		const hash = window.location.hash.replace('#', '');
		const keys = getMirrorTabs().map((t) => t[0]);
		if (hash && keys.includes(hash)) {
			activeTab = hash;
		}
	});

	// Phase 30: In-portal messaging state
	/** @type {Array<{id: string, sender_id: string, sender_role: string, sender_name: string, body: string, created_at: string, optimistic?: boolean}>} */
	let messages = $state([]);
	let messagesLoading = $state(false);
	let hasMoreMessages = $state(false);
	let messageDraft = $state('');
	let messageSending = $state(false);
	let messageError = $state('');
	/** @type {HTMLElement | null} */
	let messageListEl = $state(null);

	/** Scroll message list to bottom */
	function scrollMessagesToBottom() {
		if (messageListEl) {
			messageListEl.scrollTop = messageListEl.scrollHeight;
		}
	}

	/** Load messages (initial or refresh) */
	async function loadMessages() {
		messagesLoading = true;
		messageError = '';
		try {
			const res = await fetch(`/api/projects/${data.project.id}/messages?limit=50`);
			if (!res.ok) throw new Error(`Failed to load messages (${res.status})`);
			const json = await res.json();
			messages = json.messages ?? [];
			hasMoreMessages = (json.messages ?? []).length >= 50;
			markThreadRead();
			// Scroll to bottom after initial load
			setTimeout(scrollMessagesToBottom, 50);
		} catch (e) {
			messageError = /** @type {Error} */ (e).message;
		} finally {
			messagesLoading = false;
		}
	}

	/** Load older messages (cursor pagination) */
	async function loadMoreMessages() {
		if (messages.length === 0 || messagesLoading) return;
		messagesLoading = true;
		try {
			const oldest = messages[0];
			const res = await fetch(`/api/projects/${data.project.id}/messages?before=${oldest.id}&limit=50`);
			if (!res.ok) throw new Error(`Failed to load older messages (${res.status})`);
			const json = await res.json();
			const older = json.messages ?? [];
			messages = [...older, ...messages];
			hasMoreMessages = older.length >= 50;
		} catch (e) {
			messageError = /** @type {Error} */ (e).message;
		} finally {
			messagesLoading = false;
		}
	}

	/** Poll for new messages since the latest */
	async function pollMessages() {
		if (messages.length === 0 || messageSending) return;
		const latest = messages[messages.length - 1];
		try {
			const res = await fetch(
				`/api/projects/${data.project.id}/messages?since=${encodeURIComponent(latest.created_at)}`
			);
			if (!res.ok) return;
			const json = await res.json();
			const incoming = (json.messages ?? []).filter(
				(/** @type {{id: string}} */ m) => !messages.some((existing) => existing.id === m.id)
			);
			if (incoming.length > 0) {
				messages = [...messages, ...incoming];
				markThreadRead();
				scrollMessagesToBottom();
			}
		} catch {
			// Silent: polling failures are non-fatal
		}
	}

	/** Record read receipts for the thread (fire-and-forget — receipts are non-fatal) */
	async function markThreadRead() {
		if (messages.length === 0) return;
		const latest = messages[messages.length - 1];
		if (latest.optimistic || !latest.created_at) return;
		try {
			await fetch(`/api/projects/${data.project.id}/messages/read`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ up_to: latest.created_at })
			});
		} catch {
			// Silent: read receipts are non-fatal
		}
	}

	/** Send a message with optimistic UI */
	async function sendChatMessage(/** @type {SubmitEvent} */ event) {
		event.preventDefault();
		const text = messageDraft.trim();
		if (!text || messageSending) return;

		messageSending = true;
		messageError = '';

		// Optimistic: show immediately
		const tempId = `temp-${Date.now()}`;
		const optimistic = {
			id: tempId,
			sender_id: data.userId,
			sender_role: isClientViewer ? 'client' : 'studio',
			sender_name: 'You',
			body: text,
			created_at: new Date().toISOString(),
			optimistic: true
		};
		messages = [...messages, optimistic];
		messageDraft = '';
		scrollMessagesToBottom();

		try {
			const res = await fetch(`/api/projects/${data.project.id}/messages`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ body: text })
			});
			if (!res.ok) {
				const errJson = await res.json().catch(() => ({}));
				throw new Error(errJson.message ?? `Send failed (${res.status})`);
			}
			const json = await res.json();
			// Replace optimistic with server-confirmed
			messages = messages.map((m) => (m.id === tempId ? json.message : m));
		} catch (e) {
			// Remove optimistic on failure, show error
			messages = messages.filter((m) => m.id !== tempId);
			messageError = /** @type {Error} */ (e).message;
			messageDraft = text; // restore draft
		} finally {
			messageSending = false;
		}
	}

	// Load messages when the tab becomes active; poll while it stays
	// active. Two separate effects, and the poll handle lives in the
	// polling effect's closure — never in reactive state. The previous
	// single effect read AND wrote `pollTimer` ($state) in its body and
	// its cleanup, so every run retriggered itself until Svelte threw
	// effect_update_depth_exceeded; the aborted flush wedged the whole
	// tab system the moment the Messages panel opened (close/switch
	// writes never reached the DOM). The load attempt is also latched
	// per activation so a failing messages API cannot spin a retry
	// loop against itself.
	let messagesLoadLatched = false;
	$effect(() => {
		if (activeTab !== 'messages') {
			messagesLoadLatched = false;
			return;
		}
		if (!messagesLoadLatched && messages.length === 0 && !messagesLoading) {
			messagesLoadLatched = true;
			loadMessages();
		}
	});
	$effect(() => {
		if (activeTab !== 'messages') return;
		const id = setInterval(pollMessages, 15000);
		return () => clearInterval(id);
	});


	/** @param {any} f */
	function openVaultPreview(f) {
		vaultPreview = { src: `/vault/${data.project.id}/preview/${f.id}`, name: f.file_name, locked: !f.released_at };
		showRevisionForm = false;
		previewOpen = true;
	}
	function closePreview() {
		previewOpen = false;
		vaultPreview = null;
		showRevisionForm = false;
	}

	// After the studio issues an invoice, the form POST reloads the page and
	// activeTab would reset to 'vault', hiding the confirmation. Keep the
	// studio on the Invoices tab so they actually see it. Same for a sent
	// revision request — reopen the preview panel so the confirmation is
	// visible instead of buried in a closed panel.
	$effect(() => {
		if (form?.issued) activeTab = 'invoices';
		if (form?.revisionSent) previewOpen = true;
	});

	// Payment return banners. Runs once after mount ($effect with no reactive
	// dependencies); the page itself stays server-rendered, with JS only
	// where Stripe Checkout needs it.
	//
	// The 'paid' return is never trusted from the URL alone: the webhook may
	// still be in flight, and ?invoice=paid is trivially spoofable. Instead
	// the banner starts at "Confirming your payment…" and a short poll asks
	// the server whether an invoice actually flipped to paid. Only a
	// server-confirmed flip earns "Payment received".
	$effect(() => {
		const params = new URLSearchParams(window.location.search);
		// Email deep links (invoice emails, reminders) can land the client
		// directly on the Invoices tab instead of the default Vault tab.
		if (params.get('tab') === 'invoices') {
			activeTab = 'invoices';
		}
		const invoiceState = params.get('invoice');
		if (invoiceState === 'paid' || invoiceState === 'cancelled') {
			// The client just came back from Stripe Checkout — put the
			// confirmation right in front of them instead of leaving it
			// hidden under another tab.
			activeTab = 'invoices';
			// Capture BEFORE replaceState strips the query string: the return
			// URL carries the invoice id so the poll verifies THIS invoice.
			const returnInvoiceId = params.get('invoice_id');
			const note = /** @type {HTMLElement | null} */ (document.querySelector('[data-invoice-note]'));
			/** @param {string} text @param {string} color */
			const setNote = (text, color) => {
				if (!note) return;
				note.textContent = text;
				note.style.fontWeight = '600';
				note.style.color = color;
			};
			if (invoiceState === 'cancelled') {
				// The URL alone can't prove no charge was made (a payment could
				// have completed in another tab), so the copy stays honest.
				setNote('Checkout was closed. If you completed a payment, your files will unlock once it\u2019s confirmed — otherwise, no charge was made. You can try again below.', 'var(--warn)');
			} else {
				setNote('Confirming your payment…', 'var(--warn)');
				// Force the returned invoice into the confirming state NOW —
				// the server-rendered row may still say "Pay now" because the
				// webhook hasn't landed. Cleared by confirmPayment below.
				if (returnInvoiceId) forceProcessingId = returnInvoiceId;
				// Unlock settle: capture the pre-confirmation file states as
				// the baseline BEFORE the poll refreshes anything (untrack —
				// this mount effect must not subscribe to data changes), and
				// arm the one-shot consumer. Reduced-motion users are never
				// armed; the preference is also rechecked at application
				// time in settleAfterConfirmation, since it can change
				// during the poll.
				unlockBaseline = untrack(() => snapshotLockStates(data.vaultFiles));
				if (!window.matchMedia('(prefers-reduced-motion:reduce)').matches) unlockConsumer.arm();
				confirmPayment(/** @type {string} */ (returnInvoiceId));
			}
			window.history.replaceState({}, '', window.location.pathname);
		}
	});

	// Poll the server until the returned invoice is confirmed paid (or we run
	// out of patience). One invalidateAll on confirmation so the invoice pills
	// and file locks re-render from post-payment state.
	/** @param {string} returnInvoiceId */
	async function confirmPayment(returnInvoiceId) {
		const note = /** @type {HTMLElement | null} */ (document.querySelector('[data-invoice-note]'));
		/** @param {string} text @param {string} color */
		const setNote = (text, color) => {
			if (!note) return;
			note.textContent = text;
			note.style.fontWeight = '600';
			note.style.color = color;
		};
		// Honest banner copy: only claim "your files are ready" when the
		// server says this payment actually released files. A paid invoice
		// with nothing to release gets confirmation plus what happens next.
		/** @param {number | null | undefined} releasedCount */
		const setPaidNote = (releasedCount) => {
			if ((releasedCount ?? 0) > 0) {
				setNote('Payment received — your files are ready.', 'var(--ok)');
			} else {
				setNote(
					'Payment received — thank you. This payment released no files; your studio will make them available shortly and notify you.',
					'var(--ok)'
				);
			}
		};
		const projectId = data.project?.id;
		const statusUrl = returnInvoiceId
			? `/api/projects/${projectId}/payment-status?invoice_id=${encodeURIComponent(returnInvoiceId)}`
			: `/api/projects/${projectId}/payment-status`;
		for (let attempt = 0; attempt < 12; attempt++) {
			try {
				const res = await fetch(statusUrl);
				if (res.ok) {
					const { recentlyPaid, released_count } = await res.json();
					if (recentlyPaid) {
						forceProcessingId = null;
						await invalidateAll();
						setPaidNote(released_count);
						void settleAfterConfirmation();
						return;
					}
				}
			} catch {
				// Transient failure — keep polling until the attempts run out.
			}
			await new Promise((r) => setTimeout(r, 2500));
		}
		// Timed out: never claim a payment we could not verify. One last
		// re-fetch in case the webhook landed between the final poll and now —
		// so the timeout copy clears instead of lying when payment did land.
		await invalidateAll();
		try {
			const res = await fetch(statusUrl);
			if (res.ok) {
				const { recentlyPaid, released_count } = await res.json();
				if (recentlyPaid) {
					forceProcessingId = null;
					setPaidNote(released_count);
					void settleAfterConfirmation();
					return;
				}
			}
		} catch {
			// Fall through to the timeout copy below.
		}
		// Verification failed or timed out: release the forced state so the
		// row falls back to the server's truth (still pending/processing, or
		// Pay now if nothing is actually in flight) instead of sticking on
		// "Confirming".
		forceProcessingId = null;
		setNote(
			"We couldn't confirm your payment yet — if you completed checkout, your files will unlock automatically once it's confirmed. Contact your studio if nothing changes.",
			'var(--warn)'
		);
	}

	// Unlock settle — an OBSERVER of the confirmation flow, never a
	// participant. Both confirmation paths (normal poll success above,
	// and the timeout path's final recheck) call this only AFTER their
	// existing refresh and banner update have completed, fire-and-forget;
	// confirmPayment's own logic — poll, forced state, banner, recheck —
	// is untouched and runs fully on every path, every time. The one-shot
	// claim deduplicates the ANIMATION only: the first confirmed path to
	// arrive reserves the settle, the other simply doesn't animate. The
	// comparison runs against the updated page data — never at claim
	// time, never against stale data. Everything sits inside one
	// try/catch so no motion failure can reject into or alter the
	// confirmation flow. Any uncertainty (disposed mid-flight, reduced
	// motion at application time, missing baseline) resolves to the
	// settled state with no animation; downloads and pills already
	// re-rendered from data and never wait on this.
	async function settleAfterConfirmation() {
		try {
			if (!unlockConsumer.claim()) return;
			await tick();
			if (unlockConsumer.isDisposed()) return;
			// The poll can run ~30s; the reduced-motion preference may
			// have changed since arming. Recheck at application time —
			// if reduced now, apply nothing (state still settles).
			if (window.matchMedia('(prefers-reduced-motion:reduce)').matches) return;
			const flips = computeUnlockFlips(unlockBaseline, untrack(() => data.vaultFiles));
			unlockConsumer.beginApplication(flips);
			justReleasedIds = new Set(flips);
			// Let the application pass flush: every representation mounted
			// in this pass claims through the registry and animates
			// together. Closing the window right after makes any later
			// mount (tab switch, panel reopen, re-created element)
			// render settled — no replay.
			await tick();
			if (unlockConsumer.isDisposed()) return;
			unlockConsumer.closeApplication();
		} catch {
			// Progressive enhancement only: a failure here must never
			// surface as an error state or disturb the settled render.
			unlockConsumer.closeApplication();
		}
	}

	// Teardown: dispose the consumer so an in-flight settle continuation
	// (or a still-running poll) can never apply animation state after
	// this page unmounts. settleAfterConfirmation checks isDisposed()
	// after every await point.
	onDestroy(() => {
		unlockConsumer.dispose();
	});
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') previewOpen = false;
	}}
/>

<div class="portal-page" style="--brand: {brand.brandColor}; --brand-ink: {brandInk};">
	<div class="background-mesh"></div>
	<div class="portal-inner mirror-fluid">
	{#if data.intakeOnly && data.intakeZone}
		<section class="intake-zone">
			<p class="intake-kicker">{data.intakeZone.studioName}</p>
			<h1 class="project-title">Send files for {data.intakeZone.projectName}</h1>
			<p class="project-sub">This is a one-way drop box. You can send files to {data.intakeZone.studioName} here — you won't be able to see, download, or delete them afterwards, and there is no list of what has been sent. Sending is all this page does.</p>
			<p class="project-sub">This portal has {formatAllowance(Math.max(0, data.intakeZone.remainingBytes))} of upload allowance remaining.</p>
			{#if form?.intakeDone}
				<p class="intake-done">Received — {form.intakeCount} file{form.intakeCount === 1 ? '' : 's'} sent to {data.intakeZone.studioName}. Thank you, and happy holidays.</p>
			{:else}
				{#if form?.intakeFailed}<p class="error-text">{form.error}</p>{/if}
				<form method="POST" action="?/submitIntakeFiles" enctype="multipart/form-data" class="intake-form">
					<input type="file" name="files" multiple required />
					<button type="submit" class="p1-btn">Send files</button>
				</form>
			{/if}
		</section>
	{:else if data.error}
		<p class="error-text">{data.error}</p>
	{:else if data.supportGate}
		<div class="suspended-wall">
			<h1 class="project-title">Support view</h1>
			{#if data.supportGate.toggleOn}
				<p class="project-sub">You're signed in as Mise admin. To open {data.supportGate.studioName}'s project, start a read-only support session. The studio sees the session — with your reason — in their access log, and nothing in the project can be changed while you view it.</p>
				<form method="POST" action="?/enterSupportView" class="support-enter-form">
					<label class="field">
						Reason / ticket ID
						<input name="reason" required minlength="10" class="input" placeholder="Why are you opening this project?" />
					</label>
					{#if form?.supportError}<p class="error-text">{form.supportError}</p>{/if}
					<button type="submit" class="btn-dark">Enter Support View</button>
				</form>
			{:else}
				<p class="project-sub">{data.supportGate.studioName} has not enabled support access, so this project can't be opened from the admin seat. They can turn it on in Settings, under Security.</p>
			{/if}
		</div>
	{:else if data.suspended}
		<div class="suspended-wall">
			<h1 class="project-title">Access suspended</h1>
			<p class="project-sub">{data.projectName} is currently on hold. Please contact your studio to restore access.</p>
		</div>
	{:else}
	{#if data.supportView}
		<div class="support-banner" role="status">
			<span>Viewing {data.supportStudioName} · Read-Only Support Session</span>
			<form method="POST" action="?/exitSupportView">
				<button type="submit" class="support-exit">Exit</button>
			</form>
		</div>
	{/if}
	<header class="portal-header" class:client-header={isClientViewer}>
		<div class="brand-row">
			{#if brand.logoUrl}
				<img src={brand.logoUrl} alt="" class="brand-logo-img" class:client-logo={isClientViewer} />
			{/if}
			<span class="brand-eyebrow" class:client-studio-name={isClientViewer}>
				{brand.studioName || 'Client Portal'}
			</span>
		</div>
		{#if isClientViewer}
			<div class="title-row client-title-row">
				<div>
					<h1 class="project-title">
						{data.project?.project_name ?? 'Your Project'}
					</h1>
					<p class="project-sub">Welcome back — here's everything for your project.</p>
				</div>
			</div>
		{:else}
			<div class="title-row">
				<div>
					<h1 class="project-title">
						{data.project?.project_name ?? 'Client Portal Project'}
					</h1>
					<p class="project-sub">Everything for your project, in one place.</p>
				</div>
				{#if data.project?.booking_url}
					<a
						href={data.project.booking_url}
						target="_blank"
						rel="noopener noreferrer"
						class="btn-brand"
					>
						Book a call
					</a>
				{/if}
			</div>
		{/if}
	</header>
	{#if data.clientSuspended}
		<div class="suspended-banner">Client access is suspended — clients see a suspended wall. You keep full working access.</div>
	{/if}

	<nav class="portal-tabs" aria-label="Project sections" bind:this={tabsNav}>
		{#each mirrorTabs as [key, label]}
			<button
				type="button"
				class="portal-tab"
				class:active={activeTab === key}
				data-tab={key}
				onclick={() => openMirrorTab(key)}
			>{label}</button>
		{/each}
		<span class="tab-indicator" bind:this={tabIndicator}></span>
	</nav>

	{#if isClientViewer && clientActionState}
		<div class="client-action-card" data-action-type={clientActionState.type}>
			{#if clientActionState.type === 'caught-up'}
				<span class="action-icon">✓</span>
				<span class="action-text">{clientActionState.text}</span>
			{:else}
				<span class="action-text">{clientActionState.text}</span>
				<button
					type="button"
					class="btn-brand btn-sm"
					onclick={() => {
						if (clientActionState.link === '#invoices') activeTab = 'invoices';
						else if (clientActionState.link === '#agreements') activeTab = 'agreements';
						else if (clientActionState.link === '#vault') activeTab = 'vault';
					}}
				>{clientActionState.type === 'invoice' ? 'Pay now' : clientActionState.type === 'approval' ? 'Review' : 'Review & sign'}</button>
			{/if}
		</div>
	{/if}

	{#if !isClientViewer && data.project}
		<AppSidebar
			active="projects"
			studioName={brand.studioName || 'Mise Portal'}
			logoUrl={brand.logoUrl}
			cardSubline={data.project.project_name ?? 'Studio'}
			foundingLabel={brand.foundingLabel}
			projectId={data.project.id}
			projectName={data.project.project_name ?? null}
		/>
	{/if}

	{#if data.project}
		<ActivityRail activities={data.activities ?? []} isClient={isClientViewer} />
	{/if}

	{#if panelOpen}
		<div class="mirror-scrim" role="presentation" onclick={closeMirrorPanel}></div>
		<div class="mirror-panel" role="dialog" aria-modal="true" aria-label={panelTitle}>
			<header class="mirror-panel-head">
				<div>
					<h2>{panelTitle}</h2>
					{#if panelSubtitle}<p>{panelSubtitle}</p>{/if}
				</div>
				<button type="button" class="mirror-panel-x" bind:this={panelCloseBtn} onclick={closeMirrorPanel} aria-label="Close panel">✕</button>
			</header>
			<div class="mirror-panel-body" bind:this={panelBodyEl}></div>
		</div>
	{/if}

	{#if activeTab === 'overview'}
		<div class="mirror-overview">
			<div class="mirror-metrics">
				<div class="mirror-metric"><p>{isClientViewer ? 'Paid to date' : 'Total Revenue'}</p><b>{formatMoneyCents(overviewRevenueCents)}</b></div>
				<div class="mirror-metric"><p>Awaiting payment</p><b>{overviewPendingCount}</b></div>
				<div class="mirror-metric"><p>Active Contracts</p><b>{overviewActiveContracts}</b></div>
				<div class="mirror-metric"><p>Vault Files</p><b>{overviewVaultFiles.length}</b></div>
			</div>
			<div class="mirror-card">
				<div class="mirror-card-h">
					<h2>Recent Invoices</h2>
					<button type="button" class="mirror-link" onclick={() => openMirrorTab('invoices')}>View all</button>
				</div>
				{#if overviewRecentInvoices.length === 0}
					<div class="mirror-empty-row">
						<p class="mirror-empty">No invoices yet.</p>
						{#if data.canIssueInvoice}
							<button type="button" class="btn-brand btn-sm" onclick={() => openMirrorTab('invoices')}>Issue invoice</button>
						{/if}
					</div>
				{:else}
					{#each overviewRecentInvoices as inv}
						<div class="mirror-row">
							<div>
								<p class="mirror-row-t">{inv.milestone_title || 'Invoice'}</p>
								<p class="mirror-row-s">{formatMoneyCents(inv.amount_cents ?? 0)}</p>
							</div>
							<StatusPill variant={invoiceStatusVariant(inv.status)} label={invoiceStatusLabel(inv.status)} />
						</div>
					{/each}
				{/if}
			</div>
			<div class="mirror-card">
				<div class="mirror-card-h">
					<h2>Vault</h2>
					<button type="button" class="mirror-link" onclick={() => openMirrorTab('vault')}>Open files</button>
				</div>
				{#if overviewVaultFiles.length === 0}
					<div class="mirror-empty-row">
						<p class="mirror-empty">No files yet.</p>
						{#if data.canManageProject}
							<button type="button" class="btn-brand btn-sm" onclick={() => openMirrorTab('vault')}>Upload to vault</button>
						{/if}
					</div>
				{:else}
					{#each overviewVaultPreview as f (f.id)}
						<button type="button" class="mirror-row mirror-file-row" onclick={() => openMirrorTab('vault')}>
							<span class="mirror-file">
								<span class="mirror-fic" class:open={!!f.released_at} aria-hidden="true" use:unlockSettleAction={{ id: f.id, active: justReleasedIds.has(f.id) }}>
									{#if f.released_at}
										<svg width="19" height="19" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z"/></svg>
									{:else}
										<svg width="19" height="19" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/></svg>
									{/if}
								</span>
								<span>
									<span class="mirror-row-t">{f.file_name}</span>
									<span class="mirror-row-s">{formatFileSize(f.file_size)}</span>
								</span>
							</span>
							<StatusPill variant={f.released_at ? 'released' : 'locked'} label={f.released_at ? 'Released' : 'Locked'} />
						</button>
					{/each}
				{/if}
			</div>
			{#if data.canManageProject}
				<div class="mirror-card">
					<div class="mirror-card-h"><h2>Project management</h2></div>
					<div class="p1-body">
						<div class="p1-actions">
							<button type="button" class="p1-btn" onclick={() => (p1EditOpen = !p1EditOpen)} aria-expanded={p1EditOpen}>Edit Project</button>
							{#if data.clientSuspended}
								<form method="POST" action="?/resumeClient" onsubmit={(e) => { if (!confirm('Reinstate client access to this project?')) e.preventDefault(); }}>
									<button type="submit" class="p1-btn">Resume client</button>
								</form>
							{:else}
								<form method="POST" action="?/suspendClient" onsubmit={(e) => { if (!confirm('Suspend client access? You keep full working access — the client will see a suspended wall until you reinstate them.')) e.preventDefault(); }}>
									<button type="submit" class="p1-btn">Suspend client</button>
								</form>
							{/if}
							{#if !data.canDestructive}<p class="p1-error">{SUPPORT_VIEW_BLOCK_REASON}</p>{/if}
						<form method="POST" action="?/archiveProject" onsubmit={(e) => { if (!confirm('Archive this project? It will be hidden from the dashboard but client data will safely be preserved.')) e.preventDefault(); }}>
								<button type="submit" class="p1-btn p1-danger" disabled={!data.canDestructive}>Archive Project</button>
							</form>
						</div>
						{#if p1EditOpen}
							<form method="POST" action="?/updateProject" class="p1-form">
								<label>Project name<input type="text" name="project_name" value={data.project.project_name} required /></label>
								<label>Client email<input type="email" name="client_email" value={data.project.client_email || ''} /></label>
								<label>Brand color<span class="p1-color-row"><input type="color" name="brand_color" bind:value={p1BrandColor} /><input type="text" name="brand_color_text" bind:value={p1BrandColor} placeholder="#171717" /></span></label>
								<label>Logo URL<input type="url" name="logo_url" value={data.project.logo_url || ''} /></label>
								<label>Booking URL<input type="url" name="booking_url" value={data.project.booking_url || ''} placeholder="https://…" /></label>
								<button type="submit" class="p1-btn p1-primary">Save changes</button>
							</form>
							<form method="POST" action="?/deleteProject" class="p1-form p1-delete" onsubmit={(e) => { if (!confirm('Delete this project permanently? This cannot be undone.')) e.preventDefault(); }}>
								<label>Type the project name to delete it<input type="text" name="confirm_name" placeholder={data.project.project_name} disabled={!data.canDestructive} /></label>
								<button type="submit" class="p1-btn p1-danger" disabled={!data.canDestructive}>Delete Project</button>
							</form>
						{/if}
						{#if form?.error}<p class="p1-error">{form.error}</p>{/if}
					</div>
				</div>
				<div class="mirror-card" id="invites">
					<div class="mirror-card-h">
						<h2>Client invites</h2>
						<button type="button" class="mirror-link" onclick={p1CreateInvite} disabled={p1InviteBusy}>{p1InviteBusy ? 'Creating…' : 'New invite link'}</button>
					</div>
					<div class="p1-body">
						<p class="p1-lede">Share a link — no email needed. The client signs in and joins this project. Links expire after {DEFAULT_TTL_DAYS} days and allow up to {DEFAULT_MAX_USES} joins.</p>
						{#if p1InviteError}<p class="p1-error">{p1InviteError}</p>{/if}
						{#if p1InviteUrl}
							<div class="p1-new">
								<input type="text" readonly value={p1InviteUrl} onclick={(e) => e.currentTarget.select()} />
								<button type="button" class="p1-btn" onclick={p1CopyInvite}>{p1Copied ? 'Copied ✓' : 'Copy'}</button>
							</div>
							<p class="p1-note">Copy it now — the full link is never shown again.</p>
						{/if}
						{#if p1Invites.filter((i) => !i.revoked_at).length > 0}
							<ul class="p1-list">
								{#each p1Invites.filter((i) => !i.revoked_at) as inv (inv.id)}
									<li class="p1-row">
										<span>{inv.uses}/{inv.max_uses} joins · expires {inv.expires_at ? new Date(inv.expires_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : ''} · {p1InviteStatus(inv)}</span>
										{#if p1InviteStatus(inv) === 'active'}
											<button type="button" class="mirror-link p1-revoke" onclick={() => p1RevokeInvite(inv.id)} disabled={!data.canDestructive} title={data.canDestructive ? undefined : SUPPORT_VIEW_BLOCK_REASON}>Revoke</button>
										{/if}
									</li>
								{/each}
							</ul>
						{/if}
					</div>
				</div>
				<div class="mirror-card">
					<div class="mirror-card-h">
						<h2>Milestones</h2>
						<button type="button" class="mirror-link" onclick={() => (showAddMilestone = !showAddMilestone)} aria-expanded={showAddMilestone}>{showAddMilestone ? 'Close' : 'Add milestone'}</button>
					</div>
					<div class="p1-body">
						{#if (data.milestones ?? []).length === 0}
							<p class="p1-lede">No milestones yet. Add the first one — files assigned to a milestone unlock when its invoice is paid.</p>
						{:else}
							<ul class="p2-ms-list">
								{#each data.milestones as m (m.id)}
									{@const mFiles = (data.vaultFiles ?? []).filter((/** @type {any} */ f) => f.milestone_id === m.id).length}
									<li class="p2-ms-row">
										<!-- Q2-2: at rest the row is an artifact — title,
										     amount, due, file count, and state chips
										     (status + payment) with NO form controls.
										     The editor opens behind the row's Edit
										     action; it is the same ?/updateMilestone
										     form, unchanged. -->
										<div class="p2-ms-main">
											<strong>{m.title}</strong>
											<span class="p2-ms-meta">
												{#if m.amount_cents}<span class="tnum">${(m.amount_cents / 100).toFixed(2)}</span>{/if}
												{#if m.due_date}<span>Due {new Date(m.due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>{/if}
												<span>{mFiles} file{mFiles === 1 ? '' : 's'} in vault</span>
												<StatusPill variant={m.status === 'completed' ? 'done' : m.status === 'in_progress' ? 'pending' : 'neutral'} label={m.status === 'completed' ? 'Completed' : m.status === 'in_progress' ? 'In progress' : 'Pending'} />
												{#if m.paid_at}<StatusPill variant="paid" label="Paid" />{:else}<StatusPill variant="neutral" label="Unpaid" />{/if}
												{#if (data.liveInvoiceMilestoneIds ?? []).includes(m.id)}<StatusPill variant="pending" label="Invoice sent" />{/if}
											</span>
										</div>
										<button type="button" class="mirror-link" onclick={() => (editingMilestoneId = editingMilestoneId === m.id ? null : m.id)} aria-expanded={editingMilestoneId === m.id}>{editingMilestoneId === m.id ? 'Close' : 'Edit'}</button>
										{#if editingMilestoneId === m.id}
										<form method="POST" action="?/updateMilestone" class="p2-ms-form">
											<input type="hidden" name="milestone_id" value={m.id} />
											<select name="status" value={m.status} aria-label="Status for {m.title}" onchange={(e) => e.currentTarget.form?.requestSubmit()}>
												<option value="pending">Pending</option>
												<option value="in_progress">In Progress</option>
												<option value="completed">Completed</option>
											</select>
											{#if !m.paid_at}
												<input type="number" name="amount" step="0.01" min="0" value={m.amount_cents ? m.amount_cents / 100 : ''} placeholder="$ amount" aria-label="Amount for {m.title}" onchange={(e) => e.currentTarget.form?.requestSubmit()} />
											{/if}
										</form>
										{/if}
									</li>
								{/each}
							</ul>
						{/if}
						{#if showAddMilestone}
						<form method="POST" action="?/addMilestone" class="p2-ms-add">
							<input type="text" name="title" required placeholder="Add milestone..." aria-label="New milestone title" />
							<input type="date" name="due_date" aria-label="Due date (optional)" />
							<input type="number" name="amount" step="0.01" min="0" placeholder="$ amount (optional)" aria-label="Amount (optional)" />
							<button type="submit" class="p1-btn p1-primary">Add</button>
						</form>
						{/if}
					</div>
				</div>
			{/if}
		</div>
	{/if}

	<div id="section-vault" bind:this={sectionEls.vault} hidden={activeTab !== 'vault'}>

	{#if data.deliverable}
	<!-- Deliverable, invoice-row style. The preview opens as a slide-out panel. -->
	<section class="deliverable-section">
		<div class="section-head">
			<div>
				<h2 class="section-title">Deliverable</h2>
				<p class="section-sub">Review and approve your studio's latest asset.</p>
			</div>
			{#if data.deliverable.status !== 'approved'}
				<StatusPill variant="pending" label="1 awaiting approval" />
			{/if}
		</div>
		<ul class="file-list">
			<li class="file-row">
				<span class="file-kind">FILE</span>
				<span class="file-meta">
					{#if data.deliverable.file_url}
						<button
							type="button"
							class="asset-link"
							onclick={() => (previewOpen = true)}
						>{data.deliverable.title ?? 'Asset'}</button>
					{:else}
						<span class="file-name">{data.deliverable.title ?? 'Asset'}</span>
					{/if}
					<span class="file-type">
						{data.deliverable.created_at ? `Sent ${timeAgo(data.deliverable.created_at)}` : (data.deliverable.status === 'approved' ? 'Approved' : 'Awaiting your review')}
					</span>
				</span>
				<StatusPill variant={data.deliverable.status === 'approved' ? 'paid' : 'pending'} label={data.deliverable.status === 'approved' ? 'Approved' : 'Review'} />
				{#if data.deliverable.file_url}
					<button
						type="button"
						class="btn-brand btn-sm"
						onclick={() => (previewOpen = true)}
					>Preview</button>
				{/if}
			</li>
		</ul>
	</section>
	{/if}

	<!--
		Vault. Rows are metadata only: name, size, sniffed type, icon. A locked
		file shows a badge and NO source - not an <img>, not an <iframe>, not a
		link. Released files with a provably safe type get a native preview;
		everything else stays a manifest row so no upload can break this page.
	-->
	<section class="vault-section">
		<h2 class="section-title">Vault</h2>
		<p class="section-sub">
			Finals unlock when your studio releases them.{(data.vaultFiles ?? []).length > 0 ? ` · ${(data.vaultFiles ?? []).length} file${(data.vaultFiles ?? []).length === 1 ? '' : 's'}` : ''}
		</p>

		{#if form?.approvalFailed && form?.error}<p class="form-error" role="alert">{form.error}</p>{/if}
		{#if form?.approvalSent}<p class="muted-sm">Sent for approval — v{form.versionNumber} is now with your client.</p>{/if}
		{#if form?.approvalDecision}<p class="muted-sm">Decision recorded: {form.approvalDecision === 'approved' ? 'approved' : 'changes requested'}.</p>{/if}

		{#if (data.pendingApprovals ?? []).length > 0 || (data.approvalHistory ?? []).length > 0}
			<div class="approval-block">
				{#if isClientViewer}
					{#each data.pendingApprovals ?? [] as p (p.id)}
						<div class="approval-review">
							<h3 class="approval-title">{p.title ?? p.fileName ?? 'Deliverable'} — v{p.versionNumber}</h3>
							<p class="muted-sm">Sent {p.sentAt ? timeAgo(p.sentAt) : 'recently'} by your studio for your review. Approving does not release the file — finals still unlock when their invoice is paid.</p>
							{#if p.previewable && !p.fileReleasedAt}
								<div class="approval-preview-wrap">
									<img
										class="approval-preview"
										src="/vault/{data.project.id}/preview/{p.projectFileId}?intent=approval"
										alt="Watermarked preview of {p.fileName ?? 'the file'}"
										loading="lazy"
										draggable="false"
									/>
									<span class="vault-thumb-watermark" aria-hidden="true">{brand.whiteLabel ? (brand.studioName || '') : 'Mise'}</span>
								</div>
							{:else if p.previewable}
								<p class="muted-sm">This file has been released — it is available in your vault below.</p>
							{:else}
								<p class="muted-sm">This file has no visual preview, so it can't be reviewed here.</p>
							{/if}
							{#if p.previewable && !p.fileReleasedAt}
								<div class="approval-actions">
									<form method="POST" action="?/decideApproval">
										<input type="hidden" name="version_id" value={p.id} />
										<input type="hidden" name="decision" value="approved" />
										<button type="submit" class="btn-dark btn-sm">Approve</button>
									</form>
									<form method="POST" action="?/decideApproval">
										<input type="hidden" name="version_id" value={p.id} />
										<input type="hidden" name="decision" value="changes_requested" />
										<button type="submit" class="btn-ghost btn-sm">Request changes</button>
									</form>
								</div>
							{/if}
						</div>
					{/each}
				{/if}

				{#if (data.approvalHistory ?? []).length > 0}
					<h3 class="approval-history-title">Approval history</h3>
					<ul class="approval-history">
						{#each data.approvalHistory as h (h.id)}
							<li class="approval-history-row">
								<span class="approval-history-main">{h.title ?? 'Deliverable'} · {h.versionLabel} — {h.decisionLabel}</span>
								<span class="muted-sm">
									{#if h.status === 'pending'}
										Sent {h.sentAt ? timeAgo(h.sentAt) : ''} · awaiting review
									{:else}
										{h.deciderLabel ?? 'Client'} · {h.decidedAt ? timeAgo(h.decidedAt) : ''}
									{/if}
								</span>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		{/if}

		{#if data.usage}
			<div class="fv-usage">
				<div class="fv-usage-row tnum">
					<span>{data.usage.usedLabel} of {data.usage.capLabel} used across all projects</span>
					<span class="fv-plan">{data.usage.plan}</span>
				</div>
				<div class="fv-bar"><div class="fv-fill" style="width:{Math.min(100, Math.round((data.usage.used / data.usage.cap) * 100))}%"></div></div>
			</div>
		{/if}

		{#if data.canIssueInvoice}
			<div class="fv-tools">
				<label class="btn-dark btn-sm" for="fv-file">{fvUploading ? `Uploading… ${fvProgress}%` : 'Upload to vault'}</label>
				<input id="fv-file" type="file" bind:this={fvFileInput} onchange={fvOnPick} disabled={fvUploading} style="display:none" />
				{#if data.drive?.enabled}
					{#if data.drive.connected}
						<button type="button" class="btn-ghost btn-sm" onclick={() => { driveOpen = !driveOpen; if (driveOpen && driveItems.length === 0) openFolder('root'); }}>
							{driveOpen ? 'Close Drive picker' : 'Import from Google Drive'}
						</button>
					{:else}
						<a class="btn-ghost btn-sm" href="/settings#drive">Connect Google Drive in settings</a>
					{/if}
				{/if}
			</div>
			<p class="muted-sm">Any format. Files are locked on upload and only you can see them until released.</p>
			{#if fvUploading}
				<div class="fv-bar"><div class="fv-fill" style="width:{fvProgress}%"></div></div>
			{/if}
			{#if fvUploadError}<p class="form-error" role="alert">{fvUploadError}</p>{/if}
			{#if form?.uploadFailed && form?.error}<p class="form-error" role="alert">{form.error}</p>{/if}
			{#if driveOpen}
				<div class="fv-drive-panel">
					{#if drivePicking && driveItems.length === 0}
						<p class="muted-sm">Loading your Drive…</p>
					{/if}
					{#if driveTrail.length > 0}
						<nav class="fv-drive-crumbs" aria-label="Drive folder path">
							<button type="button" onclick={() => { driveTrail = []; openFolder('root'); }}>My Drive</button>
							{#each driveTrail as crumb, i (crumb.id)}
								<span class="sep">/</span>
								<button type="button" onclick={() => openFolder(crumb.id, null, driveTrail.slice(0, i))}>{crumb.name}</button>
							{/each}
						</nav>
					{/if}
					<ul class="fv-drive-list">
						{#each driveItems as item (item.id)}
							<li>
								{#if item.isFolder}
									<button type="button" class="fv-drive-row" onclick={() => openFolder(item.id, null, [...buildTrail(driveItems, driveItems.indexOf(item)), item])}>
										<span class="fv-icon">DIR</span>
										<span class="name">{item.name}</span>
									</button>
								{:else}
									<label class="fv-drive-row" class:disabled={!item.importable}>
										<input
											type="checkbox"
											checked={driveQueue.includes(item.id)}
											disabled={!item.importable || driveImporting}
											onchange={(e) => toggleSelect(item, e.currentTarget.checked)}
										/>
										<span class="fv-icon">{fvIconFor('manifest', item.mimeType)}</span>
										<span class="name">{item.name}</span>
										<span class="sub tnum">{formatFileSize(item.size)}</span>
									</label>
									{#if item.blockedReason}<p class="muted-sm fv-block">{item.blockedReason}</p>{/if}
								{/if}
							</li>
						{/each}
					</ul>
					{#if driveNextPage}
						<button type="button" class="btn-ghost btn-sm" onclick={() => openFolder(driveFolder, driveNextPage)}>Load more</button>
					{/if}
					{#if driveError}<p class="form-error" role="alert">{driveError}</p>{/if}
					{#if driveImporting || driveDone > 0}
						<div class="fv-bar">
							<div class="fv-fill" style="width:{driveQueue.length ? Math.round((driveDone / (driveDone + driveQueue.length)) * 100) : 100}%"></div>
						</div>
						<p class="muted-sm">Imported {driveDone} of {driveDone + driveQueue.length}…</p>
					{/if}
					{#if driveSkipped.length > 0}
						<ul class="fv-drive-skipped">
							{#each driveSkipped as sk, i (i)}
								<li><strong>{sk.name}</strong> — {sk.reason}</li>
							{/each}
						</ul>
					{/if}
					<button type="button" class="btn-dark btn-sm" onclick={importSelected} disabled={driveQueue.length === 0 || driveImporting}>
						{driveImporting ? 'Importing…' : `Import ${driveQueue.length || ''} selected`}
					</button>
				</div>
			{/if}
		{/if}

		{#if (data.milestones ?? []).length > 0}
			<ul class="milestone-strip">
				{#each data.milestones as m}
					{@const mReleased = (data.vaultFiles ?? []).some(/** @param {any} f */ (f) => f.milestone_id === m.id && f.released_at)}
					<li>
						<button
							type="button"
							class="milestone-chip {mReleased ? 'paid' : ''}"
							onclick={() => (activeTab = 'invoices')}
							title={mReleased ? 'Released — view in Invoices' : m.paid_at ? 'Paid — no files currently available' : 'See the invoice that unlocks this'}
						>
							<span class="milestone-chip-title">{m.title}</span>
							{#if m.amount_cents}
								<span class="milestone-chip-amount tnum">${(m.amount_cents / 100).toFixed(2)}</span>
							{/if}
							<StatusPill variant={mReleased || m.paid_at ? 'paid' : 'pending'} label={mReleased ? 'Released' : m.paid_at ? 'Paid' : 'Locked'} />
						</button>
					</li>
				{/each}
			</ul>
		{/if}

		{#if (data.vaultFiles ?? []).length === 0}
			{#if data.vaultLoadFailed}
				<p class="muted-sm">The vault could not load just now — this is not an empty vault. Reload the page to try again.</p>
			{:else}
				<p class="muted-sm">{#if isClientViewer}No files yet. Files your studio shares with you appear here — they unlock as soon as their invoice is paid.{:else}Your vault is empty. Upload deliverables to share them with your client — files stay locked until their invoice is paid.{/if}</p>
				{#if !isClientViewer && data.canIssueInvoice}
					<label class="btn-dark btn-sm" for="fv-file">Upload to vault</label>
				{/if}
			{/if}
		{:else}
			<ul class="file-list">
				{#each data.vaultFiles as f (f.id)}
					{@const fms = (data.milestones ?? []).find(/** @param {any} m */ (m) => m.id === f.milestone_id)}
					{@const fkind = f.preview_kind === 'image' ? 'IMG' : f.preview_kind === 'pdf' ? 'PDF' : f.preview_kind === 'video' ? 'VID' : f.preview_kind === 'audio' ? 'AUD' : 'FILE'}
					<li class="file-row">
						<span class="file-kind" aria-hidden="true">{fkind}</span>
						<span class="file-meta">
							{#if f.released_at}
								<a href="/vault/{data.project.id}/f/{f.id}" class="file-name">{f.file_name}</a>
							{:else if f.preview_kind === 'image'}
								<button type="button" class="file-name" onclick={() => openVaultPreview(f)}>{f.file_name}</button>
							{:else}
								<span class="file-name">{f.file_name}</span>
							{/if}
							<span class="file-type">{f.created_at ? `Sent ${timeAgo(f.created_at)}` : formatFileSize(f.file_size)}</span>
							{#if fms}
								<span class="file-milestone">Milestone: {fms.title}{fms.amount_cents ? ` — unlocks on $${(fms.amount_cents / 100).toFixed(2)} payment` : ''}</span>
							{:else if !f.released_at}
								<span class="file-milestone">
									{#if (data.invoices ?? []).length > 0}
										Unlocks when its invoice is paid —
										<button type="button" class="file-invoice-link" onclick={() => (activeTab = 'invoices')}>
											view invoices
										</button>
									{:else}
										No invoice covers this file yet —
										{#if data.project?.booking_url}
											<a href={data.project.booking_url} target="_blank" rel="noopener noreferrer" class="file-invoice-link">book a call with your studio</a> with any questions
										{:else}
											reply to your studio's emails with any questions
										{/if}
									{/if}
								</span>
							{/if}
						</span>
						{#if f.released_at}
							<StatusPill variant="paid" label="Available" />
						{:else}
							<StatusPill variant="pending" label="Locked" />
							{#if f.preview_kind === 'image'}
								<button
									type="button"
									class="vault-thumb"
									onclick={() => openVaultPreview(f)}
									aria-label="Preview {f.file_name}"
								>
									<img
										src="/vault/{data.project.id}/preview/{f.id}"
										alt=""
										loading="lazy"
										draggable="false"
									/>
									<span class="vault-thumb-watermark" aria-hidden="true">{brand.whiteLabel ? (brand.studioName || '') : 'Mise'}</span>
									<span class="vault-thumb-cta">Preview</span>
								</button>
							{/if}
						{/if}
						{#if f.released_at}
							<a class="btn-ghost btn-sm" href="/vault/{data.project.id}/f/{f.id}" download>Download</a>
						{/if}
						{#if data.canIssueInvoice || data.canManageProject}
							<span class="fv-row-actions">
								{#if data.canIssueInvoice && !f.released_at}
									<form method="POST" action="?/releaseFile" onsubmit={(e) => { if (!confirm(`Release "${f.file_name}" to the client? This is permanent — the client can download it immediately.`)) e.preventDefault(); }}>
										<input type="hidden" name="file_id" value={f.id} />
										<button type="submit" class="btn-dark btn-sm">Mark paid &amp; release</button>
									</form>
								{/if}
								{#if data.canManageProject}
									{#if !f.released_at && (data.milestones ?? []).length > 0}
										<form method="POST" action="?/assignFileMilestone">
											<input type="hidden" name="file_id" value={f.id} />
											<select name="milestone_id" value={f.milestone_id ?? ''} aria-label="Milestone for {f.file_name}" onchange={(e) => e.currentTarget.form?.requestSubmit()}>
												<option value="">No milestone</option>
												{#each data.milestones as m (m.id)}
													<option value={m.id} disabled={!!m.paid_at}>{m.title}{m.paid_at ? ' (paid)' : ''}</option>
												{/each}
											</select>
										</form>
									{/if}
									{#if !f.released_at && isApprovalPreviewable(f)}
										<form method="POST" action="?/sendForApproval">
											<input type="hidden" name="file_id" value={f.id} />
											<button type="submit" class="btn-ghost btn-sm">Send for approval</button>
										</form>
									{/if}
									<form method="POST" action="?/deleteFile" onsubmit={(e) => { if (!confirm(`Move "${f.file_name}" to trash? It will disappear from the vault for everyone, but you can restore it from Trash.`)) e.preventDefault(); }}>
										<input type="hidden" name="file_id" value={f.id} />
										<button type="submit" class="btn-ghost btn-sm danger">Trash</button>
									</form>
								{/if}
							</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	{#if data.canManageProject && (data.trashedFiles ?? []).length > 0}
		<section class="fv-trash">
			<h2 class="section-title">Trash ({(data.trashedFiles ?? []).length})</h2>
			<p class="section-sub">Trashed files are hidden from everyone, including clients. Restore them, or delete them forever. Files in trash still count toward your storage until permanently deleted.</p>
			<ul class="file-list">
				{#each data.trashedFiles as tf (tf.id)}
					<li class="file-row">
						<span class="file-meta">
							<span class="file-name">{tf.file_name}</span>
							<span class="file-type">Deleted {tf.deleted_at ? new Date(tf.deleted_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : ''} · {formatFileSize(tf.file_size)}</span>
						</span>
						<span class="fv-row-actions">
							<form method="POST" action="?/restoreFile">
								<input type="hidden" name="file_id" value={tf.id} />
								<button type="submit" class="btn-ghost btn-sm">Restore</button>
							</form>
							<form method="POST" action="?/permanentDeleteFile" onsubmit={(e) => { if (!confirm(`Permanently delete "${tf.file_name}"? This destroys the file and cannot be undone.`)) e.preventDefault(); }}>
								<input type="hidden" name="file_id" value={tf.id} />
								<button type="submit" class="btn-ghost btn-sm danger">Delete forever</button>
							</form>
						</span>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
	</div>

	<div hidden={!(bookingsInOverview && (activeTab === 'overview' || activeTab === 'bookings'))}>
		<section class="card">
			<h2 class="section-title">Bookings</h2>
			{#if data.project?.booking_url}
				<p class="section-sub">
					Schedule time with your studio. This opens your studio's booking page in a new tab.
				</p>
				<a
					href={data.project.booking_url}
					target="_blank"
					rel="noopener noreferrer"
					class="btn-brand btn-lg"
				>
					Book a call
				</a>
			{:else}
				<p class="muted-sm">
					Your studio hasn't shared a booking link yet.
				</p>
			{/if}
		</section>
	</div>

	<!-- Asset preview: slide-out panel, checkout-card style.
	     Shows the legacy deliverable OR a locked vault image (tiered preview
	     route). Vault previews are always watermarked for client viewers. -->
	{#if previewOpen && (data.deliverable?.file_url || vaultPreview)}
		<div
			class="preview-backdrop"
			role="presentation"
			onclick={closePreview}
		></div>
		<div class="preview-panel" role="dialog" aria-modal="true" aria-label="Asset preview">
			<div class="preview-head">
				<div>
					<h3 class="preview-title">{vaultPreview?.name ?? data.deliverable.title ?? 'Asset'}</h3>
					{#if vaultPreview}
						<span class="pill pill-warning">
							{vaultPreview.locked ? 'Preview — full resolution unlocks on payment' : 'Released'}
						</span>
					{:else}
						<StatusPill variant={data.deliverable.status === 'approved' ? 'paid' : 'pending'} label={data.deliverable.status === 'approved' ? 'Approved' : 'Awaiting review'} />
					{/if}
				</div>
				<button
					type="button"
					class="preview-close"
					aria-label="Close preview"
					onclick={closePreview}
				>✕</button>
			</div>
			<div class="preview-body">
				<div class="preview-img-wrap">
					<img
						src={vaultPreview?.src ?? data.deliverable.file_url}
						alt="Deliverable preview"
						class="preview-img"
						draggable="false"
					/>
					{#if vaultPreview ? (vaultPreview.locked && isClientViewer) : data.deliverable.status === 'pending_approval'}
						<div class="watermark" aria-hidden="true">
							{#each Array(12) as _}
								<span>{brand.whiteLabel ? (brand.studioName || '') : 'Mise'}</span>
							{/each}
						</div>
					{/if}
				</div>
			</div>
			<div class="preview-foot" class:preview-foot-float={!vaultPreview && data.deliverable?.status === 'pending_approval' && isClientViewer && !form?.revisionSent}>
				{#if !vaultPreview && data.deliverable && data.deliverable.status === 'pending_approval' && !form?.deliverableId}
					<!-- Approve / revise is the CLIENT's leg: the owner sees the
					     deliverable but cannot approve their own work. The server
					     actions enforce the same role check. -->
					{#if isClientViewer}
					{#if form?.revisionSent}
						<p class="form-success">Your revision notes are on their way — your studio will respond shortly.</p>
					{:else if showRevisionForm}
						<form method="POST" action="?/requestRevision" class="revision-form" onsubmit={() => (sendingRevision = true)}>
							<input type="hidden" name="deliverable_id" value={data.deliverable.id} />
							<label class="revision-label" for="revision-notes">
								Describe the changes you'd like:
							</label>
							<textarea
								id="revision-notes"
								name="notes"
								rows="4"
								required
								placeholder="e.g. The headline feels too small — could we try a bolder weight?"
								class="revision-notes"
							></textarea>
							<div class="revision-actions">
								<button
									type="button"
									class="btn-ghost"
									onclick={() => (showRevisionForm = false)}
								>
									Cancel
								</button>
								<button type="submit" class="btn-brand" disabled={sendingRevision}>
									{sendingRevision ? 'Sending…' : 'Send to Studio'}
								</button>
							</div>
						</form>
						{#if form?.error}
							<p class="form-error">{form.error}</p>
						{/if}
					{:else}
						<p class="preview-hint">
							If this meets your requirements, approve it below.
						</p>
						<form method="POST" action="?/approve" class="approval-form">
							<input type="hidden" name="deliverable_id" value={data.deliverable.id} />
							{#if !confirmingApprove}
								<button type="button" class="btn-brand" onclick={() => (confirmingApprove = true)}>
									Approve Asset
								</button>
							{:else}
								<button type="submit" class="btn-brand">Confirm approval</button>
								<button type="button" class="btn-ghost" onclick={() => (confirmingApprove = false)}>
									Cancel
								</button>
							{/if}
							<button
								type="button"
								class="btn-ghost"
								onclick={() => (showRevisionForm = true)}
							>
								Request Revision
							</button>
						</form>
						{#if form?.error}
							<p class="form-error">{form.error}</p>
						{/if}
					{/if}
					{/if}
				{:else if vaultPreview}
					<p class="preview-hint">
						Locked preview — the full file unlocks when its invoice is paid.
		{#if (data.invoices ?? []).length === 0}
							No invoice yet —
							{#if data.project?.booking_url}
								<a href={data.project.booking_url} target="_blank" rel="noopener noreferrer" class="file-invoice-link">book a call with your studio</a> with any questions.
							{:else}
								Reply to your studio's emails with any questions.
							{/if}
						{/if}
					</p>
				{:else}
					<div class="approved-banner">
						<p class="approved-text">This asset has been approved.</p>
						{#if isClientViewer}
							{#if !confirmingUnapprove}
								<button type="button" class="btn-ghost btn-sm" onclick={() => (confirmingUnapprove = true)}>
									Undo approval
								</button>
							{:else}
								<form method="POST" action="?/unapprove" class="approval-form">
									<input type="hidden" name="deliverable_id" value={data.deliverable.id} />
									<button type="submit" class="btn-ghost btn-sm">Confirm undo</button>
									<button type="button" class="btn-ghost btn-sm" onclick={() => (confirmingUnapprove = false)}>
										Keep approval
									</button>
								</form>
							{/if}
						{/if}
					</div>
				{/if}
			</div>
		</div>
	{/if}

	<div id="section-invoices" bind:this={sectionEls.invoices} hidden={activeTab !== 'invoices'}>
	<!--
		Invoices. The studio issues against the project; the client pays through
		Stripe Checkout. A verified payment flips the invoice to paid and
		releases the files it covers: a milestone invoice releases that
		milestone's files; a general invoice releases only unassigned files.
	-->
	<section>
		<!-- Q2-1: the issue + retainer forms rest closed behind these header
		     actions (the Contracts pattern below) — at rest the panel opens
		     on the note, any post-submit feedback, and the table. -->
		<div class="section-head-row">
			<h2 class="section-title">Invoices</h2>
			{#if data.canIssueInvoice && data.connectOnboarded}
				<div class="invoice-head-actions">
					<button type="button" class="btn-dark btn-sm" onclick={() => (showIssueForm = !showIssueForm)} aria-expanded={showIssueForm}>
						{showIssueForm ? 'Close' : 'Issue invoice'}
					</button>
					{#if !data.retainer}
						<button type="button" class="btn-dark btn-sm" onclick={() => (showRetainerForm = !showRetainerForm)} aria-expanded={showRetainerForm}>
							{showRetainerForm ? 'Close' : 'Start retainer'}
						</button>
					{/if}
				</div>
			{/if}
		</div>
		<p class="section-sub" data-invoice-note role="status" aria-live="polite">
			Paying an invoice releases the locked files it covers automatically.
			<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align: -1px; margin: 0 0.15rem 0 0.35rem;"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>Secure payment via Stripe — your card details never touch our servers.
		</p>

		{#if data.vaultRole === 'client' && (data.failedInvoiceIds ?? []).length > 0}
			<div class="notice-warning" role="status">
				<p class="notice-text">
					Your last payment attempt didn't go through — you haven't been charged. The invoice is still open; try again below.
				</p>
			</div>
		{/if}

		{#if data.canIssueInvoice}
			{#if !data.connectOnboarded}
				<div class="notice-warning">
					<p class="notice-text">
						Connect Stripe to issue invoices and get paid through the portal.
					</p>
					<a href="/settings" target="_top" class="notice-link">Go to Settings →</a>
				</div>
			{:else}
				{#if showIssueForm}
				<form method="POST" action="?/issueInvoice" class="invoice-form">
					<label class="field">
						Amount (USD)
						<input type="number" name="amount" min="1" step="0.01" required placeholder="500.00"
							class="input amount-input" />
					</label>
					<label class="field">
						Due date
						<input type="date" name="due_date" class="input" />
					</label>
					<button type="submit" class="btn-dark">
						Issue invoice
					</button>
				</form>
				{/if}
				<!-- Post-submit feedback stays OUTSIDE the toggle (Q2-1): after
				     the full-page POST the form rests closed and these notes
				     are what the studio sees. -->
				{#if form?.issued}
					<p class="form-success">Invoice issued — the client has been notified.</p>
				{/if}
				{#if form?.needsConfirm}
					<div class="notice-warning" role="status">
						<p class="notice-text">
							{form.warning} Issue anyway?
						</p>
						<form method="POST" action="?/issueInvoice" class="invoice-form">
							<input type="hidden" name="amount" value={form.amount ?? ''} />
							<input type="hidden" name="due_date" value={form.dueDate ?? ''} />
							<input type="hidden" name="milestone_id" value={form.milestoneId ?? ''} />
							<input type="hidden" name="confirmed" value="true" />
							<button type="submit" class="btn-dark">Issue anyway</button>
						</form>
					</div>
				{:else if form?.warning}
					<p class="form-warning"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align: -2px; margin-right: 0.25rem;"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>{form.warning}</p>
				{/if}
				{#if form?.error && !form?.issued}
					<p class="form-error">{form.error}</p>
				{/if}
			{/if}
		{/if}

						<!--
			Monthly retainer. The studio sets a fixed monthly amount; Mise
			issues the invoice on schedule and the client pays through the
			normal flow (dunning and the late fee apply automatically).
			v1: monthly only, no proration — mid-cycle changes are cancel +
			create. The client never sees these controls (canIssueInvoice is
			studio-only).
		-->
		{#if data.canIssueInvoice && data.connectOnboarded}
			<section class="retainer-section">
				<h3 class="section-title">Monthly retainer</h3>
				{#if !data.retainer}
					<p class="muted-sm">Bill this client a fixed amount every month — Mise issues the invoice on schedule and chases it if it's late.</p>
					{#if showRetainerForm}
					<form method="POST" action="?/createRetainer" class="invoice-form">
						<label class="field">
							Amount / month (USD)
							<input type="number" name="amount" min="1" step="0.01" required placeholder="500.00"
								class="input amount-input" />
						</label>
						<label class="field">
							Description
							<input type="text" name="description" maxlength="120" placeholder="e.g. Monthly design retainer"
								class="input" />
						</label>
						<label class="field">
							Start date
							<input type="date" name="start_date" required class="input" />
						</label>
						<button type="submit" class="btn-dark">
							Start retainer
						</button>
					</form>
					{/if}
					{#if form?.retainerStarted}
						<p class="form-success">Retainer started — the first invoice has been issued and the client notified.</p>
					{/if}
				{:else}
					{@const r = data.retainer}
					<div class="retainer-card">
						<div class="retainer-main tnum">
							<strong>${(r.amount_cents / 100).toFixed(2)}/mo</strong>
							{#if r.description}<span class="muted-sm"> — {r.description}</span>{/if}
						</div>
						<p class="muted-sm">
							Status: {r.status}
							{#if r.status === 'active'} · next invoice {new Date(r.next_run_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}{/if}
							{#if r.status === 'paused'} · paused — no invoices until resumed{/if}
						</p>
						{#if r.last_error}
							<p class="form-warning">Last run failed: {r.last_error}</p>
						{/if}
						<div class="retainer-actions">
							{#if r.status === 'active'}
								<form method="POST" action="?/pauseRetainer">
									<input type="hidden" name="retainer_id" value={r.id} />
									<button type="submit" class="btn-ghost">Pause</button>
								</form>
							{:else if r.status === 'paused'}
								<form method="POST" action="?/resumeRetainer">
									<input type="hidden" name="retainer_id" value={r.id} />
									<button type="submit" class="btn-dark">Resume</button>
								</form>
							{/if}
							{#if r.status !== 'cancelled'}
								<form method="POST" action="?/cancelRetainer">
									<input type="hidden" name="retainer_id" value={r.id} />
									<button type="submit" class="btn-ghost danger">Cancel retainer</button>
								</form>
							{/if}
						</div>
						<p class="muted-sm">To change the amount mid-cycle, cancel and start a new retainer — missed paused cycles are never backfilled.</p>
					</div>
					{#if form?.retainerPaused}<p class="form-success">Retainer paused.</p>{/if}
					{#if form?.retainerResumed}<p class="form-success">Retainer resumed.</p>{/if}
					{#if form?.retainerCancelled}<p class="form-success">Retainer cancelled. Already-issued invoices are unaffected.</p>{/if}
				{/if}
				{#if form?.retainerForm && form?.error}
					<p class="form-error">{form.error}</p>
				{/if}
			</section>
		{/if}

		{#if (data.invoices ?? []).length === 0}
			<p class="muted-sm">{#if isClientViewer}No invoices yet. When your studio sends you an invoice, it appears here.{:else}No invoices yet. Use Issue invoice to start getting paid.{/if}</p>
			{#if !isClientViewer && data.canIssueInvoice}
				{#if data.connectOnboarded}
					<button type="button" class="btn-dark btn-sm" onclick={() => (showIssueForm = true)}>Issue invoice</button>
				{:else}
					<a href="/settings" class="btn-dark btn-sm">Connect Stripe to issue invoices</a>
				{/if}
			{/if}
		{:else}
			{#if form?.resent}<p class="form-success">Invoice email re-sent.</p>{/if}
			{#if form?.voided}<p class="form-success">Invoice voided.</p>{/if}
			<div class="table-wrap">
				<table class="data-table">
					<thead>
						<tr>
							<th scope="col">Amount</th>
							<th scope="col">Status</th>
							<th scope="col">Due / Paid</th>
							<th scope="col"><span class="sr-only">Action</span></th>
						</tr>
					</thead>
					<tbody>
						{#each data.invoices as inv (inv.id)}
							{@const confirming = inv.payment_state === 'processing' || forceProcessingId === inv.id}
							<tr>
								<td class="tnum invoice-amount">
									${(inv.amount_cents / 100).toFixed(2)}
									{#if inv.milestone_title}
										<span class="pill pill-info" title="Milestone invoice — paying releases this milestone's files">
											⛏ {inv.milestone_title}
										</span>
									{/if}
								</td>
								<td>
									<!-- Q2-4: one chip primitive in both modes — the
									     mirror/legacy pill switch is retired; label and
									     variant come from $lib/invoiceLabels.js. The
									     checkout-state chips carry explanatory titles,
									     so the title rides a wrapper span. -->
									<StatusPill variant={invoiceStatusVariant(inv.status)} label={invoiceStatusLabel(inv.status)} />
									{#if inv.payment_state === 'pending'}
										<span title="You started checkout for this invoice — no payment has been taken yet">
											<StatusPill variant="pending" label="Payment pending" />
										</span>
									{:else if confirming}
										<span title="Your payment is being confirmed — your files will unlock automatically">
											<StatusPill variant="pending" label="Confirming payment" />
										</span>
									{/if}
								</td>
								<td class="invoice-meta">
									{#if inv.status === 'paid' && inv.paid_at}
										Paid {new Date(inv.paid_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
									{:else if inv.status === 'void'}
										Voided
									{:else if inv.due_at}
										Due {new Date(inv.due_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
									{:else}
										Due on receipt
									{/if}
								</td>
								<td>
									{#if (inv.status === 'sent' || inv.status === 'overdue') && !data.canIssueInvoice}
										{#if confirming}
											<button
												type="button"
												class="btn-brand btn-sm pay-btn"
												disabled
												title="Your payment is being confirmed"
											>Confirming…</button>
										{:else}
											<button
												type="button"
												class="btn-brand btn-sm pay-btn"
												title={inv.payment_state === 'pending' ? 'Continue your secure Stripe checkout' : 'Pay securely via Stripe'}
												disabled={checkingOut === inv.id}
												onclick={() => startCheckout(inv.id)}
											>{checkingOut === inv.id ? 'Starting checkout…' : inv.payment_state === 'pending' ? 'Resume payment' : 'Pay now'}</button>
										{/if}
									{/if}
									{#if data.canIssueInvoice && (inv.status === 'sent' || inv.status === 'overdue')}
										<span class="inv-studio-actions">
											<form method="POST" action="?/resendInvoice">
												<input type="hidden" name="invoice_id" value={inv.id} />
												<button type="submit" class="btn-ghost btn-sm">Re-send</button>
											</form>
											<form method="POST" action="?/voidInvoice" onsubmit={(e) => { if (!confirm(`Void the $${(inv.amount_cents / 100).toFixed(2)} invoice? It can no longer be paid. The client will be notified.`)) e.preventDefault(); }}>
												<input type="hidden" name="invoice_id" value={inv.id} />
												<button type="submit" class="btn-ghost btn-sm danger">Void</button>
											</form>
										</span>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if checkoutError}
				<p class="form-error" role="alert">{checkoutError}</p>
			{/if}
		{/if}
	</section>
	</div>

	<div id="section-agreements" bind:this={sectionEls.agreements} hidden={activeTab !== 'agreements'}>
		<!--
		Contracts. Studio drafts and sends; the client signs in the portal
		by typing their full name. Signing stores a sha256 over the frozen
		body — the signed view shows the hash and timestamp as the record.
		Signed contracts are immutable; only drafts/sent can be voided.
		-->
		{#if data.canIssueInvoice || isClientViewer}
		<section class="retainer-section">
			<div class="section-head-row">
				<h3 class="section-title">Contracts</h3>
				{#if data.canIssueInvoice}
					<button type="button" class="btn-dark btn-sm" onclick={() => (showCreateForm = !showCreateForm)} aria-expanded={showCreateForm}>
						{showCreateForm ? 'Close' : 'New contract'}
					</button>
				{/if}
			</div>
			{#if data.canIssueInvoice && showCreateForm}
				<form method="POST" action="?/createContract" class="invoice-form">
					<label class="field">
						Title
						<input type="text" name="title" maxlength="200" required placeholder="e.g. Logo design agreement"
							class="input" />
					</label>
					<label class="field">
						Agreement text
						<textarea name="body" rows="6" required maxlength="50000"
							placeholder="The full agreement the client will sign…"
							class="input"></textarea>
					</label>
					<button type="submit" class="btn-dark">Create draft</button>
				</form>
				{#if form?.contractCreated}
					<p class="form-success">Draft created — send it when the text is final.</p>
				{/if}
			{/if}
			{#if (data.contracts ?? []).length === 0}
				<p class="muted-sm">{#if isClientViewer}No contracts yet. When your studio sends you an agreement, it appears here for review and signing.{:else}No contracts yet. Use New contract to draft your first agreement.{/if}</p>
			{:else}
				<ul class="file-list">
					{#each data.contracts as c (c.id)}
						<li class="contract-card">
							<div class="contract-main">
								<strong>{c.title}</strong>
								<StatusPill variant={c.status === 'signed' ? 'paid' : c.status === 'sent' ? 'pending' : 'neutral'} label={c.statusLabel || c.status} />
							</div>
							{#if c.status === 'signed'}
								<p class="muted-sm">
									Signed by {c.signer_name} on {new Date(c.signed_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
									{#if c.verified}<StatusPill variant="paid" label="Verified" />{:else}<StatusPill variant="overdue" label="Verification failed" />{/if}
									<a href="/project/{data.project.id}/certificate/{c.id}" class="cert-link">View certificate</a>
								</p>
								{#if c.signature_image && String(c.signature_image).startsWith('data:image/png;base64,')}
									<img src={c.signature_image} alt="Signature" class="sig-display" />
								{/if}
							{:else if c.status === 'sent'}
								<p class="muted-sm">Sent {new Date(c.sent_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} — awaiting signature.</p>
							{/if}
							<button type="button" class="contract-read-toggle" aria-expanded={openContractId === c.id} onclick={() => (openContractId = openContractId === c.id ? null : c.id)}>
								{openContractId === c.id ? 'Hide agreement' : 'Read agreement'}
							</button>
							{#if openContractId === c.id}
								<div class="contract-doc">
									<pre class="contract-text">{c.body}</pre>
								</div>
							{/if}
							<div class="retainer-actions">
								{#if data.canIssueInvoice && c.status === 'draft'}
									<form method="POST" action="?/sendContract">
										<input type="hidden" name="contract_id" value={c.id} />
										<button type="submit" class="btn-dark">Send for signing</button>
									</form>
								{/if}
								{#if data.canIssueInvoice && (c.status === 'draft' || c.status === 'sent')}
									<form method="POST" action="?/voidContract">
										<input type="hidden" name="contract_id" value={c.id} />
										<button type="submit" class="btn-ghost danger">Void</button>
									</form>
								{/if}

							</div>
								{#if isClientViewer && c.status === 'sent'}
									<!-- Q2-3: the signing action floats — a sticky bar in
									     the deliverable float grammar, as the card's last
									     child, so a client reaches it without scrolling to
									     the end of a long agreement body. Slim at rest;
									     expands in place to the same sign form. -->
									<div class="contract-sign-bar">
										<div class="sign-bar-head">
											<p class="sign-bar-note">{signBarOpenId === c.id ? 'Sign this agreement below.' : 'Ready for your signature.'}</p>
											<button type="button" class={signBarOpenId === c.id ? 'btn-ghost btn-sm' : 'btn-brand'} onclick={() => (signBarOpenId = signBarOpenId === c.id ? null : c.id)} aria-expanded={signBarOpenId === c.id}>
												{signBarOpenId === c.id ? 'Close' : 'Sign contract'}
											</button>
										</div>
										{#if signBarOpenId === c.id}

									<form method="POST" action="?/signContract" class="invoice-form sign-form" onsubmit={captureSignature}>
										<input type="hidden" name="contract_id" value={c.id} />
										<input type="hidden" name="signature_image" value={signatureDataUrl} />
										<div class="sig-toggle">
											<button type="button" class:active={sigMode === 'draw'} onclick={() => (sigMode = 'draw')}>Draw</button>
											<button type="button" class:active={sigMode === 'type'} onclick={() => (sigMode = 'type')}>Type</button>
										</div>
										{#if sigMode === 'draw'}
											<div class="field">
												<span>Sign with your finger, stylus, or mouse</span>
												<canvas
													bind:this={sigCanvas}
													class="sig-canvas"
													width="400"
													height="150"
													aria-label="Signature pad"
													onpointerdown={startSig}
													onpointermove={drawSig}
													onpointerup={endSig}
													onpointerleave={endSig}
												></canvas>
											</div>
											<button type="button" class="btn-ghost btn-sm" onclick={clearSig}>Clear</button>
										{/if}
										{#if sigMode === 'upload'}
											<label class="field">
												Upload a signature image (PNG, JPG)
												<input type="file" name="signature_upload" accept="image/png,image/jpeg" class="input" onchange={handleSigUpload} />
											</label>
										{/if}
										<label class="field">
											{sigMode === 'draw' ? 'Type your full name (for the record)' : 'Type your full name to sign'}
											<input type="text" name="signer_name" required maxlength="120"
												placeholder="Your full legal name" class="input" />
										</label>
										<label class="consent-field">
											<input type="checkbox" name="esign_consent" value="yes" required />
											<span>I agree to sign this document electronically. I understand that my electronic signature has the same legal effect as a handwritten signature.</span>
										</label>
										<button type="submit" class="btn-brand">Sign contract</button>
									</form>
										{/if}
									</div>
								{/if}
						</li>
					{/each}
				</ul>
				{#if form?.contractSent}
					<p class="form-success">Contract sent — ready for the client in their portal.</p>
				{/if}
				{#if form?.contractVoided}
					<p class="form-success">Contract voided.</p>
				{/if}
				{#if form?.contractSigned}
					<p class="form-success">Signed — recorded with timestamp and signature hash.</p>
				{/if}
			{/if}
			{#if form?.contractForm && form?.error}
				<p class="form-error">{form.error}</p>
			{/if}
		</section>
		{/if}

		<!-- Intake section merged into Agreements & Intake tab -->
		<!--
		Client intake questionnaire. The studio builds the questions;
		the client answers them in the portal. Submissions are atomic —
		either every answer saves or none does. v1: no conditional logic,
		no file uploads, no multi-page flow.
		-->
		{#if data.canIssueInvoice || isClientViewer}
		<section class="retainer-section">
			<div class="section-head-row">
				<h3 class="section-title">Client intake</h3>
				{#if data.canIssueInvoice}
					<button type="button" class="btn-dark btn-sm" onclick={() => (showIntakeForm = !showIntakeForm)} aria-expanded={showIntakeForm}>
						{showIntakeForm ? 'Close' : 'Add question'}
					</button>
				{/if}
			</div>
			{#if data.canIssueInvoice && showIntakeForm}
				<form method="POST" action="?/addIntakeQuestion" class="invoice-form">
					<label class="field">
						Question
						<input type="text" name="question_text" maxlength="500" required
							placeholder="e.g. What three words describe your brand?" class="input" />
					</label>
					<label class="field">
						Answer type
						<select name="question_type" class="input">
							<option value="text">Short text</option>
							<option value="textarea">Long text</option>
							<option value="select">Choice</option>
						</select>
					</label>
					<label class="field">
						Choices <span class="muted-sm">(choice questions only — comma-separated, at least 2)</span>
						<input type="text" name="options" maxlength="2000"
							placeholder="e.g. Bold, Minimal, Playful" class="input" />
					</label>
					<label class="field checkbox-field">
						<input type="checkbox" name="is_required" checked /> Required
					</label>
					<button type="submit" class="btn-dark">Add question</button>
				</form>
				{#if form?.intakeQuestionAdded}
					<p class="form-success">Question added.</p>
				{/if}
				{#if form?.intakeQuestionDeleted}
					<p class="form-success">Question deleted — its answers were removed too.</p>
				{/if}
			{/if}

			{#if (data.intakeQuestions ?? []).length === 0}
				<p class="muted-sm">
					{#if data.canIssueInvoice}
						No intake questions yet. Use Add question to start learning about your client's needs.
					{:else}
						The studio hasn't added intake questions yet.
					{/if}
				</p>
			{:else if isClientViewer}
				<form method="POST" action="?/submitIntake" class="invoice-form intake-answer-form">
					{#each data.intakeQuestions as q (q.id)}
						<label class="field">
							{q.question_text}
							{#if q.is_required}<span class="required-mark" title="Required">*</span>{/if}
							{#if q.question_type === 'select'}
								<select name="answer_{q.id}" class="input" required={q.is_required}>
									<option value="">Choose…</option>
									{#each q.options as opt (opt)}
										<option value={opt} selected={(data.intakeAnswers ?? {})[q.id] === opt}>{opt}</option>
									{/each}
								</select>
							{:else if q.question_type === 'textarea'}
								<textarea name="answer_{q.id}" rows="4" maxlength="5000" class="input"
									required={q.is_required}>{(data.intakeAnswers ?? {})[q.id] ?? ''}</textarea>
							{:else}
								<input type="text" name="answer_{q.id}" maxlength="5000" class="input"
									required={q.is_required} value={(data.intakeAnswers ?? {})[q.id] ?? ''} />
							{/if}
						</label>
					{/each}
					<button type="submit" class="btn-brand">Submit answers</button>
				</form>
				{#if form?.intakeSubmitted}
					<p class="form-success">Answers submitted — visible to the studio in the project dashboard.</p>
				{/if}
			{/if}

			{#if data.canIssueInvoice && (data.intakeQuestions ?? []).length > 0}
				<ul class="file-list">
					{#each data.intakeQuestions as q (q.id)}
						<li class="file-row contract-row">
							<div class="contract-main">
								<strong>{q.question_text}</strong>
								<span class="pill pill-neutral">{q.question_type}</span>
								{#if q.is_required}<span class="pill pill-info">required</span>{/if}
							</div>
							{#if q.question_type === 'select'}
								<p class="muted-sm">Choices: {(q.options ?? []).join(', ')}</p>
							{/if}
							<div class="retainer-actions">
								<form method="POST" action="?/deleteIntakeQuestion">
									<input type="hidden" name="question_id" value={q.id} />
									<button type="submit" class="btn-ghost danger">Delete</button>
								</form>
							</div>
						</li>
					{/each}
				</ul>
			{/if}

			{#if data.canIssueInvoice && (data.intakeResponses ?? []).length > 0}
				<h4 class="subsection-title">Responses</h4>
				{#each data.intakeResponses as r (r.respondent_email)}
					<details class="contract-body intake-response">
						<summary class="muted-sm">
							{r.respondent_email} — {new Date(r.submitted_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
						</summary>
						<dl class="intake-qa">
							{#each r.answers as a (a.question_id)}
								<dt>{a.question_text}</dt>
								<dd>{a.answer_text || '—'}</dd>
							{/each}
						</dl>
					</details>
				{/each}
			{/if}

			{#if form?.intakeForm && form?.error}
				<p class="form-error">{form.error}</p>
			{/if}

			<!-- Client Intake files (Wave 3, Ruling 4): the studio side
			     of the write-only drop zone. Guests never see this list;
			     the load exposes intakeFiles to managers only. -->
			{#if data.canManageProject}
				<div class="intake-files">
					<h3 class="section-title">Client intake — files</h3>
					<p class="section-sub">Clients can drop source files — photos, logos, raw footage — into this project through a one-way link. No login, and they can't see or take back what they send. Intake files count toward your studio's storage.</p>
					{#if form?.intakeSaved}<p class="intake-saved">Saved — client intake is now {form.intakeEnabled ? 'on' : 'off'} for this project.</p>{/if}
					{#if form?.intakeFileRemoved}<p class="intake-saved">Intake file removed.</p>{/if}
					<form method="POST" action="?/setIntake" class="intake-toggle">
						<input type="hidden" name="enabled" value={data.intakeEnabled ? 'false' : 'true'} />
						<button type="submit" class="btn-ghost">{data.intakeEnabled ? 'Turn off client intake' : 'Enable Client Intake'}</button>
						{#if data.intakeEnabled}<span class="muted-sm">The drop zone is open at this project's page address — share that link with your client.</span>{/if}
					</form>
					{#if (data.intakeFiles ?? []).length === 0}
						<p class="muted-sm">No client files have been dropped here yet.</p>
					{:else}
						<ul class="file-list">
							{#each data.intakeFiles as f (f.id)}
								<li class="file-row">
									<div class="contract-main">
										<strong>{f.file_name}</strong>
										<span class="muted-sm">{(f.file_size / (1024 * 1024)).toFixed(2)} MB · {new Date(f.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
									</div>
									<div class="retainer-actions">
										<a class="btn-ghost" href={`/project/${data.project.id}/intake/${f.id}`}>Download</a>
										<form method="POST" action="?/deleteIntakeFile">
											<input type="hidden" name="fileId" value={f.id} />
											<button type="submit" class="btn-ghost danger">Remove</button>
										</form>
									</div>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			{/if}
		</section>
	{/if}
	</div>

	<div id="section-messages" bind:this={sectionEls.messages} hidden={activeTab !== 'messages'}>
		<section class="messages-section" aria-label="Project messages">
			<div class="section-head">
				<div>
					<h2 class="section-title">Messages</h2>
					<p class="section-sub">Discuss this project with {isClientViewer ? 'your studio' : 'your client'} — no email needed.</p>
				</div>
				<a class="btn-ghost messages-dl" href={`/api/projects/${data.project.id}/transcript`} download>Download transcript</a>
			</div>

			<div class="message-list" bind:this={messageListEl} role="log" aria-live="polite" aria-label="Message history">
				{#if messagesLoading && messages.length === 0}
					<p class="muted-sm">Loading messages…</p>
				{:else if messages.length === 0}
					<p class="muted-sm">No messages yet. Start the conversation — ask anything about this project.</p>
				{:else}
					{#each messages as msg (msg.id)}
						<div class="message" class:own={msg.sender_id === data.userId} data-role={msg.sender_role}>
							<div class="message-head">
								<strong>{msg.sender_name}</strong>
								<span class="pill {msg.sender_role === 'studio' ? 'pill-info' : 'pill-neutral'}">{msg.sender_role}</span>
								<time datetime={msg.created_at}>{new Date(msg.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>
							</div>
							<p class="message-body">{msg.body}</p>
						</div>
					{/each}
					{#if hasMoreMessages}
						<button type="button" class="btn-ghost btn-sm" onclick={loadMoreMessages} disabled={messagesLoading}>
							{messagesLoading ? 'Loading…' : 'Load older messages'}
						</button>
					{/if}
				{/if}
			</div>

			<form class="message-form" onsubmit={sendChatMessage}>
				<label class="sr-only" for="message-input">Type a message</label>
				<input
					id="message-input"
					type="text"
					bind:value={messageDraft}
					placeholder="Type a message…"
					maxlength="2000"
					autocomplete="off"
					class="input message-input"
					disabled={messageSending}
				/>
				<button type="submit" class="btn-brand" disabled={messageSending || !messageDraft.trim()}>
					{messageSending ? 'Sending…' : 'Send'}
				</button>
			</form>
			{#if messageError}
				<p class="form-error" role="alert">{messageError}</p>
			{/if}
		</section>
	</div>

	{#if !brand.whiteLabel}
		<footer class="portal-footer">
			<span class="powered">Powered by <a href="https://miseportal.com/" target="_blank" rel="noopener"><strong>Mise</strong></a> · <a href="https://miseportal.com/" target="_blank" rel="noopener" class="get-yours">Run your studio on it</a></span>
		</footer>
	{/if}
	{/if}
	</div>
</div>

<style>
	/* Support banner (Ruling 2): a Champagne-tinted strip mixed from
	   theme tokens (no raw hexes — the board ratchet), so the session
	   state reads as a platform element in both themes. */
	.support-banner {
		position: sticky;
		top: 0;
		z-index: 60;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding: 0.6rem 1rem;
		margin-bottom: 1rem;
		background: color-mix(in srgb, var(--gold) 18%, var(--bg));
		color: var(--ink);
		border-bottom: 2px solid var(--gold);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.support-banner form { margin: 0; }
	.support-exit {
		background: transparent;
		color: var(--ink);
		border: 1px solid var(--gold);
		border-radius: 999px;
		padding: 0.25rem 0.9rem;
		font: inherit;
		cursor: pointer;
	}
	.support-enter-form { display: grid; gap: 0.75rem; max-width: 30rem; margin-top: 1rem; text-align: left; }
	.portal-page {
		background: var(--bg);
		min-height: 100vh;
		font-family: 'Montserrat', -apple-system, sans-serif;
		color: var(--ink);
		position: relative;
	}
	.background-mesh {
		position: fixed;
		inset: 0;
		pointer-events: none;
		background: radial-gradient(circle at 50% 0%, rgba(255,255,255,0.03) 0%, rgba(10,10,10,0) 100%);
	}
	.portal-inner {
		max-width: 56rem;
		margin: 0 auto;
		padding: 1.5rem;
		position: relative;
	}
	/* UI mirror layout principle: fluid full-width — the workspace composes
	   the entire viewport beside the shell; no capped column in dead margins. */
	.portal-inner.mirror-fluid { max-width: none; }
	/* H1 (demo shell): at desktop widths the mirrored workspace is
	   viewport-height — the column scrolls internally while the page
	   itself never scrolls (the rail's effect locks body overflow at
	   the same breakpoint). Below it, natural page scroll. */
	@media (min-width: 1101px) {
		.portal-inner.mirror-fluid { height: 100dvh; overflow-y: auto; box-sizing: border-box; }
	}
	.portal-header {
		margin-bottom: 1.5rem;
		border-bottom: 1px solid var(--border);
		padding-bottom: 1rem;
	}
	.brand-row {
		display: flex;
		align-items: center;
		gap: 0.625rem;
		margin-bottom: 1rem;
	}
	.brand-logo-img {
		height: 1.75rem;
		width: auto;
		max-width: 8rem;
		object-fit: contain;
	}
	.brand-eyebrow {
		font-size: var(--text-sm);
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--ink-3);
	}
	.title-row {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.project-title {
		font-size: var(--text-2xl);
		font-weight: bold;
		color: var(--ink);
		margin: 0;
	}
	.project-sub {
		color: var(--ink-3);
		margin-top: 0.5rem;
	}
	.portal-tabs {
		display: flex;
		gap: 0.25rem;
		margin-bottom: 1.5rem;
		border-bottom: 1px solid var(--border);
		overflow-x: auto;
		scrollbar-width: none;
		-webkit-overflow-scrolling: touch;
	}
	.portal-tabs::-webkit-scrollbar { display: none; }
	/* Phase 29: Client action card */
	.client-action-card {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding: 1rem 1.25rem;
		margin-bottom: 1.25rem;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
	}
	.client-action-card[data-action-type="caught-up"] {
		justify-content: flex-start;
		border-color: var(--success-border, var(--border));
	}
	.client-action-card .action-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.75rem;
		height: 1.75rem;
		border-radius: 50%;
		background: var(--success-bg, var(--accent));
		color: var(--success-ink, var(--brand-ink));
		font-weight: 700;
		flex-shrink: 0;
	}
	.client-action-card .action-text {
		font-size: var(--text-base);
		font-weight: 600;
	}
	/* Phase 29: Client header — studio branding prominent */
	.client-header .brand-row {
		margin-bottom: 0.75rem;
	}
	.client-header .client-logo {
		width: 48px;
		height: 48px;
		border-radius: var(--radius-card);
	}
	.client-header .client-studio-name {
		font-size: var(--text-lg);
		font-weight: 700;
	}
	.client-header .client-title-row {
		margin-bottom: 0;
	}
	@media (max-width: 480px) {
		.client-action-card {
			flex-direction: column;
			align-items: stretch;
			text-align: center;
		}
		.client-action-card[data-action-type="caught-up"] {
			flex-direction: row;
			justify-content: center;
		}
	}
	.portal-tab {
		background: none;
		border: none;
		padding: 0.625rem 1rem;
		font-size: var(--text-md);
		font-weight: 600;
		color: var(--ink-3);
		cursor: pointer;
		margin-bottom: -1px;
		font-family: inherit;
		transition: color var(--dur-press) var(--ease-out), border-color var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out);
	}
	.portal-tab:hover { color: var(--ink); }
	.portal-tab.active { color: var(--ink); }
	.portal-tab:focus-visible { box-shadow: var(--focus-ring); outline: none; border-radius: var(--radius-control); }
	.portal-tabs { position: relative; }
	.tab-indicator {
		position: absolute;
		bottom: -1px;
		height: 2px;
		background: var(--brand);
		transition: left 250ms var(--ease-out), width 250ms var(--ease-out);
		pointer-events: none;
	}
	.card {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		box-shadow: var(--highlight-inset);
		padding: 1.5rem;
	}
	.approval-form {
		display: flex;
		gap: 1rem;
		margin: 0;
	}
	.revision-form {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		margin: 0;
	}
	.revision-label {
		font-size: var(--text-md);
		font-weight: 600;
		color: var(--ink);
	}
	.revision-notes {
		width: 100%;
		box-sizing: border-box;
		padding: 0.75rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		font-size: var(--text-md);
		font-family: inherit;
		resize: vertical;
		background: var(--surface-2);
		color: var(--ink);
	}
	.revision-notes:focus {
		outline: none;
		border-color: var(--brand, #C8A66A);
		/* The ring derives from the same brand color (color-mix, no second
		   violet literal); --brand is always set inline on .portal-page. */
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--brand) 12%, transparent);
	}
	.revision-actions {
		display: flex;
		gap: 0.75rem;
		justify-content: flex-end;
	}
	.vault-section { margin-top: 2rem; }
	.deliverable-section { margin-bottom: 0; }

	/* Approval loop (migration 066): pending review + read-only history. */
	.approval-block { margin: 0 0 1.25rem; }
	.approval-review {
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		background: var(--surface);
		padding: 1rem;
		margin-bottom: 1rem;
	}
	.approval-title { margin: 0 0 0.25rem; font-size: var(--text-md); }
	.approval-preview-wrap { position: relative; margin: 0.75rem 0; max-width: 420px; }
	.approval-preview { display: block; width: 100%; height: auto; border-radius: var(--radius-control); }
	.approval-actions { display: flex; gap: 0.5rem; flex-wrap: wrap; margin-top: 0.75rem; }
	.approval-actions form { margin: 0; }
	.approval-history-title { margin: 0 0 0.5rem; font-size: var(--text-md); }
	.approval-history { list-style: none; margin: 0; padding: 0; }
	.approval-history-row {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
		flex-wrap: wrap;
		padding: 0.4rem 0;
		border-top: 1px solid var(--border);
		font-size: var(--text-sm);
	}

	/* Milestone strip: which payment gates which files, at a glance. */
	.milestone-strip {
		list-style: none;
		margin: 0 0 1rem;
		padding: 0;
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.milestone-chip {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: 999px;
		padding: 0.375rem 0.75rem;
		font-size: var(--text-xs);
		font-family: inherit;
		color: inherit;
		cursor: pointer;
	}
	.milestone-chip:hover { border-color: var(--border-2); }
	.milestone-chip.paid { border-color: var(--ok-line); }
	.milestone-chip-title { font-weight: 600; color: var(--ink); }
	.milestone-chip-amount { color: var(--ink-3); }
	.file-milestone {
		font-size: var(--text-xs);
		color: var(--ink-3);
		margin-top: 0.125rem;
	}

	.file-invoice-link {
		background: none;
		border: none;
		padding: 0;
		font: inherit;
		color: var(--brand, #C8A66A);
		text-decoration: underline;
		cursor: pointer;
		border-radius: var(--radius-control);
	}
	.file-invoice-link:focus-visible { box-shadow: var(--focus-ring); outline: none; }
	.asset-link:focus-visible { box-shadow: var(--focus-ring); outline: none; border-radius: var(--radius-control); }

	/* Asset preview slide-out panel */
	.preview-backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.65);
		backdrop-filter: blur(2px);
		z-index: 90;
	}
	.preview-panel {
		position: fixed;
		top: 0;
		right: 0;
		bottom: 0;
		width: min(30rem, 94vw);
		background: var(--bg-soft);
		border-left: 1px solid var(--border);
		box-shadow: var(--shadow-overlay);
		z-index: 100;
		display: flex;
		flex-direction: column;
		animation: preview-slide-in var(--dur-modal) var(--ease-out);
	}
	@keyframes preview-slide-in {
		from { transform: translateX(100%); }
		to { transform: translateX(0); }
	}
	.preview-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 1rem;
		padding: 1.25rem 1.25rem 1rem;
		border-bottom: 1px solid var(--border);
	}
	.preview-title {
		margin: 0 0 0.5rem;
		font-size: var(--text-lg);
		font-weight: 600;
		color: var(--ink);
	}
	.preview-close {
		flex-shrink: 0;
		width: 2rem;
		height: 2rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		background: var(--surface-2);
		border: 1px solid var(--border-2);
		border-radius: var(--radius-control);
		color: var(--ink-2);
		font-size: var(--text-md);
		cursor: pointer;
		transition: background var(--dur-press) var(--ease-out), color var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out);
	}
	.preview-close:hover { background: var(--surface-3); color: var(--ink); }
	.preview-close:focus-visible { box-shadow: var(--focus-ring); outline: none; }
	.preview-body {
		flex: 1;
		overflow-y: auto;
		padding: 1.25rem;
		display: flex;
		align-items: flex-start;
		justify-content: center;
	}
	.preview-img {
		max-width: 100%;
		height: auto;
		border-radius: var(--radius-card);
		border: 1px solid var(--border-2);
		display: block;
	}
	.preview-img-wrap {
		position: relative;
		display: inline-block;
		max-width: 100%;
	}
	.watermark {
		position: absolute;
		inset: 0;
		overflow: hidden;
		display: flex;
		flex-wrap: wrap;
		align-content: space-evenly;
		justify-content: space-evenly;
		pointer-events: none;
		user-select: none;
		border-radius: var(--radius-card);
	}
	.watermark span {
		font-size: var(--text-xl);
		font-weight: 800;
		letter-spacing: 0.08em;
		color: var(--ink-4);
		text-shadow: 0 1px 3px rgba(0, 0, 0, 0.45);
		transform: rotate(-28deg);
		padding: 1.25rem 1.75rem;
		white-space: nowrap;
	}
	.preview-foot {
		padding: 1.25rem;
		border-top: 1px solid var(--border);
		background: var(--surface);
	}
	.preview-hint {
		margin: 0 0 0.875rem;
		font-size: var(--text-md);
		color: var(--ink-3);
	}
	.asset-link {
		background: none;
		border: none;
		padding: 0;
		font-size: var(--text-lg);
		font-weight: 650;
		color: var(--ink);
		cursor: pointer;
		text-align: left;
		word-break: break-all;
	}
	.asset-link:hover { color: var(--accent); text-decoration: underline; }
	.section-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 1rem;
	}
	/* Q2-4: .section-head .pill retired with its last consumer (the
	   Deliverable awaiting-approval chip now renders via StatusPill). */
	.messages-dl {
		flex-shrink: 0;
		align-self: center;
		text-decoration: none;
		white-space: nowrap;
		font-size: var(--text-sm);
	}
	.section-title {
		font-size: var(--text-lg);
		font-weight: 600;
		color: var(--ink);
		margin: 0 0 0.25rem;
	}
	.section-sub {
		color: var(--ink-3);
		font-size: var(--text-md);
		margin: 0 0 1rem;
	}
	.muted-sm {
		color: var(--ink-3);
		font-size: var(--text-md);
	}
	.file-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.table-wrap {
		overflow-x: auto;
		-webkit-overflow-scrolling: touch;
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
	}
	.data-table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-sm);
	}
	.data-table thead th {
		text-align: left;
		font-size: var(--text-xs);
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--ink-4);
		padding: 0.75rem 1rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
		white-space: nowrap;
	}
	.data-table tbody td {
		padding: 0.75rem 1rem;
		border-bottom: 1px solid var(--border);
		vertical-align: middle;
	}
	.data-table tbody tr:last-child td {
		border-bottom: none;
	}
	.data-table tbody tr:hover {
		background: var(--surface);
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}
	.file-row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		box-shadow: var(--highlight-inset);
		padding: 0.75rem;
		flex-wrap: wrap;
	}
	.file-kind {
		width: 2.75rem;
		height: 2.75rem;
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		background: var(--accent-quiet);
		border: 1px solid var(--accent-line);
		border-radius: 0.75rem;
		font-size: var(--text-xs);
		font-weight: 800;
		letter-spacing: 0.04em;
		color: var(--accent);
	}
	.file-meta {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 12rem;
	}
	.file-name {
		font-size: var(--text-lg);
		font-weight: 650;
		color: var(--ink);
		word-break: break-all;
	}
	/* The filename IS the link (Acme-card pattern): reset anchor/button
	   chrome so it reads as the card's bold name, with a hover affordance. */
	.file-row a.file-name,
	.file-row button.file-name {
		background: none;
		border: none;
		padding: 0;
		font: inherit;
		color: var(--ink);
		text-decoration: none;
		cursor: pointer;
		text-align: left;
	}
	.file-row a.file-name:hover,
	.file-row button.file-name:hover {
		color: var(--accent);
		text-decoration: underline;
	}
	.file-row a.file-name:focus-visible,
	.file-row button.file-name:focus-visible {
		box-shadow: var(--focus-ring);
		outline: none;
		border-radius: var(--radius-control);
	}
	/* Locked-image preview thumbnail: tiered-resolution preview behind a
	   watermark, opening the slide-out panel on click. */
	.vault-thumb {
		position: relative;
		width: 5.5rem;
		height: 5.5rem;
		border-radius: var(--radius-control);
		overflow: hidden;
		border: 1px solid var(--border-2);
		background: var(--surface);
		cursor: pointer;
		padding: 0;
		flex-shrink: 0;
		transition: border-color var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out);
	}
	.vault-thumb:focus-visible { box-shadow: var(--focus-ring); outline: none; }
	.vault-thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
		user-select: none;
	}
	.vault-thumb-watermark {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: var(--text-xl);
		font-weight: 800;
		color: var(--ink-4);
		transform: rotate(-24deg);
		pointer-events: none;
	}
	.vault-thumb-cta {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		font-size: var(--text-xs);
		font-weight: 700;
		text-align: center;
		padding: 0.2rem 0;
		background: rgba(0,0,0,0.55);
		color: var(--ink);
		pointer-events: none;
	}
	.file-type {
		font-size: var(--text-xs);
		color: var(--ink-3);
	}
	.invoice-amount {
		font-size: var(--text-lg);
		font-weight: 700;
		color: var(--ink);
	}
	.invoice-meta {
		font-size: var(--text-xs);
		color: var(--ink-3);
		flex: 1;
		min-width: 10rem;
	}
	.pill {
		font-size: var(--text-xs);
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		padding: 0.25rem 0.5rem;
		border-radius: 999px;
		border: 1px solid transparent;
	}
	/* Q2-4: .pill-success / .pill-error retired — every success/error state
	   chip in this file renders through StatusPill now. The warning/info/
	   neutral tones remain for the non-state tags (milestone marker,
	   intake tags, sender role, vault-preview note). */
	.pill-warning { background: var(--warn-quiet); color: var(--warn); border-color: var(--warn-line); }
	.pill-info { background: var(--accent-quiet); color: var(--accent); border-color: var(--accent-line); }
	.pill-neutral { background: var(--surface-2); color: var(--ink-3); border-color: var(--border); }
	.btn-brand {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		background: var(--accent);
		color: #06121f;
		font-weight: 600;
		font-size: var(--text-md);
		padding: 0.625rem 1.25rem;
		border-radius: var(--radius-control);
		text-decoration: none;
		border: none;
		cursor: pointer;
		font-family: inherit;
		white-space: nowrap;
		transition: filter var(--dur-press) var(--ease-out), transform var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out);
	}
	.btn-brand:hover { filter: brightness(1.1); }
	.btn-brand:active:not(:disabled) { transform: scale(0.97); }
	.btn-brand:disabled { opacity: 0.6; cursor: wait; }
	.btn-brand:focus-visible { box-shadow: var(--focus-ring); outline: none; }
	.btn-brand.btn-lg { padding: 0.75rem 1.5rem; }
	.btn-brand.btn-sm {
		font-size: var(--text-xs);
		padding: 0.375rem 0.875rem;
		border-radius: var(--radius-control);
	}
	/* The pay button is the single most important tap target for revenue —
	 * it meets the 44px mobile guideline even in its small variant. */
	.pay-btn { min-height: 44px; padding-left: 1.25rem; padding-right: 1.25rem; }
	.btn-ghost {
		padding: 0.5rem 1.5rem;
		border: 1px solid var(--border-2);
		border-radius: var(--radius-control);
		color: var(--ink-2);
		font-weight: 500;
		background: transparent;
		cursor: pointer;
		font-family: inherit;
		transition: background var(--dur-press) var(--ease-out), color var(--dur-press) var(--ease-out), border-color var(--dur-press) var(--ease-out), transform var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out);
	}
	.btn-ghost:hover { background: var(--surface-2); }
	.btn-ghost:active { transform: scale(0.97); }
	.btn-ghost:focus-visible { box-shadow: var(--focus-ring); outline: none; }
	.btn-dark {
		padding: 0.5rem 1.25rem;
		background: var(--accent);
		color: #06121f;
		font-weight: 600;
		border-radius: var(--radius-control);
		border: none;
		cursor: pointer;
		font-size: var(--text-md);
		font-family: inherit;
		white-space: nowrap;
		transition: filter var(--dur-press) var(--ease-out), transform var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out);
	}
	.btn-dark:hover { filter: brightness(1.15); }
	.btn-dark:active { transform: scale(0.97); }
	.btn-dark:focus-visible { box-shadow: var(--focus-ring); outline: none; }
	.approved-banner {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		background: var(--ok-quiet);
		border: 1px solid var(--ok-line);
		padding: 1rem;
		border-radius: var(--radius-card);
		box-shadow: var(--highlight-inset);
	}
	.approved-text {
		font-size: var(--text-md);
		color: var(--ok);
		margin: 0;
	}
	.notice-warning {
		background: var(--warn-quiet);
		border: 1px solid var(--warn-line);
		border-radius: var(--radius-card);
		box-shadow: var(--highlight-inset);
		padding: 1rem;
		margin-bottom: 1rem;
	}
	.notice-text {
		font-size: var(--text-md);
		color: var(--warn);
		margin: 0 0 0.5rem;
	}
	.notice-link {
		font-size: var(--text-md);
		font-weight: 600;
		color: var(--warn);
	}
	.invoice-form {
		display: flex;
		gap: 0.75rem;
		flex-wrap: wrap;
		align-items: end;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		box-shadow: var(--highlight-inset);
		padding: 1rem;
		margin-bottom: 1rem;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--ink-3);
	}
	.input {
		padding: 0.5rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		font-size: var(--text-md);
		background: var(--surface-2);
		color: var(--ink);
		font-family: inherit;
		color-scheme: var(--color-scheme);
		transition: border-color var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out);
	}
	.input:hover { border-color: var(--border-2); }
	.input:focus-visible { border-color: var(--border-2); box-shadow: var(--focus-ring); outline: none; }
	.input::placeholder { color: var(--ink-4); }
	.form-error {
		color: var(--err);
		margin-top: 1rem;
		font-size: var(--text-md);
		font-weight: 500;
	}
	.form-success {
		color: var(--ok);
		font-size: var(--text-md);
		font-weight: 500;
	}
	.form-warning {
		color: var(--warn);
		background: var(--warn-quiet);
		border: 1px solid var(--warn-line);
		border-radius: var(--radius-card);
		padding: 0.6rem 0.8rem;
		font-size: var(--text-sm);
		font-weight: 500;
	}
	/* Monthly retainer section (Invoices tab, studio only). */
	.retainer-section {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		box-shadow: var(--highlight-inset);
		padding: 1rem;
		margin-bottom: 1rem;
	}
	/* Contracts section (shared with retainer section styles). */
	.contract-row {
		flex-direction: column;
		align-items: stretch;
		gap: 0.5rem;
	}
	.contract-main {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.contract-body {
		margin: 0;
	}
	.contract-body summary {
		cursor: pointer;
		border-radius: var(--radius-control);
	}
	.contract-body summary:focus-visible { box-shadow: var(--focus-ring); outline: none; }
	/* PR-E — Contracts window mirror (demo grammar): one surface in
	   the panel (no nested card-on-card), contracts as paper
	   documents, creation behind its action. */
	.intake-zone { max-width: 40rem; margin: 3rem auto; display: grid; gap: 0.9rem; }
	.intake-kicker { font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.08em; color: var(--ink-3); font-weight: 600; margin: 0; }
	.intake-form { display: flex; gap: 0.75rem; align-items: center; flex-wrap: wrap; }
	.intake-done { border: 1px solid var(--ok-line); background: var(--ok-quiet); color: var(--ink); border-radius: var(--radius-card); padding: 0.9rem 1.1rem; }
	.intake-files { margin-top: 2.5rem; display: grid; gap: 0.75rem; }
	.intake-toggle { display: flex; gap: 0.75rem; align-items: center; flex-wrap: wrap; }
	.intake-saved { color: var(--ok); font-size: var(--text-sm); margin: 0; }
	#section-agreements .retainer-section {
		background: transparent;
		border: none;
		box-shadow: none;
		padding: 0;
	}
	.section-head-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		margin-bottom: 1rem;
	}
	/* Q2-1: the Invoices header carries two form toggles side by side. */
	.invoice-head-actions {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.section-head-row .section-title { margin: 0; }
	.contract-card {
		background: #fff;
		color: #16222E;
		border: 1px solid rgba(15, 23, 42, 0.09);
		border-radius: var(--radius-card);
		box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 24px rgba(15, 23, 42, 0.06);
		padding: 1.125rem 1.25rem;
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 0.5rem;
	}
	.contract-card strong { color: #101B26; }
	.contract-card .muted-sm { color: #5A6B7B; }
	.contract-read-toggle {
		align-self: flex-start;
		background: none;
		border: none;
		padding: 0;
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 600;
		color: #9A7B3F;
		cursor: pointer;
	}
	.contract-doc {
		border-top: 1px solid rgba(15, 23, 42, 0.09);
		padding-top: 0.875rem;
	}
	.contract-card .contract-text {
		background: transparent;
		border: none;
		padding: 0;
		margin: 0;
		max-height: none;
		font-size: var(--text-base);
		line-height: 1.7;
		color: #24313D;
	}
	/* The client action bar floats over the document's lower edge
	   (demo Contract View grammar), replacing the inline foot row
	   for the pending-approval client state. */
	.preview-foot-float {
		position: absolute;
		left: 1rem;
		right: 1rem;
		bottom: 1rem;
		border: 1px solid var(--border);
		border-radius: 1rem;
		box-shadow: 0 16px 40px rgba(2, 8, 23, 0.35);
		z-index: 3;
	}

	.contract-text {
		white-space: pre-wrap;
		word-break: break-word;
		font-family: inherit;
		font-size: var(--text-md);
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		padding: 0.75rem;
		margin: 0.5rem 0 0;
		max-height: 20rem;
		overflow-y: auto;
	}
	.sign-form {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	/* Q2-3: the floating sign bar — the deliverable float grammar
	   (.preview-foot-float: sticky, 1rem insets, 1rem radius, the deep
	   float shadow) carried to the paper contract card, as its last
	   child. Paper surface via inherit (the card's own white) so the
	   stuck bar stays opaque over the agreement text scrolling under it. */
	.contract-sign-bar {
		position: sticky;
		bottom: 1rem;
		z-index: 3;
		margin-top: 1rem;
		background: inherit;
		border: 1px solid rgba(15, 23, 42, 0.09);
		border-radius: 1rem;
		box-shadow: 0 16px 40px rgba(2, 8, 23, 0.35);
		padding: 0.875rem 1rem;
	}
	.sign-bar-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
	}
	.sign-bar-note {
		margin: 0;
		font-weight: 600;
	}
	.contract-sign-bar .sign-form {
		margin-top: 0.875rem;
	}
	.consent-field {
		display: flex;
		gap: 0.5rem;
		align-items: flex-start;
		font-size: var(--text-sm);
		color: var(--ink-2);
		cursor: pointer;
	}
	.consent-field input[type="checkbox"] {
		margin-top: 0.2rem;
		flex-shrink: 0;
	}
	.sig-toggle {
		display: flex;
		gap: 0.5rem;
	}
	.sig-toggle button {
		flex: 1;
		padding: 0.5rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: var(--surface-2);
		color: var(--ink);
		cursor: pointer;
	}
	.sig-toggle button.active {
		background: var(--brand, #C8A66A);
		color: #fff;
		border-color: var(--brand, #C8A66A);
	}
	.sig-canvas {
		width: 100%;
		height: 150px;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: #1a1a1a;
		touch-action: none;
		cursor: crosshair;
	}
	.sig-display {
		max-width: 300px;
		height: auto;
		border: 1px solid var(--border);
		border-radius: var(--radius-control);
		background: #fff;
		margin-top: 0.5rem;
	}
	/* Intake questionnaire. */
	.checkbox-field {
		flex-direction: row;
		align-items: center;
		gap: 0.5rem;
	}
	.required-mark {
		color: var(--err);
		font-weight: 700;
	}
	.intake-answer-form {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.subsection-title {
		font-size: var(--text-md);
		margin: 1rem 0 0.5rem;
	}
	.intake-response {
		margin-bottom: 0.5rem;
	}
	.intake-qa {
		margin: 0.5rem 0 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	.intake-qa dt {
		font-weight: 600;
		font-size: var(--text-md);
	}
	.intake-qa dd {
		margin: 0;
		font-size: var(--text-md);
		white-space: pre-wrap;
		word-break: break-word;
	}
	.retainer-section .invoice-form {
		border: none;
		padding: 0.5rem 0 0;
		margin-bottom: 0.5rem;
		background: transparent;
	}
	.retainer-card {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding-top: 0.25rem;
	}
	.retainer-main {
		font-size: var(--text-lg);
	}
	.retainer-actions {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.btn-ghost.danger {
		color: var(--err);
		border-color: var(--err-line);
	}
	.btn-ghost.danger:hover { background: var(--err-quiet); }
	.portal-footer {
		margin-top: 2.5rem;
		padding-top: 1rem;
		border-top: 1px solid var(--border);
		text-align: center;
	}
	.powered {
		font-size: var(--text-xs);
		color: var(--ink-4);
	}
	.powered a { color: inherit; text-decoration: none; }
	.powered a:hover { color: var(--ink-2); text-decoration: underline; }
	.powered strong { color: var(--ink-3); }
	.powered .get-yours { color: var(--accent); }
	.error-text {
		background: var(--err-quiet);
		border: 1px solid var(--err-line);
		border-radius: var(--radius-card);
		color: var(--err);
		font-size: var(--text-md);
		line-height: 1.5;
		margin: 0;
		padding: 1rem;
	}
	.suspended-wall {
		background: rgba(245,158,11,0.08);
		border: 1px solid rgba(245,158,11,0.3);
		border-radius: var(--radius-card);
		padding: 2.5rem 2rem;
		text-align: center;
		max-width: 32rem;
		margin: 4rem auto;
	}
	.suspended-wall .project-title { margin: 0 0 0.75rem; }
	.suspended-banner {
		background: rgba(245,158,11,0.1);
		border: 1px solid rgba(245,158,11,0.3);
		border-radius: var(--radius-card);
		color: #FBBF24;
		font-size: var(--text-sm);
		font-weight: 600;
		padding: 0.75rem 1rem;
		margin-bottom: 1.25rem;
		text-align: center;
	}
	.amount-input { width: 10rem; }

	/* IF-4 (audit #2): below the shell breakpoint the Activity rail
	   un-fixes into an in-flow card that sits between the tab row and
	   the stat cards in the DOM. As a flex column the shell lets the
	   rail's own order (99 in ActivityRail) drop it after the primary
	   content. Desktop geometry is untouched — <=1100px only. */
	@media (max-width: 1100px) {
		.portal-inner { display: flex; flex-direction: column; }
	}
	/* Mobile: stack the portal chrome, keep tabs reachable. */
	@media (max-width: 640px) {
		.portal-inner { padding: 1rem; }
		.portal-tabs { overflow-x: auto; scrollbar-width: none; }
		.portal-tabs::-webkit-scrollbar { display: none; }
		/* Trailing-edge fade: hints the tab strip scrolls (Vault … Messages) */
		.portal-tabs {
			-webkit-mask-image: linear-gradient(to right, black 85%, transparent);
			mask-image: linear-gradient(to right, black 85%, transparent);
		}
		.portal-tab { white-space: nowrap; flex: none; }
		/* UI mirror: compact tabs so all five workspace tabs fit the row
		   at phone width (no clipped Files / offscreen Contracts).
		   IF-5 (audit #2): the first compaction still overflowed by
		   ~30px at 390 — tighter inline padding + a 2px gap close it,
		   and the scroll-hint fade comes off the mirror row (a fade
		   over a row that fits reads as a defect, not a hint). */
		.portal-inner.mirror-fluid .portal-tabs { gap: 0.125rem; -webkit-mask-image: none; mask-image: none; }
		.portal-inner.mirror-fluid .portal-tab { padding: 0.5rem 0.35rem; font-size: var(--text-xs); }
		.invoice-form { flex-direction: column; align-items: stretch; }
		.amount-input { width: 100%; }
		.invoice-form .input { width: 100%; box-sizing: border-box; }
		.invoice-form .btn-dark { width: 100%; justify-content: center; }
	}
	/* Phase 30: In-portal messaging */
	.messages-section {
		max-width: 720px;
	}
	.message-list {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		max-height: 60dvh;
		overflow-y: auto;
		padding: 1rem;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		margin-bottom: 1rem;
		scroll-padding-bottom: 1rem;
	}
	.message {
		padding: 0.75rem 1rem;
		background: var(--surface-alt, var(--surface));
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		max-width: 85%;
		align-self: flex-start;
	}
	.message.own {
		align-self: flex-end;
		background: var(--accent);
		color: var(--brand-ink);
		border-color: transparent;
	}
	.message.own .message-head time { color: inherit; opacity: 0.7; }
	.message-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin-bottom: 0.25rem;
		font-size: var(--text-sm);
	}
	.message-head time {
		margin-left: auto;
		color: var(--text-muted);
		font-size: var(--text-xs);
		white-space: nowrap;
	}
	.message-body {
		margin: 0;
		white-space: pre-wrap;
		word-break: break-word;
		font-size: var(--text-base);
		line-height: 1.5;
	}
	.message-form {
		display: flex;
		gap: 0.5rem;
		align-items: center;
	}
	.message-input {
		flex: 1;
		min-width: 0;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}
	@media (max-width: 480px) {
		.message-list {
			max-height: 55dvh;
			padding: 0.75rem;
		}
		.message {
			max-width: 92%;
		}
		.message-form {
			position: sticky;
			bottom: 0;
			background: var(--bg);
			padding: 0.5rem 0;
			/* Keep input visible above the mobile keyboard */
			padding-bottom: env(safe-area-inset-bottom, 0.5rem);
		}
	}

	/* ── UI mirror Phase 1 ───────────────────────────────────────────────
	   Centered pop-out panels over a scrim (tab rule) + Overview base.
	   Geometry and motion follow the preview reference and the SlideOver
	   contract: decisive motion (220ms), still content. Tokens only. */
	.mirror-scrim {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.55);
		backdrop-filter: blur(2px);
		z-index: 9000;
		animation: mirrorFade 0.18s var(--ease-out);
	}
	.mirror-panel {
		position: fixed;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		width: min(1180px, 96vw);
		height: min(780px, 90vh);
		z-index: 9001;
		background: var(--bg-raise);
		border: 1px solid var(--border-2);
		border-radius: 16px;
		box-shadow: var(--shadow-overlay);
		display: flex;
		flex-direction: column;
		overflow: hidden;
		animation: mirrorPop var(--dur-modal) var(--ease-out);
	}
	.mirror-panel-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 1rem;
		padding: 1.125rem 1.375rem;
		border-bottom: 1px solid var(--border);
		flex-shrink: 0;
	}
	.mirror-panel-head h2 { margin: 0; font-size: var(--text-2lg); font-weight: 700; letter-spacing: -0.01em; color: var(--ink); }
	.mirror-panel-head p { margin: 0.1875rem 0 0; font-size: var(--text-xs); color: var(--ink-4); }
	.mirror-panel-x {
		background: var(--surface-2);
		border: 1px solid var(--border-2);
		color: var(--ink-2);
		width: 30px;
		height: 30px;
		border-radius: 8px;
		cursor: pointer;
		font-size: var(--text-md);
		line-height: 1;
		flex-shrink: 0;
	}
	.mirror-panel-x:hover { color: var(--ink); }
	.mirror-panel-body { padding: 1.125rem 1.375rem; overflow-y: auto; flex: 1; display: flex; flex-direction: column; }
	/* Messages fill (demo ~3.6s, In-Portal Messaging): the panel interior
	   is a flex column — the messages section stretches to the body's
	   full width and height, the thread flexes and scrolls internally,
	   and the composer pins to the bottom edge behind a separating top
	   border. Panel context only: the section's own legacy rules
	   (max-width: 720px, thread capped at 60dvh) still govern the
	   in-page rendering, where they belong. (:global because the
	   section is reparented into the panel at runtime via appendChild.) */
	:global(.mirror-panel-body > #section-messages) { flex: 1; display: flex; flex-direction: column; min-height: 0; }
	:global(.mirror-panel-body .messages-section) { max-width: none; width: 100%; flex: 1; display: flex; flex-direction: column; min-height: 0; }
	:global(.mirror-panel-body .messages-section .section-head) { flex-shrink: 0; }
	:global(.mirror-panel-body .message-list) { flex: 1; max-height: none; min-height: 0; margin-bottom: 0; }
	:global(.mirror-panel-body .message-form) { flex-shrink: 0; margin-top: 1rem; padding-top: 1rem; border-top: 1px solid var(--border); }
	@keyframes mirrorPop {
		from { opacity: 0; transform: translate(-50%, -48%) scale(0.985); }
		to { opacity: 1; transform: translate(-50%, -50%); }
	}
	@keyframes mirrorFade { from { opacity: 0; } to { opacity: 1; } }
	.mirror-overview { display: flex; flex-direction: column; gap: 1.375rem; }
	.mirror-metrics { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.875rem; }
	.mirror-metric {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		padding: 1.125rem;
	}
	.mirror-metric p {
		margin: 0;
		font-size: var(--text-2xs);
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-4);
	}
	.mirror-metric b { display: block; font-size: var(--text-2xl); margin-top: 0.5rem; letter-spacing: -0.02em; color: var(--ink); }
	.mirror-card {
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		overflow: hidden;
	}
	.mirror-card-h {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 1rem 1.25rem;
		border-bottom: 1px solid var(--border);
	}
	.mirror-card-h h2 { margin: 0; font-size: var(--text-base); font-weight: 600; color: var(--ink); }
	/* P1: management + invites cards (mirror Overview, owner-only). */
	.p1-body { padding: 1rem 1.25rem 1.25rem; display: flex; flex-direction: column; gap: 1rem; }
	.p1-actions { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
	.p1-actions form { margin: 0; }
	.p1-btn { font: inherit; font-size: var(--text-sm); font-weight: 500; color: var(--ink); background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--radius-control); padding: 0.45rem 0.9rem; cursor: pointer; }
	.p1-btn:hover { border-color: var(--ink-4); }
	.p1-btn.p1-primary { background: var(--gold); border-color: var(--gold); color: #171717; font-weight: 600; }
	.p1-btn.p1-danger { color: var(--err); }
	.p1-btn:disabled { opacity: 0.6; cursor: default; }
	.p1-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0.75rem; align-items: end; border-top: 1px solid var(--border); padding-top: 1rem; }
	.p1-form label { display: flex; flex-direction: column; gap: 0.35rem; font-size: var(--text-xs); font-weight: 600; color: var(--ink-3); }
	.p1-form input { font: inherit; font-size: var(--text-md); color: var(--ink); background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-control); padding: 0.5rem 0.65rem; }
	.p1-form input[type="color"] { padding: 0.2rem; height: 2.4rem; }
	.p1-color-row { display: flex; gap: 0.5rem; align-items: center; }
	.p1-color-row input[type="color"] { flex: 0 0 3.25rem; }
	.p1-color-row input[type="text"] { flex: 1; min-width: 0; }
	.p1-lede, .p1-note { margin: 0; font-size: var(--text-sm); color: var(--ink-3); }
	.p1-error { margin: 0; font-size: var(--text-sm); color: var(--err); }
	.p1-new { display: flex; gap: 0.5rem; }
	.p1-new input { flex: 1; font: inherit; font-size: var(--text-sm); color: var(--ink); background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-control); padding: 0.5rem 0.65rem; }
	/* P2 + AC-5 homes: milestones card, vault meter/tools/trash/Drive
	   picker in the Files panel, studio invoice actions. */
	.p2-ms-list { list-style: none; margin: 0 0 0.75rem; padding: 0; display: flex; flex-direction: column; }
	.p2-ms-row { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; padding: 0.625rem 0; border-bottom: 1px solid var(--border); }
	.p2-ms-row:last-child { border-bottom: none; }
	.p2-ms-main { display: flex; flex-direction: column; gap: 0.25rem; min-width: 0; }
	.p2-ms-meta { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; font-size: var(--text-sm); color: var(--ink-3); }
	/* Q2-2: the editor renders only for the row being edited and takes its
	   own line under the artifact row. */
	.p2-ms-row .p2-ms-form { flex-basis: 100%; }
	.p2-ms-form { display: flex; gap: 0.5rem; align-items: center; }
	.p2-ms-form select, .p2-ms-form input { font: inherit; font-size: var(--text-sm); padding: 0.375rem 0.5rem; border: 1px solid var(--border-2); border-radius: var(--radius-control); background: var(--surface); color: var(--ink); }
	.p2-ms-form input[type='number'] { width: 7rem; }
	.p2-ms-add { display: flex; gap: 0.5rem; flex-wrap: wrap; }
	.p2-ms-add input { font: inherit; font-size: var(--text-md); padding: 0.5rem 0.625rem; border: 1px solid var(--border-2); border-radius: var(--radius-control); background: var(--surface); color: var(--ink); }
	.p2-ms-add input[type='text'] { flex: 1; min-width: 10rem; }
	.p2-ms-add input[type='number'] { width: 9rem; }
	.fv-usage { border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: var(--highlight-inset); background: var(--surface); padding: 1rem; margin: 0 0 1rem; }
	.fv-usage-row { display: flex; justify-content: space-between; font-size: var(--text-sm); color: var(--ink-2); margin-bottom: 0.5rem; }
	.fv-plan { text-transform: uppercase; letter-spacing: 0.05em; color: var(--ink-3); }
	.fv-bar { background: var(--surface-3); border-radius: var(--radius-control); height: 6px; overflow: hidden; }
	.fv-fill { background: var(--ink-2); height: 100%; transition: width var(--dur-press) var(--ease-out); }
	.fv-tools { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; margin-bottom: 0.5rem; }
	.fv-tools label { cursor: pointer; }
	.fv-row-actions { display: inline-flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; margin-left: auto; }
	.fv-row-actions form { display: inline-flex; }
	.fv-row-actions select { font: inherit; font-size: var(--text-sm); padding: 0.375rem 0.5rem; border: 1px solid var(--border-2); border-radius: var(--radius-control); background: var(--surface); color: var(--ink); }
	.fv-trash { margin-top: 1.5rem; }
	.fv-drive-panel { margin: 0.75rem 0 1rem; padding: 1rem; border: 1px solid var(--border); border-radius: var(--radius-control); background: var(--surface-2); }
	.fv-drive-list { list-style: none; margin: 0.5rem 0; padding: 0; display: flex; flex-direction: column; gap: 0.25rem; max-height: 22rem; overflow-y: auto; }
	.fv-drive-row { display: flex; align-items: center; gap: 0.625rem; width: 100%; padding: 0.5rem 0.625rem; border-radius: 6px; background: none; border: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
	.fv-drive-row:hover { background: var(--surface-3); }
	.fv-drive-row.disabled { opacity: 0.5; cursor: not-allowed; }
	.fv-drive-row .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.fv-drive-row .sub { color: var(--ink-3); font-size: var(--text-sm); }
	.fv-icon { background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--radius-control); padding: 0.375rem 0.5rem; font-size: var(--text-2xs); font-weight: 700; color: var(--ink-2); }
	.fv-drive-crumbs { display: flex; flex-wrap: wrap; align-items: center; gap: 0.375rem; margin-bottom: 0.5rem; }
	.fv-drive-crumbs button { background: none; border: none; color: var(--accent-strong); cursor: pointer; font: inherit; padding: 0; }
	.fv-drive-crumbs .sep { color: var(--ink-3); }
	.fv-drive-skipped { list-style: none; margin: 0.75rem 0; padding: 0.75rem; border-radius: 6px; background: var(--surface-3); font-size: var(--text-sm); display: flex; flex-direction: column; gap: 0.25rem; }
	.fv-block { margin: 0 0 0.5rem 1.75rem; }
	.inv-studio-actions { display: inline-flex; gap: 0.5rem; flex-wrap: wrap; }
	.inv-studio-actions form { display: inline-flex; }

	.p1-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
	.p1-row { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.55rem 0; border-top: 1px solid var(--border); font-size: var(--text-sm); color: var(--ink-2); }
	.p1-row:first-child { border-top: 0; }
	.p1-revoke { color: var(--err); }
	.cert-link { color: var(--accent); text-decoration: none; }
	.cert-link:hover { text-decoration: underline; }
	.mirror-link {
		background: none;
		border: 0;
		padding: 0;
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 500;
		color: var(--accent);
		cursor: pointer;
	}
	.mirror-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.875rem 1.25rem;
		border-bottom: 1px solid var(--border);
	}
	.mirror-row:last-child { border-bottom: none; }
	.mirror-row-t { margin: 0; font-size: var(--text-md); font-weight: 500; color: var(--ink); }
	.mirror-row-s { margin: 0.1875rem 0 0; font-size: var(--text-xs); color: var(--ink-4); }
	.mirror-empty { margin: 0; padding: 1rem 1.25rem; font-size: var(--text-md); color: var(--ink-4); }
	.mirror-empty-row { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding-right: 1.25rem; }
	.mirror-empty-row .mirror-empty { padding-right: 0; }
	/* V1: Overview Vault rows — the whole row is the drill-in (opens the
	   vault panel); lock icon + per-file pill carry the state. Values
	   match the dashboard Overview's Vault card (D1) exactly. */
	.mirror-file-row { width: 100%; background: none; border-top: none; border-left: none; border-right: none; font: inherit; text-align: left; cursor: pointer; }
	.mirror-file-row:hover { background: rgba(255, 255, 255, 0.03); }
	.mirror-file { display: flex; align-items: center; gap: 0.75rem; min-width: 0; }
	.mirror-fic { width: 38px; height: 38px; border-radius: 9px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; background: var(--surface-2); color: var(--ink-3); border: 1px solid var(--border); }
	.mirror-fic.open { background: var(--ok-quiet); color: var(--ok); border-color: rgba(74, 222, 128, 0.25); }
	/* Unlock settle (motion treatment, 2026-11-20): the class is added by
	   the unlockSettle action only to files observed flipping locked →
	   released in a server-confirmed payment return, only during the
	   application pass. Restrained settle of the existing open-lock
	   glyph — no morph, no loop, plays once when the class lands.
	   animation-fill-mode: backwards applies the from-state during the
	   per-file stagger delay so delayed files don't flash settled first.
	   Duration-based, so the theme.css reduced-motion kill-switch
	   collapses it (the JS also never arms/applies under reduced motion). */
	.mirror-fic:global(.unlock-settling) { animation: unlock-settle var(--dur-pop) var(--ease-out) backwards; }
	@keyframes unlock-settle {
		from { transform: translateY(1px) scale(0.94); opacity: 0.5; }
		to { transform: translateY(0) scale(1); opacity: 1; }
	}
	.mirror-file-row .mirror-row-t, .mirror-file-row .mirror-row-s { display: block; }
	@media (max-width: 900px) {
		.mirror-metrics { grid-template-columns: repeat(2, 1fr); }
		.mirror-panel { width: 94vw; height: 88vh; }
	}
	@media (max-width: 640px) {
		/* Mobile: the panel is the screen — stacked full-width, no dialog. */
		.mirror-panel {
			left: 0;
			top: 0;
			transform: none;
			width: 100%;
			height: 100dvh;
			border: 0;
			border-radius: 0;
			animation: mirrorFade 0.18s var(--ease-out);
		}
	}
</style>
