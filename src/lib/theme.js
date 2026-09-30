/* Theme state: 'dark' (brand default) or 'light'. The pre-paint script in
   app.html sets documentElement.dataset.theme before first paint; this module
   keeps the Svelte UI in sync and persists the choice. First visit with no
   saved choice follows the OS preference. */
import { writable } from 'svelte/store';

const KEY = 'mise-theme';

export function getTheme() {
    if (typeof document === 'undefined') return 'dark';
    return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export const theme = writable('dark');

export function initTheme() {
    theme.set(getTheme());
}

export function toggleTheme() {
    const next = getTheme() === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try {
        localStorage.setItem(KEY, next);
    } catch {
        /* private mode etc. — theme still applies for the session */
    }
    theme.set(next);
    return next;
}
