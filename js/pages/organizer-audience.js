// Audience (MVP "SubScreen 4"). Grouped figures only: no names, and nothing about fewer than 5 people.
import { html } from '../lib.js';
import { Stat, Meter } from '../ui.js';
import { audience, change, changePoints, showCount, showPct } from './organizer-metrics.js';
import { OrgShell, GroupedBars, useOrgData, setOrg } from './organizer-shared.js';

export function AudiencePage() {
  const { preview, ds, events, now } = useOrgData();
  const a = audience(ds, now);
  const empty = !events.length;
  const note = text => (empty ? 'Starts with your first event' : text);

  return html`<${OrgShell} active="audience" title="Audience" sub="Who comes back, and how people found your events.">
    ${!preview && html`<p class="notice">This demo has no other people in it, so there is no audience to count yet. <button type="button" class="link-btn" onClick=${() => setOrg({ samplePreview: true })}>Preview with sample data</button></p>`}

    <section aria-label="Audience overview">
      <header class="section-head"><div><h2>Audience overview</h2></div></header>
      <div class="grid-stats">
        <${Stat} icon="users" label="Total followers" value=${showCount(a.followers.current)} note=${note(change(a.followers.current, a.followers.previous, '30 days ago').text)}/>
        <${Stat} icon="user" label="Return attendee rate, 90 days" value=${showPct(a.returnRate.current)} note=${note(changePoints(a.returnRate.current, a.returnRate.previous, 'the 90 days before').text)}/>
        <${Stat} icon="chart" label="New followers, 30 days" value=${showCount(a.growth.current)} note=${note(change(a.growth.current, a.growth.previous, 'the 30 days before').text)}/>
      </div>
      <p class="fine">Followers who later unfollow drop out of past periods too, so growth is net of them.${preview ? ' All figures are sample data.' : ''}</p>
    </section>

    <div class="grid-2">
      <section class="panel">
        <h2>Repeat attendees</h2>
        <p><b>${showCount(a.repeaters.current)}</b> people came to two or more of your events in the last 90 days.</p>
        <p class="muted">90 days before that: ${showCount(a.repeaters.previous)}.${preview ? ' Sample data.' : ''}</p>
      </section>
      <section class="panel">
        <h2>When people RSVP</h2>
        <${GroupedBars} data=${a.weekdays} label="RSVPs by weekday, last 90 days"/>
        <p class="muted">By the day the RSVP was made, last 90 days.${preview ? ' Sample data.' : ''}</p>
      </section>
    </div>

    <div class="grid-2">
      <section class="panel">
        <h2>Discovery sources</h2>
        ${a.sources.length
          ? a.sources.map(x => html`<${Meter} key=${x.id} label=${`${x.label} · ${x.people} people`} value=${x.share}/>`)
          : html`<p class="muted">No source has reached 5 people yet.</p>`}
        <p class="muted">How people who opened your events got there. Shares are of the sources shown.${a.hiddenSources ? ' Smaller sources are left out.' : ''} Communities and groups arrive later.${preview ? ' Sample data.' : ''}</p>
      </section>
      <section class="panel">
        <h2>Age ranges</h2>
        <p>City Atlas doesn’t ask anyone their age, so there is nothing to show here.</p>
        <p class="muted">The product draft lists age ranges. Collecting them would be a new decision, with its own privacy review.</p>
      </section>
    </div>
  <//>`;
}
