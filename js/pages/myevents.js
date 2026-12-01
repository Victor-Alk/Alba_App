import { html, useState } from '../lib.js';
import { useStore, getEvent, upcoming } from '../store.js';
import { isoDate } from '../data.js';
import { parseDate, dayLabel, timeLabel } from '../format.js';
import { Icon, EventCard, EmptyState, PageHeader, eventImage } from '../ui.js';
import { TicketSheet, downloadIcs } from '../ticket.js';

export function MyEventsPage() {
  const s = useStore();
  const today = new Date();
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [day, setDay] = useState(null);
  const [ticket, setTicket] = useState(null);
  const booked = Object.entries(s.rsvps).filter(([,t]) => t.status!=='cancelled').map(([id]) => getEvent(id,s)).filter(Boolean).sort((a,b) => a.date.localeCompare(b.date));
  const saved = s.saved.map(id => getEvent(id,s)).filter(Boolean);
  const offset = month.getDay();
  const cells = Array.from({length:42}, (_,i) => new Date(month.getFullYear(), month.getMonth(), i-offset+1));
  const shown = day ? booked.filter(e => e.date===day) : booked;
  const shownSaved = day ? saved.filter(e => e.date===day) : saved;
  const shift = n => { setMonth(new Date(month.getFullYear(), month.getMonth()+n, 1)); setDay(null); };
  return html`<div class="page"><${PageHeader} title="How your calendar’s looking" sub="Your upcoming plans, and the ones you’ve saved for later."/>
    <section class="calendar-card">
      <div class="calendar-side"><div class="calendar-nav"><button type="button" class="icon-btn" aria-label="Previous month" onClick=${() => shift(-1)}><${Icon} name="left"/></button><b>${month.toLocaleDateString('en-GB',{month:'long',year:'numeric'})}</b><button type="button" class="icon-btn" aria-label="Next month" onClick=${() => shift(1)}><${Icon} name="right"/></button></div>
        <h3>Upcoming highlights</h3>
        ${upcoming(booked).slice(0,4).map((e,i) => html`<a class="highlight-line" href=${'#/event/'+e.id}><i class=${'dot dot-'+(i%4)}></i><span>${e.title}<small>${dayLabel(e.date)}</small></span></a>`)}
        ${!upcoming(booked).length && html`<p class="muted">Nothing booked yet.</p>`}
        <button type="button" class="link-btn" disabled=${!booked.length} onClick=${() => booked.forEach(downloadIcs)}>Add bookings to my calendar</button></div>
      <div class="calendar-grid">${['SUN','MON','TUE','WED','THU','FRI','SAT'].map(d => html`<span class="cal-dow">${d}</span>`)}
        ${cells.map(d => { const iso = isoDate(d); const has = booked.some(e => e.date===iso); const hasSaved = saved.some(e => e.date===iso);
          return html`<button type="button" class=${['cal-day', d.getMonth()!==month.getMonth()&&'outside', iso===isoDate(today)&&'today', iso===day&&'selected'].filter(Boolean).join(' ')} aria-pressed=${iso===day} aria-label=${d.toDateString()+(has?', booked':hasSaved?', saved':'')} onClick=${() => setDay(iso===day?null:iso)}>${d.getDate()}${(has||hasSaved) && html`<i class=${has?'cal-dot':'cal-dot saved'}></i>`}</button>`; })}</div>
    </section>
    <section><header class="section-head"><div><h2>${day ? parseDate(day).toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long'}) : 'Tickets'}</h2></div>${day && html`<button type="button" class="link-btn" onClick=${() => setDay(null)}>Show all</button>`}</header>
      <div class="card-grid">${shown.map(e => html`<article class="card card-tall booked-card" key=${e.id}><a class="card-link" href=${'#/event/'+e.id} aria-label=${e.title}></a>
          <div class="card-media"><img src=${eventImage(e)} alt=""/><span class="badge badge-live card-badge">${s.rsvps[e.id].status==='used'?'Checked in':'Confirmed'}</span></div>
          <div class="card-body"><h3 class="card-title">${e.title}</h3><p class="card-meta"><span>${dayLabel(e.date)} ${timeLabel(e.time)}</span><span>${e.neighbourhood}</span></p>
          <button type="button" class="btn btn-primary btn-block card-action" onClick=${() => setTicket(e)}>View ticket QR</button></div></article>`)}
        <div class="card-placeholder"><h3>Something else?</h3><p>Browse what you saved or explore something new.</p><a class="btn btn-secondary" href="#/">Explore now</a></div>
      </div></section>
    <section><header class="section-head"><div><h2>Saved</h2></div></header>
      ${shownSaved.length ? html`<div class="card-grid compact">${shownSaved.map(e => html`<${EventCard} key=${e.id} event=${e}/>`)}</div>`
        : html`<${EmptyState} icon="heart" title=${day?'Nothing saved on this day':'Nothing saved yet'} text="Tap the heart on anything that catches your eye." action="Find something" href="#/"/>`}</section>
    ${ticket && html`<${TicketSheet} event=${ticket} ticket=${s.rsvps[ticket.id]} onClose=${() => setTicket(null)}/>`}
  </div>`;
}
