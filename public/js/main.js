import { STATES } from './state-data.js';
import { renderIndiaMap } from './map.js';
import { renderLiveMap, liveMapZoomIn, liveMapZoomOut, liveMapReset, liveMapInvalidate, liveMapEnablePinDrop, liveMapSetPin, liveMapClearPin } from './live-map.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const number = value => Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const dateTime = value => { if (!value) return '—'; const date = new Date(value); return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }); };
const dateShort = value => value ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const categories = ['Flood', 'Cyclone', 'Landslide', 'Earthquake', 'Heatwave', 'Thunderstorm', 'Fire', 'Industrial accident', 'Other'];
const priorities = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const taskStatuses = ['QUEUED', 'IN PROGRESS', 'BLOCKED', 'COMPLETED'];

const state = {
  regions: STATES,
  session: { authenticated: false, username: null, csrfToken: '', reviewerConfigured: false },
  dashboard: null,
  incidents: [],
  reviewerIncidents: [],
  auditTrail: [],
  resources: [],
  requests: [],
  tasks: [],
  recoveryCases: [],
  weather: { items: [], status: 'UNAVAILABLE', fetchedAt: null, warning: null },
  alerts: { items: [], sources: [], status: 'UNAVAILABLE', refreshedAt: null },
  news: { items: [], status: 'UNAVAILABLE', fetchedAt: null, warning: null },
  airQuality: { items: [], status: 'UNAVAILABLE', fetchedAt: null, warning: null },
  imdCityForecast: { items: [], status: 'UNAVAILABLE', fetchedAt: null, warning: null },
  imdCurrentWeather: { items: [], status: 'UNAVAILABLE', fetchedAt: null, warning: null },
  fires: { items: [], status: 'NOT CONFIGURED', fetchedAt: null, warning: null },
  alertFilter: 'ALL',
  analytics: null,
  dataSources: [],
  currentView: 'dashboard',
  reportFilter: 'ALL',
  activeReportsOnly: false,
  lowStockOnly: false,
  selectedRegion: 'Maharashtra',
  chartInstances: {},
  searchResults: [],
  theme: localStorage.getItem('nexusTheme') === 'dark' ? 'dark' : 'light'
};

async function api(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && state.session.csrfToken) headers.set('X-CSRF-Token', state.session.csrfToken);
  const response = await fetch(url, { ...options, method, headers, credentials: 'same-origin', cache: 'no-store' });
  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) {
    const error = new Error(payload?.error || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return payload;
}
function toast(message, type = 'info') {
  const stack = $('#toastStack');
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  stack.append(node);
  window.setTimeout(() => node.remove(), 4600);
}
function openModal(title, html, eyebrow = 'WORKSPACE ACTION') {
  $('#modalTitle').textContent = title;
  $('#modalEyebrow').textContent = eyebrow;
  $('#modalBody').innerHTML = html;
  $('#modalLayer').classList.add('open');
  $('#modalLayer').setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  $('#modalClose').focus();
}
function closeModal() {
  $('#modalLayer').classList.remove('open');
  $('#modalLayer').setAttribute('aria-hidden', 'true');
  $('#modalBody').replaceChildren();
  document.body.style.overflow = '';
}
function attachClose() {
  $$('[data-close-modal]').forEach(button => button.addEventListener('click', closeModal));
}
function emptyState(title, description) {
  return `<div class="empty-state"><span class="empty-icon">○</span><strong>${esc(title)}</strong><p>${esc(description)}</p></div>`;
}
function statusPill(value) {
  const key = String(value || '').toUpperCase();
  let css = 'status-neutral';
  if (['VERIFIED', 'ONLINE', 'COMPLETED', 'FULFILLED', 'PARTIALLY FULFILLED'].includes(key)) css = 'status-good';
  else if (['UNVERIFIED', 'STALE', 'PENDING', 'IN PROGRESS', 'UNDER REVIEW', 'MONITORING', 'PARTIAL', 'UNAVAILABLE', 'LOW STOCK'].includes(key)) css = 'status-warn';
  else if (['REJECTED', 'OFFLINE', 'BLOCKED', 'DECLINED', 'ERROR'].includes(key)) css = 'status-bad';
  else if (['NOT CONFIGURED', 'QUEUED', 'OPEN', 'PLANNING', 'CANCELLED'].includes(key)) css = 'status-neutral';
  return `<span class="status-pill ${css}">${esc(key || 'UNKNOWN')}</span>`;
}
function priorityPill(value) {
  return `<span class="priority-pill priority-${esc(value)}">${esc(value)}</span>`;
}
function showView(name) {
  const view = $(`#view-${name}`);
  if (!view) return;
  state.currentView = name;
  $$('.view').forEach(item => item.classList.toggle('active', item === view));
  $$('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.view === name));
  $('#crumbCurrent').textContent = view.dataset.title || name;
  $('#sidebar').classList.remove('open');
  if (window.matchMedia('(max-width: 900px)').matches) $('#sidebarToggle').setAttribute('aria-expanded', 'false');
  if (name === 'overview') { renderOverviewMap(); window.setTimeout(() => liveMapInvalidate($('#overviewMap')), 180); }
  if (name === 'dashboard') { renderDashboard(); liveMapInvalidate($('#dashboardMap')); window.setTimeout(() => liveMapInvalidate($('#dashboardMap')), 180); }
  if (name === 'map') { renderMaps(); window.setTimeout(() => liveMapInvalidate($('#mainMap')), 180); }
  if (name === 'weather') { renderWeather(); renderImdCurrentWeather(); }
  if (name === 'alerts') renderAlerts();
  if (name === 'news') renderNews();
  if (name === 'incidents') renderIncidents();
  if (name === 'resources') renderResources();
  if (name === 'tasks') renderTasks();
  if (name === 'analytics') renderAnalytics();
  if (name === 'sources') renderSources();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function populateRegionFilters() {
  const options = state.regions.map(region => `<option value="${esc(region.name)}">${esc(region.name)}</option>`).join('');
  $('#stateFilter').insertAdjacentHTML('beforeend', options);
}
function filters() {
  return {
    state: $('#stateFilter').value,
    category: $('#categoryFilter').value,
    priority: $('#priorityFilter').value,
    search: $('#globalSearch').value.trim().toLowerCase()
  };
}
function filteredIncidents() {
  const f = filters();
  return state.incidents.filter(item => {
    if (state.reportFilter !== 'ALL' && item.verification_status !== state.reportFilter) return false;
    if (state.activeReportsOnly && item.workflow_status === 'CLOSED') return false;
    if (f.state && item.state !== f.state) return false;
    if (f.category && item.category !== f.category) return false;
    if (f.priority && item.priority !== f.priority) return false;
    if (f.search) {
      const haystack = [item.tracking_id, item.category, item.priority, item.state, item.locality, item.verification_status, item.workflow_status].join(' ').toLowerCase();
      if (!haystack.includes(f.search)) return false;
    }
    return true;
  });
}
function filteredResources() {
  const q = $('#resourceSearch')?.value?.trim().toLowerCase() || '';
  const f = filters();
  return state.resources.filter(row => (!q || [row.name, row.category, row.location].join(' ').toLowerCase().includes(q)) && (!f.search || [row.name, row.category, row.location].join(' ').toLowerCase().includes(f.search)));
}

const quickSearchViews = [
  { title: 'Command centre', subtitle: 'National situational overview', kind: 'NAVIGATE', view: 'dashboard' },
  { title: 'India reference map', subtitle: 'Geographic intelligence and map layers', kind: 'MAP', view: 'map' },
  { title: 'Weather intelligence', subtitle: 'Model forecasts and observations', kind: 'WEATHER', view: 'weather' },
  { title: 'Live warnings', subtitle: 'Published warnings and hazard catalogues', kind: 'WARNINGS', view: 'alerts' },
  { title: 'Live news', subtitle: 'Disaster-related media coverage', kind: 'NEWS', view: 'news' },
  { title: 'Incident reports', subtitle: 'Public submissions and reviewer workflow', kind: 'REPORTS', view: 'incidents' },
  { title: 'Relief inventory', subtitle: 'Stock, requests and movements', kind: 'RESOURCES', view: 'resources' },
  { title: 'Tasks & recovery', subtitle: 'Coordination tasks and recovery milestones', kind: 'OPERATIONS', view: 'tasks' },
  { title: 'Analytics & reports', subtitle: 'Stored-record metrics and exports', kind: 'ANALYTICS', view: 'analytics' },
  { title: 'Data source health', subtitle: 'Provider availability and freshness', kind: 'SYSTEM', view: 'sources' }
];

function renderGlobalSearchSuggestions() {
  const host = $('#globalSearchSuggestions');
  if (!host) return;

  const query = $('#globalSearch').value.trim().toLowerCase();
  const results = [];
  const add = (item, searchText = '') => {
    if (results.length >= 12) return;
    if (query && !`${item.title} ${item.subtitle} ${searchText}`.toLowerCase().includes(query)) return;
    results.push(item);
  };

  quickSearchViews.forEach(item => add(item));
  if (query) {
    state.regions.forEach(region => add({
      title: region.name,
      subtitle: `${region.capital} · ${region.type} reference location`,
      kind: 'REGION',
      view: 'map',
      region: region.name
    }, region.capital));

    state.incidents.forEach(item => add({
      title: `${item.tracking_id} · ${item.category}`,
      subtitle: `${item.locality}, ${item.state} · ${item.verification_status}`,
      kind: 'INCIDENT',
      view: 'incidents',
      query: item.tracking_id
    }, `${item.description || ''} ${item.priority || ''}`));

    (state.alerts.items || []).forEach(item => add({
      title: item.title || item.event || 'Hazard record',
      subtitle: `${item.source || 'External source'} · ${item.location || 'Area not specified'}`,
      kind: 'WARNING / EVENT',
      view: 'alerts',
      query: item.title || item.event || ''
    }, `${item.event || ''} ${item.description || ''}`));

    (state.news.items || []).forEach(item => add({
      title: item.title || 'Untitled article',
      subtitle: `${item.source || 'Publisher'} · media coverage`,
      kind: 'NEWS',
      view: 'news',
      query: item.title || ''
    }, item.excerpt || ''));

    state.weather.items.forEach(item => add({
      title: item.name,
      subtitle: 'Weather reference location · Open-Meteo model',
      kind: 'WEATHER',
      view: 'weather',
      query: item.name
    }, ''));

    state.resources.forEach(item => add({
      title: item.name,
      subtitle: `${item.category} · ${item.location}`,
      kind: 'INVENTORY',
      view: 'resources',
      query: item.name
    }, item.category || ''));

    state.tasks.forEach(item => add({
      title: item.title,
      subtitle: `${item.state} · ${item.status} · ${item.assignee}`,
      kind: 'TASK',
      view: 'tasks',
      query: item.title
    }, item.description || ''));

    state.recoveryCases.forEach(item => add({
      title: item.title,
      subtitle: `${item.locality}, ${item.state} · ${item.status}`,
      kind: 'RECOVERY',
      view: 'tasks',
      query: item.title
    }, 'recovery case'));
  }

  state.searchResults = results.slice(0, 9);
  const heading = query ? 'WORKSPACE MATCHES' : 'QUICK NAVIGATION';
  const body = state.searchResults.map((item, index) => `
    <button type="button" class="global-search-result" role="option" data-search-index="${index}">
      <span class="search-result-kind">${esc(item.kind)}</span>
      <span class="search-result-copy"><strong>${esc(item.title)}</strong><small>${esc(item.subtitle)}</small></span>
      <span class="search-result-arrow" aria-hidden="true">↗</span>
    </button>`).join('');
  host.innerHTML = `<div class="search-results-heading"><span>${heading}</span><span>${query ? `${state.searchResults.length} FOUND` : 'TYPE TO SEARCH'}</span></div>${body || '<div class="search-no-results"><strong>No matching workspace records</strong><span>Try a region, reference number, hazard, publisher or resource name.</span></div>'}`;
  host.hidden = false;
  $('#globalSearch').setAttribute('aria-expanded', 'true');
}

function closeGlobalSearchSuggestions() {
  const host = $('#globalSearchSuggestions');
  if (!host) return;
  host.hidden = true;
  $('#globalSearch').setAttribute('aria-expanded', 'false');
}

function activateGlobalSearchResult(index) {
  const result = state.searchResults[index];
  if (!result) return;

  closeGlobalSearchSuggestions();

  if (result.region) {
    $('#globalSearch').value = '';
    state.selectedRegion = result.region;
    showView('map');
    return;
  }

  if (result.view === 'news') {
    $('#globalSearch').value = '';
    $('#newsSearch').value = result.query || '';
    showView('news');
    return;
  }

  if (result.view === 'weather') {
    $('#globalSearch').value = '';
    $('#weatherSearch').value = result.query || '';
    showView('weather');
    renderWeatherTable();
    return;
  }

  $('#globalSearch').value = result.query || '';
  showView(result.view);
}

function bindNavigation() {
  $('#brandHome').addEventListener('click', event => { event.preventDefault(); showView('overview'); });
  $('#sidebarToggle').setAttribute('aria-expanded', String(!window.matchMedia('(max-width: 900px)').matches));
  $$('.nav-item').forEach(button => {
    const label = $('span:not(.nav-symbol)', button)?.textContent.trim() || button.dataset.view;
    button.title = label;
    button.addEventListener('click', () => showView(button.dataset.view));
  });
  $$('[data-open-view]').forEach(button => button.addEventListener('click', () => showView(button.dataset.openView)));
  $('#sidebarToggle').addEventListener('click', () => {
    const toggle = $('#sidebarToggle');
    if (window.matchMedia('(max-width: 900px)').matches) {
      const open = $('#sidebar').classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
    } else {
      const collapsed = $('#appShell').classList.toggle('sidebar-collapsed');
      toggle.setAttribute('aria-expanded', String(!collapsed));
      toggle.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
    }
  });
  $('#reviewerAction').addEventListener('click', () => state.session.authenticated ? showReviewerMenu() : showLoginForm());
  $('#themeToggle').addEventListener('click', toggleTheme);
  $('#modalClose').addEventListener('click', closeModal);
  $('#modalLayer').addEventListener('click', event => { if (event.target === $('#modalLayer')) closeModal(); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !$('#globalSearchSuggestions').hidden) { closeGlobalSearchSuggestions(); return; }
    if (event.key === 'Escape') closeModal();
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); $('#globalSearch').focus(); renderGlobalSearchSuggestions(); }
    if (event.key === 'Enter' && document.activeElement === $('#globalSearch') && !$('#globalSearchSuggestions').hidden) { const first = $('#globalSearchSuggestions [data-search-index]'); if (first) { event.preventDefault(); activateGlobalSearchResult(Number(first.dataset.searchIndex)); } }
    if (event.key === 'ArrowDown' && document.activeElement === $('#globalSearch')) { const first = $('#globalSearchSuggestions [data-search-index]'); if (first) { event.preventDefault(); first.focus(); } }
    if (event.key === 'ArrowDown' && document.activeElement.closest?.('#globalSearchSuggestions')) { const results = $('#globalSearchSuggestions [data-search-index]'); const next = results[results.indexOf(document.activeElement) + 1]; if (next) { event.preventDefault(); next.focus(); } }
    if (event.key === 'ArrowUp' && document.activeElement.closest?.('#globalSearchSuggestions')) { const results = $('#globalSearchSuggestions [data-search-index]'); const index = results.indexOf(document.activeElement); if (index <= 0) { event.preventDefault(); $('#globalSearch').focus(); } else { event.preventDefault(); results[index - 1].focus(); } }
  });
  $('#globalSearch').addEventListener('focus', renderGlobalSearchSuggestions);
  $('#globalSearchSuggestions').addEventListener('mousedown', event => { if (event.target.closest('[data-search-index]')) event.preventDefault(); });
  $('#globalSearchSuggestions').addEventListener('click', event => { const option = event.target.closest('[data-search-index]'); if (option) activateGlobalSearchResult(Number(option.dataset.searchIndex)); });
  document.addEventListener('pointerdown', event => { if (!event.target.closest('.global-search-wrap')) closeGlobalSearchSuggestions(); });
  $('#globalSearch').addEventListener('input', () => {
    renderGlobalSearchSuggestions();
    if (state.currentView === 'incidents') renderIncidents();
    if (state.currentView === 'map') renderMaps();
    if (state.currentView === 'news') renderNews();
    if (state.currentView === 'alerts') renderAlerts();
    if (state.currentView === 'resources') renderResources();
    if (state.currentView === 'tasks') renderTasks();
  });
  ['stateFilter', 'categoryFilter', 'priorityFilter'].forEach(id => $(`#${id}`).addEventListener('change', () => {
    if (state.currentView === 'incidents') renderIncidents();
    if (state.currentView === 'map') renderMaps();
    if (state.currentView === 'dashboard') renderDashboard();
    if (state.currentView === 'overview') renderOverviewMap();
    if (state.currentView === 'alerts') renderAlerts();
  }));
  $('#refreshAll').addEventListener('click', () => loadWorkspace(true).catch(error => toast(error.message, 'error')));
  $('#refreshWeather').addEventListener('click', () => Promise.all([loadWeather(true), loadAirQuality(true), loadImdCityForecast(true), loadImdCurrentWeather(true)]).then(async () => { await loadSources(); renderWeather(); renderImdCurrentWeather(); renderMaps(); renderOverviewMap(); renderSources(); toast('Weather and IMD observation / forecast providers rechecked.', 'success'); }).catch(error => toast(error.message, 'error')));
  $('#refreshAlerts').addEventListener('click', () => loadLiveAlerts(true).then(async () => { await loadSources(); renderAlerts(); renderMaps(); renderOverviewMap(); renderDashboard(); renderSources(); toast('Warning feeds rechecked.', 'success'); }).catch(error => toast(error.message, 'error')));
  $('#refreshNews').addEventListener('click', () => loadLiveNews(true).then(async () => { await loadSources(); renderNews(); renderDashboard(); renderSources(); toast('News provider rechecked.', 'success'); }).catch(error => toast(error.message, 'error')));
  $('#refreshFires').addEventListener('click', () => loadFires(true).then(async () => { await loadSources(); renderFireHotspots(); renderMaps(); renderOverviewMap(); renderSources(); toast('NASA FIRMS satellite feed rechecked.', 'success'); }).catch(error => toast(error.message, 'error')));
  $('#newsSearch').addEventListener('input', renderNews);
  $('#imdCityForecastSearch').addEventListener('input', renderImdCityForecast);
  $('#imdCurrentWeatherSearch').addEventListener('input', renderImdCurrentWeather);
  $('#newsSort').addEventListener('change', renderNews);
  $$('[data-alert-filter]').forEach(button => button.addEventListener('click', () => { state.alertFilter = button.dataset.alertFilter; $$('[data-alert-filter]').forEach(item => item.classList.toggle('active', item === button)); renderAlerts(); }));
  $('#weatherSearch').addEventListener('input', renderWeatherTable);
  $('#resourceSearch').addEventListener('input', renderResources);
  $('#clearLowStockFilter').addEventListener('click', () => { state.lowStockOnly = false; renderResources(); });
  $('#taskStatusFilter').addEventListener('change', renderTasks);
  ['layerWeather', 'layerImdAlerts', 'layerGdacs', 'layerUSGS', 'layerFirms', 'layerIncidents'].forEach(id => $(`#${id}`).addEventListener('change', renderMaps));
  $('#openReportForm').addEventListener('click', showReportForm);
  $('#openTracking').addEventListener('click', showTrackingForm);
  $('#openReviewLogin').addEventListener('click', () => state.session.authenticated ? loadReviewerIncidents().then(renderIncidents) : showLoginForm());
  $('#openAddResource').addEventListener('click', showResourceForm);
  $('#openResourceRequest').addEventListener('click', showResourceRequestForm);
  $('#openTaskForm').addEventListener('click', showTaskForm);
  $('#openRecoveryForm').addEventListener('click', showRecoveryForm);
  $('#refreshSources').addEventListener('click', async () => {
    const button = $('#refreshSources');
    button.disabled = true; button.dataset.originalText ||= button.textContent; button.textContent = 'Checking feeds…';
    try {
      await Promise.all([loadWeather(true), loadLiveAlerts(true), loadLiveNews(true), loadAirQuality(true), loadImdCityForecast(true), loadImdCurrentWeather(true), loadFires(true)]);
      await loadSources();
      renderSources(); renderAlerts(); renderNews(); renderWeather(); renderMaps(); renderOverviewMap(); renderDashboard();
      toast('All configured external source checks completed. Review each provider status below.', 'success');
    } catch (error) { toast(`Source refresh could not complete: ${error.message}`, 'error'); }
    finally { button.disabled = false; button.textContent = button.dataset.originalText || '↻ Recheck sources'; }
  });
  $('#exportJson').addEventListener('click', () => exportRecords('json'));
  $('#exportCsv').addEventListener('click', () => exportRecords('csv'));
  $('#printReport').addEventListener('click', () => window.print());
  $('#generateSitrep').addEventListener('click', generateSitRep);
  $('#refreshAuditTrail').addEventListener('click', async () => {
    const button = $('#refreshAuditTrail'); button.disabled = true;
    try { await loadAuditTrail(); renderAuditTrail(); toast('Audit trail refreshed from stored event records.', 'success'); }
    catch (error) { toast(error.message, 'error'); }
    finally { button.disabled = false; }
  });
  $('#exportGeoJson').addEventListener('click', () => exportRecords('geojson'));
  $$('[data-report-filter]').forEach(button => button.addEventListener('click', () => {
    state.reportFilter = button.dataset.reportFilter;
    state.activeReportsOnly = false;
    $$('[data-report-filter]').forEach(item => item.classList.toggle('active', item === button));
    renderIncidents();
  }));
}

