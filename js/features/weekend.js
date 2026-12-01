// The Weekend Shortlist: small, time-aware, assembled by rules. Daytime leads.
import { html } from '../lib.js';
import { useStore } from '../store.js';
import { PLACES } from '../places-data.js';
import { parseDate } from '../format.js';
import { CITY, cityNow } from './config.js';
import * as L from './logic.js';
import { PickEvent, PickPlace, ShareBar, SharedList, visibleEvents, travels } from './common.js';

const longDay = iso => parseDate(iso).toLocaleDateString('en-GB', { weekday:'long', day:'numeric', month:'long' });
export const datesText = days => days.map(longDay).join(' and ');

export function WeekendPage({ query = {} }) {
  const s = useStore(), now = cityNow();
  if (L.isListQuery(query)) return html`<${SharedList} title="A shortlist someone sent you" list=${L.readList(query, visibleEvents(s), PLACES)} now=${now} own="#/weekend" ownLabel="See this weekend’s shortlist"/>`;
  const w = L.weekendShortlist(visibleEvents(s), PLACES, now);
  const shown = [...w.daylight, ...w.after], sendable = shown.filter(travels);
  const byDay = list => w.days.map(d => [d, list.filter(e => e.date === d)]).filter(([, l]) => l.length);
  const events = list => byDay(list).map(([d, l]) => html`<div key=${d} class="ft-day"><h3 class="ft-dayname">${longDay(d)}</h3>
    <div class="ft-picks">${l.map(e => html`<${PickEvent} key=${e.id} event=${e} now=${now} tags=${L.qualities(e).filter(q => q !== 'Daytime')}/>`)}</div></div>`);
  return html`<div class="page ft-page">
    <header class="ft-head"><h1>The weekend shortlist</h1>
      <p>${CITY.name}, ${datesText(w.days)}.${w.rolled ? ' Nothing is left this weekend, so this is the next one.' : ''}</p></header>
    <p class="notice">Automatically assembled demo picks, not an editor’s choice. A rule puts daytime first and looks for culture, outdoors, kid-friendly and free. Events are invented samples; places are real but not checked.</p>

    <section class="ft-section"><h2>In daylight</h2>
      ${w.daylight.length ? events(w.daylight) : html`<p>No daytime sample events are listed for these days.</p>`}
      ${w.total < 4 && html`<p class="ft-small">The list is short because only ${w.total} sample ${w.total === 1 ? 'event falls' : 'events fall'} on these days. We have not padded it with other dates.</p>`}</section>

    ${w.places.length > 0 && html`<section class="ft-section"><h2>Places for the daytime</h2>
      <p class="ft-small">Real places from desk research, rotated each weekend. This does not mean they are open then, or free to enter: check both.</p>
      <div class="ft-places">${w.places.map(p => html`<${PickPlace} key=${p.id} place=${p}/>`)}</div></section>`}

    ${w.after.length > 0 && html`<section class="ft-section ft-dark"><h2>After dark</h2>${events(w.after)}</section>`}

    ${(sendable.length > 0 || w.places.length > 0) && html`<${ShareBar} label="Send the shortlist" title="The weekend shortlist" heading=${`Ideas for ${datesText(w.days)}:`}
      hash=${L.listLink('weekend', sendable.map(e => e.id), w.places.map(p => p.id))} events=${sendable} places=${w.places} now=${now}/>`}
    <p><a class="btn btn-secondary" href="#/plan">Not quite it? Find a plan</a></p>
  </div>`;
}
