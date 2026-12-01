import { html, useState, useMemo } from '../lib.js';
import { useStore, setState, notify, isApproved, getEvent, getOrganizer, publicEvents, upcoming, rsvp, cancelRsvp } from '../store.js';
import { isoDate, AUDIENCES } from '../data.js';
import { dayLabel, timeLabel, priceLabel } from '../format.js';
import { distanceKm } from '../filters.js';
import { priceKind, isFreeRsvp, externalLink } from '../payment.js';
import { Icon, HeartButton, Rail, Sheet, EmptyState, eventImage, directionsUrl, smooth, toast } from '../ui.js';
import { EventMap } from '../map.js';
import { useNear, distanceLabel } from '../near.js';
import { back, go } from '../router.js';
import { TicketSheet, downloadIcs } from '../ticket.js';
import { showCategory } from './explore.js';
import { CITY } from '../city.js';
import { offeredMap, eventHasTag } from '../taxonomy.js';
import { KeyPin } from '../mapkey.js';
import { ReportButton } from '../report.js';
import { MakeADayButton } from '../features/outing.js';

function Fact({ icon, label, value, sub }) {
  return html`<div class="fact"><${Icon} name=${icon} size=${18}/><dt>${label}</dt><dd><b>${value}</b>${sub && html`<span>${sub}</span>`}</dd></div>`;
}

// "I'm going" for paid and donation events: a note in My Events. No ticket, no code, nothing booked.
function markGoing(e) {
  setState(s => ({ rsvps:{ ...s.rsvps, [e.id]:{ status:'going', guests:1, external:true, at:Date.now() } } }));
  notify('Added to My Events', `You marked ${e.title} as one you’re going to. City Atlas has not booked or paid for anything.`);
}

// How to get in when City Atlas does not manage entry. Organiser text is shown as plain text only.
function OrganiserPayment({ event:e, donation }) {
  const link = externalLink(e.ticketUrl);
  const details = String(e.paymentDetails || '').trim();
  return html`<div class="pay">
    ${link && html`<div class="pay-link">
      <a class="btn btn-accent btn-block" href=${link.href} target="_blank" rel="noopener noreferrer">${donation ? 'Organiser’s page' : 'Get tickets'}<${Icon} name="external" size=${16}/><span class="sr-only"> (opens ${link.host} in a new tab)</span></a>
      <p>You are leaving City Atlas for <b>${link.host}</b>. We do not sell this ticket or see what you pay there.${link.secure ? '' : ' This link is not encrypted (http).'}</p></div>`}
    ${details && html`<section class="pay-panel" aria-labelledby="how-to-pay"><h3 id="how-to-pay">${donation ? 'How to give' : 'How to pay'}</h3>
      <p class="pay-from">Written by the organiser. You pay them directly.</p>
      <p class="pay-details">${details}</p></section>`}
    ${link || details
      ? html`<p class="pay-check"><${Icon} name="shield" size=${16}/><span>Before you send money, check the name, number and amount with the organiser. Never share a PIN or one-time code. City Atlas takes no payment and cannot refund one.</span></p>`
      : !donation && html`<p class="notice">The organiser has not added ticket or payment information yet.</p>`}
  </div>`;
}

