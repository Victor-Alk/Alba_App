// Organiser area and public pages: apply, dashboard, audience, settings, ticket scanner, host profile and demo admin.
// Demo only. Nothing is sent anywhere: applications, events and tickets all live in this browser.
import { html, useState } from '../lib.js';
import { useStore, setState, getOrganizer, getEvent, publicEvents, upcoming, notify } from '../store.js';
import { ORGANIZERS, SAMPLE_GUESTS } from '../data.js';
import { greeting, dayLabel, timeLabel } from '../format.js';
import { Chip, Stat, Bars, Meter, Field, Sheet, EmptyState, EventCard, PageHeader, toast } from '../ui.js';
import { EventsPage, EventFormPage } from './organizer-events.js';
import { GuestsPage } from './organizer-guests.js';
import {
  OrgShell, ORG_TYPES, ownEvents, goingFor, statsFor, weekBars, safeUrl, cleanHandle,
  statusBadges, loadSampleEvents, todayIso, byDate,
} from './organizer-shared.js';

const AGE_RANGES = [['18–24', 22], ['25–34', 41], ['35–44', 25], ['45+', 12]]; // illustrative sample split
const SOURCES = [['Feed', 38], ['Search', 27], ['Shared links', 21], ['Communities', 14]]; // illustrative sample split
const STATUS_LABEL = {
  pending: ['Pending review', 'badge-draft'],
  approved: ['Approved', 'badge-live'],
  rejected: ['Not approved', 'badge-warn'],
  suspended: ['Suspended', 'badge-private'],
};
const SHOWN_ACTIVITY = 5;

export function OrganizerPage({ parts = [], query = {} }) {
  const s = useStore();
  const [a, b] = parts;
  if (!s.organizer || a === 'apply') return html`<${ApplyPage}/>`;
  if (a === undefined || a === 'dashboard') return html`<${DashboardPage}/>`;
  if (a === 'events') return html`<${EventsPage} initialFilter=${query.filter}/>`;
  if (a === 'create') return html`<${EventFormPage} key="new"/>`;
  if (a === 'edit' && b) return html`<${EventFormPage} key=${b} eventId=${b}/>`;
  if (a === 'guests' && b) return html`<${GuestsPage} key=${b} id=${b}/>`;
  if (a === 'audience') return html`<${AudiencePage}/>`;
  if (a === 'settings') return html`<${SettingsPage}/>`;
  return html`<${OrgShell} active="dashboard" title="That page isn’t here" showActions=${false}>
    <${EmptyState} title="Nothing at this address" text="Try the dashboard or your events." action="Go to dashboard" href="#/organizer"/>
  <//>`;
}

