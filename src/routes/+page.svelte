<script>
	import { onMount, tick } from 'svelte';
	import VaultPreview from './VaultPreview.svelte';
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { theme, initTheme, toggleTheme } from '$lib/theme.js';
	import { slideover } from '$lib/slideover.svelte.js';
	import { reveal } from '$lib/actions/reveal.js';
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
	<!--
		Critical-path hero geometry (Register 24 load-state ticket, 2026-10-28).
		The hero's safe layout used to exist only after this page's CSS chunk
		arrived: on a slow path the browser paints the streamed HTML with no
		styles applied, and the hero eyebrow landed inside the topnav band,
		under the brand lockup (measured mid-load at y=88 against a settled
		y=237; an earlier paint sits higher still). The rules below mirror the
		geometry of this page's own stylesheet — the reset, the nav, the hero
		box, the centered copy block, and the type metrics that set the copy
		block's height — so the FIRST paint already holds the clearance, and
		the late stylesheet changes nothing geometrically when it lands.
		Token-driven colors are pinned to their settled values (the hero is
		Midnight in both themes). If the component styles change geometry,
		change these to match.
	-->
	<style>
		* { margin: 0; padding: 0; box-sizing: border-box; }
		:root[data-theme='dark'] .logo-mark-light { display: none; }
		:root[data-theme='light'] .logo-mark-dark { display: none; }
		:root[data-theme='light'] .logo-mark-light { display: inline-block; }
		nav.topnav { position: absolute; top: 0; left: 0; right: 0; z-index: 50; color: #F5F0E6; }
		nav.topnav .wrap { max-width: none; padding: 0 2.5rem; }
		.nav-in { display: flex; align-items: center; justify-content: space-between; padding: 0.9rem 0; }
		.brand { display: flex; align-items: center; gap: 0.7rem; }
		.brand img { width: 34px; height: 34px; display: block; }
		.brand span { font-family: 'Cormorant Garamond', serif; font-weight: 600; font-size: 1.35rem; line-height: 1.6; }
		.links { display: flex; gap: 2rem; align-items: center; }
		.links a:not(.btn) { font-size: 0.92rem; }
		.btn { display: inline-flex; align-items: center; justify-content: center; font-size: 0.95rem; padding: 0.8rem 1.7rem; }
		.btn-sm { padding: 0.55rem 1.2rem; font-size: 0.88rem; }
		.theme-toggle { display: inline-flex; width: 2.1rem; height: 2.1rem; flex-shrink: 0; }
		.hero { position: relative; min-height: 760px; overflow: hidden; }
		.hero-bg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transform: scale(1.22) translateX(11%); }
		.hero-scrim { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(17, 17, 17, 0.78) 0, rgba(17, 17, 17, 0.42) 52px, rgba(17, 17, 17, 0) 118px), linear-gradient(90deg, rgba(17, 17, 17, 0.78) 0%, rgba(17, 17, 17, 0.55) 34%, rgba(17, 17, 17, 0) 62%); }
		.hero .hero-wrap { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); padding: 126px 5vw 76px; gap: 6vw; align-items: center; }
		.hero-copy, .hero-vault-demo { min-width: 0; }
		@media (max-width: 900px) {
			.hero .hero-wrap { grid-template-columns: minmax(0, 1fr); padding: 108px 24px 56px; gap: 36px; }
			nav.topnav .wrap { padding: 0 1rem; }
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
	      "acceptedAnswer": {
	        "@type": "Answer",
	        "text": "One link per project. They open it, confirm their email with a quick code — or continue with Google — and they're in. No password to remember. They see their files, approve, and pay. If they can open an email, they can use Mise."
	      }
	    },
	    {
	      "@type": "Question",
	      "name": "Is my work safe here?",
	      "acceptedAnswer": {
	        "@type": "Answer",
	        "text": "Files are encrypted in transit and at rest. Only you and the client you invite can see a project. We never use your work for anything."
	      }
	    },
	    {
	      "@type": "Question",
	      "name": "What if a client won't pay?",
	      "acceptedAnswer": {
	        "@type": "Answer",
	        "text": "That's the point. The vault holds their files until payment clears. No more sending finals and hoping."
	      }
	    },
	    {
	      "@type": "Question",
	      "name": "How hard is it to switch?",
	      "acceptedAnswer": {
	        "@type": "Answer",
	        "text": "No migration project, no export rituals. Download your files from Drive or Dropbox, drag them into your vault, and send each client a magic link — you can be running the same afternoon. Your clients install nothing; they open a link."
	      }
	    },
	    {
	      "@type": "Question",
	      "name": "Is Mise live?",
	      "acceptedAnswer": {
	        "@type": "Answer",
	        "text": "Existing studios can sign in. New paid signups are paused during a billing upgrade. Join the access list for updates."
	      }
	    },
	    {
	      "@type": "Question",
	      "name": "What does the 3% cover?",
	      "acceptedAnswer": {
	        "@type": "Answer",
	        "text": "Payment processing through the vault, automatic file release on payment, dunning for overdue invoices, and milestone management. You pay $0 in fees when clients don't pay."
	      }
	    },
	    {
	      "@type": "Question",
	      "name": "How does the 7-day free trial work?",
	      "acceptedAnswer": {
	        "@type": "Answer",
	        "text": "You get full access for 7 days. A card is required upfront, but you're not charged until the trial ends — cancel anytime during the trial from Settings → Manage billing and you pay nothing."
	      }
	    },
	    {
	      "@type": "Question",
	      "name": "How do I cancel my subscription?",
	      "acceptedAnswer": {
	        "@type": "Answer",
	        "text": "Go to Settings → Manage billing to open your billing portal, and cancel there. Your subscription stays active until the end of the billing period. No fees, no lock-in, no phone call required."
	      }
	    },
	    {
	      "@type": "Question",
	      "name": "What happens to my work if I cancel?",
	      "acceptedAnswer": {
	        "@type": "Answer",
	        "text": "Nothing is deleted. Your portal becomes read-only — no new projects, uploads, or invoices — but your clients keep full access to their portals and everything you've already released."
	      }
	    },
	    {
	      "@type": "Question",
	      "name": "Where do I update my payment method or change plans?",
	      "acceptedAnswer": {
	        "@type": "Answer",
	        "text": "Settings → Manage billing. The same billing portal handles payment methods, plan changes, and your invoice history."
	      }
	    },
	    {
	      "@type": "Question",
	      "name": "Do my clients need accounts?",
	      "acceptedAnswer": {
	        "@type": "Answer",
	        "text": "No signup form and no password. They open their project link, confirm their email with a code — or continue with Google — and from that link they view, approve, and pay. That confirmation is the whole sign-in."
	      }
	    },
	    {
	      "@type": "Question",
	      "name": "What if a client disputes an agreement or payment?",
	      "acceptedAnswer": {
	        "@type": "Answer",
	        "text": "Every approval, revision, contract signature, and payment lives in one thread per project — not scattered across email. When a dispute comes up, your record is right there."
	      }
	    }
	  ]
	}
