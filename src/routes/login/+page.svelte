<!-- src/routes/login/+page.svelte -->
<script>
	import { goto } from '$app/navigation';
	import PublicHeader from '$lib/components/PublicHeader.svelte';

	let { data, form } = $props();
	let code = $state('');

	$effect(() => {
		if (form?.success && !form?.requireOtp) {
			goto(data?.next || '/dashboard');
		}
	});
</script>

<PublicHeader />
<div class="login-page">
	<div class="login-card">
		<h1 class="login-title">Welcome to Mise</h1>

		<p class="login-subtitle">Log in or create your account with your email.</p>

		{#if data?.linkError}
			<div class="error-banner">{data.linkError}</div>
		{/if}

		{#if form?.success && !form?.requireOtp}
			<div class="success-banner">{form.message}</div>
		{:else if form?.success && form?.requireOtp}
			<p class="login-subtitle">We emailed <strong>{form.email}</strong> a sign-in link and a 6-digit code. Enter the code below, or open the link.</p>
			<form method="POST" action="?/verify" class="login-form">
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
					class="login-input"
				/>
				{#if form?.error}
					<p class="error-text">{form.error}</p>
				{/if}
				<button type="submit" class="cta-btn">Verify Code</button>
			</form>
		{:else}
			<p class="login-subtitle">Enter your email to receive a sign-in link and a 6-digit code.</p>
			<form method="POST" action="?/googleAuth" class="oauth-form">
				<button type="submit" class="google-btn">
					<svg viewBox="0 0 24 24" width="18" height="18" xmlns="http://www.w3.org/2000/svg"><path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/><path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/><path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/><path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/></svg>
					Continue with Google
				</button>
			</form>
			<div class="divider"><span>or continue with email</span></div>
			<form method="POST" class="login-form">
				<input
					type="email"
					name="email"
					placeholder="client@restaurant.com"
					value={form?.email ?? ''}
					class="login-input"
				/>
				{#if form?.error}
					<p class="error-text">{form.error}</p>
				{/if}
				<button type="submit" formaction="?/login" class="cta-btn">Send Code</button>
				<button type="submit" formaction="?/createAccount" class="secondary-btn">New here? Create account</button>
				<p class="hint-text">Just paid? Create your account with the same email — your access is applied automatically.</p>
			</form>
		{/if}
	</div>
</div>

<style>
    .login-page { min-height: 100vh; display: flex; align-items: center; justify-content: center; background: var(--bg); padding: 5.5rem 2rem 2rem; }

    .login-card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 2.5rem; width: 100%; max-width: 420px; }

    .login-title { font-size: 1.75rem; font-weight: 700; letter-spacing: -0.03em; margin: 0 0 1.5rem; color: var(--ink); text-align: center; }
    .login-subtitle { color: var(--ink-3); margin: 0 0 1rem; font-size: 0.9375rem; line-height: 1.5; text-align: center; }
    .login-subtitle strong { color: var(--ink); font-weight: 600; }

    .login-form { display: flex; flex-direction: column; gap: 1rem; }

    .login-input { background: var(--bg-raise); border: 1px solid var(--border-2); border-radius: 8px; padding: 0.75rem 1rem; color: var(--ink); font-size: 0.9375rem; outline: none; transition: border-color 0.2s, box-shadow 0.2s; width: 100%; box-sizing: border-box; text-align: center; }
    .login-input:not([type="color"]) { text-align: left; }
    .login-input[type="text"]:not([type="email"]) { text-align: center; letter-spacing: 0.25em; font-size: 1.25rem; }
    .login-input:focus { border-color: var(--border-2); box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.35); }
    .login-input::placeholder { color: var(--ink-4); }

    .cta-btn { background: linear-gradient(135deg, #7DD3FC, #6366F1); color: #06121f; padding: 0.875rem 2rem; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 1rem; transition: transform 0.2s, background 0.2s; border: none; cursor: pointer; }
    .cta-btn:hover { filter: brightness(1.08); transform: scale(1.02); }
    .cta-btn:focus { outline: none; border-color: #6366F1; box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.25); }
    .cta-btn:disabled { background: var(--surface-3); color: var(--ink-4); cursor: not-allowed; transform: none; }

    .secondary-btn { background: transparent; color: #7DD3FC; padding: 0.75rem 2rem; border-radius: 8px; font-weight: 600; font-size: 1rem; transition: transform 0.2s, background 0.2s; border: none; cursor: pointer; }
    .secondary-btn:hover { background: rgba(125, 211, 252, 0.10); transform: scale(1.02); }
    .secondary-btn:focus { outline: none; border-color: #6366F1; box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.25); }

    .hint-text { color: var(--ink-3); font-size: 0.8125rem; margin: 0; text-align: center; }

    .success-banner { background: rgba(22, 163, 74, 0.15); color: #4ADE80; padding: 0.75rem 1rem; border-radius: 8px; font-size: 0.875rem; margin-bottom: 1.5rem; border: 1px solid rgba(22, 163, 74, 0.2); text-align: center; }
    .error-banner { background: rgba(220, 38, 38, 0.15); color: #F87171; padding: 0.75rem 1rem; border-radius: 8px; font-size: 0.875rem; margin-bottom: 1rem; border: 1px solid rgba(220, 38, 38, 0.2); }
    .error-text { color: #F87171; font-size: 0.8125rem; margin: 0; text-align: center; }

    .oauth-form { display: flex; flex-direction: column; gap: 0; }
    .google-btn { width: 100%; display: flex; align-items: center; justify-content: center; gap: 0.75rem; background: linear-gradient(135deg, #7DD3FC, #6366F1); color: #06121f; padding: 0.875rem; border-radius: 8px; font-weight: 600; font-size: 0.9375rem; border: none; cursor: pointer; transition: transform 0.2s, background 0.2s; }
    .google-btn:hover { filter: brightness(1.08); transform: scale(1.02); }
    .google-btn:focus { outline: none; border-color: #6366F1; box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.25); }
    .divider { display: flex; align-items: center; text-align: center; margin: 1.5rem 0; }
    .divider::before, .divider::after { content: ''; flex: 1; border-bottom: 1px solid var(--border); }
    .divider span { padding: 0 1rem; color: var(--ink-3); font-size: 0.8125rem; font-weight: 500; }

    @media (max-width: 480px) {
        .login-page { padding: 5rem 1rem 1rem; }
        .login-card { padding: 1.75rem 1.25rem; }
    }
</style>