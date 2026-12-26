# MaoDo candidate source acceptance gate

This workflow is a PR check, not a deploy. The separate synthetic fixture demonstrates the testing machinery only; this test instead exercises **the actual checked-out MaoDo index.html/catalog.js/catalog.css/Admin.html** through browser mocks, plus the actual backend source via the existing offline Node regression suite.

## Guarantees and limits
- A same-repository PR against main triggers isolated standard Ubuntu runner, timeout 12 min, content read permission, no persisted checkout credentials, no secrets, no GitHub or Apps Script write, no deployment. It executes code from the actual PR merge ref; review workflow and test changes as source.
- No path filter on the real PR gate (future required status checks otherwise can remain pending on unrelated changes). A public fork fails at the scope guard before checkout. Existing manual deploy workflow remains untouched.
- Browser routes intercept every request and return local source or synthetic API responses; service workers blocked. Unexpected request or RPC aborts and fails. Synthetic mock order requests only; response-loss retry must replay the same ID/payload and mock reservation set must contain one ID. No live order, actual stock, payment, customer data, or email.
- Repeat on desktop and mobile. Frontend shared inventory/unknown-stock gate and cart retry are tested. Admin bootstrap and read-only mock RPCs tested; backend stock/ledger/FEFO/cancel/admin guards exercised by actual source Node tests. This does not assert live Google Apps Script identity, concurrency, deployment, payment, real inventory, or a second admin.
- Version contract currently verified for main at 6e573eece6f3160a545d5256272197c32f35f6d9 (Admin/backend V539.17, CSS53928/JS53929; CSS and JS need not use same number). Future schema changes must update the test in reviewed PR, not weaken assertions.
- Local shell Chromium unavailable; official matching Playwright 1.65.2 + Chromium on hosted GitHub Actions passed the actual-source desktop and mobile storefront/admin checks on draft PR #3, run 51897122921, head 15f333dc6dd174d5b23543f48d346d22c5057e36. No paid API. Production deployment is not validated.
- Main currently has only .github/workflows/maodo-test.yml (manual echo; keep unchanged). Repo rulesets read empty; branch protection read denied. Do not claim merge enforcement. After this candidate PR passes, require status check `MaoDo isolated acceptance (no live services)` separately only with user authorization and review of any branch rules.
- Initial trial: seven guidance and CI files are isolated on same-repository draft PR #3 against main. The first CI run rejected an intentionally hidden desktop purchase button; test was corrected to exercise the visible product details UI without relaxing the assertions. A docs-only change must still run the full PR gate. Verify the exact workflow head and run before any merge. No PR #2 modifications or merge; do not call production deployment. Standard hosted public-runner usage is free subject to GitHub service limits; verify runner type and budget first.
- Never apply the fixture workflow and real PR gate simultaneously as mandatory duplicate checks.

## Local run (repo root)
```
node --check catalog.js
node --check < tools/orders/Code.gs
node --check tools/orders/tests/check-v536.cjs
node tools/orders/tests/check-v536.cjs
python -m pip install playwright==1.65.2
python -m playwright install --with-deps chromium
PYTHONDONTWRITEBYTECODE=1 python -m unittest discover -s tools/ci -p test_maodo_acceptance.py -v
python tools/ci/maodo_acceptance.py
```
