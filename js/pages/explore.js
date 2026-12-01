import { html, useState, useMemo } from '../lib.js';
import { useStore, publicEvents, upcoming } from '../store.js';
import { VIBE_INTENTS, CATEGORIES, AUDIENCES, MOODS, ZONES, NEIGHBOURHOODS } from '../data.js';
import { emptyFilters, applyFilters, activeCount } from '../filters.js';
import { Icon, Chip, Sheet, EventCard, Rail, EmptyState } from '../ui.js';
import { EventMap } from '../map.js';

const toggle = (list, v) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];
let remembered = null; // keeps filters when returning from an event

function FilterSheet({ filters, base, onApply, onClose }) {
  const [d, setD] = useState(filters);
  const set = patch => setD({ ...d, ...patch });
  const count = applyFilters(base, d).length;
  const Group = ({title, children}) => html`<fieldset class="filter-group"><legend>${title}</legend><div class="chip-row wrap">${children}</div></fieldset>`;
  return html`<${Sheet} title="How are you feeling?" onClose=${onClose} footer=${html`
      <button type="button" class="btn btn-ghost" onClick=${() => setD({ ...emptyFilters(), q:d.q, sort:d.sort })}>Clear all</button>
      <button type="button" class="btn btn-primary" onClick=${() => onApply(d)}>See ${count} event${count===1?'':'s'}</button>`}>
    ${Group({title:'When', children:[['any','Any'],['today','Today'],['tomorrow','Tomorrow'],['weekend','This weekend'],['week','Next 7 days']].map(([v,l]) => html`<${Chip} on=${d.when===v} onClick=${() => set({when:v})}>${l}<//>`)})}
    <label class="field"><span class="field-label">Or pick a date</span><input type="date" class="input" value=${/^\d{4}-/.test(d.when)?d.when:''} onInput=${e => set({when:e.target.value||'any'})}/></label>
    ${Group({title:'Time of day', children:[['morning','Morning'],['afternoon','Afternoon'],['evening','Evening'],['late','Late night']].map(([v,l]) => html`<${Chip} on=${d.times.includes(v)} onClick=${() => set({times:toggle(d.times,v)})}>${l}<//>`)})}
    ${Group({title:'Who’s coming', children:AUDIENCES.map(a => html`<${Chip} on=${d.audiences.includes(a.id)} onClick=${() => set({audiences:toggle(d.audiences,a.id)})}>${a.label}<//>`)})}
    ${Group({title:'Mood', children:MOODS.map(m => html`<${Chip} on=${d.moods.includes(m)} onClick=${() => set({moods:toggle(d.moods,m)})}>${m}<//>`)})}
    ${Group({title:'Kind of thing', children:CATEGORIES.map(c => html`<${Chip} on=${d.categories.includes(c)} onClick=${() => set({categories:toggle(d.categories,c)})}>${c}<//>`)})}
    ${Group({title:'Price', children:[['any','Any'],['free','Free'],['paid','Paid'],['donation','Donation']].map(([v,l]) => html`<${Chip} on=${d.price===v} onClick=${() => set({price:v})}>${l}<//>`)})}
    ${d.price==='paid' && html`<label class="field"><span class="field-label">Up to KES ${d.maxPrice.toLocaleString()}</span><input type="range" class="range" min="500" max="6000" step="250" value=${d.maxPrice} onInput=${e => set({maxPrice:+e.target.value})}/></label>`}
    ${Group({title:'Area', children:[{id:'any',label:'Anywhere'},...ZONES].map(z => html`<${Chip} on=${d.zone===z.id} onClick=${() => set({zone:z.id, hood:'any'})}>${z.label}<//>`)})}
  <//>`;
}

