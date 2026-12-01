// Shared UI for the organiser pages: the page frame, which data to show, badges, graphs and CSV export.
// Demo only. Everything here stays in this browser.
import { html } from '../lib.js';
import { useStore, setState } from '../store.js';
import { PageHeader } from '../ui.js';
import { STAGE_LABEL, VISIBILITY_LABEL, stageOf, csvCell, startOf, hasField } from './organizer-core.js';
import { localDataset, showCount } from './organizer-metrics.js';
import { sampleDataset } from './organizer-sample.js';
import { dayLabel, timeLabel, priceLabel } from '../format.js';

export const TABS = [
  ['dashboard', 'Dashboard', '#/organizer'],
  ['events', 'My Events', '#/organizer/events'],
  ['audience', 'Audience', '#/organizer/audience'],
  ['settings', 'Profile & settings', '#/organizer/settings'],
];

export const newId = prefix => prefix + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export const setOrg = patch => setState(s => ({ organizer: { ...s.organizer, ...patch } }));
export const ownEvents = s => (s.organizer ? s.created.filter(e => e.organizer === s.organizer.handle) : []);
const byStart = (a, b) => (startOf(a)?.getTime() ?? Infinity) - (startOf(b)?.getTime() ?? Infinity);

// Either the invented preview or what this browser really holds, never a mixture.
export function useOrgData() {
  const s = useStore();
  const org = s.organizer;
  const preview = !!org?.samplePreview;
  const now = new Date();
  const ds = preview ? sampleDataset(org.handle, now) : localDataset(ownEvents(s), s.rsvps);
  const events = [...ds.events].sort(byStart);
  return { s, org, preview, ds, events, now, mine: ownEvents(s) };
}

export const whenText = e => (hasField(e, 'date')
  ? dayLabel(e.date) + (hasField(e, 'time') ? ' · ' + timeLabel(e.time) : ' · time not set')
  : 'Date not set');
export const whereText = e => (hasField(e, 'neighbourhood') ? e.neighbourhood : 'Area not set');
export const ticketText = e => priceLabel(e) + (e.ticketUrl ? ' · external ticket link' : e.priceType === 'paid' ? ' · paid to you directly' : '');

export function StageBadges({ event: e }) {
  const [label, cls] = STAGE_LABEL[stageOf(e)];
  return html`<span class="badge ${cls}">${label}</span>
    <span class=${e.visibility === 'public' ? 'badge' : 'badge badge-private'}>${VISIBILITY_LABEL[e.visibility] || e.visibility}</span>
    ${(e.preview || e.sample) && html`<span class="badge badge-sample">Sample data</span>`}`;
}

export function capacityText(e, stats) {
  if (!stats.free) {
    return `“I’m going”: ${showCount(stats.going)} · ${hasField(e, 'capacity') ? 'capacity ' + e.capacity : 'capacity not set'} · you keep count of places sold`;
  }
  if (!hasField(e, 'capacity')) return 'Capacity not set';
  const people = stats.rsvps === 1 ? '1 RSVP' : `${stats.rsvps} RSVPs`;
  const wait = stats.waitlist === undefined ? '' : ` · Waitlist: ${showCount(stats.waitlist)}`;
  return `${people} · ${stats.places} of ${e.capacity} places (${stats.fill}%)${wait}`;
}

// Bars with the existing bar styles. A withheld value shows as "<5" with no bar.
export function GroupedBars({ data, label }) {
  const max = Math.max(1, ...data.map(d => d.value || 0));
  return html`<div class="bars" role="img" aria-label=${label + ': ' + data.map(d => `${d.label} ${d.value === null ? 'under 5' : d.value}`).join(', ')}>
    ${data.map(d => html`<div class="bar-col" key=${d.label} aria-hidden="true">
      <span class="bar-val">${d.value === null ? '<5' : d.value}</span>
      <div class="bar-track"><i style=${`height:${((d.value || 0) / max) * 100}%`}></i></div>
      <span class="bar-label">${d.label}</span></div>`)}
  </div>`;
}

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

function StatusBanner({ org }) {
  if (org.status === 'pending') return html`<div class="notice" role="status">
    <b>Verification pending</b>
    <p>You can set up your page and save drafts now. Publishing unlocks once your organiser account is verified.</p>
    <p>In this demo, verify it at <a href="#/admin">#/admin</a> under “Organiser checks”.</p>
  </div>`;
  if (org.status === 'rejected') return html`<div class="notice" role="status">
    <b>Application not approved</b>
    <p>${org.reason ? 'Reason: ' + org.reason : 'No reason was given.'}</p>
    <a class="btn btn-secondary" href="#/organizer/apply">Update and re-apply</a>
  </div>`;
  if (org.status === 'suspended') return html`<div class="notice" role="status">
    <b>Account suspended</b>
    <p>You can still work on drafts and cancel published events.${org.reason ? ' Reason: ' + org.reason : ''}</p>
  </div>`;
  return null;
}

export const PreviewNotice = () => html`<div class="notice" role="status">
  <b>Sample data</b>
  <p>Every event and figure shown here is invented, to show how your pages look with activity. Your own events are not counted, and nothing here is public.</p>
  <button type="button" class="btn btn-secondary" onClick=${() => setOrg({ samplePreview: false })}>Show my own figures</button>
</div>`;

// Shared frame: header with actions, section tabs, then the status and sample-data notices.
export function OrgShell({ active, title, sub, backTo, showActions = true, showPreview = true, children }) {
  const s = useStore();
  const org = s.organizer;
  return html`<div class="page page-organiser">
    <${PageHeader} title=${title} sub=${sub} backTo=${backTo}>${showActions && html`<a class="btn btn-primary" href="#/organizer/create">Create new event</a><a class="link-btn" href="#/scan">Check tickets</a>`}<//>
    <nav class="tabs" aria-label="Organiser sections">${TABS.map(([id, label, href]) => html`<a key=${id} class=${id === active ? 'tab on' : 'tab'} href=${href} aria-current=${id === active ? 'page' : null}>${label}</a>`)}</nav>
    ${org && html`<${StatusBanner} org=${org}/>`}
    ${showPreview && org?.samplePreview && html`<${PreviewNotice}/>`}
    ${children}
  </div>`;
}
