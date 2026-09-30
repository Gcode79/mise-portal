<script>
    import '$lib/theme.css';
    import { initTheme } from '$lib/theme.js';
    import { onMount } from 'svelte';
    let { children } = $props();
    onMount(() => initTheme());
</script>

{@render children()}

<style>
    :global(body) {
        margin: 0;
        font-family: 'Inter', -apple-system, sans-serif;
        background: var(--bg);
        color: var(--ink);
        -webkit-font-smoothing: antialiased;
        overflow-x: hidden;
    }
    ::-webkit-scrollbar { width: 10px; height: 10px; }
    ::-webkit-scrollbar-track { background: var(--bg); }
    ::-webkit-scrollbar-thumb { background: var(--border-2); border-radius: 6px; border: 2px solid var(--bg); }
    ::-webkit-scrollbar-thumb:hover { background: var(--ink-4); }
    ::selection { background: var(--brand-color, rgba(255, 255, 255, 0.2)); color: #FFFFFF; }
    .skeleton {
        background: linear-gradient(90deg, var(--surface) 25%, var(--surface-3) 50%, var(--surface) 75%);
        background-size: 400% 100%;
        animation: skeleton-loading 1.5s infinite ease-in-out;
        border-radius: 8px;
    }
    @keyframes skeleton-loading {
        0% { background-position: 100% 50%; }
        100% { background-position: 0 50%; }
    }
</style>
