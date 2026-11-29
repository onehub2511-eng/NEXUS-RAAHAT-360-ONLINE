const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const root = path.resolve(__dirname, '..');
const serverSource = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const schemaMatch = serverSource.match(/db\.exec\(`([\s\S]*?)`\);/);

test('SQLite schema creates the full empty workspace with integrity constraints', () => {
  assert.ok(schemaMatch, 'database schema block must exist in server.js');
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON');
    db.exec(schemaMatch[1]);
    const tableNames = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name);
    for (const expected of ['sessions','admins','incidents','reporter_contacts','incident_events','resources','resource_movements','resource_requests','tasks','task_events','recovery_cases','recovery_milestones','weather_cache','external_cache']) {
      assert.ok(tableNames.includes(expected), `missing ${expected} table`);
    }
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(row => row.name);
    for (const expected of ['idx_incident_events_created','idx_resource_movements_created','idx_task_events_created']) assert.ok(indexes.includes(expected), `missing index ${expected}`);
    const incidentColumns = db.prepare('PRAGMA table_info(incidents)').all().map(column => column.name);
    assert.ok(incidentColumns.includes('latitude'));
    assert.ok(incidentColumns.includes('longitude'));
    const emptyIncidents = db.prepare('SELECT COUNT(*) AS count FROM incidents').get().count;
    const emptyResources = db.prepare('SELECT COUNT(*) AS count FROM resources').get().count;
    assert.equal(emptyIncidents, 0, 'first run contains no seeded incidents');
    assert.equal(emptyResources, 0, 'first run contains no seeded stock');

    const timestamp = new Date().toISOString();
    const resourceId = db.prepare('INSERT INTO resources(name,category,unit,quantity,threshold,location,updated_at) VALUES(?,?,?,?,?,?,?)')
      .run('Water packs','Water','packs',5,2,'Test location',timestamp).lastInsertRowid;
    assert.throws(() => db.prepare('UPDATE resources SET quantity=-1 WHERE id=?').run(resourceId), /CHECK constraint failed/);
    assert.equal(db.prepare('SELECT quantity FROM resources WHERE id=?').get(resourceId).quantity, 5);

    const requestId = db.prepare(`INSERT INTO resource_requests(item,category,quantity,state,locality,need,status,allocated_quantity,created_at,updated_at)
      VALUES(?,?,?,?,?,?,'PENDING',0,?,?)`).run('Water packs','Water',3,'Assam','Test locality','A test request with enough detail.',timestamp,timestamp).lastInsertRowid;
    db.prepare('UPDATE resources SET quantity=quantity-2 WHERE id=? AND quantity>=2').run(resourceId);
    db.prepare("UPDATE resource_requests SET allocated_quantity=2,status='PARTIALLY FULFILLED' WHERE id=?").run(requestId);
    assert.equal(db.prepare('SELECT quantity FROM resources WHERE id=?').get(resourceId).quantity, 3);
    assert.equal(db.prepare('SELECT status FROM resource_requests WHERE id=?').get(requestId).status, 'PARTIALLY FULFILLED');

    const recoveryId = db.prepare('INSERT INTO recovery_cases(title,state,locality,status,created_at,updated_at) VALUES(?,?,?,?,?,?)')
      .run('Test recovery','Assam','Test locality','PLANNING',timestamp,timestamp).lastInsertRowid;
    const taskId = db.prepare(`INSERT INTO tasks(title,description,state,priority,assignee,due_date,status,recovery_case_id,created_at,updated_at)
      VALUES(?,?,?,?,?,?,'QUEUED',?,?,?)`).run('Test task','Check relationship integrity.','Assam','MEDIUM','Test desk','2026-12-02',recoveryId,timestamp,timestamp).lastInsertRowid;
    assert.equal(db.prepare('SELECT recovery_case_id FROM tasks WHERE id=?').get(taskId).recovery_case_id, recoveryId);
    assert.throws(() => db.prepare(`INSERT INTO tasks(title,description,state,priority,assignee,status,recovery_case_id,created_at,updated_at)
      VALUES('Orphan','Invalid','Assam','LOW','Desk','QUEUED',9999,?,?)`).run(timestamp,timestamp), /FOREIGN KEY constraint failed/);
  } finally {
    db.close();
  }
});

test('region catalogue has exactly 28 States and 8 Union Territories', () => {
  const regions = JSON.parse(fs.readFileSync(path.join(root, 'public/data/regions.json'), 'utf8'));
  assert.equal(regions.length, 36);
  assert.equal(regions.filter(row => row.type === 'State').length, 28);
  assert.equal(regions.filter(row => row.type === 'Union Territory').length, 8);
  for (const row of regions) {
    assert.ok(row.name && row.capital);
    assert.ok(row.latitude >= 6 && row.latitude <= 38);
    assert.ok(row.longitude >= 68 && row.longitude <= 98);
  }
});

test('public UI keeps independent-platform disclosures and has no demo-mode controls', () => {
  const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const server = serverSource;
  assert.match(html, /INDEPENDENT EDUCATIONAL \/ EXHIBITION AWARENESS PLATFORM/);
  assert.match(html, /Not affiliated with Government of India, NDMA or IMD/);
  assert.match(html, /Not an emergency hotline or response service/);
  assert.doesNotMatch(html, /demoToggle|resetDemo|DEMO MODE/i);
  assert.doesNotMatch(server, /seedDemo|is_demo|DEMO DATA/);
});


