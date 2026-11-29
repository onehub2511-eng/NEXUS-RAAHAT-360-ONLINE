require('dotenv').config();
const express = require('express');
const session = require('express-session');
const createSQLiteSessionStore = require('./lib/sqlite-session-store');
const Database = require('better-sqlite3');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { parseRssOrCap, normalizeImdWarnings, normalizeImdNowcast, normalizeImdCityForecast, normalizeImdCurrentWeather, normalizeGdacs, normalizeUsgs, normalizeFirmsCsv, normalizeGdelt } = require('./lib/live-intelligence');

const ROOT = __dirname;
const DATA_DIR = process.env.APP_DATA_DIR ? path.resolve(process.env.APP_DATA_DIR) : path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');
fs.mkdirSync(DATA_DIR, { recursive: true });
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
if (isProduction && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 48)) {
  throw new Error('Set SESSION_SECRET to a random value of at least 48 characters before production deployment.');
}
const sessionSecret = process.env.SESSION_SECRET || 'local-development-secret-change-this-before-deploying-please';
const db = new Database(path.join(DATA_DIR, 'nexus-raahat.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.exec(`
CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  expires INTEGER NOT NULL,
  sess TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tracking_id TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,
  priority TEXT NOT NULL,
  state TEXT NOT NULL,
  locality TEXT NOT NULL,
  description TEXT NOT NULL,
  latitude REAL,
  longitude REAL,
  workflow_status TEXT NOT NULL DEFAULT 'OPEN',
  verification_status TEXT NOT NULL DEFAULT 'UNVERIFIED',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reporter_contacts (
  incident_id INTEGER PRIMARY KEY REFERENCES incidents(id) ON DELETE CASCADE,
  reporter_name TEXT,
  email TEXT,
  phone TEXT
);
CREATE TABLE IF NOT EXISTS incident_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  note TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS resources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT NOT NULL,
  quantity REAL NOT NULL CHECK(quantity >= 0),
  threshold REAL NOT NULL CHECK(threshold >= 0),
  location TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS resource_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_id INTEGER NOT NULL REFERENCES resources(id),
  movement_type TEXT NOT NULL,
  quantity REAL NOT NULL CHECK(quantity > 0),
  note TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS resource_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item TEXT NOT NULL,
  category TEXT NOT NULL,
  quantity REAL NOT NULL CHECK(quantity > 0),
  state TEXT NOT NULL,
  locality TEXT NOT NULL,
  need TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  allocated_quantity REAL NOT NULL DEFAULT 0 CHECK(allocated_quantity >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  state TEXT NOT NULL,
  priority TEXT NOT NULL,
  assignee TEXT NOT NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'QUEUED',
  recovery_case_id INTEGER REFERENCES recovery_cases(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS recovery_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  state TEXT NOT NULL,
  locality TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PLANNING',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS recovery_milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recovery_case_id INTEGER NOT NULL REFERENCES recovery_cases(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  note TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS weather_cache (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  payload TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS external_cache (
  cache_key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  etag TEXT,
  last_modified TEXT
);
CREATE INDEX IF NOT EXISTS idx_incidents_created ON incidents(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_incidents_state ON incidents(state);
CREATE INDEX IF NOT EXISTS idx_resources_name ON resources(name);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_incident_events_created ON incident_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resource_movements_created ON resource_movements(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_events_created ON task_events(created_at DESC);
`);

const incidentColumns = db.prepare('PRAGMA table_info(incidents)').all().map(column => column.name);
if (!incidentColumns.includes('latitude')) db.exec('ALTER TABLE incidents ADD COLUMN latitude REAL');
if (!incidentColumns.includes('longitude')) db.exec('ALTER TABLE incidents ADD COLUMN longitude REAL');

const requestColumns = db.prepare('PRAGMA table_info(resource_requests)').all().map(column => column.name);
if (!requestColumns.includes('allocated_quantity')) db.exec('ALTER TABLE resource_requests ADD COLUMN allocated_quantity REAL NOT NULL DEFAULT 0 CHECK(allocated_quantity >= 0)');

const regions = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'data', 'regions.json'), 'utf8'));
const STATES = regions.map(r => r.name);
const CATEGORIES = ['Flood', 'Cyclone', 'Landslide', 'Earthquake', 'Heatwave', 'Thunderstorm', 'Fire', 'Industrial accident', 'Other'];
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const INCIDENT_VERIFICATION = ['UNVERIFIED', 'VERIFIED', 'REJECTED'];
const INCIDENT_WORKFLOW = ['OPEN', 'UNDER REVIEW', 'ACTION RECORDED', 'CLOSED'];
const TASK_STATUSES = ['QUEUED', 'IN PROGRESS', 'BLOCKED', 'COMPLETED'];
const RECOVERY_STATUSES = ['PLANNING', 'IN PROGRESS', 'MONITORING', 'COMPLETED'];
const MILESTONE_STATUSES = ['PENDING', 'IN PROGRESS', 'COMPLETED', 'BLOCKED'];
const now = () => new Date().toISOString();
const clean = (value, max = 500) => String(value ?? '').trim().slice(0, max);
const validState = value => STATES.includes(value);
const validEnum = (value, list) => list.includes(value);
const asNumber = value => Number(value);
const isEmail = value => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const isDate = value => {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}
function verifyPassword(password, stored) {
  const [salt, digest] = String(stored || '').split(':');
  if (!salt || !digest) return false;
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(digest, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
if (process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD) {
  const username = clean(process.env.ADMIN_USERNAME, 80);
  if (username && process.env.ADMIN_PASSWORD.length >= 12) {
    const existing = db.prepare('SELECT id FROM admins WHERE username = ?').get(username);
    if (!existing) db.prepare('INSERT INTO admins(username,password_hash,created_at) VALUES(?,?,?)').run(username, hashPassword(process.env.ADMIN_PASSWORD), now());
  } else {
    console.warn('Reviewer account not created: use a username and an ADMIN_PASSWORD of at least 12 characters.');
  }
}

const app = express();
const SQLiteSessionStore = createSQLiteSessionStore(session.Store);
app.disable('x-powered-by');
if (isProduction) app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://cdn.jsdelivr.net', 'https://unpkg.com'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://unpkg.com'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org', 'https://*.basemaps.cartocdn.com', 'https://unpkg.com'],
      connectSrc: ["'self'", 'https://api.open-meteo.com', 'https://air-quality-api.open-meteo.com', 'https://api.imd.gov.in', 'https://mausam.imd.gov.in', 'https://sachet.ndma.gov.in', 'https://www.gdacs.org', 'https://api.gdeltproject.org', 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org'],
      fontSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      ...(isProduction ? { upgradeInsecureRequests: [] } : {})
    }
  },
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));
app.use(express.json({ limit: '48kb', strict: true }));
app.use(express.urlencoded({ extended: false, limit: '16kb' }));
app.use(session({
  store: new SQLiteSessionStore(db),
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: { httpOnly: true, sameSite: 'strict', secure: isProduction, maxAge: 6 * 60 * 60 * 1000 }
}));
const apiLimiter = rateLimit({ windowMs: 60_000, limit: 160, standardHeaders: 'draft-8', legacyHeaders: false });
const publicWriteLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 12, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many submissions from this connection. Please try again later.' } });
const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 8, standardHeaders: 'draft-8', legacyHeaders: false });
app.use('/api', apiLimiter);

function requireCsrf(req, res, next) {
  const token = req.get('x-csrf-token');
  if (!req.session.csrfToken || !token || token !== req.session.csrfToken) {
    return res.status(403).json({ error: 'Security token expired. Refresh this page and try again.' });
  }
  next();
}
function requireAdmin(req, res, next) {
  if (!req.session.admin) return res.status(401).json({ error: 'Reviewer sign-in is required for this action.' });
  next();
}
function addIncidentEvent(incidentId, type, note, actor) {
  db.prepare('INSERT INTO incident_events(incident_id,event_type,note,actor,created_at) VALUES(?,?,?,?,?)').run(incidentId, type, note, actor, now());
}
function safePublicIncident(row) {
  return {
    id: row.id,
    tracking_id: row.tracking_id,
    category: row.category,
    priority: row.priority,
    state: row.state,
    locality: row.locality,
    latitude: row.latitude !== null && row.latitude !== undefined && Number.isFinite(Number(row.latitude)) ? Number(Number(row.latitude).toFixed(2)) : null,
    longitude: row.longitude !== null && row.longitude !== undefined && Number.isFinite(Number(row.longitude)) ? Number(Number(row.longitude).toFixed(2)) : null,
    workflow_status: row.workflow_status,
    verification_status: row.verification_status,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}
function getLatestWeatherCache() {
  const row = db.prepare('SELECT payload,fetched_at FROM weather_cache WHERE id=1').get();
  if (!row) return null;
  try { return { items: JSON.parse(row.payload), fetchedAt: row.fetched_at }; } catch { return null; }
}
let weatherRefreshInFlight = null;
async function fetchWeather() {
  const latitudes = regions.map(r => r.latitude).join(',');
  const longitudes = regions.map(r => r.longitude).join(',');
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', latitudes);
  url.searchParams.set('longitude', longitudes);
  url.searchParams.set('current', 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,wind_speed_10m,wind_direction_10m,pressure_msl,weather_code');
  url.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,weather_code');
  url.searchParams.set('timezone', 'Asia/Kolkata');
  url.searchParams.set('forecast_days', '7');
  const response = await fetch(url, { signal: AbortSignal.timeout(14_000), headers: { 'Accept': 'application/json' } });
  if (!response.ok) throw new Error(`Open-Meteo returned HTTP ${response.status}`);
  const raw = await response.json();
  const rows = Array.isArray(raw) ? raw : [raw];
  if (rows.length !== regions.length) throw new Error('Weather provider returned an incomplete location set.');
  const items = rows.map((entry, index) => {
    const current = entry?.current || {};
    const numericOrNull = key => current[key] === null || current[key] === undefined || !Number.isFinite(Number(current[key])) ? null : Number(current[key]);
    const numeric = ['temperature_2m', 'relative_humidity_2m', 'apparent_temperature', 'precipitation', 'wind_speed_10m', 'weather_code'];
    if (!numeric.some(key => numericOrNull(key) !== null)) throw new Error(`Weather data missing for ${regions[index].name}.`);
    return {
      name: regions[index].name,
      capital: regions[index].capital,
      type: regions[index].type,
      latitude: regions[index].latitude,
      longitude: regions[index].longitude,
      temperature: numericOrNull('temperature_2m'),
      feelsLike: numericOrNull('apparent_temperature'),
      humidity: numericOrNull('relative_humidity_2m'),
      wind: numericOrNull('wind_speed_10m'),
      precipitation: numericOrNull('precipitation'),
      weatherCode: numericOrNull('weather_code'),
      windDirection: numericOrNull('wind_direction_10m'),
      pressure: numericOrNull('pressure_msl'),
      daily: Array.isArray(entry?.daily?.time) ? entry.daily.time.map((date, dayIndex) => {
        const dailyNumber = key => {
          const value = entry.daily[key]?.[dayIndex];
          return value === null || value === undefined || String(value).trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value);
        };
        return {
          date,
          max: dailyNumber('temperature_2m_max'),
          min: dailyNumber('temperature_2m_min'),
          precipitationProbability: dailyNumber('precipitation_probability_max'),
          precipitation: dailyNumber('precipitation_sum'),
          weatherCode: dailyNumber('weather_code')
        };
      }) : [],
      validAt: current.time || null
    };
  });
  const fetchedAt = now();
  db.prepare(`INSERT INTO weather_cache(id,payload,fetched_at) VALUES(1,?,?)
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,fetched_at=excluded.fetched_at`).run(JSON.stringify(items), fetchedAt);
  return { items, fetchedAt, status: 'ONLINE' };
}
async function getWeather(force = false) {
  const cached = getLatestWeatherCache();
  const cacheAge = cached ? Date.now() - new Date(cached.fetchedAt).getTime() : Infinity;
  if (!force && cached && cacheAge < 15 * 60_000) return { ...cached, status: 'ONLINE', cached: true };
  if (weatherRefreshInFlight) return weatherRefreshInFlight;
  weatherRefreshInFlight = (async () => {
    try {
      const result = await fetchWeather();
      return { ...result, cached: false };
    } catch (error) {
      console.warn('Weather refresh failed:', error.message);
      const fallback = getLatestWeatherCache();
      if (fallback) return { ...fallback, status: 'STALE', cached: true, warning: 'Showing the last successfully retrieved model output.' };
      return { items: [], fetchedAt: null, status: 'UNAVAILABLE', cached: false, warning: 'Open-Meteo does not require an API key; its live model endpoint is currently unavailable. No values have been substituted.' };
    } finally {
      weatherRefreshInFlight = null;
    }
  })();
  return weatherRefreshInFlight;
}

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'NEXUS RAAHAT 360', database: db.open ? 'ONLINE' : 'OFFLINE', timestamp: now() }));
app.get('/api/session', (req, res) => {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  res.json({ authenticated: Boolean(req.session.admin), username: req.session.admin || null, csrfToken: req.session.csrfToken, reviewerConfigured: db.prepare('SELECT COUNT(*) AS count FROM admins').get().count > 0 });
});
app.post('/api/auth/login', loginLimiter, requireCsrf, (req, res) => {
  const username = clean(req.body?.username, 80);
  const password = String(req.body?.password || '');
  const admin = db.prepare('SELECT * FROM admins WHERE username=?').get(username);
  if (!admin || !verifyPassword(password, admin.password_hash)) return res.status(401).json({ error: 'Username or password not recognised.' });
  req.session.regenerate(error => {
    if (error) return res.status(500).json({ error: 'Could not create a secure reviewer session.' });
    req.session.admin = admin.username;
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    res.json({ ok: true, username: admin.username, csrfToken: req.session.csrfToken });
  });
});
app.post('/api/auth/logout', requireCsrf, requireAdmin, (req, res) => {
  req.session.destroy(error => {
    if (error) return res.status(500).json({ error: 'Unable to end the reviewer session.' });
    res.clearCookie('connect.sid', { httpOnly: true, sameSite: 'strict', secure: isProduction });
    res.json({ ok: true });
  });
});

app.get('/api/regions', (req, res) => res.json(regions));
app.get('/api/dashboard', (req, res) => {
  const kpis = {
    activeIncidents: db.prepare("SELECT COUNT(*) AS n FROM incidents WHERE workflow_status <> 'CLOSED'").get().n,
    verifiedReports: db.prepare("SELECT COUNT(*) AS n FROM incidents WHERE verification_status = 'VERIFIED'").get().n,
    unverifiedReports: db.prepare("SELECT COUNT(*) AS n FROM incidents WHERE verification_status = 'UNVERIFIED'").get().n,
    rejectedReports: db.prepare("SELECT COUNT(*) AS n FROM incidents WHERE verification_status = 'REJECTED'").get().n,
    lowStockItems: db.prepare('SELECT COUNT(*) AS n FROM resources WHERE quantity <= threshold').get().n,
    activeTasks: db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE status <> 'COMPLETED'").get().n,
    pendingRequests: db.prepare("SELECT COUNT(*) AS n FROM resource_requests WHERE status IN ('PENDING','PARTIALLY FULFILLED')").get().n,
    weatherLocations: regions.length
  };
  const recentIncidents = db.prepare('SELECT * FROM incidents ORDER BY created_at DESC LIMIT 8').all().map(safePublicIncident);
  const lowStock = db.prepare('SELECT id,name,category,unit,quantity,threshold,location FROM resources WHERE quantity <= threshold ORDER BY (threshold-quantity) DESC LIMIT 8').all();
  res.json({ kpis, recentIncidents, lowStock, workspace: 'STORED RECORDS' });
});

app.get('/api/incidents', (req, res) => {
  const limit = Math.max(1, Math.min(250, Number(req.query.limit || 100)));
  const rows = db.prepare('SELECT * FROM incidents ORDER BY created_at DESC LIMIT ?').all(limit);
  res.json(rows.map(safePublicIncident));
});
app.get('/api/incidents/:trackingId/status', (req, res) => {
  const trackingId = clean(req.params.trackingId, 40).toUpperCase();
  const row = db.prepare('SELECT * FROM incidents WHERE tracking_id=?').get(trackingId);
  if (!row) return res.status(404).json({ error: 'No report matches that tracking ID.' });
  const events = db.prepare(`SELECT event_type,created_at,
    CASE WHEN event_type='SUBMITTED' THEN 'Submission stored; not yet reviewed.'
    ELSE 'Application workflow status updated.' END AS note
    FROM incident_events WHERE incident_id=? ORDER BY created_at ASC`).all(row.id);
  res.json({ report: safePublicIncident(row), events });
});
app.post('/api/incidents', publicWriteLimiter, requireCsrf, (req, res) => {
  const b = req.body || {};
  const category = clean(b.category, 60);
  const priority = clean(b.priority, 20);
  const state = clean(b.state, 100);
  const locality = clean(b.locality, 100);
  const description = clean(b.description, 1800);
  const hasLatitude = b.latitude !== undefined && b.latitude !== null && String(b.latitude).trim() !== '';
  const hasLongitude = b.longitude !== undefined && b.longitude !== null && String(b.longitude).trim() !== '';
  const latitude = hasLatitude ? Number(b.latitude) : null;
  const longitude = hasLongitude ? Number(b.longitude) : null;
  const reporterName = clean(b.reporterName, 100);
  const email = clean(b.email, 160);
  const phone = clean(b.phone, 32);
  if (!validEnum(category, CATEGORIES) || !validEnum(priority, PRIORITIES) || !validState(state) || locality.length < 2 || description.length < 25) {
    return res.status(400).json({ error: 'Please complete the category, priority, state, locality and description (minimum 25 characters).' });
  }
  if (hasLatitude !== hasLongitude || (hasLatitude && (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < 5.5 || latitude > 38.8 || longitude < 67 || longitude > 99))) return res.status(400).json({ error: 'Map pin must include valid latitude and longitude within the India reference area, or be left blank.' });
  if (!isEmail(email)) return res.status(400).json({ error: 'Enter a valid email address or leave it blank.' });
  if (phone && !/^[+0-9()\-\s]{7,32}$/.test(phone)) return res.status(400).json({ error: 'Enter a valid phone number or leave it blank.' });
  const trackingId = `NR360-${new Date().getUTCFullYear()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const timestamp = now();
  const create = db.transaction(() => {
    const result = db.prepare(`INSERT INTO incidents(tracking_id,category,priority,state,locality,description,latitude,longitude,workflow_status,verification_status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,'OPEN','UNVERIFIED',?,?)`).run(trackingId, category, priority, state, locality, description, latitude, longitude, timestamp, timestamp);
    if (reporterName || email || phone) {
      db.prepare('INSERT INTO reporter_contacts(incident_id,reporter_name,email,phone) VALUES(?,?,?,?)').run(result.lastInsertRowid, reporterName || null, email || null, phone || null);
    }
    addIncidentEvent(result.lastInsertRowid, 'SUBMITTED', 'Public submission received. This record is unverified until reviewed.', 'PUBLIC SUBMISSION');
  });
  try { create(); } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(503).json({ error: 'Could not create a tracking ID. Please submit again.' });
    throw error;
  }
  res.status(201).json({ ok: true, trackingId, verificationStatus: 'UNVERIFIED', message: 'Your submission has been stored. It is not yet verified and does not trigger an emergency response.' });
});
app.get('/api/reviewer/incidents', requireAdmin, (req, res) => {
  const rows = db.prepare(`SELECT i.*,c.reporter_name,c.email,c.phone FROM incidents i
    LEFT JOIN reporter_contacts c ON c.incident_id=i.id ORDER BY i.created_at DESC LIMIT 250`).all();
  res.json(rows);
});
app.get('/api/reviewer/incidents/:id/events', requireAdmin, (req, res) => {
  const row = db.prepare('SELECT id FROM incidents WHERE id=?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Incident not found.' });
  res.json(db.prepare('SELECT event_type,note,actor,created_at FROM incident_events WHERE incident_id=? ORDER BY created_at DESC').all(row.id));
});
app.patch('/api/reviewer/incidents/:id', requireCsrf, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const verification = clean(req.body?.verificationStatus, 20);
  const workflow = clean(req.body?.workflowStatus, 30);
  const note = clean(req.body?.note, 400) || 'Reviewer updated the record status.';
  const row = db.prepare('SELECT id FROM incidents WHERE id=?').get(id);
  if (!row) return res.status(404).json({ error: 'Incident not found.' });
  if (!validEnum(verification, INCIDENT_VERIFICATION) || !validEnum(workflow, INCIDENT_WORKFLOW)) return res.status(400).json({ error: 'Invalid incident status.' });
  const timestamp = now();
  const update = db.transaction(() => {
    db.prepare('UPDATE incidents SET verification_status=?,workflow_status=?,updated_at=? WHERE id=?').run(verification, workflow, timestamp, id);
    addIncidentEvent(id, `${verification} / ${workflow}`, note, req.session.admin);
  });
  update();
  res.json({ ok: true });
});

app.get('/api/resources', (req, res) => {
  res.json(db.prepare('SELECT id,name,category,unit,quantity,threshold,location,updated_at FROM resources ORDER BY name').all());
});
app.post('/api/resources', requireCsrf, requireAdmin, (req, res) => {
  const b = req.body || {};
  const name = clean(b.name, 100), category = clean(b.category, 50), unit = clean(b.unit, 30), location = clean(b.location, 120);
  const quantity = asNumber(b.quantity), threshold = asNumber(b.threshold);
  if (!name || !category || !unit || !location || !Number.isFinite(quantity) || quantity < 0 || quantity > 1_000_000 || !Number.isFinite(threshold) || threshold < 0 || threshold > 1_000_000) {
    return res.status(400).json({ error: 'Enter valid inventory fields. Quantity and threshold must be zero or higher.' });
  }
  const timestamp = now();
  const create = db.transaction(() => {
    const result = db.prepare('INSERT INTO resources(name,category,unit,quantity,threshold,location,updated_at) VALUES(?,?,?,?,?,?,?)').run(name, category, unit, quantity, threshold, location, timestamp);
    if (quantity > 0) db.prepare('INSERT INTO resource_movements(resource_id,movement_type,quantity,note,actor,created_at) VALUES(?,?,?,?,?,?)').run(result.lastInsertRowid, 'OPENING BALANCE', quantity, 'Initial recorded stock quantity.', req.session.admin, timestamp);
    return result.lastInsertRowid;
  });
  res.status(201).json({ ok: true, id: create() });
});
app.post('/api/resources/:id/movements', requireCsrf, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const type = clean(req.body?.type, 20);
  const quantity = asNumber(req.body?.quantity);
  const note = clean(req.body?.note, 300) || 'No additional note.';
  if (!Number.isSafeInteger(id) || id <= 0 || !['RESTOCK', 'ALLOCATE'].includes(type) || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
    return res.status(400).json({ error: 'Select a valid movement type and a quantity greater than zero (maximum 1,000,000 per movement).' });
  }
  const timestamp = now();
  try {
    const transaction = db.transaction(() => {
      const resource = db.prepare('SELECT * FROM resources WHERE id=?').get(id);
      if (!resource) throw Object.assign(new Error('Inventory item not found.'), { status: 404 });
      let next;
      if (type === 'RESTOCK') {
        next = resource.quantity + quantity;
        if (!Number.isFinite(next) || next > 1_000_000) throw Object.assign(new Error('Restock rejected: total on-hand quantity cannot exceed 1,000,000.'), { status: 400 });
        db.prepare('UPDATE resources SET quantity=quantity+?,updated_at=? WHERE id=?').run(quantity, timestamp, id);
      } else {
        const changed = db.prepare('UPDATE resources SET quantity=quantity-?,updated_at=? WHERE id=? AND quantity>=?').run(quantity, timestamp, id, quantity);
        if (!changed.changes) throw Object.assign(new Error('Allocation rejected: available stock is insufficient.'), { status: 409 });
        next = db.prepare('SELECT quantity FROM resources WHERE id=?').get(id).quantity;
      }
      db.prepare('INSERT INTO resource_movements(resource_id,movement_type,quantity,note,actor,created_at) VALUES(?,?,?,?,?,?)').run(id, type, quantity, note, req.session.admin, timestamp);
      return next;
    });
    res.json({ ok: true, quantity: transaction() });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});
app.get('/api/resources/:id/movements', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) return res.status(404).json({ error: 'Inventory item not found.' });
  const resource = db.prepare('SELECT id FROM resources WHERE id=?').get(id);
  if (!resource) return res.status(404).json({ error: 'Inventory item not found.' });
  res.json(db.prepare(`SELECT movement_type,quantity,note,actor,created_at FROM resource_movements
    WHERE resource_id=? ORDER BY created_at DESC LIMIT 100`).all(id));
});

