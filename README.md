# NEXUS RAAHAT 360

**National Intelligence. Geographic Awareness. Coordinated Response.**

## Release 1.2.6

- Made the Command Centre the default landing experience; the Project overview remains available as a separate navigation page.
- Added a universal cross-module search panel for regions, incidents, published warnings, news coverage, weather reference locations, inventory, tasks and recovery cases.
- Added keyboard-first navigation, a skip-to-content link, refined view/modal/search transitions, and reduced-motion support.
- Updated the UI integrity suite for the new default route, search interactions and motion accessibility.

An independent multi-hazard awareness and coordination application. The system combines live public information feeds with a persistent local workflow for reports, reviewer decisions, relief inventory, resource requests, response tasks and recovery milestones.

> **Important positioning:** NEXUS RAAHAT 360 is an independent educational / exhibition awareness platform. It is **not** an official Government of India, NDMA, IMD, state-government, district-administration or emergency-response service. It is not an emergency hotline, official alert authority or dispatch service. A `VERIFIED` report means only that a platform reviewer changed its status in this application; it does not constitute government confirmation. Do not use this application as the sole basis for emergency decisions. In an emergency, follow local authorities and official agency channels.

## Release 1.2.4

- Added a new Project overview landing page with a live interactive India map, Windows CMD quick-start instructions, system architecture summary, data-source/credential register and responsible-use limitations.
- Replaced the front-page schematic map with a separate Leaflet map instance. The overview map and full map now have independent map state, layers, markers and resize handling.
- Added an original compass-and-connected-nodes SVG identity mark and applied it consistently to the browser favicon, sidebar, overview and About page.
- Reworked the About page into five structured sections: identity and scope, system architecture, data provenance and interpretation, record handling and access, and limitations/responsible use.
- Updated the interface palette to institutional navy, teal, information blue, warning amber/red and a light slate background with a coordinated dark theme.
- Fixed the source-health refresh sequence so provider fetches complete before the server-side cache health endpoint is read and displayed.
- Added a GDELT secondary query if the first valid news query returns no usable article records, and standardised national multi-location Open-Meteo forecast timestamps to Asia/Kolkata.
- Added UI integrity tests for the landing map, navigation, logo asset, provider register, About sections and version metadata.
- No demo switch, mock incidents, fabricated weather values or seeded inventory were added. NASA FIRMS remains optional and requires a privately stored provider-issued MAP_KEY.

## Release 1.2.2

- Corrected the inventory smoke-test expectation. Creating a resource with an initial quantity greater than zero intentionally creates one `OPENING BALANCE` movement; the integration test now asserts the movement type and quantity rather than expecting an empty history.
- No runtime inventory behaviour or database schema changed in this patch.

## Release 1.2.1

- Responsive institutional interface with a revised forest-slate palette, desktop/tablet/mobile layouts, collapsible navigation, global search and filters, theme switch, modal workflows, toast messages and print views.
- National command centre with KPIs backed by actual application database records.
- Leaflet interactive India map with live OpenStreetMap tiles, visible attribution, automatic Carto tile fallback, zoom/pan, selectable layers and source-linked popups. It includes reference points for 28 States and 8 Union Territories. State/UT capital points are geographic references, not administrative boundaries or dispatch coordinates.
- Weather forecast/model data from Open-Meteo; official IMD city forecast and current station observations are displayed separately.
- IMD district warnings and nowcasts plus NDMA SACHET national CAP/RSS alerts.
- GDACS global hazard events filtered for India and nearby waters; USGS ComCat earthquake events in the India region.
- GDELT DOC 2.0 news/media search. News is media coverage, not an official warning or verified incident.
- Optional NASA FIRMS VIIRS satellite hotspot detections. A private NASA FIRMS `MAP_KEY` is required; satellite hotspots are not ground-confirmed fires.
- Air-quality model output from Open-Meteo.
- Provider-specific health status, last successful retrieval, SQLite caching, stale-data labeling and graceful unavailable states. The UI does not invent substitute readings or synthetic incident records.
- Public incident intake with generated tracking IDs; new submissions always start `UNVERIFIED`. Reporter contact details are stored separately from public incident output.
- Reviewer sign-in, password hashing, SQLite-backed sessions, CSRF checks, rate limiting and audit history.
- Relief inventory and requests with transaction-protected allocations and checks preventing negative stock.
- Response tasks, task event history, recovery cases and milestones.
- Stored-record analytics, Chart.js visualizations with a native fallback, reviewer-only JSON/CSV exports and print-friendly views.
- An empty first-run database. There is **no demo mode, no seeded sample incidents, no synthetic weather fallback and no fabricated inventory**.

## Project overview and first run

