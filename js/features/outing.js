// "Make a day of it": one event with up to one real place before and one after.
import { html, useState, useEffect } from '../lib.js';
import { useStore } from '../store.js';
import { PLACES } from '../places-data.js';
import { Icon, eventImage } from '../ui.js';
import { cityNow } from './config.js';
import { distanceKm } from '../filters.js';
import * as L from './logic.js';
import { OutingMap } from './outing-map.js';
import { ShareBar, EventLabel, PlaceLabel, placeKind, placeImage, visibleEvents, travels, isSample, DayLink } from './common.js';

const byId = id => PLACES.find(p => p.id === id);

// For the event page. Renders nothing when there is no honest outing to offer.
export function MakeADayButton({ eventId, cls }) {
  const s = useStore();
  const e = visibleEvents(s).find(x => x.id === eventId);
  return e ? html`<${DayLink} event=${e} now=${cityNow()} cls=${cls}/>` : null;
}

const Gap = ({ from, to }) => html`<li class="ft-gap"><span>${L.straightLine(from, to)} in a straight line</span></li>`;

function PlaceStop({ slot, event, placeId, otherId, open, onOpen, onSet }) {
  const word = slot === 'before' ? 'Before' : 'After';
  const all = L.slotCandidates(event, PLACES, slot);
  const choices = all.filter(c => c.place.id !== placeId && c.place.id !== otherId).slice(0, 6);
  const chosen = all.find(c => c.place.id === placeId);
  const p = chosen?.place;
  const picker = open && html`<div class="ft-choices" role="group" aria-label=${`Places for ${word.toLowerCase()}`}>
    ${choices.map(c => html`<button type="button" key=${c.place.id} class="ft-choice" onClick=${() => onSet(c.place.id)}>
      <b>${c.place.name}</b><small>${placeKind(c.place)} · ${L.straightLine(event, c.place)} from the event pin${c.listedFamily ? ' · a source lists it for families' : ''}</small></button>`)}
    ${!choices.length && html`<p class="ft-small">There is no other place we would suggest within ${L.FAR_KM} km.</p>`}
  </div>`;
  if (!p) {
    if (!all.length) return html`<div class="ft-stop ft-stop-empty"><p class="ft-small">${word}: we have no place we would suggest within ${L.FAR_KM} km.</p></div>`;
    return html`<div class="ft-stop ft-stop-empty">
      <button type="button" class="btn btn-secondary" aria-expanded=${open} onClick=${onOpen}><${Icon} name=${open ? 'close' : 'plus'} size=${16}/>${open ? 'Close the list' : `Add a stop ${word.toLowerCase()}`}</button>
      ${!L.autoSlot(event, slot) && html`<p class="ft-small">This one ${slot === 'before' ? 'starts early' : 'starts late'}, so we did not add a stop ${word.toLowerCase()} it.</p>`}
      ${picker}</div>`;
  }
  return html`<div class="ft-stop">
    <img src=${placeImage(p)} alt=""/>
    <div class="ft-stop-body">
      <p class="ft-slot">${word}</p><${PlaceLabel}/>
      <h3><a href=${'#/place/' + p.id}>${p.name}</a></h3>
      <p class="ft-facts"><span>${placeKind(p)}</span><span>${p.neighbourhood || 'Area to be confirmed'}</span>${chosen.listedFamily && html`<span>A source lists it for families</span>`}</p>
    </div>
    <div class="ft-stop-actions">
      <button type="button" class="link-btn" aria-expanded=${open} aria-label=${`Swap ${p.name}`} onClick=${onOpen}>${open ? 'Keep this one' : 'Swap'}</button>
      <button type="button" class="link-btn" aria-label=${`Remove ${p.name}`} onClick=${() => onSet(null)}>Remove</button>
      <a class="link-btn" href=${p.mapsUrl} target="_blank" rel="noopener noreferrer">Check on Google Maps<span class="sr-only"> (searches by name, new tab)</span><${Icon} name="external" size=${14}/></a>
    </div>
    ${picker}
  </div>`;
}

