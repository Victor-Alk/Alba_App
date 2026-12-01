// Organiser events: the month view and list, and the create/edit form.
// Publishing needs every required field and an approved organiser account. Drafts need only a name.
import { html, useState } from '../lib.js';
import { useStore, upsertEvent, deleteEvent } from '../store.js';
import { isoDate, CATEGORIES, MOODS, AUDIENCES, NEIGHBOURHOODS } from '../data.js';
import { parseDate, dayLabel, timeLabel } from '../format.js';
import { Icon, Chip, Sheet, EmptyState, Field, toast } from '../ui.js';
import { go } from '../router.js';
import { OrgShell, ownEvents, goingFor, statusBadges, loadSampleEvents, todayIso, addDays } from './organizer-shared.js';

const FILTERS = [['all', 'All'], ['live', 'Live'], ['drafts', 'Drafts'], ['past', 'Past'], ['private', 'Private']];
const VISIBILITY = [['public', 'Public'], ['invite', 'Invite only'], ['group', 'Group only']];
const TICKETS = [['free', 'Free'], ['paid', 'Paid'], ['donation', 'Donation']];
const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MAX_PHOTO_PX = 1000;

const isPast = e => e.date < todayIso();
const newId = () => 'my-' + Date.now().toString(36);

function inFilter(e, f) {
  if (f === 'live') return e.status === 'live' && !isPast(e);
  if (f === 'drafts') return e.status === 'draft';
  if (f === 'past') return isPast(e);
  if (f === 'private') return e.visibility !== 'public';
  return true;
}

export function EventsPage({ initialFilter }) {
  const s = useStore();
  const today = new Date();
  const [month, setMonth] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [day, setDay] = useState(null);
  const [filter, setFilter] = useState(FILTERS.some(([v]) => v === initialFilter) ? initialFilter : 'all');
  const [doomed, setDoomed] = useState(null);
  const mine = ownEvents(s);
  const shown = mine.filter(e => inFilter(e, filter) && (!day || e.date === day));
  const offset = month.getDay();
  const cells = Array.from({ length: 42 }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i - offset + 1));
  const monthKey = isoDate(month).slice(0, 7);
  const monthCount = mine.filter(e => e.date.slice(0, 7) === monthKey).length;
  const todayKey = todayIso();
  const shift = n => { setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1)); setDay(null); };
  const loadSamples = () => { loadSampleEvents(s.organizer.handle); toast('Sample events loaded. Each one is labelled Sample.'); };

  return html`<${OrgShell} active="events" title="Your events" sub="Plan, publish and look after what you host.">
    ${!mine.length && html`<div class="empty">
      <div class="empty-icon"><${Icon} name="calendar" size=${30}/></div>
      <h3>No events yet</h3>
      <p>Create one, or load three sample events to see how the pages look.</p>
      <div class="form-actions"><a class="btn btn-primary" href="#/organizer/create">Create event</a><button type="button" class="btn btn-secondary" onClick=${loadSamples}>Load sample events</button></div>
    </div>`}
    <section class="calendar-card">
      <div class="calendar-side">
        <div class="calendar-nav">
          <button type="button" class="icon-btn" aria-label="Previous month" onClick=${() => shift(-1)}><${Icon} name="left"/></button>
          <b>${month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</b>
          <button type="button" class="icon-btn" aria-label="Next month" onClick=${() => shift(1)}><${Icon} name="right"/></button>
        </div>
        <p class="muted">${monthCount} ${monthCount === 1 ? 'event' : 'events'} this month.</p>
        ${day && html`<button type="button" class="link-btn" onClick=${() => setDay(null)}>Show all dates</button>`}
      </div>
      <div class="calendar-grid">
        ${WEEKDAYS.map(d => html`<span class="cal-dow">${d}</span>`)}
        ${cells.map(d => {
          const iso = isoDate(d);
          const has = mine.some(e => e.date === iso);
          const cls = ['cal-day', d.getMonth() !== month.getMonth() && 'outside', iso === todayKey && 'today', iso === day && 'selected'].filter(Boolean).join(' ');
          return html`<button type="button" class=${cls} aria-pressed=${iso === day} aria-label=${d.toDateString() + (has ? ', has your events' : '')} onClick=${() => setDay(iso === day ? null : iso)}>${d.getDate()}${has && html`<i class="cal-dot"></i>`}</button>`;
        })}
      </div>
    </section>

    <section>
      <header class="section-head"><div><h2>${day ? parseDate(day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) : 'All your events'}</h2></div></header>
      <div class="chip-row wrap" role="group" aria-label="Filter events">${FILTERS.map(([v, l]) => html`<${Chip} on=${filter === v} onClick=${() => setFilter(v)}>${l}<//>`)}</div>
      ${shown.length
        ? html`<div class="list">${shown.map(e => html`<div class="list-row" key=${e.id}>
            <div class="list-main">
              <b>${e.title}</b>
              <span>${dayLabel(e.date)} · ${timeLabel(e.time)} · ${e.neighbourhood}</span>
              <span class="list-badges">${statusBadges(e)}</span>
              <small class="muted">${goingFor(e, s)} of ${e.capacity} going</small>
            </div>
            <div class="list-actions">
              <a class="btn btn-secondary" href=${'#/organizer/edit/' + e.id}>Edit</a>
              <a class="btn btn-ghost" href=${'#/organizer/guests/' + e.id}>Guests</a>
              <button type="button" class="btn btn-danger" onClick=${() => setDoomed(e)}>Delete</button>
            </div>
          </div>`)}</div>`
        : (mine.length ? html`<${EmptyState} icon="calendar" title="Nothing matches" text="Try another filter, or pick a different day." action="Show all" onClick=${() => { setDay(null); setFilter('all'); }}/>` : null)}
    </section>

    ${doomed && html`<${Sheet} title="Delete this event?" onClose=${() => setDoomed(null)} footer=${html`<button type="button" class="btn btn-ghost" onClick=${() => setDoomed(null)}>Keep it</button><button type="button" class="btn btn-danger" onClick=${() => { deleteEvent(doomed.id); toast('Event deleted'); setDoomed(null); }}>Delete event</button>`}>
      <p><b>${doomed.title}</b> will be removed from this browser.</p>
      <p>This can’t be undone.</p>
    <//>`}
  <//>`;
}

