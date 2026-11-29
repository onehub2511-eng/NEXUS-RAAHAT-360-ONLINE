
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const mapStates = new WeakMap();
let mainMapState = null;
const EMPTY_TILE = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';

function statusTarget(target) {
  if (!target) return null;
  if (target.id === 'mainMap') return document.getElementById('mapTileStatus');
  if (target.id === 'overviewMap') return document.getElementById('overviewMapStatus');
  if (target.id === 'dashboardMap') return document.getElementById('dashboardMapStatus');
  return null;
}

function setStatus(target, text, className = 'status-neutral') {
  const node = statusTarget(target);
  if (!node) return;
  node.textContent = text;
  node.className = `status-pill ${className}`;
}

function setTilesUnavailable(state) {
  setStatus(state.target, 'TILES UNAVAILABLE · MARKERS ACTIVE', 'status-warn');
  if (!state.target.querySelector('.map-availability-note')) {
    const note = document.createElement('div');
    note.className = 'map-availability-note';
    note.textContent = 'Map tiles are unavailable. Geographic reference markers remain available.';
    state.target.append(note);
  }
}

function addBaseTiles(state) {
  const map = state.map;
  state.primaryFailures = 0;
  state.primaryLoaded = false;

  state.baseLayer = window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    keepBuffer: 2,
    updateWhenIdle: true,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
    errorTileUrl: EMPTY_TILE
  }).addTo(map);

  state.baseLayer.on('tileload', () => {
    state.primaryLoaded = true;
    state.target.querySelector('.map-availability-note')?.remove();
    setStatus(state.target, 'OPENSTREETMAP TILES', 'status-good');
  });

  state.baseLayer.on('tileerror', () => {
    state.primaryFailures += 1;
    if (!state.primaryLoaded && state.primaryFailures >= 4) addFallbackTiles(state);
  });

  // Some networks silently stall rather than returning tile errors.
  // Try the alternate basemap after a bounded wait.
  window.setTimeout(() => {
    if (
      mapStates.get(state.target) === state &&
      !state.primaryLoaded &&
      !state.fallbackLayer
    ) {
      addFallbackTiles(state);
    }
  }, 6500);
}

function addFallbackTiles(state) {
  if (!state.map || state.fallbackLayer || state.fallbackAttempted) return;

  state.fallbackAttempted = true;

  if (state.baseLayer) {
    state.map.removeLayer(state.baseLayer);
    state.baseLayer = null;
  }

  state.fallbackFailures = 0;
  state.fallbackLoaded = false;

  state.fallbackLayer = window.L.tileLayer(
    'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
    {
      maxZoom: 19,
      keepBuffer: 2,
      updateWhenIdle: true,
      subdomains: 'abcd',
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
      errorTileUrl: EMPTY_TILE
    }
  ).addTo(state.map);

  state.fallbackLayer.on('tileload', () => {
    state.fallbackLoaded = true;
    state.target.querySelector('.map-availability-note')?.remove();
    setStatus(state.target, 'ALTERNATE MAP TILES', 'status-good');
  });

  state.fallbackLayer.on('tileerror', () => {
    state.fallbackFailures += 1;

    if (!state.fallbackLoaded && state.fallbackFailures >= 4) {
      state.map.removeLayer(state.fallbackLayer);
      state.fallbackLayer = null;
      setTilesUnavailable(state);
    }
  });

  window.setTimeout(() => {
    if (
      mapStates.get(state.target) === state &&
      state.fallbackLayer &&
      !state.fallbackLoaded
    ) {
      state.map.removeLayer(state.fallbackLayer);
      state.fallbackLayer = null;
      setTilesUnavailable(state);
    }
  }, 9000);
}

