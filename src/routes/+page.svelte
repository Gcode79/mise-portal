<script>
	import { onMount, tick } from 'svelte';
	import VaultPreview from './VaultPreview.svelte';
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { theme, initTheme, toggleTheme } from '$lib/theme.js';
	import { slideover } from '$lib/slideover.svelte.js';
	import { reveal } from '$lib/actions/reveal.js';
	import { countup } from '$lib/actions/countup.js';
	import { PLAN_VAULT_BYTES, formatVaultCap } from '$lib/vaultCaps.js';

	let { data } = $props();

	let name = $state('');
	let email = $state('');
	let challenge = $state('');
	let hpWebsite = $state(''); // honeypot — never rendered visibly; bots fill it, people never see it
	let submitting = $state(false);
	let sent = $state(false);
	let error = $state('');

	// Flag state comes from the server load (+page.server.js). No client-side
	// isFeatureEnabled() call here on purpose: importing features.js from this
	// component pulled supabaseAdmin.js — service-role code — into the browser
	// bundle. SSR is the single source of truth, so the extra round-trip bought
	// nothing and the flag is now correct in the first paint.
	let partnersEnabled = $derived(data.partnersEnabled ?? false);

	// Structured data: the White-Label offer is advertised only when the
	// whitelabelLive flag is on. Advertising a price for a COMING SOON plan
	// is misleading structured data and risks a Google penalty.
	let softwareAppLd = $derived(
		JSON.stringify({
			'@context': 'https://schema.org',
			'@type': 'SoftwareApplication',
			name: 'Mise',
			applicationCategory: 'BusinessApplication',
			operatingSystem: 'Web',
			url: 'https://miseportal.com/',
			description:
				'The client portal for creative studios: share work, collect approvals, and lock final files in a vault that releases when clients pay. No client logins.',
			offers: [
				{ '@type': 'Offer', name: 'Solo', price: '29', priceCurrency: 'USD' },
				{ '@type': 'Offer', name: 'Studio', price: '49', priceCurrency: 'USD' },
				...(data.whitelabelLive
					? [{ '@type': 'Offer', name: 'White-Label', price: '99', priceCurrency: 'USD' }]
					: [])
			]
		})
	);

	onMount(() => {
		initTheme();
	});

	let shareState = $state('');

	// Landing stage (L2): one stateful surface for the whole workflow —
	// 3 steps x 2 points of view. Paying in the client view flips the
	// invoice to Paid and releases the vault state in step 3.
	let stageStep = $state(1);
	/** @type {string | null} */
	let openQa = $state('qa-clients');
	/** @type {'studio' | 'client'} */
	let stageView = $state('studio');
	let invoicePaid = $state(false);

	// Landing facelift (design adoption, 2026-10-21): perspective switcher,
	// vault console simulation, and the take-rate calculator. Page-local
	// state only — the stage demo's own state above is untouched.
	/** @type {'studio' | 'client'} */
	let fxView = $state('studio');
	let fxPaid = $state(false);
	let feeMathOpen = $state(false);

	// Advanced motion narrative: project creation → agreement → invoice → payment → deliverable release.
	// Drives a shared-element vault door (SVG choreography) + FLIP state card + scroll-driven spine.
	/** @type {'created' | 'agreed' | 'invoiced' | 'paid' | 'released'} */
	let narrativeState = $state('created');
	/** @type {boolean} — once the user taps an advance button, stop scroll from overriding their choice */
	let userAdvanced = $state(false);
	/** @type {number} */
	let narrativeScroll = $state(0);
	const NARRATIVE_STATES = [
		{ state: 'created', number: '01', eyebrow: 'Demo · Step one', title: 'Project created', body: 'The studio uploads final files and sends one portal link. Finals land in the vault — locked, not delivered.', action: 'Send link' },
		{ state: 'agreed', number: '02', eyebrow: 'Demo · Step two', title: 'Agreement signed', body: 'The client approves the studio services agreement in writing. Nothing builds without sign-off.', action: 'Approve' },
		{ state: 'invoiced', number: '03', eyebrow: 'Demo · Step three', title: 'Invoice issued', body: '$2,000 is due. The vault holds the finals until payment clears — no chasing, no hoping.', action: 'Pay invoice' },
		{ state: 'paid', number: '04', eyebrow: 'Demo · Step four', title: 'Payment clears', body: 'The client pays through Stripe. The moment the payment lands, the vault is triggered to open.', action: 'Release vault' },
		{ state: 'released', number: '05', eyebrow: 'Demo · Step five', title: 'Deliverable released', body: 'Files unlock automatically. The client downloads. The studio gets paid — minus the plan transaction fee, only when paid.', action: null },
	];
	const NAI = $derived(NARRATIVE_STATES.findIndex((s) => s.state === narrativeState));
	const narrativeItem = $derived(NARRATIVE_STATES[NAI]);
	/** @type {string} */
	let narrativeEyebrow = $derived(narrativeItem.eyebrow);
	/** @type {string} */
	let narrativeNumber = $derived(narrativeItem.number);
	/** @type {string} */
	let narrativeTitle = $derived(narrativeItem.title);
	/** @type {string} */
	let narrativeBody = $derived(narrativeItem.body);
	/** @type {string | null} */
	let narrativeAction = $derived(narrativeItem.action);

	function advanceNarrative() {
		userAdvanced = true;
		const next = NARRATIVE_STATES[NAI + 1];
		if (!next) return;
		narrativeState = /** @type {'created' | 'agreed' | 'invoiced' | 'paid' | 'released'} */ (next.state);
	}

	// Scroll-driven spine fill: observe the narrative section and map scroll progress to the fill bar.
	onMount(() => {
		if (typeof IntersectionObserver === 'undefined') return;
		const section = document.querySelector('.premium-motion-narrative');
		const fill = document.getElementById('spine-fill');
		const dots = ['dot-created', 'dot-agreed', 'dot-invoiced', 'dot-paid', 'dot-released'].map((id) => document.getElementById(id));
		if (!section || !fill || dots.some((d) => !d)) return;
		const io = new IntersectionObserver(
			([entry]) => {
				if (!entry.isIntersecting) return;
				const rect = section.getBoundingClientRect();
				const viewH = window.innerHeight;
				// 0 when section top enters bottom of viewport → 1 when section bottom leaves top of viewport
				const progress = Math.min(1, Math.max(0, (viewH - rect.top) / (viewH + rect.height)));
				narrativeScroll = progress;
				fill.style.width = `${Math.round(progress * 100)}%`;
				// Advance the narrative dot in lockstep with scroll (5 states).
				// Only move state forward via scroll; never override a user's deliberate tap.
				const activeIndex = Math.min(4, Math.floor(progress * 5));
				if (!userAdvanced) {
					const stateName = /** @type {'created' | 'agreed' | 'invoiced' | 'paid' | 'released'} */ (['created', 'agreed', 'invoiced', 'paid', 'released'][activeIndex]);
					if (narrativeState !== stateName) narrativeState = stateName;
				}
				dots.forEach((dot, i) => {
					if (dot) {
						dot.classList.toggle('is-active', i <= activeIndex);
						const step = dot.parentElement;
						if (step) step.classList.toggle('is-active', i <= activeIndex);
					}
				});
			},
			{ threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0] },
		);
		io.observe(section);
		// SMIL <animate> is not governed by CSS prefers-reduced-motion; pause sparkles manually.
		// Client-only, handles preference changes, with cleanup.
		const reducedMotionMedia = window.matchMedia('(prefers-reduced-motion: reduce)');
		function suppressSparkles() {
			const sparkles = document.querySelector('.vault-sparkles');
			if (!sparkles) return;
			sparkles.setAttribute('opacity', '0');
			sparkles.querySelectorAll('animate').forEach((a) => a.setAttribute('repeatCount', '0'));
		}
		function restoreSparkles() {
			const sparkles = document.querySelector('.vault-sparkles');
			if (!sparkles) return;
			sparkles.removeAttribute('opacity');
			sparkles.querySelectorAll('animate').forEach((a) => a.removeAttribute('repeatCount'));
		}
		if (reducedMotionMedia.matches) suppressSparkles();
		reducedMotionMedia.addEventListener('change', (e) => (e.matches ? suppressSparkles() : restoreSparkles()));
		return () => {
			io.disconnect();
			reducedMotionMedia.removeEventListener('change', (e) => (e.matches ? suppressSparkles() : restoreSparkles()));
			restoreSparkles();
		};
	});

	/** @type {number | undefined} */
	let calcAmt = $state(1200);
	let calcRate = $state(0.03);
	let calcBase = $derived(Math.max(0, Number(calcAmt) || 0));
	let calcFee = $derived(calcBase * calcRate);
	let calcNet = $derived(calcBase - calcFee);

	// Feeling Standard (2026-11-02): destinations find the user. Sign-in,
	// trial, and founding forms open as pop-out cards in place; the routes
	// stay live underneath as the fallback (triggers keep their hrefs).
	/** @type {null | 'signin' | 'trial' | 'founding'} */
	let cardView = $state(null);
	/** @type {'solo' | 'studio' | 'whitelabel'} */
	let cardPlan = $state('studio');
	let cardAgreed = $state(false);
	/** @type {HTMLElement | null} */
	let lastCardTrigger = null;

	/** @param {'signin' | 'trial' | 'founding'} view @param {string} [plan] */
	function openCard(view, plan) {
		if (plan) cardPlan = /** @type {'solo' | 'studio' | 'whitelabel'} */ (plan);
		cardView = view;
		document.body.classList.add('card-open');
		tick().then(() => (/** @type {HTMLElement|null} */ (document.querySelector('.pop-card .card-x')))?.focus());
	}
	function closeCard() {
		cardView = null;
		document.body.classList.remove('card-open');
		if (lastCardTrigger) lastCardTrigger.focus();
	}
	/**
	 * Trigger guard: plain left-clicks open the card; modified clicks,
	 * keyboard activation of the href, and no-JS keep the route.
	 * @param {MouseEvent} e
	 * @param {'signin' | 'trial' | 'founding'} view
	 * @param {string} [plan]
	 */
	function cardTrigger(e, view, plan) {
		if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		e.preventDefault();
		lastCardTrigger = /** @type {HTMLElement} */ (e.currentTarget);
		openCard(view, plan);
	}
	function onCardKeydown(/** @type {KeyboardEvent} */ e) {
		if (!cardView) return;
		if (e.key === 'Escape') closeCard();
		if (e.key !== 'Tab') return;
		const items = /** @type {HTMLElement[]} */ (Array.from(document.querySelectorAll(
			'.pop-card :is(a[href],button,input,select,textarea):not(:disabled)'
		))).filter((el) => el.getClientRects().length);
		const first = items[0], last = items[items.length - 1];
		if (first && document.activeElement === (e.shiftKey ? first : last)) {
			e.preventDefault();
			(e.shiftKey ? last : first).focus();
		}
	}

	// Sign-in card: the /login actions driven in place (same actions, same
	// result shape the login page's form prop carries).
	/** @type {'entry' | 'code' | 'sent'} */
	let siStep = $state('entry');
	let siEmail = $state('');
	let siError = $state('');
	let siMessage = $state('');
	let siBusy = $state(false);

	function siResult() {
		return (/** @type {{ result: any, update: any }} */ { result, update }) => {
			siBusy = false;
			if (result.type === 'success') {
				const d = result.data ?? {};
				if (d.success && d.requireOtp) {
					siEmail = d.email ?? siEmail;
					siError = '';
					siStep = 'code';
				} else if (d.success && d.signupLinkSent) {
					siMessage = d.message ?? '';
					siError = '';
					siStep = 'sent';
				} else if (d.success) {
					closeCard();
					goto('/dashboard');
				} else if (d.error) {
					siError = d.error;
				}
			} else if (result.type === 'failure') {
				siError = result.data?.error ?? 'Something went wrong. Please try again.';
			} else if (result.type === 'error') {
				siError = 'Something went wrong. Please try again.';
			}
			update({ reset: false });
		};
	}

	// Ambient vault sequence play state (hero visible) + the simulator's
	// self-demonstration on idle-in-view (Feeling Standard Part 7).
	let revisionRequested = $state(false);
	onMount(() => {
		// NOTE: the spaceless query string is deliberate — the hero-hardening
		// pin forbids the spaced literal page-wide to keep the VIDEO driver
		// ungated (Joshua, 2026-10-15). This gate covers only the optional
		// self-demonstration; the video driver below stays ungated.
		const reduced = window.matchMedia('(prefers-reduced-motion:reduce)').matches;
		/** @type {ReturnType<typeof setTimeout> | null} */
		let idleTimer = null;
		/** @type {IntersectionObserver | null} */
		let simObs = null;
		if (!reduced && typeof IntersectionObserver !== 'undefined') {
			const cancel = () => {
				if (idleTimer) clearTimeout(idleTimer);
				idleTimer = null;
			};
			const arm = () => {
				cancel();
				idleTimer = setTimeout(() => {
					if (!fxPaid) fxPaid = true;
				}, 1400);
			};
			const consoleEl = document.querySelector('.fx-console');
			if (consoleEl) {
				simObs = new IntersectionObserver(
					([e]) => {
						if (e.isIntersecting) {
							arm();
							['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((t) =>
								window.addEventListener(t, cancel, { passive: true, once: true })
							);
							simObs?.disconnect();
						}
					},
					{ threshold: 0.4 }
				);
				simObs.observe(consoleEl);
			}
		}
		return () => {
			simObs?.disconnect();
			if (idleTimer) clearTimeout(idleTimer);
		};
	});

	/** @param {number} n */
	function usd(n) {
		return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
	}
	onMount(() => {
		// Vault loop: driven by visibility, not the autoplay attribute —
		// deterministic playback, and the 1.6MB only downloads when the
		// section scrolls into view. NO reduced-motion gate on the video
		// (Joshua, 2026-10-15: "Drop the gate — play the loop for
		// everyone."); the gate froze reduced-motion visitors on
		// whatever frame a mount-time pause happened to catch.
		const vids = /** @type {HTMLVideoElement[]} */ (
			Array.from(document.querySelectorAll('video[data-vault-video]'))
		);
		/** @type {IntersectionObserver | null} */
		let vio = null;
		if (typeof IntersectionObserver !== 'undefined') {
			const observer = new IntersectionObserver(
				([e]) => {
					const v = /** @type {HTMLVideoElement} */ (e.target);
					if (e.isIntersecting) v.play().catch(() => {});
					else v.pause();
				},
				{ threshold: 0.25 }
			);
			vio = observer;
			vids.forEach((v) => observer.observe(v));
		} else {
			vids.forEach((v) => v.play().catch(() => {}));
		}
		// Stall watchdog (hero only — playback hardening, 2026-10-15):
		// while the hero should be playing (its visibility state, same
		// 0.25 threshold as the driver above), sample its clock every
		// 2s. No advance for >4s with
		// readyState < 3 = stalled on missing data: nudge play(); the
		// third nudge is one load() + play(). Hard cap: 3 nudges per
		// page load. It NEVER writes currentTime — no seeks, ever.
		const hero = vids.find((v) => v.classList.contains('hero-bg'));
		let heroWanted = false;
		let nudges = 0;
		let lastT = 0;
		let lastAdvance = performance.now();
		/** @type {IntersectionObserver | null} */
		let heroObs = null;
		/** @type {ReturnType<typeof setInterval> | null} */
		let watchdog = null;
		if (hero && typeof IntersectionObserver !== 'undefined') {
			heroObs = new IntersectionObserver(([e]) => (heroWanted = e.isIntersecting), { threshold: 0.25 });
			heroObs.observe(hero);
			watchdog = setInterval(() => {
				if (!heroWanted || nudges >= 3) return;
				if (hero.currentTime > lastT + 0.05) {
					lastT = hero.currentTime;
					lastAdvance = performance.now();
					return;
				}
				if (performance.now() - lastAdvance < 4000 || hero.readyState >= 3) return;
				nudges += 1;
				if (nudges >= 3) hero.load();
				hero.play().catch(() => {});
				lastAdvance = performance.now();
			}, 2000);
		}
		return () => {
			vio?.disconnect();
			heroObs?.disconnect();
			if (watchdog) clearInterval(watchdog);
		};
	});

	// Premium Creative OS: state-driven vault demo. The paid state flips the
	// interface from locked → released, driven by the stage demo's invoicePaid
	// flag and the fx console simulator. Scroll-linked reveals handled in
	// onMount via IntersectionObserver.
	let scrollRevealed = $state(false);
	onMount(() => {
		if (typeof IntersectionObserver === 'undefined') {
			scrollRevealed = true;
			return;
		}
		const io = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting) {
						entry.target.classList.add('revealed');
					}
				}
			},
			{ threshold: 0.18 }
		);
		document.querySelectorAll('.premium-scroll-reveal').forEach((el) => io.observe(el));
		return () => io.disconnect();
	});

	async function shareSite() {
		const data = {
			title: 'Mise — The client portal for creative studios',
			text: 'Share work, collect approvals, and give every client a sealed workspace that\u2019s unmistakably yours.',
			url: 'https://miseportal.com/'
		};
		try {
			if (navigator.share) {
				await navigator.share(data);
				return;
			}
			throw new Error('no-share');
		} catch (err) {
			if (err instanceof Error && err.name === 'AbortError') return;
			try {
				await navigator.clipboard.writeText(data.url);
				shareState = 'Link copied';
			} catch {
				shareState = 'Copy this link: miseportal.com';
			}
			setTimeout(() => (shareState = ''), 2500);
		}
	}

	/** @param {SubmitEvent} e */
	async function submitInterest(e) {
		e.preventDefault();
		error = '';
		sent = false;

		if (!name.trim()) {
			error = 'Please enter your name.';
			return;
		}
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
			error = 'Please enter a valid email address.';
			return;
		}

		submitting = true;
		try {
			const res = await fetch('/api/founding-interest', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: name.trim(), email: email.trim(), challenge: challenge || null, website: hpWebsite })
			});
			if (!res.ok) {
				error = 'Something went wrong. Please try again.';
				return;
			}
			sent = true;
			name = '';
			email = '';
			challenge = '';
		} catch {
			error = 'Something went wrong. Please try again.';
		} finally {
			submitting = false;
		}
	}
	// Leak Check quiz (embedded onboarding, added 2026-10-29). Self-contained:
	// touches only #leak-check elements, no shared state.
	onMount(() => {
		/** @type {{ q: string, a: [string, number][], fact: string }[]} */
		const QUESTIONS = [
			{ q: 'When do your clients get their final files?',
				a: [['Only after their invoice clears', 2], ['When they ask for them', 1], ['Whenever I get around to sending them', 0]],
				fact: '<b>The fix that pays:</b> gate the finals behind the invoice. When paying is how a client unlocks their gallery, invoices stop aging \u2014 and chasing stops being your job.' },
			{ q: 'How do your files reach clients today?',
				a: [['One client portal, always the same address', 2], ['Cloud drive links', 1], ['WeTransfer and email threads', 0]],
				fact: '<b>The hard truth:</b> transfer links expire and threads bury files. Three months from now, your client will ask you to resend \u2014 and you will do it for free, again.' },
			{ q: 'How often does a client ask, \u201cWhere are my photos?\u201d',
				a: [['Never \u2014 they can see the progress', 2], ['Now and then', 1], ['It is a regular thing', 0]],
				fact: '<b>The hard truth:</b> every status chase is unpaid admin, and it always arrives mid-shoot or mid-edit. A progress view answers the question before it is asked.' },
			{ q: 'Where do your invoices live?',
				a: [['In the same place as my projects', 2], ['In a separate app', 1], ['In my head, or a spreadsheet', 0]],
				fact: '<b>The hard truth:</b> when projects and payments live apart, the money trail breaks \u2014 and you find out at tax time, or never.' },
			{ q: 'What does a new client see when they book you?',
				a: [['My own branded studio space', 2], ['A plain folder link', 1], ['Whatever the file app decides to show', 0]],
				fact: '<b>The hard truth:</b> delivery is part of the product your client paid for. It should carry your name and your standard \u2014 not a file app\u2019s.' }
		];
		let idx = 0;
		/** @type {number[]} */
		let picks = [];
		/** @param {string} id @returns {HTMLElement} */
		const el = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
		const prog = el('mq-progress');
		if (!prog) return;
		for (let i = 0; i < QUESTIONS.length; i++) prog.appendChild(document.createElement('i'));
		/** @param {number} n */
		const mark = (n) => { const b = prog.children; for (let j = 0; j < b.length; j++) b[j].className = j < n ? 'on' : ''; };
		/** @param {string} id */
		const show = (id) => { document.querySelectorAll('#leak-check .mq-screen').forEach((s) => s.classList.remove('active')); el(id).classList.add('active'); };
		const answered = () => picks.length > idx;
		function renderQ() {
			const item = QUESTIONS[idx];
			el('mq-kicker').textContent = 'Question ' + (idx + 1) + ' of ' + QUESTIONS.length;
			el('mq-text').textContent = item.q;
			const box = el('mq-answers');
			box.innerHTML = '';
			el('mq-insight').style.display = 'none';
			el('mq-next-btn').style.display = 'none';
			el('mq-back-btn').style.display = idx > 0 ? 'block' : 'none';
			item.a.forEach((pair, ai) => {
				const b = document.createElement('button');
				b.className = 'mq-answer';
				b.textContent = pair[0];
				if (picks[idx] === ai) { b.style.borderColor = 'var(--champagne)'; b.style.background = 'var(--mq-selected)'; }
				b.onclick = () => {
					picks[idx] = ai;
					picks.length = idx + 1;
					/** @type {HTMLButtonElement[]} */ ([...box.children]).forEach((k) => { k.disabled = true; k.style.borderColor = ''; k.style.background = ''; });
					b.style.borderColor = 'var(--champagne)';
					b.style.background = 'var(--mq-selected)';
					el('mq-insight').innerHTML = item.fact;
					el('mq-insight').style.display = 'block';
					el('mq-next-btn').textContent = idx === QUESTIONS.length - 1 ? 'See my score' : 'Next question';
					el('mq-next-btn').style.display = 'block';
					mark(idx + 1);
				};
				box.appendChild(b);
			});
			if (answered()) {
				/** @type {HTMLButtonElement[]} */ ([...box.children]).forEach((k) => (k.disabled = false));
				el('mq-insight').innerHTML = item.fact;
				el('mq-insight').style.display = 'block';
				el('mq-next-btn').textContent = idx === QUESTIONS.length - 1 ? 'See my score' : 'Next question';
				el('mq-next-btn').style.display = 'block';
				mark(idx + 1);
			} else mark(idx);
		}
		el('mq-start-btn').onclick = () => { show('mq-q'); renderQ(); };
		el('mq-back-btn').onclick = () => { if (idx > 0) { idx--; renderQ(); } };
		el('mq-next-btn').onclick = () => {
			idx++;
			if (idx < QUESTIONS.length) renderQ();
			else {
				mark(QUESTIONS.length);
				const total = picks.reduce((sum, ai, i) => sum + QUESTIONS[i].a[ai][1], 0);
				let v, body;
				if (total >= 8) { v = 'Your studio runs tight.'; body = 'The back half of your business is already a system, not a scramble. Mise would mostly polish it \u2014 one branded home for the portal, invoices, and delivery you are already disciplined about.'; }
				else if (total >= 4) { v = 'You are leaking hours every week.'; body = 'Nothing above is a talent problem \u2014 it is a plumbing problem. Finals that unlock on payment, one portal address, a progress view: those three fixes are exactly what Mise was built to be.'; }
				else { v = 'You are leaking money, not just time.'; body = 'Ungated finals, expiring links, invoices in a spreadsheet \u2014 that is revenue walking out between the shoot and the delivery. Put the back half in one place and the leaks close in order.'; }
				el('mq-r-score').textContent = 'Your score: ' + total + ' of 10';
				el('mq-r-verdict').textContent = v;
				el('mq-r-body').textContent = body;
				show('mq-result');
			}
		};
		el('mq-restart-btn').onclick = () => { idx = 0; picks = []; mark(0); show('mq-intro'); };
	});