function generateSitRep() {
  const generatedAt = new Date();
  const k = state.dashboard?.kpis || {};
  const sources = state.dataSources || [];
  const incidentRows = [...state.incidents].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 12);
  const alertRows = [...(state.alerts.items || [])].slice(0, 10);
  const weatherRows = [...(state.weather.items || [])].filter(row => Number.isFinite(Number(row.temperature))).slice(0, 8);
  const sourceRows = sources.map(source => `<tr><td>${esc(source.name || source.source || 'Provider')}</td><td>${esc(source.status || 'UNKNOWN')}</td><td>${esc(source.detail || source.message || '—')}</td></tr>`).join('');
  const reportRows = incidentRows.map(row => `<tr><td>${esc(row.tracking_id)}</td><td>${esc(row.category)}</td><td>${esc(row.state)} · ${esc(row.locality)}</td><td>${esc(row.verification_status)}</td><td>${dateTime(row.created_at)}</td></tr>`).join('');
  const alertList = alertRows.map(row => `<li><strong>${esc(row.title || row.event || 'Hazard notice')}</strong> — ${esc(row.source || 'Unknown source')}; ${esc(row.location || 'Area not specified')}; ${esc(row.severity || row.urgency || 'Severity not provided')}</li>`).join('');
  const weatherList = weatherRows.map(row => `<li><strong>${esc(row.name)}</strong>: ${row.temperature == null ? '—' : `${number(row.temperature)} °C`} · humidity ${row.humidity == null ? '—' : `${number(row.humidity)}%`} · ${esc(row.validAt || 'time not supplied')}</li>`).join('');
  $('#sitrepPrintRoot').innerHTML = `<header class="sitrep-header"><img src="/assets/nexus-mark.svg" alt="NEXUS mark"><div><p>INDEPENDENT EDUCATIONAL / EXHIBITION AWARENESS PLATFORM</p><h1>Situation Report (SitRep)</h1><span>NEXUS RAAHAT 360 · Generated ${dateTime(generatedAt.toISOString())}</span></div></header><div class="sitrep-warning"><strong>NOT AN OFFICIAL GOVERNMENT REPORT OR EMERGENCY BULLETIN</strong><p>This document summarises information currently loaded in this independent platform. It is not an official NDMA/IMD assessment, verified field picture, dispatch order or substitute for authoritative sources.</p></div><h2>1. Workspace snapshot</h2><div class="sitrep-kpis"><div><small>Active platform reports</small><strong>${number(k.activeIncidents ?? 0)}</strong></div><div><small>Verified reports</small><strong>${number(k.verifiedReports ?? 0)}</strong></div><div><small>Unverified reports</small><strong>${number(k.unverifiedReports ?? 0)}</strong></div><div><small>Low-stock items</small><strong>${number(k.lowStockItems ?? 0)}</strong></div><div><small>Active tasks</small><strong>${number(k.activeTasks ?? 0)}</strong></div><div><small>Provider alert records</small><strong>${number(alertRows.length)}</strong></div></div><h2>2. Recent platform incident submissions</h2><table><thead><tr><th>Tracking ID</th><th>Category</th><th>Area</th><th>Review status</th><th>Submitted</th></tr></thead><tbody>${reportRows || '<tr><td colspan="5">No incident reports are currently stored.</td></tr>'}</tbody></table><h2>3. External warning feed records</h2><ul>${alertList || '<li>No warning records are currently loaded. Check provider status before interpreting this as absence of warnings.</li>'}</ul><h2>4. Weather model context</h2><p>Open-Meteo numerical model output; not official station observations or an IMD forecast.</p><ul>${weatherList || '<li>No current weather model values are loaded.</li>'}</ul><h2>5. Provider status</h2><table><thead><tr><th>Source</th><th>Status</th><th>Notes</th></tr></thead><tbody>${sourceRows || '<tr><td colspan="3">Provider health has not been loaded.</td></tr>'}</tbody></table><footer>Prepared by NEXUS RAAHAT 360 · Independent awareness and coordination workflow platform · Generated ${dateTime(generatedAt.toISOString())}. Verify all information with the issuing source before any decision.</footer>`;
  document.body.classList.add('sitrep-printing');
  const cleanup = () => { document.body.classList.remove('sitrep-printing'); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  window.setTimeout(() => window.print(), 80);
}

