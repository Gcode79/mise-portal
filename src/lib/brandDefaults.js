// src/lib/brandDefaults.js
// The ONE default brand color (audit m-2, 2026-10-27). Before this module
// the client portal fell back to two different off-palette colors —
// '#EA580C' (orange) on the server, '#6366F1' (indigo) on the client — so
// a project with no brand color of its own (e.g. a fresh delivery shell)
// rendered in whichever one happened to serve it. Every default now
// resolves here: Champagne, the settled brand accent. Client-safe (a
// plain constant — no server imports), so server loads, pages and
// settings all import the same value.

export const DEFAULT_BRAND_COLOR = '#C8A66A';