The application opens on the **Command Centre**. The **Project overview** page remains available from the sidebar. It contains a live Leaflet map with independent state from the full map page, the Windows CMD quick start, architecture notes, provider roles and credential requirements. The About page contains five governance sections covering scope, architecture, provenance, record handling and limitations.

For a new Windows installation, open CMD in the extracted project folder:

```cmd
copy .env.example .env
notepad .env
npm install
npm run check
npm test
npm start
```

Use Node.js 22.13.0 or newer. Keep `.env` private. The reviewer username/password and session secret must be replaced with unique values before exposing the application to a network. The default local URL is `http://localhost:3000`. For ordinary later launches, use only `npm start`.

## API credentials and provider notes

| Provider | App key required? | Role / setup |
|---|---|---|
| Open-Meteo Forecast and Air Quality | No | Forecast/model output and modelled air-quality values for the 36 reference locations. |
| IMD public API reference endpoints | No key is hard-coded; provider access may apply | The published reference lists city forecast, current weather, district-warning and district-nowcast URLs. The IMD API portal may apply account or access controls; this application does not guess an undocumented token/header format. |
| NDMA SACHET RSS/CAP | No | Configurable by `SACHET_RSS_URL` in `.env`; default is the published India RSS feed. |
| GDACS | No | Global geospatial event catalogue. |
| USGS ComCat | No | Earthquake catalogue. |
| GDELT DOC 2.0 | No | Public news/media search. |
| NASA FIRMS | **Yes** | Requires a NASA-issued free `MAP_KEY`; set `NASA_FIRMS_MAP_KEY` in `.env`. Never paste it into browser code or share it. |
| OpenStreetMap / CARTO | No app API key | Tile providers are best-effort. Visible attribution, fair-use and tile caching requirements apply; this is not a guaranteed emergency mapping service. |

A key cannot be generated by this project. Obtain an optional NASA FIRMS key from its official provider and store it privately. NASA documents the Area API path and free MAP_KEY requirement. The IMD API reference publishes direct endpoints, while its separate API management portal offers account/API exploration; because the reference does not document a required request header, this project does not invent one. If IMD returns an access-denied response, check the official portal/account requirements and use the provider health detail shown in NEXUS. If a provider does not return data, check its source status and original provider site rather than entering a made-up key.

## Live data sources

The application requests public provider endpoints server-side. API credentials, where needed, remain in `.env` and are not embedded in browser JavaScript.

| Feed | Provider / source type | Key needed | Important interpretation |
|---|---|---:|---|
| Current station observations | India Meteorological Department (IMD) | No separate key configured in this app | Observations and timestamps as supplied by IMD; station coverage and fields vary. |
| City forecast | IMD | No separate key configured in this app | Official forecast feed fields; see IMD source timestamp and bulletin. |
| District warnings / nowcasts | IMD | No separate key configured in this app | Official district-level meteorological products. |
| National warnings | NDMA SACHET CAP/RSS | No | National CAP/RSS source; individual records link back to source pages/bulletins when available. |
| Forecast and air quality | Open-Meteo | No | Numerical weather / air-quality model output, not official IMD observation or warning. |
| Global hazard events | GDACS | No | Geospatial event records filtered to India region and nearby waters. |
| Earthquakes | USGS ComCat | No | Earthquake catalogue entries, not local evacuation or impact warnings. |
| News coverage | GDELT DOC 2.0 | No | Media coverage search; publisher is the original source. Not an official alert feed. |
| Satellite hotspots | NASA FIRMS VIIRS | **Yes, optional** | Satellite hotspot detections; a detection is not independently confirmed as a ground fire. |
| Basemap tiles | OpenStreetMap; Carto fallback | No | Third-party map tile availability is best-effort and has no service guarantee. Attribution is included in the map. |

Provider availability can change. If a feed is inaccessible, blocked, rate-limited or returns an unexpected format, its status is displayed as `UNAVAILABLE` or `STALE`; the application keeps the last successful cached response where available. A successful HTTP response does not by itself mean that the provider has issued an emergency alert. Always open the original source for authoritative details.

### Source documentation

- IMD API reference: <https://api.imd.gov.in/public/api_reference.html>
- IMD API management portal: <https://api.imd.gov.in/public/>
- IMD city forecast portal: <https://city.imd.gov.in/>
- NDMA SACHET: <https://sachet.ndma.gov.in/>
- Open-Meteo API documentation: <https://open-meteo.com/en/docs>
- GDACS API information: <https://www.gdacs.org/Knowledge/>
- USGS Earthquake Catalog API: <https://earthquake.usgs.gov/fdsnws/event/1/>
- GDELT DOC API: <https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/>
- NASA FIRMS: <https://firms.modaps.eosdis.nasa.gov/api/area/>
- OpenStreetMap tile usage policy: <https://operations.osmfoundation.org/policies/tiles/>

