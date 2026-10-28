// src/routes/+layout.server.js
// Root layout data: the visitor's auth state, read from locals (hooks
// resolves it once per request — this costs no extra lookup). Exists for
// surfaces that must speak differently to a stranger than to a member —
// first consumer: the error page's primary action (audit m-3).

/** @type {import('./$types').LayoutServerLoad} */
export const load = async ({ locals }) => {
	return { signedIn: !!locals.user };
};
