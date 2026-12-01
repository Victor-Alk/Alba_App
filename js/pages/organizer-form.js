// Create and edit (MVP "SubScreen 3"), with ticket links, payment details, the filter map for tags,
// mood suggestions and review status.
import { html, useState, useRef } from '../lib.js';
import { useStore, setState, upsertEvent, notify } from '../store.js';
import { isoDate, NEIGHBOURHOODS } from '../data.js';
import { Chip, Sheet, EmptyState, Field, Toggle, toast, smooth } from '../ui.js';
import { go } from '../router.js';
import {
  VISIBILITY, TICKET_TYPES, fromEvent, buildEvent, validateEvent, validateMoodSuggestion, formMap, voiceTips,
  ticketUrlOk, linkHost, paymentTextProblem, isMaterialChange, actionsFor, stageOf, reviewOf, resubmit, startOf,
} from './organizer-core.js';
import { OrgShell, StageBadges, newId } from './organizer-shared.js';
import { PhotoPicker } from './organizer-media.js';

const SUGGESTION_STATUS = { pending: 'waiting for an admin', approved: 'added', declined: 'not added' };

// What the review status means for the person running the event.
export function ReviewNotice({ event: e, org }) {
  if (e.status !== 'live') return null;
  if (reviewOf(e) === 'pending_review') return html`<div class="notice" role="status"><b>In review</b>
    <p>This event is hidden until it is approved. In this demo, approve it at <a href="#/admin">#/admin</a> under “Event review”.</p></div>`;
  if (reviewOf(e) === 'changes_requested') return html`<div class="notice" role="status"><b>Changes requested</b>
    <p>${e.reviewNote || 'No note was given.'}</p><p>Edit the event, then send it back for review. It stays hidden until then.</p></div>`;
  return html`<div class="notice" role="status"><b>Approved</b><p>${org.trusted
    ? 'Your account is trusted, so your events skip review.'
    : 'Changing the ticket link or payment details sends it back to review.'}</p></div>`;
}

function SuggestMood({ org, onClose }) {
  const s = useStore();
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const send = () => {
    const problem = validateMoodSuggestion(name, s.moodSuggestions || []);
    if (problem) { setError(problem); return; }
    const row = { id: newId('mood'), label: name.trim().replace(/\s+/g, ' '), organiserName: org.name, note: note.trim(), status: 'pending', cluster: '', reason: '', at: Date.now() };
    setState(st => ({ moodSuggestions: [row, ...(st.moodSuggestions || [])] }));
    toast('Suggestion sent. It can be used once approved.');
    onClose();
  };
  return html`<${Sheet} title="Suggest a new mood" onClose=${onClose} footer=${html`<button type="button" class="btn btn-ghost" onClick=${onClose}>Cancel</button><button type="button" class="btn btn-primary" onClick=${send}>Send suggestion</button>`}>
    <${Field} label="Mood" hint="A short feeling or occasion, such as “Candlelit”." error=${error}>
      <input class="input" maxlength="30" value=${name} onInput=${e => { setName(e.target.value); setError(''); }}/>
    <//>
    <${Field} label="Why it helps (optional)">
      <textarea class="input" rows="2" maxlength="200" value=${note} onInput=${e => setNote(e.target.value)}></textarea>
    <//>
    <p class="muted">An admin checks every suggestion. In this demo that happens at #/admin under “Mood suggestions”. An approved mood becomes a filter once an upcoming public event uses it.</p>
  <//>`;
}

const FieldError = ({ list, field }) => {
  const hit = list.find(p => p.field === field);
  return hit ? html`<p class="field-error" role="alert">${hit.message}</p>` : null;
};