export function ExplorePage() {
  const s = useStore();
  const [filters, setF] = useState(remembered || emptyFilters());
  const [sheet, setSheet] = useState(false);
  const [inView, setInView] = useState(null);
  const [activeId, setActive] = useState(null);
  const [focus, setFocus] = useState(null);
  const update = patch => { const next = { ...filters, ...patch }; remembered = next; setF(next); };
  const base = useMemo(() => upcoming(publicEvents(s)), [s.created]);
  const results = useMemo(() => applyFilters(base, filters), [base, filters]);
  const visible = inView ? results.filter(inView) : results;
  const n = activeCount(filters);
  const filtering = n > 0 || filters.q || filters.intent || inView;
  const clear = () => { update(emptyFilters()); setInView(null); setFocus({lat:-1.2735,lng:36.8,zoom:12}); };
  const select = id => { setActive(id); document.getElementById('row-'+id)?.scrollIntoView({ block:'nearest', behavior:'smooth' }); };
  const pickHood = h => { update({ hood:h, zone:'any' }); setInView(null); setFocus(h==='any' ? {lat:-1.2735,lng:36.8,zoom:12} : {...NEIGHBOURHOODS[h], zoom:14}); };
  const active = visible.find(e => e.id === activeId);

  return html`<div class="page page-explore">
    <header class="hero"><h1>What are you feeling like?</h1><p>Search events, places and moods. It’s all here.</p>
      <div class="search-row">
        <label class="search"><${Icon} name="search"/><input type="search" aria-label="Search events" placeholder="Try “chill things tonight”" value=${filters.q} onInput=${e => update({q:e.target.value})}/></label>
        <button type="button" class="btn-filter" aria-label="Filters and sort" onClick=${() => setSheet(true)}><${Icon} name="sliders"/>${n>0 && html`<span class="count-dot">${n}</span>`}</button>
      </div>
      <div class="chip-row">
        <${Chip} on=${!filters.intent} onClick=${() => update({intent:null})}>All<//>
        ${VIBE_INTENTS.map(v => html`<${Chip} icon=${v.icon} on=${filters.intent===v.id} onClick=${() => update({intent: filters.intent===v.id?null:v.id})}>${v.label}<//>`)}
      </div>
    </header>

    <div class="explore-split">
      <div class="map-panel">
        <${EventMap} events=${results} activeId=${activeId} onSelect=${select} onBounds=${fn => setInView(() => fn)} focus=${focus}/>
        <label class="area-pill"><${Icon} name="pin" size=${15}/><span class="sr-only">Neighbourhood</span>
          <select value=${filters.hood} onChange=${e => pickHood(e.target.value)}><option value="any">All of Nairobi</option>${Object.keys(NEIGHBOURHOODS).map(h => html`<option value=${h}>Near ${h}</option>`)}</select></label>
        ${active && html`<a class="map-popup" href=${'#/event/'+active.id}><b>${active.title}</b><span>${active.neighbourhood} · View</span></a>`}
      </div>
      <div class="results-panel">
        <header class="results-head"><b>${visible.length} thing${visible.length===1?'':'s'} to do${inView?' in this map area':''}</b>
          <select class="input input-sm" aria-label="Sort" value=${filters.sort} onChange=${e => update({sort:e.target.value})}><option value="soonest">Soonest</option><option value="popular">Popular</option></select></header>
        ${filtering && html`<button type="button" class="link-btn" onClick=${clear}>Clear all filters</button>`}
        <div class="results-list">
          ${visible.map(e => html`<div id=${'row-'+e.id} key=${e.id}><${EventCard} event=${e} variant="row" active=${e.id===activeId} onHover=${() => setActive(e.id)}/></div>`)}
          ${!visible.length && html`<${EmptyState} title="Nothing matches that combo right now" text="Try loosening a filter or two, or zoom out on the map." action="Clear all filters" onClick=${clear}/>`}
        </div>
      </div>
    </div>

    ${!filtering && CATEGORIES.map(c => html`<${Rail} key=${c} title=${c} events=${base.filter(e => e.categories.includes(c))} more=${'#/collection/'+encodeURIComponent(c)}/>`)}
    ${sheet && html`<${FilterSheet} filters=${filters} base=${base} onClose=${() => setSheet(false)} onApply=${d => { update(d); setSheet(false); if (d.zone!=='any') setInView(null); }}/>`}
  </div>`;
}
export function showCategory(c) { remembered = { ...emptyFilters(), categories:[c] }; }
