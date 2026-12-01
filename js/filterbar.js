// The one filter component, used by Explore and For You:
// floating quick pills (chosen by day and time), a button to their right for the refine panel,
// and removable summary chips for whatever is active.
import { html, useState } from './lib.js';
import { AUDIENCES, ZONES, NEIGHBOURHOODS, isoDate } from './data.js';
import { CLUSTERS, NEEDS, offeredMap, momentOf } from './taxonomy.js';
import { emptyFilters, applyFilters, describeFilters, facetCount, toggleTag, togglePill, pillRow, pickCount, summarise } from './filters.js';
import { parseDate } from './format.js';
import { Icon, Chip, Sheet, useMedia } from './ui.js';
import { clusterOf, keyColour, KeyPin } from './mapkey.js';

const flip = (list, v) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];

function TagChips({ tags, draft, events, set }) {
  return html`<div class="chip-row wrap">${tags.map(t => {
    const on = draft.tags.includes(t.id), n = facetCount(events, draft, t.id);
    return html`<button type="button" key=${t.id} class=${`chip ${on?'on':''}`} aria-pressed=${on} disabled=${!on && !n} onClick=${() => set(toggleTag(draft, t.id))}>
      ${t.label} <span class="chip-count"><span class="sr-only">, </span>${n}<span class="sr-only"> listed</span></span></button>`;
  })}</div>`;
}

// One cluster of the filter map. Categories and moods sit side by side in it.
function Cluster({ cluster, open, onToggle, draft, events, set }) {
  const picked = cluster.tags.filter(t => draft.tags.includes(t.id)).length;
  const id = 'cluster-' + cluster.id;
  return html`<div class=${`cluster ${open?'open':''}`} style=${keyColour(cluster.id)}>
    <button type="button" class="cluster-head" aria-expanded=${open} aria-controls=${id} onClick=${onToggle}>
      <${KeyPin} cluster=${cluster}/>
      <span class="cluster-name"><b>${cluster.label}</b><small>${open ? cluster.hint : cluster.tags.map(t => t.label).join(', ')}</small></span>
      ${picked > 0 && html`<span class="cluster-picked">${picked}<span class="sr-only"> picked</span></span>`}
      <${Icon} name="right" size=${16} cls="cluster-chevron"/>
    </button>
    <div id=${id} hidden=${!open}><${TagChips} tags=${cluster.tags} draft=${draft} events=${events} set=${set}/></div>
  </div>`;
}

