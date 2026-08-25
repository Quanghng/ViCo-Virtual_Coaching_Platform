---
name: test-and-fix
description: "Runs tests and automatically patches failures."
---

1. Execute test suites (`pytest` and `npm run test`).
2. If any test fails, analyze the failure traceback.
3. Patch the relevant backend or frontend file. When the failure involves the media lifecycle, event topology, or model constraints, cross-check the intended behavior against [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md) and [README.md](../../README.md) before patching.
4. Re-run tests to confirm the fix passes cleanly.