async function loadSession() {
  state.session = await api('/api/session');
  updateReviewerUI();
}
function updateReviewerUI() {
  const signedIn = state.session.authenticated;
  $('#reviewerName').textContent = signedIn ? state.session.username : 'Public workspace';
  $('#reviewerRole').textContent = signedIn ? 'Authorised reviewer' : 'Not signed in';
  $('#reviewerAvatar').textContent = signedIn ? state.session.username.slice(0, 1).toUpperCase() : 'P';
  $('#reviewerAction').textContent = signedIn ? '⋯' : '↗';
  $('#reviewerAction').title = signedIn ? 'Reviewer account' : 'Reviewer sign in';
  $$('.reviewer-only').forEach(node => node.classList.toggle('is-hidden', !signedIn));
  $('#requestPublicNote').classList.toggle('is-hidden', signedIn);
  if (!signedIn) { state.auditTrail = []; renderAuditTrail(); }
}
async function loadWorkspace(showToast = false) {
  const [dashboard, incidents, resources, tasks, recovery, analytics] = await Promise.all([
    api('/api/dashboard'), api('/api/incidents'), api('/api/resources'), api('/api/tasks'), api('/api/recovery'), api('/api/analytics')
  ]);
  state.dashboard = dashboard;
  state.incidents = incidents;
  state.resources = resources;
  state.tasks = tasks;
  state.recoveryCases = recovery;
  state.analytics = analytics;
  if (state.session.authenticated) await Promise.all([loadReviewerIncidents(), loadAuditTrail()]);
  else { state.requests = []; state.reviewerIncidents = []; state.auditTrail = []; }
  await loadSources();
  renderAll();
  $('#lastUpdated').textContent = `Updated ${new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
  if (showToast) toast('Workspace data refreshed from the application database.', 'success');
  // Weather is external and can be slow or unavailable. Render stored records
  // immediately, then refresh weather/source indicators without blocking the UI.
  loadWeather(false).then(async () => {
    await loadSources();
    renderWeather();
    renderMaps();
    renderOverviewMap();
    renderDashboard();
    renderSources();
  }).catch(error => console.warn('Weather refresh failed:', error.message));
}
async function loadReviewerIncidents() {
  if (!state.session.authenticated) return;
  const [incidents, requests] = await Promise.all([api('/api/reviewer/incidents'), api('/api/requests')]);
  state.reviewerIncidents = incidents;
  state.requests = requests;
}
async function loadWeather(force = false) {
  try {
    const query = force ? '?refresh=1' : '';
    state.weather = await api(`/api/weather${query}`);
  } catch (error) {
    state.weather = { items: [], status: 'UNAVAILABLE', fetchedAt: null, warning: `Open-Meteo request failed: ${error.message}` };
  }
}
async function loadLiveAlerts(force = false) {
  try { state.alerts = await api(`/api/alerts${force ? '?refresh=1' : ''}`); }
  catch (error) { state.alerts = { items: [], sources: [], status: 'UNAVAILABLE', warning: error.message, refreshedAt: null }; }
}
async function loadLiveNews(force = false) {
  try { state.news = await api(`/api/news${force ? '?refresh=1' : ''}`); }
  catch (error) { state.news = { items: [], status: 'UNAVAILABLE', warning: error.message, fetchedAt: null }; }
}
async function loadAirQuality(force = false) {
  try { state.airQuality = await api(`/api/air-quality${force ? '?refresh=1' : ''}`); }
  catch (error) { state.airQuality = { items: [], status: 'UNAVAILABLE', warning: error.message, fetchedAt: null }; }
}
async function loadImdCityForecast(force = false) {
  try { state.imdCityForecast = await api(`/api/imd-city-forecast${force ? '?refresh=1' : ''}`); }
  catch (error) { state.imdCityForecast = { items: [], status: 'UNAVAILABLE', warning: error.message, fetchedAt: null }; }
}
async function loadImdCurrentWeather(force = false) {
  try { state.imdCurrentWeather = await api(`/api/imd-current-weather${force ? '?refresh=1' : ''}`); }
  catch (error) { state.imdCurrentWeather = { items: [], status: 'UNAVAILABLE', warning: error.message, fetchedAt: null }; }
}
async function loadFires(force = false) {
  try { state.fires = await api(`/api/fires${force ? '?refresh=1' : ''}`); }
  catch (error) { state.fires = { items: [], status: 'UNAVAILABLE', warning: error.message, fetchedAt: null }; }
}
async function loadSources() {
  // The server is authoritative for provider health because it owns the cache.
  // Do not overwrite it with a transient, not-yet-loaded client weather state.
  try { state.dataSources = await api('/api/data-status'); }
  catch { state.dataSources = []; }
}
function renderAll() {
  renderOverviewMap();
  renderDashboard();
  renderMaps();
  renderWeather();
  renderAlerts();
  renderNews();
  renderIncidents();
  renderResources();
  renderTasks();
  renderAnalytics();
  renderSources();
  $('#unverifiedNavCount').textContent = String(state.dashboard?.kpis?.unverifiedReports || 0);
  $('#liveAlertNavCount').textContent = state.alerts.items.length ? String(state.alerts.items.length) : '—';
  $('#footerYear').textContent = new Date().getFullYear();
}
function renderOverviewMap() {
  const target = $('#overviewMap');
  if (!target) return;
  const rendered = renderLiveMap(target, {
    mini: true,
    regions: state.regions,
    weather: state.weather,
    alerts: state.alerts,
    fires: state.fires,
    incidents: filteredIncidents().slice(0, 80),
    showWeather: true,
    showImd: true,
    showGdacs: true,
    showUSGS: true,
    showFirms: true,
    showIncidents: true,
    onSelect: name => { state.selectedRegion = name; showView('map'); },
    onIncident: id => {
      const incident = state.incidents.find(row => row.id === id);
      if (incident) showMapIncident(incident);
    }
  });
  if (!rendered) {
    renderIndiaMap(target, {
      incidents: filteredIncidents().slice(0, 80),
      showWeather: true,
      showIncidents: true,
      mini: true,
      selectedState: state.selectedRegion,
      onSelect: name => { state.selectedRegion = name; showView('map'); },
      onIncident: id => {
        const incident = state.incidents.find(row => row.id === id);
        if (incident) showMapIncident(incident);
      }
    });
    const status = $('#overviewMapStatus');
    if (status) { status.textContent = 'REFERENCE MAP · LEAFLET UNAVAILABLE'; status.className = 'status-pill status-warn'; }
  }
}

function renderDashboard() {
  const k = state.dashboard?.kpis || {};
  const cards = [
    ['Active incidents', k.activeIncidents ?? 0, 'Open platform reports', '⚑', 'incidents', 'ACTIVE'],
    ['Verified reports', k.verifiedReports ?? 0, 'Reviewer status: verified', '✓', 'incidents', 'VERIFIED'],
    ['Unverified reports', k.unverifiedReports ?? 0, 'Awaiting reviewer assessment', '!', 'incidents', 'UNVERIFIED'],
    ['Weather locations', state.weather.items.length, 'Open-Meteo model reference points', '◉', 'weather', ''],
    ['Low-stock alerts', k.lowStockItems ?? 0, 'At or below item threshold', '▤', 'resources', 'LOW_STOCK'],
    ['Active tasks', k.activeTasks ?? 0, 'Not marked completed', '↗', 'tasks', 'ACTIVE']
  ];
  $('#kpiGrid').innerHTML = cards.map(([label, value, foot, icon, view, filter]) => `<button class="kpi-card" type="button" data-kpi-view="${view}" data-kpi-filter="${filter}"><span class="kpi-top"><span class="kpi-label">${esc(label)}</span><span class="kpi-icon">${icon}</span></span><strong class="kpi-value">${number(value)}</strong><small class="kpi-foot">${esc(foot)}</small></button>`).join('');
  $$('[data-kpi-view]').forEach(button => button.addEventListener('click', () => {
    const filter = button.dataset.kpiFilter;
    if (button.dataset.kpiView === 'incidents') {
      state.activeReportsOnly = filter === 'ACTIVE';
      state.reportFilter = ['VERIFIED', 'UNVERIFIED'].includes(filter) ? filter : 'ALL';
      $$('[data-report-filter]').forEach(item => item.classList.toggle('active', item.dataset.reportFilter === state.reportFilter));
    }
    if (button.dataset.kpiView === 'resources') state.lowStockOnly = filter === 'LOW_STOCK';
    if (button.dataset.kpiView === 'tasks') $('#taskStatusFilter').value = filter === 'ACTIVE' ? 'ACTIVE' : '';
    showView(button.dataset.kpiView);
  }));
  const summary = [
    ['Stored incident reports', state.incidents.length],
    ['Relief inventory items', state.resources.length],
    ['Pending resource requests', k.pendingRequests ?? state.requests.length],
    ['Recovery cases', state.recoveryCases.length],
    ['Weather provider', state.weather.status]
  ];
  $('#situationSnapshot').innerHTML = summary.map(([label, value]) => `<div class="snapshot-row"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('');
  const recent = state.dashboard?.recentIncidents || [];
  $('#recentActivity').innerHTML = recent.length ? recent.map(item => `<div class="activity-row"><i class="activity-pin"></i><div class="activity-copy"><strong>${esc(item.tracking_id)} · ${esc(item.category)}</strong><small>${esc(item.locality)}, ${esc(item.state)} · ${esc(item.verification_status)}</small></div><time>${dateShort(item.created_at)}</time></div>`).join('') : emptyState('No report activity', 'Public submissions will appear here after they are stored.');
  const low = state.dashboard?.lowStock || [];
  $('#resourceWatch').innerHTML = low.length ? low.map(item => `<div class="resource-watch-row"><div><strong>${esc(item.name)}</strong><small>${esc(item.location)}</small></div><span class="stock-value">${number(item.quantity)} / ${number(item.threshold)} ${esc(item.unit)}</span></div>`).join('') : emptyState('No stock alerts', 'Inventory items at or below their thresholds will appear here.');
  const warningItems = (state.alerts.items || []).slice(0, 3);
  $('#dashboardAlertFeed').innerHTML = warningItems.length ? warningItems.map(item => `<div class="live-brief-row"><span class="severity-dot severity-${esc(item.severity || 'unknown')}"></span><div><strong>${esc(item.title)}</strong><small>${esc(item.source)} · ${esc(item.location || 'Area not specified')}</small></div></div>`).join('') : `<div class="feed-empty">${state.alerts.status === 'UNAVAILABLE' ? 'Warning providers are currently unavailable.' : 'No alert records returned in the latest provider response.'}</div>`;
  const newsItems = (state.news.items || []).slice(0, 3);
  $('#dashboardNewsFeed').innerHTML = newsItems.length ? newsItems.map(item => `<a class="live-brief-row news-brief-row" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer"><span class="news-brief-index">↗</span><div><strong>${esc(item.title)}</strong><small>${esc(item.source)} · ${dateTime(parseGdeltTime(item.publishedAt))}</small></div></a>`).join('') : `<div class="feed-empty">${state.news.status === 'UNAVAILABLE' ? 'News provider is currently unavailable.' : 'No matching coverage returned by the provider.'}</div>`;
  const dashboardMap = $('#dashboardMap');
  const dashboardMapRendered = renderLiveMap(dashboardMap, {
    mini: true, regions: state.regions, weather: state.weather, alerts: state.alerts, fires: state.fires,
    incidents: filteredIncidents().slice(0, 80), showWeather: true, showImd: true, showGdacs: true,
    showUSGS: true, showFirms: true, showIncidents: true,
    onSelect: name => { state.selectedRegion = name; showView('map'); renderMaps(); },
    onIncident: id => { const incident = state.incidents.find(row => row.id === id); if (incident) showMapIncident(incident); }
  });
  if (!dashboardMapRendered) {
    const status = $('#dashboardMapStatus');
    if (status) { status.textContent = 'LIVE MAP UNAVAILABLE'; status.className = 'status-pill status-warn'; }
    dashboardMap.textContent = 'The interactive map library is unavailable. No schematic or simulated map is being substituted.';
  } else window.setTimeout(() => liveMapInvalidate($('#dashboardMap')), 120);
  renderAuditTrail();
}