app.get('/api/requests', requireAdmin, (req, res) => res.json(db.prepare('SELECT * FROM resource_requests ORDER BY created_at DESC LIMIT 250').all()));
app.post('/api/requests', publicWriteLimiter, requireCsrf, (req, res) => {
  const b = req.body || {};
  const item = clean(b.item, 100), category = clean(b.category, 50), state = clean(b.state, 100);
  const locality = clean(b.locality, 100), need = clean(b.need, 500), quantity = asNumber(b.quantity);
  if (!item || !category || !validState(state) || locality.length < 2 || need.length < 10 || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
    return res.status(400).json({ error: 'Complete all request fields and enter a reasonable quantity greater than zero.' });
  }
  const result = db.prepare(`INSERT INTO resource_requests(item,category,quantity,state,locality,need,status,created_at,updated_at)
    VALUES(?,?,?,?,?,?,'PENDING',?,?)`).run(item, category, quantity, state, locality, need, now(), now());
  res.status(201).json({ ok: true, requestId: result.lastInsertRowid });
});
app.patch('/api/requests/:id', requireCsrf, requireAdmin, (req, res) => {
  const id = Number(req.params.id), status = clean(req.body?.status, 20);
  if (!['DECLINED', 'CANCELLED'].includes(status)) return res.status(400).json({ error: 'Only decline or cancel is allowed here. Fulfil through the stock allocation workflow.' });
  const updated = db.prepare("UPDATE resource_requests SET status=?,updated_at=? WHERE id=? AND status IN ('PENDING','PARTIALLY FULFILLED')").run(status, now(), id);
  if (!updated.changes) return res.status(409).json({ error: 'Request not found or it is no longer pending.' });
  res.json({ ok: true });
});
app.post('/api/requests/:id/fulfil', requireCsrf, requireAdmin, (req, res) => {
  const requestId = Number(req.params.id), resourceId = Number(req.body?.resourceId);
  const quantity = asNumber(req.body?.quantity);
  const note = clean(req.body?.note, 300) || 'Resource request allocation.';
  if (!Number.isSafeInteger(requestId) || !Number.isSafeInteger(resourceId) || !Number.isFinite(quantity) || quantity <= 0) return res.status(400).json({ error: 'Choose a valid request, inventory item and allocation quantity.' });
  try {
    const fulfil = db.transaction(() => {
      const request = db.prepare("SELECT * FROM resource_requests WHERE id=? AND status IN ('PENDING','PARTIALLY FULFILLED')").get(requestId);
      const resource = db.prepare('SELECT * FROM resources WHERE id=?').get(resourceId);
      if (!request) throw Object.assign(new Error('Request is not pending or no longer exists.'), { status: 409 });
      if (!resource) throw Object.assign(new Error('Inventory item not found.'), { status: 404 });
      if (resource.category.toLowerCase() !== request.category.toLowerCase()) throw Object.assign(new Error('Selected inventory category does not match the request category.'), { status: 400 });
      const remaining = Math.max(0, request.quantity - (request.allocated_quantity || 0));
      if (quantity > remaining) throw Object.assign(new Error('Allocation cannot exceed the remaining requested quantity.'), { status: 400 });
      if (quantity > resource.quantity) throw Object.assign(new Error('Allocation rejected: available stock is insufficient.'), { status: 409 });
      const timestamp = now();
      const stockChange = db.prepare('UPDATE resources SET quantity=quantity-?,updated_at=? WHERE id=? AND quantity>=?').run(quantity, timestamp, resourceId, quantity);
      if (!stockChange.changes) throw Object.assign(new Error('Allocation rejected: available stock is insufficient.'), { status: 409 });
      db.prepare('INSERT INTO resource_movements(resource_id,movement_type,quantity,note,actor,created_at) VALUES(?,?,?,?,?,?)').run(resourceId, 'ALLOCATE', quantity, note, req.session.admin, timestamp);
      const allocated = (request.allocated_quantity || 0) + quantity;
      const status = allocated >= request.quantity ? 'FULFILLED' : 'PARTIALLY FULFILLED';
      const requestChange = db.prepare(`UPDATE resource_requests SET allocated_quantity=allocated_quantity+?,status=?,updated_at=?
        WHERE id=? AND status IN ('PENDING','PARTIALLY FULFILLED') AND allocated_quantity+? <= quantity`).run(quantity, status, timestamp, requestId, quantity);
      if (!requestChange.changes) throw Object.assign(new Error('Allocation rejected: the request was updated or its remaining quantity changed.'), { status: 409 });
      const remainingStock = db.prepare('SELECT quantity FROM resources WHERE id=?').get(resourceId).quantity;
      return { status, remainingStock, remainingRequest: Math.max(0, request.quantity - allocated) };
    });
    res.json({ ok: true, ...fulfil() });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

app.get('/api/tasks', (req, res) => res.json(db.prepare('SELECT * FROM tasks ORDER BY CASE priority WHEN \'CRITICAL\' THEN 0 WHEN \'HIGH\' THEN 1 WHEN \'MEDIUM\' THEN 2 ELSE 3 END,due_date IS NULL,due_date').all()));
app.post('/api/tasks', requireCsrf, requireAdmin, (req, res) => {
  const b = req.body || {};
  const title = clean(b.title, 120), description = clean(b.description, 700), state = clean(b.state, 100);
  const priority = clean(b.priority, 20), assignee = clean(b.assignee, 100), dueDate = clean(b.dueDate, 10) || null;
  const recoveryCaseId = b.recoveryCaseId ? Number(b.recoveryCaseId) : null;
  if (!title || description.length < 5 || !validState(state) || !validEnum(priority, PRIORITIES) || !assignee || !isDate(dueDate)) return res.status(400).json({ error: 'Complete the task fields and use a valid optional due date.' });
  if (recoveryCaseId && !db.prepare('SELECT id FROM recovery_cases WHERE id=?').get(recoveryCaseId)) return res.status(400).json({ error: 'Selected recovery case does not exist.' });
  const timestamp = now();
  const result = db.prepare(`INSERT INTO tasks(title,description,state,priority,assignee,due_date,status,recovery_case_id,created_at,updated_at)
    VALUES(?,?,?,?,?,?,'QUEUED',?,?,?)`).run(title, description, state, priority, assignee, dueDate, recoveryCaseId, timestamp, timestamp);
  db.prepare('INSERT INTO task_events(task_id,event_type,note,actor,created_at) VALUES(?,?,?,?,?)').run(result.lastInsertRowid, 'CREATED', 'Task created.', req.session.admin, timestamp);
  res.status(201).json({ ok: true, id: result.lastInsertRowid });
});
app.patch('/api/tasks/:id', requireCsrf, requireAdmin, (req, res) => {
  const id = Number(req.params.id), status = clean(req.body?.status, 20), note = clean(req.body?.note, 300) || 'Task workflow status updated.';
  if (!validEnum(status, TASK_STATUSES)) return res.status(400).json({ error: 'Invalid task status.' });
  const timestamp = now();
  const update = db.transaction(() => {
    const result = db.prepare('UPDATE tasks SET status=?,updated_at=? WHERE id=?').run(status, timestamp, id);
    if (!result.changes) return false;
    db.prepare('INSERT INTO task_events(task_id,event_type,note,actor,created_at) VALUES(?,?,?,?,?)').run(id, status, note, req.session.admin, timestamp);
    return true;
  });
  if (!update()) return res.status(404).json({ error: 'Task not found.' });
  res.json({ ok: true });
});
app.get('/api/tasks/:id/events', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!db.prepare('SELECT id FROM tasks WHERE id=?').get(id)) return res.status(404).json({ error: 'Task not found.' });
  res.json(db.prepare('SELECT event_type,note,actor,created_at FROM task_events WHERE task_id=? ORDER BY created_at DESC').all(id));
});

app.get('/api/recovery', (req, res) => {
  const cases = db.prepare('SELECT * FROM recovery_cases ORDER BY updated_at DESC').all();
  const milestones = db.prepare('SELECT * FROM recovery_milestones ORDER BY created_at ASC').all();
  res.json(cases.map(item => ({ ...item, milestones: milestones.filter(m => m.recovery_case_id === item.id) })));
});
app.post('/api/recovery', requireCsrf, requireAdmin, (req, res) => {
  const title = clean(req.body?.title, 120), state = clean(req.body?.state, 100), locality = clean(req.body?.locality, 100);
  const status = clean(req.body?.status, 30), initialMilestone = clean(req.body?.milestone, 250);
  if (!title || !validState(state) || !locality || !validEnum(status, RECOVERY_STATUSES) || !initialMilestone) return res.status(400).json({ error: 'Complete all recovery case details.' });
  const timestamp = now();
  const create = db.transaction(() => {
    const result = db.prepare('INSERT INTO recovery_cases(title,state,locality,status,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(title, state, locality, status, timestamp, timestamp);
    db.prepare('INSERT INTO recovery_milestones(recovery_case_id,title,status,note,created_at,updated_at) VALUES(?,?,\'PENDING\',?,?,?)').run(result.lastInsertRowid, initialMilestone, 'Initial milestone recorded.', timestamp, timestamp);
    return result.lastInsertRowid;
  });
  res.status(201).json({ ok: true, id: create() });
});
app.patch('/api/recovery/:id', requireCsrf, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const status = clean(req.body?.status, 30);
  if (!validEnum(status, RECOVERY_STATUSES)) return res.status(400).json({ error: 'Invalid recovery case status.' });
  const result = db.prepare('UPDATE recovery_cases SET status=?,updated_at=? WHERE id=?').run(status, now(), id);
  if (!result.changes) return res.status(404).json({ error: 'Recovery case not found.' });
  res.json({ ok: true });
});
app.post('/api/recovery/:id/milestones', requireCsrf, requireAdmin, (req, res) => {
  const caseId = Number(req.params.id), title = clean(req.body?.title, 250), status = clean(req.body?.status, 20), note = clean(req.body?.note, 300);
  if (!db.prepare('SELECT id FROM recovery_cases WHERE id=?').get(caseId)) return res.status(404).json({ error: 'Recovery case not found.' });
  if (!title || !validEnum(status, MILESTONE_STATUSES)) return res.status(400).json({ error: 'Enter a milestone title and a valid status.' });
  const timestamp = now();
  const result = db.prepare('INSERT INTO recovery_milestones(recovery_case_id,title,status,note,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(caseId, title, status, note, timestamp, timestamp);
  db.prepare('UPDATE recovery_cases SET updated_at=? WHERE id=?').run(timestamp, caseId);
  res.status(201).json({ ok: true, id: result.lastInsertRowid });
});
app.patch('/api/recovery/milestones/:id', requireCsrf, requireAdmin, (req, res) => {
  const id = Number(req.params.id), status = clean(req.body?.status, 20), note = clean(req.body?.note, 300);
  if (!validEnum(status, MILESTONE_STATUSES)) return res.status(400).json({ error: 'Invalid milestone status.' });
  const timestamp = now();
  const update = db.transaction(() => {
    const row = db.prepare('SELECT recovery_case_id FROM recovery_milestones WHERE id=?').get(id);
    if (!row) return false;
    db.prepare('UPDATE recovery_milestones SET status=?,note=?,updated_at=? WHERE id=?').run(status, note, timestamp, id);
    db.prepare('UPDATE recovery_cases SET updated_at=? WHERE id=?').run(timestamp, row.recovery_case_id);
    return true;
  });
  if (!update()) return res.status(404).json({ error: 'Milestone not found.' });
  res.json({ ok: true });
});

app.get('/api/weather', async (req, res, next) => {
  try {
    const data = await getWeather(req.query.refresh === '1');
    res.json({ ...data, source: 'Open-Meteo forecast/model output', attribution: 'Weather data by Open-Meteo. Model output; not official IMD observations or warnings.' });
  } catch (error) { next(error); }
});

function getExternalCache(key) {
  const row = db.prepare('SELECT payload,fetched_at,etag,last_modified FROM external_cache WHERE cache_key=?').get(key);
  if (!row) return null;
  try { return { payload: JSON.parse(row.payload), fetchedAt: row.fetched_at, etag: row.etag, lastModified: row.last_modified }; }
  catch { return null; }
}
function putExternalCache(key, payload, metadata = {}) {
  db.prepare(`INSERT INTO external_cache(cache_key,payload,fetched_at,etag,last_modified) VALUES(?,?,?,?,?)
    ON CONFLICT(cache_key) DO UPDATE SET payload=excluded.payload,fetched_at=excluded.fetched_at,etag=excluded.etag,last_modified=excluded.last_modified`)
    .run(key, JSON.stringify(payload), now(), metadata.etag || null, metadata.lastModified || null);
}
async function fetchJsonUrl(url, options = {}) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(options.timeout || 14_000),
    headers: { 'Accept': 'application/json, application/geo+json;q=0.9, */*;q=0.8', 'User-Agent': 'NEXUS-RAAHAT-360/1.2.5 (independent educational awareness platform)', ...(options.headers || {}) }
  });
  if (!response.ok) throw new Error(`${options.label || 'Provider'} returned HTTP ${response.status}`);
  const type = response.headers.get('content-type') || '';
  const body = await response.text();
  if (!type.includes('json') && !/^[\s\r\n]*[\[{]/.test(body)) throw new Error(`${options.label || 'Provider'} returned a non-JSON response.`);
  try { return { data: JSON.parse(body), etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified') }; }
  catch { throw new Error(`${options.label || 'Provider'} returned invalid JSON.`); }
}
async function fetchTextUrl(url, options = {}) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(options.timeout || 14_000),
    headers: { 'Accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8', 'User-Agent': 'NEXUS-RAAHAT-360/1.2.5 (independent educational awareness platform)', ...(options.headers || {}) }
  });
  if (response.status === 304) return { notModified: true, etag: options.headers?.['If-None-Match'] || null };
  if (!response.ok) throw new Error(`${options.label || 'Provider'} returned HTTP ${response.status}`);
  const text = await response.text();
  if (!text.trim() || !/<(?:rss|feed|item|alert)\b/i.test(text)) throw new Error(`${options.label || 'Provider'} did not return an RSS / CAP XML feed.`);
  return { text, etag: response.headers.get('etag'), lastModified: response.headers.get('last-modified') };
}
async function cachedExternal(key, ttlMs, force, loader, emptyPayload = { items: [] }) {
  const cached = getExternalCache(key);
  const age = cached ? Date.now() - new Date(cached.fetchedAt).getTime() : Infinity;
  if (!force && cached && age < ttlMs) return { ...cached.payload, status: 'ONLINE', fetchedAt: cached.fetchedAt, cached: true };
  try {
    const result = await loader(cached);
    if (result?.notModified && cached) {
      const checkedAt = now();
      putExternalCache(key, cached.payload, { etag: cached.etag, lastModified: cached.lastModified });
      return { ...cached.payload, status: 'ONLINE', fetchedAt: checkedAt, cached: true, notModified: true };
    }
    const payload = result?.payload ?? result;
    const fetchedAt = now();
    putExternalCache(key, payload, { etag: result?.etag, lastModified: result?.lastModified });
    return { ...payload, status: 'ONLINE', fetchedAt, cached: false };
  } catch (error) {
    console.warn(`${key} refresh failed:`, error.message);
    if (cached) return { ...cached.payload, status: 'STALE', fetchedAt: cached.fetchedAt, cached: true, warning: `Provider refresh failed: ${error.message}. Showing the last successful retrieval.` };
    return { ...emptyPayload, status: 'UNAVAILABLE', fetchedAt: null, cached: false, warning: error.message };
  }
}