## Requirements

- Windows 11, macOS or Linux.
- Node.js **22.13.0 or newer** and npm.
- Internet access for external feeds and CDN-hosted Leaflet / Chart.js assets.
- A writable local project directory. For production, mount a persistent writable disk for SQLite.

## Windows 11 setup using Command Prompt (CMD)

The commands below are for **CMD**, not PowerShell.

1. Extract the ZIP into a normal writable folder, for example `C:\Users\YourUser\Downloads\NEXUS-RAAHAT-360`.
2. Open Command Prompt in the extracted `nexus-raahat-360` folder.
3. Check your Node.js and npm versions:

   ```cmd
   node -v
   npm -v
   ```

   `node -v` must show `v22.13.0` or newer (Node.js 24 LTS is also recommended).

4. Create your private environment file and open it:

   ```cmd
   copy /Y .env.example .env
   notepad .env
   ```

5. In `.env`, replace the sample values with a unique reviewer username, your own strong password (at least 12 characters), and a random session secret (at least 48 characters). Generate a secret with:

   ```cmd
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```

   Paste the output after `SESSION_SECRET=`. Keep `.env` private. Do not post it in screenshots, chats, GitHub or public hosting logs.

6. Save and close Notepad, then install dependencies:

   ```cmd
   npm install
   ```

7. Run all configured checks and tests:

   ```cmd
   npm run check
   npm test
   ```

8. Start the application:

   ```cmd
   npm start
   ```

9. Open <http://localhost:3000> in your browser.

### One-click CMD launcher

You can run `Start-NEXUS.cmd` by double-clicking it or by entering:

```cmd
Start-NEXUS.cmd
```

The Windows CMD and PowerShell launchers check Node.js, create `.env` from `.env.example` if needed, prompt you to configure the initial reviewer credentials, install npm dependencies if needed, run `npm run check` and `npm test`, then start the app. If a check fails, do not ignore it; read the terminal output and resolve the error first.

### Optional NASA FIRMS key

NASA FIRMS is optional. Without its key, the interface shows `NOT CONFIGURED` and no hotspot data is fabricated. To enable it, obtain a provider `MAP_KEY` from the NASA FIRMS API portal using an account managed by a parent, guardian or teacher where required. Add it only to the private `.env` file:

```env
NASA_FIRMS_MAP_KEY=YOUR_PRIVATE_MAP_KEY
```

Save `.env` and restart the app. The key is read only by the backend. Never paste it into `public/`, `index.html`, browser JavaScript, a public repository or a screenshot.

## Phone access on the same Wi-Fi

1. Start NEXUS on the laptop.
2. Run `ipconfig` in CMD and note the laptop's IPv4 address on the active Wi-Fi adapter.
3. On a phone connected to the same Wi-Fi network, open `http://LAPTOP-IP:3000` (replace `LAPTOP-IP` with that address).
4. If Windows Firewall asks, allow Node.js only on a trusted **Private network**.

This is for a trusted local network demonstration only. Do not expose the development server directly to the public internet. For external access, deploy behind HTTPS with production cookies, a persistent disk, restricted access and a security review.

## Environment variables

| Variable | Purpose |
|---|---|
| `PORT` | Local HTTP port; defaults to `3000`. |
| `NODE_ENV` | Use `production` behind HTTPS for a real deployment. |
| `SESSION_SECRET` | Random session-signing secret; at least 48 characters in production. |
| `ADMIN_USERNAME` | Initial reviewer username. |
| `ADMIN_PASSWORD` | Initial reviewer password; at least 12 characters. |
| `SACHET_RSS_URL` | Optional SACHET RSS feed override; defaults to the all-India feed. |
| `NASA_FIRMS_MAP_KEY` | Optional private key for NASA FIRMS satellite hotspot retrieval. |
| `APP_DATA_DIR` | Optional persistent directory for the SQLite database. |
| `APP_ORIGIN` | Reserved for deployment-origin configuration; not required for local `localhost:3000` operation in this build. |

For production deployment, set `NODE_ENV=production`, configure HTTPS and a strong `SESSION_SECRET`, use a private persistent disk for `APP_DATA_DIR`, and restrict reviewer access. This SQLite build is intended for a single application instance. Before scaling horizontally or using it for operational public services, move to managed PostgreSQL and a shared session store and complete professional security, privacy, resilience and operational reviews.

## Data and workflow rules