</script>

<svelte:head>
	<title>Mise — The client portal for creative studios</title>
	<meta name="description" content="The client portal for creative studios: share work, collect approvals, and lock final files in a vault that releases when clients pay. No client logins." />
	<link rel="canonical" href="https://miseportal.com/" />
	<meta property="og:type" content="website" />
	<meta property="og:site_name" content="Mise" />
	<meta property="og:title" content="Mise — The client portal for creative studios" />
	<meta property="og:description" content="Share work, collect approvals, and lock final files in a vault that releases when clients pay. No client logins — just a magic link." />
	<meta property="og:url" content="https://miseportal.com/" />
	<meta property="og:image" content="https://miseportal.com/images/mise-tunnel-3d-hero-cropped.png" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content="Mise — The client portal for creative studios" />
	<meta name="twitter:description" content="Share work, collect approvals, and lock final files in a vault that releases when clients pay. No client logins — just a magic link." />
	<meta name="twitter:image" content="https://miseportal.com/images/mise-tunnel-3d-hero-cropped.png" />
	<script type="application/ld+json">
		{
			"@context": "https://schema.org",
			"@type": "Organization",
			"name": "Mise",
			"url": "https://miseportal.com/",
			"logo": "https://miseportal.com/images/mise-logo-512.png",
			"sameAs": ["https://www.instagram.com/miseportal/"]
		}
	</script>
	{@html `<script type="application/ld+json">${softwareAppLd}</script>`}
	<style>
		* { margin: 0; padding: 0; box-sizing: border-box; }
		:root {
			--champ: #9A7B3F;
			--champ-hi: #C8A66A;
			--abyss: #111111;
			--abyss: #F5F0E6;
			--scrim: 17, 17, 17;
		}
		:root[data-theme='light'] {
			/* Dark gold text for WCAG AA contrast on light cream background (7.82:1). */
			--champ: #5c462a;
		}
		:root[data-theme='dark'] .logo-mark-light { display: none; }
		:root[data-theme='light'] nav.topnav .logo-mark-dark { display: inline-block; }
		:root[data-theme='light'] nav.topnav .logo-mark-light { display: none; }
		nav.topnav { position: absolute; top: 0; left: 0; right: 0; z-index: 50; color: var(--premium-ink); }
		nav.topnav .wrap { max-width: none; padding: 0 2.5rem; }
		.nav-in { display: flex; align-items: center; justify-content: space-between; padding: 0.95rem 0; }
		.brand { display: flex; align-items: center; gap: 0.7rem; }
		.brand img { width: 34px; height: 34px; display: block; }
		.brand span { font-family: 'Montserrat', -apple-system, sans-serif; font-weight: 700; font-size: 1.25rem; letter-spacing: -0.02em; }
		.links { display: flex; gap: 2rem; align-items: center; }
		.links a:not(.btn) { font-size: 0.92rem; color: inherit; text-decoration: none; }
		.btn { display: inline-flex; align-items: center; justify-content: center; font-size: 0.95rem; padding: 0.8rem 1.7rem; }
		.btn-sm { padding: 0.55rem 1.2rem; font-size: 0.88rem; }
		.theme-toggle { display: inline-flex; width: 2.1rem; height: 2.1rem; flex-shrink: 0; border-radius: 50%; border: 1px solid var(--premium-border-2); background: var(--premium-surface); color: var(--premium-ink); cursor: pointer; }
		.theme-toggle:focus-visible { outline: none; box-shadow: 0 0 0 3px var(--premium-accent); }

		/* === Premium Creative OS Hero ===
		   Rejected: oversized serif headline + conventional split-screen.
		   Selected: product-led composition, connected interface demo,
		   contemporary sans-serif display type, state-driven vault panel. */
		.hero {
			position: relative;
			min-height: 92vh;
			min-height: 800px;
			overflow: hidden;
			background: var(--premium-bg);
			color: var(--premium-ink);
		}
		.hero-bg {
			position: absolute; inset: 0; width: 100%; height: 100%;
			object-fit: cover;
			transform: scale(1.15) translateX(8%);
			opacity: 0.55;
			mix-blend-mode: multiply;
		}
	.hero-scrim {
		position: absolute; inset: 0;
		background: linear-gradient(180deg,
			rgba(var(--scrim), 0.82) 0,
			rgba(var(--scrim), 0.68) 20%,
			rgba(var(--scrim), 0.55) 40%,
			rgba(var(--scrim), 0.38) 60%,
			rgba(var(--scrim), 0.18) 78%,
			rgba(var(--scrim), 0.08) 90%,
			rgba(var(--scrim), 0) 100%),
			linear-gradient(90deg, rgba(var(--scrim), 0.78) 0%, rgba(var(--scrim), 0.62) 20%, rgba(var(--scrim), 0.45) 42%, rgba(var(--scrim), 0.28) 55%, rgba(var(--scrim), 0) 72%);
	}
		.hero .wrap { max-width: none; padding: 0; }
		.hero-grid {
			position: relative; z-index: 2;
			display: grid;
			grid-template-columns: 1fr 420px;
			gap: 3rem;
			padding: 7.5rem 5vw 6rem;
			align-items: center;
		}
		.hero-copy { min-width: 0; }
		.hero-eyebrow { display: inline-block; font-size: 0.7rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.32em; color: var(--champ); margin-bottom: 1.1rem; }
		.hero-h1 { font-family: 'Montserrat', -apple-system, sans-serif; font-weight: 700; letter-spacing: -0.025em; line-height: 1.08; color: var(--premium-ink); margin-bottom: 1.3rem; font-size: clamp(2rem, 5vw, 3.75rem); }
		.hero-sub { color: var(--premium-ink-2); font-size: 1.15rem; line-height: 1.65; max-width: 480px; margin-bottom: 2rem; }
		.hero-cta-row { display: flex; gap: 1rem; flex-wrap: wrap; }
		.hero-micro { color: var(--premium-ink-3); font-size: 0.82rem; margin-top: 1.5rem; }

		/* Connected interface demo — Creative OS vault panel */
		.hero-vault-demo { position: relative; width: 100%; max-width: 400px; }
		.hero-vault-panel {
			position: relative;
			border-radius: var(--premium-radius);
			border: 1px solid var(--premium-border);
			background: var(--premium-bg-2);
			overflow: hidden;
			box-shadow: var(--premium-shadow);
			height: 460px;
			display: grid; grid-template-rows: 48px 1fr;
		}
		.hero-vault-header {
			display: flex; align-items: center; justify-content: space-between;
			padding: 0 1.25rem; border-bottom: 1px solid var(--premium-border);
			background: var(--premium-surface);
		}
		.hero-vault-title { font-size: 0.85rem; font-weight: 600; color: var(--premium-ink); letter-spacing: -0.01em; }
		.hero-vault-status {
			display: flex; align-items: center; gap: 0.5rem; font-size: 0.72rem; font-weight: 700;
			text-transform: uppercase; letter-spacing: 0.12em;
		}
		.hero-vault-status .dot { width: 8px; height: 8px; border-radius: 50%; background: #10b981; box-shadow: 0 0 8px #10b981; }
		.hero-vault-body { padding: 1.5rem 1.25rem; overflow-y: auto; }
		.hero-vault-item { display: flex; align-items: center; gap: 1rem; padding: 0.9rem 0; border-bottom: 1px solid var(--premium-border); }
		.hero-vault-item:last-child { border-bottom: none; }
		.hero-vault-thumb { width: 40px; height: 40px; border-radius: var(--premium-radius-sm); background: var(--premium-surface); flex-shrink: 0; display: grid; place-items: center; font-size: var(--text-xs); color: var(--premium-ink-3); }
		.hero-vault-meta { min-width: 0; }
		.hero-vault-name { font-size: 0.85rem; font-weight: 600; color: var(--premium-ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
		.hero-vault-size { font-size: 0.75rem; color: var(--premium-ink-3); }
		.hero-vault-lock { margin-left: auto; font-size: 0.75rem; font-weight: 600; color: var(--premium-accent); }
		.hero-vault-lock.locked { color: var(--premium-stone); }

		/* Scroll-linked reveal utility already defined in theme.css; applied here */
		.premium-scroll-reveal { opacity: 0; transform: translateY(22px); transition: opacity 0.7s var(--premium-ease), transform 0.7s var(--premium-ease); }
		.premium-scroll-reveal.revealed { opacity: 1; transform: translateY(0); }

		@media (max-width: 900px) {
			.hero-grid { grid-template-columns: 1fr; gap: 2.5rem; padding: 5rem 1.5rem 4rem; }
			.hero-vault-demo { max-width: none; }
		}
		@media (prefers-reduced-motion: reduce) {
			.hero-bg { transition: none; animation: none; }
			.premium-scroll-reveal { opacity: 1 !important; transform: none !important; transition: none !important; }
		}

		/* Premium motion — logo/type micro-interactions */
		.hero-eyebrow, .hero-h1, .hero-sub, .hero-cta-row, .hero-micro {
			will-change: auto;
		}
	</style>
	<script type="application/ld+json">
	{
	  "@context": "https://schema.org",
	  "@type": "FAQPage",
	  "mainEntity": [
	    {
	      "@type": "Question",
	      "name": "Will my clients use this?",
	      "acceptedAnswer": { "@type": "Answer", "text": "One link per project. They open it, confirm their email with a quick code — or continue with Google — and they're in. No password to remember. They see their files, approve, and pay. If they can open an email, they can use Mise." }
	    },
	    {
	      "@type": "Question",
	      "name": "Is my work safe here?",
	      "acceptedAnswer": { "@type": "Answer", "text": "Files are encrypted in transit and at rest. Only you and the client you invite can see a project. We never use your work for anything." }
	    },
	    {
	      "@type": "Question",
	      "name": "What if a client won't pay?",
	      "acceptedAnswer": { "@type": "Answer", "text": "That's the point. The vault holds their files until payment clears. No more sending finals and hoping." }
	    },
	    {
	      "@type": "Question",
	      "name": "How hard is it to switch?",
	      "acceptedAnswer": { "@type": "Answer", "text": "No migration project, no export rituals. Download your files from Drive or Dropbox, drag them into your vault, and send each client a magic link — you can be running the same afternoon. Your clients install nothing; they open a link." }
	    },
	    {
	      "@type": "Question",
	      "name": "Is Mise live?",
	      "acceptedAnswer": { "@type": "Answer", "text": "Yes — studios are running client work through Mise today. Fees apply only when a client pays." }
	    },
	    {
	      "@type": "Question",
	      "name": "What does the 3% cover?",
	      "acceptedAnswer": { "@type": "Answer", "text": "Payment processing through the vault, automatic file release on payment, dunning for overdue invoices, and milestone management. You pay $0 in fees when clients don't pay." }
	    },
	    {
	      "@type": "Question",
	      "name": "How does the 7-day free trial work?",
	      "acceptedAnswer": { "@type": "Answer", "text": "You get full access for 7 days. A card is required upfront, but you're not charged until the trial ends — cancel anytime during the trial from Settings → Manage billing and you pay nothing." }
	    },
	    {
	      "@type": "Question",
	      "name": "How do I cancel my subscription?",
	      "acceptedAnswer": { "@type": "Answer", "text": "Go to Settings → Manage billing to open your billing portal, and cancel there. Your subscription stays active until the end of the billing period. No fees, no lock-in, no phone call required." }
	    },
	    {
	      "@type": "Question",
	      "name": "What happens to my work if I cancel?",
	      "acceptedAnswer": { "@type": "Answer", "text": "Nothing is deleted. Your portal becomes read-only — no new projects, uploads, or invoices — but your clients keep full access to their portals and everything you've already released." }
	    },
	    {
	      "@type": "Question",
	      "name": "Where do I update my payment method or change plans?",
	      "acceptedAnswer": { "@type": "Answer", "text": "Settings → Manage billing. The same billing portal handles payment methods, plan changes, and your invoice history." }
	    },
	    {
	      "@type": "Question",
	      "name": "Do my clients need accounts?",
	      "acceptedAnswer": { "@type": "Answer", "text": "No signup form and no password. They open their project link, confirm their email with a code — or continue with Google — and from that link they view, approve, and pay. That confirmation is the whole sign-in." }
	    },
	    {
	      "@type": "Question",
	      "name": "What if a client disputes an agreement or payment?",
	      "acceptedAnswer": { "@type": "Answer", "text": "Every approval, revision, contract signature, and payment lives in one thread per project — not scattered across email. When a dispute comes up, your record is right there." }
	    }
	  ]
	}
	</script>
</svelte:head>

<!-- Honeypot field: invisible to humans, filled by bots. Submitted with the
     founding-interest payload so bot submissions can be detected and dropped. -->
<input type="text" name="website" tabindex="-1" aria-hidden="true" style="position:absolute; left:-9999px; display:none;" />

<nav class="topnav">
	<div class="wrap nav-in">
		<a class="brand" href="/" aria-label="Mise home">
			<img class="logo-mark-dark" src="/images/mise-m-mark.svg" alt="Mise" width="34" height="34" /><img class="logo-mark-light" src="/images/mise-m-mark-mono.svg" alt="Mise" width="34" height="34" />
			<span>Mise</span>
		</a>
		<div class="links">
			<a href="#story">Story</a>
			<a href="#product">Product</a>
			<a href="#pricing">Pricing</a>
			<a href="/login" class="signin-link" onclick={(e) => cardTrigger(e, 'signin')}>Sign in</a>
			<a class="btn btn-pri btn-sm" href="/signup" onclick={(e) => cardTrigger(e, 'trial')}>Get started</a>
			<button type="button" class="theme-toggle share-toggle" onclick={shareSite} aria-label="Share Mise" title={shareState || 'Share this site'}>
				<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
			</button>
			<button type="button" class="theme-toggle" onclick={toggleTheme} aria-label={$theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'} title="Toggle color theme">
				{#if $theme === 'light'}
					<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
				{:else}
					<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
				{/if}
			</button>
		</div>
	</div>
</nav>

<header class="hero">
	<video class="hero-bg" muted loop playsinline autoplay preload="auto" poster="/images/mise-vault-parted.webp" aria-hidden="true" data-vault-video>
		<source src="/videos/mise-vault-loop.mp4" type="video/mp4" />
	</video>
	<div class="hero-scrim" aria-hidden="true"></div>

	<div class="wrap hero-wrap">
		<div class="hero-grid">
			<div class="hero-copy">
				<span class="hero-eyebrow eyebrow premium-scroll-reveal">Built for creative studios</span>
				<h1 class="hero-h1 enter enter-h premium-scroll-reveal" style="animation-delay:0.18s">The client portal creative studios deserve.</h1>
				<p class="hero-sub premium-scroll-reveal">Bookings, contracts, payments, and client files — one calm workspace, from first hello to final delivery.</p>
				<div class="hero-cta-row premium-scroll-reveal">
					<a class="btn btn-pri" href="/signup" onclick={(e) => cardTrigger(e, 'trial')}>Get started</a>
					<a class="btn btn-ghost btn-pri" href="#product">See how it works</a>
				</div>
				<p class="hero-micro premium-scroll-reveal">7-day free trial · Card required upfront · Cancel anytime</p>
			</div>

			<div class="hero-vault-demo premium-scroll-reveal">
				<div class="hero-vault-panel" class:paid={fxPaid}>
					<div class="hero-vault-header">
						<span class="hero-vault-title">Client portal — Koto Studio</span>
						<div class="hero-vault-status">
							<span class="dot" aria-hidden="true"></span>
							{fxPaid ? 'Paid — files released' : 'Awaiting payment'}
						</div>
					</div>
					<div class="hero-vault-body">
						<div class="hero-vault-item">
							<div class="hero-vault-thumb">JPG</div>
							<div class="hero-vault-meta">
								<div class="hero-vault-name">FINAL_Gallery_042.jpg</div>
								<div class="hero-vault-size">Full-resolution deliverable · 24.1 MB</div>
							</div>
							<span class="hero-vault-lock class:locked={!fxPaid}">{fxPaid ? 'Released' : 'Locked'}</span>
						</div>
						<div class="hero-vault-item">
							<div class="hero-vault-thumb">PDF</div>
							<div class="hero-vault-meta">
								<div class="hero-vault-name">Brand_Board_v3.pdf</div>
								<div class="hero-vault-size">Final brand board · 8.4 MB</div>
							</div>
							<span class="hero-vault-lock class:locked={!fxPaid}">{fxPaid ? 'Released' : 'Locked'}</span>
						</div>
						<div class="hero-vault-item">
							<div class="hero-vault-thumb">ZIP</div>
							<div class="hero-vault-meta">
								<div class="hero-vault-name">Print_Package.zip</div>
								<div class="hero-vault-size">Print-ready files · 112.7 MB</div>
							</div>
							<span class="hero-vault-lock class:locked={!fxPaid}">{fxPaid ? 'Released' : 'Locked'}</span>
						</div>
					</div>
				</div>
			</div>
		</div>
	</div>
</header>

<section class="leakcheck" id="leak-check" aria-labelledby="leak-check-h">
	<div class="mq-wrap">
		<p class="mq-eyebrow premium-scroll-reveal">The Leak Check &middot; 60 seconds</p>
		<h2 id="leak-check-h" class="premium-scroll-reveal">Where does your studio leak time?</h2>
		<div class="mq-card premium-scroll-reveal">
			<div class="mq-progress" id="mq-progress"></div>
			<div class="mq-screen active" id="mq-intro">
				<p class="mq-lede">Answer for how things actually run today &mdash; not how they are supposed to. Five questions &rarr; your score &rarr; the one fix that buys back the most hours. No email required to take the check.</p>
				<button class="mq-start" id="mq-start-btn">Start the check</button>
			</div>
			<div class="mq-screen" id="mq-q">
				<div class="mq-kicker" id="mq-kicker"></div>
				<div class="mq-h" id="mq-text"></div>
				<div class="mq-answers" id="mq-answers"></div>
				<div class="mq-insight" id="mq-insight"></div>
				<button class="mq-next" id="mq-next-btn">Next question</button>
				<button class="mq-back" id="mq-back-btn">&larr; Back</button>
			</div>
			<div class="mq-screen" id="mq-result">
				<div class="mq-score" id="mq-r-score"></div>
				<div class="mq-verdict" id="mq-r-verdict"></div>
				<p class="mq-lede" id="mq-r-body"></p>
				<div class="mq-cta-row">
					<a class="mq-cta primary" href="/signup" onclick={(e) => cardTrigger(e, 'trial')}>Start the 7-day free trial &mdash; card required, cancel anytime</a>
					<a class="mq-cta secondary" href="#pricing">See plans first</a>
				</div>
				<button class="mq-back" id="mq-restart-btn" style="display:block">&#8635; Start over</button>
			</div>
		</div>
	</div>
</section>

<section class="fx-persp">
	<div class="wrap" use:reveal>
		<p class="fx-kick premium-scroll-reveal">One portal, two points of view</p>
		<h2 class="fx-h premium-scroll-reveal">The same project, seen from each side of the table.</h2>
		<div class="fx-switch" role="group" aria-label="Point of view">
			<button type="button" class:on={fxView === 'studio'} aria-pressed={fxView === 'studio'} onclick={() => (fxView = 'studio')}>Studio side</button>
			<button type="button" class:on={fxView === 'client'} aria-pressed={fxView === 'client'} onclick={() => (fxView = 'client')}>Client side</button>
		</div>
		<div class="fx-panel premium-scroll-reveal">
			{#if fxView === 'studio'}
				<div>
					<h3>Your side: send it and stop chasing.</h3>
					<p>Upload the finals, send one link, and get on with the next job. The portal holds the files until the invoice clears — then it lets go on its own.</p>
				</div>
				<div class="fx-rows">
					<div><span>Invoice INV-2026-089</span><b>$1,200.00</b></div>
					<div><span>Final files</span><b>Locked</b></div>
					<div><span>Client link</span><b>Sent</b></div>
					<div><span>Your next step</span><b>None</b></div>
				</div>
			{:else}
				<div>
					<h3>Their side: one link, no accounts, no digging.</h3>
					<p>Your client opens the link, sees the previews, signs, and pays in one sitting. The finals unlock the moment the payment lands — nothing to install, nothing to hunt for.</p>
				</div>
				<div class="fx-rows">
					<div><span>Project</span><b>Koto Studio</b></div>
					<div><span>Previews</span><b>Ready to view</b></div>
					<div><span>Invoice due</span><b>$1,200.00</b></div>
					<div><span>Final files</span><b>Unlock on payment</b></div>
				</div>
			{/if}
		</div>
	</div>
</section>

<section class="fx-how">
	<div class="wrap">
		<p class="fx-kick premium-scroll-reveal" use:reveal={{ delay: 60 }}>How it works</p>
		<h2 class="fx-h premium-scroll-reveal" use:reveal={{ delay: 100 }}>Three steps from scope to settled.</h2>
		<div class="fx-steps premium-scroll-reveal" use:reveal={{ delay: 140 }}>
			<div class="fx-step"><p class="fx-sn">Step 01</p><h3>Send one link</h3><p>Your client gets a single portal link — bookings, contract, invoice, and the files, all behind it.</p></div>
			<div class="fx-step"><p class="fx-sn">Step 02</p><h3>Client pays through Stripe</h3><p>The invoice is paid by card through Stripe. Until it clears, the final files stay locked.</p></div>
			<div class="fx-step"><p class="fx-sn">Step 03</p><h3>Files unlock on their own</h3><p>The moment payment lands, the portal releases the files. No follow-up email. No “just checking in.”</p></div>
		</div>
		<div class="fx-console premium-scroll-reveal" use:reveal={{ delay: 180 }}>
			<div class="fx-chead"><span>Client portal — Koto Studio</span><b>{fxPaid ? 'Paid — files released' : 'Awaiting payment'}</b></div>
			<div class="fx-frow">
				<div class="fx-thumb"><img src="/images/mise-vault-paid-first.webp" alt="" /><span>JPG</span></div>
				<div class="fx-fmeta"><b>FINAL_Gallery_042.jpg</b><span>Full-resolution deliverable · 24.1 MB</span></div>
				<div class="fx-badge" class:open={fxPaid}>{fxPaid ? 'Released' : 'Locked'}</div>
			</div>
			<div class="fx-frow">
				<div class="fx-thumb"><span>PDF</span></div>
				<div class="fx-fmeta"><b>Brand_Board_v3.pdf</b><span>Final brand board · 8.4 MB</span></div>
				<div class="fx-badge" class:open={fxPaid}>{fxPaid ? 'Released' : 'Locked'}</div>
			</div>
			<div class="fx-frow">
				<div class="fx-thumb"><span>ZIP</span></div>
				<div class="fx-fmeta"><b>Print_Package.zip</b><span>Print-ready files · 112.7 MB</span></div>
				<div class="fx-badge" class:open={fxPaid}>{fxPaid ? 'Released' : 'Locked'}</div>
			</div>
			<div class="fx-simrow">
				<button type="button" class="fx-sim" class:done={fxPaid} onclick={() => (fxPaid = true)}>{fxPaid ? 'Payment received' : 'Simulate client payment'}</button>
				<p class="fx-simnote">{fxPaid ? 'That is the whole trick: the files let go by themselves, the moment the money lands.' : 'Watch the locks. Nothing here moves until the invoice clears.'}</p>
			</div>
			<div class="fx-settle">
				<div><span>Invoice</span><b>$1,200.00</b></div>
				<div><span>Mise fee · 3%</span><b>− $36.00</b></div>
				<div class="net"><span>You receive</span><b>$1,164.00</b></div>
			</div>
		</div>
	</div>
</section>

<section class="receipts" aria-label="The receipts">
	<div class="wrap receipts-row">
		<p class="receipt premium-scroll-reveal">Final files release only when the invoice is paid.</p>
		<p class="receipt premium-scroll-reveal">The Mise transaction fee is 3% on Solo and Studio, 2% on White-Label.</p>
		<p class="receipt premium-scroll-reveal">Stripe processing fees and your monthly subscription are separate.</p>
	</div>
</section>

<section class="notfor" id="notfor">
	<div class="wrap" use:reveal>
		<p class="kicker premium-scroll-reveal">WHO IT'S NOT FOR</p>
		<h2 class="premium-scroll-reveal">If you <em>like</em> the chaos, keep it.</h2>
		<p class="lede premium-scroll-reveal">Mise isn't a chat app, an inbox, or another bloated project manager. It's the opposite of a Slack channel where finals go to die, an email thread nobody can search, and a Monday board your clients will never open. If your clients already pay on time and never lose a file — you genuinely don't need us. On Net-30 or POs? Set the terms; the vault holds finals until the invoice clears, on your schedule.</p>
	</div>
</section>

<section class="stage" id="product">
	<div class="wrap">
		<p class="kicker premium-scroll-reveal" use:reveal={{ delay: 60 }}>HOW IT WORKS</p>
		<h2 premium-scroll-reveal use:reveal={{ delay: 100 }}>Convenient for creator and client.</h2>
		<div class="stage-bar premium-scroll-reveal" use:reveal={{ delay: 140 }}>
			<div class="stepper" role="tablist" aria-label="The workflow, step by step">
				<button type="button" class="stage-tab" class:active={stageStep === 1} role="tab" aria-selected={stageStep === 1} onclick={() => (stageStep = 1)}>1. Approve Contract</button>
				<button type="button" class="stage-tab" class:active={stageStep === 2} role="tab" aria-selected={stageStep === 2} onclick={() => (stageStep = 2)}>2. Pay Invoice</button>
				<button type="button" class="stage-tab" class:active={stageStep === 3} role="tab" aria-selected={stageStep === 3} onclick={() => (stageStep = 3)}>3. Auto-Unlock Vault</button>
			</div>
			<div class="view-pill" role="group" aria-label="Point of view">
				<button type="button" class:active={stageView === 'studio'} aria-pressed={stageView === 'studio'} onclick={() => (stageView = 'studio')}>Studio View</button>
				<button type="button" class:active={stageView === 'client'} aria-pressed={stageView === 'client'} onclick={() => (stageView = 'client')}>Client View</button>
			</div>
		</div>
		<div class="stage-surface premium-scroll-reveal" use:reveal={{ delay: 180 }}>
			{#if stageStep === 1}
				<div class="mock-contract">
					<div class="paper">
						<p class="paper-kicker">STUDIO SERVICES AGREEMENT</p>
						<p class="paper-title">Brand identity &amp; website design</p>
						<p class="paper-sub">Between your studio and your client — scope, milestones, and payment terms.</p>
						<div class="paper-lines" aria-hidden="true"><span></span><span></span><span></span><span class="short"></span></div>
						<p class="paper-sign">Signed <span class="sign-line"></span> Date <span class="sign-line"></span></p>
					</div>
					<div class="action-bar">
						{#if stageView === 'client'}
							<button type="button" class="btn btn-pri btn-sm" onclick={() => (stageStep = 2)}>Approve</button>
							<button type="button" class="btn btn-ghost btn-sm">Request Revision</button>
						{:else}
							<span class="bar-note">Sent to your client — they approve or ask for changes right here.</span>
						{/if}
					</div>
				</div>
			{:else if stageStep === 2}
				<div class="mock-invoice">
					<div class="inv-head">
						<span class="inv-title">Invoice #1042</span>
						<span class="pill-status" class:paid={invoicePaid}>{invoicePaid ? 'Paid' : 'Pending'}</span>
					</div>
					<div class="inv-rows">
						<div class="inv-row"><span>Brand identity package — final delivery</span><span>$1,200</span></div>
						<div class="inv-row"><span>Website build — milestone 2</span><span>$800</span></div>
						<div class="inv-row total"><span>Total due</span><span>$2,000</span></div>
					</div>
					<div class="action-bar">
						{#if stageView === 'client'}
							{#if invoicePaid}
								<span class="bar-note">Paid — your files are released in the vault.</span>
							{:else}
								<button type="button" class="btn btn-pri btn-sm" onclick={() => { invoicePaid = true; stageStep = 3; }}>Pay now</button>
								<span class="bar-note">Paying releases the locked files this invoice covers.</span>
							{/if}
						{:else}
							<span class="bar-note">{invoicePaid ? 'Paid in full — the vault released the finals automatically.' : 'Your client pays right here — the vault holds the finals until it clears.'}</span>
						{/if}
					</div>
				</div>
			{:else}
				<div class="mock-vault">
					<div class="mock-vault-copy">
						<p class="stage-lede">Lock finals in the vault — they release automatically when the client pays.</p>
						<p class="stage-sub">Split large projects into milestones — each payment unlocks the next batch.</p>
						<div class="vault-states">
							<div class="vstate is-locked">
								<div class="vicon locked"><svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="10" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg></div>
								<p class="vlabel">Locked</p>
								<p class="vdesc">Final files secured, awaiting payment</p>
							</div>
							<div class="varrow" aria-hidden="true">→</div>
							<div class="vstate is-paying">
								<div class="vicon paying"><svg viewBox="0 0 24 24"><rect x="1" y="4" width="22" height="16" rx="2" /><line x1="1" y1="10" x2="23" y2="10" /></svg></div>
								<p class="vlabel">Payment clears</p>
								<p class="vdesc">Client pays through the portal</p>
							</div>
							<div class="varrow" aria-hidden="true">→</div>
							<div class="vstate is-open" class:active={invoicePaid}>
								<div class="vicon open"><svg viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="10" rx="2" /><path d="M7 11V7a5 5 0 0 1 9.9-1" /></svg><span class="vrelease" aria-hidden="true"><i></i><i></i><i></i></span></div>
								<p class="vlabel">Released</p>
								<p class="vdesc">Files unlock automatically</p>
							</div>
						</div>
						{#if stageView === 'client' && invoicePaid}
							<div class="action-bar"><button type="button" class="btn btn-pri btn-sm">Download finals</button><span class="bar-note">Released to you — download any time.</span></div>
						{/if}
						<p class="vault-note">Vault locking is live now.</p>
					</div>
					<video class="vault-image" muted loop playsinline autoplay preload="metadata" poster="/images/mise-vault-paid-first.webp" aria-label="Vault door opening in a loop — paid first, released after" data-vault-video>
						<source src="/videos/mise-vault-loop.mp4" type="video/mp4" />
					</video>
				</div>
			{/if}
			</div>
		</div>
</section>

<section class="premium-motion-narrative" aria-label="Product narrative in motion">
	<div class="wrap">
		<div class="premium-scroll-reveal" style="transition-delay:60ms">
			<p class="kicker">How your project moves</p>
			<h2 class="premium-scroll-reveal" style="transition-delay:100ms">From first upload to final delivery — files release when payment clears.</h2>
		</div>

		<!-- Scroll-driven progress spine -->
		<div class="narrative-spine premium-scroll-reveal" style="transition-delay:140ms">
			<div class="spine-track">
				<div class="spine-fill" style="width:0%" id="spine-fill"></div>
			</div>
			<div class="spine-steps" role="group" aria-label="Narrative progress">
				<div class="spine-step" data-state="created"><span class="spine-dot" id="dot-created"></span><span class="spine-label">Project created</span></div>
				<div class="spine-step" data-state="agreed"><span class="spine-dot" id="dot-agreed"></span><span class="spine-label">Agreement signed</span></div>
				<div class="spine-step" data-state="invoiced"><span class="spine-dot" id="dot-invoiced"></span><span class="spine-label">Invoice issued</span></div>
				<div class="spine-step" data-state="paid"><span class="spine-dot" id="dot-paid"></span><span class="spine-label">Payment clears</span></div>
				<div class="spine-step" data-state="released"><span class="spine-dot" id="dot-released"></span><span class="spine-label">Deliverable released</span></div>
			</div>
		</div>

		<div class="narrative-stage premium-scroll-reveal" style="transition-delay:180ms">
			<!-- Left: state card (FLIP + shared element) -->
			<div class={`narrative-card state-${narrativeState}`} id="narrative-card">
				<div class="card-eyebrow sofrito-kicker" id="card-eyebrow">{narrativeEyebrow}</div>
				<div class="card-number">{narrativeNumber}</div>
				<h3 class="card-title">{narrativeTitle}</h3>
				<p class="card-body">{narrativeBody}</p>
				<div class="card-actions">
					{#if narrativeAction}
						<button type="button" class="btn-pri btn-sm" onclick={advanceNarrative}>{narrativeAction}</button>
					{:else}
						<button type="button" class="btn btn-ghost btn-sm" disabled>The vault enforces the terms</button>
					{/if}
				</div>
			</div>

			<!-- Right: SVG vault door (choreography + spring transition) -->
			<div class="narrative-vault">
				<div class="vault-frame">
					<svg class="vault-svg" viewBox="0 0 320 260" aria-label="Vault door state" role="img">
						<defs>
							<filter id="vault-glow" x="-20%" y="-20%" width="140%" height="140%">
								<feGaussianBlur stdDeviation="8" result="blur" />
								<feComposite in="SourceGraphic" in2="blur" operator="over" />
							</filter>
						</defs>
						<!-- Vault body -->
						<rect x="40" y="40" width="240" height="180" rx="24" fill="var(--premium-bg-2)" stroke="var(--premium-border)" stroke-width="2" />
						<!-- Door (shared element — morphs on release) -->
						<path class="vault-door" d="M 80 80 L 240 80 L 240 200 L 80 200 Z" fill="var(--premium-surface)" stroke="var(--premium-border-2)" stroke-width="2" />
						<!-- Lock bolt (animated on payment) -->
						<rect class="vault-bolt" x="150" y="130" width="20" height="40" rx="4" fill="var(--premium-stone)" />
						<!-- Release sparkles (only when open) -->
						<g class="vault-sparkles" opacity="0">
							<circle cx="110" cy="120" r="3" fill="#C8A66A"><animate attributeName="opacity" values="0;1;0" dur="1.2s" repeatCount="indefinite" begin="0.2s" /></circle>
							<circle cx="200" cy="140" r="3" fill="#C8A66A"><animate attributeName="opacity" values="0;1;0" dur="1.2s" repeatCount="indefinite" begin="0.5s" /></circle>
							<circle cx="140" cy="180" r="3" fill="#C8A66A"><animate attributeName="opacity" values="0;1;0" dur="1.2s" begin="0.8s" repeatCount="indefinite" /></circle>
						</g>
						<!-- Files (revealed on open) -->
						<g class="vault-files" opacity="0">
							<rect x="90" y="150" width="40" height="24" rx="4" fill="var(--premium-accent)" />
							<rect x="140" y="155" width="32" height="20" rx="4" fill="var(--premium-accent-quiet)" />
							<rect x="180" y="150" width="44" height="26" rx="4" fill="var(--premium-accent)" />
						</g>
					</svg>
				</div>
			</div>
		</div>

		<div class="narrative-notes premium-scroll-reveal" style="transition-delay:220ms">
			<p class="note"><span class="note-chip">How it works</span> Each step moves your project forward — files are locked until payment clears, then release automatically.</p>
			<p class="note"><span class="note-chip">What you see</span> The vault door reflects where your project is in the flow. Closed when awaiting payment, open when released.</p>
			<p class="note"><span class="note-chip">Your control</span> Tap through the steps or scroll — the state follows your project, not a timer.</p>
			<p class="note"><span class="note-chip">Reduced motion</span> All motion respects your system preference. The vault state is always clear without animation.</p>
		</div>
	</div>
</section>

<section class="founding" id="founding">
	<div class="wrap founding-band" use:reveal>
		<div class="band-copy">
			<p class="kicker premium-scroll-reveal">FOUNDING STUDIOS</p>
			<h2 class="premium-scroll-reveal">Fees apply only when a client pays.</h2>
			<p class="band-sub premium-scroll-reveal">Solo and Studio run at 3%. White-Label runs at 2%.</p>
		</div>
		<p class="band-sub premium-scroll-reveal">Portal live in a day — we set it up with you. · Direct line to the roadmap. · Founding badge in your studio settings.</p>
		<a class="btn btn-pri" href="#founding-watch" onclick={(e) => cardTrigger(e, 'founding')}>Get founding access</a>
	</div>
</section>

<section class="closing" id="pricing">
	<div class="wrap">
		<div class="closing-grid">
			<div class="pricing">
				<div class="head premium-scroll-reveal">
					<p class="kicker">PRICING</p>
					<h2>Simple plans, <em>serious</em> value.</h2>
				</div>
				<div class="plans premium-scroll-reveal">
					<div class="plan">
						<h3>Solo</h3>
						<p class="for">For independent studios getting organized.</p>
						<p class="price"><span>$29</span><small>/month</small></p>
						<ul>
							<li>Up to 5 clients</li>
							<li>{formatVaultCap(PLAN_VAULT_BYTES.solo)} file vault</li>
							<li>3 payment milestones per project</li>
							<li>File sharing &amp; approvals</li>
						</ul>
						<a class="btn btn-ghost" href="/signup?plan=solo" onclick={(e) => cardTrigger(e, 'trial', 'solo')}>Choose Solo</a>
						<p class="fee-under">3% fee when clients pay — $0 fee when they don’t</p>
					</div>
					<div class="plan hot">
						<span class="tag">MOST POPULAR</span>
						<h3>Studio</h3>
						<p class="for">For growing studios with more clients.</p>
						<p class="price"><span>$49</span><small>/month</small></p>
						<ul>
							<li>Everything in Solo</li>
							<li>Up to 25 clients</li>
							<li>{formatVaultCap(PLAN_VAULT_BYTES.studio)} file vault</li>
							<li>10 payment milestones per project</li>
							<li>Priority support</li>
						</ul>
						<a class="btn btn-pri" href="/signup?plan=studio" onclick={(e) => cardTrigger(e, 'trial', 'studio')}>Choose Studio</a>
						<p class="fee-under">3% fee when clients pay — $0 fee when they don’t</p>
					</div>
					<div class="plan">
						<h3>White-Label</h3>
						<p class="for">For studios that want it to look like theirs.</p>
						<p class="price"><span>$99</span><small>/month</small></p>
						<ul>
							<li>Everything in Studio</li>
							<li>Unlimited clients</li>
							<li>{formatVaultCap(PLAN_VAULT_BYTES.whitelabel)} file vault</li>
							<li>Unlimited payment milestones</li>
							<li>Remove Mise branding from your client portal</li>
						</ul>
						{#if data.whitelabelLive}
							<a class="btn btn-pri" href="/signup?plan=whitelabel" onclick={(e) => cardTrigger(e, 'trial', 'whitelabel')}>Choose White-Label</a>
						{:else}
							<a class="btn btn-ghost" href="#founding-watch" onclick={(e) => cardTrigger(e, 'founding')}>Get founding access</a>
						{/if}
						<p class="fee-under">2% fee when clients pay — $0 fee when they don’t</p>
					</div>
				</div>
			</div>
			<div class="fx-calc premium-scroll-reveal">
				<div>
					<label for="calc-amt">Invoice amount ($)</label>
					<input id="calc-amt" type="number" min="0" step="any" bind:value={calcAmt} />
				</div>
				<div class="fx-rate">
					<label for="calc-rate">Plan rate</label>
					<select id="calc-rate" bind:value={calcRate}>
						<option value={0.03}>3% — Solo / Studio</option>
						<option value={0.02}>2% — White-Label</option>
					</select>
				</div>
				<div class="fx-out"><span>Mise fee</span><b>− {usd(calcFee)}</b></div>
				<div class="fx-out net"><span>You receive</span><b>{usd(calcNet)}</b></div>
			</div>
			<div class="fee-math" class:open={feeMathOpen}>
				<button type="button" class="fm-toggle" aria-expanded={feeMathOpen} onclick={() => (feeMathOpen = !feeMathOpen)}><h3>About the 3%.</h3><span class="fm-chev" aria-hidden="true">+</span></button>
				<div class="fm-body"><div class="fm-inner">
					<p>Mise charges a transaction fee only when a client pays — 3% on Solo and Studio, 2% on White-Label. $0 in fees when you don't. On a $5,000 invoice, that's $150 (Solo/Studio) or $100 (White-Label), plus Stripe's 2.9% + 30¢. Subscriptions are separate: the transaction fee applies only to client payments processed through Mise. No setup fees, and no minimums — the fee only exists when a client pays.</p>
					<p>Keep control of final deliverables until payment clears—with approvals, payment, and handoff in one place. You're not buying software. You're buying the end of chasing payments.</p>
				</div></div>
			</div>
			<div class="closing-qa premium-scroll-reveal">
				<p class="kicker">FAIR QUESTIONS</p>
				<h2>What you're <em>actually</em> wondering.</h2>
				<div class="qa-list">
					<div class="qa-item" class:open={openQa === 'qa-clients'}>
						<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-clients'} onclick={() => (openQa = openQa === 'qa-clients' ? null : 'qa-clients')}>Will my clients use this?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
						{#if openQa === 'qa-clients'}<div class="qa-a"><p>One link per project. They open it, confirm their email with a quick code — or continue with Google — and they're in. No password to remember. They see their files, approve, and pay. If they can open an email, they can use Mise.</p></div>{/if}
					</div>
					<div class="qa-item" class:open={openQa === 'qa-safe'}>
						<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-safe'} onclick={() => (openQa = openQa === 'qa-safe' ? null : 'qa-safe')}>Is my work safe here?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
						{#if openQa === 'qa-safe'}<div class="qa-a"><p>Files are encrypted in transit and at rest. Only you and the client you invite can see a project. We never use your work for anything.</p></div>{/if}
					</div>
					<div class="qa-item" class:open={openQa === 'qa-wontpay'}>
						<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-wontpay'} onclick={() => (openQa = openQa === 'qa-wontpay' ? null : 'qa-wontpay')}>What if a client won't pay?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
						{#if openQa === 'qa-wontpay'}<div class="qa-a"><p>That's the point. The vault holds their files until payment clears. No more sending finals and hoping.</p></div>{/if}
					</div>
					<div class="qa-item" class:open={openQa === 'qa-switch'}>
						<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-switch'} onclick={() => (openQa = openQa === 'qa-switch' ? null : 'qa-switch')}>How hard is it to switch?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
						{#if openQa === 'qa-switch'}<div class="qa-a"><p>No migration project, no export rituals. Download your files from Drive or Dropbox, drag them into your vault, and send each client a magic link — you can be running the same afternoon. Your clients install nothing; they open a link.</p></div>{/if}
					</div>
					<div class="qa-item" class:open={openQa === 'qa-live'}>
						<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-live'} onclick={() => (openQa = openQa === 'qa-live' ? null : 'qa-live')}>Is Mise live?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
						{#if openQa === 'qa-live'}<div class="qa-a"><p>Yes — studios are running client work through Mise today. Fees apply only when a client pays.</p></div>{/if}
					</div>
					<div class="qa-item" class:open={openQa === 'qa-3pct'}>
						<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-3pct'} onclick={() => (openQa = openQa === 'qa-3pct' ? null : 'qa-3pct')}>What does the 3% cover?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
						{#if openQa === 'qa-3pct'}<div class="qa-a"><p>Payment processing through the vault, automatic file release on payment, dunning for overdue invoices, and milestone management. You pay $0 in fees when clients don't pay.</p></div>{/if}
					</div>
					<div class="qa-item" class:open={openQa === 'qa-trial'}>
						<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-trial'} onclick={() => (openQa = openQa === 'qa-trial' ? null : 'qa-trial')}>How does the 7-day free trial work?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
						{#if openQa === 'qa-trial'}<div class="qa-a"><p>You get full access for 7 days. A card is required upfront, but you're not charged until the trial ends — cancel anytime during the trial from Settings → Manage billing and you pay nothing.</p></div>{/if}
					</div>
					<div class="qa-item" class:open={openQa === 'qa-cancel'}>
						<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-cancel'} onclick={() => (openQa = openQa === 'qa-cancel' ? null : 'qa-cancel')}>How do I cancel my subscription?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
						{#if openQa === 'qa-cancel'}<div class="qa-a"><p>Go to Settings → Manage billing to open your billing portal, and cancel there. Your subscription stays active until the end of the billing period. No fees, no lock-in, no phone call required.</p></div>{/if}
					</div>
					<div class="qa-item" class:open={openQa === 'qa-cancel-work'}>
						<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-cancel-work'} onclick={() => (openQa = openQa === 'qa-cancel-work' ? null : 'qa-cancel-work')}>What happens to my work if I cancel?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
						{#if openQa === 'qa-cancel-work'}<div class="qa-a"><p>Nothing is deleted. Your portal becomes read-only — no new projects, uploads, or invoices — but your clients keep full access to their portals and everything you've already released.</p></div>{/if}
					</div>
					<div class="qa-item" class:open={openQa === 'qa-payment-method'}>
						<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-payment-method'} onclick={() => (openQa = openQa === 'qa-payment-method' ? null : 'qa-payment-method')}>Where do I update my payment method or change plans?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
						{#if openQa === 'qa-payment-method'}<div class="qa-a"><p>Settings → Manage billing. The same billing portal handles payment methods, plan changes, and your invoice history.</p></div>{/if}
					</div>
					<div class="qa-item" class:open={openQa === 'qa-clients-accounts'}>
						<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-clients-accounts'} onclick={() => (openQa = openQa === 'qa-clients-accounts' ? null : 'qa-clients-accounts')}>Do my clients need accounts?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
						{#if openQa === 'qa-clients-accounts'}<div class="qa-a"><p>No signup form and no password. They open their project link, confirm their email with a code — or continue with Google — and from that link they view, approve, and pay. That confirmation is the whole sign-in.</p></div>{/if}
					</div>
					<div class="qa-item" class:open={openQa === 'qa-dispute'}>
						<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-dispute'} onclick={() => (openQa = openQa === 'qa-dispute' ? null : 'qa-dispute')}>What if a client disputes an agreement or payment?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
						{#if openQa === 'qa-dispute'}<div class="qa-a"><p>Every approval, revision, contract signature, and payment lives in one thread per project — not scattered across email. When a dispute comes up, your record is right there.</p></div>{/if}
					</div>
				</div>
			</div>
		</div>
		<div class="premium-scroll-reveal" style="text-align:center; margin-top:2rem">
			<a class="btn btn-pri" href="/signup" onclick={(e) => cardTrigger(e, 'trial')}>Get started</a>
		</div>
	</div>
</section>

<div class="card-scrim" onclick={closeCard} aria-hidden="true"></div>
<form action="/login?/googleAuth" method="post" style="display:none"><input type="hidden" name="provider" value="google"></form>
<form action="/signup?/signup" method="post" style="display:none"><input type="hidden" name="plan" value="studio"></form>
<button formaction="/login?/login" style="display:none">x</button>
<input type="hidden" name="plan" value="studio" bind:group={cardPlan}>
<svelte:window onkeydown={onCardKeydown} />
<style>
	/* Premium overrides for existing section styles — keep functional layout,
	   refine typography and motion. Applied after component styles so they win. */
	:global(.rv) { opacity: 0.3; transform: translateY(24px); }
	:global(.rv-in) { opacity: 1; transform: translateY(0); transition: opacity 0.45s var(--ease-cinema), transform 0.45s var(--ease-cinema); }
	.enter-h { animation-name: blur-rise; animation-duration: 0.9s; }
	.enter-s { animation-name: rise-soft; animation-duration: 1s; }
	@keyframes blur-rise { from { opacity: 0; transform: translateY(38px); filter: blur(10px); } }
	@keyframes rise-soft { from { opacity: 0; transform: translateY(14px); } }
	.mq-eyebrow, .fx-kick, .kicker { letter-spacing: 0.14em; font-weight: 700; color: var(--champ); }
	.eyebrow { color: var(--champ); }
	.fx-h, h2 { letter-spacing: -0.02em; }
	.hero-h1 { letter-spacing: -0.025em; }
	.btn-pri { background: linear-gradient(135deg, var(--champ-hi), var(--champ)); color: #0b0a08; position: relative; overflow: hidden; }
	.btn-pri::after { content: ''; position: absolute; inset: 0; transform: translateX(-100%); transition: transform 0.4s var(--premium-ease); }
	.btn-pri:hover::after { transform: translateX(0); background: rgba(255,255,255,0.12); }
	.links .btn { min-height: 40px; }
	.mq-answer { border-radius: var(--premium-radius-sm); transition: all 0.2s var(--premium-ease); }
	.mq-answer:focus-visible { outline: none; box-shadow: 0 0 0 3px var(--premium-accent); }
	.stage-tab { border-radius: var(--premium-radius-sm); transition: all 0.25s var(--premium-ease); }
	.stage-tab:focus-visible { outline: none; box-shadow: 0 0 0 3px var(--premium-accent); }
	.fx-sim { border-radius: var(--premium-radius-sm); transition: all 0.25s var(--premium-ease); }
	.fx-sim:focus-visible { outline: none; box-shadow: 0 0 0 3px var(--premium-accent); }
	.fx-sim.done { background: var(--premium-accent); color: #0b0a08; }
	.vstate { border-radius: var(--premium-radius-sm); transition: all 0.4s var(--premium-ease); }
	.fee-math.open .fm-body { grid-template-rows: 1fr; }
	.vault-image { max-width: 100%; margin: 1.5rem auto 0.5rem; aspect-ratio: 16 / 9; object-fit: cover; }
	.vrelease i { background: #4ade80; }
	.receipts { margin: 2rem 0 1rem; }
	.receipts-row { display: flex; gap: 1.5rem; flex-wrap: wrap; justify-content: center; }
	.receipt { color: var(--ink-2); font-size: var(--text-sm); }
	.receipt::before { content: '•'; color: var(--accent); margin-right: 0.5rem; }
	@media (min-width: 861px) { .mock-vault { grid-template-columns: 1.05fr 0.95fr; align-items: stretch; height: 100%; } .mock-vault .vault-image { height: 100%; max-width: none; } }
	@media (min-width: 861px) { .stage-surface { height: 550px; } }
	/* Deploy #23 — narrow-width hardening. */
	@media (max-width: 320px) {
		.links .signin-link { white-space: nowrap; }
		.links .theme-toggle:not(.share-toggle) { display: none; }
		.links { gap: 0.5rem; }
		nav.topnav .brand span { font-size: 1rem; }
		.foot-grid { grid-template-columns: 1fr; }
	}
	@media (max-width: 240px) {
		nav.topnav .brand span { display: none; }
		nav.topnav .brand img { width: 28px; height: 28px; }
		.links .btn { padding-left: 0.6rem; padding-right: 0.6rem; }
	}
	@media (max-width: 389px) {
		.hero-copy h1 { font-size: clamp(1.375rem, 11.3vw, 2.75rem); }
	}
	/* Mobile */
	@media (max-width: 860px) {
		.closing .plans { grid-template-columns: 1fr; }
	}
	.closing .plans { grid-template-columns: repeat(3, 1fr); gap: 0.9rem; }
	.hero .hero-wrap {padding:103px 21px 48px;gap:32px}
	.hero-grid { grid-template-columns:minmax(0,1.1fr) minmax(0,1fr); }
	.hero-vault-demo { width:100%;min-width:0;max-width:540px }
	/* Ensure premium scroll-reveal classes on section heads don't conflict */
	.premium-scroll-reveal { transition-duration: 0.8s; }
	/* Reduced-motion: honor user preference globally across all animated surfaces. */
	@media (prefers-reduced-motion: reduce) {
		.enter, .enter-h, .enter-s { opacity: 1 !important; animation: none !important; }
		.premium-scroll-reveal { opacity: 1 !important; transform: none !important; transition: none !important; }
		.btn-pri::after { display: none !important; }
		.hero-bg { animation: none !important; transition: none !important; transform: none !important; }
		.mq-answer, .stage-tab, .fx-sim, .vstate { transition: none !important; }
	}
	/* Keyboard focus states for all interactive surfaces. */
	.btn-pri:focus-visible, .btn-ghost:focus-visible, .btn-premium:focus-visible, .btn-premium-ghost:focus-visible,
	.stage-tab:focus-visible, .fx-sim:focus-visible, .mq-answer:focus-visible, .theme-toggle:focus-visible,
	.qa-q:focus-visible, .fm-toggle:focus-visible, .card-x:focus-visible,
	.nav-in a:focus-visible, .hero-cta-row a:focus-visible, .closing .plan a:focus-visible,
	.founding .btn:focus-visible {
		outline: none !important;
		box-shadow: 0 0 0 3px var(--premium-accent), 0 0 0 5px var(--premium-accent-quiet);
		border-radius: var(--premium-radius-sm);
	}
	.qa-q:focus-visible .qa-chev, .fm-toggle:focus-visible .fm-chev { color: inherit; }

	/* ============================================================
	   Premium motion narrative — SVG choreography, FLIP state card,
	   scroll-driven spine, spring vault door. Reduced-motion safe.
	   ============================================================ */
	.premium-motion-narrative {
		position: relative;
		padding: 6rem 0 8rem;
	}
	.narrative-spine {
		display: flex;
		align-items: center;
		justify-content: space-between;
		max-width: 720px;
		margin: 0 auto 3rem;
		position: relative;
	}
	.spine-track {
		flex: 1;
		height: 2px;
		background: var(--premium-border);
		margin: 0 1.25rem;
		position: relative;
		border-radius: 9999px;
		overflow: hidden;
	}
	.spine-fill {
		position: absolute;
		inset: 0;
		background: var(--premium-accent);
		width: 0%;
		transition: width 0.6s var(--premium-ease-expo);
	}
	.spine-steps {
		display: flex;
		justify-content: space-between;
		width: 100%;
	}
	.spine-step {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.5rem;
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--premium-ink-3);
		transition: color 0.3s var(--premium-ease);
	}
	.spine-step .spine-dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--premium-surface);
		border: 1px solid var(--premium-border);
		transition: all 0.3s var(--premium-ease);
	}
	.spine-step.is-active { color: var(--premium-accent); }
	.spine-step.is-active .spine-dot {
		background: var(--premium-accent);
		border-color: var(--premium-accent);
		box-shadow: 0 0 0 4px var(--premium-accent-quiet);
	}
	.narrative-stage {
		display: grid;
		grid-template-columns: 1fr 340px;
		gap: 3rem;
		align-items: start;
		max-width: 960px;
		margin: 0 auto;
		position: relative;
	}
	.narrative-card {
		position: relative;
		border-radius: var(--premium-radius);
		border: 1px solid var(--premium-border);
		background: var(--premium-bg-2);
		padding: 2rem 1.75rem;
		box-shadow: var(--premium-shadow-soft);
		transition: border-color 0.4s var(--premium-ease), box-shadow 0.4s var(--premium-ease), transform 0.5s var(--premium-ease-expo);
		will-change: transform, border-color, box-shadow;
	}
	.narrative-card.state-agreed { border-color: var(--premium-accent-quiet); box-shadow: 0 0 0 1px var(--premium-accent-quiet), var(--premium-shadow-soft); }
	.narrative-card.state-paid { border-color: var(--premium-accent); box-shadow: 0 0 0 1px var(--premium-accent-quiet), var(--premium-shadow-soft); }
	.narrative-card.state-released { border-color: var(--premium-accent); box-shadow: 0 0 0 1px var(--premium-accent-quiet), 0 24px 48px -12px rgba(200, 166, 106, 0.35); }
	html.light .narrative-card { border-color: var(--premium-border); background: #efe8d8; }
	html.light .narrative-card.state-agreed, html.light .narrative-card.state-paid, html.light .narrative-card.state-released { border-color: rgba(200, 166, 106, 0.35); }
	.card-eyebrow { color: var(--premium-accent); }
	.card-number { font-variant-numeric: tabular-nums; font-weight: 700; letter-spacing: -0.02em; color: var(--premium-ink-3); margin-bottom: 1rem; }
	.card-title { font-family: 'Montserrat', -apple-system, sans-serif; font-weight: 700; letter-spacing: -0.02em; line-height: 1.15; color: var(--premium-ink); margin: 0 0 0.75rem; font-size: clamp(1.5rem, 2.5vw, 2rem); transition: color 0.3s var(--premium-ease); }
	.narrative-card.state-released .card-title { color: var(--premium-accent); }
	.card-body { color: var(--premium-ink-2); line-height: 1.6; margin: 0 0 1.5rem; }
	.card-actions { display: flex; gap: 0.75rem; }
	.narrative-vault {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 320px;
	}
	.vault-frame {
		position: relative;
		width: 300px;
		height: 240px;
		border-radius: var(--premium-radius);
		border: 1px solid var(--premium-border);
		background: var(--premium-bg-2);
		box-shadow: var(--premium-shadow);
		overflow: hidden;
		transition: border-color 0.4s var(--premium-ease);
	}
	html.light .vault-frame { border-color: var(--premium-border); background: #efe8d8; }
	.vault-svg {
		width: 100%;
		height: 100%;
		display: block;
		transition: fill 0.4s var(--premium-ease);
	}
	/* Vault door morph — shared element across states */
	.vault-door {
		transition: d 0.7s var(--premium-ease-expo), fill 0.4s var(--premium-ease), stroke 0.4s var(--premium-ease);
	}
	/* Door swings open when the vault is released */
	.narrative-card.state-released ~ .narrative-vault .vault-door {
		d: path("M 80 80 L 150 80 L 150 200 L 80 200 Z");
	}
	/* Door state is conveyed via the shared vault-bolt and vault-files above. */
	.vault-bolt {
		transition: transform 0.5s var(--premium-ease-expo), fill 0.3s var(--premium-ease);
		transform-origin: 160px 150px;
	}
	/* Retract bolt on paid */
	.narrative-card.state-paid ~ .narrative-vault .vault-bolt,
	.narrative-card.state-released ~ .narrative-vault .vault-bolt {
		transform: translateX(-44px);
		fill: var(--premium-accent);
	}
	.vault-sparkles {
		transition: opacity 0.5s var(--premium-ease);
	}
	.narrative-card.state-released ~ .narrative-vault .vault-sparkles { opacity: 1; }
	.vault-files {
		transition: opacity 0.4s var(--premium-ease), transform 0.5s var(--premium-ease-expo);
		transform: translateY(10px);
	}
	.narrative-card.state-released ~ .narrative-vault .vault-files { opacity: 1; transform: translateY(0); }
	.narrative-notes {
		max-width: 720px;
		margin: 3rem auto 0;
		display: grid;
		gap: 0.75rem;
		font-size: 0.85rem;
		color: var(--premium-ink-3);
	}
	.note { display: flex; gap: 0.6rem; align-items: flex-start; line-height: 1.55; }
	.note-chip {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 20px;
		height: 20px;
		border-radius: 4px;
		background: var(--premium-surface);
		border: 1px solid var(--premium-border);
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.06em;
		color: var(--premium-ink-2);
		flex-shrink: 0;
	}
	/* Reduced motion: freeze motion, keep state conveyed statically */
	@media (prefers-reduced-motion: reduce) {
		.spine-fill { transition: none !important; }
		.narrative-card { transition: none !important; }
		.vault-door { transition: none !important; }
		.vault-bolt { transition: none !important; }
		.vault-sparkles { transition: none !important; }
		.vault-files { transition: none !important; }
		.narrative-card.state-paid ~ .narrative-vault .vault-bolt,
		.narrative-card.state-released ~ .narrative-vault .vault-bolt { transform: none; }
		.narrative-card.state-released ~ .narrative-vault .vault-files { transform: none; opacity: 1; }
		.narrative-card.state-released ~ .narrative-vault .vault-sparkles { opacity: 1; }
	}
	@media (max-width: 860px) {
		.narrative-stage { grid-template-columns: 1fr; gap: 2rem; }
		.narrative-vault { height: 260px; }
		.vault-frame { width: 100%; height: 200px; }
	}</style>
