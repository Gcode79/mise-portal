// src/lib/slideover.svelte.js
//
// Site-wide slide-over: any internal link can open its target in a
// right-docked preview panel (same-origin iframe) instead of navigating
// away, keeping the user's context. One shared implementation — the
// motion, dismissal, and chrome match the client-portal panel that
// proved the pattern. The branchy click decision lives in the pure,
// unit-tested slideover.js; this module owns the Svelte state.
//
// Usage on a link:
//
//   <a href="/dashboard/123" use:slideover={{ title: 'Project overview' }}>…</a>
import { shouldPanelizeClick } from './slideover.js';
import { pushPanelHistory, popPanelHistory } from './slideover.js';

class SlideOverState {
	/** @type {string | null} */
	src = $state(null);
	/** @type {string} */
	title = $state('');
	/** @type {string} */
	subtitle = $state('');
	/** @type {Array<{ url: string, title: string }>} in-panel navigation stack */
	history = $state([]);

	/**
	 * @param {string} src
	 * @param {{ title?: string, subtitle?: string }} [opts]
	 */
	open(src, { title = '', subtitle = '' } = {}) {
		this.src = src;
		this.title = title;
		this.subtitle = subtitle;
		this.history = [{ url: src, title }];
	}

	close() {
		this.src = null;
		this.title = '';
		this.subtitle = '';
		this.history = [];
	}

	get isOpen() {
		return this.src !== null;
	}

	/** The panel chrome follows where the frame actually is, not where it opened. */
	get currentUrl() {
		return this.history.length ? this.history[this.history.length - 1].url : this.src;
	}

	get canGoBack() {
		return this.history.length > 1;
	}

	/**
	 * Called on iframe load with the frame's real location (same-origin).
	 * The component reads contentWindow.location.href / contentDocument.title
	 * in a try/catch and passes them here; a cross-origin frame keeps the
	 * last known entry.
	 * @param {string} url
	 * @param {string} docTitle
	 */
	trackNavigation(url, docTitle) {
		const base = typeof window !== 'undefined' ? window.location.origin : undefined;
		const next = pushPanelHistory(this.history, url, docTitle, base);
		if (next === this.history) return; // initial load, reload, or back-nav: nothing new
		const entryTitle = docTitle || this.title;
		this.history = next.map((entry, i) =>
			i === next.length - 1 ? { url: entry.url, title: entryTitle } : entry
		);
		this.title = entryTitle;
	}

	/** Back arrow: restore the previous entry; the iframe follows via src. */
	goBack() {
		const popped = popPanelHistory(this.history);
		if (!popped) return;
		this.history = popped.stack;
		this.src = popped.current.url;
		this.title = popped.current.title;
		// The src change fires another load event; trackNavigation sees the
		// URL already on top of the stack and ignores it.
	}
}

export const slideOver = new SlideOverState();

/**
 * Svelte action: open this link's href in the slide-over panel.
 * @param {HTMLAnchorElement} node
 * @param {{ title?: string, subtitle?: string }} [options]
 */
export function slideover(node, options = {}) {
	/** @param {MouseEvent} event */
	function onClick(event) {
		if (
			!shouldPanelizeClick(event, {
				href: node.getAttribute('href'),
				hasDownload: node.hasAttribute('download')
			})
		)
			return;
		event.preventDefault();
		slideOver.open(node.getAttribute('href') ?? '', {
			title: options.title ?? node.dataset.slideoverTitle ?? '',
			subtitle: options.subtitle ?? node.dataset.slideoverSubtitle ?? ''
		});
	}
	node.addEventListener('click', onClick);
	return {
		/** @param {{ title?: string, subtitle?: string }} newOptions */
		update(newOptions = {}) {
			options = newOptions;
		},
		destroy() {
			node.removeEventListener('click', onClick);
		}
	};
}
