/**
 * Fetch with a manual timeout via AbortController.
 * Kills the network request on timeout (unlike Promise.race which leaves it running).
 * Compatible with all browsers (no AbortSignal.timeout dependency).
 *
 * @param {string} url - The URL to fetch
 * @param {RequestInit} [options={}] - Fetch options
 * @param {number} [timeoutMs=15000] - Timeout in milliseconds
 * @returns {Promise<Response>}
 */
export async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
	if (!url) throw new Error('Fetch failed: Missing target URL');
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetch(url, { ...options, signal: controller.signal });
		return response;
	} catch (/** @type {any} */ error) {
		if (error?.name === 'AbortError') {
			throw new Error(`Request timed out after ${timeoutMs}ms`);
		}
		throw error;
	} finally {
		clearTimeout(timeoutId);
	}
}
