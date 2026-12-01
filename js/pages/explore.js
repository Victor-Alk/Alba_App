import { html, useState, useMemo, useRef } from '../lib.js';
import { useStore, publicEvents, upcoming } from '../store.js';
import { CATEGORIES, NEIGHBOURHOODS } from '../data.js';
import { ALL_TAGS } from '../taxonomy.js';
import { emptyFilters, applyFilters, describeFilters, parseQuery, isTonight } from '../filters.js';
import { FilterBar, ActiveFilters, Relax } from '../filterbar.js';
import { dayLabel, priceLabel } from '../format.js';
import { Icon, Chip, EventCard, Rail, RailTrack, EmptyState, eventImage, whenLabel, useMedia, smooth, toast } from '../ui.js';
import { EventMap, CITY_VIEW } from '../map.js';
import { searchPlaces } from './places.js';
import { useNear, locate, measureFrom, forgetLocation, distanceLabel, NEAR_MESSAGES } from '../near.js';
import { artFor, skyArt } from '../art.js';
import { CITY } from '../city.js';
import { PlanTeaser } from '../features/plan.js';
import { useDaypart } from '../daypart.js';
import { MapKey } from '../mapkey.js';
import { TasteSheet, needsTaste, skipTaste } from '../taste.js';

let remembered = null; // keeps filters when returning from an event
let rememberedAll = false; // and whether the full list was open, so Back lands in the same place

// Lets another page open Explore with filters already applied.
export function showFilters(patch) { remembered = { ...emptyFilters(), ...patch }; rememberedAll = false; }
export function showCategory(c) {
  const tag = ALL_TAGS.find(t => t.field === 'categories' && t.values.includes(c));
  showFilters(tag ? { tags:[tag.id] } : { q:c });
}

const TRIES = ['chill things tonight', 'a date on friday', 'free this weekend', 'solo under 1000', 'jazz in westlands'];
// The last example names a neighbourhood; neighbourhood names come from data.js.

// Starting points for browsing. Each is only a saved filter from the filter map; `art` picks the poster scene.
const IDEAS = [
  { id:'date', title:'For a date', sub:'Date night, or intimate and small', art:'golden hour rooftop', patch:{ tags:['date','intimate'] } },
  { id:'free', title:'Free this week', sub:'No ticket price', art:'forest walk', patch:{ price:'free', when:'week' } },
  { id:'solo', title:'Fine to come alone', sub:'Tagged solo-friendly', art:'coffee morning', patch:{ tags:['solo'] } },
  { id:'make', title:'Make something', sub:'Workshops and classes', art:'pottery', patch:{ tags:['workshops'] } },
  { id:'easy', title:'Something low-key', sub:'Easy pace, nothing to prove', art:'vinyl records', patch:{ tags:['chill'] } },
  { id:'outside', title:'Out in the open', sub:'Walks, rides and fresh air', art:'sunrise hike', patch:{ tags:['outdoors'] } },
];

function dayHeading(iso) {
  const label = dayLabel(iso);
  return label === 'Today' ? 'Today and tonight' : label;
}

// Says where distances are measured from, or offers a way to set it.
function NearBar({ near, wanted, onLocate }) {
  const picker = html`<label class="near-pick"><span class="sr-only">Measure distance from a neighbourhood</span>
    <select class="input input-sm" value=${near.source==='hood'?near.label:''} onChange=${e => e.target.value && measureFrom(e.target.value)}><option value="">Or from a neighbourhood…</option>${Object.keys(NEIGHBOURHOODS).map(h => html`<option value=${h}>From ${h}</option>`)}</select></label>`;
  if (near.origin) return html`<div class="near-bar" role="status"><p><${Icon} name="locate" size=${16}/><span>Straight-line distances from <b>${near.label}</b>.${near.source==='device' ? ' City Atlas does not save or send your location. Map tiles for the area on screen come from OpenStreetMap.' : ''}</span></p><button type="button" class="link-btn" onClick=${forgetLocation}>Stop</button></div>`;
  if (!wanted) return null;
  return html`<div class="near-bar" role="status"><p><${Icon} name="locate" size=${16}/><span>${near.status==='asking' ? 'Waiting for your browser…' : NEAR_MESSAGES[near.status] || 'To sort by distance, share your location or choose a starting point.'}</span></p>
    <div class="near-actions"><button type="button" class="btn btn-secondary btn-sm" disabled=${near.status==='asking'} onClick=${onLocate}>Use my location</button>${picker}</div></div>`;
}