// Private, one-shot device-location control for the Command Centre map.
// Coordinates stay in this browser and are not sent to the application API.
function addDeviceLocationControl(state) {
  if (!state || state.target?.id !== 'dashboardMap' || !window.L?.control) {
    return;
  }

  const control = window.L.control({ position: 'topright' });
  let button = null;

  const clearDeviceLocation = () => {
    state.deviceLocationMarker?.remove();
    state.deviceAccuracyCircle?.remove();

    state.deviceLocationMarker = null;
    state.deviceAccuracyCircle = null;

    if (button) {
      button.disabled = false;
      button.textContent = '◎';
      button.title = 'Locate my device';
      button.setAttribute('aria-label', 'Locate my device');
      button.setAttribute('aria-pressed', 'false');
    }
  };

  const showLocationMessage = message => {
    window.L.popup({ maxWidth: 280 })
      .setLatLng(state.map.getCenter())
      .setContent(escapeHtml(message))
      .openOn(state.map);
  };

  const locateDevice = () => {
    // Clicking the control again clears the personal location.
    if (state.deviceLocationMarker || state.deviceAccuracyCircle) {
      clearDeviceLocation();
      return;
    }

    if (!window.navigator?.geolocation) {
      showLocationMessage(
        'Device location is not supported by this browser.'
      );
      return;
    }

    button.disabled = true;
    button.textContent = '…';
    button.title = 'Requesting device location';
    button.setAttribute('aria-label', 'Requesting device location');

    window.navigator.geolocation.getCurrentPosition(
      position => {
        const latitude = Number(position.coords.latitude);
        const longitude = Number(position.coords.longitude);
        const accuracy = Number(position.coords.accuracy);

        // Validate returned coordinates.
        if (
          !Number.isFinite(latitude) ||
          latitude < -90 ||
          latitude > 90 ||
          !Number.isFinite(longitude) ||
          longitude < -180 ||
          longitude > 180
        ) {
          button.disabled = false;
          button.textContent = '◎';
          button.title = 'Invalid device location';
          button.setAttribute('aria-label', 'Locate my device');

          showLocationMessage(
            'The browser returned invalid location coordinates.'
          );
          return;
        }

        // Remove any previous location display.
        state.deviceLocationMarker?.remove();
        state.deviceAccuracyCircle?.remove();

        // Display the estimated accuracy radius.
        if (Number.isFinite(accuracy) && accuracy > 0) {
          state.deviceAccuracyCircle = window.L.circle(
            [latitude, longitude],
            {
              radius: accuracy,
              color: '#2563A6',
              weight: 2,
              opacity: 0.9,
              fillColor: '#2563A6',
              fillOpacity: 0.12,
              interactive: false
            }
          ).addTo(state.map);
        } else {
          state.deviceAccuracyCircle = null;
        }

        // Display the device-location marker.
        state.deviceLocationMarker = window.L.marker(
          [latitude, longitude],
          {
            title: 'Your device location',
            alt: 'Your device location'
          }
        ).addTo(state.map);

        const accuracyText =
          Number.isFinite(accuracy) && accuracy >= 0
            ? `Estimated accuracy: ±${Math.round(accuracy)} metres`
            : 'Accuracy estimate unavailable';

        state.deviceLocationMarker.bindPopup(
          `<strong>Your device location</strong><br>${escapeHtml(accuracyText)}<br><small>Displayed only in this browser; not submitted as an incident.</small>`,
          { maxWidth: 280 }
        ).openPopup();

        // Centre the map on the device position.
        state.map.setView(
          [latitude, longitude],
          Math.max(state.map.getZoom(), 12)
        );

        button.disabled = false;
        button.textContent = '×';
        button.title = 'Clear my device location';
        button.setAttribute(
          'aria-label',
          'Clear my device location'
        );
        button.setAttribute('aria-pressed', 'true');
      },
      error => {
        const messages = {
          1: 'Location permission was denied. Allow location access in your browser settings.',
          2: 'Your device location is currently unavailable. Check device location services and try again.',
          3: 'The location request timed out. Please try again.'
        };

        showLocationMessage(
          messages[error?.code] ||
          'Unable to obtain your device location.'
        );

        button.disabled = false;
        button.textContent = '◎';
        button.title = 'Locate my device';
        button.setAttribute('aria-label', 'Locate my device');
        button.setAttribute('aria-pressed', 'false');
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 60000
      }
    );
  };

  control.onAdd = () => {
    const container = window.L.DomUtil.create(
      'div',
      'leaflet-bar nexus-location-control-wrap'
    );

    button = window.L.DomUtil.create(
      'button',
      'nexus-locate-control',
      container
    );

    button.type = 'button';
    button.textContent = '◎';
    button.title = 'Locate my device';
    button.setAttribute('aria-label', 'Locate my device');
    button.setAttribute('aria-pressed', 'false');

    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      locateDevice();
    });

    window.L.DomEvent.disableClickPropagation(container);
    window.L.DomEvent.disableScrollPropagation(container);

    return container;
  };

  control.addTo(state.map);
  state.deviceLocationControl = control;
}

