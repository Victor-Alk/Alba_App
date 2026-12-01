import { html, useState } from '../lib.js';
import { useStore, publicEvents, upcoming, getEvent } from '../store.js';
import { isoDate, CATEGORIES } from '../data.js';
import { greeting, momentLabel } from '../format.js';
import { Rail, Chip, EventCard, EmptyState, PageHeader } from '../ui.js';

const QUICK = [
  ['Today', e => e.date === isoDate(new Date())], ['Outdoors', e => e.categories.includes('Outdoors')],
  ['Chill', e => e.moods.some(m => ['Chill','Relaxed'].includes(m))], ['Free', e => e.price === 0],
  ['Nightlife', e => e.categories.includes('Nightlife')], ['Date night', e => e.moods.includes('Intimate')],
];
const MORE = [
  ['Solo-friendly', e => e.audiences.includes('solo')], ['Family', e => e.audiences.includes('family')],
  ['Muslim-friendly', e => e.audiences.includes('muslim')], ['Pet-friendly', e => e.audiences.includes('pet')],
  ['Workshops', e => e.categories.includes('Workshops')], ['Wellness', e => e.categories.includes('Wellness')],
];

export function ForYouPage() {
  const s = useStore();
  const [on, setOn] = useState([]); const [more, setMore] = useState(false);
  const base = upcoming(publicEvents(s));
  const all = [...QUICK, ...MORE];
  const match = base.filter(e => on.every(l => all.find(a => a[0]===l)[1](e)));
  // Transparent scoring: your moods and categories, plus what you saved or booked.
  const mine = [...s.saved, ...Object.keys(s.rsvps)].map(id => getEvent(id, s)).filter(Boolean);
  const likedC = new Set([...s.prefs.categories, ...mine.flatMap(e => e.categories)]);
  const likedM = new Set([...s.prefs.moods, ...mine.flatMap(e => e.moods)]);
  const score = e => e.categories.filter(c => likedC.has(c)).length*3 + e.moods.filter(m => likedM.has(m)).length*2 + e.popularity/100;
  const fresh = base.filter(e => !mine.includes(e) && (!s.prefs.freeOnly || e.price === 0));
  const picks = [...fresh].sort((a,b) => score(b)-score(a)).slice(0,6);
  const different = [...fresh].filter(e => !picks.includes(e)).sort((a,b) => score(a)-score(b) || b.popularity-a.popularity).slice(0,6);
  const now = base.filter(e => e.date === isoDate(new Date()));
  const flip = l => setOn(on.includes(l) ? on.filter(x => x!==l) : [...on,l]);
  return html`<div class="page">
    <header class="hero hero-foryou"><span class="eyebrow">${momentLabel()}</span>
      <h1>Find something worth showing up for</h1><p>${greeting()}${s.user ? ', '+s.user.name.split(' ')[0] : ''}. Not the usual places.</p>
      <div class="chip-row wrap">${(more?all:QUICK).map(([l]) => html`<${Chip} on=${on.includes(l)} onClick=${() => flip(l)}>${l}<//>`)}
        <${Chip} onClick=${() => setMore(!more)}>${more?'Fewer moods':'+ More moods'}<//>
        ${on.length>0 && html`<button type="button" class="link-btn" onClick=${() => setOn([])}>Clear all</button>`}</div>
    </header>
    ${on.length ? html`<section class="rail"><header class="section-head"><div><h2>${on.join(' · ')}</h2><p>${match.length} to choose from</p></div></header>
        ${match.length ? html`<div class="card-grid">${match.map(e => html`<${EventCard} key=${e.id} event=${e}/>`)}</div>`
          : html`<${EmptyState} title="Nothing matches that combo right now" text="Try loosening a filter or two." action="Clear all" onClick=${() => setOn([])}/>`}</section>`
      : html`
      <${Rail} title="City Atlas in Nairobi" sub=${now.length?'today':'coming up soon'} events=${now.length?now:base.slice(0,6)}/>
      <${Rail} title="Suggested for you" sub=${likedC.size||likedM.size?'Based on your moods and what you save':'Popular picks. Set your moods to make these yours.'} events=${picks}/>
      ${s.prefs.openToNew && html`<${Rail} title="Something different" sub="Outside your usual, worth a look" events=${different}/>`}
      ${!s.user && html`<aside class="cta-band"><div><h2>Make it yours</h2><p>Tell us the moods you like and the feed follows.</p></div><a class="btn btn-accent" href="#/account/preferences">Choose moods</a></aside>`}`}
  </div>`;
}

export function CollectionPage({ name }) {
  const s = useStore();
  const list = upcoming(publicEvents(s)).filter(e => e.categories.includes(name));
  return html`<div class="page"><${PageHeader} title=${name} sub=${`${list.length} coming up`} backTo="/"/>
    ${list.length ? html`<div class="card-grid">${list.map(e => html`<${EventCard} key=${e.id} event=${e}/>`)}</div>` : html`<${EmptyState} title="Nothing here yet" text="Check back soon." action="Back to Explore" href="#/"/>`}</div>`;
}
