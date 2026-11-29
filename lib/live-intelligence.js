'use strict';

const escapeRegExp = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function decodeXml(value = '') {
  const codePoint = raw => {
    const point = Number(raw);
    return Number.isInteger(point) && point >= 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point) : '\uFFFD';
  };
  return String(value)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => codePoint(n))
    .replace(/&#x([\da-f]+);/gi, (_, n) => codePoint(parseInt(n, 16)))
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function xmlTag(block, name) {
  const local = escapeRegExp(name);
  const match = String(block).match(new RegExp(`<(?:[\\w.-]+:)?${local}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${local}\\s*>`, 'i'));
  return match ? decodeXml(match[1]) : '';
}

function parseRssOrCap(xml, source = 'NDMA SACHET CAP RSS') {
  const text = String(xml || '');
  const itemBlocks = [...text.matchAll(/<(?:[\w.-]+:)?item\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?item\s*>/gi)].map(match => match[1]);
  const atomBlocks = [...text.matchAll(/<(?:[\w.-]+:)?entry\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?entry\s*>/gi)].map(match => match[1]);
  const capBlocks = [...text.matchAll(/<(?:[\w.-]+:)?alert\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?alert\s*>/gi)].map(match => match[1]);
  const blocks = itemBlocks.length ? itemBlocks : atomBlocks.length ? atomBlocks : capBlocks;
  return blocks.map((block, index) => {
    const info = block.match(/<(?:[\w.-]+:)?info\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?info\s*>/i)?.[1] || block;
    const area = info.match(/<(?:[\w.-]+:)?area\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?area\s*>/i)?.[1] || info;
    const severity = (xmlTag(info, 'severity') || 'Unknown').toLowerCase();
    const urgency = xmlTag(info, 'urgency');
    const event = xmlTag(info, 'event') || xmlTag(block, 'title') || 'CAP alert';
    const headline = xmlTag(info, 'headline') || xmlTag(block, 'title') || event;
    const description = xmlTag(info, 'description') || xmlTag(block, 'description');
    const instruction = xmlTag(info, 'instruction');
    const areaDesc = xmlTag(area, 'areaDesc') || xmlTag(block, 'areaDesc') || 'Area not specified';
    const polygon = xmlTag(area, 'polygon') || xmlTag(block, 'polygon');
    const point = xmlTag(area, 'circle') || xmlTag(area, 'point') || '';
    const sent = xmlTag(block, 'sent') || xmlTag(block, 'pubDate') || xmlTag(block, 'effective');
    const linkText = xmlTag(block, 'link') || xmlTag(block, 'web');
    const linkAttribute = block.match(/<(?:[\w.-]+:)?link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?\s*>/i)?.[1] || '';
    const link = linkText || linkAttribute;
    const identifier = xmlTag(block, 'identifier') || xmlTag(block, 'guid') || `sachet-${index}`;
    return {
      id: `SACHET-${identifier}`,
      source,
      sourceUrl: /^https?:\/\//i.test(link) ? link : 'https://sachet.ndma.gov.in/CapFeed',
      title: headline,
      event,
      description: [description, instruction].filter(Boolean).join(' '),
      location: areaDesc,
      severity: ['extreme', 'severe', 'moderate', 'minor'].includes(severity) ? severity : 'unknown',
      urgency: urgency || 'Unknown',
      issuedAt: sent || null,
      expiresAt: xmlTag(info, 'expires') || null,
      status: xmlTag(block, 'status') || 'Actual',
      polygon: polygon || null,
      point: point || null,
      lat: null,
      lon: null,
      locationPrecision: polygon ? 'CAP area polygon available; displayed as an approximate centroid only' : 'Area text from CAP feed'
    };
  });
}

const IMD_WARNING_CODES = {
  2: 'Heavy rain', 3: 'Heavy snow', 4: 'Thunderstorm and lightning', 5: 'Hailstorm',
  6: 'Dust storm', 7: 'Dust-raising winds', 8: 'Strong surface winds', 9: 'Heat wave',
  10: 'Hot day', 11: 'Warm night', 12: 'Cold wave', 13: 'Cold day', 14: 'Ground frost',
  15: 'Fog', 16: 'Very heavy rain', 17: 'Extremely heavy rain'
};
const IMD_COLOURS = { 1: 'extreme', 2: 'severe', 3: 'moderate', 4: 'minor' };

function unwrapRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['data', 'Data', 'records', 'Records', 'result', 'results', 'warnings', 'Warnings', 'districtwarning', 'districtWarning']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return Object.values(payload).find(Array.isArray) || [];
}

function coordinateOrNull(value, min, max) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

