# Drawer harness — a genuine 390px test path for the AppSidebar drawer

The product's authenticated shell cannot be rendered locally (no local
session), so this harness builds the **real** `AppSidebar.svelte`
(standalone, with the product's own theme.css) and exercises it in a
real Chromium viewport at **390×844**. It tests the component as
compiled — the same code the product ships — in isolation from the
authenticated app around it. That is its scope, stated plainly: it is
not the full product page, and it is not wired into `npm test` or CI.

## Run it

```
npx vite build --config tests/drawer-harness/vite.config.js
python3 tests/drawer-harness/run_scenario.py
```

`dist/` is a local build artifact: it is not committed, and
`svelte-check` will scan it if it is left in place — delete it after
a run (`rm -rf tests/drawer-harness/dist`).

## The scenario (one run, the five modal behaviors together)

Closed: drawer off-canvas; aside `inert`; Tab cannot land inside it.
Open (trigger): focus enters the drawer; body scroll locked (wheel
does not scroll). Tab ×16 never leaves the drawer; Shift+Tab wraps
first → last. Esc closes; focus returns to the trigger; scroll lock
released; aside inert again. Reopen; scrim tap closes; focus returns.
Reopen; a destination tap closes it.

## Results — 2026-11-03, against the drawer-correction branch build

**Modal set (new requirements): 27/27 checks PASS** (the run includes the breakpoint transition and the tightened assertions from the 2026-11-04 correction: Shift+Tab must land on the LAST eligible element; the scroll lock must restore the EXACT prior overflow value — verified against a seeded 'auto'; open-at-390 -> widen to desktop releases containment + lock, resets the open state, hides the trigger, and leaves desktop Tab free; narrowing back yields a closed, inert drawer that reopens normally), including focus
entry (lands on the search field, the drawer's first focusable),
containment in both directions, restoration after both Esc and scrim
closes, closed-state inertness, and scroll lock + release.

**G1 close set (what PR #191 was graded on — reported separately, not
re-graded):** aria-expanded tracks state; Esc closes; scrim tap
closes; destination tap closes. All observed working in the same run.

**Desktop preservation (1280×900, same harness):** sidebar at x=0,
`inert` false, trigger hidden, the 240px shell offset intact.