export function ExplorePage() {
  const s = useStore();
  const near = useNear();
  const day = useDaypart();
  const [tasting, setTasting] = useState(false);
  const [filters, setF] = useState(() => remembered || emptyFilters());
  const [inView, setInView] = useState(null);
  const [activeId, setActive] = useState(null);
  const [popupId, setPopup] = useState(null);
  const [focus, setFocus] = useState(() => NEIGHBOURHOODS[filters.hood] ? { ...NEIGHBOURHOODS[filters.hood], zoom:14 } : null);
  const [tall, setTall] = useState(false);
  const [showAll, setAll] = useState(rememberedAll);
  const setShowAll = v => { rememberedAll = v; setAll(v); };
  const listRef = useRef(null);
  const compact = useMedia('(max-width: 1159.98px)');

  const update = patch => setF(prev => { const next = { ...prev, ...patch }; remembered = next; return next; });
  const base = useMemo(() => upcoming(publicEvents(s)), [s.created]);
  const results = useMemo(() => applyFilters(base, filters, near.origin), [base, filters, near.origin]);
  const visible = inView ? results.filter(inView) : results;
  const filtering = describeFilters(filters).length > 0 || !!inView;
  const askedNear = parseQuery(filters.q).near;
  const wantsNear = filters.sort === 'nearest' || !!askedNear;
  const byDistance = wantsNear && !!near.origin && filters.sort !== 'popular';
  const grouped = filters.sort !== 'popular' && !byDistance; // list is in date order
  const count = patch => applyFilters(base, { ...emptyFilters(), ...patch }).length;
  const shown = compact && !showAll ? visible.slice(0, 6) : visible;
  const popup = results.find(e => e.id === popupId);

  const cityView = () => { setInView(null); setFocus({ ...CITY_VIEW }); };
  const clear = () => { update(emptyFilters()); cityView(); };
  // One handler for pills, summary chips and the refine panel. A new area moves the map.
  const change = next => {
    if (next.hood !== filters.hood || next.zone !== filters.zone) {
      setInView(null);
      setFocus(NEIGHBOURHOODS[next.hood] ? { ...NEIGHBOURHOODS[next.hood], zoom:14 } : { ...CITY_VIEW });
    }
    update(next); setPopup(null);
  };
  const jumpToResults = () => setTimeout(() => document.getElementById('results')?.scrollIntoView({ block:'start', behavior:smooth() }), 60); // after the re-render

  const useLocation = async () => {
    const r = await locate();
    if (r.status === 'on') setFocus({ ...r.origin, zoom:13 }); else toast(NEAR_MESSAGES[r.status]);
  };
  const toggleNear = () => {
    if (filters.sort === 'nearest') return update({ sort:'soonest' });
    update({ sort:'nearest' });
    if (!near.origin) useLocation(); // asked only because the person tapped "Near me"
  };
  const sortBy = sort => {
    // Choosing another order overrides a typed "near me".
    const q = sort === 'nearest' ? filters.q : filters.q.replace(/\b(near ?by|near me|close to me|around me)\b/gi, '').replace(/\s+/g, ' ').trim();
    update({ sort, q });
    if (sort === 'nearest' && !near.origin) useLocation();
  };

  const select = id => {
    setActive(id); setPopup(id);
    const list = listRef.current, row = document.getElementById('row-'+id);
    if (!compact && list && row) list.scrollTo({ top:row.offsetTop - 44, behavior:smooth() }); // scrolls the list, never the page
  };
  const pickHood = h => { update({ hood:h, zone:'any' }); setInView(null); setFocus(h === 'any' ? { ...CITY_VIEW } : { ...NEIGHBOURHOODS[h], zoom:14 }); };
  const useIdea = idea => { update({ ...emptyFilters(), ...idea.patch }); cityView(); setShowAll(false); jumpToResults(); };

  const heading = `${visible.length} thing${visible.length===1?'':'s'} to do${isTonight(filters)?' tonight':''}${inView?' in this map area':''}`;

  let lastDay = null;
  const rows = shown.flatMap(e => {
    const row = html`<div id=${'row-'+e.id} key=${e.id}><${EventCard} event=${e} variant="row" active=${e.id===activeId} onHover=${() => setActive(e.id)} distance=${distanceLabel(near.origin, e)} note=${filters.sort==='popular' ? `${e.going} going · sample figure` : null}/></div>`;
    if (!grouped || e.date === lastDay) return [row];
    lastDay = e.date;
    return [html`<h3 class="day-head" key=${'day-'+e.date}>${dayHeading(e.date)}</h3>`, row];
  });
  // First visit only: an offer inside the list, never over it.
  if (!filtering && rows.length > 2 && needsTaste(s)) {
    let seen = 0;
    const at = rows.findIndex(r => r.props?.id?.startsWith('row-') && ++seen === 2);
    if (at > -1) rows.splice(at + 1, 0, html`<aside class="taste-invite" key="taste-invite" aria-label="Tune For You"><div><b>Make For You yours</b><span>Two quick steps. No account needed.</span></div>
      <button type="button" class="btn btn-primary btn-sm" onClick=${() => setTasting(true)}>Choose</button><button type="button" class="btn btn-ghost btn-sm" onClick=${skipTaste}>Skip</button></aside>`);
  }

  return html`<div class="page page-explore">
    ${!filtering && html`<${PlanTeaser}/>`}
    <header class="hero hero-explore"><div class="hero-title"><div><h1>${day.ask}</h1><p>Search events, places and moods in ${CITY.name}.</p></div>
        <span class="sky-window" aria-hidden="true"><img src=${skyArt(day.part)} alt=""/></span></div>
      <div class="search-wrap">
        <div class="search-row">
          <div class="search"><${Icon} name="search"/><input type="search" enterkeyhint="search" aria-label="Search events" placeholder="Try “chill things tonight”" value=${filters.q} onInput=${e => update({q:e.target.value})} onKeyDown=${e => { if (e.key === 'Enter') { e.target.blur(); jumpToResults(); } }}/>
            ${filters.q && html`<button type="button" class="icon-btn search-clear" aria-label="Clear search" onClick=${() => update({q:''})}><${Icon} name="close" size=${18}/></button>`}</div>
        </div>
        ${!filters.q && html`<div class="search-tries" role="group" aria-label="Example searches"><span>Try</span>${TRIES.map(t => html`<button type="button" class="try" onMouseDown=${e => e.preventDefault()} onClick=${() => { update({ q:t }); document.activeElement?.blur(); jumpToResults(); }}>${t}</button>`)}</div>`}
      </div>
    </header>

    <${MapKey} filters=${filters} events=${inView ? base.filter(inView) : base} cityEvents=${base} onChange=${change}/>
    <${FilterBar} filters=${filters} events=${inView ? base.filter(inView) : base} cityEvents=${base} onChange=${change}
      trailing=${html`<${Chip} icon="locate" on=${wantsNear} onClick=${askedNear ? () => near.origin || useLocation() : toggleNear}>Near me<//>`}/>

    ${filters.q.trim().length > 2 && searchPlaces(filters.q).length > 0 && html`<p class="also-places"><a href=${'#/places?q=' + encodeURIComponent(filters.q.trim())}>${searchPlaces(filters.q).length} places also match “${filters.q.trim()}”. See them</a></p>`}
    <div id="results" class="results-block">
      <${ActiveFilters} filters=${filters} onChange=${change} onClear=${clear} extra=${inView ? [{ id:'map', label:'Map area', remove:cityView }] : []}/>
      <div class="explore-split">
        <div class=${`map-panel ${tall?'is-tall':''}`}>
          <${EventMap} events=${results} activeId=${activeId} onSelect=${select} onBounds=${fn => setInView(() => fn)} focus=${focus} me=${near.source==='device' ? near.origin : null}/>
          <label class="area-pill"><${Icon} name="pin" size=${15}/><span class="sr-only">Neighbourhood</span>
            <select value=${filters.hood} onChange=${e => pickHood(e.target.value)}><option value="any">All of ${CITY.name}</option>${Object.keys(NEIGHBOURHOODS).map(h => html`<option value=${h}>Near ${h}</option>`)}</select></label>
          <button type="button" class="map-btn map-size" aria-pressed=${tall} onClick=${() => setTall(!tall)}><${Icon} name=${tall?'shrink':'expand'} size=${16}/>${tall?'Smaller map':'Bigger map'}</button>
          ${popup && html`<div class="map-popup"><a href=${'#/event/'+popup.id}><img src=${eventImage(popup)} alt=""/><span><b>${popup.title}</b><small>${whenLabel(popup)} · ${popup.neighbourhood}</small><em>${priceLabel(popup)} · View details</em></span></a>
            <button type="button" class="icon-btn" aria-label="Close map preview" onClick=${() => { setPopup(null); setActive(null); }}><${Icon} name="close" size=${16}/></button></div>`}
        </div>
        <section class="results-panel" aria-label="Results">
          <header class="results-head"><b aria-live="polite">${heading}</b>
            <select class="input input-sm" aria-label="Sort by" value=${byDistance || filters.sort === 'nearest' ? 'nearest' : filters.sort} onChange=${e => sortBy(e.target.value)}><option value="soonest">Soonest</option><option value="nearest">Nearest</option><option value="popular">Most going (sample)</option></select></header>
          <${NearBar} near=${near} wanted=${wantsNear} onLocate=${useLocation}/>
          <div class="results-list" ref=${listRef}>
            ${rows}
            ${shown.length < visible.length && html`<button type="button" class="btn btn-secondary btn-block" onClick=${() => setShowAll(true)}>Show all ${visible.length}</button>`}
            ${!visible.length && (results.length
              ? html`<${EmptyState} icon="map" title="Quiet corner of the map right now" text="Try zooming out or checking another day." action=${`Show all of ${CITY.name}`} onClick=${cityView}/>`
              : html`<${Relax} filters=${filters} events=${base} onChange=${change} onClear=${clear}/>`)}
          </div>
        </section>
      </div>
    </div>

    ${!filtering && html`
      <section class="ideas"><header class="section-head"><div><h2>Where to start</h2><p>Tap one and the map and list follow.</p></div></header>
        <${RailTrack} label="Where to start">${IDEAS.map(i => ({ ...i, n:count(i.patch) })).filter(i => i.n > 0).map(i => html`<button type="button" class="idea" key=${i.id} onClick=${() => useIdea(i)}>
          <img src=${artFor({ id:'idea-'+i.id, title:i.art, categories:[] })} alt="" loading="lazy"/>
          <span><b>${i.title}</b><small>${i.sub}</small><em>${i.n} listed</em></span></button>`)}<//>
      </section>
      ${CATEGORIES.map(c => html`<${Rail} key=${c} title=${c} events=${base.filter(e => e.categories.includes(c))} more=${'#/collection/'+encodeURIComponent(c)} cardProps=${e => ({ distance:distanceLabel(near.origin, e) })}/>`)}`}
    ${tasting && html`<${TasteSheet} events=${base} onClose=${() => setTasting(false)}/>`}
  </div>`;
}