function normalizeImdWarnings(payload, source = 'India Meteorological Department · District Warning') {
  const rows = unwrapRows(payload);
  const output = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const district = row.District || row.district || row.DISTRICT || row.Station || row.station || 'District not specified';
    const state = row.State || row.state || row.State_Name || row.StateName || row.state_name || '';
    const issuedAt = row.UTC || row.utc || row.Date || row.date || row.issuedAt || null;
    for (let day = 1; day <= 5; day++) {
      const rawCodes = row[`Day_${day}`] ?? row[`Day${day}`] ?? row[`day_${day}`] ?? row[`day${day}`];
      if (rawCodes == null || String(rawCodes).trim() === '') continue;
      const codes = String(rawCodes).split(/[;,\s]+/).map(value => Number(value)).filter(value => Number.isFinite(value) && value > 1);
      if (!codes.length) continue;
      const colourCode = Number(row[`Day${day}_Color`] ?? row[`Day_${day}_Color`] ?? row[`day${day}_color`]);
      const severity = IMD_COLOURS[colourCode] || (codes.some(code => [16, 17].includes(code)) ? 'extreme' : codes.some(code => [2, 3, 9, 12].includes(code)) ? 'severe' : 'moderate');
      const labels = [...new Set(codes.map(code => IMD_WARNING_CODES[code] || `Warning code ${code}`))];
      output.push({
        id: `IMD-${row.Obj_id || row.OBJ_ID || district}-${issuedAt || 'current'}-D${day}`,
        source, sourceUrl: 'https://mausam.imd.gov.in/responsive/districtWiseWarningGIS.php',
        title: `${labels.join(' · ')} — ${district}`,
        event: labels.join(', '), location: district, state,
        description: `IMD district warning for forecast day ${day}. ${labels.join('; ')}. Follow the latest official bulletin for local instructions.`,
        severity, urgency: severity === 'extreme' || severity === 'severe' ? 'Immediate' : 'Expected',
        issuedAt, validDay: day, validDate: row[`Day${day}_Date`] || null,
        lat: coordinateOrNull(row.latitude ?? row.Latitude ?? row.lat, -90, 90),
        lon: coordinateOrNull(row.longitude ?? row.Longitude ?? row.lon, -180, 180),
        locationPrecision: coordinateOrNull(row.latitude ?? row.Latitude ?? row.lat, -90, 90) !== null && coordinateOrNull(row.longitude ?? row.Longitude ?? row.lon, -180, 180) !== null
          ? 'Provider coordinates' : 'District name only; no point coordinate supplied'
      });
    }
  }
  return output;
}

function normalizeImdNowcast(payload, source = 'India Meteorological Department · District Nowcast') {
  const rows = unwrapRows(payload);
  return rows.map((row, index) => {
    if (!row || typeof row !== 'object') return null;
    const district = row.Station || row.station || row.District || row.district || 'District not specified';
    const message = row.message || row.Message || row.warning || row.Warning || '';
    const categoryLabels = {
      2: 'Light rain', 3: 'Light snow', 4: 'Light thunderstorm', 5: 'Slight dust storm', 6: 'Low lightning probability',
      7: 'Moderate rain', 8: 'Moderate snow', 9: 'Moderate thunderstorm', 10: 'Moderate dust storm', 11: 'Moderate lightning probability',
      12: 'Heavy rain', 13: 'Heavy snow', 14: 'Severe thunderstorm', 15: 'Very severe thunderstorm',
      17: 'Thunderstorm with hail', 18: 'Severe dust storm', 19: 'High lightning probability', 31: 'Thunderstorm with hail', 32: 'Severe dust storm', 33: 'High lightning probability'
    };
    const codes = [];
    for (let i = 1; i <= 19; i++) {
      const value = row[`Cat${i}`] ?? row[`cat${i}`];
      const text = String(value ?? '').trim();
      if (!text || text.toLowerCase() === 'no weather' || text === '0' || text === '1') continue;
      const numeric = Number(text);
      codes.push(Number.isFinite(numeric) ? (categoryLabels[numeric] || `Nowcast category ${numeric}`) : text);
    }
    if (!message && !codes.length) return null;
    const colour = Number(row.color ?? row.Color ?? row.colour);
    const severity = ({ 1: 'minor', 2: 'moderate', 3: 'severe', 4: 'extreme' })[colour] || 'unknown';
    return {
      id: `IMD-NOWCAST-${row.OBJ_ID || row.Obj_id || district}-${row.Date || row.date || index}`,
      source, sourceUrl: 'https://mausam.imd.gov.in/responsive/districtWiseNowcastGIS.php',
      title: `IMD nowcast — ${district}`, event: 'District nowcast', location: district,
      state: row.State || row.state || row.State_Name || '',
      description: [message, codes.join(', ')].filter(Boolean).join(' · '), severity,
      urgency: severity === 'extreme' || severity === 'severe' ? 'Immediate' : 'Expected',
      issuedAt: row.Date || row.date || null, validUntil: row.Vupto || row.validUntil || null,
      lat: coordinateOrNull(row.latitude ?? row.Latitude, -90, 90),
      lon: coordinateOrNull(row.longitude ?? row.Longitude, -180, 180),
      locationPrecision: 'District nowcast; precise point is not guaranteed'
    };
  }).filter(Boolean);
}