function blankForm() {
  return { title: '', hook: '', about: '', date: '', time: '', neighbourhood: '', venue: '', capacity: '', priceType: 'free', price: '', categories: [], moods: [], audiences: [], visibility: 'public', image: '' };
}

function fromEvent(e) {
  if (!e) return blankForm();
  return {
    title: e.title, hook: e.hook, about: e.about, date: e.date, time: e.time, neighbourhood: e.neighbourhood, venue: e.venue,
    capacity: String(e.capacity), priceType: e.priceType, price: e.price ? String(e.price) : '',
    categories: [...e.categories], moods: [...e.moods], audiences: [...(e.audiences || [])],
    visibility: e.visibility, image: e.image || '',
  };
}

// Builds the stored event from the form. Every field the other pages read is set. Empty draft fields get safe defaults.
function buildEvent(f, status, existing, handle, id) {
  const hood = NEIGHBOURHOODS[f.neighbourhood] ? f.neighbourhood : 'Westlands';
  const n = NEIGHBOURHOODS[hood];
  const ev = {
    id, title: f.title.trim(), hook: f.hook.trim(), about: f.about.trim(),
    categories: [...f.categories], moods: [...f.moods], audiences: [...f.audiences],
    neighbourhood: hood, venue: f.venue.trim(), lat: n.lat, lng: n.lng,
    date: f.date || isoDate(addDays(new Date(), 7)), time: f.time || '18:00',
    price: f.priceType === 'paid' ? Math.max(0, Math.round(Number(f.price) || 0)) : 0,
    priceType: f.priceType,
    capacity: Math.max(0, Math.floor(Number(f.capacity) || 0)),
    going: existing ? existing.going : 0,
    organizer: handle,
    popularity: existing ? existing.popularity : 0,
    highlights: existing ? existing.highlights : [],
    visibility: f.visibility, status,
    views: existing ? existing.views : 0,
    saves: existing ? existing.saves : 0,
    shares: existing ? existing.shares : 0,
  };
  if (f.image) ev.image = f.image;
  if (existing && existing.sample) ev.sample = true;
  return ev;
}

