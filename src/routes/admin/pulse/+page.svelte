<script>
    let { data } = $props();
    const p = $derived(data.pulse);
    const d = $derived(data.definitions);
    /** @param {number | null} rate @returns {string} */
    const pct = (rate) => (rate === null || rate === undefined ? 'not recorded' : (rate * 100).toFixed(1) + '%');
    /** @param {string | null} iso @returns {string} */
    const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
    /** @param {number | null} hours @returns {string} */
    const dur = (hours) => {
        if (hours === null || hours === undefined) return 'not recorded';
        if (hours < 1) return `${Math.round(hours * 60)} min`;
        if (hours < 72) return `${hours.toFixed(1)} hours`;
        return `${(hours / 24).toFixed(1)} days`;
    };
</script>

<svelte:head>
    <title>Business pulse · Mise Admin</title>
</svelte:head>

<section class="admin-page">
    <p class="back"><a href="/admin">← Observatory</a></p>

    <header class="page-head">
        <div>
            <h1>Business pulse</h1>
            <p class="subtitle">Trials, conversion, and activation — computed only from what is stored, with each metric's definition printed beside it. A metric whose inputs aren't stored reads "not recorded" instead of an estimate.</p>
        </div>
    </header>

    <div class="stats-grid">
        <div class="stat-card">
            <span class="stat-label">Trials in flight</span>
            <span class="stat-value tnum">{p.trialsInFlight.length}</span>
            <span class="stat-sub">{p.trialConversion.trialsStarted} trial{p.trialConversion.trialsStarted === 1 ? '' : 's'} started all time</span>
        </div>
        <div class="stat-card">
            <span class="stat-label">Trial conversion</span>
            <span class="stat-value tnum">{pct(p.trialConversion.rate)}</span>
            <span class="stat-sub">{p.trialConversion.converted} of {p.trialConversion.eligible} fully-windowed trials</span>
        </div>
        <div class="stat-card">
            <span class="stat-label">Day-1 activation</span>
            <span class="stat-value tnum">{pct(p.day1Activation.rate)}</span>
            <span class="stat-sub">{p.day1Activation.activated} of {p.day1Activation.eligible} trials past their first day</span>
        </div>
        <div class="stat-card">
            <span class="stat-label">Signup → first project</span>
            <span class="stat-value tnum">{pct(p.signupToProject.rate)}</span>
            <span class="stat-sub">{p.signupToProject.withProject} of {p.signupToProject.signups} studios</span>
        </div>
        <div class="stat-card">
            <span class="stat-label">Time to first project</span>
            <span class="stat-value tnum">{dur(p.timeToFirstProject.medianHours)}</span>
            <span class="stat-sub">median across {p.timeToFirstProject.count} studios · mean {dur(p.timeToFirstProject.meanHours)}</span>
        </div>
    </div>

    <h3 class="table-title">Trials in flight</h3>
    <p class="def">{d.trialsInFlight}</p>
    {#if p.trialsInFlight.length === 0}
        <p class="empty-note">No trials are running right now.</p>
    {:else}
        <div class="table-wrap">
            <table class="money-table">
                <thead>
                    <tr>
                        <th>Studio</th>
                        <th>Trial ends</th>
                        <th class="num">Days left</th>
                    </tr>
                </thead>
                <tbody>
                    {#each p.trialsInFlight as tr}
                        <tr>
                            <td><a class="studio-link" href="/admin/studios/{tr.id}">{tr.name}</a></td>
                            <td>{day(tr.endsAt)}</td>
                            <td class="num">{tr.daysLeft}</td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        </div>
    {/if}

    <h3 class="table-title">How each number is counted</h3>
    <div class="defs">
        <div class="def-block">
            <h4>Trial conversion — {pct(p.trialConversion.rate)}</h4>
            <p class="def">{d.trialConversion}</p>
        </div>
        <div class="def-block">
            <h4>Day-1 activation — {pct(p.day1Activation.rate)}</h4>
            <p class="def">{d.day1Activation}</p>
        </div>
        <div class="def-block">
            <h4>Signup → first project — {pct(p.signupToProject.rate)}</h4>
            <p class="def">{d.signupToProject}</p>
        </div>
        <div class="def-block">
            <h4>Time to first project — median {dur(p.timeToFirstProject.medianHours)}</h4>
            <p class="def">{d.timeToFirstProject}</p>
        </div>
    </div>
</section>

<style>
    .admin-page { max-width: 72rem; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
    .back { margin: 0 0 1rem 0; font-size: var(--text-sm); }
    .back a { color: var(--ink-3); text-decoration: none; }
    .back a:hover { text-decoration: underline; }
    .page-head h1 { font-size: var(--text-3xl, 1.9rem); color: var(--ink); margin: 0 0 0.35rem 0; letter-spacing: -0.01em; }
    h3.table-title { font-size: var(--text-2lg); color: var(--ink); margin: 2.5rem 0 1rem 0; letter-spacing: -0.01em; }
    .subtitle { font-size: var(--text-md); color: var(--ink-3); margin: 0 0 2rem 0; }
    .empty-note { font-size: var(--text-md); color: var(--ink-3); }
    .def { font-size: var(--text-sm); color: var(--ink-3); max-width: 46rem; }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: 1rem; margin-top: 1.5rem; }
    .stat-card { border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface); padding: 1rem 1.1rem; display: grid; gap: 0.3rem; }
    .stat-label { font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-3); font-weight: 600; }
    .stat-value { font-size: var(--text-2lg); color: var(--ink); font-weight: 700; }
    .stat-sub { font-size: var(--text-xs); color: var(--ink-3); }
    .defs { display: grid; gap: 1rem; }
    .def-block { border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface); padding: 1rem 1.25rem; }
    .def-block h4 { font-size: var(--text-md); color: var(--ink); margin: 0 0 0.4rem 0; }
    .def-block .def { margin: 0; }
    .table-wrap { overflow-x: auto; border: 1px solid var(--border); border-radius: var(--radius-card); background: var(--surface); }
    .money-table { width: 100%; border-collapse: collapse; font-size: var(--text-md); }
    .money-table th { text-align: left; font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-3); font-weight: 600; padding: 0.875rem 1rem; border-bottom: 1px solid var(--border); white-space: nowrap; }
    .money-table td { padding: 0.875rem 1rem; border-bottom: 1px solid var(--border); color: var(--ink-2); vertical-align: middle; }
    .money-table tbody tr:last-child td { border-bottom: none; }
    .money-table .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .money-table th.num { text-align: right; }
    .studio-link { color: var(--ink); font-weight: 600; text-decoration: none; }
    .studio-link:hover { text-decoration: underline; }
    .tnum { font-variant-numeric: tabular-nums; }
</style>
