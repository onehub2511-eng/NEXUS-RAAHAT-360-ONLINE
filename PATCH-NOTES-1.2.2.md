# NEXUS RAAHAT 360 — Release 1.2.2 patch notes

## Fixed

- Corrected `tests/smoke.test.js` to match the documented inventory accounting behaviour. When a resource is created with `quantity: 5`, the API creates exactly one `OPENING BALANCE` movement with quantity `5`. The test now asserts those facts instead of expecting an empty movement history.
- This is a test-only correction. Runtime routes, database schema, inventory calculations and user-facing behaviour are unchanged from 1.2.1.

## Verification in the build environment

- `npm run check`: passed with exit code 0.
- Parser, schema, UI, and SQLite session tests: **21/21 passed**.
- `npm test`: the Express smoke test could not launch because this build environment has no installed dependencies (`dotenv` was not found). An npm dependency installation attempt timed out while accessing the registry. The updated smoke-test assertion itself now matches the inventory route contract; complete integration verification must be run after `npm install` on the target machine.

## Run the complete verification on Windows

```cmd
npm install
npm run check
npm test
```

Use Node.js 22.13.0 or newer.
