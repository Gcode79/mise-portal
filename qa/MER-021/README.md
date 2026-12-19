# MER-021 / 022 / 025 • Engineering evidence only

Private review material. Never merge this branch. Production containment remains mandatory. Base 6010fb217046f8e5c55bee8b9488dd0966b69fbe. Drive v4 zip SHA-256 a298313ced64595d82704784e0fe15d7bc8aa51db2219bb6cc390468b7ebf282. The first patch reconstructs that source including the two removed grant route copies. Review those removals independently. The second is a proposed successor, not part of the frozen candidate.

Using Node 24.22.3 in a disposable checkout of this evidence branch, no production credentials, from repo root

    (cd qa/MER-021 && sha256sum -c SHA256SUMS)
    git apply qa/MER-021/mise-v4.patch
    npm ci --ignore-scripts --no-audit --no-fund
    git apply --include='tests/*' qa/MER-021/correction.patch
    node --test --import ./tests/helpers/register-alias.mjs --test-name-pattern='F-3 bound' tests/cancellation-journey.test.mjs
    git apply --include='src/*' qa/MER-021/correction.patch
    node --test --import ./tests/helpers/register-alias.mjs tests/{cancellation-journey,entitlement-correction}.test.mjs
    npm test

test.log records v4 (1324 passed). before.log records the first three new checks failing on v4 before adding the terminal-subscription case. The final test patch also includes that fourth case. An email mismatch cleared the stamp, a concurrent cancellation was overwritten, and a first purchase failed to record the subscription. The correction conditions a single grant write on the original stamp, subscription identity and account email, and ignores terminal subscriptions. A changed row triggers retry. after.log records 31 targeted passes. mise-corrected.log records 1328 passes.

The real grant and SDK signature verification ran with simulated Stripe retrieval and in-memory database operations. QA must independently grade event binding, interleavings, denied/error behavior, migration 065 and route removal. MER-024 still requires isolated staging with test credentials, real persistence, checkout, cancellation and replay. No production approval.

## Mandatory draft safeguard

The frozen v4 workflow reverses main PR #223, removing the draft restriction and ready_for_review trigger. Do not open a PR from the reconstructed v4 tree. The proposed successor also needs draft-gate.patch after correction.patch. The full suite above preceded this workflow-only restoration. lanes.log covers the restored environment definition (21 passes). Require byte equality with main at the specified base. A passed lane test alone does not establish draft protection.

    git apply qa/MER-021/draft-gate.patch
    git show 6010fb217046f8e5c55bee8b9488dd0966b69fbe:.github/workflows/staging.yml | cmp - .github/workflows/staging.yml
    node --test --import ./tests/helpers/register-alias.mjs tests/deploy-lanes.test.mjs

This does not authorize a staging run. Verify P2-2, the manual staging lane and exclusive use of the shared staging slot before proceeding.
