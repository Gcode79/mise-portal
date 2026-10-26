<!-- Shared studio nav: brand identity left, account chip right.
     The chip opens a dropdown (Settings, Billing, Log out) — no raw email
     or naked logout button in the bar. -->
<script>
    import { onMount } from 'svelte';
    import { theme, initTheme, toggleTheme } from '$lib/theme.js';

    let {
        brandName = 'Mise Portal',
        backHref = null,
        backLabel = '',
        extraLinks = [],
        userEmail = '',
        avatarUrl = '',
        isClient = false
    } = $props();

    let menuOpen = $state(false);
    /** @type {HTMLDivElement | null} */
    let wrapEl = $state(null);

    onMount(() => initTheme());

    const initial = $derived(
        (userEmail.trim().charAt(0) || '•').toUpperCase()
    );

    /** @param {MouseEvent} e */
    function toggleMenu(e) {
        e.stopPropagation();
        menuOpen = !menuOpen;
    }

    /** @param {MouseEvent} e */
    function closeOnOutside(e) {
        if (wrapEl && !wrapEl.contains(/** @type {Node} */ (e.target))) menuOpen = false;
    }

    /** @param {KeyboardEvent} e */
    function closeOnEscape(e) {
        if (e.key === 'Escape') menuOpen = false;
    }

    $effect(() => {
        document.addEventListener('click', closeOnOutside);
        document.addEventListener('keydown', closeOnEscape);
        return () => {
            document.removeEventListener('click', closeOnOutside);
            document.removeEventListener('keydown', closeOnEscape);
        };
    });
</script>

