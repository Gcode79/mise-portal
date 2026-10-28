<script>
    // Public route — no authentication required.
    import PublicHeader from '$lib/components/PublicHeader.svelte';
    import { slideover } from '$lib/slideover.svelte.js';
</script>

<svelte:head>
    <title>Terms of Service — Mise Portal</title>
    <meta name="description" content="The terms governing your use of Mise Portal." />
    <link rel="canonical" href="https://miseportal.com/terms" />
</svelte:head>

<PublicHeader />
<div class="legal-page">
    <div class="legal-wrap">
        <a href="/" class="back-link">&larr; Back to home</a>
        <p class="eyebrow">Legal</p>
        <h1>Terms of Service</h1>
        <p class="updated">Last updated: September 30, 2026</p>

        <p class="lede">
            These terms govern your use of Mise Portal ("Mise", "we"), the
            client portal for creative studios at miseportal.com. By creating
            an account or using the service, you agree to them. Questions go
            to <a class="mono" href="mailto:support@miseportal.com">support@miseportal.com</a>.
        </p>

        <h2>1. The service</h2>
        <p>
            Mise gives studios a private workspace per client: project
            management, a file vault that stays locked until the client pays,
            milestone invoicing, and a client-facing portal. We may add,
            change, or remove features as the product evolves.
        </p>

        <h2>2. Accounts</h2>
        <p>
            You must provide accurate information when signing up, keep your
            credentials confidential, and be at least 18 years old (or the age
            of majority where you live). You are responsible for everything
            done through your account, including access you grant to your
            clients and team.
        </p>

        <h2>3. Plans and billing</h2>
        <p>
            Mise is sold as a monthly subscription — Solo, Studio, and
            White-Label tiers as shown on our pricing page. Subscriptions are
            billed in advance through Stripe and renew each month until you
            cancel. Promotional or founding rates apply exactly as shown at
            checkout. Fees are non-refundable except where the law requires
            otherwise.
        </p>

        <h2>4. Take rate on client payments</h2>
        <p>
            Mise takes a percentage of each client payment processed through
            the portal — currently 3% on Solo and Studio plans and 2% on
            White-Label — collected automatically via Stripe Connect at the
            time of payment. If the rate ever changes, existing studios keep
            their current rate for at least the notice period we announce.
        </p>

        <h2>5. Client payments and payouts</h2>
        <p>
            Studios accept client payments through their own Stripe Connect
            account. You are responsible for your tax, accounting, and legal
            obligations on money you collect, and for delivering the work your
            clients paid for. Mise processes the payment flow; the commercial
            relationship is between you and your client.
        </p>

        <h2>6. Acceptable use</h2>
        <p>You agree not to use Mise to:</p>
        <ul>
            <li>Break the law or infringe anyone's rights.</li>
            <li>Upload malware or anything designed to harm systems or data.</li>
            <li>Abuse the service — including attempts to access other studios' workspaces.</li>
            <li>Store content wildly beyond your plan's storage allowance.</li>
        </ul>
        <p>
            We may suspend accounts that violate these terms or threaten the
            security of the platform.
        </p>

        <h2>7. Your content</h2>
        <p>
            You own everything you and your clients put into Mise. By using
            the service you grant us the limited license we need to host,
            process, and display that content to operate the portal — nothing
            more. We claim no ownership over your work.
        </p>

        <h2>8. White-label</h2>
        <p>
            White-Label plans can hide Mise branding on client-facing pages.
            Hiding the branding changes presentation only — it does not
            transfer any rights in Mise itself.
        </p>

        <h2>9. Cancellation</h2>
        <p>
            Cancel anytime from your billing settings. You keep access until
            the end of the current billing period. After cancellation your
            workspaces become read-only for a grace period so you can export
            your files, then they are deleted per our
            <a href="/privacy" use:slideover={{ title: 'Privacy Policy' }}>Privacy Policy</a>.
        </p>

        <h2>10. Disclaimers and liability</h2>
        <p>
            Mise is provided "as is", without warranties of any kind. To the
            maximum extent the law allows, our total liability for any claim
            relating to the service is limited to the fees you paid us in the
            12 months before the claim arose. We are not liable for indirect,
            incidental, special, or consequential damages, including lost
            profits or lost data, even if we were advised of the possibility.
        </p>

        <h2>11. License grant</h2>
        <p>
            We grant you a limited, non-exclusive, non-transferable, and
            revocable license to access and use Mise as a service during your
            subscription. The software is licensed, not sold. You may not
            reverse-engineer, decompile, modify, resell, sublicense, or use
            automated tools to scrape the platform.
        </p>

        <h2>12. Our intellectual property</h2>
        <p>
            All source code, software architecture, branding, trademarks,
            custom UI elements, and other intellectual property in Mise
            remain our exclusive property. Nothing in these terms transfers
            any ownership interest to you.
        </p>

        <h2>13. Aggregate data</h2>
        <p>
            You retain ownership of your proprietary content. We may collect
            anonymized, aggregated usage telemetry — stripped of anything
            that identifies you or your clients — to operate, benchmark, and
            improve the service.
        </p>

        <h2>14. Governing law and disputes</h2>
        <p>
            These terms are governed by the laws of the State of Hawaii.
            Disputes will be resolved by binding arbitration in Honolulu,
            Hawaii, under the rules of the American Arbitration Association,
            rather than in court — except that either party may seek
            injunctive relief in any court of competent jurisdiction. You
            waive any right to participate in a class action, class
            arbitration, or other representative proceeding against us.
        </p>

        <h2>15. Changes to these terms</h2>
        <p>
            We may update these terms as the product grows. Material changes
            will be posted here with a new "last updated" date, and continued
            use of Mise after they take effect means you accept them.
        </p>

        <h2>16. Contact</h2>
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
    a { color: var(--accent); }
    a:hover { filter: brightness(1.2); }
    a:focus-visible { box-shadow: var(--focus-ring); outline: none; }
    @media (max-width: 640px) {
        h1 { font-size: 2rem; }
        .legal-wrap { padding: 2rem 1.25rem 4rem; }
    }
</style>
