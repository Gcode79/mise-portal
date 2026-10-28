<!-- src/lib/components/PublicHeader.svelte — slim fixed header for public pages
     (login, signup, privacy, terms): brand home-link + theme toggle. -->
<script>
    import { onMount } from 'svelte';
    import { theme, initTheme, toggleTheme } from '$lib/theme.js';

    // Optional white-label face (audit M-5): when a studio's identity was
    // resolved for this page (login wall), the header carries the STUDIO's
    // mark/name instead of Mise's. No props = the default Mise header,
    // unchanged on every other public page.
    /** @type {{ brandName?: string | null, brandLogoUrl?: string | null }} */
    let { brandName = null, brandLogoUrl = null } = $props();

    onMount(() => initTheme());
</script>

<header class="public-header">
    <div class="public-header-in">
        {#if brandName}
            <span class="public-brand">
                {#if brandLogoUrl}<img class="public-brand-logo" src={brandLogoUrl} alt="" width="26" height="26" />{/if}
                <span>{brandName}</span>
            </span>
        {:else}
            <a href="/" class="public-brand" aria-label="Mise home">
                <img class="logo-mark-dark" src="/images/mise-m-mark.svg" alt="" width="26" height="26" /><img class="logo-mark-light" src="/images/mise-m-mark-mono.svg" alt="" width="26" height="26" />
                <span>Mise</span>
            </a>
        {/if}
        <button
            type="button"
            class="theme-toggle"
            onclick={toggleTheme}
            aria-label={$theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
            title="Toggle color theme"
        >
            {#if $theme === 'light'}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
            {:else}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
            {/if}
        </button>
    </div>
</header>

<style>
    .public-header {
        position: fixed;
        inset: 0 0 auto 0;
        z-index: 50;
        background: var(--menu-bg);
        -webkit-backdrop-filter: blur(12px);
        backdrop-filter: blur(12px);
        border-bottom: 1px solid var(--border);
    }
    .public-header-in {
        max-width: 960px;
        margin: 0 auto;
        height: 3.75rem;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0 1.5rem;
    }
    .public-brand-logo { object-fit: contain; border-radius: 6px; }
    .public-brand {
        display: inline-flex;
        align-items: center;
        gap: 0.6rem;
        text-decoration: none;
        color: var(--ink);
        font-weight: 600;
        font-size: var(--text-lg);
        letter-spacing: -0.01em;
    }
    .theme-toggle {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 2rem;
        height: 2rem;
        border-radius: 999px;
        background: transparent;
        border: 1px solid transparent;
        color: var(--ink-3);
        cursor: pointer;
        transition: color 0.15s var(--ease-out), background 0.15s var(--ease-out), border-color 0.15s var(--ease-out);
        flex-shrink: 0;
    }
    .theme-toggle:hover { color: var(--ink); background: var(--surface-2); border-color: var(--border); }
    .theme-toggle:focus-visible { outline: none; box-shadow: var(--focus-ring); }
</style>
