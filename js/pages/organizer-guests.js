// Guest list for one of your events: sample names, your own RSVP, check-in and a CSV export. Demo only.
import { html, useState } from '../lib.js';
import { useStore, setState } from '../store.js';
import { SAMPLE_GUESTS } from '../data.js';
import { Icon, Stat, EmptyState } from '../ui.js';
import { OrgShell, downloadCsv } from './organizer-shared.js';

export function GuestsPage({ id }) {
  const s = useStore();
  const [q, setQ] = useState('');
  const e = s.created.find(x => x.id === id && s.organizer && x.organizer === s.organizer.handle);

  if (!e) {
    return html`<${OrgShell} active="events" title="Guests" backTo="/organizer/events" showActions=${false}>
      <${EmptyState} title="We couldn’t find that event" text="It may have been removed, or it isn’t one of yours." action="Back to your events" href="#/organizer/events"/>
    <//>`;
  }

  const r = s.rsvps[e.id];
  const youGoing = !!r && r.status !== 'cancelled';
  // Invented names: as many as the event's going count, up to 12. Plus a row for this browser's own RSVP.
  const rows = [
    ...SAMPLE_GUESTS.slice(0, Math.min(e.going || 0, 12)).map(name => ({ name, you: false })),
    ...(youGoing ? [{ name: 'You', you: true }] : []),
  ];
  const checked = s.checkins[e.id] || [];
  const isIn = name => checked.includes(name);
  const needle = q.trim().toLowerCase();
  const visible = rows.filter(row => !needle || row.name.toLowerCase().includes(needle));
  const inCount = rows.filter(row => isIn(row.name)).length;

  const toggle = name => setState(st => {
    const list = st.checkins[e.id] || [];
    return { checkins: { ...st.checkins, [e.id]: list.includes(name) ? list.filter(n => n !== name) : [...list, name] } };
  });

  const exportCsv = () => downloadCsv('demo-guest-list-' + e.id + '.csv', [
    ['Name', 'Status', 'Checked in'],
    ...rows.map(row => [row.name, 'Going', isIn(row.name) ? 'Yes' : 'No']),
  ]);

  return html`<${OrgShell} active="events" title=${'Guests: ' + e.title} sub="Check people in on this device. Guest names are invented for this demo." backTo="/organizer/events" showActions=${false}>
    <div class="grid-stats">
      <${Stat} icon="users" label="On the list" value=${rows.length} note="Sample guests and your own RSVP"/>
      <${Stat} icon="check" label="Checked in" value=${inCount} note="Saved on this device"/>
    </div>
    <div class="form-row">
      <input class="input input-sm" type="search" aria-label="Search guests" placeholder="Search by name" value=${q} onInput=${ev => setQ(ev.target.value)}/>
      <button type="button" class="btn btn-secondary" disabled=${!rows.length} onClick=${exportCsv}><${Icon} name="download" size=${16}/> Export CSV</button>
    </div>
    ${!rows.length && html`<${EmptyState} icon="users" title="No guests yet" text="Guests appear here once people RSVP."/>`}
    ${rows.length > 0 && !visible.length && html`<p class="muted">No guests match that search.</p>`}
    ${visible.length > 0 && html`<div class="list">${visible.map(row => {
      const on = isIn(row.name);
      return html`<div class="list-row" key=${row.name}>
        <div class="list-main"><b>${row.name}</b><span>${row.you ? 'Your RSVP' : 'Sample guest'}</span></div>
        <div class="list-actions">
          <button type="button" class=${on ? 'btn btn-secondary' : 'btn btn-primary'} aria-pressed=${on} onClick=${() => toggle(row.name)}>${on ? 'Checked in' : 'Check in'}</button>
        </div>
      </div>`;
    })}</div>`}
  <//>`;
}