- The first-run database is empty. External feeds are not copied into the incident database.
- Public incident submissions receive a tracking ID and start as `UNVERIFIED`.
- Reporter contact data is held separately and is not returned by public incident-list/tracking responses.
- `VERIFIED` is an internal platform review status only.
- Reviewer-only screens/actions are protected by session authentication and CSRF checks.
- Inventory allocations are validated transactionally; negative quantities and over-allocation are rejected.
- External feed caches retain successful provider responses. A stale cache is always labelled stale, not presented as a fresh response.
- Geospatial alert markers are only placed when the source provides a valid point, circle or polygon from which a reference centroid can be derived. Records without coordinates remain in the list; the map does not place them at `(0, 0)`.
- IMD, SACHET, GDACS, USGS, news media, model forecasts and platform-submitted reports are kept as separate source types. They are not treated as equivalent levels of verification.

## Tests and release verification

```cmd
npm run check
npm test
```

- `npm run check` runs CommonJS syntax checks for the backend and tests, and explicit ES-module syntax checks for browser JavaScript. Node.js 22.13.0+ is required because the test suite uses the unflagged `node:sqlite` module.
- The unit suite checks RSS/CAP parsing, IMD field normalisation, GDACS GeoJSON, USGS events, NASA FIRMS CSV parsing, GDELT article links, the 36-region catalogue, static UI references and SQLite session-store behavior.
- The integration suite starts an isolated Express server with a temporary SQLite database and tests incident submission, reviewer login, review status changes, inventory transactions, negative-stock rejection, tasks, recovery cases and export access.

External API providers and map tile services are third-party systems. Automated local tests validate our parsing and application logic; they do not guarantee that external providers will be online at the time of a presentation. After setup, check the **Data Source Health** page and open original provider links for a real-world acceptance check.

## Project structure

```text
nexus-raahat-360/
├─ data/                         # State/UT catalogue; runtime SQLite file is ignored
├─ lib/
│  ├─ live-intelligence.js        # External feed parsers/normalisers
│  └─ sqlite-session-store.js     # Persistent express-session store
├─ public/
│  ├─ data/regions.json           # 28 States + 8 UT reference coordinates
│  ├─ js/main.js                  # UI, API client and workflows
│  ├─ js/live-map.js              # Leaflet live map and source overlays
│  ├─ js/map.js                   # SVG reference locator helper
│  ├─ js/state-data.js             # State / UT catalogue helper
│  ├─ index.html
│  └─ styles.css                  # Responsive forest-slate theme
├─ tests/
│  ├─ live-intelligence.test.js   # External provider parser tests
│  ├─ schema.test.js              # Catalogue and UI consistency checks
│  ├─ session-store.test.js       # SQLite session-store tests
│  └─ smoke.test.js               # Express + SQLite integration tests
├─ Start-NEXUS.cmd                # Windows CMD setup / test / launch
├─ Start-NEXUS.ps1                # PowerShell setup / launch alternative
├─ server.js                      # Express API, live feed clients, auth and SQLite
├─ .env.example
├─ package.json
└─ README.md
```

## Final acceptance checklist

- [ ] Configure `.env` with private reviewer credentials and session secret.
- [ ] Run `npm install`, `npm run check`, `npm test` and `npm start`.
- [ ] Sign in to the reviewer panel and confirm that first-run records are empty.
- [ ] Submit a report and confirm its status begins `UNVERIFIED`.
- [ ] Confirm public report responses do not expose reporter contact details.
- [ ] Check each live provider status; verify source links and timestamps.
- [ ] Confirm map attribution is visible and tile fallback behaves on a restricted network.
- [ ] Test sidebar, filters, tables, modals, charts, print, dark mode and forms on desktop and mobile.
- [ ] Keep the independence disclaimer visible in the header, footer and About page.


## Release 1.2.4 additions
- Command Centre now uses the same independent live Leaflet map engine as the full map page.
- Incident submission supports an optional draggable map pin; coordinates are validated on the server and rounded to two decimals in public records. Existing SQLite databases are migrated automatically.
- Added a generated Situation Report (SitRep) print view; use the browser print dialog and choose Save as PDF.
- Updated primary button contrast, architecture flow arrows and initial weather provider status label.


## Release 1.2.5 additions

- Command Centre uses its own live Leaflet map instance and invalidates it when the view becomes visible; no schematic fallback is substituted if Leaflet is unavailable.
- Incident intake includes an optional map pin and a user-initiated browser location request. Exact submitted coordinates remain reviewer-only; public responses round coordinates.
- Added reviewer-only `GET /api/export/incidents.geojson`; it excludes reporter contact details and free-text descriptions and uses null geometry when no pin was supplied.
- Added a reviewer-only Audit Trail that merges incident events, inventory movements and task events.
- Command Centre provides a one-click Print SitRep action.
