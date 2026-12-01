import { html, useState } from '../lib.js';
import { useStore, getEvent, getOrganizer, publicEvents, upcoming, rsvp, cancelRsvp } from '../store.js';
import { dayLabel, timeLabel, priceLabel } from '../format.js';
import { Icon, HeartButton, Rail, Sheet, EmptyState, eventImage, toast } from '../ui.js';
import { back } from '../router.js';
import { TicketSheet, downloadIcs } from '../ticket.js';

export function EventPage({ id }) {
  const s = useStore();
  const e = getEvent(id, s);
  const [guests, setGuests] = useState(1);
  const [modal, setModal] = useState(null); // 'confirm' | 'ticket'
  if (!e) return html`<div class="page"><${EmptyState} title="Event not found" text="It may have been removed." action="Back to Explore" href="#/"/></div>`;
  const org = getOrganizer(e.organizer, s);
  const t = s.rsvps[e.id]; const going = t && t.status !== 'cancelled';
  const free = e.price === 0;
  const related = upcoming(publicEvents(s)).filter(x => x.id !== e.id && x.categories.some(c => e.categories.includes(c))).slice(0,8);
  const cta = going ? 'View your ticket' : free ? 'I’m in' : 'Reserve a seat';
  const act = () => setModal(going ? 'ticket' : 'confirm');
  const share = async () => {
    try { if (navigator.share) await navigator.share({ title:e.title, url:location.href }); else { await navigator.clipboard.writeText(location.href); toast('Link copied'); } } catch {}
  };
  return html`<article class="page page-event">
    <div class="event-hero"><img src=${eventImage(e)} alt=""/>
      <button type="button" class="round-btn event-back" aria-label="Back" onClick=${() => back('/')}><${Icon} name="back"/></button>
      <div class="event-hero-actions"><button type="button" class="round-btn" aria-label="Share" onClick=${share}><${Icon} name="share" size=${18}/></button><${HeartButton} id=${e.id} cls="round-btn"/></div>
      <div class="event-hero-text"><div class="card-tags">${e.categories.map(c => html`<span class="tag">${c}</span>`)}</div><h1>${e.title}</h1><p>${e.hook}</p></div>
    </div>
    <div class="event-layout">
      <div class="event-main">
        <section class="panel"><h2>About the experience</h2><p class="lead">${e.about}</p></section>
        <section class="panel detail-list">
          <div class="detail"><${Icon} name="pin"/><div><b>${e.neighbourhood}, Nairobi</b><span>${e.venue}</span></div><a href=${`https://www.google.com/maps/dir/?api=1&destination=${e.lat},${e.lng}`} target="_blank" rel="noopener">Get directions</a></div>
          <div class="detail"><${Icon} name="calendar"/><div><b>${dayLabel(e.date)} · ${timeLabel(e.time)}</b></div><button type="button" class="link-btn" onClick=${() => downloadIcs(e)}>Add to calendar</button></div>
          <div class="detail"><${Icon} name="ticket"/><div><b>${free?'Free entry':priceLabel(e)+' / person'}</b>${!free && html`<span>Entry paid at the venue</span>`}</div></div>
        </section>
        <section><h2>What it’s like</h2><div class="chip-row wrap">${e.moods.map(m => html`<span class="mood-chip"><${Icon} name="sparkles" size=${14}/>${m}</span>`)}</div></section>
        ${org && html`<section class="organizer-card"><div class="avatar">${org.name.slice(0,1)}</div><div><b>${org.name}</b><span>Hosting since ${org.since}</span></div><a class="btn btn-secondary" href=${'#/host/'+org.handle}>View host</a></section>`}
        ${e.highlights?.length>0 && html`<section><h2>What to expect</h2><div class="grid-2">${e.highlights.map(h => html`<div class="highlight"><${Icon} name=${h.icon}/><div><b>${h.title}</b><span>${h.text}</span></div></div>`)}</div></section>`}
      </div>
      <aside class="booking">
        <span class="booking-from">${free?'Entry':'From'}</span><div class="booking-price">${priceLabel(e)}${!free && html`<small> / person</small>`}</div>
        <p>${Math.max(0, e.capacity - e.going - (going?t.guests:0))} of ${e.capacity} places open</p>
        ${going ? html`<p class="notice">You’re going · ${t.guests} ${t.guests===1?'guest':'guests'}</p>`
          : html`<div class="stepper"><span>Guests</span><button type="button" aria-label="Fewer guests" disabled=${guests<=1} onClick=${() => setGuests(guests-1)}><${Icon} name="minus" size=${16}/></button><b>${guests}</b><button type="button" aria-label="More guests" disabled=${guests>=6} onClick=${() => setGuests(guests+1)}><${Icon} name="plus" size=${16}/></button></div>`}
        <button type="button" class="btn btn-accent btn-block" onClick=${act}>${cta}</button>
        ${going && html`<button type="button" class="link-btn" onClick=${() => { cancelRsvp(e.id); toast('RSVP cancelled. Your spot is back in the pool.'); }}>Cancel RSVP</button>`}
        <small class="fine">Demo only: no payment is taken. M-Pesa, Airtel Money and cards are planned.</small>
      </aside>
    </div>
    <${Rail} title="You might also like" events=${related} more=${'#/collection/'+encodeURIComponent(e.categories[0])}/>
    <div class="book-bar"><div><span>${free?'Entry':'From'}</span><b>${priceLabel(e)}</b></div><button type="button" class="btn btn-accent" onClick=${act}>${cta}</button></div>
    ${modal==='confirm' && html`<${Sheet} title="Reserve your spot" onClose=${() => setModal(null)} footer=${html`<button type="button" class="btn btn-ghost" onClick=${() => setModal(null)}>Not now</button><button type="button" class="btn btn-primary" onClick=${() => { rsvp(e.id, guests); setModal('ticket'); }}>Confirm RSVP</button>`}>
      <p><b>${e.title}</b></p><p>${dayLabel(e.date)} · ${timeLabel(e.time)} · ${guests} ${guests===1?'guest':'guests'}</p><p>${free?'Free entry.':`KES ${(e.price*guests).toLocaleString()} paid at the venue.`}</p><p class="notice">This is a demo. Nothing is booked and no money moves.</p><//>`}
    ${modal==='ticket' && s.rsvps[e.id] && html`<${TicketSheet} event=${e} ticket=${s.rsvps[e.id]} onClose=${() => setModal(null)}/>`}
  </article>`;
}