function FilterSheet({ filters, events, cityEvents, onApply, onClose }) {
  const [d, setD] = useState(filters);
  const set = next => setD(next);
  const patch = p => setD({ ...d, ...p });
  // If the map has been moved, counts stay inside that area until a different area is chosen here.
  const base = d.zone === filters.zone && d.hood === filters.hood ? events : cityEvents;
  const count = applyFilters(base, d).length;

  // Only offered tags: core ones always, others once an upcoming event uses them. Core ones come first.
  const map = offeredMap(cityEvents);
  const coreFirst = tags => [...tags].sort((a,b) => b.core - a.core);
  const clusters = map.map(c => ({ ...c, tags:coreFirst(c.tags.filter(t => t.kind !== 'audience')) })).filter(c => c.tags.length);
  const who = coreFirst([...map.flatMap(c => c.tags).filter(t => t.kind === 'audience'), ...NEEDS]);

  const roomy = useMedia('(min-width: 600px)');
  const [open, setOpen] = useState(() => {
    const picked = CLUSTERS.filter(c => c.tags.some(t => filters.tags.includes(t.id))).map(c => c.id);
    return roomy ? CLUSTERS.map(c => c.id) : picked.length ? picked : [CLUSTERS[0].id];
  });
  const allOpen = clusters.every(c => open.includes(c.id));

  const now = new Date(), todayIso = isoDate(now);
  const day = n => { const x = new Date(now); x.setDate(x.getDate()+n); return x; };
  const days = [['any','Any day'],['today','Today'],['tomorrow','Tomorrow'],['weekend','This weekend'],['week','Next 7 days'],
    ...[2,3,4,5,6].map(n => [isoDate(day(n)), day(n).toLocaleDateString('en-GB',{weekday:'short', day:'numeric'})])];
  const top = Math.max(1000, Math.ceil(Math.max(0, ...cityEvents.map(e => e.price || 0)) / 500) * 500);
  const summary = summarise(d);
  const Group = ({ title, hint, children }) => html`<fieldset class="filter-group"><legend>${title}</legend>${hint && html`<p class="filter-hint">${hint}</p>`}${children}</fieldset>`;
  const chips = children => html`<div class="chip-row wrap">${children}</div>`;

  return html`<${Sheet} title="Refine" onClose=${onClose} footer=${html`
      <button type="button" class="btn btn-ghost" onClick=${() => setD({ ...emptyFilters(), sort:d.sort })}>Clear all</button>
      <button type="button" class="btn btn-primary" onClick=${() => onApply(d)}><span aria-live="polite">See ${count} event${count===1?'':'s'}</span></button>`}>
    ${d.q && html`<p class="sheet-search">Your search “${d.q}” also applies. <button type="button" class="link-btn" onClick=${() => patch({ q:'' })}>Remove it</button></p>`}
    ${base === events && events.length < cityEvents.length && html`<p class="sheet-search">Counting only the map area you moved to.</p>`}
    ${Group({ title:'Day', children:[html`<div class="chip-row day-row">${days.map(([v,l]) => html`<${Chip} key=${v} on=${d.when===v} onClick=${() => patch({ when:v })}>${l}<//>`)}</div>`,
      html`<label class="field date-field"><span class="field-label">Or pick a date</span><input type="date" class="input" min=${todayIso} value=${/^\d{4}-/.test(d.when)?d.when:''} onInput=${e => patch({ when:e.target.value || 'any' })}/></label>`] })}
    ${Group({ title:'Time of day', children:chips([['morning','Morning'],['afternoon','Afternoon'],['evening','Evening'],['late','Late night']].map(([v,l]) => html`<${Chip} key=${v} on=${d.times.includes(v)} onClick=${() => patch({ times:flip(d.times,v) })}>${l}<//>`)) })}
    ${Group({ title:'What, and how it feels', hint:'Picks in one group widen the results. Picks in different groups narrow them.', children:[
      html`<button type="button" class="link-btn cluster-all" onClick=${() => setOpen(allOpen ? [] : CLUSTERS.map(c => c.id))}>${allOpen ? 'Close all groups' : 'Open all groups'}</button>`,
      html`<div class="clusters">${clusters.map(c => html`<${Cluster} key=${c.id} cluster=${c} open=${open.includes(c.id)} onToggle=${() => setOpen(flip(open, c.id))} draft=${d} events=${base} set=${set}/>`)}</div>`] })}
    ${Group({ title:'Who’s coming, and what you need', hint:'Everything you pick here must be true.', children:html`<${TagChips} tags=${who} draft=${d} events=${base} set=${set}/>` })}
    ${Group({ title:'Price', children:[chips([['any','Any'],['free','Free'],['paid','Paid'],['donation','Donation']].map(([v,l]) => html`<${Chip} key=${v} on=${d.price===v} onClick=${() => patch({ price:v, maxPrice:v === 'free' || v === 'donation' ? null : d.maxPrice })}>${l}<//>`)),
      (d.price === 'any' || d.price === 'paid') && html`<label class="field"><span class="field-label">Most you want to pay: ${d.maxPrice == null ? 'no limit' : `KES ${d.maxPrice.toLocaleString('en-KE')}`}</span>
        <input type="range" class="range" min="0" max=${top} step="250" value=${d.maxPrice ?? top} aria-valuetext=${d.maxPrice == null ? 'No limit' : `KES ${d.maxPrice}`} onInput=${e => patch({ maxPrice:+e.target.value >= top ? null : +e.target.value })}/></label>`] })}
    ${Group({ title:'Area', children:[chips([{id:'any',label:'Anywhere'},...ZONES].map(z => html`<${Chip} key=${z.id} on=${d.zone===z.id && d.hood==='any'} onClick=${() => patch({ zone:z.id, hood:'any' })}>${z.label}<//>`)),
      html`<label class="field"><span class="field-label">Or one neighbourhood</span><select value=${d.hood} onChange=${e => patch({ hood:e.target.value, zone:'any' })}><option value="any">Any</option>${Object.keys(NEIGHBOURHOODS).map(h => html`<option value=${h}>${h}</option>`)}</select></label>`] })}
    <p class="sheet-summary" aria-live="polite">${summary ? html`<b>Showing:</b> ${summary}` : 'No filters yet.'}</p>
  <//>`;
}

