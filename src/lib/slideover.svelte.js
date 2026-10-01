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

class SlideOverState {
	/** @type {string | null} */
	src = $state(null);
	/** @type {string} */
	title = $state('');
	/** @type {string} */
	subtitle = $state('');

	/**
	 * @param {string} src
	 * @param {{ title?: string, subtitle?: string }} [opts]
	 */
	open(src, { title = '', subtitle = '' } = {}) {
		this.src = src;
		this.title = title;
		this.subtitle = subtitle;
	}

	close() {
		this.src = null;
		this.title = '';
		this.subtitle = '';
	}

	get isOpen() {
		return this.src !== null;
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
