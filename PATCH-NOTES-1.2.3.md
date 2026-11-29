# NEXUS RAAHAT 360 — Release 1.2.3

## Product and interface updates

- Added **Project overview** as the initial page. It explains the product purpose, how to start it from Windows Command Prompt, the high-level architecture, provider roles and the platform's limitations.
- Replaced the front-page schematic drawing with a separate interactive Leaflet map. The overview map and full map use independent Leaflet instances and layer state.
- Kept a static India reference-map fallback for cases where the Leaflet CDN is unavailable. If map tiles fail, geographic reference markers remain available and the map displays a tile-unavailable notice instead of broken tile icons.
- Added an original compass / shield / connected-nodes SVG identity mark for the browser favicon, sidebar, overview and About page.
- Reorganised the About page into five clearly numbered sections: identity and scope; system architecture; data interpretation and provenance; record handling and access; and limitations / responsible use.
- Applied the coordinated institutional navy, teal, slate, information-blue, warning-amber and warning-red palette with responsive desktop, tablet and mobile layouts.

## Feed and map handling

- Fixed source-health recheck ordering: provider refreshes complete before the application reads and renders the server-side cache health endpoint.
- Added a second, broader GDELT DOC 2.0 query when the first query is valid but returns no usable articles.
- Standardised multi-location Open-Meteo forecast timezone handling to `Asia/Kolkata`.
- Kept weather model output, IMD station observations, IMD city forecast, IMD / NDMA warnings, GDACS events, USGS earthquakes, GDELT media coverage and NASA satellite detections as distinct source types.
- Kept provider credentials on the server. NASA FIRMS is optional and requires a provider-issued `MAP_KEY`; it is read from `NASA_FIRMS_MAP_KEY` in `.env` only.
- Did not add a guessed IMD token or header. The IMD API reference publishes endpoint URLs, while the separate API management portal may apply account or access controls. The current public reference does not document an authentication header for the listed calls; access-denied responses remain visible as provider health errors rather than being hidden.
- No demo mode, mock alerts, seeded incidents, fake weather values or fabricated inventory has been added.

## Documentation

- Updated the README provider/key matrix and added the current IMD API management portal reference.
- Added quick-start instructions in the application itself for Windows CMD.
- Documented that OpenStreetMap tile service is best-effort and requires attribution / policy-compliant use.

## Verification performed in this build environment

- `npm run check` — passed (exit code 0).
- `npm run test:unit` — passed (30/30 tests).
- HTML parse — passed; 12 application views and 122 unique IDs.
- CSS parse — 655 top-level rules, zero parser errors.
- Local asset audit — zero missing root-relative assets.
- `npm test` — the 30 unit tests passed, but the full Express API smoke test could not launch because this build environment has no installed npm dependencies (`dotenv` is missing). The package registry/network was unavailable for installing dependencies here. Run `npm install` and then `npm test` on the target Windows laptop to execute the end-to-end API workflow test.

## Important operating boundary

NEXUS RAAHAT 360 is an independent educational / exhibition awareness platform. It is not affiliated with or endorsed by the Government of India, NDMA, IMD or an emergency-response authority. It is not an emergency hotline, official alert issuer, dispatch system or verified field-intelligence network. Always consult the original provider bulletin and follow local authority instructions.
