// Organiser dashboard (MVP "SubScreen 1"): headline figures against the previous period, an activity
// graph, upcoming events and recent activity. At zero when nothing has been organised.
import { html, useState } from '../lib.js';
import { Chip, Stat, Meter, EmptyState, eventImage } from '../ui.js';
import { greeting } from '../format.js';
import { overview, series, upcomingEvents, eventStats, recentActivity, change, changePoints, showCount, showPct } from './organizer-metrics.js';
import { OrgShell, StageBadges, GroupedBars, useOrgData, setOrg, whenText, capacityText } from './organizer-shared.js';

const METRICS = [['rsvps', 'RSVPs'], ['savers', 'Saves'], ['viewers', 'Event views']];
const UNITS = [['week', 'By week'], ['month', 'By month']];
const SHOWN_UPCOMING = 3;

function UpcomingCard({ event: e, ds }) {
  const stats = eventStats(ds, e);
  return html`<article class="card card-tall">
    <a class="card-link" href=${'#/organizer/manage/' + e.id} aria-label=${'Manage ' + e.title}></a>
    <div class="card-media"><img src=${eventImage(e)} alt="" loading="lazy"/></div>
    <div class="card-body">
      <p class="card-when">${whenText(e)}</p>
      <h3 class="card-title">${e.title}</h3>
      <div><${StageBadges} event=${e}/></div>
      <p class="card-hook">${capacityText(e, stats)}</p>
      ${stats.fill !== null && html`<${Meter} label="Places filled" value=${stats.fill}/>`}
    </div>
  </article>`;
}

export function DashboardPage() {
  const { org, preview, ds, events, now } = useOrgData();
  const [metric, setMetric] = useState('rsvps');
  const [unit, setUnit] = useState('week');
  const { current, previous } = overview(ds, now);
  const upcoming = upcomingEvents(ds, now);
  const activity = recentActivity(ds, now);
  const graph = series(ds, metric, unit, now);
  const metricName = METRICS.find(m => m[0] === metric)[1];
  // With nothing organised there is nothing to compare, and the spec asks for zeros.
  const empty = !events.length;
  const untracked = !preview && !empty;
  const note = text => (empty ? 'Starts with your first event' : text);

  return html`<${OrgShell} active="dashboard" title=${greeting() + ', ' + org.name} sub="Welcome back. Here’s how your events are doing.">
    ${empty && html`<div class="notice" role="status">
      <b>No events yet</b>
      <p>Everything starts at zero. Create your first event, or look around with sample data. Sample data is never published.</p>
      <div class="form-actions">
        <a class="btn btn-primary" href="#/organizer/create">Create new event</a>
        <button type="button" class="btn btn-secondary" onClick=${() => setOrg({ samplePreview: true })}>Preview with sample data</button>
      </div>
    </div>`}
    ${untracked && html`<p class="notice">These figures come from this browser only. Other people’s views, saves and follows don’t exist in this demo, so they show as zero. <button type="button" class="link-btn" onClick=${() => setOrg({ samplePreview: true })}>Preview with sample data</button></p>`}

    <section aria-label="Overview figures">
      <div class="grid-stats">
        <${Stat} icon="users" label="RSVPs, last 30 days" value=${current.rsvps} note=${note(change(current.rsvps, previous.rsvps, 'the 30 days before').text)}/>
        <${Stat} icon="heart" label="Engagement rate, 30 days" value=${showPct(current.engagement)} note=${note(changePoints(current.engagement, previous.engagement, 'the 30 days before').text)}/>
        <${Stat} icon="eye" label="Profile views, last 7 days" value=${showCount(current.profileViews)} note=${note(change(current.profileViews, previous.profileViews, 'the week before').text)}/>
        <${Stat} icon="ticket" label="“I’m going”, paid and donation, 30 days" value=${showCount(current.going)} note=${note(change(current.going, previous.going, 'the 30 days before').text)}/>
      </div>
      <p class="fine">RSVPs are for free events. Engagement: of the times someone viewed one of your events, the share that led to a save or an RSVP. City Atlas takes no payments, so there is no revenue figure: “I’m going” is not a sale.${preview ? ' All figures are sample data.' : ''}</p>
    </section>

    <section class="panel">
      <h2>Event performance</h2>
      <div class="chip-row wrap" role="group" aria-label="What to show">${METRICS.map(([id, label]) => html`<${Chip} key=${id} on=${metric === id} onClick=${() => setMetric(id)}>${label}<//>`)}</div>
      <div class="chip-row wrap" role="group" aria-label="Time step">${UNITS.map(([id, label]) => html`<${Chip} key=${id} on=${unit === id} onClick=${() => setUnit(id)}>${label}<//>`)}</div>
      <${GroupedBars} data=${graph} label=${metricName + (unit === 'week' ? ' by week' : ' by month')}/>
      <p class="muted">${unit === 'week' ? 'Last 8 weeks, each starting Monday. This week is still running.' : 'Last 6 months. This month is still running.'}${metric === 'rsvps' ? ' RSVPs for free events.' : ' “<5” means fewer than 5, which we don’t show.'}${preview ? ' Sample data.' : ''}</p>
    </section>

    <section>
      <header class="section-head"><div><h2>Upcoming events</h2></div><a class="link-more" href="#/organizer/events">See all</a></header>
      ${upcoming.length
        ? html`<div class="card-grid">${upcoming.slice(0, SHOWN_UPCOMING).map(e => html`<${UpcomingCard} key=${e.id} event=${e} ds=${ds}/>`)}</div>`
        : html`<${EmptyState} icon="calendar" title="Nothing coming up" text="Published events that are still to come show here. Drafts are in My Events." action="Open My Events" href="#/organizer/events"/>`}
    </section>

    <section class="panel">
      <h2>Recent activity</h2>
      ${activity.length
        ? html`<div class="list">${activity.map(a => html`<a class="list-row" key=${a.kind + a.eventId} href=${'#/organizer/manage/' + a.eventId}><div class="list-main"><b>${a.text}</b><span>${a.kind}${a.kind === 'RSVPs' || a.kind === 'Saves' ? ' · last 7 days' : ''}${preview ? ' · sample' : ''}</span></div></a>`)}</div>`
        : html`<p class="muted">Nothing yet. New RSVPs, saves and waitlists for your events show here.</p>`}
      <p class="fine">Activity is grouped. You never see who saved or viewed something, and saves under 5 are not shown. Invite requests and community activity arrive with Communities.</p>
    </section>
  <//>`;
}
