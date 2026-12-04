// Harness stub for $app/navigation — the drawer never navigates via
// goto in these scenarios; link clicks are intercepted by the runner.
export function goto() { return Promise.resolve(); }
export function invalidateAll() { return Promise.resolve(); }
export function beforeNavigate() {}
export function afterNavigate() {}
