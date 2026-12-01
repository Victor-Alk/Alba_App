// Leaflet + OpenStreetMap tiles: no API key needed. Attribution must stay visible.
import { html, useEffect, useRef } from './lib.js';
import * as L from 'https://unpkg.com/leaflet@1.9.4/dist/leaflet-src.esm.js';
import { priceLabel } from './format.js';

export function EventMap({ events, activeId, onSelect, onBounds, focus }) {
  const el = useRef(null), map = useRef(null), layer = useRef(null), boundsCb = useRef(onBounds);
  boundsCb.current = onBounds;
  useEffect(() => {
    const m = L.map(el.current, { center:[-1.2735,36.8], zoom:12, scrollWheelZoom:false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    // Only user gestures narrow the list; programmatic moves must not.
    let byUser = false;
    const mark = () => { byUser = true; };
    m.on('dragstart', mark);
    el.current.addEventListener('click', e => { if (e.target.closest('.leaflet-control-zoom')) mark(); });
    m.on('moveend', () => { if (byUser) { byUser = false; const b = m.getBounds(); boundsCb.current?.(p => b.contains([p.lat,p.lng])); } });
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize()); ro.observe(el.current);
    return () => { ro.disconnect(); m.remove(); };
  }, []);
  useEffect(() => {
    layer.current.clearLayers();
    events.forEach(e => {
      const on = e.id === activeId;
      const icon = L.divIcon({ className:'pin-wrap', html:`<span class="price-pin ${on?'on':''}">${priceLabel(e).replace('KES ','')}</span>`, iconSize:[0,0] });
      L.marker([e.lat,e.lng], { icon, title:e.title, zIndexOffset: on?1000:0 }).on('click', () => onSelect(e.id)).addTo(layer.current);
    });
  }, [events, activeId]);
  useEffect(() => { if (focus) map.current.flyTo([focus.lat, focus.lng], focus.zoom || 14, { duration:.6 }); }, [focus]);
  return html`<div class="map-canvas" ref=${el} role="region" aria-label="Map of events"></div>`;
}
