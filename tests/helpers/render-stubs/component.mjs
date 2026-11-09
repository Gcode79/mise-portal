// Render-test stub for the page's child components (AppSidebar,
// StatusPill, ActivityRail): renders nothing. The regression this suite
// guards lives in the page component's own initialization, which runs
// before any child renders — see support-gate-render.test.mjs.
export default function RenderStubComponent() {}
