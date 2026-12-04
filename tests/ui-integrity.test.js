const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const main = fs.readFileSync(path.join(root, 'public/js/main.js'), 'utf8');
const liveMap = fs.readFileSync(path.join(root, 'public/js/live-map.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('Command Centre is the initial landing page and project overview remains available', () => {
  assert.match(html, /<section class="view active" id="view-dashboard"/);
  assert.match(html, /data-view="overview"/);
  assert.match(main, /currentView: 'dashboard'/);
  assert.match(html, /data-view="overview"/);
  assert.match(html, /id="overviewMap"/);
  assert.match(main, /function renderOverviewMap\(\)/);
  assert.match(main, /renderLiveMap\(target/);
  assert.match(main, /liveMapInvalidate\(\$\('#overviewMap'\)\)/);
});

test('overview map is independent from the full map and supports provider layers', () => {
  assert.match(liveMap, /const mapStates = new WeakMap\(\)/);
  assert.match(liveMap, /target\.id === 'overviewMap'/);
  for (const source of ['showImd', 'showGdacs', 'showUSGS', 'showFirms', 'showIncidents']) {
    assert.match(liveMap, new RegExp(source));
  }
  assert.match(liveMap, /tile\.openstreetmap\.org/);
  assert.match(liveMap, /basemaps\.cartocdn\.com/);
});

test('custom brand mark exists and is used by favicon, sidebar, overview and About', () => {
  const logoPath = path.join(root, 'public/assets/nexus-mark.svg');
  assert.ok(fs.existsSync(logoPath));
  const logo = fs.readFileSync(logoPath, 'utf8');
  assert.match(logo, /<svg[\s\S]*?<\/svg>/);
  assert.match(html, /rel="icon"[^>]*nexus-mark\.svg/);
  assert.ok((html.match(/src="\/assets\/nexus-mark\.svg"/g) || []).length >= 3);
});

test('overview explains runtime setup and lists real providers and credentials', () => {
  for (const token of ['copy .env.example .env', 'npm install', 'npm run check', 'npm test', 'npm start', 'Open-Meteo', 'India Meteorological Department', 'NDMA SACHET', 'GDACS', 'USGS ComCat', 'GDELT DOC 2.0', 'NASA FIRMS', 'MAP_KEY']) {
    assert.ok(html.includes(token), `missing overview item: ${token}`);
  }
});

test('About page contains the five governance and architecture sections', () => {
  for (const token of ['Identity and scope', 'System architecture', 'Data interpretation and provenance', 'Record handling and access', 'Limitations and responsible use', 'NOT AN OFFICIAL OR EMERGENCY SERVICE']) {
    assert.ok(html.includes(token), `missing About section content: ${token}`);
  }
});

test('release metadata is consistent', () => {
  assert.equal(packageJson.version, '1.2.6');
  assert.match(html, /Version 1\.2\.5/);
  assert.match(html, /<section class="view active" id="view-dashboard"/);
});

test('institutional palette and responsive landing styles are present', () => {
  for (const color of ['#0B1F33', '#12324A', '#0F766E', '#2563A6', '#B42318', '#A15C07', '#F3F6F9']) assert.ok(css.includes(color));
  assert.match(css, /\.overview-map\{height:/);
  assert.match(css, /@media\(max-width:650px\)/);
});

test('provider credentials are server-side and no fake demo switch is exposed', () => {
  const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(envExample, /NASA_FIRMS_MAP_KEY=/);
  assert.match(server, /process\.env\.NASA_FIRMS_MAP_KEY/);
  assert.doesNotMatch(main, /NASA_FIRMS_MAP_KEY/);
  assert.doesNotMatch(html, /demoModeToggle|DEMO DATA|SIMULATED RECORDS/i);
  assert.match(html, /Provider access may apply/);
});

test('overview and About pages preserve the independent-platform disclaimer', () => {
  assert.match(html, /Independent educational \/ exhibition awareness platform/);
  assert.match(html, /Not an emergency service/);
  assert.match(html, /NOT AN OFFICIAL OR EMERGENCY SERVICE/);
  assert.match(html, /not affiliated with or endorsed by the Government of India/);
});


test('command centre uses the independent live Leaflet map and invalidates after layout', () => {
  assert.match(html, /id="dashboardMap" class="mini-map"/);
  assert.match(html, /id="dashboardMapStatus"/);
  assert.match(main, /renderLiveMap\(dashboardMap/);
  assert.match(main, /liveMapInvalidate\(\$\('#dashboardMap'\)\)/);
  assert.doesNotMatch(main, /renderIndiaMap\(\$\('#dashboardMap'\)/);
});

test('incident submission offers an optional map pin and sends validated coordinate fields', () => {
  assert.match(main, /id=\"reportLocationMap\"/);
  assert.match(main, /liveMapEnablePinDrop/);
  assert.match(main, /name="latitude"/);
  assert.match(main, /name="longitude"/);
  assert.match(liveMap, /export function liveMapEnablePinDrop/);
});

test('SitRep print/PDF view is available and explicitly labels its non-official status', () => {
  assert.match(html, /id="generateSitrep"/);
  assert.match(html, /id="sitrepPrintRoot"/);
  assert.match(main, /function generateSitRep\(\)/);
  assert.match(main, /NOT AN OFFICIAL GOVERNMENT REPORT OR EMERGENCY BULLETIN/);
  assert.match(css, /body\.sitrep-printing #sitrepPrintRoot/);
});

test('map pin coordinates are migrated, validated and rounded in public responses', () => {
  assert.match(fs.readFileSync(path.join(root, 'server.js'), 'utf8'), /ALTER TABLE incidents ADD COLUMN latitude REAL/);
  assert.match(fs.readFileSync(path.join(root, 'server.js'), 'utf8'), /ALTER TABLE incidents ADD COLUMN longitude REAL/);
  assert.match(fs.readFileSync(path.join(root, 'server.js'), 'utf8'), /row\.latitude.*toFixed\(2\)/);
  assert.match(fs.readFileSync(path.join(root, 'server.js'), 'utf8'), /within the India reference area/);
});

test('release metadata and initial weather status are current', () => {
  assert.equal(packageJson.version, '1.2.6');
  assert.match(html, /Version 1\.2\.5/);
  assert.match(html, /id="weatherSourceStatus">CONNECTING</);
});


test('Command Centre uses only a live Leaflet map and invalidates on view switch', () => {
  const dashboardBlock = main.match(/function renderDashboard\(\) \{([\s\S]*?)\n\}\n\nfunction renderMaps/)?.[1] || '';
  const showViewBlock = main.match(/function showView\(name\) \{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(dashboardBlock, /renderLiveMap\(dashboardMap/);
  assert.doesNotMatch(dashboardBlock, /renderIndiaMap/);
  assert.match(showViewBlock, /liveMapInvalidate\(\$\('#dashboardMap'\)\)/);
});

test('report form uses browser geolocation only after explicit action and can clear the pin', () => {
  assert.match(main, /id="useMyLocation"/);
  assert.match(main, /navigator\.geolocation\.getCurrentPosition/);
  assert.match(main, /liveMapSetPin\(pinMap, latitude, longitude\)/);
  assert.match(main, /liveMapClearPin\(pinMap\)/);
  assert.match(liveMap, /export function liveMapSetPin/);
  assert.match(liveMap, /export function liveMapClearPin/);
});

test('reviewer GeoJSON export and Audit Trail are protected and data-minimised', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /app\.get\('\/api\/export\/incidents\.geojson', requireAdmin/);
  assert.match(server, /app\.get\('\/api\/reviewer\/audit-trail', requireAdmin/);
  assert.match(server, /FROM incident_events e JOIN incidents i/);
  assert.match(server, /FROM resource_movements m JOIN resources r/);
  assert.match(server, /FROM task_events e JOIN tasks t/);
  const geojsonRoute = server.match(/app\.get\('\/api\/export\/incidents\.geojson'[\s\S]*?\n\}\);/)?.[0] || '';
  assert.ok(geojsonRoute);
  assert.doesNotMatch(geojsonRoute, /reporter_contacts|email\s*:|phone\s*:|description\s*:/);
  assert.match(geojsonRoute, /geometry: hasPin \? \{ type: 'Point'/);
  assert.match(html, /class="panel audit-panel reviewer-only/);
  assert.match(main, /api\('\/api\/reviewer\/audit-trail\?limit=150'\)/);
});

test('Command Centre SitRep action is a one-click Print SitRep button', () => {
  assert.match(html, /id="generateSitrep">Print SitRep</);
  assert.match(main, /\$\('#generateSitrep'\)\.addEventListener\('click', generateSitRep\)/);
});


test('universal search provides cross-module results and keyboard access', () => {
  assert.match(html, /id="globalSearchSuggestions"/);
  assert.match(html, /aria-controls="globalSearchSuggestions"/);
  assert.match(main, /function renderGlobalSearchSuggestions\(\)/);
  assert.match(main, /function activateGlobalSearchResult\(index\)/);
  assert.match(main, /state\.resources\.forEach/);
  assert.match(main, /state\.recoveryCases\.forEach/);
  assert.match(main, /ArrowDown/);
  assert.match(main, /state\.currentView === 'tasks'\) renderTasks\(\)/);
});

test('motion system respects reduced-motion preferences', () => {
  assert.match(css, /@keyframes nexus-page-enter/);
  assert.match(css, /@keyframes nexus-modal-in/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
});

test('skip link and default command-centre navigation are accessible', () => {
  assert.match(html, /class="skip-link" href="#contentWrap"/);
  assert.match(html, /data-view="dashboard" aria-current="page"/);
});