export function EventFormPage({ eventId }) {
  const s = useStore();
  const org = s.organizer;
  const existing = eventId && org ? s.created.find(e => e.id === eventId && e.organizer === org.handle) : null;
  const [f, setF] = useState(() => fromEvent(existing));
  const [missing, setMissing] = useState([]);
  const [suggesting, setSuggesting] = useState(false);
  const alertBox = useRef(null);
  const set = patch => setF(p => ({ ...p, ...patch }));
  const toggle = (key, v) => setF(p => ({ ...p, [key]: p[key].includes(v) ? p[key].filter(x => x !== v) : [...p[key], v] }));

  if (eventId && !existing) {
    return html`<div class="page"><${EmptyState} title="We couldn’t find that event" text="It may have been removed, or it isn’t one of yours." action="Back to My Events" href="#/organizer/events"/></div>`;
  }
  if (existing && !actionsFor(existing, org).edit) {
    const why = { past: 'Finished events can’t be changed.', cancelled: 'Cancelled events can’t be changed.' }[stageOf(existing)]
      || 'While your account isn’t verified, a published event can only be cancelled.';
    return html`<div class="page"><${EmptyState} icon="calendar" title="This event can’t be edited" text=${why} action="Open the event" href=${'#/organizer/manage/' + existing.id}/></div>`;
  }

  const published = existing?.status === 'live';
  const trusted = !!org.trusted && org.status === 'approved';
  const needsReReview = published && reviewOf(existing) === 'approved' && !trusted
    && isMaterialChange(existing, { ticketUrl: f.ticketUrl.trim(), paymentDetails: f.paymentDetails.trim() });
  const url = f.ticketUrl.trim();
  const unsafe = paymentTextProblem(f.paymentDetails);
  const tips = [...new Set([...voiceTips(f.title), ...voiceTips(f.hook), ...voiceTips(f.about)])];
  const suggestions = s.moodSuggestions || [];
  const map = formMap(suggestions);
  const offered = new Set(map.flatMap(c => c.groups.flatMap(g => g.values.map(v => g.field + ':' + v.value))));
  // Tags an event already carries that are no longer on the map stay visible, so they can be removed.
  const leftovers = ['categories', 'moods'].flatMap(field => f[field].filter(v => !offered.has(field + ':' + v)).map(v => ({ field, v })));

  const fail = problems => {
    setMissing(problems);
    setTimeout(() => alertBox.current?.scrollIntoView({ block: 'center', behavior: smooth() }), 60);
  };

  const save = (mode, { sendBack = false } = {}) => {
    const problems = validateEvent(f, { mode, orgStatus: org.status, previousStart: published ? startOf(existing) : null });
    if (problems.length) { fail(problems); return; }
    setMissing([]);
    let ev = buildEvent(f, { existing, handle: org.handle, id: existing ? existing.id : newId('my'), mode, trusted });
    if (sendBack) ev = resubmit(ev);
    upsertEvent(ev);
    if (mode === 'draft') {
      toast('Draft saved. Only you can see it.');
      if (existing) setF(fromEvent(ev)); else go('/organizer/edit/' + ev.id);
      return;
    }
    if (reviewOf(ev) === 'pending_review') {
      toast('Sent for review. It stays hidden until approved.');
      if (mode === 'publish' || sendBack || needsReReview) notify('Event sent for review', `${ev.title} will show once it is approved. In this demo, approve it at #/admin.`);
    } else if (reviewOf(ev) === 'approved') {
      toast(mode === 'publish' ? 'Published.' : 'Changes saved.');
    } else {
      toast('Changes saved. Send it back for review when you are ready.');
    }
    go('/organizer/manage/' + ev.id);
  };

  return html`<${OrgShell} active="events" title="Fill in the details. We’ll make it look good." sub=${existing ? 'Editing: ' + existing.title : 'Create a new event. You can save a draft at any time.'} backTo="/organizer/events" showActions=${false} showPreview=${false}>
    <div class="form">
      ${existing && html`<div><${StageBadges} event=${existing}/></div><${ReviewNotice} event=${existing} org=${org}/>`}
      ${org.status !== 'approved' && html`<p class="muted">You can save drafts now. Publishing unlocks once your account is verified.</p>`}

      <section class="panel">
        <h2>Event information</h2>
        <p class="muted">Everything in this section is needed before publishing, except the venue name and the longer description.</p>
        <${Field} label="Event name">
          <input class="input" maxlength="90" placeholder="e.g. Rooftop Jazz and Small Plates" value=${f.title} onInput=${e => set({ title: e.target.value })}/>
        <//>
        <${FieldError} list=${missing} field="title"/>
        <${Field} label="Why go?" hint="One honest line, like a friend’s recommendation.">
          <input class="input" maxlength="160" placeholder="e.g. Small crowd, real Afrobeat. A Friday you’ll remember." value=${f.hook} onInput=${e => set({ hook: e.target.value })}/>
        <//>
        <${FieldError} list=${missing} field="hook"/>
        <div class="form-row">
          <${Field} label="Date">
            <input class="input" type="date" min=${published ? null : isoDate(new Date())} value=${f.date} onInput=${e => set({ date: e.target.value })}/>
          <//>
          <${Field} label="Start time" hint="Nairobi time. It also drives the time-of-day filter.">
            <input class="input" type="time" step="60" value=${f.time} onInput=${e => set({ time: e.target.value })}/>
          <//>
        </div>
        <${FieldError} list=${missing} field="date"/>
        <${FieldError} list=${missing} field="time"/>
        <${Field} label="Neighbourhood">
          <select class="input" value=${f.neighbourhood} onChange=${e => set({ neighbourhood: e.target.value })}>
            <option value="">Choose an area</option>
            ${Object.keys(NEIGHBOURHOODS).map(h => html`<option key=${h} value=${h}>${h}</option>`)}
          </select>
        <//>
        <${FieldError} list=${missing} field="neighbourhood"/>
        <${Field} label="Capacity">
          <input class="input" type="number" min="1" max="100000" inputmode="numeric" placeholder="e.g. 40" value=${f.capacity} onInput=${e => set({ capacity: e.target.value })}/>
        <//>
        <${FieldError} list=${missing} field="capacity"/>
        <fieldset>
          <legend class="field-label">Ticket type</legend>
          <div class="chip-row wrap">${TICKET_TYPES.map(([v, l]) => html`<${Chip} key=${v} on=${f.priceType === v} onClick=${() => set({ priceType: v })}>${l}<//>`)}</div>
        </fieldset>
        ${f.priceType === 'paid' && html`<${Field} label="Price per person (KES)">
          <input class="input" type="number" min="1" inputmode="numeric" placeholder="e.g. 1500" value=${f.price} onInput=${e => set({ price: e.target.value })}/>
        <//><${FieldError} list=${missing} field="price"/>`}
        <${Field} label="Venue name (optional)">
          <input class="input" maxlength="120" placeholder="e.g. The upstairs room" value=${f.venue} onInput=${e => set({ venue: e.target.value })}/>
        <//>
        <${Field} label="Longer description (optional)" hint="Two to four sentences: what it’s like and what to expect.">
          <textarea class="input" rows="5" maxlength="2000" value=${f.about} onInput=${e => set({ about: e.target.value })}></textarea>
        <//>
        ${tips.length > 0 && html`<div class="hint-box" role="status"><b>Writing tips (optional)</b>${tips.map(t => html`<p key=${t}>${t}</p>`)}</div>`}
      </section>

      <section class="panel">
        <h2>Tickets and payment</h2>
        <p>City Atlas takes no payments and sells no tickets. People leave City Atlas for your link, or pay you directly.${f.priceType === 'paid' ? ' A paid event needs at least one of these.' : ' Both are optional here.'}</p>
        <p class="notice"><b>Never enter PINs, passwords or card numbers.</b> This text is public once the event is approved. In this demo, don’t enter real till, account or phone numbers.</p>
        <${Field} label="Ticket link" hint="A full web address, starting https://" error=${url && !ticketUrlOk(url) ? 'Use a full web address that starts with https:// or http://' : ''}>
          <input class="input" type="url" inputmode="url" maxlength="500" placeholder="https://example.com/your-event" value=${f.ticketUrl} onInput=${e => set({ ticketUrl: e.target.value })}/>
        <//>
        ${url && ticketUrlOk(url) && html`<p class="muted">People will be told they are leaving City Atlas for <b>${linkHost(url)}</b>.${url.toLowerCase().startsWith('http://') ? ' This link is not encrypted (http).' : ''}</p>`}
        <${FieldError} list=${missing} field="ticketUrl"/>
        <${Field} label="How to pay you (plain text)" hint=${`How people pay you directly. ${f.paymentDetails.length}/500`} error=${unsafe}>
          <textarea class="input" rows="3" maxlength="500" placeholder="e.g. Pay at the door, cash or mobile money." value=${f.paymentDetails} onInput=${e => set({ paymentDetails: e.target.value })}></textarea>
        <//>
        ${needsReReview && html`<p class="notice" role="status"><b>This goes back to review.</b> You changed where people go or how they pay. The event will be hidden until it is approved again.</p>`}
      </section>

      <section class="panel">
        <h2>Categories and moods</h2>
        <p>This is the same map people filter by. Pick everything that honestly fits: at least one category and one mood.</p>
        ${map.map(cluster => html`<fieldset key=${cluster.id} style="margin-bottom:16px">
          <legend class="field-label">${cluster.label}</legend>
          <p class="muted">${cluster.hint}</p>
          <div class="chip-row wrap">${cluster.groups.flatMap(g => g.values.map(v => html`<${Chip} key=${g.field + v.value} on=${f[g.field].includes(v.value)} onClick=${() => toggle(g.field, v.value)}>${v.label}${g.values.length > 1 ? html`<span class="sr-only"> (shows under the ${g.filter} filter)</span>` : ''}<//>`))}</div>
          ${cluster.groups.filter(g => g.values.length > 1).map(g => html`<small class="muted" key=${g.id}>“${g.filter}” filter: ${g.values.map(v => v.value).join(', ')}. </small>`)}
        </fieldset>`)}
        ${leftovers.length > 0 && html`<fieldset><legend class="field-label">No longer on the list</legend><div class="chip-row wrap">${leftovers.map(x => html`<${Chip} key=${x.v} on=${true} onClick=${() => toggle(x.field, x.v)}>${x.v}<//>`)}</div></fieldset>`}
        <${FieldError} list=${missing} field="categories"/>
        <${FieldError} list=${missing} field="moods"/>
        <button type="button" class="link-btn" onClick=${() => setSuggesting(true)}>Suggest a new mood</button>
        ${suggestions.length > 0 && html`<ul class="muted">${suggestions.map(m => html`<li key=${m.id}>${m.label}: ${SUGGESTION_STATUS[m.status] || m.status}${m.status === 'declined' && m.reason ? ' (' + m.reason + ')' : ''}</li>`)}</ul>`}
      </section>

      <section class="panel">
        <h2>Event photo (optional)</h2>
        <p>Upload a real photo. No stock images. Real place, real thing.</p>
        <${PhotoPicker} label=${f.image ? 'Choose a different photo' : 'Choose a photo'} size="event" hint="JPEG, PNG or WebP. It is made smaller and kept in this browser. Only use photos you have the right to share." onPhoto=${p => set({ image: p.src })}/>
        ${f.image && html`<div class="photo-preview">
          <img src=${f.image} alt="Your event photo, as it will appear"/>
          <button type="button" class="link-btn" onClick=${() => set({ image: '' })}>Remove photo</button>
        </div>`}
      </section>

      <section class="panel">
        <h2>Who can see it</h2>
        <fieldset>
          <legend class="field-label">Visibility</legend>
          <div class="chip-row wrap">${VISIBILITY.map(([v, l]) => html`<${Chip} key=${v} on=${f.visibility === v} onClick=${() => set({ visibility: v })}>${l}<//>`)}</div>
        </fieldset>
        <p class="muted">${VISIBILITY.find(v => v[0] === f.visibility)?.[2]}</p>
        ${f.visibility === 'group' && html`<${Field} label="Which group?" hint="Groups arrive with Communities. Until then a group-only event can be saved as a draft, not published.">
          <select class="input" disabled><option>No groups yet</option></select>
        <//>`}
        ${f.visibility === 'invite' && html`<p class="muted">The real app makes a hard-to-guess invite link when the event is published. This demo can’t restrict who opens a link.</p>`}
        <${FieldError} list=${missing} field="visibility"/>
        ${f.priceType === 'free' && html`<${Toggle} label="Waitlist" hint="Let people queue when the event is full. In this demo nobody can join yet." checked=${f.waitlist} onChange=${v => set({ waitlist: v })}/>`}
      </section>

      <div ref=${alertBox}>
        ${missing.length > 0 && html`<div class="notice" role="alert"><b>${published ? 'These need fixing before you can save' : 'Not ready yet. Still needed:'}</b><ul>${missing.map(m => html`<li key=${m.field + m.message}>${m.message}</li>`)}</ul></div>`}
      </div>
      <div class="form-actions">
        ${published
          ? html`<button type="button" class="btn btn-primary" onClick=${() => save('live')}>Save changes</button>
              ${reviewOf(existing) === 'changes_requested' && html`<button type="button" class="btn btn-accent" onClick=${() => save('live', { sendBack: true })}>Save and send back for review</button>`}`
          : html`<button type="button" class="btn btn-secondary" onClick=${() => save('draft')}>Save as draft</button>
              <button type="button" class="btn btn-primary" onClick=${() => save('publish')}>${trusted ? 'Publish' : 'Publish for review'}</button>`}
      </div>
      <p class="fine">Demo only. Events stay in this browser. Nothing is sent to anyone.</p>
    </div>
    ${suggesting && html`<${SuggestMood} org=${org} onClose=${() => setSuggesting(false)}/>`}
  <//>`;
}