<header class="glass-nav">
    <div class="nav-content">
        <div class="nav-left">
            {#if backHref}
                <a href={backHref} class="back-link" aria-label={backLabel}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
                    <span>{backLabel}</span>
                </a>
                <span class="nav-divider" aria-hidden="true"></span>
            {/if}
            <img src="/images/mise-diamond-mark.svg" alt="" class="brand-logo logo-mark-dark" width="28" height="28" /><img src="/images/mise-diamond-mark-mono.svg" alt="" class="brand-logo logo-mark-light" width="28" height="28" />
            <span class="brand-mark">{brandName}</span>
        </div>
        <div class="nav-right">
            {#each extraLinks as l}
                <a href={l.href} class="nav-link">{l.label}</a>
            {/each}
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
            <div class="account-chip-wrap" bind:this={wrapEl}>
                <button
                    type="button"
                    class="account-chip"
                    onclick={toggleMenu}
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    aria-label="Account menu"
                    title={userEmail}
                >
                    <span class="avatar">
                        {#if avatarUrl}
                            <img src={avatarUrl} alt="" class="avatar-img" />
                        {:else}
                            {initial}
                        {/if}
                    </span>
                </button>
                {#if menuOpen}
                    <div class="account-menu" role="menu">
                        <div class="menu-email" title={userEmail}>{userEmail}</div>
                        {#if !isClient}
                            <a href="/settings" role="menuitem" class="menu-item">Settings</a>
                            <a href="/settings#billing" role="menuitem" class="menu-item">Billing</a>
                            <div class="menu-divider" aria-hidden="true"></div>
                        {:else}
                            <a href="/settings/client" role="menuitem" class="menu-item">Settings</a>
                            <div class="menu-divider" aria-hidden="true"></div>
                        {/if}
                        <form method="POST" action="/?/logout" style="margin: 0;">
                            <button type="submit" role="menuitem" class="menu-item menu-logout">Log out</button>
                        </form>
                    </div>
                {/if}
            </div>
        </div>
    </div>
</header>

<style>
    .glass-nav {
        position: sticky; top: 0; z-index: 50;
        background: var(--surface);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border-bottom: 1px solid var(--border);
        padding: 0.875rem 2rem;
    }
    .nav-content { max-width: 1200px; margin: 0 auto; display: flex; justify-content: space-between; align-items: center; }
    .nav-left { display: flex; align-items: center; gap: 0.875rem; min-width: 0; }
    .back-link { display: inline-flex; align-items: center; gap: 0.5rem; color: var(--ink-3); text-decoration: none; font-size: var(--text-md); transition: color 0.2s; white-space: nowrap; }
    .back-link:hover { color: var(--ink); }
    .nav-divider { width: 1px; height: 1.25rem; background: var(--surface-3); }
    .brand-logo { width: 1.75rem; height: 1.75rem; border-radius: 0.375rem; flex-shrink: 0; }
    .brand-mark { font-weight: 600; font-size: var(--text-lg); letter-spacing: -0.01em; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nav-right { display: flex; align-items: center; gap: 1.25rem; }
    .theme-toggle {
        display: inline-flex; align-items: center; justify-content: center;
        width: 2rem; height: 2rem; border-radius: 999px;
        background: transparent; border: 1px solid transparent;
        color: var(--ink-3); cursor: pointer; transition: color 0.15s var(--ease-out), background 0.15s var(--ease-out), border-color 0.15s var(--ease-out); flex-shrink: 0;
    }
    .theme-toggle:hover { color: var(--ink); background: var(--surface-2); border-color: var(--border); }
    .theme-toggle:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .nav-link { color: var(--ink-3); text-decoration: none; font-size: var(--text-md); transition: color 0.2s; }
    .nav-link:hover { color: var(--ink); }

    .account-chip-wrap { position: relative; }
    .account-chip { background: none; border: none; padding: 0; cursor: pointer; border-radius: 999px; }
    .avatar {
        display: inline-flex; align-items: center; justify-content: center;
        width: 2rem; height: 2rem; border-radius: 999px;
        background: linear-gradient(135deg, #3f3f46 0%, #18181b 100%);
        border: 1px solid var(--border);
        color: #fafafa; font-size: var(--text-sm); font-weight: 600;
        transition: border-color 0.15s var(--ease-out), transform 0.12s var(--ease-out);
    }
    :global(html[data-theme='light']) .avatar {
        background: linear-gradient(135deg, #d9e0ea 0%, #aeb9cb 100%);
        color: #141619;
    }
    .account-chip:hover .avatar { border-color: var(--border-2); }
    .account-chip:active .avatar { transform: scale(0.97); }
    .account-chip:focus-visible { outline: none; }
    .account-chip:focus-visible .avatar { box-shadow: var(--focus-ring); }
    .avatar-img {
        width: 100%; height: 100%; border-radius: 999px;
        object-fit: cover; display: block;
    }

    .account-menu {
        position: absolute; right: 0; top: calc(100% + 0.5rem);
        min-width: 13rem;
        background: var(--menu-bg);
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        border: 1px solid var(--border);
        border-radius: 0.75rem;
        padding: 0.375rem;
        box-shadow: var(--shadow-overlay);
        transform-origin: top right;
        animation: menuIn 0.15s var(--ease-out);
    }
    @keyframes menuIn { from { opacity: 0; transform: scale(0.96) translateY(-4px); } to { opacity: 1; transform: none; } }
    .menu-email {
        padding: 0.5rem 0.75rem; font-size: var(--text-xs); color: var(--ink-4);
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        border-bottom: 1px solid var(--border); margin-bottom: 0.25rem;
    }
    .menu-item {
        display: block; width: 100%; text-align: left;
        padding: 0.55rem 0.75rem; border-radius: 0.5rem;
        font-size: var(--text-md); color: var(--ink-2);
        text-decoration: none; background: none; border: none; cursor: pointer;
        transition: background 0.15s var(--ease-out), color 0.15s var(--ease-out);
    }
    .menu-item:hover { background: var(--surface-2); color: var(--ink); }
    .menu-item:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .menu-divider { height: 1px; background: var(--surface-3); margin: 0.25rem 0; }
    .menu-logout { color: var(--ink-3); }
    .menu-logout:hover { color: var(--err); background: var(--err-quiet); }

    @media (max-width: 640px) {
        .glass-nav { padding: 0.75rem 1rem; }
        .nav-left { gap: 0.625rem; }
        .nav-right { gap: 0.75rem; }
        .back-link span { display: none; }
        .nav-divider { display: none; }
    }
</style>
