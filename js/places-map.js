import { html, useEffect, useRef } from './lib.js';
import * as L from 'https://unpkg.com/leaflet@1.9.4/dist/leaflet-src.esm.js';
import { CITY_VIEW } from './map.js';

// Dots for places. Places without a sourced coordinate are never given a guessed pin.
export function PlacesMap({ places, activeId, onSelect, focus, single = false }) {
  const el = useRef(null), map = useRef(null), layer = useRef(null), select = useRef(onSelect);
  select.current = onSelect;
  useEffect(() => {
    const first = single && places[0];
    const m = L.map(el.current, { center: first ? [first.lat, first.lng] : [CITY_VIEW.lat, CITY_VIEW.lng], zoom: single ? 15 : 12, scrollWheelZoom:false, dragging: !single });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' }).addTo(m);
    layer.current = L.layerGroup().addTo(m); map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize()); ro.observe(el.current);
    return () => { ro.disconnect(); m.remove(); };
  }, []);
  const signature = places.map(p => p.id).join('|') + '#' + activeId;
  useEffect(() => {
    layer.current.clearLayers();
    places.filter(p => p.lat != null).forEach(p => {
      const on = p.id === activeId;
      const marker = L.circleMarker([p.lat, p.lng], { radius: on ? 11 : 7, color: '#163422', weight: 2, fillColor: on ? '#B6FF3C' : '#A43D1D', fillOpacity: .95 });
      const tip = document.createElement('span'); tip.textContent = p.name;
      marker.bindTooltip(tip).on('click', () => select.current?.(p.id)).addTo(layer.current);
      if (on) marker.bringToFront();
    });
  }, [signature]);
  useEffect(() => { if (focus) map.current.setView([focus.lat, focus.lng], focus.zoom || 14); }, [focus]);
  return html`<div class="map-canvas" ref=${el} role="region" aria-label="Map of places"></div>`;
}