// Apply, or re-apply after a rejection. Handle is fixed on re-apply because events are owned by it.
function ApplyPage() {
  const s = useStore();
  const org = s.organizer;
  const reapply = !!org && org.status === 'rejected';
  const [f, setF] = useState(() => ({
    name: reapply ? org.name : '',
    handle: reapply ? org.handle : '',
    type: reapply ? org.type : 'Individual',
    bio: reapply ? org.bio || '' : '',
    city: reapply ? org.city || 'Nairobi' : 'Nairobi',
    hosting: reapply ? org.hosting || '' : '',
  }));
  const [errs, setErrs] = useState({});
  const set = patch => setF(p => ({ ...p, ...patch }));

  if (org && !reapply) {
    return html`<div class="page">
      <${PageHeader} title="Your application is saved" sub="You can manage your organiser account from the dashboard."/>
      <div class="form-actions"><a class="btn btn-primary" href="#/organizer">Go to your dashboard</a></div>
    </div>`;
  }

  const submit = () => {
    const h = reapply ? org.handle : f.handle.trim().toLowerCase();
    const e = {};
    if (f.name.trim().length < 3) e.name = 'Use at least 3 characters.';
    if (!reapply) {
      if (!/^[a-z0-9-]{3,30}$/.test(h)) e.handle = 'Use 3 to 30 lowercase letters, numbers or hyphens.';
      else if (ORGANIZERS.some(o => o.handle === h)) e.handle = 'That handle is already taken in this demo. Try another.';
    }
    if (f.bio.trim().length > 300) e.bio = 'Keep the bio under 300 characters.';
    if (!f.city.trim()) e.city = 'Tell us which city you host in.';
    if (f.hosting.trim().length < 20) e.hosting = `At least 20 characters. You have ${f.hosting.trim().length} so far.`;
    setErrs(e);
    if (Object.keys(e).length) return;
    setState({
      organizer: {
        status: 'pending', handle: h, name: f.name.trim(), type: f.type, bio: f.bio.trim(),
        city: f.city.trim(), hosting: f.hosting.trim(),
        instagram: org ? org.instagram || '' : '', x: org ? org.x || '' : '', website: org ? org.website || '' : '',
        since: org ? org.since : new Date().getFullYear(), reason: '',
      },
    });
    notify('Application received', 'Applications are reviewed by the team. In this demo, it can be approved at #/admin.');
    toast(reapply ? 'Application sent again' : 'Application sent');
  };

  return html`<div class="page page-apply">
    <${PageHeader} title=${reapply ? 'Update and re-apply' : 'Become an organiser'} sub="List events on City Atlas. Applications are reviewed by the team."/>
    ${reapply && html`<div class="notice" role="status"><b>Application not approved</b><p>${org.reason ? 'Reason: ' + org.reason : 'No reason was given.'}</p></div>`}
    <div class="form">
      <${Field} label="Organiser name" hint="The name people see on your events." error=${errs.name}>
        <input class="input" maxlength="60" value=${f.name} onInput=${e => set({ name: e.target.value })}/>
      <//>
      <${Field} label="Handle" hint=${reapply ? 'Fixed, because your events use it.' : 'Lowercase letters, numbers and hyphens. Example: my-studio'} error=${errs.handle}>
        <input class="input" maxlength="30" value=${f.handle} disabled=${reapply} placeholder="your-handle" onInput=${e => set({ handle: e.target.value })}/>
      <//>
      <fieldset>
        <legend class="field-label">Type</legend>
        <div class="chip-row wrap">${ORG_TYPES.map(t => html`<${Chip} on=${f.type === t} onClick=${() => set({ type: t })}>${t}<//>`)}</div>
      </fieldset>
      <${Field} label="Bio" hint="Optional. One or two lines about you or your group." error=${errs.bio}>
        <textarea class="input" rows="3" maxlength="300" value=${f.bio} onInput=${e => set({ bio: e.target.value })}></textarea>
      <//>
      <${Field} label="City" error=${errs.city}>
        <input class="input" maxlength="40" value=${f.city} onInput=${e => set({ city: e.target.value })}/>
      <//>
      <${Field} label="What you host" hint="At least 20 characters. Say what kind of events you run." error=${errs.hosting}>
        <textarea class="input" rows="4" maxlength="500" value=${f.hosting} onInput=${e => set({ hosting: e.target.value })}></textarea>
      <//>
      <p class="notice">Demo only. Don’t add phone numbers, email addresses, ID numbers, bank details or passwords. This demo doesn’t need them.</p>
      <div class="form-actions"><button type="button" class="btn btn-primary btn-block" onClick=${submit}>${reapply ? 'Update and re-apply' : 'Send application'}</button></div>
    </div>
  </div>`;
}

// Real local activity for this organiser's events (their own RSVPs and check-ins). Empty when there is none.
function activityFor(own, s) {
  const out = [];
  own.forEach(e => {
    const r = s.rsvps[e.id];
    if (r && r.status !== 'cancelled') out.push({ at: r.at || 0, text: `You’re on the list for ${e.title}`, tag: 'RSVP' });
    const names = s.checkins[e.id] || [];
    if (names.length) out.push({ at: 0, text: `${names.length} ${names.length === 1 ? 'guest' : 'guests'} checked in for ${e.title}`, tag: 'Check-in' });
  });
  return out.sort((x, y) => y.at - x.at).slice(0, SHOWN_ACTIVITY);
}

function DashboardPage() {
  const s = useStore();
  const org = s.organizer;
  const own = ownEvents(s);
  const st = statsFor(own, s);
  const soon = upcoming(own);
  const acts = activityFor(own, s);

  return html`<${OrgShell} active="dashboard" title=${greeting() + ', ' + org.name} sub="How your events are doing. These numbers come from this browser only.">
    ${!own.length && html`<div class="notice" role="status">
      <b>No events yet</b>
      <p>Create your first event, or load three sample events to see how the pages look. Samples are labelled.</p>
      <div class="form-actions">
        <a class="btn btn-primary" href="#/organizer/create">Create event</a>
        <button type="button" class="btn btn-secondary" onClick=${() => { loadSampleEvents(org.handle); toast('Sample events loaded'); }}>Load sample events</button>
      </div>
    </div>`}
    ${own.some(e => e.sample) && html`<p class="notice">Sample events are counted in these numbers. They are invented for the demo.</p>`}

    <div class="grid-stats">
      <${Stat} icon="users" label="RSVPs" value=${st.rsvps} note="People going, across your events"/>
      <${Stat} icon="heart" label="Engagement rate" value=${st.rate + '%'} note="(going + saves) ÷ views"/>
      <${Stat} icon="eye" label="Profile views" value=${st.views} note="Views of your events"/>
      <${Stat} icon="ticket" label="Ticket revenue (KES)" value=${st.revenue.toLocaleString('en-KE')} note="Price × people going"/>
    </div>

    <div class="grid-2">
      <section class="panel">
        <h2>RSVPs by weekday</h2>
        <p class="muted">${st.rsvps ? 'Sample trend. Shared across the week from your total, because this demo doesn’t track days.' : 'No RSVPs yet, so every day is zero.'}</p>
        <${Bars} data=${weekBars(st.rsvps)}/>
      </section>
      <section class="panel">
        <h2>Upcoming</h2>
        ${soon.length
          ? html`<div class="list">${soon.map(e => {
            const g = goingFor(e, s);
            const pct = e.capacity > 0 ? Math.round((g / e.capacity) * 100) : 0;
            return html`<div class="list-row" key=${e.id}>
              <div class="list-main"><b>${e.title}</b><span>${dayLabel(e.date)} · ${timeLabel(e.time)}</span><span class="list-badges">${statusBadges(e)}</span></div>
              <div class="list-main"><${Meter} label="Sales" value=${Math.min(100, pct)}/><small class="muted">Waitlist: ${Math.max(0, g - e.capacity)}</small></div>
            </div>`;
          })}</div>`
          : html`<p class="muted">No upcoming events.</p>`}
      </section>
    </div>

    <section class="panel">
      <h2>Recent activity</h2>
      ${acts.length
        ? html`<div class="list">${acts.map(x => html`<div class="list-row"><div class="list-main"><b>${x.text}</b><span>${x.tag}</span></div></div>`)}</div>`
        : own.length
          ? html`<p class="notice">Sample entries. Not real activity.</p>
            <div class="list">${SAMPLE_GUESTS.slice(0, 3).map((n, i) => html`<div class="list-row"><div class="list-main"><b>${n} RSVP’d for ${own[i % own.length].title}</b><span>Sample entry</span></div></div>`)}</div>`
          : html`<p class="muted">Nothing yet. RSVPs and check-ins for your events will show here.</p>`}
    </section>
  <//>`;
}