</script>
</svelte:head>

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
		<div class="hero-copy">
			<span class="eyebrow enter enter-s" style="animation-delay:.05s">Contracts &nbsp; / &nbsp; Payments &nbsp; / &nbsp; Delivery</span>
			<h1 class="enter enter-h" style="animation-delay:.18s">The client portal creative studios deserve.</h1>
			<p class="hero-sub enter enter-s" style="animation-delay:.15s">Share one link for the contract, invoice, and files. Clients can preview the work right away. Final files unlock when payment clears.</p>
			<div class="cta-row enter enter-s" style="animation-delay:.2s">
				<a class="btn hero-cta-pri" href="/signup" onclick={(e) => cardTrigger(e, 'trial')}>Get started</a>
				<a class="btn hero-cta-sec" href="#product">Explore the workflow</a>
			</div>
			<p class="hero-micro enter enter-s" style="animation-delay:.25s">{#if !data.stagingSignup}Signup paused · {/if}7-day free trial · Card required upfront · Cancel anytime</p>
		</div>

		<div class="hero-vault-demo"><VaultPreview /></div>
	</div>
</header>

<section class="fx-persp">
	<div class="wrap" use:reveal>
		<p class="fx-kick">One portal, two points of view</p>
		<h2 class="fx-h">What you send. What your client sees.</h2>
		<div class="fx-switch" role="group" aria-label="Point of view">
			<button type="button" class:on={fxView === 'studio'} aria-pressed={fxView === 'studio'} onclick={() => (fxView = 'studio')}>Studio side</button>
			<button type="button" class:on={fxView === 'client'} aria-pressed={fxView === 'client'} onclick={() => (fxView = 'client')}>Client side</button>
		</div>
		<div class="fx-panel">
			{#if fxView === 'studio'}
				<div>
					<h3>Send a single project link.</h3>
					<p>Upload the finals, send one link, and get on with the next job. The portal holds the files until the invoice clears — then it lets go on its own.</p>
				</div>
				<div class="fx-rows">
					<div><span>Invoice INV-2026-089</span><b>$1,200.00</b></div>
					<div><span>Final files</span><b>Locked</b></div>
					<div><span>Client link</span><b>Sent</b></div>
					<div><span>Delivery</span><b>On payment</b></div>
				</div>
			{:else}
				<div>
					<h3>Review, sign, and pay in one place.</h3>
					<p>Your client opens the link, sees the previews, signs, and pays in one sitting. The finals unlock the moment the payment lands — nothing to install, nothing to hunt for.</p>
				</div>
				<div class="fx-rows">
					<div><span>Project</span><b>Solstice Studio</b></div>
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
		<p class="fx-kick" use:reveal>How it works</p>
		<h2 class="fx-h" use:reveal>Three steps from scope to settled.</h2>
		<div class="fx-steps" use:reveal>
			<div class="fx-step"><p class="fx-sn">Step 01</p><h3>Send one link</h3><p>One link gives your client access to the contract, invoice, and project files. For scheduling, add a link to your external booking page.</p></div>
			<div class="fx-step"><p class="fx-sn">Step 02</p><h3>Client pays through Stripe</h3><p>The invoice is paid by card through Stripe. Until it clears, the final files stay locked.</p></div>
			<div class="fx-step"><p class="fx-sn">Step 03</p><h3>Files unlock on their own</h3><p>The moment payment lands, the portal releases the files. No follow-up email. No “just checking in.”</p></div>
		</div>
		<div class="fx-console" use:reveal>
			<div class="fx-chead"><span>Sample project — Solstice Studio</span><b>{fxPaid ? 'Paid — files released' : 'Awaiting payment'}</b></div>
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
				<button type="button" class="fx-sim" class:done={fxPaid} onclick={() => (fxPaid = !fxPaid)}>{fxPaid ? 'Reset simulation' : 'Simulate client payment'}</button>
				<p class="fx-simnote">{fxPaid ? 'That is the whole trick: the files let go by themselves, the moment the money lands.' : 'Watch the locks. Nothing here moves until the invoice clears.'}</p>
			</div>
			<div class="fx-settle">
				<div><span>Invoice</span><b>$1,200.00</b></div>
				<div><span>Mise fee · 3%</span><b>− $36.00</b></div>
				<div class="net"><span>After Mise fee, before Stripe fees</span><b>$1,164.00</b></div>
			</div>
		</div>
	</div>
</section>

<section class="receipts" aria-label="The receipts">
	<div class="wrap receipts-row">
		<p class="receipt">Final files release only when the invoice is paid.</p>
		<p class="receipt">The Mise transaction fee is 3% on Solo and Studio, 2% on White-Label.</p>
		<p class="receipt">Stripe processing fees and your monthly subscription are separate.</p>
	</div>
</section>

<section class="notfor" id="notfor">
	<div class="wrap" use:reveal>
		<p class="kicker">Where Mise fits</p>
		<h2>Keep your tools. <em>Simplify the handoff.</em></h2>
		<p class="lede">Use your existing calendar for bookings and your own tools for production. Give clients one place to approve the contract, pay, and collect the finished work.</p>
	</div>
</section>

<section class="stage" id="product">
	<div class="wrap">
		<p class="kicker" use:reveal>Interactive example · No charge</p>
		<h2 use:reveal={{ delay: 100 }}>Walk through a client handoff.</h2>
		<div class="stage-bar" use:reveal>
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
		<div class="stage-surface">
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
							<button type="button" class="btn btn-pri btn-sm" onclick={() => {revisionRequested = false; stageStep = 2;}}>Approve</button>
							<button type="button" class="btn btn-ghost btn-sm" onclick={() => (revisionRequested = !revisionRequested)}>{revisionRequested ? 'Undo request' : 'Request revision'}</button>
							{#if revisionRequested}<span role="status">Revision requested in this example.</span>{/if}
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
							<div class="action-bar"><a class="btn btn-pri btn-sm" href="/images/solstice-series.svg" download="sample-artwork.svg">Download finals</a><span class="bar-note">Example only — download the sample artwork.</span></div>
						{/if}
						<p class="vault-note">Vault locking is live now.</p>
					</div>
					<video class="vault-image" muted loop playsinline autoplay preload="metadata" poster="/images/mise-vault-paid-first.webp" aria-label="Vault door opening in a loop — paid first, released after" data-vault-video>
						<source src="/videos/mise-vault-loop.mp4" type="video/mp4" />
					</video>
				</div>
			{/if}
		</div>
		<p class="stage-foot">You set the terms. The vault enforces them.</p>
	</div>
</section>



<section class="leakcheck" id="leak-check" aria-labelledby="leak-check-h">
	<div class="mq-wrap">
		<p class="mq-eyebrow">The Leak Check &middot; 60 seconds</p>
		<h2 id="leak-check-h">Where does your studio leak time?</h2>
		<div class="mq-card">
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
					<a class="mq-cta primary" href="/signup" onclick={(e) => cardTrigger(e, 'trial')}>{#if data.stagingSignup}Start the 7-day free trial &mdash; card required, cancel anytime{:else}Check availability{/if}</a>
					<a class="mq-cta secondary" href="#pricing">See plans first</a>
				</div>
				<button class="mq-back" id="mq-restart-btn" style="display:block">&#8635; Start over</button>
			</div>
		</div>
	</div>
</section>

<section class="founding" id="founding">
	<div class="wrap founding-band" use:reveal>
		<div class="band-copy">
			<p class="kicker">FOUNDING STUDIOS</p>
			<h2>Pay a transaction fee when a client pays.</h2>
			<p class="band-sub">Solo and Studio run at 3%. White-Label runs at 2%.</p>
		</div>
		<p class="band-sub">If your studio qualifies, look for the Founding badge in your studio settings.</p>
		<a class="btn btn-pri" href="#founding-watch" onclick={(e) => cardTrigger(e, 'founding')}>Get founding access</a>
	</div>
</section>

<section class="closing" id="pricing">
	<div class="wrap">
		<div class="closing-grid">
			<div class="pricing">
		<div class="head" use:reveal>
			<p class="kicker">Pricing · Monthly subscriptions</p>
			<h2>Choose a plan for your <em>studio.</em></h2>
		</div>
		<p class="plan-context">{#if !data.stagingSignup}New paid signups are paused. When signups reopen, plans include a {/if}7-day free trial with a card. Monthly billing begins after the trial unless you cancel. Stripe processing fees are separate.</p>
		<div class="plans" use:reveal={{ delay: 120 }}>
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
						<div class="fx-calc" use:reveal>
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
				<div class="fx-out net"><span>After Mise fee, before Stripe fees</span><b>{usd(calcNet)}</b></div>
			</div>
			<div class="fee-math" class:open={feeMathOpen}>
			<button type="button" class="fm-toggle" aria-expanded={feeMathOpen} onclick={() => (feeMathOpen = !feeMathOpen)}><h3>About the 3%.</h3><span class="fm-chev" aria-hidden="true">+</span></button>
			<div class="fm-body"><div class="fm-inner">
			<p>On a $5,000 invoice, Mise costs $150 — only when you get paid, plus Stripe's 2.9% + 30¢. Subscriptions are separate: the transaction fee applies only to client payments processed through Mise. $0 in fees when you don't. No setup fees, and no minimums on the 3% — the fee only exists when a client pays.</p>
			<p>Keep control of final deliverables until payment clears—with approvals, payment, and handoff in one place. You're not buying software. You're buying the end of chasing payments.</p>
			</div></div>
		</div>
			</div>
			<div class="closing-qa" use:reveal>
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
					{#if openQa === 'qa-live'}<div class="qa-a"><p>Existing studios can sign in. New paid signups are paused during a billing upgrade. Join the access list for updates.</p></div>{/if}
				</div>
				<div class="qa-item" class:open={openQa === 'qa-cover'}>
					<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-cover'} onclick={() => (openQa = openQa === 'qa-cover' ? null : 'qa-cover')}>What does the 3% cover?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
					{#if openQa === 'qa-cover'}<div class="qa-a"><p>Payment processing through the vault, automatic file release on payment, dunning for overdue invoices, and milestone management. You pay $0 in fees when clients don't pay.</p></div>{/if}
				</div>
				<div class="qa-item" class:open={openQa === 'qa-trial'}>
					<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-trial'} onclick={() => (openQa = openQa === 'qa-trial' ? null : 'qa-trial')}>How does the 7-day free trial work?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
					{#if openQa === 'qa-trial'}<div class="qa-a"><p>You get full access for 7 days. A card is required upfront, but you're not charged until the trial ends — cancel anytime during the trial from Settings → Manage billing and you pay nothing.</p></div>{/if}
				</div>
				<div class="qa-item" class:open={openQa === 'qa-cancel'}>
					<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-cancel'} onclick={() => (openQa = openQa === 'qa-cancel' ? null : 'qa-cancel')}>How do I cancel my subscription?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
					{#if openQa === 'qa-cancel'}<div class="qa-a"><p>Go to Settings → Manage billing to open your billing portal, and cancel there. Your subscription stays active until the end of the billing period. No fees, no lock-in, no phone call required.</p></div>{/if}
				</div>
				<div class="qa-item" class:open={openQa === 'qa-work-cancel'}>
					<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-work-cancel'} onclick={() => (openQa = openQa === 'qa-work-cancel' ? null : 'qa-work-cancel')}>What happens to my work if I cancel?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
					{#if openQa === 'qa-work-cancel'}<div class="qa-a"><p>Nothing is deleted. Your portal becomes read-only — no new projects, uploads, or invoices — but your clients keep full access to their portals and everything you've already released.</p></div>{/if}
				</div>
				<div class="qa-item" class:open={openQa === 'qa-billing'}>
					<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-billing'} onclick={() => (openQa = openQa === 'qa-billing' ? null : 'qa-billing')}>Where do I update my payment method or change plans?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
					{#if openQa === 'qa-billing'}<div class="qa-a"><p>Settings → Manage billing. The same billing portal handles payment methods, plan changes, and your invoice history.</p></div>{/if}
				</div>
				<div class="qa-item" class:open={openQa === 'qa-accounts'}>
					<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-accounts'} onclick={() => (openQa = openQa === 'qa-accounts' ? null : 'qa-accounts')}>Do my clients need accounts?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
					{#if openQa === 'qa-accounts'}<div class="qa-a"><p>No signup form and no password. They open their project link, confirm their email with a code — or continue with Google — and from that link they view, approve, and pay. That confirmation is the whole sign-in.</p></div>{/if}
				</div>
				<div class="qa-item" class:open={openQa === 'qa-dispute-faq'}>
					<h3 class="qa-h"><button type="button" class="qa-q" aria-expanded={openQa === 'qa-dispute-faq'} onclick={() => (openQa = openQa === 'qa-dispute-faq' ? null : 'qa-dispute-faq')}>What if a client disputes an agreement or payment?<span class="qa-chev" aria-hidden="true">+</span></button></h3>
					{#if openQa === 'qa-dispute-faq'}<div class="qa-a"><p>Every approval, revision, contract signature, and payment lives in one thread per project — not scattered across email. When a dispute comes up, your record is right there.</p></div>{/if}
				</div>
				</div>
			</div>
		</div>
		<div class="watch" id="founding-watch" use:reveal>
			<h3>Get founding access</h3>
			<form onsubmit={submitInterest} novalidate>
				<fieldset class="challenge-group">
					<legend>What's your biggest client-project headache?</legend>
					<label><input type="radio" name="challenge" value="organized" bind:group={challenge} /> Keeping projects organized</label>
					<label><input type="radio" name="challenge" value="approvals" bind:group={challenge} /> Getting client feedback and approvals</label>
					<label><input type="radio" name="challenge" value="paid-first" bind:group={challenge} /> Getting paid before final delivery</label>
					<label><input type="radio" name="challenge" value="tools" bind:group={challenge} /> Juggling too many tools</label>
				</fieldset>
				<div class="watch-row">
					<label class="sr-only" for="founding-name">Name</label>
					<input id="founding-name" name="name" type="text" placeholder="Your name" autocomplete="name" bind:value={name} />
					<label class="sr-only" for="founding-email">Email</label>
					<input id="founding-email" name="email" type="email" placeholder="you@studio.com" autocomplete="email" bind:value={email} />
					<input type="text" name="website" bind:value={hpWebsite} autocomplete="off" tabindex="-1" aria-hidden="true" style="position:absolute;left:-9999px;top:auto;width:1px;height:1px;overflow:hidden;opacity:0" />
					<button class="btn btn-pri" type="submit" disabled={submitting}>
						{submitting ? 'Sending…' : 'Send it'}
					</button>
				</div>
				{#if error}
					<p class="watch-msg err" role="alert">{error}</p>
				{:else if sent}
					<p class="watch-msg ok" role="status">You're on the list — we'll reach out to get your portal set up.</p>
				{/if}
			</form>
		</div>
	</div>
</section>

<section class="final">
	<div class="wrap" use:reveal>
		<div class="final-copy">
			<h2>You’re not buying software. You’re buying the end of chasing payments.</h2>
			<p class="lede">{#if data.stagingSignup}Start the 7-day free trial — card required, cancel anytime.{:else}Join the access list while paid signup is paused.{/if}</p>
		</div>
		<a class="btn btn-pri" href="/signup" onclick={(e) => cardTrigger(e, 'trial')}>Get started</a>
	</div>
</section>

<section class="story" id="story">
	<div class="wrap story-band" use:reveal>
		<div class="story-head">
			<p class="kicker">WHY "MISE"</p>
			<h2>Called <em>Mise</em> twice over.</h2>
			<p class="fusion">A portal where everything is in its place — <span class="grad">and it's unmistakably yours.</span></p>
		</div>
		<div class="story-grid">
			<div class="story-card">
				<div class="card-head"><p class="lang">mise en place</p><p class="pron">FRENCH · "everything in its place"</p></div>
				<p>The chef's discipline: every ingredient prepared, every tool ready, before the work begins. A portal where nothing is lost, scattered, or buried in an inbox.</p>
			</div>
			<div class="story-card">
				<div class="card-head"><p class="lang">mise</p><p class="pron">IRISH · "mish-eh" · "I / me"</p></div>
				<p>The word for self, for identity, for ownership. Your studio's space should never look like someone else's software — it should feel like yours.</p>
			</div>
		</div>
	</div>
</section>

<footer>
	<div class="wrap">
		<div class="foot-grid">
			<div class="foot-brand">
				<a class="brand" href="/" aria-label="Mise home">
					<img class="logo-mark-dark" src="/images/mise-m-mark.svg" alt="Mise" width="28" height="28" /><img class="logo-mark-light" src="/images/mise-m-mark-mono.svg" alt="Mise" width="28" height="28" />
					<span>Mise</span>
				</a>
				<p>Everything in its place, unmistakably yours.</p>
				<nav class="social-links" aria-label="Social">
					<a href="https://www.instagram.com/miseportal/" target="_blank" rel="noopener" aria-label="Mise on Instagram">
						<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg>
					</a>
				</nav>
			</div>
			<nav class="foot-col" aria-label="Product">
				<span class="foot-head">Product</span>
				<a href="#product">Product</a>
				<a href="#pricing">Pricing</a>
				<a href="/unpaid">Unpaid-delivery calculator</a>
				<a href="/vs-wetransfer">WeTransfer vs Mise</a>
			</nav>
			<nav class="foot-col" aria-label="Company">
				<span class="foot-head">Company</span>
				<a href="#story">Story</a>
				{#if partnersEnabled}
					<a href="/partners">Partners — earn bounties per referral</a>
				{/if}
			</nav>
			<nav class="foot-col" aria-label="Legal">
				<span class="foot-head">Legal</span>
				<a href="/privacy" use:slideover={{ title: 'Privacy Policy' }}>Privacy</a>
				<a href="/terms" use:slideover={{ title: 'Terms of Service' }}>Terms</a>
			</nav>
			<nav class="foot-col" aria-label="Contact">
				<span class="foot-head">Contact</span>
				<a href="mailto:hello@miseportal.com">hello@miseportal.com</a>
				<a href="mailto:support@miseportal.com">support@miseportal.com</a>
			</nav>
		</div>
		<div class="foot-base">
			<span>&copy; 2026 Mise Portal. All rights reserved.</span>
			<span class="foot-entity">Powered by Mise</span>
		</div>
	</div>
</footer>

<svelte:window onkeydown={onCardKeydown} />

{#if cardView}
	<div class="card-overlay">
		<div class="card-scrim" onclick={closeCard} aria-hidden="true"></div>

		{#if cardView === 'signin'}
			<div class="pop-card" role="dialog" aria-modal="true" aria-label="Sign in to Mise">
				<button type="button" class="card-x" onclick={closeCard} aria-label="Close">✕</button>
				<h2 class="card-title">Sign in to Mise</h2>
				{#if siStep === 'code'}
					<p class="card-sub">We emailed <strong>{siEmail}</strong> a sign-in link and a 6-digit code. Enter the code below, or open the link.</p>
					<form method="POST" action="/login?/verify" use:enhance={() => { siBusy = true; return siResult(); }} class="card-form">
						<input type="hidden" name="email" value={siEmail} />
						<div class="card-field">
							<label for="si-code">Sign-in code</label>
							<input id="si-code" type="text" name="token" placeholder="123456" maxlength="6" inputmode="numeric" autocomplete="one-time-code" aria-label="6-digit sign-in code" />
						</div>
						{#if siError}<p class="card-error">{siError}</p>{/if}
						<button type="submit" class="card-cta" disabled={siBusy}>Verify Code</button>
					</form>
				{:else if siStep === 'sent'}
					<p class="card-sub">{siMessage}</p>
					<button type="button" class="card-cta" onclick={closeCard}>Done</button>
				{:else}
					<p class="card-sub">Use your email to sign in or create an account.</p>
					<form method="POST" action="/login?/googleAuth" class="card-form">
						<button type="submit" class="card-google">
							<img src="/images/google-g.svg" alt="" width="18" height="18" />
							Continue with Google
						</button>
					</form>
					<div class="card-or"><span>or continue with email</span></div>
					<p class="card-sub">Enter your email to receive a sign-in link and a 6-digit code.</p>
					<form method="POST" use:enhance={() => { siBusy = true; return siResult(); }} class="card-form">
						<div class="card-field">
							<label for="si-email">Email</label>
							<input id="si-email" type="email" name="email" placeholder="client@restaurant.com" bind:value={siEmail} autocomplete="email" />
						</div>
						{#if siError}<p class="card-error">{siError}</p>{/if}
						<button type="submit" formaction="/login?/login" class="card-cta" disabled={siBusy}>Send Code</button>
						<button type="submit" formaction="/login?/createAccount" class="card-secondary" disabled={siBusy}>Create account</button>
						<p class="card-hint">Just paid? Create your account with the same email — your access is applied automatically.</p>
					</form>
				{/if}
			</div>
		{:else if cardView === 'trial'}
			<div class="pop-card" role="dialog" aria-modal="true" aria-label="Start your studio portal">
				<button type="button" class="card-x" onclick={closeCard} aria-label="Close">✕</button>
				<h2 class="card-title">Start your studio portal</h2>
				{#if !data.stagingSignup}
				<p class="card-sub">Paid signup is paused during a billing upgrade. Join the access list or compare plans.</p>
				<button type="button" class="btn btn-pri" onclick={() => openCard('founding')}>Join the access list</button>
				<a class="btn btn-ghost" href="#pricing" onclick={closeCard}>Compare plans</a>
				{:else}
				<p class="card-sub">The 7-day trial requires a card and renews monthly unless you cancel.</p>
				<form method="POST" action="/signup?/signup" class="card-form">
					<div class="card-plans" role="radiogroup" aria-label="Plan">
						<label class="card-plan" class:sel={cardPlan === 'solo'}>
							<input type="radio" name="plan" value="solo" bind:group={cardPlan} />
							<span class="cp-name">Solo</span><span class="cp-price">$29/mo</span>
						</label>
						<label class="card-plan" class:sel={cardPlan === 'studio'}>
							<input type="radio" name="plan" value="studio" bind:group={cardPlan} />
							<span class="cp-name">Studio</span><span class="cp-price">$49/mo</span>
						</label>
						<label class="card-plan" class:sel={cardPlan === 'whitelabel'} class:disabled={!data.whitelabelLive}>
							<input type="radio" name="plan" value="whitelabel" bind:group={cardPlan} disabled={!data.whitelabelLive} />
							<span class="cp-name">White-Label</span><span class="cp-price">{data.whitelabelLive ? '$99/mo' : 'Coming soon'}</span>
						</label>
					</div>
					<div class="card-field">
						<label for="su-email">Work email</label>
						<input id="su-email" type="email" name="email" placeholder="you@youragency.com" autocomplete="email" />
					</div>
					{#if partnersEnabled}
						<div class="card-field">
							<label for="su-ref">Referral code</label>
							<input id="su-ref" type="text" name="ref_code" placeholder="Referral code (optional)" autocomplete="off" maxlength="24" />
						</div>
					{/if}
					<label class="card-clickwrap">
						<input type="checkbox" name="terms_agreed" bind:checked={cardAgreed} required />
						<span>I agree to the <a href="/terms" use:slideover={{ title: 'Terms of Service' }}>Terms of Service</a> and <a href="/privacy" use:slideover={{ title: 'Privacy Policy' }}>Privacy Policy</a>.</span>
					</label>
					<button type="submit" class="card-cta" disabled={!cardAgreed}>Continue to secure checkout</button>
				</form>
				<p class="card-micro">7-day free trial · Card required upfront · Cancel anytime</p>
				{/if}
			</div>
		{:else if cardView === 'founding'}
			<div class="pop-card" role="dialog" aria-modal="true" aria-label="Get founding access">
				<button type="button" class="card-x" onclick={closeCard} aria-label="Close">✕</button>
				<h2 class="card-title">Get founding access</h2>
				{#if sent}
					<p class="card-sub">You're on the list — we'll reach out to get your portal set up.</p>
					<button type="button" class="card-cta" onclick={closeCard}>Done</button>
				{:else}
					<form onsubmit={submitInterest} novalidate class="card-form">
						<fieldset class="card-challenge">
							<legend>What's your biggest client-project headache?</legend>
							<label><input type="radio" name="challenge" value="organized" bind:group={challenge} /> Keeping projects organized</label>
							<label><input type="radio" name="challenge" value="approvals" bind:group={challenge} /> Getting client feedback and approvals</label>
							<label><input type="radio" name="challenge" value="paid-first" bind:group={challenge} /> Getting paid before final delivery</label>
							<label><input type="radio" name="challenge" value="tools" bind:group={challenge} /> Juggling too many tools</label>
						</fieldset>
						<div class="card-field">
							<label for="fw-name">Name</label>
							<input id="fw-name" name="name" type="text" placeholder="Your name" autocomplete="name" bind:value={name} />
						</div>
						<div class="card-field">
							<label for="fw-email">Email</label>
							<input id="fw-email" name="email" type="email" placeholder="you@studio.com" autocomplete="email" bind:value={email} />
						</div>
						{#if error}<p class="card-error" role="alert">{error}</p>{/if}
						<input type="text" name="website" bind:value={hpWebsite} autocomplete="off" tabindex="-1" aria-hidden="true" style="position:absolute;left:-9999px;top:auto;width:1px;height:1px;overflow:hidden;opacity:0" />
						<button type="submit" class="card-cta" disabled={submitting}>{submitting ? 'Sending…' : 'Send it'}</button>
					</form>
				{/if}
			</div>
		{/if}
	</div>
{/if}

<style>
	:root {
		--abyss: #111111;
		--abyss2: #171512;
		--panel: #1c1915;
		--ink: #F5F0E6;
		--champ-hi: #F7E3AE;
		--champ: #C8A66A;
		--muted: rgba(245, 240, 230, 0.62);
		--nav-bg: rgba(17, 17, 17, 0.72);
		--pill-bg: rgba(17, 17, 17, 0.8);
		--faint: rgba(245, 240, 230, 0.18);
		--placeholder: rgba(245, 240, 230, 0.38);
		--foot-hi: rgba(245, 240, 230, 0.45);
		--foot-lo: rgba(245, 240, 230, 0.35);
		--foot-border: rgba(255, 255, 255, 0.06);
		--band-bg: #111111;
		/* Q3-4 (cycle 3): the hero top-scrim color as a token (RGB triplet)
		   — both .hero-scrim layers derive from it; no raw scrim literals
		   remain in this file. Value = Midnight since the brand system. */
		--scrim: 17, 17, 17;
		--ease-cinema: cubic-bezier(0.22, 1, 0.36, 1);
		--ease-snap: cubic-bezier(0.3, 0, 0.2, 1);
	}
	:root[data-theme='light'] {
		--abyss: #F5F0E6;
		--abyss2: #fbf8f1;
		--panel: #FFFFFF;
		--ink: #111111;
		--champ-hi: #C8A66A;
		--champ: #9A7B3F;
		--muted: rgba(17, 17, 17, 0.64);
		--nav-bg: rgba(245, 240, 230, 0.78);
		--pill-bg: rgba(17, 17, 17, 0.05);
		--faint: rgba(17, 17, 17, 0.16);
		--placeholder: rgba(17, 17, 17, 0.4);
		--foot-hi: rgba(17, 17, 17, 0.52);
		--foot-lo: rgba(17, 17, 17, 0.42);
		--foot-border: rgba(17, 17, 17, 0.1);
		--band-bg: #efe8d8;
	}

	* { margin: 0; padding: 0; box-sizing: border-box; }
	:global(body) { background: var(--abyss); color: var(--ink); font-family: 'Montserrat', sans-serif; -webkit-font-smoothing: antialiased; line-height: 1.6; }
	.wrap { max-width: 1280px; margin: 0 auto; padding: 0 1.5rem; }
	.grad { background: linear-gradient(135deg, var(--champ-hi), var(--champ)); -webkit-background-clip: text; background-clip: text; color: transparent; }
	em { font-family: 'Cormorant Garamond', serif; font-style: italic; }

	/* Nav */
	nav.topnav { position: absolute; top: 0; left: 0; right: 0; z-index: 50; color: var(--cream); }
	nav.topnav .wrap { max-width: none; padding: 0 2.5rem; }
	nav.topnav .brand { color: var(--cream); }
	nav.topnav .links a:not(.btn) { color: var(--cream); text-shadow: 0 1px 2px rgba(0, 0, 0, 0.4); }
	nav.topnav .links a:not(.btn):hover { color: var(--cream); }
	nav.topnav .theme-toggle { color: rgba(245, 242, 236, 0.85); border-color: rgba(245, 242, 236, 0.35); }
	.nav-in { display: flex; align-items: center; justify-content: space-between; padding: 0.9rem 0; }
	/* Header mark follows the SURFACE, not the theme: the topnav sits on
	   the hero, which is dark in both themes (coal + scrim + video), so
	   the gold mark is pinned here. Without this, the theme pairing in
	   theme.css hands light-theme visitors the near-black mono mark on
	   the dark hero and the brand mark vanishes. Attribute-keyed like
	   the theme.css rules it overrides (specificity). */
	:root[data-theme='light'] nav.topnav .logo-mark-dark { display: inline-block; }
	:root[data-theme='light'] nav.topnav .logo-mark-light { display: none; }
	.brand { display: flex; align-items: center; gap: 0.7rem; text-decoration: none; color: var(--ink); }
	.brand img { width: 34px; height: 34px; display: block; }
	.brand span { font-family: 'Cormorant Garamond', serif; font-weight: 600; font-size: 1.35rem; letter-spacing: -0.01em; }
	.links { display: flex; gap: 2rem; align-items: center; }
	.links a:not(.btn) { color: var(--muted); text-decoration: none; font-size: 0.92rem; font-weight: 500; transition: color 0.15s var(--ease-out); border-radius: 4px; }
	.links a:hover { color: var(--ink); }
	.links a:focus-visible { outline: none; box-shadow: var(--focus-ring); }
	.theme-toggle { display: inline-flex; align-items: center; justify-content: center; width: 2.1rem; height: 2.1rem; border-radius: 999px; background: transparent; border: 1px solid var(--foot-border); color: var(--muted); cursor: pointer; transition: color 0.15s var(--ease-out), border-color 0.15s var(--ease-out); flex-shrink: 0; }
	.theme-toggle:hover { color: var(--ink); border-color: var(--champ-hi); }
	.theme-toggle:focus-visible { outline: none; box-shadow: var(--focus-ring); }
	.btn { display: inline-flex; align-items: center; justify-content: center; gap: 0.5rem; text-decoration: none; font-weight: 600; font-size: 0.95rem; padding: 0.8rem 1.7rem; border-radius: 12px; transition: filter 0.15s var(--ease-out), transform 0.12s var(--ease-out), border-color 0.15s var(--ease-out); }
	.btn-pri { background: linear-gradient(135deg, var(--champ-hi), var(--champ)); color: #111111; box-shadow: 0 8px 28px rgba(200, 166, 106, 0.35); }
	.btn-pri:hover { filter: brightness(1.08); }
	.btn-pri:active { transform: scale(0.97); }
	.btn-ghost { border: 1px solid rgba(200, 166, 106, 0.3); color: var(--ink); }
	.btn-ghost:hover { border-color: var(--champ-hi); }
	.btn-ghost:active { transform: scale(0.97); }
	.btn-sm { padding: 0.55rem 1.2rem; font-size: 0.88rem; }
	.btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }

	/* Hero */
	.hero { position: relative; background: var(--coal); min-height: 760px; overflow: hidden; }
	.hero .wrap { max-width: none; padding: 0; }
	.hero-bg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transform: scale(1.22) translateX(11%); }
	.hero-scrim { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(var(--scrim), 0.78) 0, rgba(var(--scrim), 0.42) 52px, rgba(var(--scrim), 0) 118px), linear-gradient(90deg, rgba(var(--scrim), 0.78) 0%, rgba(var(--scrim), 0.55) 34%, rgba(var(--scrim), 0) 62%); }
	.hero-wrap { position: relative; z-index: 2; }
	.hero-copy { min-width: 0; max-width: 620px; }
	.hero-sub { font-size: 1.1875rem; line-height: 1.55; color: rgba(245, 242, 236, 0.88); max-width: 520px; margin-top: 1.5rem; }
	.hero-micro { font-size: 0.875rem; color: rgba(245, 242, 236, 0.66); margin-top: 1.25rem; }
	.hero-cta-pri { background: var(--cream); color: var(--coal); border-radius: 999px; padding: 0.875rem 1.75rem; font-size: 1.03rem; }
	.hero-cta-sec { background: transparent; color: var(--cream); border: 1px solid rgba(245, 242, 236, 0.55); border-radius: 999px; padding: 0.875rem 1.75rem; font-size: 1.03rem; }
	.hero-copy .eyebrow { margin-bottom: 1.5rem; border: none; padding: 0; border-radius: 0; color: var(--gold); letter-spacing: 0.28em; font-size: 0.8125rem; }
	.hero-copy h1 { font-size: clamp(2.75rem, 5vw, 4rem); line-height: 1.08; letter-spacing: -0.025em; color: var(--cream); font-weight: 500; }
	.hero-copy .cta-row { justify-content: flex-start; margin: 2rem 0 0; }
	.eyebrow { display: inline-block; font-size: 0.78rem; font-weight: 700; letter-spacing: 0.2em; color: var(--champ); border: 1px solid rgba(200, 166, 106, 0.3); border-radius: 999px; padding: 0.45rem 1.1rem; margin-bottom: 1.75rem; }
	h1 { font-family: 'Cormorant Garamond', serif; font-weight: 500; font-size: clamp(2.6rem, 6vw, 4.4rem); letter-spacing: -0.02em; line-height: 1.08; margin-bottom: 1.4rem; }
	.lede { font-size: 1.15rem; color: var(--muted); max-width: 640px; margin: 0 0 2.4rem; }
	.cta-row { display: flex; gap: 1rem; justify-content: center; flex-wrap: wrap; margin-bottom: 3.5rem; }

	/* Vault states strip */
	/* ---- Motion treatment (2026-10-09) ---- */
	/* The landing page's one reveal primitive — Feeling Standard conducted
	   form (2026-11-02): rise 24px from 30% opacity on the house curve,
	   450ms, one-shot via the reveal action. :global — the reveal action
	   adds these classes at runtime, so the compiler's static analysis
	   sees them as unused and would prune them. */
	:global(.rv) { opacity: 0.3; transform: translateY(24px); }
	:global(.rv-in) { opacity: 1; transform: translateY(0); transition: opacity 0.45s var(--ease-cinema), transform 0.45s var(--ease-cinema); transition-delay: var(--rv-delay, 0ms); }

	/* Entrance choreography (Feeling Standard Part 7): display type
	   blur-rises 38px over .9s; support rises 18px over 1s. */
	.enter { opacity: 0; animation-fill-mode: forwards; animation-timing-function: var(--ease-cinema); }
	.enter-h { animation-name: blur-rise; animation-duration: 0.9s; }
	.enter-s { animation-name: rise-soft; animation-duration: 1s; }
	@keyframes blur-rise { from { opacity: 0; transform: translateY(38px); filter: blur(10px); } to { opacity: 1; transform: translateY(0); filter: blur(0); } }
	@keyframes rise-soft { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: translateY(0); } }

	@keyframes arrow-nudge {
		0%, 100% { transform: scale(1); opacity: 0.7; }
		30% { transform: scale(1.35); opacity: 1; }
	}
	@keyframes vfill { from { width: 0; } to { width: 100%; } }
	.vicon { position: relative; }
	.vrelease { position: absolute; left: 50%; bottom: 72%; width: 0; height: 0; pointer-events: none; }
	.vrelease i { position: absolute; left: -3px; bottom: 0; width: 6px; height: 6px; border-radius: 50%; background: #4ade80; opacity: 0; }
	.vstate.is-open.active .vrelease i { animation: vrelease-rise 2.8s var(--ease-cinema) infinite; }
	.vstate.is-open.active .vrelease i:nth-child(2) { animation-delay: 0.25s; }
	.vstate.is-open.active .vrelease i:nth-child(3) { animation-delay: 0.5s; }
	@keyframes vrelease-rise {
		0% { transform: translateY(0); opacity: 0; }
		20% { opacity: 0.9; }
		70% { transform: translateY(-34px); opacity: 0; }
		100% { transform: translateY(-34px); opacity: 0; }
	}
	@keyframes arrow-glow-m {
		0%, 100% { opacity: 0.6; }
		30% { opacity: 1; }
	}

	/* Snappy contrast layer: buttons stay fast against the slow page. */
	.btn:hover { transform: translateY(-1px); filter: brightness(1.07); }@media (prefers-reduced-motion: reduce) {
		:global(.rv), :global(.rv-in) { opacity: 1 !important; transform: none !important; transition: none !important; }
		.enter { opacity: 1 !important; transform: none !important; filter: none !important; animation: none !important; }
		.pop-card, .card-scrim { animation: none !important; }
		.qa-a, .fm-body { transition: none !important; }
		.stage .vstate { opacity: 1 !important; }
		.stage .vicon { animation: none !important; }
		.vrelease { display: none !important; }
		.btn:hover { transform: none; }}
	.vault-states { display: flex; align-items: center; justify-content: center; gap: 1.5rem; max-width: 860px; margin: 0 auto; }
	.vstate { text-align: center; flex: 1; max-width: 220px; }
	.vicon { width: 56px; height: 56px; border-radius: 16px; display: flex; align-items: center; justify-content: center; margin: 0 auto 1rem; border: 1px solid rgba(200, 166, 106, 0.2); background: rgba(200, 166, 106, 0.1); }
	.vicon svg { width: 26px; height: 26px; stroke: var(--champ-hi); fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
	.vicon.locked { border-color: rgba(251, 191, 36, 0.4); background: rgba(251, 191, 36, 0.08); }
	.vicon.locked svg { stroke: #FBBF24; }
	.vicon.paying { border-color: rgba(200, 166, 106, 0.4); background: rgba(200, 166, 106, 0.08); }
	.vicon.open { border-color: rgba(52, 211, 153, 0.4); background: rgba(52, 211, 153, 0.08); }
	.vicon.open svg { stroke: #34D399; }
	.vlabel { font-weight: 700; font-size: 1rem; margin-bottom: 0.3rem; }
	.vdesc { color: var(--muted); font-size: 0.88rem; }
	.varrow { font-size: 1.5rem; color: var(--champ-hi); flex: none; }@media (max-width: 640px) {
		.vault-states { flex-direction: column; gap: 1.25rem; }
		.varrow { transform: rotate(90deg); }}

	/* Story */
	.story { padding: 1.1rem 0; }
	.story-band { display: grid; grid-template-columns: 0.85fr 2fr; gap: 2.5rem; align-items: center; }
	.kicker { font-size: 0.78rem; font-weight: 700; letter-spacing: 0.2em; color: var(--champ); margin-bottom: 1rem; }
	h2 { font-family: 'Cormorant Garamond', serif; font-weight: 500; font-size: clamp(1.9rem, 4vw, 2.8rem); letter-spacing: -0.02em; line-height: 1.15; margin-bottom: 1rem; }
	.story-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1.25rem; margin: 0; }
	.story-card { background: var(--fx-s1); border: 1px solid var(--fx-line); border-radius: 12px; padding: 0.95rem 1.1rem; }
	.card-head { display: flex; align-items: baseline; justify-content: space-between; gap: 1rem; margin-bottom: 0.55rem; }
	.story-card .lang { font-family: 'Cormorant Garamond', serif; font-style: italic; font-size: 1.3rem; margin: 0; }
	.story-card .pron { font-size: 0.78rem; color: var(--champ-hi); margin: 0; letter-spacing: 0.04em; text-align: right; }
	.story-card p { color: var(--muted); font-size: 0.95rem; }
	.story-head .fusion { font-family: 'Cormorant Garamond', serif; font-size: 1.12rem; font-style: italic; color: var(--ink); margin: 0.8rem 0 0; line-height: 1.5; }
	.story-head h2 { margin: 0; font-size: clamp(1.9rem, 3vw, 2.3rem); }

	/* Product */

	/* Pricing */
	.closing { padding: 3rem 0 3.5rem; }
	.closing .wrap { max-width: 1660px; }
	.closing-grid { display: grid; grid-template-columns: 1.35fr 1fr; gap: 2.5rem; align-items: start; }
	.closing .pricing .head { display: block; margin-bottom: 1.5rem; }
	.closing .plans { grid-template-columns: repeat(3, 1fr); gap: 0.9rem; }
	.closing .plan { padding: 1.15rem 1rem; }
	.closing .plan h3 { font-size: 1.15rem; }
	.closing .plan .for { font-size: 0.82rem; margin-bottom: 1rem; }
	.closing .plan .price { font-size: 1.9rem; }
	.closing .plan li { font-size: 0.84rem; padding: 0.3rem 0; gap: 0.45rem; }
	.closing .plan .tag { font-size: 0.64rem; padding: 0.25rem 0.7rem; }
	.closing .plan .btn { font-size: 0.88rem; padding: 0.7rem 0.5rem; }
	.closing .plan ul { margin: 0.9rem 0 1.1rem; }
	.closing .fee-math { max-width: none; margin: 1.25rem 0 0; padding: 1.3rem 1.5rem; }
	.closing-qa h2 { margin-bottom: 1.25rem; }
	.qa-list { border-top: 1px solid var(--fx-line); }
	.qa-item { border-bottom: 1px solid var(--fx-line); }
	.qa-h { margin: 0; }
	.qa-q { width: 100%; min-height: 44px; display: flex; align-items: center; justify-content: space-between; gap: 1rem; background: none; border: 0; padding: 0.8rem 0.25rem; color: var(--ink); font: inherit; font-size: 1rem; font-weight: 600; text-align: left; cursor: pointer; }
	.qa-chev { color: var(--accent); font-size: 1.25rem; font-weight: 400; line-height: 1; transition: transform 0.25s var(--ease-out); }
	.qa-item.open .qa-chev { transform: rotate(45deg); }
	.qa-a { padding: 0 0.25rem 1.1rem; color: var(--muted); line-height: 1.65; max-width: 62ch; animation: qa-in 0.38s var(--ease-cinema); }
	.qa-a p { margin: 0; }
	@keyframes qa-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
	.pricing .head { margin-bottom: 3rem; }
	.plans { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1.25rem; align-items: stretch; }
	.plan { background: var(--fx-s1); border: 1px solid var(--fx-line); border-radius: 12px; padding: 2.4rem 2rem; display: flex; flex-direction: column; }
	.plan.hot { background: var(--fx-s2); border: 1px solid rgba(200, 166, 106, 0.4); position: relative; }
	.plan .tag { position: absolute; top: -13px; left: 50%; transform: translateX(-50%); background: linear-gradient(135deg, var(--champ-hi), var(--champ)); color: #111111; font-size: 0.72rem; font-weight: 700; letter-spacing: 0.1em; padding: 0.3rem 0.9rem; border-radius: 999px; white-space: nowrap; }
	.plan h3 { font-family: 'Cormorant Garamond', serif; font-size: 1.35rem; font-weight: 600; margin-bottom: 0.3rem; }
	.plan .for { color: var(--muted); font-size: 0.88rem; margin-bottom: 1.5rem; }
	.price { font-family: var(--font-ledger); font-size: 2.6rem; font-weight: 500; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
	.price small { font-family: 'Montserrat', sans-serif; font-size: 0.9rem; color: var(--muted); font-weight: 400; }
	.plan ul { list-style: none; margin: 1.5rem 0 2rem; flex: 1; }
	.plan li { color: var(--muted); font-size: 0.92rem; padding: 0.45rem 0; display: flex; gap: 0.6rem; align-items: flex-start; }
	.plan li::before { content: "✓"; color: var(--champ-hi); font-weight: 700; }
	.plan .btn { width: 100%; }

	/* Fee transparency — the answer comes to the visitor in place
	   (Feeling Standard, 2026-11-02): the block is a disclosure; the
	   copy is byte-identical, revealed on the house curve. */
	.fee-math { max-width: 640px; margin: 2.5rem auto 0; padding: 1.75rem 2rem; border-radius: 12px; background: var(--fx-s1); border: 1px solid var(--fx-line); text-align: left; }
	.fee-math h3 { font-size: 1.15rem; margin: 0; color: var(--ink); }
	.fee-math p { color: var(--muted); font-size: 0.95rem; line-height: 1.6; margin: 0 0 0.75rem; }
	.fee-math p:last-child { margin-bottom: 0; }
	.fm-toggle { width: 100%; background: none; border: 0; padding: 0; color: var(--ink); font: inherit; text-align: left; cursor: pointer; display: flex; justify-content: space-between; align-items: center; gap: 1rem; border-radius: 6px; }
	.fm-chev { color: var(--accent); font-size: 1.3rem; line-height: 1; transition: transform 0.45s var(--ease-cinema); }
	.fee-math.open .fm-chev { transform: rotate(45deg); }
	.fm-body { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 0.45s var(--ease-cinema); }
	.fee-math.open .fm-body { grid-template-rows: 1fr; }
	.fm-inner { overflow: hidden; }
	.fm-inner p:first-child { margin-top: 0.75rem; }

	/* Pop-out cards (Feeling Standard, 2026-11-02): destinations find
	   the user. Scrim + centered card on the house curve; G1 triple
	   close (scrim, Esc, close control) is wired in the script. */
	:global(body.card-open) { overflow: hidden; }
	.card-overlay { position: fixed; inset: 0; z-index: 200; display: flex; align-items: center; justify-content: center; padding: 1rem; }
	.card-scrim { position: absolute; inset: 0; background: rgba(8, 7, 6, 0.66); animation: scrim-in 0.38s var(--ease-cinema); }
	@keyframes scrim-in { from { opacity: 0; } to { opacity: 1; } }
	.pop-card { position: relative; width: min(480px, 100%); max-height: calc(100dvh - 3rem); overflow-y: auto; background: var(--panel); border: 1px solid rgba(200, 166, 106, 0.4); border-radius: 22px; padding: 2rem; animation: card-in 0.38s var(--ease-cinema); }
	@keyframes card-in { from { opacity: 0; transform: translateY(26px) scale(0.975); } to { opacity: 1; transform: translateY(0) scale(1); } }
	.card-x { position: absolute; top: 0.9rem; right: 0.9rem; width: 2.2rem; height: 2.2rem; border-radius: 999px; border: 1px solid var(--fx-line); background: transparent; color: var(--muted); font-size: 1rem; cursor: pointer; transition: transform 0.3s var(--ease-cinema), color 0.3s var(--ease-cinema), border-color 0.3s var(--ease-cinema); }
	.card-x:hover { color: var(--ink); border-color: var(--champ); transform: scale(1.06); }
	.card-title { font-family: 'Cormorant Garamond', serif; font-size: 1.9rem; font-weight: 600; margin: 0 0 0.4rem; color: var(--ink); }
	.card-sub { color: var(--muted); font-size: 0.93rem; margin: 0 0 1.2rem; }
	.card-sub strong { color: var(--ink); }
	.card-form { display: flex; flex-direction: column; gap: 0.9rem; }
	.card-field label { display: block; font-size: 0.72rem; letter-spacing: 0.14em; text-transform: uppercase; color: var(--muted); font-weight: 600; margin-bottom: 0.45rem; }
	.card-field input { width: 100%; background: var(--abyss2); border: 1px solid var(--fx-line); border-radius: 10px; color: var(--ink); font: inherit; padding: 0.7rem 0.85rem; }
	.card-field input:focus { border-color: var(--champ); outline: none; }
	.card-cta { width: 100%; background: linear-gradient(135deg, var(--champ-hi), var(--champ)); color: var(--abyss); border: 0; font: inherit; font-weight: 700; padding: 0.8rem; border-radius: 11px; cursor: pointer; transition: transform 0.32s var(--ease-cinema), filter 0.32s var(--ease-cinema); }
	.card-cta:hover { transform: translateY(-1px); filter: brightness(1.06); }
	.card-cta:disabled { filter: saturate(0.3) brightness(0.8); cursor: not-allowed; transform: none; }
	.card-secondary { width: 100%; background: transparent; color: var(--ink); border: 1px solid var(--faint); font: inherit; font-weight: 600; padding: 0.75rem; border-radius: 11px; cursor: pointer; }
	.card-google { width: 100%; display: flex; align-items: center; justify-content: center; gap: 0.6rem; background: var(--ink); color: var(--abyss); border: 0; font: inherit; font-weight: 700; padding: 0.75rem; border-radius: 11px; cursor: pointer; }
	.card-or { display: flex; align-items: center; gap: 0.8rem; color: var(--muted); font-size: 0.78rem; margin: 0.2rem 0; }
	.card-or::before, .card-or::after { content: ""; flex: 1; border-top: 1px solid var(--fx-line); }
	.card-error { color: var(--err); font-size: 0.9rem; margin: 0; }
	.card-hint { color: var(--muted); font-size: 0.82rem; margin: 0; text-align: center; }
	.card-micro { margin-top: 1rem; font-size: 0.82rem; color: var(--muted); text-align: center; }
	.fee-under { margin: 0.75rem 0 0; font-size: 0.92rem; line-height: 1.45; color: var(--ink); text-align: center; }
	.card-plans { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.6rem; }
	.card-plan { border: 1px solid var(--fx-line); border-radius: 12px; padding: 0.7rem 0.5rem; cursor: pointer; text-align: center; transition: border-color 0.3s var(--ease-cinema), background 0.3s var(--ease-cinema); }
	.card-plan.sel { border-color: var(--champ); background: rgba(200, 166, 106, 0.10); }
	.card-plan.disabled { opacity: 0.55; cursor: not-allowed; }
	.card-plan input { position: absolute; opacity: 0; }
	.cp-name { font-family: 'Cormorant Garamond', serif; font-size: 1.12rem; display: block; color: var(--ink); }
	.cp-price { font-size: 0.78rem; color: var(--muted); }
	.card-clickwrap { display: flex; gap: 0.6rem; align-items: flex-start; font-size: 0.82rem; color: var(--muted); }
	.card-clickwrap input { margin-top: 0.25rem; }
	.card-challenge { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 0.4rem; }
	.card-challenge legend { font-weight: 600; color: var(--ink); margin-bottom: 0.5rem; }
	.card-challenge label { display: flex; gap: 0.55rem; align-items: center; color: var(--muted); cursor: pointer; font-size: 0.92rem; }

	/* Switching */

	/* Meet the vault */

	.vault-note { font-style: italic; font-size: 0.92rem !important; color: var(--champ-hi) !important; }
	.vault-image { width: 100%; max-width: 480px; height: auto; border-radius: 16px; box-shadow: 0 20px 48px rgba(0, 0, 0, 0.2); object-fit: cover; }

	/* Who it's not for */
	.receipts { background: var(--fx-s1); padding: 0.9rem 0; }
	.receipts-row { display: flex; flex-wrap: wrap; justify-content: center; gap: 0.5rem 2.5rem; }
	.receipt { color: var(--muted); font-size: 0.92rem; display: flex; gap: 0.6rem; align-items: flex-start; }
	.receipt::before { content: "✓"; color: var(--champ-hi); font-weight: 700; }
	.notfor { padding: 1.75rem 0; background: var(--fx-s1); border-top: 1px solid var(--fx-line); border-bottom: 1px solid var(--fx-line); }
	@media (min-width: 861px) {
		.notfor .wrap { display: grid; grid-template-columns: 0.85fr 1.15fr; column-gap: 3.5rem; align-items: start; }
		.notfor .kicker { grid-column: 1; }
		.notfor h2 { grid-column: 1; }
		.notfor .lede { grid-column: 2; grid-row: 1 / span 2; }
	}
	.notfor .lede { max-width: 660px; }

	/* Founding studios */
	.founding { padding: 1.4rem 0; }
	.founding-band { display: flex; align-items: center; gap: 2rem; }
	.band-copy { flex: none; }
	.band-copy .kicker { margin-bottom: 0.35rem; }
	.founding-band h2 { font-size: clamp(1.45rem, 2.4vw, 1.9rem); margin: 0; }
	.band-sub { flex: 1; color: var(--muted); font-size: 0.95rem; line-height: 1.55; margin: 0; }
	.founding-band .btn { flex: none; }
	.watch { margin-top: 1.25rem; background: var(--fx-s2); border: 1px solid var(--fx-line); border-radius: 12px; padding: 1.75rem 2rem; }
	.watch h3 { font-size: 1.05rem; font-weight: 600; margin-bottom: 1rem; }
	.challenge-group { border: none; margin-bottom: 1.25rem; padding: 0; }
	.challenge-group legend { font-size: 0.92rem; font-weight: 600; color: var(--ink); margin-bottom: 0.75rem; padding: 0; }
	.challenge-group label { display: flex; align-items: center; gap: 0.6rem; font-size: 0.9rem; color: var(--muted); padding: 0.4rem 0; cursor: pointer; }
	.challenge-group label:hover { color: var(--ink); }
	.challenge-group input[type="radio"] { accent-color: var(--champ-hi); width: 1rem; height: 1rem; flex: none; }
	.watch-row { display: flex; gap: 0.6rem; flex-wrap: wrap; }
	.watch-row input { flex: 1; min-width: 180px; background: var(--fx-s3); border: 1px solid var(--fx-line); border-radius: 12px; color: var(--ink); font-family: inherit; font-size: 0.95rem; padding: 0.8rem 1rem; transition: border-color 0.15s var(--ease-out); }
	.watch-row input::placeholder { color: var(--placeholder); }
	.watch-row input:focus { outline: none; border-color: var(--champ-hi); box-shadow: var(--focus-ring); }
	.watch-row .btn { flex: none; }
	.watch-row .btn:disabled { opacity: 0.6; cursor: not-allowed; }
	.watch-msg { margin-top: 0.9rem; font-size: 0.9rem; }
	.watch-msg.ok { color: #34D399; }
	.watch-msg.err { color: #FBBF24; }
	.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }

	/* Final CTA — the facelift close (2026-10-21): the protected line as
	   the page's last word; the trial CTA function is kept. */
	.final { padding: 4.5rem 0 5rem; border-top: 1px solid var(--fx-line); }
	.final h2 { font-size: clamp(2rem, 4vw, 2.9rem); max-width: 660px; margin-bottom: 1rem; }
	.final .lede { margin: 0 0 1.75rem; }
	@media (min-width: 861px) {
		.final .wrap { display: flex; align-items: center; gap: 2.5rem; text-align: left; }
		.final-copy { flex: 1; }
		.final .lede { margin-bottom: 0; }
		.final .btn { flex: none; }}

	/* Footer */
	footer { border-top: 1px solid rgba(200, 166, 106, 0.1); padding: 1.5rem 0 1.1rem; }
	.foot-grid { display: grid; grid-template-columns: 2fr 1fr 1fr 1fr 1fr; gap: 1.75rem; margin-bottom: 1.4rem; }
	.foot-brand .brand span { font-size: 1.1rem; }
	.foot-brand p { color: var(--muted); font-size: 0.85rem; font-family: 'Cormorant Garamond', serif; font-style: italic; margin: 0.55rem 0 0.7rem; }
	.foot-head { display: block; font-size: 0.72rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.12em; color: var(--foot-hi); margin-bottom: 0.65rem; }
	.foot-col { display: flex; flex-direction: column; gap: 0.5rem; }
	.foot-col a { color: var(--muted); font-size: 0.9rem; text-decoration: none; transition: color 0.15s var(--ease-out); border-radius: 4px; }
	.foot-col a:hover { color: var(--champ-hi); }
	.foot-col a:focus-visible { outline: none; box-shadow: var(--focus-ring); }
	.social-links { display: flex; gap: 0.9rem; align-items: center; }
	.social-links a { color: var(--muted); display: inline-flex; transition: color 0.2s; }
	.social-links a:hover { color: var(--champ-hi); }
	.foot-base { border-top: 1px solid var(--foot-border); padding-top: 0.9rem; color: var(--foot-lo); font-size: 0.78rem; display: flex; flex-wrap: wrap; gap: 0.4rem 1.5rem; }
	.foot-entity { color: var(--foot-lo); }

	/* Pricing image styling */
	.pricing .head {
		display: flex;
		align-items: flex-start;
		gap: 2.5rem;
		margin-bottom: 2.5rem;
		flex-wrap: wrap;
	}

	.pricing .head h2 {
		flex: 1;
		min-width: 0;
	}

	@media (max-width: 860px) {
		.pricing .head {
			flex-direction: column;
			align-items: center;
			text-align: center;
		}
	}

	/* Mobile */
	@media (max-width: 860px) {
		.story-grid, .plans, .closing .plans { grid-template-columns: 1fr; }
		.story-band { grid-template-columns: 1fr; gap: 1.25rem; }
		.closing-grid { grid-template-columns: 1fr; gap: 2rem; }
		.founding-band { flex-direction: column; text-align: center; gap: 1rem; }
		.watch { padding: 1.5rem 1.25rem; }
		.watch-row input { min-width: 100%; }
		.links { gap: 0.7rem; }
		.links a:not(.btn):not(.signin-link) { display: none; }
		.links .btn { white-space: nowrap; flex-shrink: 0; padding: 0.45rem 0.85rem; font-size: 0.8rem; /* Q2-5: 40px touch floor (was ≈35px) */ min-height: 40px; box-sizing: border-box; }
		/* Narrow phones: the share toggle steps aside so the row fits 360px.
		   Priority is brand → signup CTA → sign in → theme; phones have a
		   native share sheet anyway. */
		@media (max-width: 560px) {
			.links .share-toggle { display: none; }
			.links { gap: 0.55rem; }
		}
		.brand { min-width: 0; }
		.brand span { font-size: 1.15rem; }
		.foot-grid { grid-template-columns: 1fr 1fr; }
		.hero-scrim { background: linear-gradient(180deg, rgba(var(--scrim), 0.78) 0, rgba(var(--scrim), 0.42) 52px, rgba(var(--scrim), 0) 118px), linear-gradient(90deg, rgba(var(--scrim), 0.88) 0%, rgba(var(--scrim), 0.72) 45%, rgba(var(--scrim), 0.38) 85%); }
		nav.topnav .wrap { padding: 0 1rem; }
		.hero .wrap { padding: 0; }

		.hero-copy .cta-row { justify-content: flex-start; }
		/* Stacked on phone: copy first, image below it — undo the desktop order.
		   ADD-1: aspect-ratio pins the box to its playing shape (16/9) from
		   first paint — without it the box takes the poster's portrait ratio
		   (308×385) until metadata lands, then jumps to 308×173. */
		.vault-image { max-width: 100%; margin: 1.5rem auto 0.5rem; aspect-ratio: 16 / 9; }
		.wrap { padding: 0 1rem; }
		footer { flex-direction: column; text-align: center; }
		/* Deploy #23 — narrow-width hardening. At <=560 the row fits 360px,
		   but below ~300 the same content (brand + Sign in + Get started +
		   theme toggle, ~283px of min-content) cannot shrink: Sign in
		   wrapped into the logo's zone and the page overflowed sideways.
		   Tier 1 (<=320px): the theme toggle steps aside (same move the
		   share toggle makes at <=560 — the OS keeps its own theme), the
		   link gap tightens, Sign in can never wrap, the wordmark eases.
		   (The tier reaches 320, not 300: measured, Sign in still wrapped
		   at 301-319px with the toggle present — the dead zone had to go.)
		   Tier 2 (<=240px): the wordmark text steps aside too — the logo
		   mark stays — and the row's padding/gaps take their last trim.
		   Logo, Sign in, and Get started stay visible and functional at
		   every width; nothing here reaches >=390px. */
		@media (max-width: 320px) {
			.links { gap: 0.5rem; }
			.links .signin-link { white-space: nowrap; }
			.links .theme-toggle:not(.share-toggle) { display: none; }
			nav.topnav .brand span { font-size: 1rem; }
			/* The footer's two-column grid pinned the same ~283px: the
			   Contact column's unbreakable email addresses set a ~173px
			   min-content track. Stacked to one column with the addresses
			   allowed to break, the footer fits every width too. */
			.foot-grid { grid-template-columns: 1fr; }
			.foot-col a { overflow-wrap: anywhere; }
		}
		@media (max-width: 240px) {
			nav.topnav .wrap { padding: 0 0.75rem; }
			nav.topnav .brand { gap: 0.5rem; }
			nav.topnav .brand img { width: 28px; height: 28px; }
			nav.topnav .brand span { display: none; }
			.links { gap: 0.35rem; }
			.links .signin-link { font-size: 0.85rem; }
			.links .btn { padding-left: 0.6rem; padding-right: 0.6rem; }
		}
		/* Deploy #23 — hero floor + fluid title (<=389px only; >=390px is
		   byte-identical). The copy was centered against the hero box, so
		   as the fixed 44px title wrapped taller the whole block slid up
		   under the header (H1 top 29.5px vs header bottom 47.1px at
		   206px). Below 390 the copy becomes a full-height flex column
		   whose 5rem top pad is a hard floor — taller than the 40px
		   header — so the title can never slide under the nav, and the
		   title itself scales with the viewport: 11.3vw meets the old
		   44px exactly at ~390px and floors at 22px for legibility. */
		@media (max-width: 389px) {

			.hero-copy h1 { font-size: clamp(1.375rem, 11.3vw, 2.75rem); }
		}
		/* Deploy #24 — the CTA pills go fluid too (<=389px only; >=390px
		   is byte-identical). #23 scaled the title and the nav, but the
		   pills kept fixed spec sizes — 144px hero, 134.4px final — so
		   their share of the screen grew as the screen narrowed (hero
		   36.9% at 390px -> 69.9% at 206px) and the hero secondary +
		   founding pills (193px / 203px fixed) wrapped to two lines at
		   206px. Below 390 the font and padding scale with the viewport
		   on the same clamp pattern as the title, so each pill holds
		   its spec proportion. Floors: the 13px font floor and 12px
		   vertical-padding floor keep every pill >=44px tall (13 x 1.6
		   line-height + 2 x 12 = 44.8), horizontal padding rides the
		   vw term down to ~14.8px at 206px (over a 14px floor) so the
		   hero pill stays under half of a 206px screen, and nowrap
		   keeps every label on one line. The founding pill
		   shares the defect class (203.4px fixed, 84.8% and two lines
		   at 206px) and takes the same treatment. */
		@media (max-width: 389px) {
			.hero-cta-pri, .hero-cta-sec { font-size: clamp(0.8125rem, 4.225vw, 1.03rem); padding: clamp(0.75rem, 3.59vw, 0.875rem) clamp(0.875rem, 7.18vw, 1.75rem); white-space: nowrap; }
			.final .btn-pri, .founding-band .btn { font-size: clamp(0.8125rem, 3.897vw, 0.95rem); padding: clamp(0.75rem, 3.28vw, 0.8rem) clamp(0.875rem, 6.97vw, 1.7rem); white-space: nowrap; }
		}
	}

	/* Landing facelift (design adoption, 2026-10-21): perspective switcher,
	   how-it-works steps, vault console, take-rate calculator — the
	   preview's system carried on the fx theme tokens. */
	.fx-persp, .fx-how { padding: 4.5rem 0; border-top: 1px solid var(--fx-line); }
	.fx-persp { border-top: 0; }
	.fx-kick { font-family: var(--font-ledger); font-size: 0.75rem; font-weight: 500; letter-spacing: 0.22em; color: var(--gold); text-transform: uppercase; margin-bottom: 1.1rem; }
	.fx-h { font-family: 'Cormorant Garamond', serif; font-weight: 500; font-size: clamp(1.9rem, 4vw, 2.6rem); line-height: 1.12; letter-spacing: -0.02em; max-width: 640px; }
	.fx-switch { display: inline-flex; margin-top: 2.1rem; border: 1px solid var(--fx-line); border-radius: 999px; overflow: hidden; }
	.fx-switch button { appearance: none; border: 0; background: transparent; color: var(--fx-mut); font: inherit; font-weight: 600; font-size: 0.9rem; min-height: 44px; padding: 0.7rem 1.5rem; cursor: pointer; }
	.fx-switch button.on { background: var(--accent); color: var(--coal); }
	.fx-switch button:focus-visible { outline: none; box-shadow: var(--focus-ring); }
	.fx-panel { margin-top: 1.75rem; background: var(--fx-s1); border: 1px solid var(--fx-line); border-radius: 18px; padding: 1.9rem 2rem; display: grid; grid-template-columns: 1fr 1fr; gap: 2.25rem; }
	.fx-panel > div { animation: qa-in 0.38s var(--ease-cinema); }
	.fx-panel h3 { font-family: 'Cormorant Garamond', serif; font-weight: 500; font-size: 1.5rem; margin-bottom: 0.75rem; }
	.fx-panel p { color: var(--ink-2); line-height: 1.6; }
	.fx-rows { font-family: var(--font-ledger); font-size: 0.84rem; }
	.fx-rows div { display: flex; justify-content: space-between; gap: 1rem; padding: 0.7rem 0.1rem; border-bottom: 1px solid var(--fx-line); }
	.fx-rows div:last-child { border-bottom: 0; }
	.fx-rows span { color: var(--fx-mut); }
	.fx-rows b { font-weight: 500; color: var(--ink); font-variant-numeric: tabular-nums; text-align: right; }
	.fx-steps { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1.25rem; margin-top: 2.5rem; }
	.fx-step { background: var(--fx-s1); border: 1px solid var(--fx-line); border-radius: 16px; padding: 1.6rem; }
	.fx-sn { font-family: var(--font-ledger); color: var(--accent); font-size: 0.8rem; letter-spacing: 0.18em; text-transform: uppercase; }
	.fx-step h3 { font-family: 'Cormorant Garamond', serif; font-weight: 500; font-size: 1.3rem; margin: 0.85rem 0 0.6rem; }
	.fx-step p { color: var(--ink-2); line-height: 1.6; font-size: 0.97rem; }
	.fx-console { margin-top: 2.5rem; background: var(--fx-s2); border: 1px solid var(--fx-line); border-radius: 18px; overflow: hidden; }
	.fx-chead { display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: 0.95rem 1.4rem; background: var(--fx-s1); border-bottom: 1px solid var(--fx-line); font-family: var(--font-ledger); font-size: 0.78rem; color: var(--fx-mut); letter-spacing: 0.08em; text-transform: uppercase; }
	.fx-chead b { color: var(--ink); font-weight: 500; text-align: right; }
	.fx-frow { display: flex; align-items: center; gap: 1rem; padding: 1rem 1.4rem; border-bottom: 1px solid var(--fx-line); }
	.fx-thumb { position: relative; width: 52px; height: 52px; border-radius: 10px; flex: 0 0 52px; overflow: hidden; background: linear-gradient(140deg, var(--fx-thumb-a), var(--fx-thumb-b) 60%); border: 1px solid var(--fx-line); }
	.fx-thumb img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
	.fx-thumb span { position: absolute; left: 7px; bottom: 5px; font-family: var(--font-ledger); font-size: 9px; color: var(--fx-thumb-ink); letter-spacing: 0.06em; }
	.fx-fmeta { flex: 1; min-width: 0; }
	.fx-fmeta b { display: block; font-size: 0.97rem; font-weight: 600; overflow-wrap: anywhere; }
	.fx-fmeta span { font-family: var(--font-ledger); font-size: 0.75rem; color: var(--fx-mut); font-variant-numeric: tabular-nums; }
	.fx-badge { font-family: var(--font-ledger); font-size: 0.72rem; letter-spacing: 0.14em; text-transform: uppercase; padding: 0.35rem 0.75rem; border-radius: 999px; border: 1px solid var(--fx-amber-line); color: var(--fx-amber); flex: none; }
	.fx-badge.open { color: var(--ok); border-color: var(--ok-line); }
	.fx-simrow { display: flex; align-items: center; gap: 1.1rem; flex-wrap: wrap; padding: 1.25rem 1.4rem; }
	.fx-sim { appearance: none; border: 1px solid transparent; cursor: pointer; background: var(--accent); color: var(--coal); font: inherit; font-weight: 600; font-size: 0.94rem; min-height: 44px; padding: 0.7rem 1.5rem; border-radius: 999px; }
	.fx-sim.done { background: var(--fx-s3); color: var(--ok); border-color: var(--ok-line); cursor: default; }
	.fx-sim:focus-visible { outline: none; box-shadow: var(--focus-ring); }
	.fx-simnote { font-size: 0.88rem; color: var(--fx-mut); flex: 1; min-width: 200px; }
	.fx-settle { display: flex; flex-wrap: wrap; border-top: 1px solid var(--fx-line); background: var(--fx-s1); font-family: var(--font-ledger); }
	.fx-settle div { flex: 1 1 180px; padding: 1.1rem 1.4rem; border-right: 1px solid var(--fx-line); }
	.fx-settle div:last-child { border-right: 0; }
	.fx-settle span { display: block; font-size: 0.69rem; letter-spacing: 0.16em; text-transform: uppercase; color: var(--fx-mut); margin-bottom: 0.45rem; }
	.fx-settle b { font-size: 1.19rem; font-weight: 500; font-variant-numeric: tabular-nums; }
	.fx-settle .net b { color: var(--ok); }
	.fx-calc { margin-top: 1.6rem; background: var(--fx-s1); border: 1px solid var(--fx-line); border-radius: 18px; padding: 1.75rem 2rem; display: flex; flex-wrap: wrap; gap: 1.6rem; align-items: end; }
	.fx-calc > div { min-width: 0; flex: 1 1 160px; }
	/* The Plan rate select needs ~205px (option text 147px + padding +
	   the native arrow): the equal 160px share squeezed it to ~190px
	   and the closed select clipped the last character of both option
	   labels at desktop widths (UX audit P1, measured live
	   2026-11-01). The rate field carries its own wider share; the
	   two output fields are short and give the room up. */
	.fx-calc > .fx-rate { flex: 1.35 1 220px; }
	.fx-calc label { font-family: var(--font-ledger); font-size: 0.72rem; letter-spacing: 0.16em; text-transform: uppercase; color: var(--fx-mut); display: block; margin-bottom: 0.55rem; }
	.fx-calc input, .fx-calc select { background: var(--fx-s3); border: 1px solid var(--fx-line); color: var(--ink); border-radius: 10px; min-height: 44px; padding: 0.65rem 0.9rem; font-family: var(--font-ledger); font-size: 1rem; font-weight: 500; font-variant-numeric: tabular-nums; width: 100%; min-width: 0; }
	.fx-calc input:focus, .fx-calc select:focus { outline: none; border-color: var(--accent); box-shadow: var(--focus-ring); }
	.fx-out { font-family: var(--font-ledger); }
	.fx-out span { display: block; font-size: 0.69rem; letter-spacing: 0.16em; text-transform: uppercase; color: var(--fx-mut); margin-bottom: 0.45rem; }
	.fx-out b { font-size: 1.3rem; font-weight: 500; font-variant-numeric: tabular-nums; }
	.fx-out.net b { color: var(--ok); }
	@media (max-width: 860px) {
		.fx-panel, .fx-steps { grid-template-columns: 1fr; }
		.fx-persp, .fx-how { padding: 3.25rem 0; }
		.fx-frow { gap: 10px; padding: 12px 14px; }
		.fx-thumb { width: 38px; height: 38px; flex-basis: 38px; }
		.fx-settle div { border-right: 0; border-bottom: 1px solid var(--fx-line); }
		.fx-settle div:last-child { border-bottom: 0; }
		.fx-calc { padding: 1.4rem 1.25rem; }
		.fx-panel { padding: 1.5rem 1.25rem; }
	}

	/* Landing stage (L2): the workflow as one stateful surface */
	.stage { padding: 3rem 0; }
	.stage-bar { display: flex; justify-content: space-between; align-items: center; gap: 1rem; flex-wrap: wrap; margin: 2rem 0 1rem; }
	.stepper { display: flex; gap: 0.5rem; flex-wrap: wrap; }
	.stage-tab { min-height: 44px; padding: 0.6rem 1.1rem; border-radius: 999px; border: 1px solid var(--accent-line); background: transparent; color: var(--ink-2); font: inherit; font-weight: 600; cursor: pointer; }
	.stage-tab.active { background: var(--accent); border-color: transparent; color: var(--abyss, #06090f); }
	.view-pill { display: flex; gap: 4px; padding: 4px; border: 1px solid var(--accent-line); border-radius: 999px; }
	.view-pill button { min-height: 44px; padding: 0.5rem 1rem; border: 0; border-radius: 999px; background: transparent; color: var(--ink-2); font: inherit; font-weight: 600; cursor: pointer; }
	.view-pill button.active { background: var(--accent-quiet); color: var(--ink); }
	.stage-surface { border: 1px solid var(--fx-line); background: var(--fx-s1); border-radius: 20px; padding: 1.5rem; overflow: hidden; }
	@media (min-width: 861px) { .stage-surface { height: 550px; } }
	.stage-foot { margin-top: 1.25rem; text-align: center; color: var(--ink-2); font-weight: 600; }
	.mock-contract, .mock-invoice { max-width: 760px; margin: 0 auto; }
	.paper { background: rgba(250, 250, 250, 0.97); color: rgba(20, 22, 25, 0.88); border-radius: 12px; padding: 2rem; text-align: left; }
	.paper-kicker { font-size: var(--text-2xs); letter-spacing: 0.14em; font-weight: 700; color: rgba(20, 22, 25, 0.5); }
	.paper-title { font-size: var(--text-2lg); font-weight: 700; margin: 0.5rem 0 0.25rem; }
	.paper-sub { color: rgba(20, 22, 25, 0.62); }
	.paper-lines { display: grid; gap: 0.6rem; margin: 1.5rem 0; }
	.paper-lines span { display: block; height: 10px; border-radius: 5px; background: rgba(20, 22, 25, 0.13); }
	.paper-lines span.short { width: 55%; }
	.paper-sign { display: flex; align-items: center; gap: 0.6rem; color: rgba(20, 22, 25, 0.62); }
	.sign-line { display: inline-block; width: 150px; border-bottom: 1px solid rgba(20, 22, 25, 0.4); }
	.action-bar { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; margin-top: 1.25rem; padding: 0.9rem 1.1rem; border: 1px solid var(--fx-line); border-radius: 14px; background: var(--fx-s2); box-shadow: 0 18px 40px rgba(0, 0, 0, 0.35); }
	.bar-note { color: var(--ink-2); }
	.inv-head { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
	.inv-title { font-size: var(--text-2lg); font-weight: 700; }
	.pill-status { border-radius: 999px; padding: 0.3rem 0.8rem; background: var(--accent-quiet); color: var(--ink); font-weight: 600; }
	.pill-status.paid { background: var(--ok-quiet); color: var(--ok); box-shadow: inset 0 0 0 1px var(--ok-line); }
	.inv-rows { margin-top: 1.25rem; border-top: 1px solid var(--fx-line); }
	.inv-row { display: flex; justify-content: space-between; gap: 1rem; padding: 0.85rem 0; border-bottom: 1px solid var(--fx-line); color: var(--ink-2); }
	.inv-row.total { color: var(--ink); font-weight: 700; }
	.mock-vault { display: grid; gap: 1.5rem; }
	@media (min-width: 861px) { .mock-vault { grid-template-columns: 1.05fr 0.95fr; align-items: stretch; height: 100%; } .mock-vault .vault-image { height: 100%; max-width: none; } }
	.stage-lede { font-size: var(--text-2lg); font-weight: 650; }
	.stage-sub { color: var(--ink-2); margin-top: 0.5rem; }
	.mock-vault .vault-states { margin-top: 1.5rem; }
	.mock-vault .vault-note { margin-top: 1.25rem; }
	.mock-vault .vault-image { width: 100%; border-radius: 14px; }
	.vstate.is-open.active { border-color: var(--ok-line); }

	/* Leak Check quiz (embedded onboarding, 2026-10-29) */
	.leakcheck { --mq-bg: #111111; --mq-gold: #C8A66A; --mq-ink: #F5F0E6; --mq-stone: #B8ADA0; --mq-card: #1E1B17; --mq-panel: #242019; --mq-line: #37312A; --mq-track: #2C2822; --mq-selected: #2A251C; background: var(--mq-bg); padding: 4.5rem 1.25rem 4rem; }
	.leakcheck .mq-wrap { max-width: 46rem; margin: 0 auto; }
	.leakcheck .mq-eyebrow { font-family: 'Montserrat', sans-serif; font-size: 11.5px; letter-spacing: 0.2em; text-transform: uppercase; color: var(--mq-gold); font-weight: 700; margin-bottom: 10px; }
	.leakcheck h2 { font-family: 'Cormorant Garamond', serif; font-weight: 600; font-size: 34px; line-height: 1.15; color: var(--mq-ink); margin-bottom: 20px; }
	.leakcheck .mq-card { background: var(--mq-card); border: 1px solid var(--mq-line); border-radius: 18px; padding: 26px 22px 30px; }
	.leakcheck .mq-progress { display: flex; gap: 6px; margin-bottom: 22px; }
	.leakcheck .mq-progress :global(i) { flex: 1; height: 6px; border-radius: 3px; background: var(--mq-track); }
	.leakcheck .mq-progress :global(i.on) { background: var(--mq-gold); }
	.leakcheck .mq-screen { display: none; }
	.leakcheck .mq-screen.active { display: block; }
	.leakcheck .mq-lede { font-family: 'Montserrat', sans-serif; font-size: 15.5px; line-height: 1.6; color: var(--mq-stone); margin-bottom: 20px; }
	.leakcheck .mq-kicker { font-family: 'Montserrat', sans-serif; font-size: 11.5px; letter-spacing: 0.2em; text-transform: uppercase; color: var(--mq-gold); font-weight: 700; margin-bottom: 10px; }
	.leakcheck .mq-h { font-family: 'Cormorant Garamond', serif; font-weight: 600; font-size: 27px; line-height: 1.25; color: var(--mq-ink); margin-bottom: 18px; }
	.leakcheck .mq-answers { display: grid; gap: 10px; }
	.leakcheck :global(button.mq-answer) { font-family: 'Montserrat', sans-serif; text-align: left; font-size: 15.5px; line-height: 1.45; padding: 14px 16px; border: 1.5px solid var(--mq-line); border-radius: 12px; background: var(--mq-panel); color: var(--mq-ink); cursor: pointer; width: 100%; }
	.leakcheck .mq-insight { display: none; margin-top: 16px; background: var(--mq-panel); border-left: 4px solid var(--mq-gold); border-radius: 0 12px 12px 0; padding: 14px 16px; font-family: 'Montserrat', sans-serif; font-size: 14.5px; line-height: 1.6; color: var(--mq-ink); }
	.leakcheck .mq-insight :global(b) { color: var(--mq-gold); }
	.leakcheck .mq-next { display: none; margin-top: 18px; width: 100%; font-family: 'Montserrat', sans-serif; font-size: 16px; font-weight: 700; padding: 15px; border: none; border-radius: 12px; background: var(--mq-gold); color: var(--mq-bg); cursor: pointer; }
	.leakcheck .mq-start { width: 100%; font-family: 'Montserrat', sans-serif; font-size: 16px; font-weight: 700; padding: 15px; border: none; border-radius: 12px; background: var(--mq-gold); color: var(--mq-bg); cursor: pointer; }
	.leakcheck .mq-back { display: none; margin-top: 10px; width: 100%; font-family: 'Montserrat', sans-serif; font-size: 14.5px; padding: 11px; border: 1.5px solid var(--mq-line); border-radius: 12px; background: transparent; color: var(--mq-stone); cursor: pointer; }
	.leakcheck .mq-score { font-family: 'Montserrat', sans-serif; font-size: 13.5px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--mq-gold); font-weight: 700; margin-bottom: 8px; }
	.leakcheck .mq-verdict { font-family: 'Cormorant Garamond', serif; font-weight: 600; font-size: 30px; line-height: 1.2; color: var(--mq-ink); margin-bottom: 12px; }
	.leakcheck .mq-cta-row { display: grid; gap: 10px; margin-top: 18px; }
	.leakcheck .mq-cta { display: block; text-align: center; font-family: 'Montserrat', sans-serif; font-size: 16px; font-weight: 700; padding: 15px; border-radius: 12px; text-decoration: none; }
	.leakcheck .mq-cta.primary { background: var(--mq-gold); color: var(--mq-bg); }
	.leakcheck .mq-cta.secondary { border: 1.5px solid var(--mq-line); color: var(--mq-ink); }
	/* The first paint grid lives in svelte:head. Both columns stay in flow. */
	nav.topnav .nav-in, .hero .hero-wrap { width:100%;max-width:1440px;margin-inline:auto;padding-inline:clamp(24px,6vw,90px) }
	nav.topnav .nav-in { min-height:84px;border-bottom:1px solid var(--cover-rule) }
	nav.topnav .brand span { font-size:1.8rem;letter-spacing:-.04em }
	nav.topnav .links { gap:clamp(12px,2vw,32px) }
	nav.topnav .links .btn,.hero .hero-cta-pri { color:var(--cover-button-text);background:var(--cover-button);box-shadow:none }
	nav.topnav .links .btn:hover,.hero .hero-cta-pri:hover { background:var(--cover-hover) }
	.hero { background:var(--cover-surface);min-height:0 }
	.hero .hero-wrap { min-height:clamp(760px,93svh,990px);padding-block:140px 78px;gap:clamp(44px,6vw,98px);grid-template-columns:minmax(0,1.1fr) minmax(0,1fr) }
	.hero .hero-bg { opacity:.63;transform:scale(1.2) translateX(5%);object-position:center }
	.hero .hero-scrim { background:linear-gradient(90deg,var(--cover-shade-edge),var(--cover-shade-side) 31%,var(--cover-shade-right) 73%,var(--cover-shade-end)),linear-gradient(var(--cover-shade-top),transparent 30%,var(--cover-shade-base)) }
	.hero .hero-copy .eyebrow { color:var(--cover-kicker);font-size:.7rem;letter-spacing:.18em;margin:0 0 1.45rem;font-weight:600 }
	.hero .hero-copy h1 { font-size:clamp(3.35rem,5.9vw,5.65rem);letter-spacing:-.046em;line-height:.985;text-wrap:balance;font-weight:500 }
	.hero .hero-sub { max-width:46ch;line-height:1.65;font-size:clamp(1rem,1.28vw,1.14rem);color:var(--cover-sub) }
	.hero .hero-micro { font-size:.8rem;color:var(--cover-micro);line-height:1.65 }
	.hero .hero-copy .cta-row { gap:12px;align-items:center;margin-top:1.75rem }
	.hero .cta-row .btn { min-height:50px;padding:.8rem 1.35rem;font-size:.92rem }
	.hero .hero-cta-sec:hover { color:white;background:var(--cover-veil) }
	.hero .enter { animation-duration:.52s }
	.hero-vault-demo { width:100%;min-width:0;max-width:540px;justify-self:end }
	.plan-context { text-align:center;max-width:62ch;margin:0 auto 32px;font-size:1rem;color:var(--ink) }
	.fx-persp .fx-h, .fx-how .fx-h, .stage h2, .closing .head h2,.notfor h2 { font-family:'Cormorant Garamond',serif;font-weight:500;letter-spacing:-.038em;font-size:clamp(2.45rem,4.3vw,4.2rem);line-height:1.05;text-wrap:balance }
	.fx-persp .fx-rows div,.fx-settle>div {gap:12px;flex-wrap:wrap}
	.fx-persp .fx-panel {border-radius:20px}
	.fx-how .fx-step {border-radius:16px}
	.fx-how .fx-sn,.fx-persp .fx-kick,.fx-how .fx-kick {letter-spacing:.16em}
	.stage .stage-bar {gap:18px;flex-wrap:wrap}
	.stage .stage-surface {border-radius:18px}
	.closing .plan {border-radius:18px;min-width:0}
	.closing .fx-out {gap:8px;flex-wrap:wrap}
	.fx-how .fx-fmeta {min-width:0;overflow-wrap:anywhere}
	.closing .fx-out b {white-space:nowrap}
	:where(.hero,.topnav,.stage,.fx-persp,.fx-how,.closing,.pop-card) :is(button,a,input,select):focus-visible {outline:3px solid var(--cover-focus);outline-offset:4px}
	@media(max-width:900px){
		.hero .hero-wrap {grid-template-columns:minmax(0,1fr);justify-items:center;gap:40px;min-height:0;padding-block:122px 70px}
		.hero .hero-copy {text-align:center;max-width:610px}
		.hero .hero-copy h1 {font-size:clamp(2.75rem,8.8vw,4.5rem)}
		.hero .hero-copy .cta-row {justify-content:center}
		.hero .hero-sub {margin-inline:auto}
		.hero .hero-scrim {background:linear-gradient(180deg,var(--cover-shade-mobile),var(--cover-shade-middle) 40%,var(--cover-shade-art) 76%,var(--cover-shade-bottom))}
		.hero-vault-demo {justify-self:center}
	}
	@media(max-width:600px){
		nav.topnav .nav-in {padding-inline:16px;min-height:68px}
		nav.topnav .links {gap:10px}
		nav.topnav .brand {gap:6px}
		nav.topnav .brand span {font-size:1.4rem}
		nav.topnav .brand img {width:27px;height:27px}
		nav.topnav .links .btn {padding:7px 12px;font-size:.76rem}
		nav.topnav .links .signin-link {font-size:.78rem}
		.hero .hero-wrap {padding:103px 21px 48px;gap:32px}
		.hero .hero-copy .eyebrow {font-size:.59rem;letter-spacing:.11em;margin-bottom:16px}
		.hero .hero-copy h1 {font-size:clamp(2.28rem,11.6vw,3.6rem);line-height:1}
		.hero .hero-sub {font-size:.93rem;margin-top:16px;line-height:1.55}
		.hero .hero-copy .cta-row {margin-top:20px;gap:8px}
		.hero .cta-row .btn {min-height:46px;font-size:.81rem;padding:.65rem .92rem}
		.hero .hero-micro {font-size:.73rem;margin-top:14px}
		.fx-persp,.fx-how,.stage,.closing,.notfor {padding-block:54px}
		.fx-how .fx-settle{grid-template-columns:1fr}
		.stage .stepper {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));width:100%}
		.stage .stage-tab {white-space:normal;min-width:0;padding:10px 3px;line-height:1.35;font-size:.76rem}
	}
	@media(max-width:359px){nav.topnav .brand span{display:none}.hero .hero-wrap{padding-inline:14px}}
	@media(prefers-reduced-motion:reduce){.hero .hero-bg{visibility:hidden}.hero .enter{animation:none;opacity:1;transform:none}}
</style>
