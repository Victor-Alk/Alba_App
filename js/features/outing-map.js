// Numbered stops joined by dashed straight lines. The lines are not a route.
import { html, useEffect, useRef } from '../lib.js';
import * as L from 'https://unpkg.com/leaflet@1.9.4/dist/leaflet-src.esm.js';

export function OutingMap({ stops }) { // [{ id, lat, lng, name, isEvent }] in order
  const el = useRef(null), map = useRef(null), layer = useRef(null), latest = useRef(stops);
  latest.current = stops;
  const fit = () => {
    const pts = latest.current.map(s => [s.lat, s.lng]);
    if (pts.length > 1) map.current.fitBounds(pts, { padding:[44, 44], maxZoom:16, animate:false });
    else if (pts.length) map.current.setView(pts[0], 15, { animate:false });
  };
  useEffect(() => {
    const first = latest.current[0];
    const m = L.map(el.current, { center:[first.lat, first.lng], zoom:15, scrollWheelZoom:false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' }).addTo(m);
    layer.current = L.layerGroup().addTo(m); map.current = m;
    const ro = new ResizeObserver(() => { m.invalidateSize(); fit(); }); ro.observe(el.current);
    return () => { ro.disconnect(); m.remove(); };
  }, []);
  const signature = stops.map(s => s.id).join('|');
  useEffect(() => {
    layer.current.clearLayers();
    L.polyline(stops.map(s => [s.lat, s.lng]), { color:'#163422', weight:2.5, dashArray:'3 8', interactive:false }).addTo(layer.current);
    stops.forEach((s, i) => {
      const icon = L.divIcon({ className:'pin-wrap', html:`<span class="ft-pin ${s.isEvent ? 'ft-pin-event' : ''}">${i + 1}</span>`, iconSize:[0, 0] });
      const tip = document.createElement('span'); tip.textContent = s.name;
      L.marker([s.lat, s.lng], { icon, title:`${i + 1}. ${s.name}`, zIndexOffset:s.isEvent ? 500 : 0 }).bindTooltip(tip, { offset:[0, -18], direction:'top' }).addTo(layer.current);
    });
    fit();
  }, [signature]);
  return html`<div class="map-canvas" ref=${el} role="region" aria-label="Map of the stops. Lines are straight, not a route."></div>`;
}
