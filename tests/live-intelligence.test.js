'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  decodeXml,
  parseRssOrCap,
  normalizeImdWarnings,
  normalizeImdNowcast,
  normalizeImdCityForecast,
  normalizeImdCurrentWeather,
  normalizeGdacs,
  normalizeUsgs,
  normalizeFirmsCsv,
  normalizeGdelt
} = require('../lib/live-intelligence');

test('RSS parser extracts source-linked warning records and safely decodes text', () => {
  const xml = `<?xml version="1.0"?><rss><channel><item>
    <title>Heavy rainfall advisory</title><description><![CDATA[Heavy rainfall expected &amp; monitor updates.]]></description>
    <link>https://example.gov.in/alerts/123</link><pubDate>Sun, 29 Nov 2026 01:00:00 GMT</pubDate><guid>warning-123</guid>
  </item></channel></rss>`;
  const records = parseRssOrCap(xml);
  assert.equal(records.length, 1);
  assert.equal(records[0].title, 'Heavy rainfall advisory');
  assert.match(records[0].description, /Heavy rainfall expected & monitor updates/);
  assert.equal(records[0].sourceUrl, 'https://example.gov.in/alerts/123');
  assert.equal(records[0].id, 'SACHET-warning-123');
  assert.equal(decodeXml('&#x1F6A8; &#99999999;'), '🚨 �');
});

test('CAP parser accepts namespaced CAP XML and Atom link attributes', () => {
  const cap = `<cap:alert xmlns:cap="urn:oasis:names:tc:emergency:cap:1.2">
    <cap:identifier>cap-2026-001</cap:identifier><cap:sent>2026-11-29T01:10:00Z</cap:sent><cap:status>Actual</cap:status>
    <cap:info><cap:event>Flood</cap:event><cap:headline>Flood warning for coastal area</cap:headline>
    <cap:severity>Severe</cap:severity><cap:urgency>Immediate</cap:urgency><cap:description>Heavy rain alert.</cap:description>
    <cap:area><cap:areaDesc>Example district</cap:areaDesc><cap:circle>19.076,72.878 10</cap:circle></cap:area></cap:info>
  </cap:alert>`;
  const records = parseRssOrCap(cap);
  assert.equal(records.length, 1);
  assert.equal(records[0].severity, 'severe');
  assert.equal(records[0].location, 'Example district');
  assert.match(records[0].point, /19\.076,72\.878/);

  const atom = `<feed><entry><title>Atom alert title</title><link href="https://example.org/alert/2" rel="alternate"/><updated>2026-11-29T02:00:00Z</updated></entry></feed>`;
  const atomRecords = parseRssOrCap(atom);
  assert.equal(atomRecords.length, 1);
  assert.equal(atomRecords[0].sourceUrl, 'https://example.org/alert/2');
});

test('IMD district warning parser honours official warning and colour codes', () => {
  const records = normalizeImdWarnings([{ Obj_id: '100', District: 'Pune', State: 'Maharashtra', Date: '2026-11-29', Day_1: '2,4', Day1_Color: 2, Day_2: '1', Day2_Color: 4 }]);
  assert.equal(records.length, 1);
  assert.equal(records[0].location, 'Pune');
  assert.equal(records[0].severity, 'severe');
  assert.match(records[0].event, /Heavy rain/);
  assert.match(records[0].event, /Thunderstorm/);
  assert.equal(records[0].lat, null);
  assert.equal(records[0].lon, null);
});

test('IMD district nowcast parser maps colour severity and does not invent coordinates', () => {
  const records = normalizeImdNowcast([{ Station: 'Nashik', Date: '2026-11-29', Cat1: 1, Cat12: 12, message: 'Heavy rain warning', color: 4 }]);
  assert.equal(records.length, 1);
  assert.equal(records[0].severity, 'extreme');
  assert.match(records[0].description, /Heavy rain/);
  assert.equal(records[0].lat, null);
  assert.equal(records[0].lon, null);
});

test('IMD city forecast parser preserves recorded fields and the seven-day forecast', () => {
  const records = normalizeImdCityForecast([{ 
    Station_Code: '42182', Station_Name: 'Mumbai', Date: '2026-11-29',
    Today_Max_temp: '34', Today_Min_temp: '25', 'Past_24_hrs_Rainfall': '2.4',
    Relative_Humidity_at_0830: '72', Relative_Humidity_at_1730: '61',
    Latitude: '19.076', Longitude: '72.878',
    Todays_Forecast_Max_Temp: '33', Todays_Forecast_Min_temp: '24', Todays_Forecast: 'Partly cloudy',
    Day_7_Max_Temp: '31', Day_7_Min_temp: '23', Day_7_Forecast: 'Cloudy'
  }]);
  assert.equal(records.length, 1);
  assert.equal(records[0].station, 'Mumbai');
  assert.equal(records[0].forecast.length, 2);
  assert.equal(records[0].forecast[0].max, 33);
  assert.equal(records[0].forecast[1].description, 'Cloudy');
  assert.equal(records[0].lat, 19.076);
  assert.equal(records[0].lon, 72.878);
});