function ensureMap(target, mini = false) {
  if (!window.L || !target) return null;

  const existing = mapStates.get(target);
  if (existing) return existing;

  try {
    const map = window.L.map(target, {
      zoomControl: !mini,
      scrollWheelZoom: !mini,
      doubleClickZoom: !mini,
      keyboard: true,
      preferCanvas: true,
      minZoom: 3,
      maxZoom: 12,
      worldCopyJump: true
    }).setView([22.7, 81.2], 4.25);

    const layers = {};

    const colours = {
      weather: '#2563A6',
      imd: '#B42318',
      gdacs: '#7B61A8',
      usgs: '#476D83',
      fires: '#A15C07',
      incidents: '#B94D48'
    };

    Object.entries(colours).forEach(([key, color]) => {
      layers[key] = window.L.layerGroup().addTo(map);
      layers[key]._markerColor = color;
    });

    const state = {
      target,
      map,
      layers,
      baseLayer: null,
      fallbackLayer: null,
      primaryFailures: 0,
      fallbackFailures: 0,
      primaryLoaded: false,
      fallbackLoaded: false,
      fallbackAttempted: false,
      selectHandler: null,
      mini
    };

    mapStates.set(target, state);

    if (target.id === 'mainMap') {
      mainMapState = state;
    }

    addBaseTiles(state);

    map.on('resize', () => {
      map.invalidateSize({ pan: false });
    });

    // Only the dashboard map receives the Locate Me control.
    addDeviceLocationControl(state);

    return state;
  } catch (error) {
    console.warn('Leaflet map initialization failed:', error);
    return null;
  }
}

function markerPopup(title, rows) {
  return `<div class="map-popup"><strong>${escapeHtml(title)}</strong>${rows.map(([label, value]) => `<div><span>${escapeHtml(label)}</span><b>${escapeHtml(value || '—')}</b></div>`).join('')}</div>`;
}

function addCircle(state, layerKey, point, popup, radius = 7, onClick = null) {
  const lat = point?.lat;
  const lon = point?.lon;

  if (
    lat === null ||
    lat === undefined ||
    lon === null ||
    lon === undefined ||
    String(lat).trim() === '' ||
    String(lon).trim() === '' ||
    !Number.isFinite(Number(lat)) ||
    !Number.isFinite(Number(lon))
  ) {
    return null;
  }

  const marker = window.L.circleMarker(
    [Number(lat), Number(lon)],
    {
      radius,
      color: state.layers[layerKey]._markerColor,
      weight: 1.6,
      opacity: 0.97,
      fillColor: state.layers[layerKey]._markerColor,
      fillOpacity: 0.78
    }
  ).bindPopup(popup, { maxWidth: 315 }).addTo(state.layers[layerKey]);

  if (onClick) marker.on('click', onClick);

  return marker;
}

