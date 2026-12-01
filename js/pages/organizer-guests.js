// Guest list for one of your events, and the manual ticket check. Demo only.
// City Atlas keeps guest lists and issues tickets only for free events. For paid and donation events
// people can only say "I'm going", which is not a ticket and not proof of payment.
import { html, useState } from '../lib.js';
import { useStore, setState } from '../store.js';
import { SAMPLE_GUESTS } from '../data.js';
import { Icon, Stat, Field, EmptyState, PageHeader } from '../ui.js';
import { checkTicket, stageOf, isFreeEvent } from './organizer-core.js';
import { OrgShell, downloadCsv, ownEvents } from './organizer-shared.js';

export function GuestsPage({ id }) {
  const s = useStore();
  const [q, setQ] = useState('');
  const e = ownEvents(s).find(x => x.id === id);

  if (!e || stageOf(e) === 'draft' || !isFreeEvent(e)) {
    return html`<${OrgShell} active="events" title="Guests" backTo="/organizer/events" showActions=${false} showPreview=${false}>
      <${EmptyState} title="No guest list here" text=${e && !isFreeEvent(e) ? 'Guest lists are for free events. For paid and donation events, keep your list with your own ticket and payment records.' : 'Guest lists belong to your own published free events.'} action="Back to My Events" href="#/organizer/events"/>
    <//>`;
  }

  const mineRsvp = s.rsvps[e.id];
  const youGoing = !!mineRsvp && mineRsvp.status !== 'cancelled';
  // Old sample events carry a seeded "going" figure, shown with invented names. Real events only list
  // this browser's own RSVP.
  const invented = e.sample ? SAMPLE_GUESTS.slice(0, Math.min(e.going || 0, SAMPLE_GUESTS.length)) : [];
  const rows = [
    ...invented.map(name => ({ name, kind: 'Invented sample guest' })),
    ...(youGoing ? [{ name: 'You', kind: 'Your RSVP' }] : []),
  ];
  const checked = s.checkins[e.id] || [];
  const needle = q.trim().toLowerCase();
  const visible = rows.filter(row => !needle || row.name.toLowerCase().includes(needle));
  const toggle = name => setState(st => {
    const list = st.checkins[e.id] || [];
    return { checkins: { ...st.checkins, [e.id]: list.includes(name) ? list.filter(n => n !== name) : [...list, name] } };
  });
  const exportCsv = () => downloadCsv('demo-guest-list-' + e.id + '.csv', [
    ['Name', 'Type', 'Checked in'],
    ...rows.map(row => [row.name, row.kind, checked.includes(row.name) ? 'Yes' : 'No']),
  ]);

  return html`<${OrgShell} active="events" title=${'Guests: ' + e.title} sub="Check people in at the door." backTo=${'/organizer/manage/' + e.id} showActions=${false} showPreview=${false}>
    <div class="grid-stats">
      <${Stat} icon="users" label="Names shown" value=${rows.length} note=${invented.length ? `${invented.length} invented sample names of ${e.going} sample places` : 'From this browser'}/>
      <${Stat} icon="check" label="Checked in" value=${rows.filter(r => checked.includes(r.name)).length} note="Saved on this device"/>
    </div>
    ${rows.length > 0 && html`<div class="form-row">
      <input class="input input-sm" type="search" aria-label="Search guests" placeholder="Search by name" value=${q} onInput=${ev => setQ(ev.target.value)}/>
      <button type="button" class="btn btn-secondary" onClick=${exportCsv}><${Icon} name="download" size=${16}/> Export CSV</button>
    </div>`}
    ${!rows.length && html`<${EmptyState} icon="users" title="No guests yet" text="Guests appear here once people RSVP."/>`}
    ${rows.length > 0 && !visible.length && html`<p class="muted">No guests match that search.</p>`}
    ${visible.length > 0 && html`<div class="list">${visible.map(row => {
      const on = checked.includes(row.name);
      return html`<div class="list-row" key=${row.name}>
        <div class="list-main"><b>${row.name}</b><span>${row.kind}</span></div>
        <div class="form-actions"><button type="button" class=${on ? 'btn btn-secondary' : 'btn btn-primary'} aria-pressed=${on} aria-label=${(on ? 'Undo check-in for ' : 'Check in ') + row.name} onClick=${() => toggle(row.name)}>${on ? 'Checked in' : 'Check in'}</button></div>
      </div>`;
    })}</div>`}
    <p class="fine">A guest list is personal data. In the real app only the event’s team can see it, and it should only be exported when you need it at the door.</p>
  <//>`;
}

// Manual ticket check. There is no camera. Only the organiser's own events can be checked.
export function ScannerPage() {
  const s = useStore();
  const [code, setCode] = useState('');
  const [result, setResult] = useState(null);

  const check = ev => {
    ev.preventDefault();
    const outcome = checkTicket(s, code);
    if (outcome.ok) setState(st => ({ rsvps: { ...st.rsvps, [outcome.eventId]: { ...st.rsvps[outcome.eventId], status: 'used' } } }));
    setResult(outcome);
  };

  return html`<div class="page page-scan">
    <${PageHeader} title="Check tickets" sub="There is no camera in this demo. Type the code from a ticket instead." backTo=${s.organizer ? '/organizer' : '/'}/>
    ${!s.organizer
      ? html`<${EmptyState} icon="ticket" title="For organisers" text="Only the organiser of an event can check its tickets." action="Become an organiser" href="#/organizer/apply"/>`
      : html`<section class="panel">
        <form class="form" onSubmit=${check}>
          <${Field} label="Ticket code" hint="Works for RSVPs to your own free events.">
            <input class="input" placeholder="CA-XXXXXXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" value=${code} onInput=${e => setCode(e.target.value)}/>
          <//>
          <div class="form-actions"><button type="submit" class="btn btn-primary">Check ticket</button></div>
        </form>
        ${result && html`<div class=${'scan-result ' + (result.ok ? 'ok' : 'bad')} role="status"><b>${result.title}</b><p>${result.text}</p></div>`}
      </section>`}
  </div>`;
}
