// My Events (MVP "SubScreen 2"): month calendar, filters and the event list.
// The create and edit form is in organizer-form.js.
import { html, useState } from '../lib.js';
import { isoDate } from '../data.js';
import { parseDate } from '../format.js';
import { Icon, Chip, EmptyState, smooth, toast } from '../ui.js';
import { FILTERS, matchesFilter, listOrder, dayMarker, actionsFor, eventHasDate, STAGE_LABEL, stageOf } from './organizer-core.js';
import { eventStats } from './organizer-metrics.js';
import { OrgShell, StageBadges, useOrgData, setOrg, whenText, whereText, ticketText, capacityText } from './organizer-shared.js';
import { setState } from '../store.js';

const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
// Dot styles. The inline colours cover states the shared stylesheet has no class for yet.
const MARKERS = {
  upcoming: { cls: 'cal-dot', label: 'Public, coming up' },
  private: { cls: 'cal-dot saved', label: 'Private, coming up' },
  pending: { cls: 'cal-dot pending', label: 'Draft or in review', style: 'width:7px;height:7px;bottom:3px;background:transparent;box-shadow:0 0 0 1.5px #8b856f' },
  past: { cls: 'cal-dot past', label: 'Past', style: 'background:#8b856f;box-shadow:none' },
};
const Dot = ({ kind }) => html`<i class=${MARKERS[kind].cls} style=${MARKERS[kind].style || ''}></i>`;

function Row({ event: e, ds, org, highlight }) {
  const can = actionsFor(e, org);
  return html`<article class="list-row" style=${highlight ? 'border:2px solid var(--forest)' : ''}>
    <div>
      <b><a href=${'#/organizer/manage/' + e.id}>${e.title}</a></b>
      <p>${whenText(e)} · ${whereText(e)}</p>
      <small>${ticketText(e)}</small>
      <small>${capacityText(e, eventStats(ds, e))}</small>
      <div><${StageBadges} event=${e}/></div>
      ${stageOf(e) === 'changes' && e.reviewNote && html`<p class="notice"><b>Changes requested</b> ${e.reviewNote}</p>`}
    </div>
    <div class="form-actions">
      <a class="btn btn-secondary" href=${'#/organizer/manage/' + e.id} aria-label=${'Manage ' + e.title}>Manage</a>
      ${can.edit && html`<a class="btn btn-ghost" href=${'#/organizer/edit/' + e.id} aria-label=${'Edit ' + e.title}>Edit</a>`}
    </div>
  </article>`;
}