function collectGeoJsonPoints(value, points = []) {
  if (!Array.isArray(value)) return points;
  if (value.length >= 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
    const lon = coordinateOrNull(value[0], -180, 180);
    const lat = coordinateOrNull(value[1], -90, 90);
    if (lat !== null && lon !== null) points.push({ lat, lon });
    return points;
  }
  for (const child of value) collectGeoJsonPoints(child, points);
  return points;
}

function normalizeImdCityForecast(payload, source = 'India Meteorological Department · City Forecast') {
  const rows = unwrapRows(payload);
  return rows.map(row => {
    if (!row || typeof row !== 'object') return null;
    const station = row.Station_Name || row.station_name || row.Station || row.station || row.City || row.city;
    if (!station) return null;
    const num = value => value === null || value === undefined || String(value).trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value);
    const forecast = [];
    for (let day = 1; day <= 7; day++) {
      const prefix = day === 1 ? 'Todays_Forecast' : `Day_${day}`;
      const maxKey = day === 1 ? 'Todays_Forecast_Max_Temp' : `${prefix}_Max_Temp`;
      const minKey = day === 1 ? 'Todays_Forecast_Min_temp' : `${prefix}_Min_temp`;
      const textKey = day === 1 ? 'Todays_Forecast' : `${prefix}_Forecast`;
      const max = num(row[maxKey]);
      const min = num(row[minKey]);
      const description = row[textKey] == null ? '' : String(row[textKey]).trim();
      if (max !== null || min !== null || description) forecast.push({ day, max, min, description });
    }
    return {
      id: `IMD-CITY-${row.Station_Code || row.StationCode || station}`,
      source,
      sourceUrl: 'https://city.imd.gov.in/',
      station,
      stationCode: row.Station_Code || row.StationCode || null,
      date: row.Date || row.date || null,
      observedMax: num(row.Today_Max_temp),
      observedMin: num(row.Today_Min_temp),
      rainfall24h: num(row['Past_24_hrs_Rainfall']),
      humidityMorning: num(row.Relative_Humidity_at_0830),
      humidityEvening: num(row.Relative_Humidity_at_1730),
      lat: coordinateOrNull(row.Latitude ?? row.latitude, -90, 90),
      lon: coordinateOrNull(row.Longitude ?? row.longitude, -180, 180),
      forecast
    };
  }).filter(Boolean);
}

