# Mise commercial page review

Branch codex/mer-027-commercial-v2 at 8e0b48c0c6c65ddc7aff01e49a3e41645f7b806d. Compare with the preserved OpenCode tip 1a376294c2daf30275e139dd2a53c84092c42327. Their common ancestor is 5bf2051b94b0eda3bd73f3e222de9a3aff572c4a. The staging types match 1a37629 and the replaced overlay no longer needs ff0e9fa's glow rule. No release merge. See files.txt and landing.diff. The worktrees and remote refs are a mid-run snapshot, including inherited dirty replay trees left alone. The branch and SHA above supersede any earlier working state.

The registry calls MER-027 first-run onboarding proof. This folder follows the repository handoff naming for the MER-092 Premium work. The labeled artwork and sample invoice demonstrate the workflow. They cannot certify authentic signup, project creation or external Booking URL setup. The original departmental inventory is still missing.

## Rendered comparison

The old absolute demo had a zero-height container, occupied the header on phones and started at x=1400 with zero width at 1440px. In the responsive grid, the sample follows the headline and CTA on narrow screens. At 390px the copy starts 35px below navigation and the sample is 348px wide. At 1440px it is 540px wide. Viewport widths matched document widths. Each log gives scroll width then x, y, width and height for navigation, copy, sample and header. Images below use reduced motion. The dark cover remains consistent when switching themes. Pricing demonstrates the theme change.

| Width | Dark before | Dark after | Light before | Light after | Standard motion after |
|---|---|---|---|---|---|
| 360 | [before](theme/before-dark-360.png) | [after](theme/after-dark-360.png) | [before](theme/before-light-360.png) | [after](theme/after-light-360.png) | [frame](visuals/no-preference360.png) |
| 390 | [before](theme/before-dark-390.png) | [after](theme/after-dark-390.png) | [before](theme/before-light-390.png) | [after](theme/after-light-390.png) | [frame](visuals/no-preference390.png) |
| 768 | [before](theme/before-dark-768.png) | [after](theme/after-dark-768.png) | [before](theme/before-light-768.png) | [after](theme/after-light-768.png) | [frame](visuals/no-preference768.png) |
| 1024 | [before](theme/before-dark-1024.png) | [after](theme/after-dark-1024.png) | [before](theme/before-light-1024.png) | [after](theme/after-light-1024.png) | [frame](visuals/no-preference1024.png) |
| 1100 | [before](theme/before-dark-1100.png) | [after](theme/after-dark-1100.png) | [before](theme/before-light-1100.png) | [after](theme/after-light-1100.png) | [frame](visuals/no-preference1100.png) |
| 1280 | [before](theme/before-dark-1280.png) | [after](theme/after-dark-1280.png) | [before](theme/before-light-1280.png) | [after](theme/after-light-1280.png) | [frame](visuals/no-preference1280.png) |
| 1440 | [before](theme/before-dark-1440.png) | [after](theme/after-dark-1440.png) | [before](theme/before-light-1440.png) | [after](theme/after-light-1440.png) | [frame](visuals/no-preference1440.png) |

[Pricing on mobile](theme/after-light-390-pricing.png) · [Pricing on desktop](theme/after-dark-1440-pricing.png) · [All pricing pairs](theme)

[Linear](visuals/linear.png) informed the single headline hierarchy. [Attio](visuals/attio2.png) informed placing the working example next to the promise. [Bonsai](visuals/bonsai.png) informed the path from workflow to plans. Mise keeps its serif typography, warm metals and original campaign artwork. These are qualitative references. No conversion uplift measured.

## Reproduce

Use isolated checkouts with matching locked dependencies. In the candidate run npm run build, npm test and npm run check. Start npm run preview -- --host 127.0.0.1 --port 3000 and run the baseline with npm run dev -- --host 127.0.0.1 --port 5176. From an evidence copy with Python Playwright and system Chromium run the following. Preserve original evidence by running in a temporary copy.

    python theme.py before 5176
    python theme.py after 3000
    python finalbrowser.py 3000

Node reported 1339 passes and no failures. The live storage deletion policy test explicitly logged its credential-dependent skip despite the zero summary skip count. The first draft exposed 23 stale or failing tests. Revisions cover new geometry, accessible delivery states, fee copy, plan claims, section order and signup gating. The delivery example supports keyboard reset. The access list replaces checkout when paused. No form submission was performed. The built Chromium run covered seven widths in two motion modes. Local first paint under concurrent load was 4.08 and 5.45 seconds. This does not establish production performance.

Independent QA in grade8 passed 77 revised-suite checks and 12 environment/containment checks. Two dev browser attempts timed out or reloaded. The later long.py replay completed at port 5174, as recorded in long.log, including keyboard focus, all seven widths, request revision, payment simulation and sample download. Earlier 50dc7ae evidence in independent027 only applies to the predecessor. The browser replay does not prove notification delivery or payment collection.

## Release boundaries

Findings 1+3 remain separate. Preserve e21953b43227e2050fed6b2f212d65cb192fb5a1, its QA dcd616dc6e49c8c4396ea4da09b528070b2df294 and the 1a37629 release grade. See the adjacent release decision package and MER-024 evidence for f0a87f7fc53cd15d6fd77b4d4c20378308717e45. No automatic grade transfer across integrations. The conflict response protects entitlement but cannot prevent two independent Stripe sessions billing the same account. Keep production signup contained.

Separate controls branch codex/mer-context-ci at 3c0351d4cc83ab3a9be2bb8ab49f9029bdbbd685 tightens identity checks on 28fc7cb. Run node --test tests/repo-context.test.mjs tests/ci-security.test.mjs. Ten tests passed. The offline install began with staged edits and finished after commit. Independent SHA probes accepted the exact revision and rejected a stale one. Neither hosted CI nor Windows was exercised. Use the wrapper before installing because raw npm can remove dependencies before preinstall runs.