function hasArrayEnvelope(payload) {
  if (Array.isArray(payload)) return true;
  if (!payload || typeof payload !== 'object') return false;
  const keys = ['data', 'Data', 'records', 'Records', 'result', 'results', 'warnings', 'Warnings', 'districtwarning', 'districtWarning'];
  return keys.some(key => Array.isArray(payload[key])) || Object.values(payload).some(Array.isArray);
}

async function fetchImdWarnings() {
  const endpoints = [
    ['https://api.imd.gov.in/api/v1/districtwarning', 'India Meteorological Department · District Warning API'],
    ['https://mausam.imd.gov.in/api/warnings_district_api.php', 'India Meteorological Department · District Warning API']
  ];
  let lastError;
  for (const [url, label] of endpoints) {
    try {
      const response = await fetchJsonUrl(url, { label });
      if (!hasArrayEnvelope(response.data)) throw new Error('IMD warning response did not match the documented records format.');
      const items = normalizeImdWarnings(response.data, label);
      return { payload: { items, provider: label, endpoint: url }, etag: response.etag, lastModified: response.lastModified };
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error('IMD district warning endpoints did not return warning data.');
}
async function fetchImdNowcast() {
  const endpoints = [
    ['https://api.imd.gov.in/api/v1/districtnowcast', 'India Meteorological Department · District Nowcast API'],
    ['https://mausam.imd.gov.in/api/nowcast_district_api.php', 'India Meteorological Department · District Nowcast API']
  ];
  let lastError;
  for (const [url, label] of endpoints) {
    try {
      const response = await fetchJsonUrl(url, { label });
      if (!hasArrayEnvelope(response.data)) throw new Error('IMD nowcast response did not match the documented records format.');
      const items = normalizeImdNowcast(response.data, label);
      return { payload: { items, provider: label, endpoint: url }, etag: response.etag, lastModified: response.lastModified };
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error('IMD district nowcast endpoints did not return data.');
}
async function fetchSachetFeed(cached) {
  const feedUrl = process.env.SACHET_RSS_URL || 'https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml';
  const headers = {};
  if (cached?.etag) headers['If-None-Match'] = cached.etag;
  if (cached?.lastModified) headers['If-Modified-Since'] = cached.lastModified;
  const response = await fetchTextUrl(feedUrl, { label: 'NDMA SACHET CAP/RSS', headers });
  if (response.notModified) return { notModified: true };
  let items = parseRssOrCap(response.text, 'NDMA SACHET · National CAP/RSS Alert Feed');
  if (!items.length && /<(?:item|entry|(?:[\w.-]+:)?alert)\b/i.test(response.text)) throw new Error('SACHET feed contained entries, but none matched the supported RSS/CAP fields.');
  // Enrich a small number of recent RSS entries with the linked CAP 1.2 XML bulletin.
  // Restrict requests to the NDMA host and the documented FetchXMLFile endpoint.
  const recent = items.slice(0, 10);
  const enriched = await Promise.all(recent.map(async item => {
    try {
      const link = new URL(item.sourceUrl);
      if (link.hostname !== 'sachet.ndma.gov.in' || !/\/FetchXMLFile$/i.test(link.pathname)) return item;
      const detail = await fetchTextUrl(link.toString(), { label: 'NDMA SACHET CAP detail', timeout: 9_000 });
      if (!detail.text) return item;
      const cap = parseRssOrCap(detail.text, 'NDMA SACHET · CAP 1.2 Alert')[0];
      return cap ? { ...item, ...cap, id: item.id, sourceUrl: item.sourceUrl, title: cap.title || item.title, issuedAt: cap.issuedAt || item.issuedAt } : item;
    } catch { return item; }
  }));
  items = [...enriched, ...items.slice(10)];
  return { payload: { items, provider: 'NDMA SACHET · National CAP/RSS Alert Feed', endpoint: feedUrl }, etag: response.etag, lastModified: response.lastModified };
}
async function fetchGdacsAlerts() {
  const dateTo = new Date();
  const dateFrom = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  const dateOnly = date => date.toISOString().slice(0, 10);
  const url = new URL('https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH');
  url.searchParams.set('eventlist', 'EQ;TC;FL;VO;WF');
  url.searchParams.set('fromdate', dateOnly(dateFrom));
  url.searchParams.set('todate', dateOnly(dateTo));
  url.searchParams.set('alertlevel', 'green;orange;red');
  const response = await fetchJsonUrl(url, { label: 'GDACS event API' });
  const items = normalizeGdacs(response.data);
  return { payload: { items, provider: 'GDACS · Global Disaster Awareness and Coordination System', endpoint: url.toString() }, etag: response.etag, lastModified: response.lastModified };
}
async function fetchUsgsEvents() {
  const end = new Date();
  const start = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  const url = new URL('https://earthquake.usgs.gov/fdsnws/event/1/query');
  url.searchParams.set('format', 'geojson');
  url.searchParams.set('starttime', start.toISOString());
  url.searchParams.set('endtime', end.toISOString());
  url.searchParams.set('minlatitude', '-2');
  url.searchParams.set('maxlatitude', '40');
  url.searchParams.set('minlongitude', '60');
  url.searchParams.set('maxlongitude', '102');
  url.searchParams.set('minmagnitude', '2.5');
  url.searchParams.set('orderby', 'time');
  url.searchParams.set('limit', '300');
  const response = await fetchJsonUrl(url, { label: 'USGS earthquake catalogue', timeout: 16_000 });
  if (!Array.isArray(response.data?.features)) throw new Error('USGS response did not contain a GeoJSON feature collection.');
  const items = normalizeUsgs(response.data);
  return { payload: { items, provider: 'USGS Earthquake Hazards Program · ComCat', endpoint: url.toString() }, etag: response.etag, lastModified: response.lastModified };
}

async function getLiveAlerts(force = false) {
  const [imd, nowcast, sachet, gdacs, usgs] = await Promise.all([
    cachedExternal('imd-district-warnings', 5 * 60_000, force, fetchImdWarnings),
    cachedExternal('imd-district-nowcast', 5 * 60_000, force, fetchImdNowcast),
    cachedExternal('ndma-sachet-rss', 5 * 60_000, force, fetchSachetFeed),
    cachedExternal('gdacs-events-india-region', 6 * 60_000, force, fetchGdacsAlerts),
    cachedExternal('usgs-earthquake-events-india', 5 * 60_000, force, fetchUsgsEvents)
  ]);
  const items = [...imd.items, ...nowcast.items, ...sachet.items, ...gdacs.items, ...usgs.items]
    .filter((item, index, array) => array.findIndex(other => other.id === item.id) === index)
    .sort((a, b) => String(b.issuedAt || '').localeCompare(String(a.issuedAt || '')));
  const sources = [
    { name: 'IMD district warnings', status: imd.status, fetchedAt: imd.fetchedAt, detail: imd.warning || `${imd.items.length} district warning record(s) returned.`, source: imd.provider || 'IMD API' },
    { name: 'IMD district nowcast', status: nowcast.status, fetchedAt: nowcast.fetchedAt, detail: nowcast.warning || `${nowcast.items.length} nowcast record(s) returned.`, source: nowcast.provider || 'IMD API' },
    { name: 'NDMA SACHET CAP/RSS', status: sachet.status, fetchedAt: sachet.fetchedAt, detail: sachet.warning || `${sachet.items.length} CAP alert record(s) parsed.`, source: sachet.provider || 'SACHET RSS' },
    { name: 'GDACS event API', status: gdacs.status, fetchedAt: gdacs.fetchedAt, detail: gdacs.warning || `${gdacs.items.length} India-region event(s) returned.`, source: gdacs.provider || 'GDACS API' },
    { name: 'USGS earthquake catalogue', status: usgs.status, fetchedAt: usgs.fetchedAt, detail: usgs.warning || `${usgs.items.length} earthquake event(s) in the India-region search window. Catalogue events are not local warnings.`, source: usgs.provider || 'USGS ComCat' }
  ];
  const onlineCount = sources.filter(source => source.status === 'ONLINE').length;
  const staleCount = sources.filter(source => source.status === 'STALE').length;
  const status = onlineCount === sources.length ? 'ONLINE' : onlineCount > 0 ? 'PARTIAL' : staleCount > 0 ? 'STALE' : 'UNAVAILABLE';
  return { items, sources, status, refreshedAt: now(), attribution: 'Official IMD / NDMA data and GDACS global event data remain separate source records. Always confirm urgent information on the original agency portal.' };
}
async function fetchImdCurrentWeather() {
  const url = 'https://api.imd.gov.in/api/v1/current_wx';
  const response = await fetchJsonUrl(url, { label: 'IMD Current Weather Observations' });
  const items = normalizeImdCurrentWeather(response.data);
  if (!items.length) throw new Error('IMD current-weather endpoint returned no station records in the documented format.');
  return { payload: { items, provider: 'India Meteorological Department · Current Weather API', endpoint: url }, etag: response.etag, lastModified: response.lastModified };
}
async function getImdCurrentWeather(force = false) {
  return cachedExternal('imd-current-weather', 5 * 60_000, force, fetchImdCurrentWeather, { items: [], provider: 'India Meteorological Department · Current Weather API' });
}

async function fetchImdCityForecast() {
  const endpoints = [
    'https://api.imd.gov.in/api/v1/cityforecastloc',
    'https://api.imd.gov.in/api/v1/cityforecast'
  ];
  let lastError;
  for (const url of endpoints) {
    try {
      const response = await fetchJsonUrl(url, { label: 'IMD City Forecast' });
      if (!hasArrayEnvelope(response.data)) throw new Error('IMD city forecast response did not match the documented records format.');
      const items = normalizeImdCityForecast(response.data);
      if (!items.length) throw new Error('IMD city forecast returned no records with station names.');
      return { payload: { items, provider: 'India Meteorological Department · 7-day city forecast', endpoint: url }, etag: response.etag, lastModified: response.lastModified };
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error('IMD City Forecast endpoints did not return data.');
}
async function getImdCityForecast(force = false) {
  return cachedExternal('imd-city-forecast', 15 * 60_000, force, fetchImdCityForecast, { items: [], provider: 'India Meteorological Department · City Forecast' });
}

async function fetchGdeltNews() {
  const base = 'https://api.gdeltproject.org/api/v2/doc/doc';
  const queries = [
    'India (flood OR cyclone OR earthquake OR landslide OR heatwave OR heavy rain OR disaster OR wildfire OR tsunami)',
    'India (flood OR cyclone OR earthquake OR landslide OR storm OR disaster OR wildfire)'
  ];
  let lastError = null;
  for (const query of queries) {
    const url = new URL(base);
    url.searchParams.set('query', query);
    url.searchParams.set('mode', 'ArtList');
    url.searchParams.set('format', 'json');
    url.searchParams.set('maxrecords', '30');
    url.searchParams.set('timespan', '48h');
    url.searchParams.set('sort', 'DateDesc');
    try {
      const response = await fetchJsonUrl(url, { label: 'GDELT news search', timeout: 16_000 });
      const items = normalizeGdelt(response.data);
      if (items.length || query === queries.at(-1)) {
        return { payload: { items, provider: 'GDELT DOC 2.0 · global media coverage search', endpoint: url.toString() }, etag: response.etag, lastModified: response.lastModified };
      }
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error('GDELT returned no usable news response.');
}
async function getLiveNews(force = false) {
  return cachedExternal('gdelt-india-hazard-news', 8 * 60_000, force, fetchGdeltNews, { items: [], provider: 'GDELT DOC 2.0', endpoint: 'https://api.gdeltproject.org/api/v2/doc/doc' });
}
async function fetchAirQuality() {
  const latitudes = regions.map(region => region.latitude).join(',');
  const longitudes = regions.map(region => region.longitude).join(',');
  const url = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
  url.searchParams.set('latitude', latitudes);
  url.searchParams.set('longitude', longitudes);
  url.searchParams.set('current', 'pm10,pm2_5,us_aqi,european_aqi');
  url.searchParams.set('timezone', 'Asia/Kolkata');
  const response = await fetchJsonUrl(url, { label: 'Open-Meteo air-quality model' });
  const rows = Array.isArray(response.data) ? response.data : [response.data];
  if (rows.length !== regions.length) throw new Error('Air-quality provider returned an incomplete location set.');
  const items = rows.map((row, index) => {
    const current = row.current || {};
    const numeric = key => current[key] == null || !Number.isFinite(Number(current[key])) ? null : Number(current[key]);
    return { name: regions[index].name, capital: regions[index].capital, latitude: regions[index].latitude, longitude: regions[index].longitude,
      pm25: numeric('pm2_5'), pm10: numeric('pm10'), usAqi: numeric('us_aqi'), europeanAqi: numeric('european_aqi'), validAt: current.time || null };
  });
  return { payload: { items, provider: 'Open-Meteo Air Quality API · model output' }, etag: response.etag, lastModified: response.lastModified };
}
async function getAirQuality(force = false) {
  return cachedExternal('open-meteo-air-quality', 30 * 60_000, force, fetchAirQuality, { items: [], provider: 'Open-Meteo Air Quality API' });
}

async function fetchFirmsHotspots() {
  const key = String(process.env.NASA_FIRMS_MAP_KEY || '').trim();
  if (!key) throw new Error('NASA FIRMS MAP_KEY is not configured. Set NASA_FIRMS_MAP_KEY in your private .env file.');
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new Error('NASA FIRMS MAP_KEY format is invalid. Check the key in your private .env file.');
  // India bounding box: west,south,east,north. NRT data are satellite hotspot detections, not verified ground fires.
  const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(key)}/VIIRS_SNPP_NRT/60,5,100,38/1`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(18_000),
    headers: { 'Accept': 'text/csv,text/plain;q=0.9,*/*;q=0.8', 'User-Agent': 'NEXUS-RAAHAT-360/1.2.5 (independent educational awareness platform)' }
  });
  if (!response.ok) throw new Error(`NASA FIRMS returned HTTP ${response.status}. Check the MAP_KEY and provider availability.`);
  const csv = await response.text();
  if (!/^\s*latitude\s*,\s*longitude\s*,/i.test(csv)) throw new Error('NASA FIRMS returned an unexpected response. Confirm the MAP_KEY and API endpoint.');
  const items = normalizeFirmsCsv(csv);
  return { payload: { items, provider: 'NASA FIRMS · VIIRS Suomi-NPP NRT', endpoint: 'https://firms.modaps.eosdis.nasa.gov/api/area/' } };
}
async function getFirmsHotspots(force = false) {
  const keyConfigured = Boolean(String(process.env.NASA_FIRMS_MAP_KEY || '').trim());
  if (!keyConfigured) {
    const cached = getExternalCache('nasa-firms-viirs-india');
    if (cached) return { ...cached.payload, status: 'STALE', fetchedAt: cached.fetchedAt, cached: true, warning: 'NASA FIRMS MAP_KEY is no longer configured. Showing the last successful satellite data retrieval.' };
    return { items: [], provider: 'NASA FIRMS · VIIRS Suomi-NPP NRT', status: 'NOT CONFIGURED', fetchedAt: null, cached: false, warning: 'Add your free NASA FIRMS MAP_KEY to the private .env file to enable live satellite hotspot data. No detections are fabricated.' };
  }
  return cachedExternal('nasa-firms-viirs-india', 30 * 60_000, force, fetchFirmsHotspots, { items: [], provider: 'NASA FIRMS · VIIRS Suomi-NPP NRT' });
}

app.get('/api/alerts', async (req, res) => {
  const payload = await getLiveAlerts(req.query.refresh === '1');
  res.json(payload);
});
app.get('/api/news', async (req, res) => {
  const payload = await getLiveNews(req.query.refresh === '1');
  res.json(payload);
});
app.get('/api/imd-current-weather', async (req, res) => {
  const payload = await getImdCurrentWeather(req.query.refresh === '1');
  res.json({ ...payload, attribution: 'India Meteorological Department current weather station observations. Observation times are supplied by IMD and displayed in UTC where indicated.' });
});
app.get('/api/imd-city-forecast', async (req, res) => {
  const payload = await getImdCityForecast(req.query.refresh === '1');
  res.json({ ...payload, attribution: 'India Meteorological Department official city forecast feed. Refer to the IMD city portal for the latest issued bulletin.' });
});
app.get('/api/air-quality', async (req, res) => {
  const payload = await getAirQuality(req.query.refresh === '1');
  res.json(payload);
});
app.get('/api/fires', async (req, res) => {
  const payload = await getFirmsHotspots(req.query.refresh === '1');
  res.json({ ...payload, attribution: 'NASA Fire Information for Resource Management System (FIRMS), VIIRS Suomi-NPP near-real-time data. Satellite hotspots are not independently confirmed fires.' });
});

app.get('/api/data-status', async (req, res) => {
  const cached = getLatestWeatherCache();
  const age = cached ? Date.now() - new Date(cached.fetchedAt).getTime() : Infinity;
  const weatherStatus = cached ? (age <= 15 * 60_000 ? 'ONLINE' : 'STALE') : 'UNAVAILABLE';
  const liveNames = [
    ['IMD current weather observations', 'imd-current-weather', 'Official station observations including temperature, humidity, wind and rainfall where supplied.'],
    ['IMD city forecast', 'imd-city-forecast', 'Official seven-day city forecast fields from the IMD API reference.'],
    ['IMD district warnings', 'imd-district-warnings', 'Official district-wise meteorological warning data.'],
    ['IMD district nowcast', 'imd-district-nowcast', 'Official district nowcast information.'],
    ['NDMA SACHET CAP/RSS', 'ndma-sachet-rss', 'National CAP warning feed; ETag-aware cache.'],
    ['GDACS event API', 'gdacs-events-india-region', 'Global hazard events filtered to the India region and nearby waters.'],
    ['USGS earthquake catalogue', 'usgs-earthquake-events-india', 'USGS ComCat earthquake event catalogue filtered to the India region. Events are not local alerts.'],
    ['NASA FIRMS satellite hotspots', 'nasa-firms-viirs-india', 'VIIRS Suomi-NPP satellite hotspot detections. These are not individually confirmed ground fires.'],
    ['GDELT live news', 'gdelt-india-hazard-news', 'Media coverage search; not an official warning or verified incident.'],
    ['Open-Meteo air quality', 'open-meteo-air-quality', 'Modelled air-quality indicators for regional reference points.']
  ].map(([name, key, description]) => {
    const item = getExternalCache(key);
    const itemAge = item ? Date.now() - new Date(item.fetchedAt).getTime() : Infinity;
    const ttl = key === 'gdelt-india-hazard-news' ? 8 * 60_000 : key === 'imd-current-weather' ? 5 * 60_000 : key === 'open-meteo-air-quality' ? 30 * 60_000 : key === 'nasa-firms-viirs-india' ? 30 * 60_000 : key === 'imd-city-forecast' ? 15 * 60_000 : key === 'gdacs-events-india-region' ? 6 * 60_000 : 5 * 60_000;
    const missingKey = key === 'nasa-firms-viirs-india' && !String(process.env.NASA_FIRMS_MAP_KEY || '').trim();
    return { name, status: !item ? (missingKey ? 'NOT CONFIGURED' : 'UNAVAILABLE') : itemAge <= ttl && !missingKey ? 'ONLINE' : 'STALE', detail: item ? `${description} Last successful retrieval: ${item.fetchedAt}.` : missingKey ? `${description} Configure NASA_FIRMS_MAP_KEY in .env to enable this optional feed.` : `${description} No successful response cached yet.` };
  });
  const incidentCount = db.prepare('SELECT COUNT(*) AS n FROM incidents').get().n;
  const resourceCount = db.prepare('SELECT COUNT(*) AS n FROM resources').get().n;
  res.json([
    { name: 'Application database', status: db.open ? 'ONLINE' : 'OFFLINE', detail: 'SQLite persistence for reports, inventory, requests and workflow records.' },
    { name: 'Open-Meteo forecast model', status: weatherStatus, detail: cached ? `Last successful model retrieval: ${cached.fetchedAt}. Forecast/model output, not official IMD observations.` : 'No successful forecast response is cached yet.' },
    ...liveNames,
    { name: 'OpenStreetMap live map tiles', status: 'CONFIGURED', detail: 'Live community map tiles with visible OpenStreetMap attribution. Tile availability is best-effort and subject to provider policy.' },
    { name: 'India state / UT reference catalogue', status: regions.length === 36 ? 'ONLINE' : 'STALE', detail: `${regions.filter(r => r.type === 'State').length} states and ${regions.filter(r => r.type === 'Union Territory').length} union territories; capital/reference coordinates only.` },
    { name: 'External field telemetry', status: 'NOT CONFIGURED', detail: 'No sensor network, verified field device, hospital/shelter registry or dispatch integration is connected.' },
    { name: 'Stored platform records', status: 'ONLINE', detail: `${incidentCount} incident reports and ${resourceCount} inventory records currently stored.` }
  ]);
});
app.get('/api/analytics', (req, res) => {
  const categories = db.prepare('SELECT category AS label,COUNT(*) AS value FROM incidents GROUP BY category ORDER BY value DESC').all();
  const verification = db.prepare('SELECT verification_status AS label,COUNT(*) AS value FROM incidents GROUP BY verification_status ORDER BY value DESC').all();
  const statuses = db.prepare('SELECT status AS label,COUNT(*) AS value FROM tasks GROUP BY status ORDER BY value DESC').all();
  const stock = db.prepare('SELECT name AS label,quantity,threshold FROM resources ORDER BY name').all();
  const reportTrend = db.prepare(`SELECT substr(created_at,1,10) AS label,COUNT(*) AS value FROM incidents
    WHERE created_at >= datetime('now','-30 days') GROUP BY substr(created_at,1,10) ORDER BY label`).all();
  res.json({ categories, verification, statuses, stock, reportTrend });
});
app.get('/api/reviewer/audit-trail', requireAdmin, (req, res) => {
  const limit = Math.max(1, Math.min(300, Number.parseInt(req.query.limit, 10) || 150));
  const rows = db.prepare(`
    SELECT source_type,event_id,record_key,record_label,event_type,note,actor,created_at FROM (
      SELECT 'INCIDENT' AS source_type,e.id AS event_id,i.tracking_id AS record_key,
        i.category AS record_label,e.event_type,e.note,e.actor,e.created_at
      FROM incident_events e JOIN incidents i ON i.id=e.incident_id
      UNION ALL
      SELECT 'RESOURCE' AS source_type,m.id AS event_id,CAST(r.id AS TEXT) AS record_key,
        r.name AS record_label,m.movement_type AS event_type,m.note,m.actor,m.created_at
      FROM resource_movements m JOIN resources r ON r.id=m.resource_id
      UNION ALL
      SELECT 'TASK' AS source_type,e.id AS event_id,CAST(t.id AS TEXT) AS record_key,
        t.title AS record_label,e.event_type,e.note,e.actor,e.created_at
      FROM task_events e JOIN tasks t ON t.id=e.task_id
    ) ORDER BY created_at DESC,event_id DESC LIMIT ?
  `).all(limit);
  res.setHeader('Cache-Control', 'no-store');
  res.json(rows);
});

app.get('/api/export/incidents.geojson', requireAdmin, (req, res) => {
  const exportedAt = now();
  const rows = db.prepare(`SELECT id,tracking_id,category,priority,state,locality,latitude,longitude,
    workflow_status,verification_status,created_at,updated_at FROM incidents ORDER BY created_at DESC`).all();
  const features = rows.map(row => {
    const hasPin = row.latitude !== null && row.longitude !== null &&
      Number.isFinite(Number(row.latitude)) && Number.isFinite(Number(row.longitude));
    return {
      type: 'Feature',
      geometry: hasPin ? { type: 'Point', coordinates: [row.longitude, row.latitude] } : null,
      properties: {
        id: row.id,
        trackingId: row.tracking_id,
        category: row.category,
        priority: row.priority,
        state: row.state,
        locality: row.locality,
        locationPrecision: hasPin ? 'Reporter-selected coordinate; reviewer-only export' : 'No map pin supplied',
        workflowStatus: row.workflow_status,
        verificationStatus: row.verification_status,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }
    };
  });
  res.setHeader('Content-Type', 'application/geo+json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="nexus-raahat-incidents-${exportedAt.slice(0, 10)}.geojson"`);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    type: 'FeatureCollection',
    name: 'NEXUS RAAHAT 360 reviewer incident export',
    metadata: {
      exportedAt,
      classification: 'Reviewer-only export of stored application incident records; not official emergency intelligence.',
      privacy: 'Reporter contact details and free-text descriptions are excluded. Coordinates are included only where an explicit map pin was supplied.'
    },
    features
  });
});

app.get('/api/export.json', requireAdmin, (req, res) => {
  const exportedAt = now();
  const payload = {
    exportedAt,
    platform: 'NEXUS RAAHAT 360',
    classification: 'Stored application records; not official emergency intelligence.',
    incidents: db.prepare('SELECT * FROM incidents ORDER BY created_at DESC').all(),
    resources: db.prepare('SELECT * FROM resources ORDER BY name').all(),
    resourceMovements: db.prepare('SELECT * FROM resource_movements ORDER BY created_at DESC').all(),
    resourceRequests: db.prepare('SELECT * FROM resource_requests ORDER BY created_at DESC').all(),
    tasks: db.prepare('SELECT * FROM tasks ORDER BY created_at DESC').all(),
    recoveryCases: db.prepare('SELECT * FROM recovery_cases ORDER BY created_at DESC').all(),
    recoveryMilestones: db.prepare('SELECT * FROM recovery_milestones ORDER BY created_at DESC').all()
  };
  res.setHeader('Content-Disposition', `attachment; filename="nexus-raahat-360-export-${exportedAt.slice(0, 10)}.json"`);
  res.json(payload);
});
app.get('/api/export/incidents.csv', requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT tracking_id,category,priority,state,locality,workflow_status,verification_status,created_at,updated_at FROM incidents ORDER BY created_at DESC').all();
  const columns = ['tracking_id','category','priority','state','locality','workflow_status','verification_status','created_at','updated_at'];
  const quote = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const csv = [columns.map(quote).join(','), ...rows.map(row => columns.map(key => quote(row[key])).join(','))].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="nexus-raahat-incidents-${new Date().toISOString().slice(0,10)}.csv"`);
  res.send('\uFEFF' + csv);
});

app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: isProduction ? '1h' : 0 }));
app.use('/api', (req, res) => res.status(404).json({ error: 'API endpoint not found.' }));
app.use((req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error(error);
  const status = Number(error.status || error.statusCode || 500);
  res.status(status >= 400 && status < 600 ? status : 500).json({ error: status >= 500 ? 'An unexpected server error occurred. Check the server log for details.' : error.message });
});

const server = app.listen(PORT, () => {
  console.log(`NEXUS RAAHAT 360 listening at http://localhost:${server.address().port}`);
  console.log(`Workspace database: ${path.join(DATA_DIR, 'nexus-raahat.sqlite')}`);
  console.log(`Reviewer account configured: ${db.prepare('SELECT COUNT(*) AS count FROM admins').get().count > 0 ? 'YES' : 'NO — set ADMIN_USERNAME and ADMIN_PASSWORD in .env'}`);
});
function shutdown() {
  server.close(() => {
    try { db.close(); } catch {}
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
