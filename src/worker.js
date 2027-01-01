import { errorText } from './lib/log.js';
// src/worker.js
// If SvelteKit handles standard HTTP requests, we export its handler first
// We let the adapter auto-generate the HTTP entry point, but we inject our Queue handler.

export default {
	// 1. The Queue Consumer logic
	/**
	 * @param {import('@cloudflare/workers-types').MessageBatch<{ type: string }>} batch
	 * @param {{ CONFIG: import('@cloudflare/workers-types').KVNamespace }} env
	 * @param {import('@cloudflare/workers-types').ExecutionContext} ctx
	 */
	async queue(batch, env, ctx) {
		// Fetch the live webhook URLs dynamically from your CONFIG KV namespace
		const zapierUrl = await env.CONFIG.get("ZAPIER_WEBHOOK_URL");
		const opencodeUrl = await env.CONFIG.get("OPENCODE_WEBHOOK_URL");

		// If the KV is missing the configuration, pause and retry the entire batch later
		if (!zapierUrl && !opencodeUrl) {
			console.error("CRITICAL: Webhook URLs not found in CONFIG KV.");
			batch.retryAll();
			return;
		}

		// 2. Process each database event in the batch individually
		for (const message of batch.messages) {
			try {
				const payload = message.body;

				// Route logic: send billing events to OpenCode, everything else to Zapier
				const targetUrl =
					payload.type && payload.type.startsWith('invoice')
						? opencodeUrl
						: zapierUrl;

				if (!targetUrl) {
					console.error("Target URL not found for event type:", payload.type);
					message.retry();
					continue;
				}

				// 3. Fire the webhook to the designated flow agent
				const response = await fetch(targetUrl, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
					},
					body: JSON.stringify(payload),
				});

				// 4. Acknowledge or Retry based on the HTTP status code
				if (response.ok) {
					// Success: explicitly remove the message from the queue
					message.ack();
				} else {
					// Failure: The Flow agent/Zapier rejected it or is down
					console.error(`Webhook delivery failed. Status: ${response.status}`);
					message.retry();
				}
			} catch (error) {
				// Network failure or timeout during fetch
				console.error("Worker network error:", errorText(error));
				message.retry();
			}
		}
	}
};