function AudiencePage() {
  const s = useStore();
  const own = ownEvents(s);
  const on = own.length > 0;
  const going = own.reduce((n, e) => n + goingFor(e, s), 0);
  const followers = on ? 24 + own.length * 9 + going : 0;
  const note = on ? 'Illustrative' : 'Starts with your first event';

  return html`<${OrgShell} active="audience" title="Audience" sub="Who comes back, and how they found you.">
    ${on
      ? html`<p class="notice">Illustrative sample data. This demo doesn’t track audiences, so these figures are invented.</p>`
      : html`<p class="notice">No events yet, so there is nothing to show. Audience figures start once you have events.</p>`}
    <div class="grid-stats">
      <${Stat} icon="users" label="Total followers" value=${followers} note=${note}/>
      <${Stat} icon="user" label="Return attendee rate" value=${on ? '31%' : '0%'} note=${note}/>
      <${Stat} icon="chart" label="Audience growth" value=${on ? '+12%' : '0%'} note=${on ? 'Illustrative, last 30 days' : note}/>
    </div>
    <div class="grid-2">
      <section class="panel">
        <h2>Age ranges</h2>
        ${AGE_RANGES.map(([label, v]) => html`<${Meter} key=${label} label=${label} value=${on ? v : 0}/>`)}
      </section>
      <section class="panel">
        <h2>Where they found you</h2>
        ${SOURCES.map(([label, v]) => html`<${Meter} key=${label} label=${label} value=${on ? v : 0}/>`)}
      </section>
    </div>
  <//>`;
}

