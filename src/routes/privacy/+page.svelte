<script>
    // Public route — no authentication required.
    import PublicHeader from '$lib/components/PublicHeader.svelte';
</script>

<svelte:head>
    <title>Privacy Policy — Mise Portal</title>
    <meta name="description" content="How Mise Portal collects, uses, and protects your data." />
    <link rel="canonical" href="https://miseportal.com/privacy" />
</svelte:head>

<PublicHeader />
<div class="legal-page">
    <div class="legal-wrap">
        <a href="/" class="back-link">&larr; Back to home</a>
        <p class="eyebrow">Legal</p>
        <h1>Privacy Policy</h1>
        <p class="updated">Last updated: September 30, 2026</p>

        <p class="lede">
            Mise Portal ("Mise", "we") is a client portal for creative studios.
            This policy explains what data we collect, how we use it, and the
            choices you have. If you have questions, write to
            <a class="mono" href="mailto:support@miseportal.com">support@miseportal.com</a>.
        </p>

        <h2>1. What we collect</h2>
        <ul>
            <li>
                <strong>Account information.</strong> Your name, email address, studio
                name, and profile photo. Sign-in is handled by Supabase Auth,
                including Google OAuth if you choose it.
            </li>
            <li>
                <strong>Studio content.</strong> The work you put into Mise:
                project files in the vault, milestones, invoices, client email
                addresses you add, and messages exchanged through the portal.
            </li>
            <li>
                <strong>Payment information.</strong> Subscriptions and client
                payments are processed by Stripe and Stripe Connect. We never
                see or store card numbers — those go directly to Stripe.
            </li>
            <li>
                <strong>Operational data.</strong> Basic logs we need to run and
                secure the service, such as sign-in events and error reports.
            </li>
        </ul>

        <h2>2. How we use it</h2>
        <p>
            We use your data to operate Mise: to run your workspace, process
            payments, release vault files when invoices are paid, keep accounts
            secure, and provide support. We do not sell your personal
            information, and we do not use your studio's files or client data
            for advertising.
        </p>

        <h2>3. Who we share it with</h2>
        <p>We share data only with the processors that run the service:</p>
        <ul>
            <li><strong>Stripe</strong> — subscription billing and client payments (including Connect payouts to studios).</li>
            <li><strong>Supabase</strong> — database, authentication, and file storage.</li>
            <li><strong>Cloudflare</strong> — hosting and delivery of the application.</li>
        </ul>
        <p>
            We also share data when the law requires it, or to protect the
            security of the service and our users.
        </p>

        <h2>4. Cookies</h2>
        <p>
            Mise uses cookies and browser storage for one purpose: keeping you
            signed in. We do not run advertising trackers.
        </p>

        <h2>5. Retention and deletion</h2>
        <p>
            We keep your data for as long as your account is active. You can
            delete projects and files from your workspace at any time. If you
            close your account, we delete your studio data; backups expire on
            their normal cycle. Invoices already issued may be retained in
            summary form where tax or accounting rules require it.
        </p>

        <h2>6. Security</h2>
        <p>
            Data is encrypted in transit and at rest through our infrastructure
            providers, and access to production systems is limited. No system
            is perfectly secure — if you believe your account has been
            compromised, contact us immediately and change your credentials.
        </p>

        <h2>7. Your rights</h2>
        <p>
            You can access, correct, or delete your personal information from
            your workspace settings, or by writing to
            <a class="mono" href="mailto:support@miseportal.com">support@miseportal.com</a>. We
            respond to privacy requests within 30 days.
        </p>

        <h2>8. Children</h2>
        <p>
            Mise is a business tool and is not directed at children under 13.
            We do not knowingly collect data from children.
        </p>

        <h2>9. Changes to this policy</h2>
        <p>
            If we make material changes, we will post the updated policy here
            with a new "last updated" date. Continued use of Mise after changes
            take effect means you accept the updated policy.
        </p>

        <h2>10. Contact</h2>
        <p>
            Mise Portal — <a class="mono" href="mailto:support@miseportal.com">support@miseportal.com</a>
        </p>
    </div>
</div>

<style>
    .legal-page {
        min-height: 100vh;
        padding-top: 3.75rem;
        background: var(--bg);
        color: var(--ink);
        font-family: 'Montserrat', -apple-system, sans-serif;
        -webkit-font-smoothing: antialiased;
    }
    .legal-wrap {
        max-width: 760px;
        margin: 0 auto;
        padding: 3rem 1.5rem 5rem;
    }
    .back-link {
        display: inline-block;
        margin-bottom: 2.5rem;
        color: var(--accent);
        text-decoration: none;
        font-size: var(--text-md);
        font-weight: 500;
        transition: filter var(--dur-pop) var(--ease-out);
    }
    .back-link:hover { filter: brightness(1.2); }
    .back-link:focus-visible { box-shadow: var(--focus-ring); outline: none; }
    /* In-body legal links (the mailto anchors): since the global rule
       (PR-A2) makes anchors inherit color AND decoration, these declare
       their own treatment at the component level — the pages' own
       .back-link affordance: accent, no underline, hover brightness. */
    .legal-wrap p a { color: var(--accent); text-decoration: none; transition: filter var(--dur-pop) var(--ease-out); }
    .legal-wrap p a:hover { filter: brightness(1.2); }
    .eyebrow {
        text-transform: uppercase;
        letter-spacing: 0.14em;
        font-size: var(--text-2xs);
        font-weight: 600;
        color: var(--accent);
        margin: 0 0 0.75rem;
    }
    h1 {
        font-family: 'Cormorant Garamond', serif;
        font-size: 2.5rem;
        font-weight: 600;
        letter-spacing: -0.02em;
        margin: 0 0 0.5rem;
    }
    .updated {
        color: var(--ink-4);
        font-size: var(--text-md);
        margin: 0 0 2rem;
        padding-bottom: 2rem;
        border-bottom: 1px solid var(--border);
    }
    .lede { font-size: var(--text-2lg); line-height: 1.7; color: var(--ink-2); }
    h2 {
        font-size: var(--text-xl);
        font-weight: 600;
        letter-spacing: -0.01em;
        margin: 2.5rem 0 0.75rem;
        color: var(--ink);
    }
    p { line-height: 1.7; color: var(--ink-2); margin: 0 0 1rem; font-size: var(--text-base); }
    ul { margin: 0 0 1rem; padding-left: 1.25rem; }
    li { line-height: 1.7; color: var(--ink-2); font-size: var(--text-base); margin-bottom: 0.5rem; }
    li::marker { color: color-mix(in srgb, var(--accent) 55%, transparent); }
    strong { color: var(--ink); font-weight: 600; }
    a { color: var(--accent); }
    a:hover { filter: brightness(1.2); }
    a:focus-visible { box-shadow: var(--focus-ring); outline: none; }
    @media (max-width: 640px) {
        h1 { font-size: 2rem; }
        .legal-wrap { padding: 2rem 1.25rem 4rem; }
    }
</style>