function parseCapPoint(item) {
  if (
    item.lat !== null &&
    item.lat !== undefined &&
    item.lon !== null &&
    item.lon !== undefined &&
    String(item.lat).trim() !== '' &&
    String(item.lon).trim() !== '' &&
    Number.isFinite(Number(item.lat)) &&
    Number.isFinite(Number(item.lon))
  ) {
    return {
      lat: Number(item.lat),
      lon: Number(item.lon)
    };
  }

  const point = String(item.point || '')
    .trim()
    .match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);

  if (point) {
    return {
      lat: Number(point[1]),
      lon: Number(point[2])
    };
  }

  const pairs = String(item.polygon || '')
    .trim()
    .split(/\s+/)
    .map(pair => pair.split(',').map(Number))
    .filter(pair => pair.length >= 2 && pair.every(Number.isFinite));

  if (pairs.length) {
    return {
      lat: pairs.reduce((sum, pair) => sum + pair[0], 0) / pairs.length,
      lon: pairs.reduce((sum, pair) => sum + pair[1], 0) / pairs.length
    };
  }

  return null;
}

function matchRegion(item, regions) {
  const text = `${item.state || ''} ${item.location || ''}`
    .toLocaleLowerCase('en-IN');

  if (!text.trim()) return null;

  return regions.find(region => {
    const name = region.name.toLocaleLowerCase('en-IN');

    return (
      text === name ||
      text.includes(name) ||
      (name === 'delhi' && /\bnct of delhi\b/.test(text))
    );
  }) || null;
}

function validWeatherNumber(value, suffix = '') {
  return value === null ||
    value === undefined ||
    !Number.isFinite(Number(value))
    ? '—'
    : `${Number(value)}${suffix}`;
}

