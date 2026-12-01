// Leaflet + OpenStreetMap tiles: no API key needed. Attribution must stay visible.
import { html, useEffect, useRef } from './lib.js';
import * as L from 'https://unpkg.com/leaflet@1.9.4/dist/leaflet-src.esm.js';
import { priceLabel } from './format.js';
import { CITY } from './city.js';

export const CITY_VIEW = CITY.view;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// `mini` is a still locator map for one event: no dragging, so it never traps page scrolling.
export function EventMap({ events, activeId, onSelect, onBounds, focus, me, mini = false }) {
  const el = useRef(null), map = useRef(null), layer = useRef(null), markers = useRef(new Map()), meLayer = useRef(null);
  const boundsCb = useRef(onBounds), selectCb = useRef(onSelect), active = useRef(activeId);
  boundsCb.current = onBounds; selectCb.current = onSelect; active.current = activeId;

  const paint = () => markers.current.forEach((marker, id) => {
    const on = id === active.current;
    marker.getElement()?.querySelector('.price-pin')?.classList.toggle('on', on);
    marker.setZIndexOffset(on ? 1000 : 0);
  });

  useEffect(() => {
    const still = mini ? { dragging:false, touchZoom:false, doubleClickZoom:false, boxZoom:false, keyboard:false } : {};
    const start = mini && events[0] ? [events[0].lat, events[0].lng] : [CITY_VIEW.lat, CITY_VIEW.lng];
    const m = L.map(el.current, { center:start, zoom:mini ? 14 : CITY_VIEW.zoom, scrollWheelZoom:false, ...still });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    meLayer.current = L.layerGroup().addTo(m);
    // Only user gestures narrow the list; programmatic moves must not.
    let byUser = false;
    const mark = () => { byUser = true; };
    m.on('dragstart', mark);
    el.current.addEventListener('click', e => { if (e.target.closest('.leaflet-control-zoom')) mark(); });
    el.current.addEventListener('touchstart', e => { if (!mini && e.touches.length > 1) mark(); }, { passive:true });
    m.on('moveend', () => { if (byUser) { byUser = false; const b = m.getBounds(); boundsCb.current?.(p => b.contains([p.lat,p.lng])); } });
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize()); ro.observe(el.current);
    return () => { ro.disconnect(); m.remove(); };
  }, []);

  // Markers are rebuilt only when the set of events changes, so hovering a card keeps keyboard focus on pins.
  const signature = events.map(e => `${e.id}:${e.lat},${e.lng},${e.price}`).join('|');
  useEffect(() => {
    layer.current.clearLayers(); markers.current.clear();
    events.forEach(e => {
      const icon = L.divIcon({ className:'pin-wrap', html:`<span class="price-pin"><i class="pin-hit"></i>${priceLabel(e).replace('KES ','')}</span>`, iconSize:[0,0] });
      const marker = L.marker([e.lat,e.lng], { icon, title:`${e.title}, ${priceLabel(e)}`, interactive:!mini, keyboard:!mini });
      marker.on('click', () => selectCb.current?.(e.id)).addTo(layer.current);
      markers.current.set(e.id, marker);
    });
    paint();
  }, [signature]);
  useEffect(paint, [activeId]);

  useEffect(() => {
    meLayer.current.clearLayers();
    if (me) L.marker([me.lat, me.lng], { icon:L.divIcon({ className:'me-wrap', html:'<span class="me-dot"></span>', iconSize:[0,0] }), interactive:false, keyboard:false }).addTo(meLayer.current);
  }, [me]);

  useEffect(() => {
    if (!focus) return;
    if (calm()) map.current.setView([focus.lat, focus.lng], focus.zoom || 14, { animate:false });
    else map.current.flyTo([focus.lat, focus.lng], focus.zoom || 14, { duration:.6 });
  }, [focus]);

  return html`<div class="map-canvas" ref=${el} role="region" aria-label=${mini ? 'Map showing the approximate location' : 'Map of events'}></div>`;
}
