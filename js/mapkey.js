// The map key: City Atlas's signature. The six clusters of the filter map, each with its own
// colour and pin, used the same way on For You, Explore, the refine panel, the taste picker and event pages.
// Tapping a pin opens its tags in place, so feeling, kind of thing and company are picked as one thing,
// on top of whatever time, area and price are already set.
import { html, useState, useRef } from './lib.js';
import { CLUSTERS, NEEDS, offeredMap, isRequired } from './taxonomy.js';
import { applyFilters, facetCount, toggleTag, parseQuery, summarise } from './filters.js';
import { Icon } from './ui.js';

// Colours all carry a white glyph at 3:1 or better. Short names fit six across on a small phone.
export const KEY_STYLE = {
  'turn-up':   { color:'#b0401c', short:'Turn it up' },
  'slow-down': { color:'#2f6b34', short:'Take it slow' },
  'people':    { color:'#6a3f98', short:'Good company' },
  'table':     { color:'#855600', short:'Eat and drink' },
  'make':      { color:'#12697a', short:'See and make' },
  'new':       { color:'#9b2a5c', short:'Something new' },
};
export const clusterOf = tagId => NEEDS.some(t => t.id === tagId) ? CLUSTERS.find(c => c.id === 'people') : CLUSTERS.find(c => c.tags.some(t => t.id === tagId));
export const keyColour = id => `--k:${KEY_STYLE[id]?.color || '#163422'}`;

export function KeyPin({ cluster, size = 'md' }) {
  return html`<span class=${`key-pin key-pin-${size}`} style=${keyColour(cluster.id)} aria-hidden="true"><${Icon} name=${cluster.icon} size=${size === 'sm' ? 12 : size === 'lg' ? 24 : 19}/></span>`;
}

// events: what is counted (Explore passes the map area). cityEvents decides which tags are offered.
export function MapKey({ filters, events, cityEvents = events, onChange }) {
  const [open, setOpen] = useState(null);
  const row = useRef(null);
  const map = offeredMap(cityEvents).map(c => c.id === 'people' ? { ...c, tags:[...c.tags, ...NEEDS] } : c);
  const picked = [...new Set([...filters.tags, ...parseQuery(filters.q).tags])];
  const cluster = map.find(c => c.id === open);
  const count = cluster ? applyFilters(events, filters).length : 0;
  const close = () => { const id = open; setOpen(null); row.current?.querySelector(`[data-key="${id}"]`)?.focus(); };

  return html`<div class="map-key" onKeyDown=${e => { if (e.key === 'Escape' && open) { e.stopPropagation(); close(); } }}>
    <div class="key-row" ref=${row} role="group" aria-label="Map key: filter by what it is, how it feels and who it suits">
      ${map.map(c => { const n = c.tags.filter(t => picked.includes(t.id)).length; return html`<button type="button" key=${c.id} data-key=${c.id} style=${keyColour(c.id)}
        class=${`key-btn ${open === c.id ? 'open' : ''} ${n ? 'on' : ''}`} aria-expanded=${open === c.id} aria-controls="key-tray" onClick=${() => setOpen(open === c.id ? null : c.id)}>
        <span class="key-mark"><${KeyPin} cluster=${c}/>${n > 0 && html`<span class="key-count">${n}<span class="sr-only"> picked</span></span>`}</span>
        <span class="key-name">${KEY_STYLE[c.id]?.short || c.label}</span></button>`; })}
    </div>
    <div id="key-tray">
      ${cluster && html`<section class="key-tray" style=${keyColour(cluster.id)} aria-label=${cluster.label}>
        <header><div><h2>${cluster.label}</h2><p>${cluster.hint}.${cluster.tags.some(t => isRequired(t.id)) ? ' Who’s-coming picks must all be true.' : ''}</p></div>
          <button type="button" class="icon-btn" aria-label=${'Close ' + cluster.label} onClick=${close}><${Icon} name="close" size=${18}/></button></header>
        <div class="chip-row wrap">${cluster.tags.map(t => { const on = picked.includes(t.id), typed = on && !filters.tags.includes(t.id), n = facetCount(events, filters, t.id);
          return html`<button type="button" key=${t.id} class=${`chip ${on ? 'on' : ''}`} aria-pressed=${on} disabled=${typed || (!on && !n)} onClick=${() => onChange(toggleTag(filters, t.id))}>
            ${t.label} <span class="chip-count"><span class="sr-only">, </span>${n}<span class="sr-only"> listed</span></span></button>`; })}</div>
        <footer><p role="status"><b>${count} event${count === 1 ? '' : 's'}</b>${summarise(filters) ? ` · ${summarise(filters)}` : ' listed'}</p>
          <button type="button" class="btn btn-primary btn-sm" onClick=${close}>Done</button></footer>
      </section>`}
    </div>
  </div>`;
}