function SettingsPage() {
  const s = useStore();
  const org = s.organizer;
  const [f, setF] = useState(() => ({
    name: org.name, bio: org.bio || '', type: org.type || 'Individual',
    instagram: org.instagram || '', x: org.x || '', website: org.website || '',
  }));
  const [errs, setErrs] = useState({});
  const set = patch => setF(p => ({ ...p, ...patch }));

  const save = () => {
    const e = {};
    if (f.name.trim().length < 3) e.name = 'Use at least 3 characters.';
    if (f.bio.trim().length > 300) e.bio = 'Keep the bio under 300 characters.';
    if (f.website.trim() && !safeUrl(f.website)) e.website = 'Start with http:// or https://';
    setErrs(e);
    if (Object.keys(e).length) return;
    setState(st => ({
      organizer: {
        ...st.organizer,
        name: f.name.trim(), bio: f.bio.trim(), type: f.type,
        instagram: cleanHandle(f.instagram), x: cleanHandle(f.x), website: f.website.trim(),
      },
    }));
    toast('Profile saved');
  };

  return html`<${OrgShell} active="settings" title="Settings" sub="Your public profile and your demo plan.">
    <div class="grid-2">
      <section class="panel">
        <h2>Public profile</h2>
        <div class="form">
          <${Field} label="Organiser name" error=${errs.name}>
            <input class="input" maxlength="60" value=${f.name} onInput=${e => set({ name: e.target.value })}/>
          <//>
          <fieldset>
            <legend class="field-label">Type</legend>
            <div class="chip-row wrap">${ORG_TYPES.map(t => html`<${Chip} on=${f.type === t} onClick=${() => set({ type: t })}>${t}<//>`)}</div>
          </fieldset>
          <${Field} label="Bio" error=${errs.bio}>
            <textarea class="input" rows="3" maxlength="300" value=${f.bio} onInput=${e => set({ bio: e.target.value })}></textarea>
          <//>
          <${Field} label="Instagram handle" hint="Shown as plain text, not a link.">
            <input class="input" maxlength="30" value=${f.instagram} onInput=${e => set({ instagram: e.target.value })}/>
          <//>
          <${Field} label="X handle" hint="Shown as plain text, not a link.">
            <input class="input" maxlength="30" value=${f.x} onInput=${e => set({ x: e.target.value })}/>
          <//>
          <${Field} label="Website" hint="Optional. Must start with http:// or https://" error=${errs.website}>
            <input class="input" maxlength="200" value=${f.website} onInput=${e => set({ website: e.target.value })}/>
          <//>
          <div class="form-actions"><button type="button" class="btn btn-primary" onClick=${save}>Save profile</button></div>
          <a class="link-btn" href=${'#/host/' + org.handle}>View your public profile</a>
        </div>
      </section>
      <section class="panel">
        <h2>Account</h2>
        <p><b>Handle</b> @${org.handle}. Handles can’t be changed in this demo.</p>
        <p><b>Plan</b> Demo plan</p>
        <p class="muted">Billing is not part of the demo.</p>
      </section>
    </div>
  <//>`;
}

