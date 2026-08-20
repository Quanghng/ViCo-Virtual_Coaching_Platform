---
name: test-and-fix
description: "Runs tests and automatically patches failures."
---

1. Execute test suites (`pytest` and `npm run test`).
2. If any test fails, analyze the failure traceback.
3. Patch the relevant backend or frontend file.
4. Re-run tests to confirm the fix passes cleanly.