export function renderLiveMap(target, config = {}) {
  const mini = Boolean(config.mini);
  const state = ensureMap(target, mini);

  if (!state) return false;

  const {
    regions = [],
    weather = {},
    alerts = {},
    fires = {},
    incidents = [],
    showWeather = true,
    showImd = true,
    showGdacs = true,
    showUSGS = true,
    showFirms = true,
    showIncidents = true,
    onSelect = () => {},
    onIncident = () => {}
  } = config;

  Object.values(state.layers).forEach(layer => layer.clearLayers());

  // Plot every regional reference point, even when the weather API is unavailable.
  // Missing provider values stay as em dashes; they are never filled with estimates.
  if (showWeather) {
    for (const region of regions) {
      const row = (weather.items || []).find(
        item => item.name === region.name
      );

      const point = {
        lat: row?.latitude ?? region.lat,
        lon: row?.longitude ?? region.lon
      };

      const marker = addCircle(
        state,
        'weather',
        point,
        markerPopup(`${region.name} · reference location`, [
          ['Capital / reference', region.capital],
          ['Temperature', validWeatherNumber(row?.temperature, ' °C')],
          ['Feels like', validWeatherNumber(row?.feelsLike, ' °C')],
          ['Humidity', validWeatherNumber(row?.humidity, '%')],
          ['Wind', validWeatherNumber(row?.wind, ' km/h')],
          ['Precipitation', validWeatherNumber(row?.precipitation, ' mm')],
          ['Weather feed', row ? 'Open-Meteo model output' : 'No current model result'],
          ['Valid time', row?.validAt || '—']
        ]),
        mini ? 4.1 : 5.7,
        () => onSelect(region.name)
      );

      if (marker) {
        marker.on('mouseover', () => {
          marker.setStyle({
            radius: mini ? 5.5 : 7.2,
            weight: 2.1
          });
        });

        marker.on('mouseout', () => {
          marker.setStyle({
            radius: mini ? 4.1 : 5.7,
            weight: 1.6
          });
        });
      }
    }
  }

  const alertItems = mini
    ? (alerts.items || []).slice(0, 90)
    : (alerts.items || []);

  for (const alert of alertItems) {
    const source = String(alert.source || '');
    const isGdacs = /GDACS/i.test(source);
    const isUsgs = /USGS/i.test(source);

    if (isGdacs && !showGdacs) continue;
    if (isUsgs && !showUSGS) continue;
    if (!isGdacs && !isUsgs && !showImd) continue;

    let point = parseCapPoint(alert);
    let precision = alert.locationPrecision || 'Provider-reported location';

    if (!point) {
      const region = matchRegion(alert, regions);

      if (region) {
        point = {
          lat: region.lat,
          lon: region.lon
        };

        precision = `Regional reference point (${region.capital}); not an exact district coordinate`;
      }
    }

    if (!point) continue;

    const layerKey = isGdacs
      ? 'gdacs'
      : isUsgs
        ? 'usgs'
        : 'imd';

    const severity = String(alert.severity || '').toLowerCase();

    const color = severity === 'extreme'
      ? '#B42318'
      : severity === 'severe'
        ? '#C65D34'
        : severity === 'moderate'
          ? '#A56D28'
          : state.layers[layerKey]._markerColor;

    const marker = addCircle(
      state,
      layerKey,
      point,
      markerPopup(alert.title || alert.event || 'Hazard record', [
        ['Source', alert.source],
        ['Area', alert.location],
        ['Severity / alert', alert.severity || alert.urgency],
        ['Magnitude', alert.magnitude == null ? '—' : `M${alert.magnitude}`],
        ['Issued', alert.issuedAt],
        ['Location basis', precision],
        ['Source record', alert.sourceUrl]
      ]),
      mini
        ? (isGdacs || isUsgs ? 4.4 : 5)
        : (isGdacs || isUsgs ? 7 : 8),
      () => {
        const region = matchRegion(alert, regions);
        if (region) onSelect(region.name);
      }
    );

    if (marker && color !== state.layers[layerKey]._markerColor) {
      marker.setStyle({
        color,
        fillColor: color
      });
    }
  }

  if (showFirms) {
    const fireItems = mini
      ? (fires.items || []).slice(0, 75)
      : (fires.items || []).slice(0, 1200);

    for (const fire of fireItems) {
      addCircle(
        state,
        'fires',
        fire,
        markerPopup('NASA FIRMS · Satellite hotspot detection', [
          ['Acquired', fire.acquiredAt],
          ['Confidence', fire.confidence],
          ['Brightness', fire.brightness],
          ['Fire radiative power', fire.frp],
          ['Satellite / instrument', fire.satellite],
          ['Coordinates', `${validWeatherNumber(fire.lat)}, ${validWeatherNumber(fire.lon)}`],
          ['Interpretation', 'Satellite hotspot; not ground-confirmed fire'],
          ['Source', fire.sourceUrl]
        ]),
        mini ? 3.2 : 4
      );
    }
  }

  if (showIncidents) {
    const incidentItems = mini
      ? incidents.slice(0, 20)
      : incidents;

    for (const incident of incidentItems) {
      const region = regions.find(
        item => item.name === incident.state
      );

      const hasPin =
        incident.latitude !== null &&
        incident.latitude !== undefined &&
        incident.longitude !== null &&
        incident.longitude !== undefined &&
        Number.isFinite(Number(incident.latitude)) &&
        Number.isFinite(Number(incident.longitude));

      if (!region && !hasPin) continue;

      const lat = hasPin
        ? Number(incident.latitude)
        : region.lat;

      const lon = hasPin
        ? Number(incident.longitude)
        : region.lon;

      const color = incident.verification_status === 'VERIFIED'
        ? '#0F766E'
        : '#B42318';

      const marker = window.L.circleMarker(
        [lat, lon],
        {
          radius: mini ? 4.5 : 6,
          color,
          fillColor: color,
          fillOpacity: 0.82,
          weight: 1.6
        }
      ).addTo(state.layers.incidents);

      marker.bindPopup(
        markerPopup(incident.tracking_id, [
          ['Category', incident.category],
          ['State', incident.state],
          ['Locality', incident.locality],
          ['Verification', incident.verification_status],
          [
            'Map location',
            hasPin
              ? 'Reporter-selected pin; coordinates rounded for public display'
              : 'State reference point; no pin was supplied'
          ]
        ])
      ).on('click', () => onIncident(incident.id));
    }
  }

  if (state.selectHandler) {
    state.map.off('click', state.selectHandler);
  }

  state.selectHandler = event => {
    if (mini && target.id === 'overviewMap') return;

    const nearest = regions.reduce((best, region) => {
      const distance = state.map.distance(
        event.latlng,
        [region.lat, region.lon]
      );

      return !best || distance < best.distance
        ? { region, distance }
        : best;
    }, null);

    if (nearest && nearest.distance < 80_000) {
      onSelect(nearest.region.name);
    }
  };

  state.map.on('click', state.selectHandler);

  window.setTimeout(() => {
    state.map.invalidateSize({ pan: false });
  }, 140);

  if (!state.baseLayer && !state.fallbackLayer) {
    setStatus(target, 'REFERENCE MARKERS ACTIVE', 'status-warn');
  }

  return true;
}

