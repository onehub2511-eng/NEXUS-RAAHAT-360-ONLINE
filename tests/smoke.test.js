const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

let child;
let baseUrl;
let tempDir;
let cookie = '';
let csrfToken = '';
let output = '';

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}
function rememberCookie(response) {
  const values = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [response.headers.get('set-cookie')].filter(Boolean);
  if (values.length) cookie = values.map(value => value.split(';')[0]).join('; ');
}
async function request(route, options = {}) {
  const headers = new Headers(options.headers || {});
  if (cookie) headers.set('Cookie', cookie);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes((options.method || 'GET').toUpperCase()) && csrfToken) headers.set('X-CSRF-Token', csrfToken);
  const response = await fetch(`${baseUrl}${route}`, { ...options, headers });
  rememberCookie(response);
  const type = response.headers.get('content-type') || '';
  const isJson = /^application\/(?:[\w.-]+\+)?json\b/i.test(type);
  const body = isJson ? await response.json() : await response.text();
  return { response, body };
}
async function waitForServer() {
  const deadline = Date.now() + 12_000;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Server exited early.\n${output}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch (error) { lastError = error; }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`Server did not become ready: ${lastError?.message || 'timeout'}\n${output}`);
}

test('NEXUS RAAHAT 360 API smoke and workflow integration', { timeout: 45_000 }, async t => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-raahat-test-'));
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      APP_DATA_DIR: tempDir,
      SESSION_SECRET: 'test-session-secret-that-is-longer-than-forty-eight-characters-0001',
      ADMIN_USERNAME: 'reviewer-test',
      ADMIN_PASSWORD: 'Test-Only-Strong-Password-9876'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', chunk => { output += chunk.toString(); });
  child.stderr.on('data', chunk => { output += chunk.toString(); });
  await waitForServer();

  t.after(async () => {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise(resolve => child.once('exit', resolve));
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const sessionResult = await request('/api/session');
  assert.equal(sessionResult.response.status, 200);
  csrfToken = sessionResult.body.csrfToken;
  assert.ok(csrfToken.length >= 40);

  const initial = await request('/api/dashboard');
  assert.equal(initial.response.status, 200);
  assert.equal(initial.body.kpis.activeIncidents, 0, 'first run should not seed synthetic incident records');
  assert.equal(initial.body.kpis.lowStockItems, 0, 'first run should not seed inventory');

  const publicReport = await request('/api/incidents', {
    method: 'POST',
    body: JSON.stringify({
      category: 'Flood', priority: 'HIGH', state: 'Assam', locality: 'Test locality',
      description: 'Observed water accumulation near a public road during a local rainfall event.',
      reporterName: 'Test Reporter', email: 'test@example.com', phone: '+91 9000000000', latitude: 19.076, longitude: 72.8777
    })
  });
  assert.equal(publicReport.response.status, 201, JSON.stringify(publicReport.body));
  assert.equal(publicReport.body.verificationStatus, 'UNVERIFIED');
  const trackingId = publicReport.body.trackingId;
  const invalidPin = await request('/api/incidents', { method: 'POST', body: JSON.stringify({ category:'Flood', priority:'HIGH', state:'Assam', locality:'Test locality', description:'A sufficiently detailed test report describing an observed local hazard.', latitude: 0, longitude: 0 }) });
  assert.equal(invalidPin.response.status, 400, 'coordinates outside India bounds must be rejected');

  const publicList = await request('/api/incidents');
  assert.equal(publicList.response.status, 200);
  assert.equal(publicList.body.length, 1);
  assert.equal(publicList.body[0].latitude, 19.08, 'public coordinates should be rounded to protect reporter privacy');
  assert.equal(publicList.body[0].longitude, 72.88);
  assert.equal(Object.hasOwn(publicList.body[0], 'description'), false, 'public list must not expose report body');
  assert.equal(Object.hasOwn(publicList.body[0], 'email'), false, 'public list must not expose reporter contact');
  const tracking = await request(`/api/incidents/${trackingId}/status`);
  assert.equal(tracking.response.status, 200);
  assert.equal(tracking.body.report.verification_status, 'UNVERIFIED');
  assert.equal(Object.hasOwn(tracking.body.report, 'description'), false);

  const unauthorisedGeoJson = await request('/api/export/incidents.geojson');
  assert.equal(unauthorisedGeoJson.response.status, 401, 'GeoJSON export must require reviewer authentication');
  const unauthorisedAudit = await request('/api/reviewer/audit-trail');
  assert.equal(unauthorisedAudit.response.status, 401, 'audit trail must require reviewer authentication');

  const login = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'reviewer-test', password: 'Test-Only-Strong-Password-9876' })
  });
  assert.equal(login.response.status, 200, JSON.stringify(login.body));
  csrfToken = login.body.csrfToken;

  const reviewerRows = await request('/api/reviewer/incidents');
  assert.equal(reviewerRows.response.status, 200);
  assert.equal(reviewerRows.body[0].email, 'test@example.com', 'reviewer should access separated contact details');
  const review = await request(`/api/reviewer/incidents/${reviewerRows.body[0].id}`, {
    method: 'PATCH',
    body: JSON.stringify({ verificationStatus: 'VERIFIED', workflowStatus: 'UNDER REVIEW', note: 'INTERNAL-ONLY REVIEW DETAIL — do not reveal publicly.' })
  });
  assert.equal(review.response.status, 200, JSON.stringify(review.body));
  const reviewedStatus = await request(`/api/incidents/${trackingId}/status`);
  assert.equal(reviewedStatus.body.report.verification_status, 'VERIFIED');
  assert.doesNotMatch(JSON.stringify(reviewedStatus.body.events), /INTERNAL-ONLY REVIEW DETAIL/, 'public status history must not disclose reviewer-only notes');
  const reviewerEvents = await request(`/api/reviewer/incidents/${reviewerRows.body[0].id}/events`);
  assert.equal(reviewerEvents.response.status, 200);
  assert.match(JSON.stringify(reviewerEvents.body), /INTERNAL-ONLY REVIEW DETAIL/, 'reviewer history should retain private review notes');

  const resource = await request('/api/resources', {
    method: 'POST', body: JSON.stringify({ name: 'Potable water packs', category: 'Water', unit: 'packs', quantity: 5, threshold: 2, location: 'Test store' })
  });
  assert.equal(resource.response.status, 201, JSON.stringify(resource.body));
  const movementHistory = await request(`/api/resources/${resource.body.id}/movements`);
  assert.equal(movementHistory.response.status, 200);
  assert.equal(movementHistory.body.length, 1, 'new inventory item should record its opening balance');
  assert.equal(movementHistory.body[0].movement_type, 'OPENING BALANCE');
  assert.equal(movementHistory.body[0].quantity, 5);
  const missingMovementHistory = await request('/api/resources/999999/movements');
  assert.equal(missingMovementHistory.response.status, 404, 'nonexistent inventory item should return 404');
  const malformedMovementHistory = await request('/api/resources/not-a-number/movements');
  assert.equal(malformedMovementHistory.response.status, 404, 'malformed inventory id should return 404');
  const overAllocate = await request(`/api/resources/${resource.body.id}/movements`, {
    method: 'POST', body: JSON.stringify({ type: 'ALLOCATE', quantity: 6, note: 'Must fail.' })
  });
  assert.equal(overAllocate.response.status, 409);
  const afterRejectedMovement = await request('/api/resources');
  assert.equal(afterRejectedMovement.body[0].quantity, 5, 'failed allocation must leave stock unchanged');

  const requestRecord = await request('/api/requests', {
    method: 'POST', body: JSON.stringify({ item: 'Water packs', category: 'Water', quantity: 3, state: 'Assam', locality: 'Test locality', need: 'A test resource request with a sufficiently detailed need statement.' })
  });
  assert.equal(requestRecord.response.status, 201);
  const partial = await request(`/api/requests/${requestRecord.body.requestId}/fulfil`, {
    method: 'POST', body: JSON.stringify({ resourceId: resource.body.id, quantity: 2, note: 'First partial allocation.' })
  });
  assert.equal(partial.response.status, 200, JSON.stringify(partial.body));
  assert.equal(partial.body.status, 'PARTIALLY FULFILLED');
  const completed = await request(`/api/requests/${requestRecord.body.requestId}/fulfil`, {
    method: 'POST', body: JSON.stringify({ resourceId: resource.body.id, quantity: 1, note: 'Final allocation.' })
  });
  assert.equal(completed.response.status, 200, JSON.stringify(completed.body));
  assert.equal(completed.body.status, 'FULFILLED');
  const finalResource = await request('/api/resources');
  assert.equal(finalResource.body[0].quantity, 2);

  const recovery = await request('/api/recovery', {
    method: 'POST', body: JSON.stringify({ title: 'Test recovery case', state: 'Assam', locality: 'Test locality', status: 'PLANNING', milestone: 'Initial assessment logged' })
  });
  assert.equal(recovery.response.status, 201, JSON.stringify(recovery.body));
  const recoveryUpdate = await request(`/api/recovery/${recovery.body.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'IN PROGRESS' }) });
  assert.equal(recoveryUpdate.response.status, 200, JSON.stringify(recoveryUpdate.body));
  const recoveryRows = await request('/api/recovery');
  assert.equal(recoveryRows.body[0].status, 'IN PROGRESS');
  const task = await request('/api/tasks', {
    method: 'POST', body: JSON.stringify({ title: 'Review local notes', description: 'A test task for checking the workflow update path.', state: 'Assam', priority: 'MEDIUM', assignee: 'Test desk', dueDate: '2026-12-02', recoveryCaseId: recovery.body.id })
  });
  assert.equal(task.response.status, 201, JSON.stringify(task.body));
  const taskUpdate = await request(`/api/tasks/${task.body.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'IN PROGRESS' }) });
  assert.equal(taskUpdate.response.status, 200);

  const geoJsonExport = await request('/api/export/incidents.geojson');
  assert.equal(geoJsonExport.response.status, 200);
  assert.match(geoJsonExport.response.headers.get('content-type') || '', /application\/geo\+json/);
  assert.equal(geoJsonExport.body.type, 'FeatureCollection');
  assert.equal(geoJsonExport.body.features.length, 1);
  assert.deepEqual(geoJsonExport.body.features[0].geometry, { type: 'Point', coordinates: [72.8777, 19.076] });
  assert.equal(Object.hasOwn(geoJsonExport.body.features[0].properties, 'description'), false);
  assert.equal(Object.hasOwn(geoJsonExport.body.features[0].properties, 'email'), false);
  assert.equal(Object.hasOwn(geoJsonExport.body.features[0].properties, 'reporterName'), false);
  assert.match(geoJsonExport.response.headers.get('content-disposition') || '', /\.geojson/);

  const auditTrail = await request('/api/reviewer/audit-trail?limit=300');
  assert.equal(auditTrail.response.status, 200);
  assert.ok(auditTrail.body.some(row => row.source_type === 'INCIDENT'), 'audit trail should include incident events');
  assert.ok(auditTrail.body.some(row => row.source_type === 'RESOURCE'), 'audit trail should include inventory movements');
  assert.ok(auditTrail.body.some(row => row.source_type === 'TASK'), 'audit trail should include task events');
  const limitedAuditTrail = await request('/api/reviewer/audit-trail?limit=2');
  assert.equal(limitedAuditTrail.body.length, 2, 'audit endpoint should enforce a requested upper result bound');

  const regionList = await request('/api/regions');
  assert.equal(regionList.body.length, 36);
  assert.equal(regionList.body.filter(row => row.type === 'State').length, 28);
  assert.equal(regionList.body.filter(row => row.type === 'Union Territory').length, 8);
  const jsonExport = await request('/api/export.json');
  assert.equal(jsonExport.response.status, 200);
  assert.equal(jsonExport.body.incidents.length, 1);
  const csvExport = await request('/api/export/incidents.csv');
  assert.equal(csvExport.response.status, 200);
  assert.match(String(csvExport.body), /tracking_id/);
});