function Outing({ read, now }) {
  const { event:e } = read;
  const [stops, setStops] = useState(read.stops);
  const [open, setOpen] = useState(null);
  const hash = L.outingLink(e.id, stops);
  // Keep the address bar in step, so Back and Refresh return to the same outing. No new history entry.
  useEffect(() => { if (location.hash !== hash) history.replaceState(history.state, '', hash); }, [hash]);
  const set = slot => id => { setStops({ ...stops, [slot]:id }); setOpen(null); };
  const before = stops.before && byId(stops.before), after = stops.after && byId(stops.after);
  const mapStops = [before, { id:e.id, lat:e.lat, lng:e.lng, name:e.title, isEvent:true }, after].filter(Boolean);
  const chosen = [before, after].filter(Boolean);
  const stop = slot => html`<li><${PlaceStop} slot=${slot} event=${e} placeId=${stops[slot]} otherId=${stops[slot === 'before' ? 'after' : 'before']}
    open=${open === slot} onOpen=${() => setOpen(open === slot ? null : slot)} onSet=${set(slot)}/></li>`;
  const widened = chosen.some(p => distanceKm(e, p) > L.NEAR_KM);
  return html`<div class="page ft-page">
    <header class="ft-head"><a class="back-link" href=${'#/event/' + e.id}><${Icon} name="back" size=${16}/>Back to the event</a>
      <h1>Make a day of it</h1><p>Built around ${e.title}.</p></header>
    <p class="notice">${isSample(e) ? 'The event is invented and its map pin is made up near the neighbourhood.' : 'This is a demo listing and its pin has not been checked.'} The places are real, from unchecked desk research. We do not know whether they are open then, what they cost, or how long it takes to get between stops.</p>
    ${read.dropped > 0 && html`<p class="notice" role="status">${read.dropped} ${read.dropped === 1 ? 'stop' : 'stops'} in this link could not be used and ${read.dropped === 1 ? 'was' : 'were'} left out.</p>`}
    ${widened && html`<p class="ft-small" role="status">At least one stop is more than ${L.NEAR_KM} km from the event pin in a straight line.</p>`}
    <div class="ft-outing">
      <ol class="ft-route">
        ${stop('before')}
        ${before && html`<${Gap} from=${before} to=${e}/>`}
        <li><div class="ft-stop ft-stop-event"><img src=${eventImage(e)} alt=""/>
          <div class="ft-stop-body"><p class="ft-slot">${L.eventWhen(e, now)}</p><${EventLabel} event=${e}/>
            <h3><a href=${'#/event/' + e.id}>${e.title}</a></h3><p class="ft-facts"><span>${e.venue}</span><span>${e.neighbourhood}</span><span>${L.eventPrice(e)}</span></p></div></div></li>
        ${after && html`<${Gap} from=${e} to=${after}/>`}
        ${stop('after')}
      </ol>
      <div class="ft-mapbox"><div class="map-panel ft-map"><${OutingMap} stops=${mapStops}/></div>
        <p class="ft-small">Dashed lines join the stops in order. They are not roads or walking routes.</p></div>
    </div>
    ${travels(e) ? html`<${ShareBar} label="Send this outing" title="A day out" heading="A plan for us, in order:" hash=${hash} events=${[e]} places=${chosen} now=${now}/>`
      : html`<p class="ft-small">This listing exists only in this browser, so the outing cannot be shared.</p>`}
  </div>`;
}

export function OutingPage({ query = {} }) {
  const s = useStore(), now = cityNow();
  const read = L.readOuting(query, visibleEvents(s), PLACES);
  const blank = (title, text) => html`<div class="page ft-page"><div class="ft-blankstate"><h1>${title}</h1><p>${text}</p><a class="btn btn-primary" href="#/plan">Find a plan</a></div></div>`;
  if (read.wrongCity) return blank('This link is for another city', 'This copy of City Atlas cannot open it.');
  if (!read.event) return blank('That event is not available', 'The link may be incomplete, or the listing is no longer here.');
  if (!L.notStarted(read.event, now) || read.event.status !== 'live') return blank('Too late to plan around this one', 'It has already started, passed or been cancelled.');
  return html`<${Outing} key=${JSON.stringify(query)} read=${read} now=${now}/>`;
}
