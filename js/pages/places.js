// Places: real venues from desk research. Kept clearly apart from the invented sample events.
import { html, useState, useMemo } from '../lib.js';
import { useStore, setState } from '../store.js';
import { PLACES, PLACES_CHECKED } from '../places-data.js';
import { CLUSTERS, NEEDS, offeredMap, matchTags, quickPillIds, getTag, momentOf, countTags } from '../taxonomy.js';
import { Icon, Chip, Sheet, EmptyState, PageHeader, RailTrack, useMedia, smooth, toast } from '../ui.js';
import { artFor } from '../art.js';
import { externalLink } from '../payment.js';
import { NEIGHBOURHOODS } from '../data.js';
import { PlacesMap } from '../places-map.js';
import { ReportButton } from '../report.js';
import { CITY } from '../city.js';
import { useDaypart } from '../daypart.js';
import { KeyPin } from '../mapkey.js';

export const TYPES = {
  restaurant:'Restaurants', cafe:'Cafés', bar:'Bars', nightclub:'Clubs', live_music:'Live music venues', live_music_venue:'Live music venues', museum:'Museums',
  gallery:'Galleries', event_space:'Exhibition & event spaces', cultural_centre:'Cultural centres', theatre:'Theatres', cinema:'Cinemas',
  market:'Markets', park_outdoor:'Parks & outdoors', workshop_studio:'Workshops & studios', wellness:'Wellness', family_attraction:'Family',
};
const typeName = t => TYPES[t] || t.replace(/_/g, ' ');
const one = { restaurant:'Restaurant', cafe:'Café', bar:'Bar', nightclub:'Club', live_music:'Live music venue', live_music_venue:'Live music venue', museum:'Museum', gallery:'Gallery', event_space:'Event space',
  cultural_centre:'Cultural centre', theatre:'Theatre', cinema:'Cinema', market:'Market', park_outdoor:'Park or outdoor spot', workshop_studio:'Workshop or studio', wellness:'Wellness', family_attraction:'Family attraction' };
export const isUnsure = p => p.status !== 'open' || p.confidence === 'low';
// Most-supported first, then by name. This is not a rating.
const RANK = { high:0, medium:1, low:2 };
const ordered = [...PLACES].sort((a,b) => (a.status !== 'open') - (b.status !== 'open') || RANK[a.confidence] - RANK[b.confidence] || a.name.localeCompare(b.name));
const PAGE = 24;
const SHELF = 8, SHELVES = 4;

// Words that pick the illustration for a kind tile.
const KIND_ART = { restaurant:'food', cafe:'coffee', bar:'cocktails', nightclub:'club night', live_music:'vinyl', live_music_venue:'vinyl', museum:'museum', gallery:'gallery',
  event_space:'exhibition', cultural_centre:'mural', theatre:'open mic', cinema:'talk', market:'market', park_outdoor:'forest walk', workshop_studio:'pottery', wellness:'yoga', family_attraction:'craft' };
// The illustration follows the kind of place, so a shelf looks like what it holds. Never a picture of the venue.
const placeArt = p => artFor({ id:'place-'+p.id, title: p.type === 'restaurant' ? ['food','supper','terrace'][p.id.length % 3] : KIND_ART[p.type] || '', categories:p.categories });
// Which shelves come first at each time of day. Only the order changes; nothing is hidden.
const FIRST = {
  morning:['cafe','park_outdoor','market','wellness','museum','family_attraction'],
  afternoon:['museum','gallery','market','cafe','park_outdoor','family_attraction','workshop_studio'],
  evening:['restaurant','bar','live_music_venue','theatre','cinema','cultural_centre'],
  night:['bar','nightclub','live_music_venue','restaurant'],
};
function groupsFor(axis, part) {
  const field = axis === 'kind' ? 'type' : 'neighbourhood';
  const by = new Map();
  for (const p of ordered) if (p[field]) by.set(p[field], [...(by.get(p[field]) || []), p]);
  const first = axis === 'kind' ? FIRST[part] || [] : [];
  const at = id => first.includes(id) ? first.indexOf(id) : first.length;
  return [...by].map(([id, list]) => ({ id, list, label: axis === 'kind' ? typeName(id) : id }))
    .sort((a,b) => at(a.id) - at(b.id) || b.list.length - a.list.length || a.label.localeCompare(b.label));
}

