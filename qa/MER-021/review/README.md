# MER-021, MER-022 and MER-025 successor

Review Gcode79/mise-portal commit e21953b43227e2050fed6b2f212d65cb192fb5a1 against 6010fb2. No prior patches need applying. mise-clock-qa.md is the final scoped ruling, with earlier holds retained. Run in an isolated checkout with Node 24.22.3 and no live bindings

    npm ci --ignore-scripts --no-audit --no-fund
    npm test
    git show 6010fb2:.github/workflows/staging.yml | cmp - .github/workflows/staging.yml

The full log records 1337 tests. extra.log covers separate QA probes described in the ruling. Preserve the draft gate and containment. Staging and independent production confirmation remain outstanding.

The separate MER-100/101 copy review concerns 3c01508 only. Copy render-claims.mjs to that disposable checkout after npm ci, run npx --no-install svelte-kit sync and node render-claims.mjs, then inspect both generated files in the parent directory.
