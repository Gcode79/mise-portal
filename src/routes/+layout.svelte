<script>
    import '$lib/theme.css';
    import { initTheme } from '$lib/theme.js';
    import SlideOver from '$lib/components/SlideOver.svelte';
    import NavProgress from '$lib/components/NavProgress.svelte';
    import { onMount } from 'svelte';
    let { children } = $props();
    onMount(() => initTheme());
</script>

{@render children()}
<NavProgress />
<SlideOver />

<style>
    :global(body) {
        margin: 0;
        font-family: 'Montserrat', -apple-system, sans-serif;
        background: var(--bg);
        color: var(--ink);
        -webkit-font-smoothing: antialiased;
        overflow-x: hidden;
    }
    /* NO LINGERING TEXT LINKS (Joshua, 2026-10-14): no anchor may fall
       back to the UA default blue — every link is a designed element
       and inherits its context's color unless a class says otherwise. */
    :global(a) {
        color: inherit;
        text-decoration: inherit;
    }
    :global(::-webkit-scrollbar) { width: 10px; height: 10px; }
    :global(::-webkit-scrollbar-track) { background: var(--bg); }
    :global(::-webkit-scrollbar-thumb) { background: var(--border-2); border-radius: 6px; border: 2px solid var(--bg); }
    :global(::-webkit-scrollbar-thumb:hover) { background: var(--ink-4); }
    :global(::selection) { background: var(--brand-color, rgba(255, 255, 255, 0.2)); color: #FFFFFF; }
</style>
