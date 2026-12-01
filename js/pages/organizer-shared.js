// Shared bits for the organiser pages: state helpers, stats, sample events, the page shell and CSV export.
// Demo only. Everything here is kept in this browser.
import { html } from '../lib.js';
import { isoDate, NEIGHBOURHOODS } from '../data.js';
import { useStore, upsertEvent } from '../store.js';
import { PageHeader } from '../ui.js';

export const ORG_TYPES = ['Individual', 'Organisation'];
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
// Share of RSVPs per weekday. Only used for the labelled sample trend. Sums to 100.
const WEEK_SHARE = [11, 12, 13, 14, 16, 19, 15];

export const todayIso = () => isoDate(new Date());
export const addDays = (from, n) => { const d = new Date(from); d.setDate(d.getDate() + n); return d; };
export const byDate = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);
export const cleanHandle = v => String(v || '').trim().replace(/^@+/, '').slice(0, 30);

// Only http and https links are allowed. Anything else gives an empty string.
export function safeUrl(u) {
  try {
    const url = new URL(String(u || '').trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch { return ''; }
}

// Events this browser's organiser owns, soonest first.
export const ownEvents = s => s.organizer ? s.created.filter(e => e.organizer === s.organizer.handle).sort(byDate) : [];

// Seeded going count plus this browser's own RSVP (if not cancelled). Counted the same way the event page counts places.
export function goingFor(e, s) {
  const r = s.rsvps[e.id];
  return (e.going || 0) + (r && r.status !== 'cancelled' ? (r.guests || 1) : 0);
}

export function statsFor(own, s) {
  let rsvps = 0, revenue = 0, views = 0, engaged = 0;
  own.forEach(e => {
    const g = goingFor(e, s);
    rsvps += g;
    revenue += (e.price || 0) * g;
    views += e.views || 0;
    engaged += g + (e.saves || 0);
  });
  return { rsvps, revenue, views, rate: views ? Math.round((engaged / views) * 100) : 0 };
}

export const weekBars = total => WEEK.map((label, i) => ({ label, value: Math.round((total * WEEK_SHARE[i]) / 100) }));

export function statusBadges(e) {
  const out = [];
  if (e.status === 'draft') out.push(html`<span class="badge badge-draft">Draft</span>`);
  else if (e.status === 'cancelled') out.push(html`<span class="badge badge-warn">Cancelled</span>`);
  else if (e.date < todayIso()) out.push(html`<span class="badge badge-past">Past</span>`);
  else out.push(html`<span class="badge badge-live">Live</span>`);
  if (e.visibility === 'invite') out.push(html`<span class="badge badge-private">Invite only</span>`);
  if (e.visibility === 'group') out.push(html`<span class="badge badge-private">Group only</span>`);
  return out;
}

// Three clearly labelled sample events. Ids are fixed, so loading them again updates rather than duplicates.
export function sampleEventsFor(handle) {
  const mk = (id, title, hood, o) => {
    const n = NEIGHBOURHOODS[hood];
    return {
      id, title: 'Sample: ' + title, hook: o.hook, about: o.about,
      categories: o.categories, moods: o.moods, audiences: o.audiences,
      neighbourhood: hood, venue: o.venue, lat: n.lat, lng: n.lng,
      date: isoDate(addDays(new Date(), o.days)), time: o.time,
      price: o.price, priceType: o.price ? 'paid' : 'free',
      capacity: o.capacity, going: o.going, organizer: handle, popularity: 50,
      highlights: [{ icon: 'sparkles', title: 'Sample only', text: 'Invented for this demo. Delete it when you are done.' }],
      visibility: o.visibility, status: o.status,
      views: o.going * 9, saves: o.going, shares: 2, sample: true,
    };
  };
  return [
    mk('my-sample-live', 'Listening Night', 'Kilimani', {
      hook: 'A small room, a good record, and nobody talking over the music.',
      about: 'An invented sample event, so you can see how a live listing looks on Explore. Delete it when you are done.',
      categories: ['Live Music'], moods: ['Intimate', 'Cozy'], audiences: ['solo', 'groups'],
      venue: 'Sample venue, Kilimani', days: 7, time: '19:30', price: 500, capacity: 40, going: 18,
      visibility: 'public', status: 'live',
    }),
    mk('my-sample-draft', 'Morning Walk', 'Karen', {
      hook: 'A slow morning walk, planned but not yet on Explore.',
      about: 'An invented sample draft. Drafts stay in this browser until you publish them.',
      categories: ['Outdoors'], moods: ['Chill', 'Relaxed'], audiences: ['solo', 'beginners'],
      venue: 'Sample meeting point, Karen', days: 14, time: '08:00', price: 0, capacity: 25, going: 0,
      visibility: 'public', status: 'draft',
    }),
    mk('my-sample-invite', 'Private Supper', 'Lavington', {
      hook: 'A small table for people who were invited.',
      about: 'An invented sample invite-only event. It does not appear on Explore.',
      categories: ['Food & Drink'], moods: ['Intimate'], audiences: ['groups'],
      venue: 'Sample home, Lavington', days: 21, time: '19:00', price: 0, capacity: 10, going: 8,
      visibility: 'invite', status: 'live',
    }),
  ];
}
export function loadSampleEvents(handle) { sampleEventsFor(handle).forEach(e => upsertEvent(e)); }

// CSV cells are quoted, quotes are doubled, and cells starting with = + - @ (or a tab or CR) get a leading quote.
const csvCell = v => {
  let t = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
};
export function downloadCsv(filename, rows) {
  const csv = rows.map(r => r.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const TABS = [
  ['dashboard', 'Dashboard', '#/organizer'],
  ['events', 'Events', '#/organizer/events'],
  ['audience', 'Audience', '#/organizer/audience'],
  ['settings', 'Settings', '#/organizer/settings'],
];

export function OrgBanner({ org }) {
  if (org.status === 'pending') return html`<div class="notice" role="status">
    <b>Application in review</b>
    <p>Applications are reviewed by the team. You can save drafts now. Publishing unlocks once approved.</p>
    <p class="muted">In this demo, it can be approved at <a href="#/admin">#/admin</a>.</p>
  </div>`;
  if (org.status === 'rejected') return html`<div class="notice" role="status">
    <b>Application not approved</b>
    <p>${org.reason ? 'Reason: ' + org.reason : 'No reason was given.'}</p>
    <a class="btn btn-secondary" href="#/organizer/apply">Update and re-apply</a>
  </div>`;
  if (org.status === 'suspended') return html`<div class="notice" role="status">
    <b>Account suspended</b>
    <p>Publishing is paused for this demo account. You can still edit drafts.${org.reason ? ' Reason: ' + org.reason : ''}</p>
  </div>`;
  return null;
}

// Shared frame for every organiser page: header with actions, the section tabs, then the status banner.
export function OrgShell({ active, title, sub, backTo, showActions = true, children }) {
  const s = useStore();
  return html`<div class="page page-organiser">
    <${PageHeader} title=${title} sub=${sub} backTo=${backTo}>${showActions && html`<a class="btn btn-primary" href="#/organizer/create">Create event</a><a class="link-btn" href="#/scan">Scan tickets</a>`}<//>
    <nav class="tabs" aria-label="Organiser sections">${TABS.map(([id, label, href]) => html`<a class=${id === active ? 'tab on' : 'tab'} href=${href} aria-current=${id === active ? 'page' : null}>${label}</a>`)}</nav>
    ${s.organizer && html`<${OrgBanner} org=${s.organizer}/>`}
    ${children}
  </div>`;
}