test('client map coordinate properties match the regional catalogue', () => {
  const main = fs.readFileSync(path.join(root, 'public/js/main.js'), 'utf8');
  const map = fs.readFileSync(path.join(root, 'public/js/map.js'), 'utf8');
  const catalogue = fs.readFileSync(path.join(root, 'public/js/state-data.js'), 'utf8');
  assert.match(catalogue, /lat:/);
  assert.match(catalogue, /lon:/);
  assert.match(main, /selected\.lat\.toFixed/);
  assert.match(main, /selected\.lon\.toFixed/);
  assert.match(main, /region\.lat\.toFixed/);
  assert.match(main, /region\.lon\.toFixed/);
  assert.doesNotMatch(main, /selected\.latitude|selected\.longitude|region\.latitude|region\.longitude/);
  assert.match(map, /indiaXY\(region\.lat, region\.lon\)/);
});

test('static DOM IDs are unique and every static main.js ID selector exists', () => {
  const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'public/js/main.js'), 'utf8');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'static HTML IDs must be unique');
  const known = new Set(ids);
  for (const match of main.matchAll(/\bid=\"([^\"]+)\"/g)) known.add(match[1]);
  const selectors = [...main.matchAll(/\$\(['"]#([A-Za-z][\w-]*)['"]\)/g)].map(match => match[1]);
  const missing = [...new Set(selectors)].filter(id => !known.has(id));
  assert.deepEqual(missing, [], 'all queried IDs must exist in static HTML or generated modal markup');
});


test('live-feed routes and server-only keys are wired without client-side secrets', () => {
  const server = serverSource;
  const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const liveMap = fs.readFileSync(path.join(root, 'public/js/live-map.js'), 'utf8');
  for (const route of ['/api/alerts', '/api/news', '/api/imd-current-weather', '/api/imd-city-forecast', '/api/air-quality', '/api/fires', '/api/data-status']) {
    assert.ok(server.includes(`'${route}'`) || server.includes(`"${route}"`), `missing ${route}`);
  }
  assert.match(server, /process\.env\.NASA_FIRMS_MAP_KEY/);
  assert.doesNotMatch(html + fs.readFileSync(path.join(root, 'public/js/main.js'), 'utf8'), /NASA_FIRMS_MAP_KEY\s*=/);
  assert.match(liveMap, /https:\/\/tile\.openstreetmap\.org\/{z}\/{x}\/{y}\.png/);
  assert.match(liveMap, /item\.lat !== null/);
  assert.match(liveMap, /item\.lon !== null/);
});


test('Node engine and syntax checks support browser ES modules and node:sqlite', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.engines.node, '>=22.13.0');
  assert.match(pkg.scripts.check, /--input-type=module --check < public\/js\/main\.js/);
  assert.match(pkg.scripts.check, /--input-type=module --check < public\/js\/live-map\.js/);
  assert.match(pkg.scripts.check, /--input-type=module --check < public\/js\/map\.js/);
  assert.match(pkg.scripts.check, /--input-type=module --check < public\/js\/state-data\.js/);
  const cmd = fs.readFileSync(path.join(root, 'Start-NEXUS.cmd'), 'utf8');
  const ps1 = fs.readFileSync(path.join(root, 'Start-NEXUS.ps1'), 'utf8');
  assert.match(cmd, /v\[1\]<13/);
  assert.match(ps1, /22\.13\.0/);
  assert.match(ps1, /npm run check/);
  assert.match(ps1, /npm test/);
});

test('weather failures are unavailable and source health remains server-authoritative', () => {
  const main = fs.readFileSync(path.join(root, 'public/js/main.js'), 'utf8');
  assert.match(serverSource, /Open-Meteo does not require an API key/);
  assert.match(serverSource, /status: 'UNAVAILABLE', cached: false/);
  assert.match(main, /state\.weather = \{ items: \[\], status: 'UNAVAILABLE'/);
  const loadSources = main.match(/async function loadSources\(\) \{([\s\S]*?)\n\}/)?.[1] || '';
  assert.ok(loadSources, 'loadSources function should exist');
  assert.match(loadSources, /api\('\/api\/data-status'\)/);
  assert.doesNotMatch(loadSources, /weatherSource\.status\s*=|weatherSource\.detail\s*=/);
});

test('region inspector includes provider alerts located by state or location', () => {
  const main = fs.readFileSync(path.join(root, 'public/js/main.js'), 'utf8');
  assert.match(main, /\$\{item\.state \|\| ''\} \$\{item\.location \|\| ''\}/);
});

test('export error handling accepts non-JSON proxy and rate-limit responses', () => {
  const main = fs.readFileSync(path.join(root, 'public/js/main.js'), 'utf8');
  assert.match(main, /const body = await response\.text\(\)/);
  assert.match(main, /JSON\.parse\(body\)/);
  assert.match(main, /HTTP \$\{response\.status/);
});
