<script>
    let { children } = $props();
</script>

{@render children()}

<style>
    :global(body) {
        margin: 0;
        font-family: 'Inter', -apple-system, sans-serif;
        background: #0A0A0A;
        color: rgba(255, 255, 255, 0.92);
        -webkit-font-smoothing: antialiased;
        overflow-x: hidden;
    }
    ::-webkit-scrollbar { width: 10px; height: 10px; }
    ::-webkit-scrollbar-track { background: #0A0A0A; }
    ::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.15); border-radius: 6px; border: 2px solid #0A0A0A; }
    ::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.25); }
    ::selection { background: var(--brand-color, rgba(255, 255, 255, 0.2)); color: #FFFFFF; }
    .skeleton {
        background: linear-gradient(90deg, rgba(255,255,255,0.03) 25%, rgba(255,255,255,0.08) 50%, rgba(255,255,255,0.03) 75%);
        background-size: 400% 100%;
        animation: skeleton-loading 1.5s infinite ease-in-out;
        border-radius: 8px;
    }
    @keyframes skeleton-loading {
        0% { background-position: 100% 50%; }
        100% { background-position: 0 50%; }
    }
</style>
