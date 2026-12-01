import { html, useState } from '../lib.js';
import { SavedPlaces } from './places.js';
import { useStore, getEvent, publicEvents, upcoming } from '../store.js';
import { isoDate } from '../data.js';
import { parseDate, timeOfDay } from '../format.js';
import { Icon, EventCard, EmptyState, PageHeader, eventImage, whenLabel, directionsUrl, smooth } from '../ui.js';
import { TicketSheet, downloadIcs } from '../ticket.js';
import { showFilters } from './explore.js';
import { TONIGHT } from '../filters.js';
import { isFreeRsvp } from '../payment.js';
import { go } from '../router.js';

const byDate = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);

export function MyEventsPage() {
  const s = useStore();
  const today = new Date(), todayIso = isoDate(today);
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [day, setDay] = useState(null);
  const [ticket, setTicket] = useState(null);
  const booked = Object.entries(s.rsvps).filter(([,t]) => t.status!=='cancelled').map(([id]) => getEvent(id,s)).filter(Boolean).sort(byDate);
  const saved = s.saved.map(id => getEvent(id,s)).filter(Boolean).sort(byDate);
  const ahead = booked.filter(e => e.date >= todayIso);
  const been = booked.filter(e => e.date < todayIso).reverse();
  const offset = month.getDay();
  const cells = Array.from({length:42}, (_,i) => new Date(month.getFullYear(), month.getMonth(), i-offset+1));
  const shown = day ? booked.filter(e => e.date===day) : ahead;
  const shownSaved = day ? saved.filter(e => e.date===day) : saved.filter(e => e.date >= todayIso);
  const missed = day ? [] : saved.filter(e => e.date < todayIso && !booked.includes(e));
  const next = ahead[0];
  const tonight = upcoming(publicEvents(s)).filter(e => e.date === todayIso && TONIGHT.times.includes(timeOfDay(e.time))).length;
  const shift = n => { setMonth(new Date(month.getFullYear(), month.getMonth()+n, 1)); setDay(null); };
  const pick = iso => {
    const value = iso === day ? null : iso;
    setDay(value);
    if (value) setTimeout(() => document.getElementById('day-list')?.scrollIntoView({ block:'start', behavior:smooth() }), 60); // after the re-render
  };
  const seeTonight = () => { showFilters(tonight ? { ...TONIGHT } : {}); go('/'); };

  // A QR ticket exists only for a free RSVP that the app manages.
  const hasQr = e => isFreeRsvp(e) && !!s.rsvps[e.id]?.code;
  const status = e => s.rsvps[e.id].status === 'used' ? 'Checked in' : hasQr(e) ? 'Confirmed' : 'I’m going';

  const planCard = e => html`<article class="card card-tall booked-card" key=${e.id}><a class="card-link" href=${'#/event/'+e.id} aria-label=${e.title}></a>
    <div class="card-media"><img src=${eventImage(e)} alt=""/><span class=${`badge card-badge ${hasQr(e) ? 'badge-live' : 'badge-going'}`}>${status(e)}</span></div>
    <div class="card-body"><p class="card-when">${whenLabel(e)}</p><h3 class="card-title">${e.title}</h3><p class="card-meta"><span>${e.neighbourhood}</span></p>
    ${hasQr(e) ? html`<button type="button" class="btn btn-primary btn-block card-action" onClick=${() => setTicket(e)}>View ticket QR</button>`
      : html`<p class="plan-note">No City Atlas ticket. Entry is arranged with the organiser.</p><a class="btn btn-secondary btn-block card-action" href=${'#/event/'+e.id}>Event and organiser details</a>`}</div></article>`;

  return html`<div class="page page-myevents"><${PageHeader} title="How your calendar’s looking" sub="Your upcoming plans, and the ones you’ve saved for later."/>
    ${next && !day && html`<section class="next-up" aria-label="Your next plan">
      <img src=${eventImage(next)} alt=""/>
      <div class="next-up-text"><span class="eyebrow">Next up · ${whenLabel(next)}</span><h2><a href=${'#/event/'+next.id}>${next.title}</a></h2><p>${next.venue}, ${next.neighbourhood}</p></div>
      <div class="next-up-actions">
        ${hasQr(next) ? html`<button type="button" class="btn btn-accent" onClick=${() => setTicket(next)}><${Icon} name="ticket" size=${17}/>Show ticket</button>`
          : html`<a class="btn btn-accent" href=${'#/event/'+next.id}>Event details</a>`}
        <a class="btn btn-secondary" href=${directionsUrl(next)} target="_blank" rel="noopener"><${Icon} name="navigate" size=${17}/>Directions<span class="sr-only"> (opens Google Maps)</span></a>
      </div></section>`}
    <section class="calendar-card">
      <div class="calendar-side"><div class="calendar-nav"><button type="button" class="icon-btn" aria-label="Previous month" onClick=${() => shift(-1)}><${Icon} name="left"/></button><b aria-live="polite">${month.toLocaleDateString('en-GB',{month:'long',year:'numeric'})}</b><button type="button" class="icon-btn" aria-label="Next month" onClick=${() => shift(1)}><${Icon} name="right"/></button></div>
        <h3>Upcoming highlights</h3>
        ${ahead.slice(0,4).map((e,i) => html`<a class="highlight-line" href=${'#/event/'+e.id}><i class=${'dot dot-'+(i%4)}></i><span>${e.title}<small>${whenLabel(e)}</small></span></a>`)}
        ${!ahead.length && html`<p class="muted">No plans yet.</p>`}
        <button type="button" class="link-btn" disabled=${!ahead.length} onClick=${() => ahead.forEach(downloadIcs)}>Add my plans to my calendar</button></div>
      <div class="calendar-main"><div class="calendar-grid">${['SUN','MON','TUE','WED','THU','FRI','SAT'].map(d => html`<span class="cal-dow">${d}</span>`)}
        ${cells.map(d => { const iso = isoDate(d); const has = booked.some(e => e.date===iso); const hasSaved = saved.some(e => e.date===iso);
          return html`<button type="button" class=${['cal-day', d.getMonth()!==month.getMonth()&&'outside', iso===todayIso&&'today', iso===day&&'selected'].filter(Boolean).join(' ')} aria-pressed=${iso===day} aria-label=${d.toDateString()+(has?', going':hasSaved?', saved':'')} onClick=${() => pick(iso)}>${d.getDate()}${(has||hasSaved) && html`<i class=${has?'cal-dot':'cal-dot saved'}></i>`}</button>`; })}</div>
        <p class="cal-legend"><span><i class="cal-dot"></i>Going</span><span><i class="cal-dot saved"></i>Saved</span></p></div>
    </section>
    <section id="day-list" class="day-list"><header class="section-head"><div><h2>${day ? parseDate(day).toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long'}) : 'Going'}</h2><p>Free RSVPs have a QR ticket here. For other events, entry is arranged with the organiser.</p></div>${day && html`<button type="button" class="link-btn" onClick=${() => setDay(null)}>Show all</button>`}</header>
      ${shown.length ? html`<div class="card-grid">${shown.map(planCard)}
          <div class="card-placeholder"><h3>Something else?</h3><p>Browse what you saved or explore something new.</p><a class="btn btn-secondary" href="#/">Explore now</a></div></div>`
        : html`<${EmptyState} icon="ticket" title=${day?'No plans for this day':'No plans yet'} text=${tonight ? `${tonight} thing${tonight===1?' is':'s are'} listed for tonight, if you are free.` : 'Have a look around. Nothing to commit to.'} action=${tonight?'See tonight':'Explore now'} onClick=${seeTonight}/>`}</section>
    <section><header class="section-head"><div><h2>Saved</h2></div></header>
      ${shownSaved.length ? html`<div class="card-grid compact">${shownSaved.map(e => html`<${EventCard} key=${e.id} event=${e}/>`)}</div>`
        : html`<${EmptyState} icon="heart" title=${day?'Nothing saved on this day':'Nothing saved yet'} text="Tap the heart on anything that catches your eye." action="Find something" href="#/"/>`}</section>
    ${!day && been.length > 0 && html`<section><header class="section-head"><div><h2>Where you’ve been</h2><p>Past plans. These help shape <a href="#/for-you">For You</a>.</p></div></header>
      <div class="card-grid compact">${been.map(e => html`<${EventCard} key=${e.id} event=${e}/>`)}</div></section>`}
    ${missed.length > 0 && html`<details class="how"><summary>Saved earlier, now past (${missed.length})</summary><div class="card-grid compact">${missed.map(e => html`<${EventCard} key=${e.id} event=${e}/>`)}</div></details>`}
    <${SavedPlaces}/>
    ${ticket && hasQr(ticket) && html`<${TicketSheet} event=${ticket} ticket=${s.rsvps[ticket.id]} onClose=${() => setTicket(null)}/>`}
  </div>`;
}
