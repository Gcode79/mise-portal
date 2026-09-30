<!-- Shared studio nav: brand identity left, account chip right.
     The chip opens a dropdown (Settings, Billing, Log out) — no raw email
     or naked logout button in the bar. -->
<script>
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
    let wrapEl = $state(null);

    const initial = $derived(
        (userEmail.trim().charAt(0) || '•').toUpperCase()
    );

    function toggleMenu(e) {
        e.stopPropagation();
        menuOpen = !menuOpen;
    }

    function closeOnOutside(e) {
        if (wrapEl && !wrapEl.contains(e.target)) menuOpen = false;
    }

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
            <img src="/images/mise-tunnel-mark-abyss.png" alt="" class="brand-logo" width="28" height="28" />
            <span class="brand-mark">{brandName}</span>
        </div>
        <div class="nav-right">
            {#each extraLinks as l}
                <a href={l.href} class="nav-link">{l.label}</a>
            {/each}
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
        background: rgba(255, 255, 255, 0.03);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        padding: 0.875rem 2rem;
    }
    .nav-content { max-width: 1200px; margin: 0 auto; display: flex; justify-content: space-between; align-items: center; }
    .nav-left { display: flex; align-items: center; gap: 0.875rem; min-width: 0; }
    .back-link { display: inline-flex; align-items: center; gap: 0.5rem; color: rgba(255,255,255,0.55); text-decoration: none; font-size: 0.875rem; transition: color 0.2s; white-space: nowrap; }
    .back-link:hover { color: #fff; }
    .nav-divider { width: 1px; height: 1.25rem; background: rgba(255,255,255,0.12); }
    .brand-logo { width: 1.75rem; height: 1.75rem; border-radius: 0.375rem; flex-shrink: 0; }
    .brand-mark { font-weight: 600; font-size: 1rem; letter-spacing: -0.01em; color: rgba(255,255,255,0.92); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nav-right { display: flex; align-items: center; gap: 1.25rem; }
    .nav-link { color: rgba(255,255,255,0.6); text-decoration: none; font-size: 0.875rem; transition: color 0.2s; }
    .nav-link:hover { color: #fff; }

    .account-chip-wrap { position: relative; }
    .account-chip { background: none; border: none; padding: 0; cursor: pointer; border-radius: 999px; }
    .avatar {
        display: inline-flex; align-items: center; justify-content: center;
        width: 2rem; height: 2rem; border-radius: 999px;
        background: linear-gradient(135deg, #3f3f46 0%, #18181b 100%);
        border: 1px solid rgba(255,255,255,0.16);
        color: rgba(255,255,255,0.92); font-size: 0.8rem; font-weight: 600;
        transition: border-color 0.2s, transform 0.15s;
    }
    .account-chip:hover .avatar { border-color: rgba(255,255,255,0.35); }
    .account-chip:active .avatar { transform: scale(0.94); }
    .avatar-img {
        width: 100%; height: 100%; border-radius: 999px;
        object-fit: cover; display: block;
    }

    .account-menu {
        position: absolute; right: 0; top: calc(100% + 0.5rem);
        min-width: 13rem;
        background: rgba(24, 24, 27, 0.92);
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        border: 1px solid rgba(255,255,255,0.1);
        border-radius: 0.75rem;
        padding: 0.375rem;
        box-shadow: 0 12px 32px rgba(0,0,0,0.45);
    }
    .menu-email {
        padding: 0.5rem 0.75rem; font-size: 0.75rem; color: rgba(255,255,255,0.45);
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        border-bottom: 1px solid rgba(255,255,255,0.08); margin-bottom: 0.25rem;
    }
    .menu-item {
        display: block; width: 100%; text-align: left;
        padding: 0.55rem 0.75rem; border-radius: 0.5rem;
        font-size: 0.875rem; color: rgba(255,255,255,0.85);
        text-decoration: none; background: none; border: none; cursor: pointer;
    }
    .menu-item:hover { background: rgba(255,255,255,0.07); color: #fff; }
    .menu-divider { height: 1px; background: rgba(255,255,255,0.08); margin: 0.25rem 0; }
    .menu-logout { color: rgba(255,255,255,0.65); }
    .menu-logout:hover { color: #fca5a5; }

    @media (max-width: 640px) {
        .glass-nav { padding: 0.75rem 1rem; }
        .nav-left { gap: 0.625rem; }
        .nav-right { gap: 0.75rem; }
        .back-link span { display: none; }
        .nav-divider { display: none; }
    }
</style>