function normalizeImdCurrentWeather(payload, source = 'India Meteorological Department · Current Weather Observations') {
  const rows = unwrapRows(payload);
  const pick = (row, names) => {
    for (const name of names) {
      if (row[name] !== undefined && row[name] !== null && String(row[name]).trim() !== '') return row[name];
    }
    const normalized = new Map(Object.entries(row).map(([key, value]) => [key.toLowerCase().replace(/[^a-z0-9]/g, ''), value]));
    for (const name of names) {
      const value = normalized.get(name.toLowerCase().replace(/[^a-z0-9]/g, ''));
      if (value !== undefined && value !== null && String(value).trim() !== '') return value;
    }
    return null;
  };
  const num = value => value === null || value === undefined || String(value).trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value);
  const directionLabels = { 0: 'Calm', 20: 'North-northeasterly', 50: 'Northeasterly', 70: 'East-northeasterly', 90: 'Easterly', 110: 'East-southeasterly', 140: 'Southeasterly', 160: 'South-southeasterly', 180: 'Southerly', 200: 'South-southwesterly', 230: 'Southwesterly', 250: 'West-southwesterly', 270: 'Westerly', 290: 'West-northwesterly', 320: 'Northwesterly', 340: 'North-northwesterly', 360: 'Northerly' };
  return rows.map((row, index) => {
    if (!row || typeof row !== 'object') return null;
    const station = pick(row, ['Station', 'Station_Name', 'Station Name', 'City', 'Name']);
    if (!station) return null;
    return {
      id: `IMD-CURRENT-${pick(row, ['Station Id', 'Station_Id', 'StationId', 'id']) || station}-${index}`,
      source,
      station: String(station).trim(),
      stationId: pick(row, ['Station Id', 'Station_Id', 'StationId']) || null,
      date: pick(row, ['Date of Observation', 'Date_of_Observation', 'Date', 'Observation Date']) || null,
      timeUtc: pick(row, ['Time of Observation', 'Time_of_Observation', 'Time', 'Observation Time']) || null,
      temperature: num(pick(row, ['Temperature', 'Temp'])),
      humidity: num(pick(row, ['Humidity', 'Relative Humidity'])),
      windSpeed: num(pick(row, ['Wind Speed', 'Wind_Speed', 'WindSpeed'])),
      windDirection: (() => { const raw = pick(row, ['Wind Direction', 'Wind_Direction', 'WindDirection']); const degrees = num(raw); return degrees !== null ? (directionLabels[degrees] || `${degrees}°`) : (raw || null); })(),
      windDirectionCode: num(pick(row, ['Wind Direction', 'Wind_Direction', 'WindDirection'])),
      rainfall24h: num(pick(row, ['Last 24 hrs Rainfall', 'Last_24_hrs_Rainfall', 'Rainfall'])),
      pressure: num(pick(row, ['M.S.L.P', 'MSLP', 'Mean Sea Level Pressure'])),
      weatherCode: pick(row, ['Weather Code', 'Weather_Code', 'WeatherCode']) || null,
      nebulosity: num(pick(row, ['Nebulosity', 'Cloud Cover']))
    };
  }).filter(Boolean);
}

function normalizeGdacs(payload) {
  const features = Array.isArray(payload?.features) ? payload.features : Array.isArray(payload) ? payload : [];
  return features.map(feature => {
    const props = feature?.properties || feature || {};
    const points = collectGeoJsonPoints(feature?.geometry?.coordinates);
    const lat = points.length ? points.reduce((sum, point) => sum + point.lat, 0) / points.length : null;
    const lon = points.length ? points.reduce((sum, point) => sum + point.lon, 0) / points.length : null;
    const country = props.country || props.countryname || props.Country || '';
    // Keep India and its nearby maritime approaches; do not imply an event happened inside a district.
    const nearIndia = lat != null && lon != null && lat >= -2 && lat <= 40 && lon >= 60 && lon <= 102;
    const isIndia = /india/i.test(String(country)) || /india/i.test(String(props.name || props.eventname || ''));
    if (!nearIndia && !isIndia) return null;
    const type = props.eventtype || props.eventType || props.type || 'Hazard event';
    const level = String(props.alertlevel || props.alertLevel || props.alert || 'green').toLowerCase();
    const severity = level === 'red' ? 'extreme' : level === 'orange' ? 'severe' : level === 'green' ? 'minor' : 'unknown';
    const title = props.name || props.eventname || `${type} event`;
    const sourceUrl = props.url || props.link || 'https://www.gdacs.org/';
    return {
      id: `GDACS-${props.eventid || props.eventId || props.id || title}`,
      source: 'GDACS · Global Disaster Awareness and Coordination System',
      sourceUrl: /^https?:\/\//i.test(String(sourceUrl)) ? String(sourceUrl) : 'https://www.gdacs.org/',
      title, event: type, location: [props.country, props.fromcountry, props.location].filter(Boolean).join(' · ') || 'Geographic event area',
      description: props.description || props.htmldescription || 'Global hazard event metadata. Check the linked GDACS event page for the authoritative event information.',
      severity, urgency: level.toUpperCase(), issuedAt: props.fromdate || props.fromDate || props.datetime || null,
      expiresAt: props.todate || props.toDate || null, lat, lon,
      locationPrecision: points.length > 1 ? 'Centroid of provider event geometry; not a district boundary' : lat != null ? 'GDACS event coordinate; check event geometry for extent' : 'Country / event metadata'
    };
  }).filter(Boolean);
}

