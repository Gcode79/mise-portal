<!-- src/routes/vault/[projectId]/+page.svelte
     RETIRED (AC-5 completed): +page.server.js always redirects to
     /project/[id]#vault, so this component never renders. It exists
     only because a SvelteKit page route needs a component. The vault
     UI (upload, release, meter) lives in the project page's Files
     panel; the byte/preview routes are separate and unaffected. -->