// Returns the list of missing items. An empty list means the event can be published.
function publishProblems(f, org) {
  const p = [];
  if (!f.title.trim()) p.push('Event name');
  if (!f.hook.trim()) p.push('The “Why go?” hook');
  if (!f.about.trim()) p.push('Longer description');
  if (!f.date) p.push('Date');
  else if (f.date < todayIso()) p.push('Date: today or later');
  if (!f.time) p.push('Start time');
  if (!NEIGHBOURHOODS[f.neighbourhood]) p.push('Neighbourhood');
  if (!f.venue.trim()) p.push('Venue name');
  if (!(Math.floor(Number(f.capacity)) >= 1)) p.push('Capacity (at least 1)');
  if (f.priceType === 'paid' && !(Math.round(Number(f.price)) > 0)) p.push('Price in KES');
  if (!f.categories.length) p.push('At least one category');
  if (!f.moods.length) p.push('At least one mood');
  if (org.status !== 'approved') p.push('Approval: publishing unlocks once your organiser application is approved');
  return p;
}

// Reads a photo on this device only, then scales it down on a canvas to a JPEG data URL.
function readPhoto(file, done, fail) {
  if (!file.type.startsWith('image/')) { fail('That file isn’t an image. Try a JPEG or PNG.'); return; }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    const w0 = img.naturalWidth || 1, h0 = img.naturalHeight || 1;
    const k = Math.min(1, MAX_PHOTO_PX / Math.max(w0, h0));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w0 * k));
    canvas.height = Math.max(1, Math.round(h0 * k));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    done(canvas.toDataURL('image/jpeg', 0.85));
  };
  img.onerror = () => { URL.revokeObjectURL(url); fail('That image couldn’t be read. Try another photo.'); };
  img.src = url;
}