export function EventPage({ id }) {
  const s = useStore();
  const near = useNear();
  const e = getEvent(id, s);
  const [guests, setGuests] = useState(1);
  const [modal, setModal] = useState(null); // 'confirm' | 'ticket'
  const pin = useMemo(() => e ? [e] : [], [e]);
  if (!e) return html`<div class="page"><${EmptyState} title="Event not found" text="It may have been removed." action="Back to Explore" href="#/"/></div>`;

  const org = getOrganizer(e.organizer, s);
  // An unreviewed event is visible only to the organiser who made it.
  const mine = !!s.organizer && s.organizer.handle === e.organizer;
  if (e.status === 'live' && !isApproved(e) && !mine) return html`<div class="page"><${EmptyState} title="This event isn’t public yet" text="It is waiting for review." action="Back to Explore" href="#/"/></div>`;
  const t = s.rsvps[e.id]; const going = !!t && t.status !== 'cancelled';
  // Free events: the app manages the RSVP and a QR ticket. Everything else stays with the organiser.
  const free = isFreeRsvp(e), donation = priceKind(e) === 'donation';
  const now = new Date(), today = isoDate(now);
  const past = e.date < today;
  const [h, m] = e.time.split(':').map(Number);
  const started = e.date === today && h*60 + m < now.getHours()*60 + now.getMinutes();
  const open = Math.max(0, e.capacity - e.going - (going ? t.guests : 0));
  const party = Math.min(guests, Math.max(1, open));
  // Why booking is closed, if it is. An existing ticket can always be opened.
  // For paid events the app does not know how many places the organiser has sold, so it never says "full".
  const closed = e.status === 'cancelled' ? 'This event was cancelled' : e.status === 'draft' ? 'Draft: not published yet' : past ? 'This one has happened' : free && !open ? 'No places left' : null;
  const imGoing = () => {
    markGoing(e);
    toast('Added to My Events. Nothing is booked or paid.', { label:'Undo', onClick:() => cancelRsvp(e.id) });
  };
  const notGoing = () => { cancelRsvp(e.id); toast(free ? 'RSVP cancelled. Your spot is back in the pool.' : 'Removed from your plans. Any payment is between you and the organiser.'); };
  const cta = free ? (going ? 'View your ticket' : closed || 'I’m in') : going ? 'You’re going' : closed || 'I’m going';
  const disabled = free ? !going && !!closed : going || !!closed;
  const act = free ? () => setModal(going ? 'ticket' : 'confirm') : imGoing;
  const hasPayInfo = !free && !!(externalLink(e.ticketUrl) || String(e.paymentDetails || '').trim());
  const toBooking = () => document.getElementById('booking')?.scrollIntoView({ block:'start', behavior:smooth() });
  const goodFor = AUDIENCES.filter(a => e.audiences.includes(a.id)).map(a => a.label);
  const dist = distanceLabel(near.origin, e);
  const live = upcoming(publicEvents(s)).filter(x => x.id !== e.id);
  // Where this event sits on the map key.
  const onKey = offeredMap([e]).map(c => ({ ...c, mine:c.tags.filter(t => eventHasTag(e, t)) })).filter(c => c.mine.length);
  const related = live.filter(x => x.categories.some(c => e.categories.includes(c))).slice(0,8);
  const sameDay = live.filter(x => x.date === e.date && !related.includes(x)).sort((a,b) => distanceKm(e,a) - distanceKm(e,b)).slice(0,6);
  const when = `${dayLabel(e.date)} · ${timeLabel(e.time)}`;
  const share = async () => {
    try { if (navigator.share) await navigator.share({ title:e.title, text:`${e.title} · ${when} · ${e.neighbourhood} (demo listing)`, url:location.href }); else { await navigator.clipboard.writeText(location.href); toast('Link copied'); } } catch {}
  };

  return html`<article class="page page-event">
    <div class="event-hero"><img src=${eventImage(e)} alt=""/>
      <button type="button" class="round-btn event-back" aria-label="Back" onClick=${() => back('/')}><${Icon} name="back"/></button>
      <div class="event-hero-actions"><button type="button" class="round-btn" aria-label="Share" onClick=${share}><${Icon} name="share" size=${18}/></button><${HeartButton} id=${e.id} cls="round-btn"/></div>
      <div class="event-hero-text"><div class="card-tags">${e.categories.map(c => html`<span class="tag">${c}</span>`)}</div><h1>${e.title}</h1><p>${e.hook}</p></div>
    </div>

    ${!isApproved(e) && html`<p class="notice">Only you can see this. It becomes public after review.</p>`}

    <section class="glance" aria-label="At a glance">
      <dl class="facts">
        <${Fact} icon="calendar" label="When" value=${when} sub=${past ? 'Already happened' : started ? 'Has already started' : null}/>
        <${Fact} icon="pin" label="Where" value=${e.neighbourhood} sub=${dist ? `${dist} from ${near.label}` : e.venue}/>
        <${Fact} icon="ticket" label="Price" value=${priceLabel(e)} sub=${free ? 'Free RSVP with a QR ticket' : donation ? 'Given to the organiser' : 'Per person, paid to the organiser'}/>
        <${Fact} icon="users" label="Good for" value=${goodFor[0] || 'Anyone curious'} sub=${goodFor.slice(1).join(', ') || null}/>
      </dl>
      <div class="go-actions">
        <a class="btn btn-primary" href=${directionsUrl(e)} target="_blank" rel="noopener"><${Icon} name="navigate" size=${17}/>Directions<span class="sr-only"> (opens Google Maps)</span></a>
        ${!past && html`<button type="button" class="btn btn-secondary" onClick=${() => downloadIcs(e)}><${Icon} name="calendar" size=${17}/>Add to calendar</button>`}
        <button type="button" class="btn btn-secondary" onClick=${share}><${Icon} name="share" size=${17}/>Send to a friend</button>
        ${!past && e.status === 'live' && isApproved(e) && html`<${MakeADayButton} eventId=${e.id}/>`}
      </div>
    </section>

    <div class="event-layout">
      <div class="event-main">
        <section class="panel"><h2>About the experience</h2><p class="lead">${e.about}</p></section>
        ${e.highlights?.length>0 && html`<section><h2>What to expect</h2><div class="grid-2">${e.highlights.map(h => html`<div class="highlight"><${Icon} name=${h.icon}/><div><b>${h.title}</b><span>${h.text}</span></div></div>`)}</div></section>`}
        <section><h2>What it’s like</h2><div class="chip-row wrap">${e.moods.map(m => html`<span class="mood-chip"><${Icon} name="sparkles" size=${14}/>${m}</span>`)}</div>
          ${onKey.length > 0 && html`<ul class="key-legend" aria-label="On the map key">${onKey.map(c => html`<li key=${c.id}><${KeyPin} cluster=${c}/><span><b>${c.label}</b><small>${c.mine.map(t => t.label).join(', ')}</small></span></li>`)}</ul>`}</section>
        <section class="where"><h2>Where it is</h2>
          <p><b>${e.venue}</b>, ${e.neighbourhood}, ${CITY.name}</p>
          <div class="mini-map"><${EventMap} events=${pin} activeId=${e.id} mini=${true}/></div>
          <p class="where-foot"><small>The pin is approximate in this demo. Check the address before you set off.</small><a class="link-more" href=${directionsUrl(e)} target="_blank" rel="noopener">Get directions <${Icon} name="right" size=${14}/></a></p></section>
        ${org && html`<section class="organizer-card"><div class="avatar">${org.name.slice(0,1)}</div><div><b>${org.name}</b><span>Hosting since ${org.since}</span></div><a class="btn btn-secondary" href=${'#/host/'+org.handle}>View host</a></section>`}
      </div>
      <aside class="booking" id="booking" aria-label=${free ? 'RSVP' : 'Tickets and payment'}>
        <span class="booking-from">${free?'Entry':donation?'Entry by':'Price'}</span><div class="booking-price">${priceLabel(e)}${priceKind(e) === 'paid' && html`<small> / person</small>`}</div>
        <p>${when}</p>
        ${free && !past && html`<p>${open} of ${e.capacity} places open (sample figure)</p>`}
        ${going && html`<p class="notice">${free ? `You’re going · ${t.guests} ${t.guests===1?'guest':'guests'}` : 'In My Events as “I’m going”. This is not a ticket or proof of payment.'}</p>`}
        ${closed && !going && html`<p class="notice">${closed}.</p>`}
        ${free ? html`
          ${!going && !closed && html`<div class="stepper"><span>Guests</span><button type="button" aria-label="Fewer guests" disabled=${party<=1} onClick=${() => setGuests(party-1)}><${Icon} name="minus" size=${16}/></button><b aria-live="polite">${party}</b><button type="button" aria-label="More guests" disabled=${party>=Math.min(6, open)} onClick=${() => setGuests(party+1)}><${Icon} name="plus" size=${16}/></button></div>`}
          ${(going || !closed) && html`<button type="button" class="btn btn-accent btn-block" onClick=${act}>${cta}</button>`}`
        : html`
          ${!closed && html`<${OrganiserPayment} event=${e} donation=${donation}/>`}
          ${!going && !closed && html`<button type="button" class="btn btn-secondary btn-block" onClick=${imGoing}>I’m going</button><small class="fine">Adds it to My Events. It does not book a place, buy a ticket or tell the organiser you paid.</small>`}`}
        ${going && !past && html`<button type="button" class="link-btn" onClick=${notGoing}>${free ? 'Cancel RSVP' : 'I’m not going after all'}</button>`}
        <small class="fine">${free ? 'Demo only: this RSVP and ticket do not admit anyone to a real event.' : 'Demo listing: there is nothing real to buy.'}</small>
      </aside>
    </div>
    <${ReportButton} targetType="event" targetId=${e.id} targetLabel=${e.title}/>
    <${Rail} title="You might also like" sub="Shares a category with this one" events=${related} more="#/" onMore=${() => showCategory(e.categories[0])} cardProps=${x => ({ distance:distanceLabel(near.origin, x) })}/>
    ${!past && html`<${Rail} title=${e.date === today ? 'Also on today' : 'Also on that day'} sub="Closest to this one first, if you want to make a day of it" events=${sameDay}/>`}
    <div class="book-bar"><div><span>${dayLabel(e.date)} · ${timeLabel(e.time)}</span><b>${priceLabel(e)}</b></div>
      ${!free && !closed && !going && html`<button type="button" class="btn btn-ghost bar-secondary" onClick=${imGoing}>I’m going</button>`}
      ${!free && !closed && hasPayInfo
        ? html`<button type="button" class="btn btn-accent" onClick=${toBooking}>${donation ? 'How to give' : externalLink(e.ticketUrl) ? 'Tickets' : 'How to pay'}</button>`
        : (free || closed || going) && html`<button type="button" class="btn btn-accent" disabled=${disabled} onClick=${act}>${cta}</button>`}</div>
    ${free && modal==='confirm' && html`<${Sheet} title="Reserve your spot" onClose=${() => setModal(null)} footer=${html`<button type="button" class="btn btn-ghost" onClick=${() => setModal(null)}>Not now</button><button type="button" class="btn btn-primary" onClick=${() => { rsvp(e.id, party); setModal('ticket'); }}>Confirm RSVP</button>`}>
      <p><b>${e.title}</b></p><p>${when} · ${party} ${party===1?'guest':'guests'}</p><p>Free entry.</p><p class="notice">This is a demo. Nothing is booked and no money moves.</p><//>`}
    ${free && modal==='ticket' && s.rsvps[e.id]?.code && html`<${TicketSheet} event=${e} ticket=${s.rsvps[e.id]} onClose=${() => setModal(null)}/>`}
  </article>`;
}