export function EventsPage({ initialFilter }) {
  const { org, preview, ds, events, now, mine } = useOrgData();
  const [month, setMonth] = useState(new Date(now.getFullYear(), now.getMonth(), 1));
  const [day, setDay] = useState(null);
  const [filter, setFilter] = useState(FILTERS.some(([v]) => v === initialFilter) ? initialFilter : 'all');
  const dated = events.filter(eventHasDate);
  const shown = listOrder(events.filter(e => matchesFilter(e, filter, now)), now);
  // Choosing a day lifts that day's events to the top and marks them; the others stay in the list.
  const onDay = day ? shown.filter(e => eventHasDate(e) && e.date === day) : [];
  const rest = shown.filter(e => !onDay.includes(e));
  const offset = month.getDay();
  const cells = Array.from({ length: 42 }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i - offset + 1));
  const monthKey = isoDate(month).slice(0, 7);
  const monthCount = dated.filter(e => e.date.slice(0, 7) === monthKey).length;
  const shift = n => { setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1)); setDay(null); };
  const pick = iso => {
    const value = iso === day ? null : iso;
    setDay(value);
    if (value) setTimeout(() => document.getElementById('org-day-list')?.scrollIntoView({ block: 'start', behavior: smooth() }), 60);
  };
  const oldSamples = mine.filter(e => e.sample);
  const dayTitle = day && parseDate(day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  return html`<${OrgShell} active="events" title="Where the magic happens" sub="Manage and create unique experiences.">
    ${!preview && oldSamples.length > 0 && html`<div class="notice"><p>Sample events saved by an earlier version of this demo are still here.</p>
      <button type="button" class="btn btn-secondary" onClick=${() => { setState(s => ({ created: s.created.filter(e => !(e.sample && e.organizer === org.handle)) })); toast('Old sample events removed'); }}>Remove old sample events</button></div>`}

    <section class="calendar-card" aria-label="Your events calendar">
      <div class="calendar-side">
        <div class="calendar-nav">
          <button type="button" class="icon-btn" aria-label="Previous month" onClick=${() => shift(-1)}><${Icon} name="left"/></button>
          <b aria-live="polite">${month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</b>
          <button type="button" class="icon-btn" aria-label="Next month" onClick=${() => shift(1)}><${Icon} name="right"/></button>
        </div>
        <p class="muted">${monthCount} ${monthCount === 1 ? 'event' : 'events'} this month.</p>
        ${day && html`<button type="button" class="link-btn" onClick=${() => setDay(null)}>Clear the selected day</button>`}
      </div>
      <div class="calendar-main">
        <div class="calendar-grid">
          ${WEEKDAYS.map(d => html`<span class="cal-dow" key=${d}>${d}</span>`)}
          ${cells.map(d => {
            const iso = isoDate(d);
            const there = dated.filter(e => e.date === iso);
            const marker = dayMarker(there, now);
            const spoken = there.map(e => `${e.title}, ${STAGE_LABEL[stageOf(e, now)][0]}`).join('; ');
            const cls = ['cal-day', d.getMonth() !== month.getMonth() && 'outside', iso === isoDate(now) && 'today', iso === day && 'selected'].filter(Boolean).join(' ');
            return html`<button type="button" key=${iso} class=${cls} aria-pressed=${iso === day} aria-label=${d.toDateString() + (spoken ? ': ' + spoken : '')} onClick=${() => pick(iso)}>${d.getDate()}${marker && html`<${Dot} kind=${marker}/>`}</button>`;
          })}
        </div>
        <p class="cal-legend" style="flex-wrap:wrap">${Object.entries(MARKERS).map(([kind, m]) => html`<span key=${kind}><${Dot} kind=${kind}/>${m.label}</span>`)}</p>
      </div>
    </section>

    <section class="day-list" id="org-day-list">
      <div class="chip-row wrap" role="group" aria-label="Filter your events">${FILTERS.map(([v, l]) => html`<${Chip} key=${v} on=${filter === v} onClick=${() => setFilter(v)}>${l} (${events.filter(e => matchesFilter(e, v, now)).length})<//>`)}</div>
      ${day && html`<header class="section-head" style="margin-top:18px"><div><h2>${dayTitle}</h2></div></header>
        ${onDay.length
          ? html`<div class="list">${onDay.map(e => html`<${Row} key=${e.id} event=${e} ds=${ds} org=${org} highlight=${true}/>`)}</div>`
          : html`<p class="muted">Nothing on this day in this filter.</p>`}`}
      ${rest.length > 0 && html`<header class="section-head" style="margin-top:18px"><div><h2>${day ? 'Other events' : 'Your events'}</h2></div></header>
        <div class="list">${rest.map(e => html`<${Row} key=${e.id} event=${e} ds=${ds} org=${org}/>`)}</div>`}
      ${!shown.length && (events.length
        ? html`<${EmptyState} icon="calendar" title="Nothing matches" text="Try another filter." action="Show all" onClick=${() => { setDay(null); setFilter('all'); }}/>`
        : html`<${EmptyState} icon="calendar" title="No events yet" text="Create your first one. Drafts are private until you publish them." action="Create new event" href="#/organizer/create"/>`)}
      ${!events.length && !preview && html`<button type="button" class="link-btn" onClick=${() => setOrg({ samplePreview: true })}>Preview with sample data</button>`}
    </section>
  <//>`;
}
