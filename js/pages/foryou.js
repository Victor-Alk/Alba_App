import { html, useState } from '../lib.js';
import { useStore, setState, publicEvents, upcoming, getEvent } from '../store.js';
import { isoDate } from '../data.js';
import { timeOfDay } from '../format.js';
import { skyArt } from '../art.js';
import { useDaypart } from '../daypart.js';
import { MapKey } from '../mapkey.js';
import { TasteSheet, needsTaste, skipTaste } from '../taste.js';
import { emptyFilters, applyFilters, describeFilters, summarise } from '../filters.js';
import { FilterBar, ActiveFilters, Relax } from '../filterbar.js';
import { isFreeRsvp } from '../payment.js';
import { recommend, buildHistory, MIN_GROUP } from '../recommend.js';
import { useNear, distanceLabel } from '../near.js';
import { Icon, Rail, EventCard, EmptyState, PageHeader, toast } from '../ui.js';
import { showCategory } from './explore.js';
import { go } from '../router.js';
import { PlanTeaser } from '../features/plan.js';

let remembered = null; // keeps your filters when you come back from an event

// The first row follows the clock (spec: "time-aware headline").
function momentRow(base, now = new Date()) {
  const today = isoDate(now), day = now.getDay(), hour = now.getHours();
  const todays = base.filter(e => e.date === today);
  if (hour >= 17) {
    const tonight = todays.filter(e => ['evening','late'].includes(timeOfDay(e.time)));
    if (tonight.length) return { title:'City Atlas tonight', sub:`${tonight.length} listed for this evening`, events:tonight };
  } else if (day === 0 || day === 6) {
    const sunday = new Date(now); sunday.setDate(now.getDate() + (day === 6 ? 1 : 0));
    const weekend = base.filter(e => e.date === today || e.date === isoDate(sunday));
    if (weekend.length) return { title: day === 0 && hour < 12 ? 'City Atlas this Sunday morning' : 'City Atlas this weekend', sub:`${weekend.length} listed`, events:weekend };
  } else if (todays.length) return { title:'City Atlas today', sub:`${todays.length} listed for today`, events:todays };
  return { title:'Coming up next', sub:'Nothing more is listed for right now. Here is what follows.', events:base.slice(0, 8) };
}

// A For You section that explains itself when it has nothing to show.
function Section({ title, sub, badge, events, cardProps, empty }) {
  if (events.length) return html`<${Rail} title=${title} sub=${sub} badge=${badge} events=${events} cardProps=${cardProps}/>`;
  return html`<section class="rail"><header class="section-head"><div><h2>${title}</h2></div></header><div class="hint-box">${empty}</div></section>`;
}