function chipGroup(label, items, key, f, toggleIn) {
  return html`<fieldset>
    <legend class="field-label">${label}</legend>
    <div class="chip-row wrap">${items.map(([v, l]) => html`<${Chip} on=${f[key].includes(v)} onClick=${() => toggleIn(key, v)}>${l}<//>`)}</div>
  </fieldset>`;
}

export function EventFormPage({ eventId }) {
  const s = useStore();
  const org = s.organizer;
  const existing = eventId && org ? s.created.find(e => e.id === eventId && e.organizer === org.handle) : null;
  const [f, setF] = useState(() => fromEvent(existing));
  const [missing, setMissing] = useState([]);
  const [photoErr, setPhotoErr] = useState('');
  const set = patch => setF(p => ({ ...p, ...patch }));
  const toggleIn = (key, v) => setF(p => ({ ...p, [key]: p[key].includes(v) ? p[key].filter(x => x !== v) : [...p[key], v] }));

  if (eventId && !existing) {
    return html`<div class="page"><${EmptyState} title="We couldn’t find that event" text="It may have been removed, or it isn’t one of yours." action="Back to your events" href="#/organizer/events"/></div>`;
  }

  const saveDraft = () => {
    if (!f.title.trim()) { setMissing(['Event name. Drafts need only this.']); return; }
    setMissing([]);
    const ev = buildEvent(f, 'draft', existing, org.handle, existing ? existing.id : newId());
    upsertEvent(ev);
    toast('Draft saved');
    if (existing) setF(fromEvent(ev));
    else go('/organizer/edit/' + ev.id);
  };

  const publish = () => {
    const problems = publishProblems(f, org);
    if (problems.length) { setMissing(problems); return; }
    setMissing([]);
    const ev = buildEvent(f, 'live', existing, org.handle, existing ? existing.id : newId());
    upsertEvent(ev);
    toast(ev.visibility === 'public' ? 'Published. It’s on Explore now.' : 'Published. It isn’t listed on Explore.');
    go('/organizer/events');
  };

  const onPhoto = e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    readPhoto(file, image => { setPhotoErr(''); set({ image }); }, msg => setPhotoErr(msg));
  };

  return html`<${OrgShell} active="events" title="Fill in the details. We’ll make it look good." sub=${existing ? 'Editing: ' + existing.title : 'A new event. You can save a draft at any time.'} backTo="/organizer/events" showActions=${false}>
    <div class="form">
      ${existing && existing.status === 'live' && html`<p class="notice">This event is live. Saving as a draft takes it off Explore.</p>`}
      ${org.status !== 'approved' && html`<p class="muted">You can save drafts now. Publishing unlocks once approved.</p>`}

      <section class="panel">
        <h2>The basics</h2>
        <${Field} label="Event name" hint="Plain and specific works best.">
          <input class="input" maxlength="90" value=${f.title} onInput=${e => set({ title: e.target.value })}/>
        <//>
        <${Field} label="“Why go?” hook" hint="One line that tells someone why it is worth the trip.">
          <input class="input" maxlength="120" value=${f.hook} onInput=${e => set({ hook: e.target.value })}/>
        <//>
        <${Field} label="Longer description">
          <textarea class="input" rows="5" maxlength="1200" value=${f.about} onInput=${e => set({ about: e.target.value })}></textarea>
        <//>
      </section>

      <section class="panel">
        <h2>When and where</h2>
        <div class="form-row">
          <${Field} label="Date" hint="Today or later to publish.">
            <input class="input" type="date" min=${todayIso()} value=${f.date} onInput=${e => set({ date: e.target.value })}/>
          <//>
          <${Field} label="Start time">
            <input class="input" type="time" value=${f.time} onInput=${e => set({ time: e.target.value })}/>
          <//>
        </div>
        <${Field} label="Neighbourhood">
          <select class="input" value=${f.neighbourhood} onChange=${e => set({ neighbourhood: e.target.value })}>
            <option value="">Choose an area</option>
            ${Object.keys(NEIGHBOURHOODS).map(h => html`<option value=${h}>${h}</option>`)}
          </select>
        <//>
        <${Field} label="Venue name">
          <input class="input" maxlength="80" value=${f.venue} onInput=${e => set({ venue: e.target.value })}/>
        <//>
        <${Field} label="Capacity" hint="How many people can come.">
          <input class="input" type="number" min="1" inputmode="numeric" value=${f.capacity} onInput=${e => set({ capacity: e.target.value })}/>
        <//>
      </section>

      <section class="panel">
        <h2>Tickets</h2>
        <fieldset>
          <legend class="field-label">Ticket type</legend>
          <div class="chip-row wrap">${TICKETS.map(([v, l]) => html`<${Chip} on=${f.priceType === v} onClick=${() => set({ priceType: v })}>${l}<//>`)}</div>
        </fieldset>
        ${f.priceType === 'paid' && html`<${Field} label="Price per person (KES)" hint="No money is taken in this demo.">
          <input class="input" type="number" min="1" inputmode="numeric" value=${f.price} onInput=${e => set({ price: e.target.value })}/>
        <//>`}
        ${f.priceType === 'donation' && html`<p class="muted">Donation events don’t show a price. No money is taken in this demo.</p>`}
      </section>

      <section class="panel">
        <h2>What it’s like</h2>
        ${chipGroup('Categories', CATEGORIES.map(c => [c, c]), 'categories', f, toggleIn)}
        ${chipGroup('Mood', MOODS.map(m => [m, m]), 'moods', f, toggleIn)}
        ${chipGroup('Who it suits (optional)', AUDIENCES.map(a => [a.id, a.label]), 'audiences', f, toggleIn)}
      </section>

      <section class="panel">
        <h2>Photo (optional)</h2>
        <div class="photo-drop">
          <input type="file" accept="image/*" aria-label="Choose an event photo" onChange=${onPhoto}/>
          <b>${f.image ? 'Choose a different photo' : 'Choose a photo'}</b>
          <small>Upload a real photo. No stock images. Real place, real thing.</small>
        </div>
        ${photoErr && html`<p class="field-error" role="alert">${photoErr}</p>`}
        ${f.image && html`<div class="photo-preview">
          <img src=${f.image} alt="Your event photo, as it will appear"/>
          <button type="button" class="link-btn" onClick=${() => set({ image: '' })}>Remove photo</button>
        </div>`}
      </section>

      <section class="panel">
        <h2>Who can see it</h2>
        <fieldset>
          <legend class="field-label">Visibility</legend>
          <div class="chip-row wrap">${VISIBILITY.map(([v, l]) => html`<${Chip} on=${f.visibility === v} onClick=${() => set({ visibility: v })}>${l}<//>`)}</div>
        </fieldset>
        <p class="muted">Only public events are listed on Explore, and only once they are published.</p>
      </section>

      ${missing.length > 0 && html`<div class="notice" role="alert"><b>Still needed</b><ul>${missing.map(m => html`<li>${m}</li>`)}</ul></div>`}
      <div class="form-actions">
        <button type="button" class="btn btn-secondary" onClick=${saveDraft}>Save draft</button>
        <button type="button" class="btn btn-primary" onClick=${publish}>Publish</button>
      </div>
      <p class="fine">Demo only. Events stay in this browser. Nothing is sent to anyone.</p>
    </div>
  <//>`;
}