function renderMaps() {
  const mapIncidents = filteredIncidents();
  const rendered = renderLiveMap($('#mainMap'), {
    regions: state.regions, weather: state.weather, alerts: state.alerts, fires: state.fires, incidents: mapIncidents,
    showWeather: $('#layerWeather').checked,
    showImd: $('#layerImdAlerts').checked,
    showGdacs: $('#layerGdacs').checked,
    showUSGS: $('#layerUSGS').checked,
    showFirms: $('#layerFirms').checked,
    showIncidents: $('#layerIncidents').checked,
    onSelect: name => { state.selectedRegion = name; renderMaps(); },
    onIncident: id => { const incident = state.incidents.find(row => row.id === id); if (incident) showMapIncident(incident); }
  });
  if (!rendered) {
    renderIndiaMap($('#mainMap'), {
      incidents: mapIncidents, showWeather: $('#layerWeather').checked, showIncidents: $('#layerIncidents').checked,
      selectedState: state.selectedRegion,
      onSelect: name => { state.selectedRegion = name; renderMaps(); },
      onIncident: id => { const incident = state.incidents.find(row => row.id === id); if (incident) showMapIncident(incident); }
    });
    $('#mapTileStatus').textContent = 'LIVE MAP LIBRARY UNAVAILABLE · REFERENCE VIEW';
    $('#mapTileStatus').className = 'status-pill status-warn';
  }
  const selected = state.regions.find(region => region.name === state.selectedRegion) || state.regions[0];
  const weather = state.weather.items.find(row => row.name === selected.name);
  const air = state.airQuality.items.find(row => row.name === selected.name);
  const incidents = state.incidents.filter(row => row.state === selected.name);
  const selectedName = selected.name.toLowerCase();
  const regionalAlerts = state.alerts.items.filter(item => `${item.state || ''} ${item.location || ''}`.toLowerCase().includes(selectedName));
  $('#regionInspector').innerHTML = `<div class="region-summary"><span class="status-pill status-neutral">${esc(selected.type.toUpperCase())}</span><h3>${esc(selected.name)}</h3><p>Capital / reference location: <strong>${esc(selected.capital)}</strong></p><p>Coordinates: ${selected.lat.toFixed(4)}, ${selected.lon.toFixed(4)}</p><div class="region-metrics"><div class="region-metric"><small>Stored reports</small><strong>${incidents.length}</strong></div><div class="region-metric"><small>Model temperature</small><strong>${weather?.temperature == null ? '—' : `${number(weather.temperature)} °C`}</strong></div><div class="region-metric"><small>Provider warning records</small><strong>${regionalAlerts.length || '—'}</strong></div><div class="region-metric"><small>US AQI model</small><strong>${air?.usAqi == null ? '—' : number(air.usAqi)}</strong></div></div>${weather ? `<p class="form-hint">Open-Meteo model timestamp: ${dateTime(weather.validAt)} · not an official observation</p>` : '<p class="form-hint">No current model output is available for this reference location.</p>'}</div>`;
  $('#regionList').innerHTML = state.regions.map(region => `<button class="region-list-item ${region.name === state.selectedRegion ? 'active' : ''}" data-region="${esc(region.name)}"><span>${esc(region.name)}</span><small>${esc(region.capital)}</small></button>`).join('');
  $$('[data-region]').forEach(button => button.addEventListener('click', () => { state.selectedRegion = button.dataset.region; renderMaps(); }));
}