export function searchPlaces(q) {
  const words = q.toLowerCase().split(/\s+/).filter(w => w && !['in','the','a','at','near','and'].includes(w));
  return ordered.filter(p => {
    const hay = [p.name, typeName(p.type), one[p.type], p.neighbourhood, p.address, ...p.categories, ...p.moods, ...p.eventTypes].join(' ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    return words.every(w => { const n = w.normalize('NFD').replace(/[̀-ͯ]/g, ''); return hay.includes(n) || (n.length > 3 && hay.includes(n.replace(/s$/, ''))); });
  });
}
const empty = () => ({ q:'', type:'any', tags:[], hood:'any' });
let remembered = null;
const apply = f => searchPlaces(f.q).filter(p => (f.type === 'any' || p.type === f.type) && (f.hood === 'any' || p.neighbourhood === f.hood) && matchTags(p, f.tags));

export function SaveButton({ id, cls = '' }) {
  const s = useStore(); const on = (s.savedPlaces || []).includes(id);
  return html`<button type="button" class=${`heart ${on?'on':''} ${cls}`} aria-pressed=${on} aria-label=${on ? 'Remove saved place' : 'Save this place'}
    onClick=${ev => { ev.preventDefault(); ev.stopPropagation(); setState(st => ({ savedPlaces: on ? (st.savedPlaces || []).filter(x => x !== id) : [...(st.savedPlaces || []), id] })); toast(on ? 'Removed from saved places' : 'Saved. Find it in My Events.'); }}>
    <${Icon} name="heart" fill=${on} size=${18}/></button>`;
}

export function PlaceCard({ place:p, active, onHover, variant = 'row' }) {
  return html`<article class=${`card card-${variant} place-card ${active?'is-active':''}`} onMouseEnter=${onHover} onfocusin=${onHover}>
    <a class="card-link" href=${'#/place/'+p.id} aria-label=${`${p.name}, ${one[p.type] || p.type}${p.neighbourhood ? ', ' + p.neighbourhood : ''}`}></a>
    <div class="card-media"><img src=${placeArt(p)} alt="" loading="lazy"/></div>
    <div class="card-body"><p class="card-when">${one[p.type] || typeName(p.type)}</p><h3 class="card-title">${p.name}</h3>
      <p class="card-hook">${p.eventTypes.length ? p.eventTypes.slice(0,3).join(' · ') : p.categories.join(' · ')}</p>
      <p class="card-meta"><span>${p.neighbourhood || 'Area to be confirmed'}${p.lat == null ? ' · no map pin yet' : ''}</span>${isUnsure(p) && html`<span class="badge badge-warn">Check details</span>`}</p></div>
    <${SaveButton} id=${p.id} cls="card-heart"/>
  </article>`;
}

function PlaceFilters({ filters, onApply, onClose }) {
  const [d, setD] = useState(filters);
  const found = apply(d);
  const map = offeredMap(PLACES);
  const counts = countTags(apply({ ...d, tags:[] }));
  const toggle = id => setD({ ...d, tags: d.tags.includes(id) ? d.tags.filter(x => x !== id) : [...d.tags, id] });
  const chips = tags => html`<div class="chip-row wrap">${tags.filter(t => counts[t.id] > 0 || d.tags.includes(t.id)).map(t => html`<${Chip} key=${t.id} on=${d.tags.includes(t.id)} onClick=${() => toggle(t.id)}>${t.label} <span class="chip-count">${counts[t.id]}</span><//>`)}</div>`;
  const hoods = [...new Set(PLACES.map(p => p.neighbourhood).filter(Boolean))].sort();
  const types = Object.keys(TYPES).filter(t => PLACES.some(p => p.type === t));
  return html`<${Sheet} title="Refine places" onClose=${onClose} footer=${html`<button type="button" class="btn btn-ghost" onClick=${() => setD({ ...empty(), q:d.q })}>Clear all</button><button type="button" class="btn btn-primary" onClick=${() => onApply(d)}>See ${found.length} place${found.length===1?'':'s'}</button>`}>
    <fieldset class="filter-group"><legend>Kind of place</legend><div class="chip-row wrap"><${Chip} on=${d.type==='any'} onClick=${() => setD({ ...d, type:'any' })}>Any<//>${types.map(t => html`<${Chip} key=${t} on=${d.type===t} onClick=${() => setD({ ...d, type:t })}>${typeName(t)}<//>`)}</div></fieldset>
    <fieldset class="filter-group"><legend>What, and how it feels</legend><p class="filter-hint">Picks in one group widen the results. Picks in different groups narrow them. Moods for places are our suggestions.</p>
      ${map.map(c => { const tags = c.tags.filter(t => t.kind !== 'audience' && (counts[t.id] > 0 || d.tags.includes(t.id))); return tags.length ? html`<div class="place-cluster" key=${c.id}><h4><${KeyPin} cluster=${c} size="sm"/> ${c.label}</h4>${chips(tags)}</div>` : null; })}</fieldset>
    ${(counts.family > 0 || counts.pet > 0) && html`<fieldset class="filter-group"><legend>Who’s coming</legend><p class="filter-hint">Only places where a source says so.</p>${chips([...CLUSTERS.flatMap(c => c.tags), ...NEEDS].filter(t => t.id === 'family' || t.id === 'pet'))}</fieldset>`}
    <label class="field"><span class="field-label">Neighbourhood</span><select class="input" value=${d.hood} onChange=${e => setD({ ...d, hood:e.target.value })}><option value="any">All of ${CITY.name}</option>${hoods.map(h => html`<option value=${h}>${h}</option>`)}</select></label>
  <//>`;
}

let rememberedAxis = 'kind', rememberedMap = false;

// Every caveat, in one line with the full wording a tap away.
function PlacesNote() {
  return html`<details class="places-note"><summary><${Icon} name="info" size=${16}/><span>Unvisited research, may be wrong. Art, not photos. <u>More</u></span></summary>
    <p>These are real places, found through desk research${PLACES_CHECKED ? ` (checked ${PLACES_CHECKED})` : ''}. Nobody has visited them for this list, and details may be wrong or out of date. Pictures are illustrations, not photos.</p></details>`;
}

export function PlacesPage({ query = {} }) {
  const day = useDaypart();
  const compact = useMedia('(max-width: 1159.98px)');
  const [filters, setF] = useState(() => query.q ? { ...empty(), q:query.q } : remembered || empty());
  const [sheet, setSheet] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [activeId, setActive] = useState(null);
  const [focus, setFocus] = useState(() => NEIGHBOURHOODS[filters.hood] ? { ...NEIGHBOURHOODS[filters.hood], zoom:14 } : null);
  const [axis, setAxisState] = useState(rememberedAxis);
  const [wantsMap, setMapState] = useState(rememberedMap);
  const [shelfCount, setShelfCount] = useState(SHELVES);
  const setAxis = v => { rememberedAxis = v; setAxisState(v); setShelfCount(SHELVES); };
  const setMap = v => { rememberedMap = v; setMapState(v); };
  const update = patch => { const next = { ...filters, ...patch }; remembered = next; setF(next); setLimit(PAGE); setActive(null); };
  const results = useMemo(() => apply(filters), [filters]);
  const groups = useMemo(() => groupsFor(axis, day.part), [axis, day.part]);
  // Quick pills follow the day and time, and only appear when they lead somewhere.
  const pills = quickPillIds(new Date()).filter(id => getTag(id) && (filters.tags.includes(id) || apply({ ...filters, tags:[...filters.tags, id] }).length)).slice(0, 6);
  const toggle = id => update({ tags: filters.tags.includes(id) ? filters.tags.filter(x => x !== id) : [...filters.tags, id] });
  const picks = filters.tags.length + (filters.type !== 'any') + (filters.hood !== 'any');
  const browsing = !picks && !filters.q.trim();
  const shelves = browsing && !wantsMap;
  // Wide screens show the map beside any list; small screens show it when asked.
  const mapOn = !shelves && (!compact || wantsMap);
  const shownPills = [...new Set([...pills, ...filters.tags])];
  const select = id => { setActive(id); const i = results.findIndex(p => p.id === id); if (i >= limit) setLimit(i + 1); };
  const active = results.find(p => p.id === activeId);
  const pinned = results.filter(p => p.lat != null).length;
  const field = axis === 'kind' ? 'type' : 'hood';
  const goTo = (key, value) => { update({ [key]: value }); if (key === 'hood') setFocus(NEIGHBOURHOODS[value] ? { ...NEIGHBOURHOODS[value], zoom:14 } : null); };
  // A shelf's "See all" also brings the results into view.
  const seeAll = value => { goTo(field, value); setTimeout(() => document.getElementById('place-results')?.scrollIntoView({ block:'start', behavior:smooth() }), 60); };
  const clearAll = () => { update(empty()); setFocus({ ...CITY.view }); };
  const unplaced = PLACES.filter(p => !p.neighbourhood).length;

  return html`<div class="page page-explore page-places">
    <header class="hero hero-places"><h1>Places worth knowing</h1><p>Kitchens, galleries, green spots and more around ${CITY.name}.</p>
      <div class="search-row"><div class="search"><${Icon} name="search"/><input type="search" aria-label="Search places" placeholder=${`Try “${CITY.placeSearchExample}”`} value=${filters.q} onInput=${e => update({ q:e.target.value })}/></div></div></header>
    <${PlacesNote}/>

    <section class="browse" aria-label="Browse places">
      <div class="browse-head">
        <div class="segmented" role="group" aria-label="Browse by"><button type="button" aria-pressed=${axis === 'kind'} onClick=${() => setAxis('kind')}>By kind</button><button type="button" aria-pressed=${axis === 'area'} onClick=${() => setAxis('area')}>By area</button></div>
        <button type="button" class=${`map-toggle ${!browsing && !compact ? 'sr-hidden' : ''}`} aria-pressed=${wantsMap} onClick=${() => setMap(!wantsMap)}><${Icon} name=${wantsMap ? 'close' : 'map'} size=${16}/>${wantsMap ? 'Hide map' : 'Map'}</button>
      </div>
      <${RailTrack} key=${axis} label=${axis === 'kind' ? 'Kinds of place' : 'Neighbourhoods'}>${groups.map(g => { const on = filters[field] === g.id; return html`<button type="button" key=${g.id} class=${`tile tile-${axis} ${on ? 'on' : ''}`} aria-pressed=${on} onClick=${() => goTo(field, on ? 'any' : g.id)}>
        ${axis === 'kind' ? html`<img src=${artFor({ id:'kind-'+g.id, title:KIND_ART[g.id] || g.label, categories:[] })} alt="" loading="lazy"/>` : html`<${Icon} name="pin" size=${18}/>`}
        <b>${g.label}</b><small>${g.list.length}<span class="sr-only"> listed</span></small></button>`; })}<//>
    </section>

    <div class="filter-bar"><div class="chip-row pill-row" role="group" aria-label=${`Quick filters for ${momentOf().name}`}>${shownPills.map(id => html`<${Chip} key=${id} on=${filters.tags.includes(id)} onClick=${() => toggle(id)}>${getTag(id).label}<//>`)}</div>
      <button type="button" class="btn-filter" aria-haspopup="dialog" aria-label=${picks ? `Refine places, ${picks} picked` : 'Refine places'} onClick=${() => setSheet(true)}><${Icon} name="sliders"/>${picks>0 && html`<span class="count-dot">${picks}</span>`}</button></div>
    ${!browsing && html`<div class="active-filters"><span class="active-label">Showing</span>
      ${filters.type !== 'any' && html`<button type="button" class="pill-x" aria-label=${'Remove filter: ' + typeName(filters.type)} onClick=${() => update({ type:'any' })}>${typeName(filters.type)}<${Icon} name="close" size=${14}/></button>`}
      ${filters.hood !== 'any' && html`<button type="button" class="pill-x" aria-label=${'Remove filter: ' + filters.hood} onClick=${() => update({ hood:'any' })}>${filters.hood}<${Icon} name="close" size=${14}/></button>`}
      <button type="button" class="link-btn" onClick=${clearAll}>Clear all</button></div>`}

    <div id="place-results" class="place-results">
    ${shelves ? html`<div class="shelves">
        ${groups.slice(0, shelfCount).map(g => html`<section class="rail shelf" key=${axis + g.id}>
          <header class="section-head"><div><h2>${g.label}</h2></div><button type="button" class="link-btn" aria-label=${`See all ${g.list.length}: ${g.label}`} onClick=${() => seeAll(g.id)}>See all ${g.list.length}</button></header>
          <${RailTrack} label=${g.label}>${g.list.slice(0, SHELF).map(p => html`<${PlaceCard} key=${p.id} place=${p} variant="tall"/>`)}<//>
        </section>`)}
        ${groups.length > shelfCount && html`<button type="button" class="btn btn-secondary btn-block" onClick=${() => setShelfCount(groups.length)}>Show ${groups.length - shelfCount} more shelves</button>`}
        <p class="shelf-note">${axis === 'kind' ? `Shelf order changes with the time of day (now: ${day.when}).` : `Busiest neighbourhoods in this list come first.${unplaced ? ` ${unplaced} places have no neighbourhood recorded; find them by kind.` : ''}`}</p>
      </div>`
    : html`<div class=${`explore-split ${mapOn ? '' : 'no-map'}`}>
      ${mapOn && html`<div class="map-panel"><${PlacesMap} places=${results} activeId=${activeId} onSelect=${select} focus=${focus}/>
        ${active && html`<div class="map-popup"><a href=${'#/place/'+active.id}><img src=${placeArt(active)} alt=""/><span><b>${active.name}</b><small>${one[active.type] || typeName(active.type)} · ${active.neighbourhood}</small><em>View details</em></span></a><button type="button" class="icon-btn" aria-label="Close map preview" onClick=${() => setActive(null)}><${Icon} name="close" size=${16}/></button></div>`}</div>`}
      <section class="results-panel" aria-label="Places">
        <header class="results-head"><b aria-live="polite">${results.length} place${results.length===1?'':'s'}</b><small class="muted">${pinned} on the map</small></header>
        <div class="results-list">${results.slice(0, limit).map(p => html`<${PlaceCard} key=${p.id} place=${p} active=${p.id===activeId} onHover=${() => setActive(p.id)}/>`)}
          ${results.length > limit && html`<button type="button" class="btn btn-secondary btn-block" onClick=${() => setLimit(limit + PAGE)}>Show more (${results.length - limit} left)</button>`}
          ${!results.length && html`<${EmptyState} title="No places match that combo" text="Try loosening a filter or two." action="Clear all filters" onClick=${clearAll}/>`}</div>
      </section>
    </div>`}
    </div>
    <p class="fine">Listed with the better-supported entries first, then by name. This is not a rating. Map data and coordinates © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors. The places dataset is available under the <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener">Open Database License</a>.</p>
    ${sheet && html`<${PlaceFilters} filters=${filters} onClose=${() => setSheet(false)} onApply=${d => { update(d); setSheet(false); setFocus(NEIGHBOURHOODS[d.hood] ? { ...NEIGHBOURHOODS[d.hood], zoom:14 } : null); }}/>`}
  </div>`;
}

const sourceName = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

export function PlacePage({ id }) {
  const p = PLACES.find(x => x.id === id);
  const pin = useMemo(() => p && p.lat != null ? [p] : [], [id]);
  if (!p) return html`<div class="page"><${EmptyState} title="Place not found" action="See all places" href="#/places"/></div>`;
  const site = externalLink(p.website);
  const nearby = ordered.filter(x => x.id !== p.id && x.neighbourhood && x.neighbourhood === p.neighbourhood).slice(0, 4);
  return html`<div class="page">
    <${PageHeader} title=${p.name} sub=${`${one[p.type] || typeName(p.type)}${p.neighbourhood ? ' · ' + p.neighbourhood : ''}`} backTo="/places"><${SaveButton} id=${p.id}/><//>
    ${isUnsure(p) && html`<p class="notice"><b>Check before you go.</b> ${p.status !== 'open' ? 'We could not confirm that this place is open.' : 'We found little evidence for this entry.'}</p>`}
    <div class="place-hero"><img src=${placeArt(p)} alt=""/><small>Illustration, not a photo of this place</small></div>
    <section class="panel detail-list">
      <div class="detail"><${Icon} name="pin"/><div><b>${p.neighbourhood || 'Area to be confirmed'}</b><span>${p.address || 'No street address recorded'}</span></div></div>
      <div class="go-actions"><a class="btn btn-primary" href=${p.mapsUrl} target="_blank" rel="noopener noreferrer">Search on Google Maps<${Icon} name="external" size=${16}/></a>
        ${site && html`<a class="btn btn-secondary" href=${site.href} target="_blank" rel="noopener noreferrer">${site.host}<${Icon} name="external" size=${16}/></a>`}</div>
      <p class="fine">The Google Maps button searches by name and area. Check that it opens the right place.</p>
    </section>
    ${p.eventTypes.length > 0 && html`<section class="panel"><h2>What happens here</h2><div class="chip-row wrap">${p.eventTypes.map(t => html`<span class="mood-chip">${t}</span>`)}</div>
      ${p.schedule && html`<p>${p.schedule}${p.scheduleChecked ? ` (as found on ${p.scheduleChecked})` : ''}</p>`}</section>`}
    <section class="panel"><h2>What it may suit</h2><div class="chip-row wrap">${[...p.categories, ...p.moods].map(t => html`<span class="mood-chip">${t}</span>`)}</div><p class="fine">Moods are our suggestions, not the venue’s own description.</p></section>
    ${pin.length > 0 && html`<section><h2>Where it is</h2><div class="mini-map"><${PlacesMap} key=${p.id} places=${pin} activeId=${p.id} single=${true}/></div><p class="fine">Pin from OpenStreetMap. Check it before you set off.</p></section>`}
    <section class="panel"><h2>Where this came from</h2><ul class="source-list">${p.sources.map(u => html`<li><a href=${u} target="_blank" rel="noopener noreferrer nofollow">${sourceName(u)}</a></li>`)}</ul><p class="fine">Last checked ${p.checked}. Links go to other websites.</p></section>
    <${ReportButton} targetType="place" targetId=${p.id} targetLabel=${p.name}/>
    ${nearby.length > 0 && html`<section><header class="section-head"><div><h2>Also in ${p.neighbourhood}</h2></div></header><div class="card-grid">${nearby.map(x => html`<${PlaceCard} key=${x.id} place=${x}/>`)}</div></section>`}
  </div>`;
}

// For My Events.
export function SavedPlaces() {
  const s = useStore();
  const list = (s.savedPlaces || []).map(id => PLACES.find(p => p.id === id)).filter(Boolean);
  if (!list.length) return null;
  return html`<section><header class="section-head"><div><h2>Saved places</h2></div></header><div class="card-grid">${list.map(p => html`<${PlaceCard} key=${p.id} place=${p}/>`)}</div></section>`;
}