export function liveMapZoomIn() {
  mainMapState?.map.zoomIn();
}

export function liveMapZoomOut() {
  mainMapState?.map.zoomOut();
}

export function liveMapReset() {
  mainMapState?.map.setView([22.7, 81.2], 4.25);
}

export function liveMapInvalidate(target = null) {
  if (target) {
    mapStates.get(target)?.map.invalidateSize({ pan: false });
  } else if (mainMapState) {
    mainMapState.map.invalidateSize({ pan: false });
  }
}


// Optional report pin picker. Coordinates are returned to the form only;
// the application server validates the India bounding box and stores the pin.
const pinPickers = new WeakMap();

export function liveMapEnablePinDrop(target, onPick) {
  const state = ensureMap(target, false);

  if (!state || typeof onPick !== 'function') return false;

  const previous = pinPickers.get(target);

  if (previous) {
    state.map.off('click', previous.handler);
  }

  previous?.marker?.remove();

  let marker = null;

  const picker = {
    handler: null,
    marker: null,
    setMarker: null,
    clearMarker: null
  };

  const publish = latlng => {
    onPick({
      latitude: Number(latlng.lat.toFixed(5)),
      longitude: Number(latlng.lng.toFixed(5))
    });
  };

  const setMarker = latlng => {
    if (!marker) {
      marker = window.L.marker(
        latlng,
        {
          draggable: true,
          autoPan: true
        }
      ).addTo(state.map);

      picker.marker = marker;

      marker.bindPopup(
        'Reporter-selected location pin'
      ).openPopup();

      marker.on('dragend', () => {
        publish(marker.getLatLng());
      });
    } else {
      marker.setLatLng(latlng);
    }

    publish(latlng);
  };

  const handler = event => {
    setMarker(event.latlng);
  };

  const clearMarker = () => {
    marker?.remove();
    marker = null;
    picker.marker = null;
  };

  picker.handler = handler;
  picker.setMarker = setMarker;
  picker.clearMarker = clearMarker;

  state.map.on('click', handler);
  pinPickers.set(target, picker);

  window.setTimeout(() => {
    state.map.invalidateSize({ pan: false });
  }, 160);

  return true;
}

export function liveMapSetPin(target, latitude, longitude) {
  const state = target
    ? mapStates.get(target)
    : null;

  const picker = target
    ? pinPickers.get(target)
    : null;

  const lat = Number(latitude);
  const lon = Number(longitude);

  if (
    !state ||
    !picker ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon)
  ) {
    return false;
  }

  const latlng = window.L.latLng(lat, lon);

  picker.setMarker(latlng);

  state.map.setView(
    latlng,
    Math.max(7, state.map.getZoom())
  );

  return true;
}

export function liveMapClearPin(target) {
  const picker = target
    ? pinPickers.get(target)
    : null;

  if (!picker) return false;

  picker.clearMarker?.();

  return true;
}