// Manual ticket check. There is no camera. A valid ticket is marked used on this device.
export function ScannerPage() {
  const s = useStore();
  const [code, setCode] = useState('');
  const [result, setResult] = useState(null);

  const check = ev => {
    ev.preventDefault();
    const c = code.trim().toUpperCase();
    if (!c) { setResult({ ok: false, title: 'Enter a ticket code', text: 'Codes look like CA-XXXXXXXX.' }); return; }
    const hit = Object.entries(s.rsvps).find(([, t]) => t.code === c);
    if (!hit) { setResult({ ok: false, title: 'Not a valid ticket', text: 'Check the code and try again.' }); return; }
    const [id, t] = hit;
    const found = getEvent(id, s);
    const what = found ? found.title : 'An event that is no longer listed';
    const guests = t.guests || 1;
    if (t.status === 'cancelled') { setResult({ ok: false, title: 'Ticket cancelled', text: what }); return; }
    if (t.status === 'used') { setResult({ ok: false, title: 'Already used', text: what }); return; }
    setState(st => ({ rsvps: { ...st.rsvps, [id]: { ...st.rsvps[id], status: 'used' } } }));
    setResult({ ok: true, title: 'Valid ticket', text: `${what} · ${guests} ${guests === 1 ? 'guest' : 'guests'}` });
  };

  return html`<div class="page page-scan">
    <${PageHeader} title="Scan tickets" sub="There is no camera in this demo. Type the code from a ticket instead." backTo=${s.organizer ? '/organizer' : '/'}/>
    <section class="panel">
      <form class="form" onSubmit=${check}>
        <${Field} label="Ticket code" hint="You can copy a code from a ticket in My Events on this device.">
          <input class="input" placeholder="CA-XXXXXXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" value=${code} onInput=${e => setCode(e.target.value)}/>
        <//>
        <div class="form-actions"><button type="submit" class="btn btn-primary">Check ticket</button></div>
      </form>
      ${result && html`<div class=${'scan-result ' + (result.ok ? 'ok' : 'bad')} role="status"><b>${result.title}</b><span>${result.text}</span></div>`}
    </section>
    ${!s.organizer && html`<p class="muted">Ticket checks are for organisers. <a href="#/organizer/apply">Become an organiser</a> to run events.</p>`}
  </div>`;
}

// Public host profile. Plain-text social handles. The website is linked only when it is http or https.
export function PublicOrganizerPage({ handle }) {
  const s = useStore();
  const o = getOrganizer(handle, s);
  if (!o) {
    return html`<div class="page"><${EmptyState} title="We couldn’t find that host" text="Check the link, or browse events to find hosts." action="Back to Explore" href="#/"/></div>`;
  }
  const today = todayIso();
  const mine = publicEvents(s).filter(e => e.organizer === o.handle);
  const next = mine.filter(e => e.date >= today).sort(byDate);
  const past = mine.filter(e => e.date < today).sort((x, y) => byDate(y, x));
  const site = safeUrl(o.website);
  const insta = cleanHandle(o.instagram);
  const xh = cleanHandle(o.x);

  return html`<div class="page page-host">
    <header class="profile-head">
      <div class="avatar avatar-lg">${o.name.slice(0, 1).toUpperCase()}</div>
      <div>
        <h1>${o.name}</h1>
        <p class="muted">@${o.handle}</p>
        <p>${o.type} · Hosting since ${o.since}</p>
      </div>
    </header>
    ${o.bio && html`<p class="lead">${o.bio}</p>`}
    ${(insta || xh || site) && html`<section class="panel detail-list">
      ${insta && html`<p><b>Instagram</b> @${insta}</p>`}
      ${xh && html`<p><b>X</b> @${xh}</p>`}
      ${site && html`<p><b>Website</b> <a href=${site} target="_blank" rel="noopener noreferrer">${site}</a></p>`}
    </section>`}
    <h2>Coming up</h2>
    ${next.length
      ? html`<div class="card-grid">${next.map(e => html`<${EventCard} key=${e.id} event=${e}/>`)}</div>`
      : html`<p class="muted">Nothing scheduled right now.</p>`}
    ${past.length > 0 && html`<h2>Past events</h2><div class="card-grid">${past.map(e => html`<${EventCard} key=${e.id} event=${e}/>`)}</div>`}
  </div>`;
}

