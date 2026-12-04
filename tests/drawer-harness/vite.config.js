// Drawer harness — builds the REAL AppSidebar component standalone so
// the modal behavior set can be exercised in a genuine 390px browser
// viewport (the product's authenticated shell has no local session).
// Not part of `npm test` and never built by CI: run locally with
//   npx vite build --config tests/drawer-harness/vite.config.js
// then serve tests/drawer-harness/dist and run run_scenario.py.
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
export default {
	base: './',
	root,
	plugins: [svelte()],
	resolve: {
		alias: {
			'$app/navigation': fileURLToPath(new URL('./stub-navigation.js', import.meta.url)),
			$lib: fileURLToPath(new URL('../../src/lib', import.meta.url))
		}
	},
	build: { outDir: fileURLToPath(new URL('./dist', import.meta.url)), emptyOutDir: true }
};