function renderWeather() {
  const status = state.weather.status || 'UNAVAILABLE';
  $('#weatherSourceStatus').textContent = status;
  $('#weatherSourceStatus').className = `status-pill ${status === 'ONLINE' ? 'status-good' : status === 'STALE' ? 'status-warn' : 'status-neutral'}`;
  $('#weatherUpdated').textContent = state.weather.fetchedAt ? `Retrieved: ${dateTime(state.weather.fetchedAt)}` : 'No successful retrieval yet';
  const items = state.weather.items || [];
  const validTemperatures = items.filter(item => Number.isFinite(item.temperature));
  const avg = validTemperatures.length ? validTemperatures.reduce((total, item) => total + item.temperature, 0) / validTemperatures.length : null;
  const warmest = validTemperatures.length ? [...validTemperatures].sort((a, b) => b.temperature - a.temperature)[0] : null;
  const validHumidity = items.filter(item => Number.isFinite(item.humidity));
  const meanHumidity = validHumidity.length ? validHumidity.reduce((total, item) => total + item.humidity, 0) / validHumidity.length : null;
  const summary = [
    ['Reference locations with data', items.length, 'Out of 36 regions'],
    ['Mean temperature', avg == null ? '—' : `${avg.toFixed(1)} °C`, 'Model value; available regions only'],
    ['Warmest reference point', warmest?.name || '—', warmest ? `${number(warmest.temperature)} °C` : 'No values available'],
    ['Mean relative humidity', meanHumidity == null ? '—' : `${meanHumidity.toFixed(0)}%`, 'Model value; available regions only']
  ];
  $('#weatherSummary').innerHTML = summary.map(row => `<div class="weather-summary-card"><small>${esc(row[0])}</small><strong>${esc(row[1])}</strong><span>${esc(row[2])}</span></div>`).join('');
  const forecastSource = items.find(item => Array.isArray(item.daily) && item.daily.length)?.daily || [];
  $('#weatherForecast').innerHTML = forecastSource.length ? forecastSource.map(day => `<div class="forecast-day"><small>${new Date(`${day.date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short' })}</small><strong>${day.max == null ? '—' : `${number(day.max)}°`}</strong><span>${day.min == null ? '—' : `${number(day.min)}°`} min</span><i>${day.precipitationProbability == null ? '—' : `${number(day.precipitationProbability)}%`} rain chance</i></div>`).join('') : emptyState('Seven-day forecast unavailable', state.weather.warning || 'No forecast days have been returned yet.');
  renderWeatherTable();
  renderAirQuality();
  renderImdCityForecast();
  renderImdCurrentWeather();
  renderFireHotspots();
}
function renderWeatherTable() {
  const query = $('#weatherSearch').value.trim().toLowerCase();
  const items = (state.weather.items || []).filter(row => `${row.name} ${row.capital}`.toLowerCase().includes(query));
  $('#weatherTableBody').innerHTML = items.length ? items.map(row => `<tr><td><strong>${esc(row.name)}</strong><br><span class="muted">${esc(row.capital)} · ${esc(row.type)}</span></td><td>${row.temperature == null ? '—' : `${number(row.temperature)} °C`}</td><td>${row.feelsLike == null ? '—' : `${number(row.feelsLike)} °C`}</td><td>${row.humidity == null ? '—' : `${number(row.humidity)} %`}</td><td>${row.wind == null ? '—' : `${number(row.wind)} km/h`}</td><td>${row.precipitation == null ? '—' : `${number(row.precipitation)} mm`}</td><td>${statusPill(state.weather.status)}</td></tr>`).join('') : `<tr><td colspan="7" class="empty-table">${['NOT CONFIGURED', 'UNAVAILABLE'].includes(state.weather.status) ? 'No current or cached weather model output is available.' : 'No matching regional weather values.'}</td></tr>`;
}

function parseGdeltTime(value) {
  if (!value) return null;
  const match = String(value).match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/);
  return match ? `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z` : value;
}
function severityName(value) {
  const key = String(value || 'unknown').toLowerCase();
  return ({ extreme: 'Extreme', severe: 'Severe', moderate: 'Moderate', minor: 'Minor', unknown: 'Unrated' })[key] || 'Unrated';
}
function renderAlerts() {
  const status = state.alerts.status || 'UNAVAILABLE';
  $('#alertsOverallStatus').textContent = status;
  $('#alertsOverallStatus').className = `status-pill ${status === 'ONLINE' ? 'status-good' : status === 'PARTIAL' || status === 'STALE' ? 'status-warn' : 'status-neutral'}`;
  $('#alertSourceGrid').innerHTML = (state.alerts.sources || []).map(source => `<article class="alert-source-card"><div><strong>${esc(source.name)}</strong>${statusPill(source.status)}</div><p>${esc(source.detail)}</p>${source.fetchedAt ? `<small>Last successful response: ${dateTime(source.fetchedAt)}</small>` : ''}</article>`).join('') || emptyState('Feed status unavailable', state.alerts.warning || 'Could not retrieve source health from the application server.');
  const all = state.alerts.items || [];
  const activeFilters = filters();
  const filtered = all.filter(item => {
    const internationalEvent = /GDACS|USGS/i.test(String(item.source));
    if (state.alertFilter === 'INTERNATIONAL' && !internationalEvent) return false;
    if (state.alertFilter === 'OFFICIAL' && internationalEvent) return false;
    if (activeFilters.state && String(item.state || item.location || '').toLowerCase().indexOf(activeFilters.state.toLowerCase()) < 0) return false;
    if (activeFilters.category && !`${item.event || ''} ${item.title || ''}`.toLowerCase().includes(activeFilters.category.toLowerCase())) return false;
    if (activeFilters.priority) {
      const priorityBySeverity = { CRITICAL: ['extreme'], HIGH: ['severe'], MEDIUM: ['moderate'], LOW: ['minor', 'unknown'] };
      if (!priorityBySeverity[activeFilters.priority]?.includes(String(item.severity || 'unknown').toLowerCase())) return false;
    }
    if (activeFilters.search && !`${item.title || ''} ${item.event || ''} ${item.location || ''} ${item.state || ''} ${item.source || ''} ${item.description || ''}`.toLowerCase().includes(activeFilters.search)) return false;
    return true;
  });
  $('#liveAlertCount').textContent = `${filtered.length} record${filtered.length === 1 ? '' : 's'}`;
  $('#liveAlertNavCount').textContent = state.alerts.items.length ? String(state.alerts.items.length) : '—';
  $('#alertsFeed').innerHTML = filtered.length ? filtered.map(item => `<article class="alert-card alert-${esc(item.severity || 'unknown')}"><div class="alert-card-rail"></div><div class="alert-card-content"><div class="alert-card-meta"><span class="severity-label severity-${esc(item.severity || 'unknown')}">${severityName(item.severity)}</span><span>${esc(item.source)}</span><time>${dateTime(item.issuedAt)}</time></div><h3>${esc(item.title || item.event || 'Hazard alert')}</h3><p class="alert-location">⌖ ${esc(item.location || 'Area not specified')}${item.state ? ` · ${esc(item.state)}` : ''}</p><p>${esc(item.description || 'No additional detail supplied by the source.')}</p><div class="alert-card-footer"><span>${esc(item.locationPrecision || 'Provider-reported location')}</span><a href="${esc(item.sourceUrl || 'https://sachet.ndma.gov.in/')}" target="_blank" rel="noopener noreferrer">Open source record ↗</a></div></div></article>`).join('') : `<div class="panel alert-empty-state"><strong>${status === 'UNAVAILABLE' ? 'Live warning feeds are currently unavailable' : 'No matching records were returned'}</strong><p>${status === 'UNAVAILABLE' ? esc(state.alerts.warning || 'The connected agencies did not return a usable response. Check source links and retry.') : 'This does not mean that no hazard exists. Consult the original official portals for the latest information.'}</p><a href="https://sachet.ndma.gov.in/" target="_blank" rel="noopener noreferrer">Check NDMA SACHET directly ↗</a></div>`;
}
function renderNews() {
  const status = state.news.status || 'UNAVAILABLE';
  $('#newsOverallStatus').textContent = status;
  $('#newsOverallStatus').className = `status-pill ${status === 'ONLINE' ? 'status-good' : status === 'STALE' ? 'status-warn' : 'status-neutral'}`;
  $('#newsUpdated').textContent = state.news.fetchedAt ? `Last successful retrieval: ${dateTime(state.news.fetchedAt)}` : (state.news.warning || 'No successful news retrieval yet');
  const query = $('#newsSearch')?.value?.trim().toLowerCase() || '';
  const rows = (state.news.items || []).filter(item => `${item.title} ${item.source} ${item.excerpt}`.toLowerCase().includes(query));
  if ($('#newsSort')?.value === 'source') rows.sort((a, b) => a.source.localeCompare(b.source));
  else rows.sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));
  $('#newsFeed').innerHTML = rows.length ? rows.map(item => `<article class="news-card"><div class="news-card-top"><span class="news-source-tag">${esc(item.source)}</span><time>${dateTime(parseGdeltTime(item.publishedAt))}</time></div><h3>${esc(item.title)}</h3>${item.excerpt ? `<p>${esc(item.excerpt)}</p>` : ''}<div class="news-card-bottom"><span>${esc(item.language || 'Publisher language not supplied')}</span><a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">Read publisher article ↗</a></div></article>`).join('') : `<div class="panel alert-empty-state"><strong>${status === 'UNAVAILABLE' ? 'News provider unavailable' : 'No matching news articles returned'}</strong><p>${status === 'UNAVAILABLE' ? esc(state.news.warning || 'GDELT could not be reached. Try refreshing shortly.') : 'Try a broader search or refresh the feed. A successful empty result is not proof that no relevant event is occurring.'}</p><a href="https://www.gdeltproject.org/" target="_blank" rel="noopener noreferrer">GDELT Project ↗</a></div>`;
}
function renderAirQuality() {
  const status = state.airQuality.status || 'UNAVAILABLE';
  $('#airQualityStatus').textContent = status;
  $('#airQualityStatus').className = `status-pill ${status === 'ONLINE' ? 'status-good' : status === 'STALE' ? 'status-warn' : 'status-neutral'}`;
  const items = state.airQuality.items || [];
  $('#airQualityTableBody').innerHTML = items.length ? items.map(row => `<tr><td><strong>${esc(row.name)}</strong><br><span class="muted">${esc(row.capital)}</span></td><td>${row.usAqi == null ? '—' : number(row.usAqi)}</td><td>${row.pm25 == null ? '—' : `${number(row.pm25)} µg/m³`}</td><td>${row.pm10 == null ? '—' : `${number(row.pm10)} µg/m³`}</td><td>${dateTime(row.validAt)}</td><td>${statusPill(status)}</td></tr>`).join('') : `<tr><td colspan="6" class="empty-table">${esc(state.airQuality.warning || 'No current air-quality model output is available.')}</td></tr>`;
}
function renderImdCityForecast() {
  const feed = state.imdCityForecast || { items: [], status: 'UNAVAILABLE' };
  const status = feed.status || 'UNAVAILABLE';
  $('#imdCityForecastStatus').textContent = status;
  $('#imdCityForecastStatus').className = `status-pill ${status === 'ONLINE' ? 'status-good' : status === 'STALE' ? 'status-warn' : 'status-neutral'}`;
  $('#imdCityForecastUpdated').textContent = feed.fetchedAt ? `Last successful retrieval: ${dateTime(feed.fetchedAt)}` : (feed.warning || 'No official city forecast data retrieved yet.');
  const query = $('#imdCityForecastSearch')?.value?.trim().toLowerCase() || '';
  const items = (feed.items || []).filter(row => `${row.station} ${row.stationCode || ''}`.toLowerCase().includes(query));
  $('#imdCityForecastTableBody').innerHTML = items.length ? items.map(row => {
    const today = row.forecast?.find(day => day.day === 1);
    const day7 = row.forecast?.find(day => day.day === 7);
    const range = day => day && (day.max != null || day.min != null) ? `${day.max == null ? '—' : number(day.max)}° / ${day.min == null ? '—' : number(day.min)}°` : '—';
    return `<tr><td><strong>${esc(row.station)}</strong><br><span class="muted">Station ${esc(row.stationCode || '—')}</span></td><td>${esc(row.date || '—')}</td><td>${row.observedMax == null ? '—' : `${number(row.observedMax)}°`} / ${row.observedMin == null ? '—' : `${number(row.observedMin)}°`}</td><td>${row.rainfall24h == null ? '—' : `${number(row.rainfall24h)} mm`}</td><td>${row.humidityMorning == null ? '—' : `${number(row.humidityMorning)}%`} / ${row.humidityEvening == null ? '—' : `${number(row.humidityEvening)}%`}</td><td><strong>${range(today)}</strong><br><span class="muted">${esc(today?.description || 'Forecast not supplied')}</span></td><td><strong>${range(day7)}</strong><br><span class="muted">${esc(day7?.description || 'Forecast not supplied')}</span></td></tr>`;
  }).join('') : `<tr><td colspan="7" class="empty-table">${esc(feed.warning || (status === 'UNAVAILABLE' ? 'Official IMD city forecast endpoint is currently unavailable from this server.' : 'No station records match this search.'))}</td></tr>`;
}
function renderImdCurrentWeather() {
  const feed = state.imdCurrentWeather || { items: [], status: 'UNAVAILABLE' };
  const status = feed.status || 'UNAVAILABLE';
  $('#imdCurrentWeatherStatus').textContent = status;
  $('#imdCurrentWeatherStatus').className = `status-pill ${status === 'ONLINE' ? 'status-good' : status === 'STALE' ? 'status-warn' : 'status-neutral'}`;
  $('#imdCurrentWeatherUpdated').textContent = feed.fetchedAt ? `Last successful retrieval: ${dateTime(feed.fetchedAt)}` : (feed.warning || 'No current IMD station observations retrieved yet.');
  const query = $('#imdCurrentWeatherSearch')?.value?.trim().toLowerCase() || '';
  const items = (feed.items || []).filter(row => `${row.station} ${row.stationId || ''}`.toLowerCase().includes(query));
  $('#imdCurrentWeatherTableBody').innerHTML = items.length ? items.map(row => `<tr><td><strong>${esc(row.station)}</strong><br><span class="muted">Station ${esc(row.stationId || '—')}</span></td><td>${esc(row.date || '—')}<br><span class="muted">${esc(row.timeUtc || '—')} UTC</span></td><td><strong>${row.temperature == null ? '—' : `${number(row.temperature)} °C`}</strong></td><td>${row.humidity == null ? '—' : `${number(row.humidity)}%`}</td><td>${row.windSpeed == null ? '—' : `${number(row.windSpeed)} km/h`}<br><span class="muted">${esc(row.windDirection || 'Direction —')}</span></td><td>${row.rainfall24h == null ? '—' : `${number(row.rainfall24h)} mm`}</td><td>${row.pressure == null ? '—' : `${number(row.pressure)} hPa`}</td></tr>`).join('') : `<tr><td colspan="7" class="empty-table">${esc(feed.warning || (status === 'UNAVAILABLE' ? 'IMD current-weather station feed is unavailable or returned no station data.' : 'No station records match this search.'))}</td></tr>`;
}
function renderFireHotspots() {
  const feed = state.fires || { items: [], status: 'NOT CONFIGURED' };
  const status = feed.status || 'UNAVAILABLE';
  $('#firmsStatus').textContent = status;
  $('#firmsStatus').className = `status-pill ${status === 'ONLINE' ? 'status-good' : status === 'STALE' ? 'status-warn' : 'status-neutral'}`;
  $('#firmsUpdated').textContent = feed.fetchedAt ? `Last successful retrieval: ${dateTime(feed.fetchedAt)}` : (feed.warning || 'Satellite hotspot feed not configured.');
  const items = feed.items || [];
  $('#firmsRecordCount').textContent = `${items.length} detection${items.length === 1 ? '' : 's'}`;
  $('#firmsTableBody').innerHTML = items.length ? items.slice(0, 250).map(item => `<tr><td><strong>${esc(item.date || '—')}</strong><br><span class="muted">${esc(item.time || '')} UTC</span></td><td>${Number(item.lat).toFixed(4)}, ${Number(item.lon).toFixed(4)}</td><td>${esc(item.confidence)}</td><td>${item.brightness == null ? '—' : number(item.brightness)}</td><td>${item.frp == null ? '—' : number(item.frp)}</td><td>${esc(item.satellite || 'VIIRS')}</td></tr>`).join('') : `<tr><td colspan="6" class="empty-table">${esc(feed.warning || (status === 'NOT CONFIGURED' ? 'NASA FIRMS requires a provider MAP_KEY in the server .env file.' : 'No satellite hotspot detections were returned for the selected period and region.'))}</td></tr>`;
}
function renderIncidents() {
  const rows = filteredIncidents();
  $('#reportCount').textContent = `${rows.length} record${rows.length === 1 ? '' : 's'}`;
  $('#incidentTableBody').innerHTML = rows.length ? rows.map(row => {
    const action = state.session.authenticated ? `<button class="mini-action" data-review-incident="${row.id}">Review</button>` : `<button class="mini-action" data-track="${esc(row.tracking_id)}">Track</button>`;
    return `<tr><td><strong>${esc(row.tracking_id)}</strong><br><span class="muted">#${row.id}</span></td><td><strong>${esc(row.category)}</strong><br>${priorityPill(row.priority)}</td><td><strong>${esc(row.state)}</strong><br><span class="muted">${esc(row.locality)}</span></td><td>${dateTime(row.created_at)}</td><td>${statusPill(row.verification_status)}</td><td>${statusPill(row.workflow_status)}</td><td><div class="table-actions">${action}</div></td></tr>`;
  }).join('') : `<tr><td colspan="7" class="empty-table">No incident reports match this view. New submissions will be stored here.</td></tr>`;
  $$('[data-review-incident]').forEach(button => button.addEventListener('click', () => showReviewerIncident(Number(button.dataset.reviewIncident))));
  $$('[data-track]').forEach(button => button.addEventListener('click', () => showTrackResultById(button.dataset.track)));
}
function showReportForm() {
  const regionOptions = state.regions.map(region => `<option value="${esc(region.name)}">${esc(region.name)}</option>`).join('');
  openModal('Submit an incident report', `<div class="form-disclaimer">A submission is stored as UNVERIFIED. This platform does not send emergency dispatch or alert authorities. For an urgent situation, use independently verified local emergency channels.</div><form id="reportForm"><div class="form-grid"><div class="form-field"><label>Hazard category *</label><select name="category" required><option value="">Select category</option>${categories.map(item => `<option>${esc(item)}</option>`).join('')}</select></div><div class="form-field"><label>Priority assessment *</label><select name="priority" required><option value="">Select priority</option>${priorities.map(item => `<option>${item}</option>`).join('')}</select><small>Reporter-selected; not an official severity rating.</small></div><div class="form-field"><label>State / Union Territory *</label><select name="state" required><option value="">Select region</option>${regionOptions}</select></div><div class="form-field"><label>Locality / district *</label><input name="locality" required maxlength="100" placeholder="Town, locality or district"></div><div class="form-field full"><label>Report description *</label><textarea name="description" minlength="25" maxlength="1800" required placeholder="Describe what was observed, where and when. Do not include sensitive personal details."></textarea><small>Minimum 25 characters. Avoid names, precise home addresses or medical details.</small></div><div class="form-field full"><label>Optional map pin</label><p class="form-hint">Tap or click the map to add a location, or choose Use my location to request your browser location once. Drag the pin to adjust it. If omitted, the report is associated with the selected state reference only.</p><div id="reportLocationMap" class="report-location-map" role="application" aria-label="Optional map pin picker for incident location"></div><div class="pin-coordinate-row"><span id="reportPinStatus" class="form-hint">No map pin selected</span><div class="pin-actions"><button type="button" class="text-button" id="useMyLocation">Use my location</button><button type="button" class="text-button" id="clearReportPin">Clear pin</button></div></div><input type="hidden" name="latitude"><input type="hidden" name="longitude"></div><div class="form-field"><label>Reporter name (optional)</label><input name="reporterName" maxlength="100"></div><div class="form-field"><label>Contact email (optional)</label><input name="email" type="email" maxlength="160"></div><div class="form-field"><label>Contact phone (optional)</label><input name="phone" inputmode="tel" maxlength="32"></div><div class="form-field"><label>Privacy notice</label><div class="form-hint">Contact details are separated from public incident listings and visible only to authorised reviewers. Exact pin coordinates are visible only to authorised reviewers; public map coordinates are rounded. Browser location is requested only after selecting Use my location.</div></div></div><div class="form-actions"><button type="button" class="button button-outline" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Submit report</button></div></form>`, 'PUBLIC REPORT INTAKE');
  attachClose();
  const pinMap = $('#reportLocationMap');
  const pinReady = renderLiveMap(pinMap, { mini: true, regions: state.regions, weather: { items: [] }, alerts: { items: [] }, fires: { items: [] }, incidents: [], showWeather: false, showImd: false, showGdacs: false, showUSGS: false, showFirms: false, showIncidents: false });
  const publishReportPin = point => {
    $('#reportForm [name="latitude"]').value = String(point.latitude);
    $('#reportForm [name="longitude"]').value = String(point.longitude);
    $('#reportPinStatus').textContent = `Pin selected: ${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)} (reviewer-only precision)`;
  };
  if (pinReady) liveMapEnablePinDrop(pinMap, publishReportPin);
  else $('#reportPinStatus').textContent = 'Map pin unavailable; you can submit without a pin.';
  $('#useMyLocation').addEventListener('click', () => {
    if (!navigator.geolocation) { toast('This browser does not provide location access. You can place the pin manually.', 'error'); return; }
    const button = $('#useMyLocation'); button.disabled = true; button.textContent = 'Requesting location…';
    navigator.geolocation.getCurrentPosition(position => {
      const latitude = Number(position.coords.latitude), longitude = Number(position.coords.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < 5.5 || latitude > 38.8 || longitude < 67 || longitude > 99) {
        toast('The browser location is outside the supported India reference area. Place a pin manually instead.', 'error');
      } else if (liveMapSetPin(pinMap, latitude, longitude)) {
        toast('Browser location added to the optional report pin. Review the pin before submitting.', 'success');
      } else toast('The map could not place the browser location. You can place a pin manually.', 'error');
      button.disabled = false; button.textContent = 'Use my location';
    }, error => {
      const messages = { 1: 'Location permission was not granted.', 2: 'The browser could not determine your location.', 3: 'The location request timed out.' };
      toast(`${messages[error.code] || 'Location access is unavailable.'} You can place a pin manually or leave it blank.`, 'error');
      button.disabled = false; button.textContent = 'Use my location';
    }, { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 });
  });
  $('#clearReportPin').addEventListener('click', () => {
    liveMapClearPin(pinMap);
    $('#reportForm [name="latitude"]').value = ''; $('#reportForm [name="longitude"]').value = '';
    $('#reportPinStatus').textContent = 'No map pin selected'; toast('Optional map pin cleared.', 'info');
  });
  $('#reportForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const submit = $('button[type="submit"]', form); submit.disabled = true; submit.textContent = 'Submitting…';
    try {
      const result = await api('/api/incidents', { method: 'POST', body: JSON.stringify(data) });
      closeModal();
      await loadWorkspace();
      openModal('Report stored successfully', `<div class="tracking-result"><span class="status-pill status-warn">UNVERIFIED</span><h3>${esc(result.trackingId)}</h3><p>${esc(result.message)}</p><p><strong>Save this tracking ID.</strong> Use it to check the platform status later.</p><div class="form-actions"><button type="button" class="button button-outline" id="copyTracking">Copy tracking ID</button><button type="button" class="button button-primary" data-close-modal>Done</button></div></div>`, 'SUBMISSION RECEIPT');
      $('#copyTracking').addEventListener('click', async () => { try { await navigator.clipboard.writeText(result.trackingId); toast('Tracking ID copied.', 'success'); } catch { toast(result.trackingId, 'info'); } });
      attachClose();
    } catch (error) { toast(error.message, 'error'); submit.disabled = false; submit.textContent = 'Submit report'; }
  });
}
function showTrackingForm() {
  openModal('Track a submitted report', `<form id="trackingForm"><div class="form-field"><label>Tracking ID *</label><input name="trackingId" required placeholder="NR360-2026-XXXXXXXX" autocapitalize="characters"></div><div class="form-actions"><button type="button" class="button button-outline" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Check status</button></div></form>`, 'PUBLIC TRACKING');
  attachClose();
  $('#trackingForm').addEventListener('submit', async event => {
    event.preventDefault();
    const trackingId = new FormData(event.currentTarget).get('trackingId').trim();
    try { const result = await api(`/api/incidents/${encodeURIComponent(trackingId)}/status`); showTrackingResult(result); }
    catch (error) { toast(error.message, 'error'); }
  });
}
async function showTrackResultById(trackingId) {
  try { const result = await api(`/api/incidents/${encodeURIComponent(trackingId)}/status`); showTrackingResult(result); }
  catch (error) { toast(error.message, 'error'); }
}
function showMapIncident(incident) {
  const region = state.regions.find(item => item.name === incident.state);
  const coordinates = region ? `${region.lat.toFixed(4)}, ${region.lon.toFixed(4)}` : 'Regional reference unavailable';
  const reviewer = state.session.authenticated ? `<button type="button" class="button button-primary" id="openIncidentReview">Open reviewer panel</button>` : '';
  openModal(`Map report · ${incident.tracking_id}`, `<div class="review-detail-grid"><div><small>Category / priority</small><strong>${esc(incident.category)} · ${esc(incident.priority)}</strong></div><div><small>Verification</small><strong>${esc(incident.verification_status)}</strong></div><div><small>Workflow status</small><strong>${esc(incident.workflow_status)}</strong></div><div><small>Platform source / timestamp</small><strong>Public submission · ${dateTime(incident.created_at)}</strong></div></div><p class="form-hint">Reported region: <strong>${esc(incident.locality)}, ${esc(incident.state)}</strong></p><p class="form-hint">Reference coordinates: ${esc(coordinates)}. These coordinates locate the state's capital / reference point, not the exact reported event.</p><div class="form-actions"><button type="button" class="button button-outline" data-close-modal>Close</button>${reviewer}</div>`, 'GEOGRAPHIC REPORT DETAIL');
  attachClose();
  if (state.session.authenticated) $('#openIncidentReview').addEventListener('click', () => showReviewerIncident(incident.id));
}
function showTrackingResult(result) {
  const report = result.report;
  const events = result.events || [];
  openModal(`Tracking ${report.tracking_id}`, `<div class="tracking-result"><div class="review-detail-grid"><div><small>Verification</small><strong>${esc(report.verification_status)}</strong></div><div><small>Workflow</small><strong>${esc(report.workflow_status)}</strong></div><div><small>Category</small><strong>${esc(report.category)}</strong></div><div><small>Region</small><strong>${esc(report.locality)}, ${esc(report.state)}</strong></div></div><p>Submitted: ${dateTime(report.created_at)}</p><p>Last updated: ${dateTime(report.updated_at)}</p><h3 style="margin-top:15px">Status history</h3>${events.length ? events.map(event => `<div class="activity-row"><i class="activity-pin"></i><div class="activity-copy"><strong>${esc(event.event_type)}</strong><small>${esc(event.note)}</small></div><time>${dateTime(event.created_at)}</time></div>`).join('') : '<p class="form-hint">No status events are available.</p>'}</div><div class="form-actions"><button type="button" class="button button-outline" data-close-modal>Close</button></div>`, 'PUBLIC STATUS VIEW');
  attachClose();
}
function showLoginForm() {
  if (!state.session.reviewerConfigured) {
    openModal('Reviewer access is not configured', '<p class="form-hint">The server does not have an administrator account yet. Stop the server, create a <code>.env</code> file from <code>.env.example</code>, set ADMIN_USERNAME and a strong ADMIN_PASSWORD, then restart.</p><div class="form-actions"><button class="button button-primary" data-close-modal>Close</button></div>', 'FIRST-RUN SETUP');
    attachClose(); return;
  }
  openModal('Authorised reviewer sign in', `<div class="form-disclaimer">Reviewer access is restricted to the account configured by the application operator in the server environment.</div><form id="loginForm"><div class="form-grid"><div class="form-field full"><label>Username</label><input name="username" autocomplete="username" required></div><div class="form-field full"><label>Password</label><input name="password" type="password" autocomplete="current-password" required></div></div><div class="form-actions"><button type="button" class="button button-outline" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Sign in</button></div></form>`, 'REVIEWER ACCESS');
  attachClose();
  $('#loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    const button = $('button[type="submit"]', event.currentTarget); button.disabled = true; button.textContent = 'Signing in…';
    try {
      const result = await api('/api/auth/login', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) });
      state.session.authenticated = true; state.session.username = result.username; state.session.csrfToken = result.csrfToken;
      updateReviewerUI(); closeModal(); await loadWorkspace(); toast('Reviewer session started.', 'success');
    } catch (error) { toast(error.message, 'error'); button.disabled = false; button.textContent = 'Sign in'; }
  });
}
function showReviewerMenu() {
  openModal('Reviewer session', `<p class="form-hint">Signed in as <strong>${esc(state.session.username)}</strong>. Reviewer actions are recorded against this account.</p><div class="form-actions"><button class="button button-outline" data-close-modal>Cancel</button><button class="button button-primary" id="logoutButton">Sign out</button></div>`, 'ACCOUNT');
  attachClose();
  $('#logoutButton').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST', body: '{}' }); state.session.authenticated = false; state.session.username = null; await loadSession(); await loadWorkspace(); closeModal(); toast('Reviewer session ended.', 'success'); }
    catch (error) { toast(error.message, 'error'); }
  });
}
async function showReviewerIncident(id) {
  if (!state.session.authenticated) return showLoginForm();
  let incident = state.reviewerIncidents.find(row => row.id === id);
  if (!incident) { await loadReviewerIncidents(); incident = state.reviewerIncidents.find(row => row.id === id); }
  if (!incident) return toast('Incident could not be found.', 'error');
  let events = [];
  try { events = await api(`/api/reviewer/incidents/${id}/events`); } catch {}
  openModal(`Review ${incident.tracking_id}`, `<div class="review-detail-grid"><div><small>Category / priority</small><strong>${esc(incident.category)} · ${esc(incident.priority)}</strong></div><div><small>Location</small><strong>${esc(incident.locality)}, ${esc(incident.state)}</strong></div><div><small>Reporter contact</small><strong>${esc([incident.reporter_name, incident.email, incident.phone].filter(Boolean).join(' · ') || 'Not provided')}</strong></div><div><small>Submitted</small><strong>${dateTime(incident.created_at)}</strong></div></div><div class="form-disclaimer">This is an internal reviewer workflow. “Verified” records an application review action and does not constitute confirmation by an emergency authority.</div><p class="form-hint"><strong>Submission description</strong></p><p class="form-hint">${esc(incident.description)}</p><form id="reviewForm"><div class="form-grid"><div class="form-field"><label>Verification status</label><select name="verificationStatus">${['UNVERIFIED','VERIFIED','REJECTED'].map(value => `<option ${incident.verification_status === value ? 'selected' : ''}>${value}</option>`).join('')}</select></div><div class="form-field"><label>Workflow status</label><select name="workflowStatus">${['OPEN','UNDER REVIEW','ACTION RECORDED','CLOSED'].map(value => `<option ${incident.workflow_status === value ? 'selected' : ''}>${value}</option>`).join('')}</select></div><div class="form-field full"><label>Review note</label><textarea name="note" maxlength="400" placeholder="Record the basis or next review step…"></textarea></div></div><div class="form-actions"><button type="button" class="button button-outline" data-close-modal>Close</button><button class="button button-primary" type="submit">Save review status</button></div></form><h3 style="font-size:11px;margin:18px 0 7px">Status history</h3>${events.length ? events.map(item => `<div class="activity-row"><i class="activity-pin"></i><div class="activity-copy"><strong>${esc(item.event_type)} · ${esc(item.actor)}</strong><small>${esc(item.note)}</small></div><time>${dateTime(item.created_at)}</time></div>`).join('') : '<p class="form-hint">No additional review events.</p>'}`, 'AUTHORISED REVIEW PANEL');
  attachClose();
  $('#reviewForm').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      await api(`/api/reviewer/incidents/${id}`, { method: 'PATCH', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) });
      closeModal(); await loadWorkspace(); showView('incidents'); toast('Incident review status saved.', 'success');
    } catch (error) { toast(error.message, 'error'); }
  });
}