// Demo admin. Anyone can open it. It shows the one application saved in this browser.
export function AdminPage() {
  const s = useStore();
  const o = s.organizer;
  const [sheet, setSheet] = useState(null); // 'reject' | 'suspend' | null
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');

  const decide = (patch, title, text, msg) => {
    setState(st => ({ organizer: { ...st.organizer, ...patch } }));
    notify(title, text);
    toast(msg);
  };
  const open = kind => { setReason(''); setErr(''); setSheet(kind); };
  const approve = msg => decide({ status: 'approved', reason: '' }, 'Application approved', 'You can publish events now. This is a demo decision.', msg);
  const reject = () => {
    const r = reason.trim();
    if (r.length < 5) { setErr('Add a short reason, at least 5 characters, so the organiser knows what to fix.'); return; }
    decide({ status: 'rejected', reason: r }, 'Application not approved', 'Reason: ' + r, 'Application rejected');
    setSheet(null);
  };
  const suspend = () => {
    const r = reason.trim();
    decide({ status: 'suspended', reason: r }, 'Account suspended', r ? 'Reason: ' + r : 'Publishing is paused for this demo account.', 'Organiser suspended');
    setSheet(null);
  };

  const [statusText, statusCls] = o ? (STATUS_LABEL[o.status] || ['Unknown', 'badge-draft']) : ['', ''];

  return html`<div class="page page-admin">
    <${PageHeader} title="Organiser applications" sub="Demo admin. Anyone can open this; there is no real moderation." backTo="/"/>
    ${!o && html`<${EmptyState} icon="shield" title="No application in this browser" text="Applications are saved in this browser only. Apply as an organiser first." action="Become an organiser" href="#/organizer/apply"/>`}
    ${o && html`<section class="panel">
      <div class="list-row">
        <div class="list-main"><b>${o.name}</b><span>@${o.handle} · ${o.type} · ${o.city || 'Nairobi'}</span></div>
        <span class=${'badge ' + statusCls}>${statusText}</span>
      </div>
      <p><b>What they host</b></p>
      <p>${o.hosting || 'Not given.'}</p>
      <p><b>Bio</b></p>
      <p>${o.bio || 'Not given.'}</p>
      ${o.reason && html`<p class="notice"><b>Last reason</b> ${o.reason}</p>`}
      <div class="form-actions">
        ${o.status === 'pending' && html`<button type="button" class="btn btn-primary" onClick=${() => approve('Application approved')}>Approve</button>`}
        ${o.status === 'pending' && html`<button type="button" class="btn btn-danger" onClick=${() => open('reject')}>Reject</button>`}
        ${o.status === 'rejected' && html`<button type="button" class="btn btn-primary" onClick=${() => approve('Application approved')}>Approve anyway</button>`}
        ${o.status === 'approved' && html`<button type="button" class="btn btn-danger" onClick=${() => open('suspend')}>Suspend</button>`}
        ${o.status === 'suspended' && html`<button type="button" class="btn btn-primary" onClick=${() => approve('Organiser reinstated')}>Reinstate</button>`}
      </div>
    </section>`}
    ${sheet === 'reject' && html`<${Sheet} title="Reject application" onClose=${() => setSheet(null)} footer=${html`<button type="button" class="btn btn-ghost" onClick=${() => setSheet(null)}>Cancel</button><button type="button" class="btn btn-danger" onClick=${reject}>Reject application</button>`}>
      <${Field} label="Reason, shown to the organiser" error=${err}>
        <textarea class="input" rows="3" maxlength="300" value=${reason} onInput=${e => setReason(e.target.value)}></textarea>
      <//>
    <//>`}
    ${sheet === 'suspend' && html`<${Sheet} title="Suspend organiser" onClose=${() => setSheet(null)} footer=${html`<button type="button" class="btn btn-ghost" onClick=${() => setSheet(null)}>Cancel</button><button type="button" class="btn btn-danger" onClick=${suspend}>Suspend</button>`}>
      <p>Publishing stops until you reinstate them. In this demo, events that are already live stay visible.</p>
      <${Field} label="Reason (optional)">
        <textarea class="input" rows="2" maxlength="300" value=${reason} onInput=${e => setReason(e.target.value)}></textarea>
      <//>
    <//>`}
  </div>`;
}
