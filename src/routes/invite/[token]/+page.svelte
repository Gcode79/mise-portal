<script>
    let { data, form } = $props();
</script>

<section class="invite-page">
    <div class="invite-card">
        {#if !data.valid}
            <p class="eyebrow">Invite</p>
            <h1>This link isn't valid</h1>
            <p class="lede">
                It may have expired, been revoked, or already reached its join limit. Ask the
                studio for a fresh invite link.
            </p>
            <a href="/" class="btn btn-primary">Back to home</a>
        {:else}
            <p class="eyebrow">You're invited</p>
            <h1>{data.projectName}</h1>
            <p class="lede">
                You've been invited to collaborate on this project. Sign in to join — you'll get
                access to the vault, bookings, and invoices for this project only.
            </p>

            {#if form?.error}
                <div class="banner banner-error">{form.error}</div>
            {/if}

            {#if data.signedIn}
                <form method="POST" action="?/accept">
                    <button type="submit" class="btn btn-primary btn-large">Join project</button>
                </form>
            {:else}
                <a href={data.loginHref} class="btn btn-primary btn-large">Sign in to join</a>
                <p class="fine-print">New here? You'll create an account as part of signing in.</p>
            {/if}
        {/if}
    </div>
</section>

<style>
    .invite-page {
        min-height: 100vh;
        background: #0a0a0a;
        color: rgba(255, 255, 255, 0.92);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 2rem 1.25rem;
    }

    .invite-card {
        max-width: 480px;
        width: 100%;
        background: rgba(255, 255, 255, 0.025);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 16px;
        padding: 2.5rem 2rem;
        text-align: center;
    }

    .eyebrow {
        font-size: 0.6875rem;
        font-weight: 600;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        color: #7DD3FC;
        margin: 0 0 0.75rem;
        font-family: 'Inter', sans-serif;
    }

    h1 {
        font-family: Georgia, 'Times New Roman', serif;
        font-size: 1.75rem;
        font-weight: 700;
        letter-spacing: -0.02em;
        color: #fff;
        margin: 0 0 0.75rem;
    }

    .lede {
        font-size: 0.9375rem;
        color: rgba(255, 255, 255, 0.6);
        line-height: 1.6;
        margin: 0 0 1.5rem;
        font-family: 'Inter', sans-serif;
    }

    .fine-print {
        font-size: 0.8125rem;
        color: rgba(255, 255, 255, 0.4);
        margin: 1rem 0 0;
        font-family: 'Inter', sans-serif;
    }

    .btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0.625rem 1.25rem;
        border-radius: 8px;
        font-size: 0.875rem;
        font-weight: 500;
        font-family: 'Inter', sans-serif;
        cursor: pointer;
        border: none;
        text-decoration: none;
        background: linear-gradient(135deg, #7DD3FC, #6366F1);
        color: #06121f;
        transition: background-color 0.2s, transform 0.15s;
    }

    .btn:hover {
        filter: brightness(1.08);
        transform: translateY(-1px);
    }

    .btn-large {
        font-size: 1rem;
        font-weight: 600;
        padding: 0.875rem 2rem;
        width: 100%;
        box-sizing: border-box;
    }

    .banner {
        padding: 0.75rem 1rem;
        border-radius: 8px;
        font-size: 0.875rem;
        font-family: 'Inter', sans-serif;
        margin-bottom: 1rem;
        text-align: left;
    }

    .banner-error {
        background: rgba(239, 68, 68, 0.12);
        border: 1px solid rgba(239, 68, 68, 0.35);
        color: #f87171;
    }
</style>
