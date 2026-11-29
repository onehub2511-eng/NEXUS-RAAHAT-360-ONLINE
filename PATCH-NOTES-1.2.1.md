# NEXUS RAAHAT 360 — Release 1.2.1 patch notes

This patch addresses the independent source audit of Release 1.2.0.

## Fixed

1. **Browser ES-module syntax checks:** `npm run check` now parses the four browser ES modules using `node --input-type=module --check` via stdin, while the CommonJS server and test files continue to use `node --check`. No project-wide ESM mode is enabled, so backend `require()` remains valid.
2. **Node.js compatibility:** the minimum runtime is now Node.js `22.13.0`, the first Node 22 release where `node:sqlite` can be used without the earlier experimental startup flag. Both Windows launchers and the README enforce the same minimum.
3. **Weather health labels:** an Open-Meteo failure without a cached response is `UNAVAILABLE`, not `NOT CONFIGURED`; Open-Meteo forecast access does not require an API key.
4. **Source-health race:** the browser no longer overwrites server-side provider health with a transient client weather state before the weather request resolves. The server's cache-backed `/api/data-status` result is authoritative.
5. **Region inspector coverage:** warning/event rows are matched against both their `state` and `location` values, allowing SACHET, GDACS and USGS events with location-only fields to appear in regional counts when the location names the selected region.
6. **Inventory movement history:** `GET /api/resources/:id/movements` now validates the identifier and confirms the inventory item exists, returning `404` for malformed or nonexistent IDs rather than `200 []`.
7. **Export errors:** export failures now read the response as text, parse JSON when possible, and fall back to a bounded plain-text/HTTP error message for rate-limit and proxy responses.
8. **PowerShell launcher parity:** `Start-NEXUS.ps1` now runs `npm run check` and `npm test` before starting, matching the CMD launcher.

## Regression coverage

- Added checks for the Node runtime floor and browser ESM syntax-check command.
- Added checks for weather status classification and server-authoritative source health.
- Added checks for state/location matching and non-JSON export error handling.
- Extended the API smoke test to cover successful movement-history lookup plus `404` responses for missing and malformed resource IDs.

## Verification in the build environment

- `npm run check`: passed.
- Unit, schema, session and parser tests: **21/21 passed** on Node.js `22.16.0`.
- Full Express API smoke test: included but not executed in this build environment because npm dependency installation could not complete (registry/network timeout). Run `npm install` followed by `npm test` on the target Windows machine to perform the complete integration run.
