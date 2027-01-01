<!-- src/routes/login/+page.svelte -->
<script>
	import { goto } from '$app/navigation';
	import PublicHeader from '$lib/components/PublicHeader.svelte';
	import FormShell from '$lib/components/FormShell.svelte';

	/** @type {{ data: any, form: any }} */
	let { data, form } = $props();
	let code = $state('');

	$effect(() => {
		if (form?.success && !form?.requireOtp && !form?.signupLinkSent) {
			goto(data?.next || '/dashboard');
		}
	});
</script>

<svelte:head>
	<title>{data?.brandName ? `Sign in — ${data.brandName}` : 'Sign in — Mise Portal'}</title>
</svelte:head>

<PublicHeader brandName={data?.brandName} brandLogoUrl={data?.brandLogoUrl} />
<div class="login-page">
	<div class="login-card">
		<h1 class="login-title">{data?.brandName ? `Sign in to ${data.brandName}` : 'Sign in to Mise'}</h1>

		<p class="login-subtitle">Use your email to sign in or create an account.</p>

		{#if data?.linkError}
			<div class="error-banner">{data.linkError}</div>
		{/if}

		{#if form?.success && !form?.requireOtp}
			<div class="success-banner">{form.message}</div>
		{:else if form?.success && form?.requireOtp}
			<p class="login-subtitle">We emailed <strong>{form.email}</strong> a sign-in link and a 6-digit code. Enter the code below, or open the link.</p>
			<FormShell action="?/verify" class="login-form" surface="login-verify" submitLabel="Verify Code" pendingLabel="Verifying…" submitClass="cta-btn">
				<input type="hidden" name="email" value={form.email} />
				<input
					type="text"
					name="token"
					bind:value={code}
					placeholder="123456"
					maxlength="6"
					inputmode="numeric"
					autocomplete="one-time-code"
					aria-label="6-digit sign-in code"
					class="login-input mono"
				/>
				{#if form?.error}
					<p class="error-text" role="alert">{form.error}</p>
				{/if}
			</FormShell>
		{:else}
			<p class="login-subtitle">Enter your email to receive a sign-in link and a 6-digit code.</p>
			<form method="POST" action="?/googleAuth" class="oauth-form">
				<button type="submit" class="google-btn">
					<svg viewBox="0 0 24 24" width="18" height="18" xmlns="http://www.w3.org/2000/svg"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/></svg>
					Continue with Google
				</button>
			</form>
			<div class="divider"><span>or continue with email</span></div>
			<FormShell
				class="login-form"
				surface="login"
				submitAction="?/login"
				submitLabel="Send Code"
				pendingLabel="Sending…"
				submitClass="cta-btn"
				secondaryAction="?/createAccount"
				secondaryLabel="Create account"
				secondaryClass="secondary-btn"
			>
				<input
					type="email"
					name="email"
					placeholder="client@restaurant.com"
					value={form?.email ?? ''}
					class="login-input"
				/>
				{#if form?.error}
					<p class="error-text" role="alert">{form.error}</p>
				{/if}
				{#snippet footer()}
					<p class="hint-text">Just paid? Once signups reopen, create your account with the same email to claim your access.</p>
				{/snippet}
			</FormShell>
		{/if}
	</div>
</div>

<style>
    .login-page { min-height: 100vh; display: flex; align-items: center; justify-content: center; background: var(--bg); padding: 5.5rem 2rem 2rem; }

    .login-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-card); box-shadow: var(--highlight-inset); padding: 2.5rem; width: 100%; max-width: 420px; }

    .login-title { font-size: var(--text-2xl); font-weight: 700; letter-spacing: -0.03em; margin: 0 0 1.5rem; color: var(--ink); text-align: center; }
    .login-subtitle { color: var(--ink-3); margin: 0 0 1rem; font-size: var(--text-base); line-height: 1.5; text-align: center; }
    .login-subtitle strong { color: var(--ink); font-weight: 600; }

    .login-form { display: flex; flex-direction: column; gap: 1rem; }

    .login-input { background: var(--bg-raise); border: 1px solid var(--border); border-radius: var(--radius-control); padding: 0.75rem 1rem; color: var(--ink); font-size: var(--text-base); outline: none; transition: border-color var(--dur-press) var(--ease-out), box-shadow var(--dur-press) var(--ease-out); width: 100%; box-sizing: border-box; text-align: center; }
    .login-input:not([type="color"]) { text-align: left; }
    .login-input[type="text"]:not([type="email"]) { text-align: center; letter-spacing: 0.25em; font-size: var(--text-xl); }
    .login-input:hover { border-color: var(--border-2); }
    .login-input:focus-visible { border-color: var(--accent-line); box-shadow: var(--focus-ring); }
    .login-input::placeholder { color: var(--ink-4); }

    .cta-btn { background: var(--accent); color: #06121f; padding: 0.875rem 2rem; border-radius: var(--radius-control); text-decoration: none; font-weight: 600; font-size: var(--text-lg); transition: transform var(--dur-press) var(--ease-out), filter var(--dur-press) var(--ease-out); border: none; cursor: pointer; }
    .cta-btn:hover { filter: brightness(1.08); }
    .cta-btn:active { transform: scale(0.97); }
    .cta-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .cta-btn:disabled { background: var(--surface-3); color: var(--ink-4); cursor: not-allowed; transform: none; }

    /* Premium V2 B1: button-label text takes --accent-text (AA on ivory). */
    .secondary-btn { background: transparent; color: var(--accent-text); padding: 0.75rem 2rem; border-radius: var(--radius-control); font-weight: 600; font-size: var(--text-lg); transition: transform var(--dur-press) var(--ease-out), background var(--dur-press) var(--ease-out); border: none; cursor: pointer; }
    .secondary-btn:hover { background: var(--accent-quiet); transform: scale(1.02); }
    .secondary-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }

    .hint-text { color: var(--ink-3); font-size: var(--text-sm); margin: 0; text-align: center; }

    .success-banner { background: var(--ok-quiet); color: var(--ok); padding: 0.75rem 1rem; border-radius: var(--radius-control); font-size: var(--text-md); margin-bottom: 1.5rem; border: 1px solid var(--ok-line); text-align: center; }
    .error-banner { background: var(--err-quiet); color: var(--err); padding: 0.75rem 1rem; border-radius: var(--radius-control); font-size: var(--text-md); margin-bottom: 1rem; border: 1px solid var(--err-line); }
    .error-text { color: var(--err); font-size: var(--text-sm); margin: 0; text-align: center; }

    .oauth-form { display: flex; flex-direction: column; gap: 0; }
    .google-btn { width: 100%; display: flex; align-items: center; justify-content: center; gap: 0.75rem; background: var(--accent); color: #06121f; padding: 0.875rem; border-radius: var(--radius-control); font-weight: 600; font-size: var(--text-base); border: none; cursor: pointer; transition: transform var(--dur-press) var(--ease-out), filter var(--dur-press) var(--ease-out); }
    .google-btn:hover { filter: brightness(1.08); }
    .google-btn:active { transform: scale(0.97); }
    .google-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .divider { display: flex; align-items: center; text-align: center; margin: 1.5rem 0; }
    .divider::before, .divider::after { content: ''; flex: 1; border-bottom: 1px solid var(--border); }
    .divider span { padding: 0 1rem; color: var(--ink-3); font-size: var(--text-sm); font-weight: 500; }

    @media (max-width: 480px) {
        .login-page { padding: 5rem 1rem 1rem; }
        .login-card { padding: 1.75rem 1.25rem; }
    }
</style>