async function loadAuditTrail() {
  state.auditTrail = await api('/api/reviewer/audit-trail?limit=150');
}
function renderAuditTrail() {
  const target = $('#auditTrailBody');
  if (!target) return;
  if (!state.session.authenticated) {
    target.innerHTML = '<tr><td colspan="6" class="empty-table">Reviewer sign-in is required to view the audit trail.</td></tr>';
    return;
  }
  const rows = state.auditTrail || [];
  target.innerHTML = rows.length ? rows.map(item => `<tr><td>${dateTime(item.created_at)}</td><td><span class="audit-source audit-${esc(item.source_type.toLowerCase())}">${esc(item.source_type)}</span></td><td><strong>${esc(item.record_label || 'Record')}</strong><br><span class="muted">${esc(item.record_key || '')}</span></td><td>${esc(item.event_type)}</td><td>${esc(item.note || '—')}</td><td>${esc(item.actor || '—')}</td></tr>`).join('') : '<tr><td colspan="6" class="empty-table">No audit events have been recorded yet.</td></tr>';
}

function renderResources() {
  const list = filteredResources().filter(item => !state.lowStockOnly || item.quantity <= item.threshold);
  $('#resourceFilterNotice').classList.toggle('is-hidden', !state.lowStockOnly);
  const total = state.resources.reduce((sum, item) => sum + item.quantity, 0);
  const low = state.resources.filter(item => item.quantity <= item.threshold).length;
  const summary = [['Inventory items', state.resources.length, 'Distinct registers'], ['Low-stock alerts', low, 'At or below threshold'], ['Total on-hand units', number(total), 'Mixed units; not a combined physical measure'], ['Pending requests', state.requests.filter(item => item.status === 'PENDING' || item.status === 'PARTIALLY FULFILLED').length, 'Reviewer queue']];
  $('#resourceKpis').innerHTML = summary.map(row => `<div class="resource-summary-card"><small>${esc(row[0])}</small><strong>${esc(row[1])}</strong><span>${esc(row[2])}</span></div>`).join('');
  $('#resourceTableBody').innerHTML = list.length ? list.map(item => `<tr><td><strong>${esc(item.name)}</strong></td><td>${esc(item.category)}</td><td><strong>${number(item.quantity)} ${esc(item.unit)}</strong></td><td>${number(item.threshold)} ${esc(item.unit)}</td><td>${esc(item.location)}</td><td>${item.quantity <= item.threshold ? statusPill('LOW STOCK') : statusPill('AVAILABLE')}</td><td><div class="table-actions">${state.session.authenticated ? `<button class="mini-action" data-stock="${item.id}">Move stock</button><button class="mini-action" data-ledger="${item.id}">Ledger</button>` : '—'}</div></td></tr>`).join('') : '<tr><td colspan="7" class="empty-table">No inventory has been entered yet.</td></tr>';
  $$('[data-stock]').forEach(button => button.addEventListener('click', () => showStockForm(Number(button.dataset.stock))));
  $$('[data-ledger]').forEach(button => button.addEventListener('click', () => showStockLedger(Number(button.dataset.ledger))));
  renderRequests();
}
function showResourceForm() {
  if (!state.session.authenticated) return showLoginForm();
  openModal('Add inventory item', `<form id="resourceForm"><div class="form-grid"><div class="form-field"><label>Resource name *</label><input name="name" maxlength="100" required></div><div class="form-field"><label>Category *</label><select name="category">${['Shelter','Water','Medical','Food','Transport','Communication','Other'].map(item => `<option>${item}</option>`).join('')}</select></div><div class="form-field"><label>Unit *</label><input name="unit" maxlength="30" placeholder="kits / packs / litres" required></div><div class="form-field"><label>Storage location *</label><input name="location" maxlength="120" required></div><div class="form-field"><label>Opening quantity *</label><input name="quantity" type="number" min="0" step="0.01" required></div><div class="form-field"><label>Low-stock threshold *</label><input name="threshold" type="number" min="0" step="0.01" required></div></div><div class="form-actions"><button type="button" class="button button-outline" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Save inventory</button></div></form>`, 'INVENTORY REGISTER');
  attachClose();
  $('#resourceForm').addEventListener('submit', async event => {
    event.preventDefault();
    try { await api('/api/resources', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) }); closeModal(); await loadWorkspace(); toast('Inventory item saved.', 'success'); }
    catch (error) { toast(error.message, 'error'); }
  });
}
function showStockForm(id) {
  const item = state.resources.find(row => row.id === id);
  if (!item) return toast('Inventory item not found.', 'error');
  openModal(`Stock movement · ${item.name}`, `<div class="form-disclaimer">Available stock: <strong>${number(item.quantity)} ${esc(item.unit)}</strong>. Allocations that would make stock negative are rejected atomically.</div><form id="stockForm"><div class="form-grid"><div class="form-field"><label>Movement type</label><select name="type"><option value="RESTOCK">Restock / add stock</option><option value="ALLOCATE">Allocate / remove stock</option></select></div><div class="form-field"><label>Quantity *</label><input type="number" name="quantity" min="0.01" step="0.01" required></div><div class="form-field full"><label>Transaction note</label><textarea name="note" maxlength="300"></textarea></div></div><div class="form-actions"><button type="button" class="button button-outline" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Post movement</button></div></form>`, 'INVENTORY TRANSACTION');
  attachClose();
  $('#stockForm').addEventListener('submit', async event => {
    event.preventDefault();
    try { await api(`/api/resources/${id}/movements`, { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) }); closeModal(); await loadWorkspace(); toast('Stock movement recorded.', 'success'); }
    catch (error) { toast(error.message, 'error'); }
  });
}
async function showStockLedger(id) {
  try {
    const rows = await api(`/api/resources/${id}/movements`);
    const html = rows.length ? rows.map(row => `<div class="activity-row"><i class="activity-pin"></i><div class="activity-copy"><strong>${esc(row.movement_type)} · ${number(row.quantity)}</strong><small>${esc(row.note)} · ${esc(row.actor)}</small></div><time>${dateTime(row.created_at)}</time></div>`).join('') : '<p class="form-hint">No stock movements have been recorded.</p>';
    openModal('Inventory transaction ledger', html, 'AUDIT LOG');
  } catch (error) { toast(error.message, 'error'); }
}
function showResourceRequestForm() {
  openModal('Submit a resource request', `<div class="form-disclaimer">This creates a stored request only. Submission does not allocate supplies or trigger assistance.</div><form id="resourceRequestForm"><div class="form-grid"><div class="form-field"><label>Requested item *</label><input name="item" maxlength="100" required></div><div class="form-field"><label>Category *</label><select name="category">${['Shelter','Water','Medical','Food','Transport','Communication','Other'].map(item => `<option>${item}</option>`).join('')}</select></div><div class="form-field"><label>Quantity *</label><input name="quantity" type="number" min="0.01" step="0.01" required></div><div class="form-field"><label>State / UT *</label><select name="state" required><option value="">Select region</option>${state.regions.map(item => `<option>${esc(item.name)}</option>`).join('')}</select></div><div class="form-field full"><label>Locality *</label><input name="locality" maxlength="100" required></div><div class="form-field full"><label>Need summary *</label><textarea name="need" minlength="10" maxlength="500" required></textarea></div></div><div class="form-actions"><button type="button" class="button button-outline" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Submit request</button></div></form>`, 'PUBLIC REQUEST INTAKE');
  attachClose();
  $('#resourceRequestForm').addEventListener('submit', async event => {
    event.preventDefault();
    try { const result = await api('/api/requests', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) }); closeModal(); toast(`Resource request #${result.requestId} stored.`, 'success'); if (state.session.authenticated) { await loadWorkspace(); } }
    catch (error) { toast(error.message, 'error'); }
  });
}
function renderRequests() {
  if (!state.session.authenticated) {
    $('#requestTableBody').innerHTML = '<tr><td colspan="6" class="empty-table">Reviewer sign-in is required to view submitted request details.</td></tr>';
    return;
  }
  $('#requestPublicNote').classList.add('is-hidden');
  const rows = state.requests || [];
  $('#requestTableBody').innerHTML = rows.length ? rows.map(row => `<tr><td><strong>${esc(row.item)}</strong><br><span class="muted">${esc(row.category)} · ${esc(row.need)}</span></td><td>${number(row.quantity)}</td><td>${esc(row.locality)}, ${esc(row.state)}</td><td>${dateShort(row.created_at)}</td><td>${statusPill(row.status)}</td><td><div class="table-actions">${['PENDING','PARTIALLY FULFILLED'].includes(row.status) ? `<button class="mini-action" data-fulfil-request="${row.id}">Allocate</button><button class="mini-action" data-decline-request="${row.id}">Decline</button>` : '—'}</div></td></tr>`).join('') : '<tr><td colspan="6" class="empty-table">No resource requests have been submitted.</td></tr>';
  $$('[data-fulfil-request]').forEach(button => button.addEventListener('click', () => showFulfilRequest(Number(button.dataset.fulfilRequest))));
  $$('[data-decline-request]').forEach(button => button.addEventListener('click', () => updateRequestStatus(Number(button.dataset.declineRequest), 'DECLINED')));
}
function showFulfilRequest(id) {
  const request = state.requests.find(item => item.id === id);
  if (!request) return toast('Request not found.', 'error');
  const matching = state.resources.filter(item => item.category.toLowerCase() === request.category.toLowerCase() && item.quantity > 0);
  if (!matching.length) return toast('No inventory item with matching category and available stock.', 'error');
  const remaining = Math.max(0, request.quantity - (request.allocated_quantity || 0));
  openModal(`Allocate request #${id}`, `<div class="form-disclaimer">Request: <strong>${esc(request.item)}</strong> · ${number(request.quantity)} requested · ${number(request.allocated_quantity || 0)} already allocated · ${number(remaining)} remaining. Allocation will be checked against stock inside a database transaction.</div><form id="fulfilForm"><div class="form-grid"><div class="form-field full"><label>Inventory item *</label><select name="resourceId" required>${matching.map(item => `<option value="${item.id}">${esc(item.name)} · ${number(item.quantity)} ${esc(item.unit)} available</option>`).join('')}</select></div><div class="form-field"><label>Allocation quantity *</label><input name="quantity" type="number" min="0.01" max="${remaining}" step="0.01" value="${remaining}" required></div><div class="form-field"><label>Allocation note</label><input name="note" maxlength="300"></div></div><div class="form-actions"><button type="button" class="button button-outline" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Confirm allocation</button></div></form>`, 'RESOURCE ALLOCATION');
  attachClose();
  $('#fulfilForm').addEventListener('submit', async event => {
    event.preventDefault();
    try { await api(`/api/requests/${id}/fulfil`, { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) }); closeModal(); await loadWorkspace(); toast('Inventory allocation recorded.', 'success'); }
    catch (error) { toast(error.message, 'error'); }
  });
}
async function updateRequestStatus(id, status) {
  try { await api(`/api/requests/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }); await loadWorkspace(); toast(`Request ${status.toLowerCase()}.`, 'success'); }
  catch (error) { toast(error.message, 'error'); }
}

function renderTasks() {
  const visible = $('#taskStatusFilter').value;
  const query = filters().search;
  const searchable = state.tasks.filter(item => !query || `${item.title} ${item.description} ${item.state} ${item.assignee} ${item.status}`.toLowerCase().includes(query));
  const rows = visible === 'ACTIVE' ? searchable.filter(item => item.status !== 'COMPLETED') : visible ? searchable.filter(item => item.status === visible) : searchable;
  const summary = [
    ['Total tasks', state.tasks.length, 'Stored tasks'],
    ['Queued', state.tasks.filter(item => item.status === 'QUEUED').length, 'Awaiting start'],
    ['In progress', state.tasks.filter(item => item.status === 'IN PROGRESS').length, 'Active workflow'],
    ['Completed', state.tasks.filter(item => item.status === 'COMPLETED').length, 'Marked complete']
  ];
  $('#taskSummary').innerHTML = summary.map(row => `<div class="task-summary-card"><small>${esc(row[0])}</small><strong>${number(row[1])}</strong><span>${esc(row[2])}</span></div>`).join('');
  $('#taskBoard').innerHTML = taskStatuses.map(status => {
    const group = rows.filter(item => item.status === status);
    return `<div class="task-column"><div class="task-column-head"><span>${status}</span><b>${group.length}</b></div>${group.map(item => `<article class="task-card"><h3>${esc(item.title)}</h3><p>${esc(item.description)}</p><div class="task-meta">${priorityPill(item.priority)}<small>${esc(item.state)}</small></div><div class="task-meta" style="margin-top:7px"><small>${esc(item.assignee)}</small><small>${item.due_date ? esc(item.due_date) : 'No due date'}</small></div>${state.session.authenticated ? `<select data-task-status="${item.id}" aria-label="Update task status">${taskStatuses.map(value => `<option ${value === item.status ? 'selected' : ''}>${value}</option>`).join('')}</select><button class="text-button" data-task-history="${item.id}">View history</button>` : ''}</article>`).join('') || '<p class="form-hint">No tasks in this status.</p>'}</div>`;
  }).join('');
  $$('[data-task-status]').forEach(select => select.addEventListener('change', async () => {
    try { await api(`/api/tasks/${select.dataset.taskStatus}`, { method: 'PATCH', body: JSON.stringify({ status: select.value }) }); await loadWorkspace(); toast('Task status updated.', 'success'); }
    catch (error) { toast(error.message, 'error'); }
  }));
  $$('[data-task-history]').forEach(button => button.addEventListener('click', () => showTaskHistory(Number(button.dataset.taskHistory))));
  renderRecovery();
}
async function showTaskHistory(id) {
  try {
    const rows = await api(`/api/tasks/${id}/events`);
    openModal('Task status history', rows.length ? rows.map(row => `<div class="activity-row"><i class="activity-pin"></i><div class="activity-copy"><strong>${esc(row.event_type)} · ${esc(row.actor)}</strong><small>${esc(row.note)}</small></div><time>${dateTime(row.created_at)}</time></div>`).join('') : '<p class="form-hint">No task history has been recorded.</p>', 'TASK AUDIT TRAIL');
  } catch (error) { toast(error.message, 'error'); }
}
function showTaskForm() {
  if (!state.session.authenticated) return showLoginForm();
  const cases = state.recoveryCases.map(item => `<option value="${item.id}">${esc(item.title)} · ${esc(item.state)}</option>`).join('');
  openModal('Create response task', `<div class="form-disclaimer">Tasks are internal coordination workflow records. They do not constitute emergency dispatch instructions or field-response authorisation.</div><form id="taskForm"><div class="form-grid"><div class="form-field full"><label>Task title *</label><input name="title" maxlength="120" required></div><div class="form-field full"><label>Description *</label><textarea name="description" minlength="5" maxlength="700" required></textarea></div><div class="form-field"><label>State / UT *</label><select name="state" required><option value="">Select region</option>${state.regions.map(item => `<option>${esc(item.name)}</option>`).join('')}</select></div><div class="form-field"><label>Priority *</label><select name="priority">${priorities.map(item => `<option>${item}</option>`).join('')}</select></div><div class="form-field"><label>Assignee / desk *</label><input name="assignee" maxlength="100" required></div><div class="form-field"><label>Due date</label><input name="dueDate" type="date"></div><div class="form-field full"><label>Linked recovery case (optional)</label><select name="recoveryCaseId"><option value="">No linked case</option>${cases}</select></div></div><div class="form-actions"><button type="button" class="button button-outline" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Create task</button></div></form>`, 'TASK WORKFLOW');
  attachClose();
  $('#taskForm').addEventListener('submit', async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    if (!data.recoveryCaseId) delete data.recoveryCaseId;
    try { await api('/api/tasks', { method: 'POST', body: JSON.stringify(data) }); closeModal(); await loadWorkspace(); toast('Task created.', 'success'); }
    catch (error) { toast(error.message, 'error'); }
  });
}
function renderRecovery() {
  const query = filters().search;
  const cases = state.recoveryCases.filter(item => !query || `${item.title} ${item.locality} ${item.state} ${item.status}`.toLowerCase().includes(query));
  $('#recoveryList').innerHTML = cases.length ? cases.map(item => `<div class="recovery-item"><div><strong>${esc(item.title)}</strong><small>${esc(item.locality)}, ${esc(item.state)} · ${statusPill(item.status)}</small>${state.session.authenticated ? `<select data-case-status="${item.id}" aria-label="Update recovery case status">${['PLANNING','IN PROGRESS','MONITORING','COMPLETED'].map(value => `<option ${item.status === value ? 'selected' : ''}>${value}</option>`).join('')}</select>` : ''}</div><div class="recovery-milestone">${(item.milestones || []).map(milestone => `<div style="margin:3px 0">${statusPill(milestone.status)} ${esc(milestone.title)} ${state.session.authenticated ? `<select data-milestone-status="${milestone.id}" aria-label="Update milestone status"><option ${milestone.status === 'PENDING' ? 'selected' : ''}>PENDING</option><option ${milestone.status === 'IN PROGRESS' ? 'selected' : ''}>IN PROGRESS</option><option ${milestone.status === 'COMPLETED' ? 'selected' : ''}>COMPLETED</option><option ${milestone.status === 'BLOCKED' ? 'selected' : ''}>BLOCKED</option></select>` : ''}</div>`).join('') || 'No milestones recorded'}</div><div>${state.session.authenticated ? `<button class="mini-action" data-add-milestone="${item.id}">＋ Milestone</button>` : ''}</div></div>`).join('') : emptyState('No recovery cases', 'Create a platform recovery case and add milestones after reviewer sign-in.');
  $$('[data-case-status]').forEach(select => select.addEventListener('change', async () => {
    try { await api(`/api/recovery/${select.dataset.caseStatus}`, { method: 'PATCH', body: JSON.stringify({ status: select.value }) }); await loadWorkspace(); toast('Recovery case status updated.', 'success'); }
    catch (error) { toast(error.message, 'error'); }
  }));
  $$('[data-milestone-status]').forEach(select => select.addEventListener('change', async () => {
    try { await api(`/api/recovery/milestones/${select.dataset.milestoneStatus}`, { method: 'PATCH', body: JSON.stringify({ status: select.value }) }); await loadWorkspace(); toast('Recovery milestone updated.', 'success'); }
    catch (error) { toast(error.message, 'error'); }
  }));
  $$('[data-add-milestone]').forEach(button => button.addEventListener('click', () => showMilestoneForm(Number(button.dataset.addMilestone))));
}
function showRecoveryForm() {
  if (!state.session.authenticated) return showLoginForm();
  openModal('Create recovery case', `<div class="form-disclaimer">Recovery cases and milestones are platform workflow records, not official reconstruction programmes.</div><form id="recoveryForm"><div class="form-grid"><div class="form-field full"><label>Case title *</label><input name="title" maxlength="120" required></div><div class="form-field"><label>State / UT *</label><select name="state" required><option value="">Select region</option>${state.regions.map(item => `<option>${esc(item.name)}</option>`).join('')}</select></div><div class="form-field"><label>Locality *</label><input name="locality" maxlength="100" required></div><div class="form-field"><label>Case status</label><select name="status">${['PLANNING','IN PROGRESS','MONITORING','COMPLETED'].map(item => `<option>${item}</option>`).join('')}</select></div><div class="form-field"><label>Initial milestone *</label><input name="milestone" maxlength="250" required></div></div><div class="form-actions"><button type="button" class="button button-outline" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Save recovery case</button></div></form>`, 'RECOVERY TRACKING');
  attachClose();
  $('#recoveryForm').addEventListener('submit', async event => {
    event.preventDefault();
    try { await api('/api/recovery', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) }); closeModal(); await loadWorkspace(); toast('Recovery case created.', 'success'); }
    catch (error) { toast(error.message, 'error'); }
  });
}
function showMilestoneForm(caseId) {
  openModal('Add recovery milestone', `<form id="milestoneForm"><div class="form-grid"><div class="form-field full"><label>Milestone title *</label><input name="title" maxlength="250" required></div><div class="form-field"><label>Status</label><select name="status">${['PENDING','IN PROGRESS','COMPLETED','BLOCKED'].map(item => `<option>${item}</option>`).join('')}</select></div><div class="form-field"><label>Note</label><input name="note" maxlength="300"></div></div><div class="form-actions"><button type="button" class="button button-outline" data-close-modal>Cancel</button><button class="button button-primary" type="submit">Add milestone</button></div></form>`, 'RECOVERY TRACKING');
  attachClose();
  $('#milestoneForm').addEventListener('submit', async event => {
    event.preventDefault();
    try { await api(`/api/recovery/${caseId}/milestones`, { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) }); closeModal(); await loadWorkspace(); toast('Milestone added.', 'success'); }
    catch (error) { toast(error.message, 'error'); }
  });
}

function destroyCharts() {
  Object.values(state.chartInstances).forEach(chart => { try { chart.destroy(); } catch {} });
  state.chartInstances = {};
}
function fallbackChart(canvas, labels, values) {
  const max = Math.max(...values, 1);
  canvas.hidden = true;
  let fallback = canvas.parentElement.querySelector('.native-chart');
  if (!fallback) {
    fallback = document.createElement('div');
    fallback.className = 'native-chart';
    canvas.insertAdjacentElement('afterend', fallback);
  }
  fallback.innerHTML = `<div class="native-chart-labels">${labels.map((label, index) => `<span>${esc(label)} <b>${number(values[index])}</b></span>`).join('')}</div><div class="native-chart-bars">${values.map(value => `<i style="height:${Math.max(4, value / max * 100)}%"></i>`).join('')}</div>`;
}
function renderAnalytics() {
  if (!state.analytics) return;
  destroyCharts();
  const rows = [
    ['categoryChart', 'doughnut', state.analytics.categories || []],
    ['verificationChart', 'doughnut', state.analytics.verification || []],
    ['taskChart', 'bar', state.analytics.statuses || []],
    ['stockChart', 'bar', state.analytics.stock || []],
    ['reportTrendChart', 'line', state.analytics.reportTrend || []]
  ];
  rows.forEach(([id, type, values]) => {
    const canvas = $(`#${id}`);
    if (!canvas) return;
    const labels = values.map(item => item.label || item.name);
    const numbers = values.map(item => Number(item.value ?? item.quantity ?? 0));
    if (!window.Chart) return fallbackChart(canvas, labels.length ? labels : ['No records'], numbers.length ? numbers : [0]);
    canvas.hidden = false;
    canvas.parentElement.querySelector('.native-chart')?.remove();
    state.chartInstances[id] = new window.Chart(canvas, {
      type,
      data: { labels: labels.length ? labels : ['No records'], datasets: [{ label: 'Stored records', data: numbers.length ? numbers : [0], backgroundColor: type === 'line' ? 'rgba(15,118,110,.12)' : ['#2563A6', '#0F766E', '#A15C07', '#B42318', '#78909C', '#5D7793'], borderColor: type === 'line' ? '#0F766E' : '#ffffff', borderWidth: type === 'line' ? 2 : 1, borderRadius: type === 'line' ? 0 : 4, fill: type === 'line' ? false : undefined, tension: type === 'line' ? .25 : undefined, pointRadius: type === 'line' ? 3 : undefined }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: type === 'doughnut', position: 'bottom', labels: { boxWidth: 9, font: { size: 9 } } } },
        scales: type === 'bar' ? { y: { beginAtZero: true, grid: { color: 'rgba(130,150,165,.18)' }, ticks: { precision: 0, font: { size: 9 } } }, x: { grid: { display: false }, ticks: { font: { size: 9 } } } } : {}
      }
    });
  });
}
function renderSources() {
  $('#sourceHealthGrid').innerHTML = state.dataSources.length ? state.dataSources.map(item => `<article class="source-card"><div class="source-card-top"><h3>${esc(item.name)}</h3>${statusPill(item.status)}</div><p>${esc(item.detail)}</p></article>`).join('') : emptyState('Source status unavailable', 'The source health API could not be reached.');
  $('#sourceRegister').innerHTML = state.dataSources.map(item => `<div class="source-register-row"><strong>${esc(item.name)}</strong>${statusPill(item.status)}<p>${esc(item.detail)}</p></div>`).join('');
}
async function exportRecords(type) {
  if (!state.session.authenticated) return showLoginForm();
  const url = type === 'json' ? '/api/export.json' : type === 'geojson' ? '/api/export/incidents.geojson' : '/api/export/incidents.csv';
  try {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) {
      const body = await response.text();
      let message = `Export failed (HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}).`;
      try {
        const payload = JSON.parse(body);
        if (payload && typeof payload.error === 'string' && payload.error.trim()) message = payload.error.trim();
      } catch {
        const plainText = body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        if (plainText && plainText.length <= 240) message = plainText;
      }
      throw new Error(message);
    }
    const blob = await response.blob();
    const disposition = response.headers.get('content-disposition') || '';
    const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] || `nexus-raahat-export.${type}`;
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a'); anchor.href = objectUrl; anchor.download = filename; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    toast(`${type === 'geojson' ? 'GEOJSON' : type.toUpperCase()} export prepared.`, 'success');
  } catch (error) { toast(error.message, 'error'); }
}
function toggleTheme() {
  state.theme = state.theme === 'light' ? 'dark' : 'light';
  document.body.classList.toggle('dark', state.theme === 'dark');
  localStorage.setItem('nexusTheme', state.theme);
  $('#themeToggle').textContent = state.theme === 'dark' ? '☀' : '◐';
  if (state.currentView === 'analytics') renderAnalytics();
}