test('IMD current-weather parser preserves observed station values and UTC time', () => {
  const records = normalizeImdCurrentWeather([{
    'Station Id': '43003', Station: 'Mumbai Colaba', 'Date of Observation': '2026-11-29',
    'Time of Observation': '03:00', Temperature: '31.2', Humidity: '64',
    'Wind Speed': '11', 'Wind Direction': 'West-northwesterly',
    'Last 24 hrs Rainfall': '0.2', 'M.S.L.P': '1008.4', 'Weather Code': '03'
  }]);
  assert.equal(records.length, 1);
  assert.equal(records[0].station, 'Mumbai Colaba');
  assert.equal(records[0].temperature, 31.2);
  assert.equal(records[0].humidity, 64);
  assert.equal(records[0].rainfall24h, 0.2);
  assert.equal(records[0].pressure, 1008.4);
  assert.equal(records[0].timeUtc, '03:00');
  const codedDirection = normalizeImdCurrentWeather([{ Station: 'Delhi', 'Wind Direction': '290' }]);
  assert.equal(codedDirection[0].windDirection, 'West-northwesterly');
  assert.equal(codedDirection[0].windDirectionCode, 290);
});

test('USGS and NASA FIRMS parsers accept only valid India-region event coordinates', () => {
  const earthquakes = normalizeUsgs({ features: [
    { properties: { code: 'abc1', mag: 4.2, place: 'Arabian Sea', time: 1795939200000, url: 'https://earthquake.usgs.gov/example' }, geometry: { coordinates: [72.5, 19.2, 10] } },
    { properties: { code: 'abc2', mag: 4.1, place: 'Far Pacific' }, geometry: { coordinates: [-150, 30, 20] } },
    { properties: { code: 'abc3' }, geometry: { coordinates: [0, 0, 0] } }
  ] });
  assert.equal(earthquakes.length, 1);
  assert.equal(earthquakes[0].magnitude, 4.2);
  assert.equal(earthquakes[0].lat, 19.2);

  const firms = normalizeFirmsCsv('latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight\n19.076,72.878,330,0.5,0.5,2026-11-29,0715,Suomi-NPP,VIIRS,nominal,2,280,4.2,D\n55,120,320,0.5,0.5,2026-11-29,0715,Suomi-NPP,VIIRS,high,2,270,3.0,D');
  assert.equal(firms.length, 1);
  assert.equal(firms[0].lat, 19.076);
  assert.equal(firms[0].frp, 4.2);
  assert.match(firms[0].description, /not by itself confirmation/);
});

test('GDACS parser safely derives a centroid for GeoJSON geometries and filters unrelated events', () => {
  const payload = { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { eventid: '1', name: 'India-region event', country: 'India', eventtype: 'FL', alertlevel: 'orange', url: 'https://www.gdacs.org/event/1' }, geometry: { type: 'Polygon', coordinates: [[[72, 18], [74, 18], [74, 20], [72, 20], [72, 18]]] } },
    { type: 'Feature', properties: { eventid: '2', name: 'Unrelated event', country: 'Chile', eventtype: 'EQ', alertlevel: 'red' }, geometry: { type: 'Point', coordinates: [-70, -30] } }
  ] };
  const records = normalizeGdacs(payload);
  assert.equal(records.length, 1);
  assert.equal(records[0].severity, 'severe');
  assert.equal(records[0].lat, 18.8);
  assert.equal(records[0].lon, 72.8);
  assert.match(records[0].locationPrecision, /Centroid/);
});

test('GDELT parser accepts only real HTTP publisher URLs', () => {
  const records = normalizeGdelt({ articles: [
    { title: 'Monsoon update', url: 'https://publisher.example/news/1', domain: 'publisher.example', seendate: '20261129T070000Z' },
    { title: 'Bad URL', url: 'javascript:alert(1)' },
    { title: 'Missing URL' }
  ] });
  assert.equal(records.length, 1);
  assert.equal(records[0].source, 'publisher.example');
  assert.equal(records[0].publishedAt, '20261129T070000Z');
});
