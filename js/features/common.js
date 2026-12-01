// Pieces shared by the plan finder, outings and the weekend shortlist.
import { html, useState } from '../lib.js';
import { SAMPLE_EVENTS } from '../data.js';
import { PLACES } from '../places-data.js';
import { publicEvents } from '../store.js';
import { Icon, eventImage, toast } from '../ui.js';
import { TYPES } from '../pages/places.js';
import { artFor } from '../art.js';
import { eventWhen, eventPrice, shareText, whatsAppUrl, canMakeDay, outingLink, suggestOuting, notStarted } from './logic.js';

const SAMPLE_IDS = new Set(SAMPLE_EVENTS.map(e => e.id));
export const isSample = e => SAMPLE_IDS.has(e.id);
// Events made in this browser exist nowhere else, so a link cannot carry them to another person.
export const travels = e => isSample(e);
export const visibleEvents = s => publicEvents(s);

const ONE = { restaurant:'Restaurant', cafe:'Café', bar:'Bar', nightclub:'Club', live_music_venue:'Live music venue', museum:'Museum', gallery:'Gallery', event_space:'Event space',
  cultural_centre:'Cultural centre', theatre:'Theatre', cinema:'Cinema', market:'Market', park_outdoor:'Park or outdoor spot', workshop_studio:'Workshop or studio', wellness:'Wellness spot', family_attraction:'Family attraction' };
export const placeKind = p => ONE[p.type] || TYPES[p.type] || p.type.replace(/_/g, ' ');
export const placeImage = p => artFor({ id:'place-' + p.id, title:`${p.name} ${placeKind(p)}`, categories:p.categories });

export const EventLabel = ({ event }) => html`<span class="ft-label ft-label-sample">${isSample(event) ? 'Sample event, invented' : 'Demo listing'}</span>`;
export const PlaceLabel = () => html`<span class="ft-label ft-label-real">Real place, not checked</span>`;

export function DayLink({ event, now, cls = 'btn btn-secondary' }) {
  if (!canMakeDay(event, PLACES, now)) return null;
  return html`<a class=${cls} href=${outingLink(event.id, suggestOuting(event, PLACES))}><${Icon} name="compass" size=${17}/>Make a day of it</a>`;
}

export function PickEvent({ event:e, now, reason, miss, tags, lead = false, day = true }) {
  return html`<article class=${`ft-pick ${lead ? 'ft-pick-lead' : ''} ${miss ? 'ft-pick-miss' : ''}`}>
    <a class="ft-pick-art" href=${'#/event/' + e.id} tabindex="-1" aria-hidden="true"><img src=${eventImage(e)} alt="" loading="lazy"/></a>
    <div class="ft-pick-body">
      <${EventLabel} event=${e}/>
      <h3><a href=${'#/event/' + e.id}>${e.title}</a></h3>
      <p class="ft-facts"><b>${eventWhen(e, now)}</b><span>${e.neighbourhood}</span><span>${eventPrice(e)}</span></p>
      ${tags?.length > 0 && html`<ul class="ft-qualities" aria-label="Why it is on the list">${tags.map(t => html`<li>${t}</li>`)}</ul>`}
      ${reason && html`<p class="ft-why"><span class="sr-only">Why this: </span>${reason}</p>`}
      ${miss && html`<p class="ft-miss"><${Icon} name="info" size=${16}/><span>${miss}</span></p>`}
      <div class="ft-actions"><a class="btn btn-primary" href=${'#/event/' + e.id}>View event</a>${day && html`<${DayLink} event=${e} now=${now}/>`}</div>
    </div>
  </article>`;
}

export function PickPlace({ place:p }) {
  return html`<article class="ft-place">
    <img src=${placeImage(p)} alt="" loading="lazy"/>
    <div><${PlaceLabel}/>
      <h3><a href=${'#/place/' + p.id}>${p.name}</a></h3>
      <p class="ft-facts"><span>${placeKind(p)}</span><span>${p.neighbourhood || 'Area to be confirmed'}</span></p>
    </div>
  </article>`;
}

// Share a list: the system share sheet where there is one, WhatsApp (opened only on tap), or copy.
export function ShareBar({ title, heading, hash, events = [], places = [], now, label = 'Send this to someone' }) {
  const [manual, setManual] = useState(false);
  const url = location.origin + location.pathname + hash;
  const text = shareText(heading, events, places, now, isSample);
  const native = async () => { try { await navigator.share({ title, text, url }); } catch (err) { if (err?.name !== 'AbortError') setManual(true); } };
  const copy = async () => { try { await navigator.clipboard.writeText(url); setManual(false); toast('Link copied'); } catch { setManual(true); } };
  return html`<section class="ft-share" aria-label="Share">
    <h2>${label}</h2>
    <div class="ft-actions">
      ${typeof navigator.share === 'function' && html`<button type="button" class="btn btn-accent" onClick=${native}><${Icon} name="share" size=${17}/>Share</button>`}
      <a class="btn btn-secondary" href=${whatsAppUrl(text, url)} target="_blank" rel="noopener noreferrer">WhatsApp<${Icon} name="external" size=${15}/><span class="sr-only"> (opens WhatsApp in a new tab)</span></a>
      <button type="button" class="btn btn-secondary" onClick=${copy}>Copy link</button>
    </div>
    ${manual && html`<label class="field"><span class="field-label">Copying was blocked. Select this link and copy it.</span><input class="input" readonly value=${url} onFocus=${e => e.target.select()}/></label>`}
    <p class="ft-small">The link holds only the city and the ids of what is listed. Your answers and anything about you stay here.</p>
  </section>`;
}

export const SAMPLE_DATES_NOTE = 'Sample event dates are counted from the day you open the demo, so they can differ from what the sender saw.';

// A list rebuilt from a link.
export function SharedList({ title, list, now, own, ownLabel }) {
  if (list.wrongCity) return html`<div class="page ft-page"><div class="ft-blankstate"><h1>This link is for another city</h1><p>This copy of City Atlas cannot open it.</p><a class="btn btn-primary" href=${own}>${ownLabel}</a></div></div>`;
  const upcomingOnes = list.events;
  return html`<div class="page ft-page">
    <header class="ft-head"><h1>${title}</h1><p>Opened from a shared link. ${SAMPLE_DATES_NOTE}</p></header>
    ${list.missing > 0 && html`<p class="notice" role="status">${list.missing} ${list.missing === 1 ? 'item in this link is' : 'items in this link are'} not available here, so ${list.missing === 1 ? 'it is' : 'they are'} left out.</p>`}
    ${!upcomingOnes.length && !list.places.length && html`<div class="ft-blankstate"><h2>Nothing in this link can be shown</h2><p>It may be incomplete, or its listings are no longer here.</p></div>`}
    ${upcomingOnes.length > 0 && html`<section class="ft-section"><h2>Events</h2><p class="ft-small">Invented for this demo. You cannot attend them.</p><div class="ft-picks">${upcomingOnes.map(e => html`<${PickEvent} key=${e.id} event=${e} now=${now} miss=${notStarted(e, now) ? null : 'This one has already started or passed.'}/>`)}</div></section>`}
    ${list.places.length > 0 && html`<section class="ft-section"><h2>Places</h2><p class="ft-small">Real places from desk research. Nobody has checked them in person; opening times and prices are not known.</p><div class="ft-places">${list.places.map(p => html`<${PickPlace} key=${p.id} place=${p}/>`)}</div></section>`}
    <a class="btn btn-primary" href=${own}>${ownLabel}</a>
  </div>`;
}
