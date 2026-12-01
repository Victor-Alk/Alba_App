// One event's management page: how it is doing, where it stands in review, and what can be done now.
import { html, useState } from '../lib.js';
import { upsertEvent, deleteEvent, notify } from '../store.js';
import { Stat, Meter, Field, Sheet, EmptyState, toast, eventImage } from '../ui.js';
import { go } from '../router.js';
import { actionsFor, stageOf, reviewOf, validateEvent, fromEvent, buildEvent, resubmit, cancelEvent, duplicateEvent, isListed, linkHost, startOf } from './organizer-core.js';
import { eventStats, showCount } from './organizer-metrics.js';
import { OrgShell, StageBadges, useOrgData, newId, whenText, whereText, ticketText, capacityText } from './organizer-shared.js';
import { ReviewNotice } from './organizer-form.js';

export function ManagePage({ id }) {
  const { org, ds, events } = useOrgData();
  const [sheet, setSheet] = useState(null); // 'cancel' | 'delete'
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState([]);
  const e = events.find(x => x.id === id);

  if (!e) {
    return html`<${OrgShell} active="events" title="Event" backTo="/organizer/events" showActions=${false}>
      <${EmptyState} title="We couldn’t find that event" text="It may have been removed, or it isn’t one of yours." action="Back to My Events" href="#/organizer/events"/>
    <//>`;
  }

  const stats = eventStats(ds, e);
  const can = actionsFor(e, org);
  const stage = stageOf(e);
  const trusted = !!org.trusted && org.status === 'approved';

  const publish = () => {
    const form = fromEvent(e);
    const found = validateEvent(form, { mode: 'publish', orgStatus: org.status });
    if (found.length) { setProblems(found); return; }
    const next = buildEvent(form, { existing: e, id: e.id, handle: org.handle, mode: 'publish', trusted });
    upsertEvent(next);
    setProblems([]);
    toast(reviewOf(next) === 'approved' ? 'Published.' : 'Sent for review. It stays hidden until approved.');
  };
  const sendBack = () => {
    const found = validateEvent(fromEvent(e), { mode: 'live', orgStatus: org.status, previousStart: startOf(e) });
    if (found.length) { setProblems(found); return; }
    upsertEvent(resubmit(e));
    toast('Sent back for review');
  };
  const duplicate = () => {
    const copy = duplicateEvent(e, newId('my'));
    upsertEvent(copy);
    toast('Copied as a draft. Pick a new date.');
    go('/organizer/edit/' + copy.id);
  };
  const doCancel = () => {
    upsertEvent(cancelEvent(e, reason));
    notify('Event cancelled', `${e.title} is marked as cancelled. In the real app, everyone with an RSVP is told.`);
    setSheet(null);
    toast('Event cancelled');
  };
  const copyLink = async () => {
    const link = location.href.split('#')[0] + '#/event/' + e.id;
    try { await navigator.clipboard.writeText(link); toast('Link copied. It only works in this browser.'); }
    catch { toast('Couldn’t copy. The link is ' + link); }
  };

  return html`<${OrgShell} active="events" title=${e.title} sub=${whenText(e) + ' · ' + whereText(e)} backTo="/organizer/events" showActions=${false}>
    <div><${StageBadges} event=${e}/></div>
    ${!e.preview && html`<${ReviewNotice} event=${e} org=${org}/>`}
    ${stage === 'cancelled' && html`<p class="notice"><b>Cancelled.</b> ${e.cancelReason || 'No reason was given.'} A cancelled event stays on record and can’t be reopened. You can copy it into a new draft.</p>`}
    ${e.preview && html`<p class="muted">This is a sample event, so it can’t be changed.</p>`}
    ${problems.length > 0 && html`<div class="notice" role="alert"><b>Not ready yet. Still needed:</b><ul>${problems.map(p => html`<li key=${p.field + p.message}>${p.message}</li>`)}</ul>
      ${can.edit && html`<a class="btn btn-secondary" href=${'#/organizer/edit/' + e.id}>Finish editing</a>`}</div>`}

    <div class="form-actions">
      ${can.edit && html`<a class="btn btn-primary" href=${'#/organizer/edit/' + e.id}>Edit</a>`}
      ${can.publish && html`<button type="button" class="btn btn-accent" onClick=${publish}>${trusted ? 'Publish' : 'Publish for review'}</button>`}
      ${can.resubmit && html`<button type="button" class="btn btn-accent" onClick=${sendBack}>Send back for review</button>`}
      ${!e.preview && stage !== 'draft' && stats.free && html`<a class="btn btn-secondary" href=${'#/organizer/guests/' + e.id}>Guests</a>`}
      ${!e.preview && isListed(e) && html`<a class="btn btn-secondary" href=${'#/event/' + e.id}>View public page</a>`}
      ${!e.preview && stage === 'live' && e.visibility !== 'group' && html`<button type="button" class="btn btn-secondary" onClick=${copyLink}>Copy link</button>`}
      ${can.duplicate && html`<button type="button" class="btn btn-ghost" onClick=${duplicate}>Copy into a new draft</button>`}
      ${can.cancel && html`<button type="button" class="btn btn-danger" onClick=${() => { setReason(''); setSheet('cancel'); }}>Cancel event</button>`}
      ${can.remove && html`<button type="button" class="btn btn-danger" onClick=${() => setSheet('delete')}>Delete</button>`}
    </div>

    <section aria-label="How this event is doing">
      <div class="grid-stats">
        ${stats.free
          ? html`<${Stat} icon="users" label="RSVPs" value=${stats.rsvps} note="People who said they’re going"/>
            <${Stat} icon="ticket" label="Places filled" value=${stats.fill === null || (e.unset || []).includes('capacity') ? 'Not set' : stats.fill + '%'} note=${capacityText(e, stats)}/>`
          : html`<${Stat} icon="users" label="“I’m going”" value=${showCount(stats.going)} note="Not a ticket or proof of payment. You keep count of places sold."/>`}
        <${Stat} icon="eye" label="Event views" value=${showCount(stats.viewers)} note=${e.preview ? 'Sample data' : 'Not tracked in this demo'}/>
        <${Stat} icon="heart" label="Saves" value=${showCount(stats.savers)} note=${e.preview ? 'Sample data' : 'Not tracked in this demo'}/>
      </div>
      ${stats.waitlist !== undefined && html`<p><b>Waitlist:</b> ${showCount(stats.waitlist)}${e.preview ? ' (sample)' : ''}</p>`}
      ${stats.fill !== null && !(e.unset || []).includes('capacity') && html`<${Meter} label="Places filled" value=${stats.fill}/>`}
    </section>

    <section class="panel">
      <h2>The listing</h2>
      <div class="photo-preview"><img src=${eventImage(e)} alt=""/></div>
      <p class="muted">${e.image ? 'Your photo.' : 'Placeholder artwork, not a photo.'}</p>
      <p>${e.hook || 'No “Why go?” line yet.'}</p>
      <p><b>Price</b> ${ticketText(e)}</p>
      <p><b>Ticket link</b> ${e.ticketUrl ? html`Leaves City Atlas for <b>${linkHost(e.ticketUrl)}</b><br/><span class="muted">${e.ticketUrl}</span>` : 'None'}</p>
      <p><b>How to pay you</b> ${e.paymentDetails || 'None'}</p>
      <p><b>Tags</b> ${[...(e.categories || []), ...(e.moods || [])].join(' · ') || 'None yet'}</p>
    </section>

    ${sheet === 'cancel' && html`<${Sheet} title="Cancel this event?" onClose=${() => setSheet(null)} footer=${html`<button type="button" class="btn btn-ghost" onClick=${() => setSheet(null)}>Keep it</button><button type="button" class="btn btn-danger" onClick=${doCancel}>Cancel event</button>`}>
      <p><b>${e.title}</b> will be marked as cancelled. This can’t be undone.</p>
      <${Field} label="Reason (optional, people will see it)">
        <textarea class="input" rows="2" maxlength="300" value=${reason} onInput=${ev => setReason(ev.target.value)}></textarea>
      <//>
    <//>`}
    ${sheet === 'delete' && html`<${Sheet} title="Delete this event?" onClose=${() => setSheet(null)} footer=${html`<button type="button" class="btn btn-ghost" onClick=${() => setSheet(null)}>Keep it</button><button type="button" class="btn btn-danger" onClick=${() => { deleteEvent(e.id); toast('Event deleted'); go('/organizer/events'); }}>Delete event</button>`}>
      <p><b>${e.title}</b> will be removed from this browser. This can’t be undone.</p>
    <//>`}
  <//>`;
}