// events: what the pills count against (Explore passes the map area). cityEvents: everything upcoming.
export function FilterBar({ filters, events, cityEvents = events, onChange, trailing }) {
  const [sheet, setSheet] = useState(false);
  const pills = pillRow(filters, events);
  const picks = pickCount(filters);
  return html`<div class="filter-bar">
      <div class="chip-row pill-row" role="group" aria-label=${`Quick filters for ${momentOf().name}`}>
        ${pills.map(p => html`<button type="button" key=${p.id} data-pill=${p.id} class=${`chip ${p.on?'on':''}`} aria-pressed=${p.on} onClick=${() => onChange(togglePill(filters, p.id))}>
          ${p.label}${p.count != null && html` <span class="chip-count"><span class="sr-only">, shows </span>${p.count}</span>`}</button>`)}
        ${trailing}
      </div>
      <button type="button" class="btn-filter" aria-haspopup="dialog" aria-label=${picks ? `Refine search, ${picks} picked` : 'Refine search'} onClick=${() => setSheet(true)}><${Icon} name="sliders"/>${picks > 0 && html`<span class="count-dot">${picks}</span>`}</button>
    </div>
    ${sheet && html`<${FilterSheet} filters=${filters} events=${events} cityEvents=${cityEvents} onClose=${() => setSheet(false)} onApply=${d => { setSheet(false); onChange(d); }}/>`}`;
}

// extra: [{id,label,remove}] for constraints that live outside the filter object (the map area).
export function ActiveFilters({ filters, onChange, onClear, extra = [] }) {
  const items = [...describeFilters(filters).map(c => ({ id:c.id, label:c.label, remove:() => onChange(c.next) })), ...extra];
  if (!items.length) return null;
  return html`<div class="active-filters" role="group" aria-label="Active filters">
    <span class="active-label">Showing</span>
    ${items.map(c => html`<button type="button" key=${c.id} class="pill-x" aria-label=${'Remove filter: ' + c.label} onClick=${c.remove}>${c.id.startsWith('tag-') && html`<${KeyPin} cluster=${clusterOf(c.id.slice(4))} size="sm"/>`}${c.label}<${Icon} name="close" size=${14}/></button>`)}
    <button type="button" class="link-btn" onClick=${onClear}>Clear all</button></div>`;
}

// What to offer when nothing fits: drop one thing and see how many come back.
export function Relax({ filters, events, onChange, onClear }) {
  const options = describeFilters(filters).map(c => ({ ...c, n:applyFilters(events, c.next).length })).filter(c => c.n > 0).sort((a,b) => b.n - a.n).slice(0, 4);
  return html`<div class="empty"><h3>Nothing matches that combo right now</h3><p>Try loosening a filter or two.</p>
    <div class="relax">${options.map(c => html`<button type="button" key=${c.id} class="btn btn-secondary btn-sm" onClick=${() => onChange(c.next)}>Drop ${c.label}: ${c.n} to see</button>`)}</div>
    <button type="button" class="btn btn-primary" onClick=${onClear}>Clear all filters</button></div>`;
}
