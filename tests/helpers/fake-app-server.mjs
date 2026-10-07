// tests/helpers/fake-app-server.mjs
//
// Test double for SvelteKit's `$app/server`. Outside a real request there is
// no request event — getRequestEvent throws, and callers like serverEnv()
// fall through to process.env. This keeps real server modules importable in
// node --test without a SvelteKit runtime.

export function getRequestEvent() {
	throw new Error('$app/server: no request event in unit tests');
}