export function ForYouPage() {
  const s = useStore();
  const near = useNear();
  const day = useDaypart();
  const [filters, setF] = useState(() => remembered || emptyFilters());
  const change = next => { remembered = next; setF(next); };
  const clear = () => change(emptyFilters());

  const all = upcoming(publicEvents(s));
  const base = s.prefs.freeOnly ? all.filter(isFreeRsvp) : all;
  const filtering = describeFilters(filters).length > 0;
  const fit = filtering ? applyFilters(base, filters) : base;

  const history = buildHistory(s, id => getEvent(id, s), isoDate(new Date()));
  const dismissed = s.dismissed || [];
  // Filters narrow what can be suggested; what you saved and attended still shapes the order.
  const picks = recommend({ events:fit, history, prefs:s.prefs, dismissed });
  const [picking, setPicking] = useState(false);
  const invite = needsTaste(s);

  const byId = new Map(all.map(e => [e.id, e]));
  const pickEvents = items => items.map(x => byId.get(x.id)).filter(Boolean);
  const reasons = new Map([...picks.forYou, ...picks.nudge].map(x => [x.id, x.reason]));
  const hide = e => {
    setState(st => ({ dismissed:[...(st.dismissed || []), e.id] }));
    toast('Hidden from your suggestions', { label:'Undo', onClick:() => setState(st => ({ dismissed:(st.dismissed || []).filter(x => x !== e.id) })) });
  };
  const place = e => ({ distance:distanceLabel(near.origin, e) });
  const explained = e => ({ ...place(e), reason:reasons.get(e.id), onDismiss:hide });
  const going = new Map(picks.going.map(x => [x.id, x.going]));
  const moment = momentRow(base);
  const summary = filtering ? summarise(filters) : '';
  const noneFit = filtering && !fit.length;
  const fits = `${fit.length} thing${fit.length===1?' fits':'s fit'}`;

  return html`<div class="page page-foryou">
    <header class=${`hero hero-foryou ${filtering ? 'is-filtered' : ''}`}>
      <img class="sky-art" src=${skyArt(day.part)} alt=""/>
      <h1 class=${filtering ? 'headline-filtered' : ''}>${filtering ? summary : `${day.greeting}${s.user ? `${day.part === 'night' ? '' : ','} ${s.user.name.split(' ')[0]}` : ''}`}</h1>
      <p aria-live="polite">${filtering ? `${fits}. Every section below follows your filters.` : 'Find something worth showing up for.'}</p>
      ${invite && !filtering && html`<div class="sky-actions"><button type="button" class="sky-btn" onClick=${() => setPicking(true)}><${Icon} name="sparkles" size=${16}/>Tune this to you</button>
        <button type="button" class="sky-skip" aria-label="Skip tuning For You" onClick=${skipTaste}>Skip</button></div>`}
    </header>

    <${MapKey} filters=${filters} events=${base} onChange=${change}/>
    <${FilterBar} filters=${filters} events=${base} onChange=${change}/>
    <${ActiveFilters} filters=${filters} onChange=${change} onClear=${clear}/>
    ${describeFilters(filters).length === 0 && html`<${PlanTeaser}/>`}

    ${noneFit ? html`<${Relax} filters=${filters} events=${base} onChange=${change} onClear=${clear}/>` : html`
      ${!filtering && html`<${Rail} title=${moment.title} sub=${moment.sub} events=${moment.events} cardProps=${place}/>`}

      <${Section} title="Suggested for you" sub="Based on what you picked, saved, planned and attended" events=${pickEvents(picks.forYou)} cardProps=${explained}
        empty=${picks.hasTaste
          ? html`<p>${filtering ? 'None of your usual kind fits these filters. The other sections may.' : 'Nothing new matches your taste right now. Save or try something below and this row picks it up.'}</p>`
          : html`<p>Nothing to go on yet. Save or RSVP to anything, or choose what you like. We will not guess before then.</p><button type="button" class="btn btn-secondary" onClick=${() => setPicking(true)}>Choose what you like</button>`}/>

      ${s.prefs.openToNew !== false
        ? html`<${Section} title="Something different" sub="A step outside your usual, with something familiar to hold on to" events=${pickEvents(picks.nudge)} cardProps=${explained}
            empty=${html`<p>${!picks.hasTaste ? 'First we need to know your usual. Then we can nudge you just past it.' : filtering ? 'No close-but-new matches within these filters.' : 'No close-but-new matches right now.'}</p>`}/>`
        : html`<p class="muted off-note">“Something different” is switched off. <a href="#/account/preferences">Turn it back on in preferences</a>.</p>`}

      <${Section} title="Where people are going" badge="Sample data" sub=${`Made-up demo numbers. With real data, a count shows only once ${MIN_GROUP} or more people are going.`}
        events=${pickEvents(picks.going)} cardProps=${e => ({ ...place(e), note:`${going.get(e.id)} going · sample` })}
        empty=${html`<p>${filtering ? 'No event that fits has enough people going to show a count.' : 'Not enough people on any one event to show a count.'}</p>`}/>

      ${filtering && html`<section><header class="section-head"><div><h2>Everything that fits (${fit.length})</h2><p>Soonest first, whether or not it matches your taste.</p></div></header>
        <div class="card-grid">${fit.map(e => html`<${EventCard} key=${e.id} event=${e} ...${place(e)}/>`)}</div></section>`}

      <details class="how"><summary><${Icon} name="info" size=${18}/>How these are picked</summary>
        <ul>
          <li><b>Suggested for you</b> compares categories and moods with your preferences, saves, plans and check-ins. Attending counts most. Cancelled plans are ignored.</li>
          <li><b>Something different</b> needs a category new to you, plus a mood or neighbourhood you already know.</li>
          <li><b>Where people are going</b> is a plain count. It is not personalised.</li>
          <li>No one pays to appear here. In this demo, your activity stays in this browser.</li>
        </ul>
        <div class="how-actions"><a class="btn btn-secondary btn-sm" href="#/account/preferences">Edit preferences</a>
          <button type="button" class="btn btn-ghost btn-sm" onClick=${() => setPicking(true)}>Pick what you like here</button>
          ${dismissed.length > 0 && html`<button type="button" class="btn btn-ghost btn-sm" onClick=${() => { setState({ dismissed:[] }); toast('Hidden suggestions are back'); }}>Show ${dismissed.length} hidden again</button>`}</div>
      </details>`}
    ${picking && html`<${TasteSheet} events=${all} onClose=${() => setPicking(false)}/>`}
  </div>`;
}

export function CollectionPage({ name }) {
  const s = useStore();
  const near = useNear();
  const list = upcoming(publicEvents(s)).filter(e => e.categories.includes(name));
  return html`<div class="page"><${PageHeader} title=${name} sub=${`${list.length} coming up`} backTo="/">
      ${list.length > 0 && html`<button type="button" class="btn btn-secondary" onClick=${() => { showCategory(name); go('/'); }}><${Icon} name="map" size=${17}/>See on the map and refine</button>`}<//>
    ${list.length ? html`<div class="card-grid">${list.map(e => html`<${EventCard} key=${e.id} event=${e} distance=${distanceLabel(near.origin, e)}/>`)}</div>` : html`<${EmptyState} title="Nothing here yet" text="Check back soon." action="Back to Explore" href="#/"/>`}</div>`;
}