async function init() {
  $('#footerYear').textContent = new Date().getFullYear();
  if (state.theme === 'dark') { document.body.classList.add('dark'); $('#themeToggle').textContent = '☀'; }
  populateRegionFilters();
  bindNavigation();
  await loadSession();
  await loadWorkspace();
  Promise.all([loadLiveAlerts(false), loadLiveNews(false), loadAirQuality(false), loadImdCityForecast(false), loadImdCurrentWeather(false), loadFires(false)]).then(async () => {
    renderAlerts(); renderNews(); renderAirQuality(); renderImdCityForecast(); renderImdCurrentWeather(); renderFireHotspots(); renderMaps(); renderOverviewMap(); renderDashboard();
    await loadSources(); renderSources();
  }).catch(error => console.warn('External intelligence refresh failed:', error.message));
  window.setInterval(() => {
    if (document.visibilityState === 'visible') loadWorkspace(false).catch(error => console.warn('Background refresh failed:', error.message));
  }, 60_000);
  window.setInterval(async () => {
    if (document.visibilityState !== 'visible') return;
    await Promise.all([loadLiveAlerts(false), loadLiveNews(false), loadAirQuality(false), loadImdCityForecast(false), loadImdCurrentWeather(false), loadFires(false)]);
    renderAlerts(); renderNews(); renderAirQuality(); renderImdCityForecast(); renderImdCurrentWeather(); renderFireHotspots(); renderMaps(); renderOverviewMap(); renderDashboard();
    await loadSources(); renderSources();
  }, 5 * 60_000);
}

init().catch(error => {
  console.error(error);
  toast(`Application initialisation failed: ${error.message}`, 'error');
  $('#lastUpdated').textContent = 'Connection error';
});