function normalizeUsgs(payload) {
  const features = Array.isArray(payload?.features) ? payload.features : [];
  return features.map(feature => {
    const properties = feature?.properties || {};
    const coordinates = feature?.geometry?.coordinates;
    if (!Array.isArray(coordinates)) return null;
    const lon = coordinateOrNull(coordinates[0], -180, 180);
    const lat = coordinateOrNull(coordinates[1], -90, 90);
    const depth = coordinateOrNull(coordinates[2], -10, 1000);
    if (lat === null || lon === null || lat < -2 || lat > 40 || lon < 60 || lon > 102) return null;
    const magnitude = coordinateOrNull(properties.mag, -2, 10);
    const pager = String(properties.alert || '').toLowerCase();
    const severity = ({ red: 'extreme', orange: 'severe', yellow: 'moderate', green: 'minor' })[pager] || 'unknown';
    const title = `Earthquake${magnitude === null ? '' : ` · M${magnitude.toFixed(1)}`} — ${properties.place || 'India region'}`;
    const time = Number.isFinite(Number(properties.time)) ? new Date(Number(properties.time)).toISOString() : null;
    return {
      id: `USGS-${properties.code || properties.ids || time || `${lat}-${lon}`}`,
      source: 'USGS Earthquake Hazards Program · ComCat',
      sourceUrl: /^https?:\/\//i.test(String(properties.url || '')) ? properties.url : 'https://earthquake.usgs.gov/earthquakes/map/',
      title, event: 'Earthquake event', location: properties.place || 'India region',
      description: `Magnitude ${magnitude === null ? 'not supplied' : magnitude.toFixed(1)}; depth ${depth === null ? 'not supplied' : `${depth} km`}. Event parameters may be revised by the provider. This is an event catalogue record, not an official local warning.`,
      severity, urgency: pager ? pager.toUpperCase() : 'UNRATED', issuedAt: time,
      lat, lon, magnitude, depth, tsunami: Number(properties.tsunami) === 1 || properties.tsunami === true, felt: properties.felt ?? null,
      locationPrecision: 'USGS event epicentre coordinate; intensity and felt effects can vary by location'
    };
  }).filter(Boolean);
}

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const input = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '"') {
      if (quoted && input[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (char === ',' && !quoted) {
      row.push(cell); cell = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && input[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(value => value !== '')) rows.push(row);
      row = [];
    } else cell += char;
  }
  row.push(cell);
  if (row.some(value => value !== '')) rows.push(row);
  if (!rows.length) return [];
  const headers = rows.shift().map(header => header.trim());
  return rows.map(values => Object.fromEntries(headers.map((header, index) => [header, (values[index] ?? '').trim()])));
}

function normalizeFirmsCsv(csv, source = 'NASA FIRMS · VIIRS Suomi-NPP near-real-time hotspot detections') {
  return parseCsv(csv).map((row, index) => {
    const lat = coordinateOrNull(row.latitude, -90, 90);
    const lon = coordinateOrNull(row.longitude, -180, 180);
    if (lat === null || lon === null || lat < -2 || lat > 40 || lon < 60 || lon > 102) return null;
    const brightness = coordinateOrNull(row.bright_ti4 ?? row.brightness, -100, 1000);
    const frp = coordinateOrNull(row.frp, 0, 100000);
    return {
      id: `FIRMS-${row.acq_date || 'date'}-${row.acq_time || 'time'}-${lat.toFixed(4)}-${lon.toFixed(4)}-${index}`,
      source, lat, lon,
      acquiredAt: row.acq_date && row.acq_time ? `${row.acq_date} ${String(row.acq_time).padStart(4, '0')} UTC` : row.acq_date || null,
      date: row.acq_date || null, time: row.acq_time || null,
      satellite: row.satellite || row.instrument || 'VIIRS',
      confidence: row.confidence || 'not supplied',
      brightness, frp, daynight: row.daynight || null,
      title: 'Satellite thermal anomaly detection',
      description: 'NASA FIRMS satellite hotspot detection. A hotspot is not by itself confirmation of an active ground fire; verify with local authorities and additional information.',
      sourceUrl: 'https://firms.modaps.eosdis.nasa.gov/map/'
    };
  }).filter(Boolean);
}

function normalizeGdelt(payload) {
  const articles = Array.isArray(payload?.articles) ? payload.articles : [];
  return articles.map((article, index) => ({
    id: `GDELT-${article.seendate || article.date || index}-${index}`,
    title: String(article.title || article.name || 'Untitled article').slice(0, 300),
    url: String(article.url || ''),
    source: String(article.domain || article.source || 'External publisher'),
    language: article.language || null,
    publishedAt: article.seendate || article.date || null,
    image: article.socialimage || article.image || null,
    excerpt: article.snippet || article.description || '',
    sourceCountry: article.sourcecountry || null
  })).filter(article => /^https?:\/\//i.test(article.url));
}

module.exports = {
  decodeXml, xmlTag, parseRssOrCap, unwrapRows,
  normalizeImdWarnings, normalizeImdNowcast, normalizeImdCityForecast, normalizeImdCurrentWeather, normalizeGdacs, normalizeUsgs, normalizeFirmsCsv, normalizeGdelt
};
