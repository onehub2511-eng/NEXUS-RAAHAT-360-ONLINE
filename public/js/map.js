import { STATES, indiaXY } from './state-data.js';

const NS = 'http://www.w3.org/2000/svg';
const views = new WeakMap();
const outline = [
  [73.5,35.8],[76.2,34.2],[77.8,32.2],[78.8,30.8],[80.8,30.6],[82.8,29.5],[84.5,28.5],[86.8,27.1],[88.8,26.1],[89.7,25.2],
  [89.3,23.2],[87.5,22.2],[86.2,21.5],[85.5,19.7],[84.8,18.3],[83.5,17.1],[82.3,15.1],[81.1,13.4],[80.1,11.6],[78.7,9.0],
  [77.3,8.1],[76.2,9.4],[75.2,11.6],[74.1,14.1],[73.1,16.4],[72.1,18.5],[69.5,21.2],[68.2,23.2],[69.7,25.1],[70.8,27.5],
  [72.3,29.3],[73.2,31.2],[72.8,33.1]
];
const neOutline = [[89.5,28.1],[91.5,27.8],[94.2,27.4],[96.2,26.6],[95.6,25.1],[93.9,24.3],[92.3,24.7],[91.2,25.8],[90,26.4]];
const make = (tag, attrs = {}) => {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
};
const pathFrom = points => points.map(([lon, lat], index) => {
  const p = indiaXY(lat, lon);
  return `${index ? 'L' : 'M'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
}).join(' ') + ' Z';
function currentView(target) { return views.get(target) || { scale: 1, x: 0, y: 0 }; }
function applyView(target) {
  const layer = target.querySelector('.map-zoom-layer');
  if (!layer) return;
  const view = currentView(target);
  layer.setAttribute('transform', `translate(${320 * (1 - view.scale) + view.x} ${350 * (1 - view.scale) + view.y}) scale(${view.scale})`);
}

export function renderIndiaMap(target, options = {}) {
  if (!target) return;
  const {
    incidents = [], showWeather = true, showIncidents = true,
    onSelect = () => {}, onIncident = () => {}, mini = false, selectedState = ''
  } = options;
  target.replaceChildren();
  const svg = make('svg', { viewBox: '0 0 640 700', role: 'group', 'aria-label': 'Schematic India regional reference locator' });
  const defs = make('defs');
  const patternId = `map-grid-${mini ? 'mini' : 'main'}`;
  const pattern = make('pattern', { id: patternId, width: 36, height: 36, patternUnits: 'userSpaceOnUse' });
  pattern.append(make('path', { d: 'M 36 0 L 0 0 0 36', fill: 'none', stroke: '#dce6ea', 'stroke-width': '.8' }));
  defs.append(pattern);
  svg.append(defs);
  svg.append(make('rect', { x: 0, y: 0, width: 640, height: 700, fill: `url(#${patternId})` }));
  const group = make('g', { class: 'map-zoom-layer' });
  group.append(make('path', { d: pathFrom(outline), class: 'india-outline' }));
  group.append(make('path', { d: pathFrom(neOutline), class: 'india-outline north-east-outline' }));
  group.append(make('path', { d: 'M 108 548 C 106 568 110 588 120 604', class: 'map-island-link' }));
  group.append(make('ellipse', { cx: 145, cy: 548, rx: 8, ry: 24, class: 'india-island' }));
  group.append(make('ellipse', { cx: 527, cy: 593, rx: 5, ry: 18, class: 'india-island' }));
  [170, 300, 430, 560].forEach(y => group.append(make('path', { d: `M 22 ${y} H 618`, class: 'map-guide' })));
  [130, 260, 390, 520].forEach(x => group.append(make('path', { d: `M ${x} 20 V 670`, class: 'map-guide' })));

  if (showWeather) {
    STATES.forEach((region, index) => {
      const point = indiaXY(region.lat, region.lon);
      const offset = (index % 3 - 1) * 3.5;
      const marker = make('g', {
        class: `map-point region-point${region.name === selectedState ? ' selected' : ''}`,
        'data-state': region.name, tabindex: '0', role: 'button',
        'aria-label': `${region.name}, ${region.capital} reference location`
      });
      marker.append(make('circle', { cx: point.x + offset, cy: point.y + offset, r: mini ? 3.5 : 5.1, class: 'region-point-core' }));
      if (!mini && ['Delhi','Maharashtra','Assam','Tamil Nadu','Jammu and Kashmir','Ladakh','West Bengal','Rajasthan','Andaman and Nicobar Islands','Lakshadweep'].includes(region.name)) {
        const text = make('text', { x: point.x + 9, y: point.y - 7, class: 'map-region-label' });
        text.textContent = region.name.length > 18 ? `${region.name.slice(0, 15)}…` : region.name;
        marker.append(text);
      }
      const title = make('title');
      title.textContent = `${region.name} · ${region.capital} reference point`;
      marker.append(title);
      group.append(marker);
    });
  }

  if (showIncidents) {
    incidents.forEach((incident, index) => {
      const region = STATES.find(item => item.name === incident.state);
      if (!region) return;
      const point = indiaXY(region.lat, region.lon);
      const col = index % 4;
      const marker = make('g', {
        class: 'map-point incident-point', 'data-incident': incident.id,
        'data-state': region.name, tabindex: '0', role: 'button',
        'aria-label': `Report ${incident.tracking_id} in ${region.name}`
      });
      marker.append(make('circle', { cx: point.x + 14 + col * 2, cy: point.y - 14 - col * 2, r: mini ? 4.2 : 6.7, class: incident.verification_status === 'VERIFIED' ? 'incident-verified' : 'incident-unverified' }));
      if (!mini) {
        const label = make('text', { x: point.x + 24 + col * 2, y: point.y - 16 - col * 2, class: 'map-incident-label' });
        label.textContent = incident.tracking_id;
        marker.append(label);
      }
      const title = make('title');
      title.textContent = `${incident.tracking_id} · ${incident.category} · ${incident.verification_status}`;
      marker.append(title);
      group.append(marker);
    });
  }
  svg.append(group);
  const north = make('text', { x: 584, y: 41, class: 'map-north' }); north.textContent = 'N'; svg.append(north);
  svg.append(make('path', { d: 'M 589 48 L 589 68 M 584 55 L 589 48 L 594 55', class: 'map-north-arrow' }));
  const caption = make('text', { x: 25, y: 675, class: 'map-caption' }); caption.textContent = 'INDIA · REGIONAL REFERENCE LOCATOR'; svg.append(caption);
  target.append(svg);
  target.onclick = event => {
    if (target._mapDragged) { target._mapDragged = false; return; }
    const incident = event.target.closest?.('[data-incident]');
    if (incident) { onIncident(Number(incident.getAttribute('data-incident'))); return; }
    const point = event.target.closest?.('[data-state]');
    if (point) onSelect(point.getAttribute('data-state'));
  };
  target.onkeydown = event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches?.('[data-state]')) {
      event.preventDefault(); onSelect(event.target.getAttribute('data-state'));
    }
  };
  if (!mini) {
    target.onpointerdown = event => {
      if (event.target.closest?.('[data-state]')) return;
      target._mapPointer = { x: event.clientX, y: event.clientY, moved: false };
      target.setPointerCapture?.(event.pointerId);
    };
    target.onpointermove = event => {
      const pointer = target._mapPointer;
      if (!pointer) return;
      const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) pointer.moved = true;
      if (pointer.moved) {
        const view = currentView(target); view.x += dx; view.y += dy; views.set(target, view); applyView(target);
      }
      pointer.x = event.clientX; pointer.y = event.clientY;
    };
    target.onpointerup = () => { if (target._mapPointer?.moved) target._mapDragged = true; target._mapPointer = null; };
    target.onpointercancel = () => { target._mapPointer = null; };
  }
  applyView(target);
}

export function setMapZoom(target, scale) {
  if (!target?.querySelector('.map-zoom-layer')) return 1;
  const view = currentView(target);
  view.scale = Math.max(.8, Math.min(2.4, scale));
  views.set(target, view); applyView(target); return view.scale;
}
export function resetMapView(target) {
  if (!target) return 1;
  views.set(target, { scale: 1, x: 0, y: 0 }); applyView(target); return 1;
}
