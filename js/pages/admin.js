// Admin dashboard: overview, organiser verification and trust, event review, mood suggestions, reports,
// members and audit log.
// DEMO ONLY. It runs on this browser's saved state. Nothing is sent anywhere and there is no access control here.
// All rows marked "Sample" are invented. Rows made in this browser are marked "From this browser": the organiser
// application, plus any event in `created` with a `reviewStatus` and any entry in `moodSuggestions`.
// In the real app, access is decided by the database (backend/supabase/migrations/001_core_accounts.sql),
// never by this page.
import { html, useState } from '../lib.js';
import { useStore, setState, notify } from '../store.js';
import { Chip, Stat, Field, Sheet, EmptyState, PageHeader, toast } from '../ui.js';
import { CLUSTERS, ALL_TAGS } from '../taxonomy.js';
import { MOODS } from '../data.js';
import { externalLink } from '../payment.js';

const SECTIONS = [
  ['overview', 'Overview'],
  ['organisers', 'Organiser checks'],
  ['events', 'Event review'],
  ['moods', 'Mood suggestions'],
  ['reports', 'Reports'],
  ['members', 'Members'],
  ['audit', 'Audit log'],
];
const ORG_STATUS = {
  pending: ['Pending review', 'badge-draft'],
  approved: ['Approved', 'badge-live'],
  rejected: ['Not approved', 'badge-warn'],
  suspended: ['Suspended', 'badge-private'],
};
const REVIEW_STATUS = {
  pending_review: ['Waiting for review', 'badge-draft'],
  approved: ['Approved', 'badge-live'],
  changes_requested: ['Changes requested', 'badge-warn'],
};
const MOOD_STATUS = { pending: ['Waiting', 'badge-draft'], approved: ['Approved', 'badge-live'], rejected: ['Declined', 'badge-past'] };
const REPORT_STATUS = {
  open: ['Open', 'badge-warn'],
  in_review: ['In review', 'badge-draft'],
  actioned: ['Action taken', 'badge-live'],
  dismissed: ['Dismissed', 'badge-past'],
};
const REASONS = {
  spam: 'Spam', suspected_scam: 'Suspected scam', harassment: 'Harassment', hate: 'Hate', unsafe: 'Unsafe',
  sexual_content: 'Sexual content', impersonation: 'Impersonation', wrong_info: 'Wrong information',
  intellectual_property: 'Copyright or brand', privacy: 'Privacy', other: 'Something else',
};
const TARGETS = { profile: 'Member', organiser: 'Organiser', event: 'Event', media: 'Picture', place: 'Place' };
// What an admin can do about each kind of reported thing.
const REPORT_ACTIONS = {
  profile: [['warn_user', 'Send a warning'], ['suspend_user', 'Suspend member']],
  organiser: [['suspend_organiser', 'Suspend organiser'], ['note', 'Handled another way']],
  event: [['request_changes', 'Hide until fixed'], ['cancel_event', 'Take event down'], ['note', 'Handled another way']],
};
const REPORT_FILTERS = [['queue', 'To do'], ['closed', 'Closed'], ['all', 'All']];
const MEMBER_FILTERS = [['all', 'All'], ['active', 'Active'], ['suspended', 'Suspended']];
const AUDIT_FILTERS = [['all', 'All'], ['organiser', 'Organisers'], ['event', 'Events'], ['mood', 'Moods'], ['report', 'Reports'], ['member', 'Members'], ['admin', 'Admin roles']];
const MIN_REASON = 5;
const DAY = 86400000;

const when = at => new Date(at).toLocaleString('en-GB', {
  timeZone: 'Africa/Nairobi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});
const newId = prefix => prefix + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// Invented starting rows. Times are relative, so the demo does not go stale.
function seed() {
  const now = Date.now();
  const org = (n, status, name, type, hosting, age) => ({
    id: 'sample-org-' + n, status, name, handle: 'sample-host-' + n, type, city: 'Nairobi', hosting,
    bio: 'Invented sample entry.', reason: '', reviewTrusted: false, at: now - age * DAY,
  });
  const event = (n, title, organiserId, reviewStatus, age, extra = {}) => ({
    id: 'sample-event-' + n, title: 'Sample event: ' + title, organiserId, reviewStatus, reviewNote: '',
    hook: 'Invented listing, here to show the review queue.', startsAt: now + (6 + n) * DAY,
    price: 0, priceType: 'free', ticketUrl: '', paymentDetails: '', categories: [], moods: [], at: now - age * DAY, ...extra,
  });
  const member = (letter, status, age, extra = {}) => ({
    id: 'sample-member-' + letter.toLowerCase(), name: 'Sample member ' + letter, city: 'Nairobi', status,
    joined: now - age * DAY, isAdmin: false, ...extra,
  });
  const report = (n, targetType, targetId, targetLabel, reason, details, reporter, status, age) => ({
    id: 'sample-report-' + n, targetType, targetId, targetLabel, reason, details, reporter, status, note: '',
    at: now - age * DAY,
  });
  return {
    organisers: [
      org(1, 'pending', 'Sample Workshop Studio', 'Organisation', 'Invented application: weekend craft workshops for beginners.', 2),
      org(2, 'pending', 'Sample Walking Host', 'Individual', 'Invented application: easy group walks on Saturday mornings.', 1),
      org(3, 'approved', 'Sample Music Collective', 'Organisation', 'Invented host: small live music evenings.', 20),
    ],
    events: [
      event(1, 'Evening Market', 'sample-org-3', 'approved', 9, { price: 300, priceType: 'paid', ticketUrl: 'https://tickets.example/evening-market', categories: ['Markets'], moods: ['Lively'] }),
      event(2, 'Rooftop Set', 'sample-org-3', 'pending_review', 2, { price: 800, priceType: 'paid', ticketUrl: 'http://pay.example/rooftop', paymentDetails: 'Invented text: pay the organiser before the day to hold a place.', categories: ['Live Music'], moods: ['Intimate'] }),
      event(3, 'Open Jam', 'sample-org-3', 'pending_review', 1, { categories: ['Live Music'], moods: ['Casual'] }),
    ],
    moodSuggestions: [
      { id: 'sample-mood-1', name: 'Candlelit', cluster_id: 'table', organiserName: 'Sample Music Collective', note: 'Invented reason: for our low-light evenings.', status: 'pending', decision_reason: '', at: now - 2 * DAY },
      { id: 'sample-mood-2', name: 'Chill', cluster_id: 'slow-down', organiserName: 'Sample Music Collective', note: 'Invented reason: shows how a repeat of an existing tag is caught.', status: 'pending', decision_reason: '', at: now - DAY },
    ],
    reports: [
      report(1, 'event', 'sample-event-1', 'Sample event: Evening Market', 'wrong_info', 'Invented report: the start time on the listing looks wrong.', 'Sample member B', 'open', 3),
      report(2, 'profile', 'sample-member-d', 'Sample member D', 'harassment', 'Invented report: unwanted comments in a profile bio.', 'Sample member A', 'open', 1),
      report(3, 'organiser', 'sample-org-3', 'Sample Music Collective', 'impersonation', 'Invented report: the page name may copy another group.', 'Sample member C', 'in_review', 4),
      report(4, 'event', 'sample-event-1', 'Sample event: Evening Market', 'suspected_scam', 'Invented report: the ticket link does not look like it belongs to the host.', 'Sample member A', 'open', 1),
    ],
    members: [
      member('A', 'active', 40),
      member('B', 'active', 25),
      member('C', 'active', 12),
      member('D', 'active', 5),
      member('E', 'suspended', 60),
      { ...member('F', 'active', 90, { isAdmin: true }), id: 'sample-admin', name: 'Sample admin' },
    ],
    takenDown: [],
    audit: [
      { id: 'sample-audit-1', at: now - 30 * DAY, area: 'admin', action: 'Admin role granted', target: 'Sample admin', note: 'Done in the database, not in the app.', sample: true },
      { id: 'sample-audit-2', at: now - 6 * DAY, area: 'member', action: 'Member suspended', target: 'Sample member E', note: 'Invented reason: repeated spam.', sample: true },
    ],
  };
}

// The demo keeps its admin rows under one key, so "Reset demo data" clears them with everything else.
// Sections added later are filled in if this browser saved an older set of demo rows.
const demoData = s => s.adminDemo ? { ...seed(), ...s.adminDemo } : seed();
const entry = (area, action, target, note = '') => ({ id: newId('audit'), at: Date.now(), area, action, target, note, sample: false });

// Change the demo rows and add the matching audit line in one step.
function record(change, line, extra) {
  setState(st => {
    const data = demoData(st);
    return { ...(extra ? extra(st) : {}), adminDemo: { ...data, ...change(data), audit: [line, ...data.audit] } };
  });
}
const patchRow = (list, id, patch) => list.map(x => x.id === id ? { ...x, ...patch } : x);

// The application made in this browser (if any) joins the invented ones.
function applications(s, data) {
  const mine = s.organizer && { ...s.organizer, id: 'this-browser', fromThisBrowser: true, city: s.organizer.city || 'Nairobi' };
  return mine ? [mine, ...data.organisers] : data.organisers;
}

// Events and mood suggestions made in this browser, if the organiser pages have saved any.
function reviewEvents(s, data) {
  const mine = (s.created || []).filter(e => REVIEW_STATUS[e.reviewStatus] && e.status !== 'draft').map(e => ({
    ...e, fromThisBrowser: true, organiserName: (s.organizer && s.organizer.name) || e.organizer,
    startsAt: Date.parse(e.date + 'T' + (e.time || '00:00') + '+03:00'),
  }));
  const samples = data.events.map(e => {
    const o = data.organisers.find(x => x.id === e.organiserId);
    return { ...e, organiserName: o ? o.name : 'Unknown organiser', trusted: !!(o && o.reviewTrusted) };
  });
  return [...mine, ...samples];
}
function moodRows(s, data) {
  const mine = (s.moodSuggestions || []).map(m => ({ status: 'pending', ...m, fromThisBrowser: true }));
  return [...mine, ...data.moodSuggestions];
}
const norm = v => String(v || '').trim().toLowerCase();
// The existing tag or mood a suggestion repeats, if any.
function existingMood(name, rows, selfId) {
  const n = norm(name);
  const tag = ALL_TAGS.find(t => norm(t.label) === n || t.values.some(v => norm(v) === n));
  if (tag) return tag.label;
  return MOODS.find(m => norm(m) === n) || (rows.find(m => m.id !== selfId && m.status === 'approved' && norm(m.name) === n) || {}).name || '';
}
const hasPayment = e => !!(String(e.ticketUrl || '').trim() || String(e.paymentDetails || '').trim());
const missingPayment = e => e.priceType === 'paid' && !hasPayment(e);

// ---- organiser decisions
const ORG_DECISIONS = {
  approve: { status: 'approved', log: 'Organiser approved', title: 'Application approved', text: () => 'You can publish events now. This is a demo decision.', toast: 'Application approved' },
  reinstate: { status: 'approved', log: 'Organiser reinstated', title: 'Application approved', text: () => 'You can publish events now. This is a demo decision.', toast: 'Organiser reinstated' },
  reject: { status: 'rejected', log: 'Organiser application rejected', title: 'Application not approved', text: r => 'Reason: ' + r, toast: 'Application rejected' },
  suspend: { status: 'suspended', log: 'Organiser suspended', title: 'Account suspended', text: r => r ? 'Reason: ' + r : 'Publishing is paused for this demo account.', toast: 'Organiser suspended' },
};

function decideOrganiser(app, kind, reason = '') {
  const d = ORG_DECISIONS[kind];
  // As in the database, only an approved organiser can keep the trusted mark.
  const patch = { status: d.status, reason: d.status === 'approved' ? '' : reason, ...(d.status === 'approved' ? {} : { reviewTrusted: false }) };
  const line = entry('organiser', d.log, app.name, reason);
  if (app.fromThisBrowser) {
    record(() => ({}), line, st => ({ organizer: { ...st.organizer, ...patch } }));
    notify(d.title, d.text(reason)); // only the real applicant in this browser gets a message
  } else {
    record(data => ({ organisers: patchRow(data.organisers, app.id, patch) }), line);
  }
  toast(d.toast);
}

function setTrusted(app, trusted, reason) {
  const line = entry('organiser', trusted ? 'Organiser marked as trusted' : 'Trusted mark removed', app.name, reason);
  if (app.fromThisBrowser) record(() => ({}), line, st => ({ organizer: { ...st.organizer, reviewTrusted: trusted } }));
  else record(data => ({ organisers: patchRow(data.organisers, app.id, { reviewTrusted: trusted }) }), line);
  toast(trusted ? 'Organiser marked as trusted' : 'Trusted mark removed');
}

// ---- event review and payment moderation
// One change to an event, wherever it lives. Returns what to merge into the demo rows and the saved state.
function patchEvent(event, patch) {
  return {
    rows: data => event.fromThisBrowser ? {} : { events: patchRow(data.events, event.id, patch) },
    state: st => event.fromThisBrowser ? { created: patchRow(st.created, event.id, patch) } : {},
  };
}
function reviewEvent(event, reviewStatus, reason = '') {
  const approved = reviewStatus === 'approved';
  const change = patchEvent(event, { reviewStatus, reviewNote: approved ? '' : reason });
  record(change.rows, entry('event', approved ? 'Event approved' : 'Changes requested', event.title, reason), change.state);
  if (event.fromThisBrowser) notify(approved ? 'Event approved' : 'Changes requested', approved ? event.title + ' passed review. This is a demo decision.' : event.title + ': ' + reason);
  toast(approved ? 'Event approved' : 'Changes requested');
}
// ---- mood suggestions
function decideMood(mood, status, { cluster = '', reason = '' } = {}) {
  const patch = { status, decision_reason: reason, ...(cluster ? { cluster_id: cluster } : {}) };
  const where = (CLUSTERS.find(c => c.id === cluster) || {}).label;
  record(data => mood.fromThisBrowser ? {} : { moodSuggestions: patchRow(data.moodSuggestions, mood.id, patch) },
    entry('mood', status === 'approved' ? 'Mood approved' : 'Mood declined', mood.name, where ? 'Cluster: ' + where : reason),
    mood.fromThisBrowser ? st => ({ moodSuggestions: patchRow(st.moodSuggestions, mood.id, patch) }) : undefined);
  toast(status === 'approved' ? 'Mood approved' : 'Mood declined');
}

// A report filed by someone using this browser joins the moderation queue.
export function fileReport({ targetType, targetId, targetLabel, reason, details, reporter }) {
  const row = { id: newId('report'), targetType, targetId, targetLabel, reason, details, reporter: reporter || 'You', status: 'open', at: Date.now(), fromThisBrowser: true };
  record(data => ({ reports: [row, ...data.reports] }), entry('report', 'Report filed', targetLabel, reason));
}

// ---- report decisions
const REPORT_MOVES = {
  start: { status: 'in_review', log: 'Report review started', toast: 'You are reviewing this report' },
  release: { status: 'open', log: 'Report returned to the queue', toast: 'Report returned to the queue' },
  reopen: { status: 'in_review', log: 'Report reopened', toast: 'Report reopened' },
  dismiss: { status: 'dismissed', log: 'Report dismissed', toast: 'Report dismissed' },
};

function moveReport(report, kind, note = '') {
  const m = REPORT_MOVES[kind];
  record(data => ({ reports: patchRow(data.reports, report.id, { status: m.status, note: kind === 'dismiss' ? note : '' }) }),
    entry('report', m.log, report.targetLabel, note));
  toast(m.toast);
}

function actOnReport(report, action, reason) {
  const label = REPORT_ACTIONS[report.targetType].find(a => a[0] === action)[1];
  record(data => {
    const out = { reports: patchRow(data.reports, report.id, { status: 'actioned', note: label + ': ' + reason }) };
    if (action === 'suspend_user') out.members = patchRow(data.members, report.targetId, { status: 'suspended' });
    if (action === 'suspend_organiser') out.organisers = patchRow(data.organisers, report.targetId, { status: 'suspended', reason, reviewTrusted: false });
    if (action === 'cancel_event') out.takenDown = [...data.takenDown, report.targetId];
    if (action === 'request_changes') out.events = patchRow(data.events, report.targetId, { reviewStatus: 'changes_requested', reviewNote: reason });
    return out;
  }, entry('report', 'Report actioned (' + label.toLowerCase() + ')', report.targetLabel, reason));
  toast('Action recorded');
}

// ---- member decisions
function setMember(member, kind, reason = '') {
  if (member.isAdmin) return;
  const log = { suspend: 'Member suspended', reinstate: 'Member reinstated', warn: 'Member warned' }[kind];
  record(data => kind === 'warn' ? {} : { members: patchRow(data.members, member.id, { status: kind === 'suspend' ? 'suspended' : 'active' }) },
    entry('member', log, member.name, reason));
  toast(log);
}

const Badge = ({ map, value }) => {
  const [text, cls] = map[value] || ['Unknown', 'badge-draft'];
  return html`<span class=${'badge ' + cls}>${text}</span>`;
};
const SourceBadge = ({ mine }) => html`<span class="badge badge-private">${mine ? 'From this browser' : 'Sample'}</span>`;
const FilterRow = ({ label, options, value, onPick }) => html`<div class="chip-row wrap" role="group" aria-label=${label}>
  ${options.map(([id, text]) => html`<${Chip} key=${id} on=${value === id} onClick=${() => onPick(id)}>${text}<//>`)}
</div>`;

// What people would be sent to or told to do. Shown as text only: the admin page never makes these links clickable.
function PaymentInfo({ event }) {
  const url = String(event.ticketUrl || '').trim();
  const link = externalLink(url);
  const text = String(event.paymentDetails || '').trim();
  return html`<div class="detail-list">
    <p><b>Ticket link (leaves City Atlas)</b><br/>${url ? html`${link ? html`Goes to <b>${link.host}</b>` : html`<b>Not a plain web link. The app will not offer it.</b>`}<br/><span class="muted">${url}</span>` : 'None'}</p>
    <p><b>Payment details (paid to the organiser directly)</b><br/>${text || 'None'}</p>
    ${link && !link.secure && html`<p class="notice"><b>Check the link.</b> It does not start with https.</p>`}
    ${missingPayment(event) && html`<p class="notice"><b>Paid event with no ticket link or payment details.</b> It cannot be approved yet.</p>`}
  </div>`;
}

function EventReview({ events, data, ask }) {
  const [filter, setFilter] = useState('pending_review');
  const options = [['pending_review', 'Waiting'], ['changes_requested', 'Changes requested'], ['approved', 'Approved'], ['all', 'All']];
  const shown = events.filter(e => filter === 'all' || e.reviewStatus === filter).sort((a, b) => a.at - b.at || a.startsAt - b.startsAt);

  return html`<section>
    <div class="section-head"><div><h2>Event review</h2><p>Events are public only once approved. Check the listing, the ticket link and the payment details.</p></div></div>
    <${FilterRow} label="Filter events" options=${options} value=${filter} onPick=${setFilter}/>
    ${!shown.length
      ? html`<${EmptyState} icon="calendar" title=${filter === 'pending_review' ? 'No events waiting' : 'Nothing in this list'} text=${filter === 'pending_review' ? 'New and resubmitted events will show here.' : 'Try another filter.'}/>`
      : html`<div class="list">${shown.map(e => html`<article class="panel" key=${e.id}>
        <div class="section-head">
          <div><h3>${e.title}</h3><p>${e.organiserName}${e.trusted ? ' (trusted)' : ''} · ${when(e.startsAt)} · ${e.priceType === 'paid' ? 'KES ' + e.price : e.priceType === 'donation' ? 'Donation' : 'Free'}</p></div>
          <div class="form-actions"><${SourceBadge} mine=${e.fromThisBrowser}/><${Badge} map=${REVIEW_STATUS} value=${e.reviewStatus}/>${data.takenDown.includes(e.id) && html`<span class="badge badge-warn">Taken down</span>`}</div>
        </div>
        <p>${e.hook}</p>
        <p class="muted">${[...(e.categories || []), ...(e.moods || [])].join(' · ') || 'No tags'}</p>
        <${PaymentInfo} event=${e}/>
        ${e.reviewNote && html`<p class="notice"><b>Sent to the organiser</b> ${e.reviewNote}</p>`}
        ${!data.takenDown.includes(e.id) && html`<div class="form-actions">
          ${e.reviewStatus !== 'approved' && html`<button type="button" class="btn btn-primary" disabled=${missingPayment(e)} onClick=${() => reviewEvent(e, 'approved')}>Approve</button>`}
          ${e.reviewStatus !== 'changes_requested' && html`<button type="button" class="btn btn-secondary" onClick=${() => ask({ type: 'event-changes', row: e })}>Request changes</button>`}
        </div>`}
      </article>`)}</div>`}
  </section>`;
}

function MoodQueue({ moods, ask }) {
  const [filter, setFilter] = useState('pending');
  const options = [['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Declined'], ['all', 'All']];
  const shown = moods.filter(m => filter === 'all' || m.status === filter);

  return html`<section>
    <div class="section-head"><div><h2>Mood suggestions</h2><p>Approve a new mood into one cluster of the filter map, or decline it. An approved mood becomes a filter once an upcoming public event uses it.</p></div></div>
    <${FilterRow} label="Filter suggestions" options=${options} value=${filter} onPick=${setFilter}/>
    <p class="muted">In this demo, approving a mood does not change the filters on Explore or For You.</p>
    ${!shown.length
      ? html`<${EmptyState} icon="sparkles" title=${filter === 'pending' ? 'No suggestions waiting' : 'Nothing in this list'} text=${filter === 'pending' ? 'Moods that organisers suggest will show here.' : 'Try another filter.'}/>`
      : html`<div class="list">${shown.map(m => {
        const repeat = m.status === 'pending' ? existingMood(m.name, moods, m.id) : '';
        const cluster = CLUSTERS.find(c => c.id === m.cluster_id);
        return html`<article class="panel" key=${m.id}>
          <div class="section-head">
            <div><h3>${m.name}</h3><p>Suggested by ${m.organiserName || 'an organiser'}${cluster ? (m.status === 'approved' ? ' · in ' : ' · proposed for ') + cluster.label : ''}</p></div>
            <div class="form-actions"><${SourceBadge} mine=${m.fromThisBrowser}/><${Badge} map=${MOOD_STATUS} value=${m.status}/></div>
          </div>
          <p>${m.note || 'No reason given.'}</p>
          ${repeat && html`<p class="notice"><b>Already on the filter map</b> as “${repeat}”. Decline it, and point the organiser to that tag.</p>`}
          ${m.status === 'rejected' && m.decision_reason && html`<p class="muted">Declined: ${m.decision_reason}</p>`}
          ${m.status === 'pending' && html`<div class="form-actions">
            <button type="button" class="btn btn-primary" aria-label=${'Approve mood ' + m.name} disabled=${!!repeat} onClick=${() => ask({ type: 'mood-approve', row: m })}>Approve</button>
            <button type="button" class="btn btn-secondary" aria-label=${'Decline mood ' + m.name} onClick=${() => ask({ type: 'mood-decline', row: m })}>Decline</button>
          </div>`}
        </article>`;
      })}</div>`}
  </section>`;
}

function Overview({ apps, data, events, moods, go }) {
  const pending = apps.filter(a => a.status === 'pending');
  const open = data.reports.filter(r => r.status === 'open');
  const reviewing = data.reports.filter(r => r.status === 'in_review');
  const suspended = data.members.filter(m => m.status === 'suspended').length;
  const week = data.audit.filter(a => a.at > Date.now() - 7 * DAY).length;
  const waiting = [...open, ...reviewing].sort((a, b) => a.at - b.at);
  const toReview = events.filter(e => e.reviewStatus === 'pending_review');
  const newMoods = moods.filter(m => m.status === 'pending');
  const scams = waiting.filter(r => r.reason === 'suspected_scam');

  return html`<section>
    <div class="grid-stats">
      <${Stat} icon="shield" label="Organisers waiting" value=${pending.length} note="Applications to check"/>
      <${Stat} icon="calendar" label="Events to review" value=${toReview.length} note="Not public yet"/>
      <${Stat} icon="flame" label="Suspected scams" value=${scams.length} note="Reports not closed"/>
      <${Stat} icon="sparkles" label="Mood suggestions" value=${newMoods.length} note="Waiting"/>
      <${Stat} icon="bell" label="Open reports" value=${open.length} note="Not picked up yet"/>
      <${Stat} icon="eye" label="In review" value=${reviewing.length} note="Being looked at"/>
      <${Stat} icon="users" label="Members" value=${data.members.length} note="Sample rows"/>
      <${Stat} icon="user" label="Suspended" value=${suspended} note="Sample rows"/>
      <${Stat} icon="chart" label="Logged in 7 days" value=${week} note="Audit entries"/>
    </div>
  </section>
  <section class="panel">
    <h2>Needs attention</h2>
    ${!pending.length && !waiting.length && !toReview.length && !newMoods.length
      ? html`<${EmptyState} icon="check" title="Nothing is waiting" text="New applications, events, reports and suggestions will show here."/>`
      : html`<div class="list">
        ${scams.length > 0 && html`<div class="list-row">
          <div><b>${scams.length} suspected ${scams.length === 1 ? 'scam' : 'scams'} to check first</b><small>${scams.map(r => r.targetLabel).join(', ')}</small></div>
          <button type="button" class="btn btn-primary" onClick=${() => go('reports')}>Check scam reports</button>
        </div>`}
        ${toReview.length > 0 && html`<div class="list-row">
          <div><b>${toReview.length} ${toReview.length === 1 ? 'event' : 'events'} waiting for review</b><small>${toReview.map(e => e.title).join(', ')}</small></div>
          <button type="button" class="btn btn-secondary" onClick=${() => go('events')}>Open event review</button>
        </div>`}
        ${newMoods.length > 0 && html`<div class="list-row">
          <div><b>${newMoods.length} mood ${newMoods.length === 1 ? 'suggestion' : 'suggestions'}</b><small>${newMoods.map(m => m.name).join(', ')}</small></div>
          <button type="button" class="btn btn-secondary" onClick=${() => go('moods')}>Open mood suggestions</button>
        </div>`}
        ${pending.length > 0 && html`<div class="list-row">
          <div><b>${pending.length} organiser ${pending.length === 1 ? 'application' : 'applications'} to check</b><small>${pending.map(a => a.name).join(', ')}</small></div>
          <button type="button" class="btn btn-secondary" onClick=${() => go('organisers')}>Open organiser checks</button>
        </div>`}
        ${waiting.length > 0 && html`<div class="list-row">
          <div><b>${waiting.length} ${waiting.length === 1 ? 'report' : 'reports'} not closed</b><small>Oldest filed ${when(waiting[0].at)}: ${waiting[0].targetLabel}</small></div>
          <button type="button" class="btn btn-secondary" onClick=${() => go('reports')}>Open reports</button>
        </div>`}
      </div>`}
  </section>`;
}

function Organisers({ apps, ask }) {
  const [filter, setFilter] = useState('pending');
  const shown = filter === 'all' ? apps : apps.filter(a => a.status === filter);
  const options = [['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Not approved'], ['suspended', 'Suspended'], ['all', 'All']];
  const mineHidden = apps.some(a => a.fromThisBrowser && !shown.includes(a));

  return html`<section>
    <div class="section-head"><div><h2>Organiser verification</h2><p>Approve who can publish events.</p></div></div>
    <${FilterRow} label="Filter applications" options=${options} value=${filter} onPick=${setFilter}/>
    ${!apps.some(a => a.fromThisBrowser) && html`<p class="muted">No application has been made in this browser. <a href="#/organizer/apply">Become an organiser</a> to add one.</p>`}
    ${mineHidden && html`<p class="muted">The application from this browser is under another filter. <button type="button" class="link-btn" onClick=${() => setFilter('all')}>Show all</button></p>`}
    ${!shown.length
      ? html`<${EmptyState} icon="shield" title=${filter === 'pending' ? 'No applications waiting' : 'Nothing in this list'} text=${filter === 'pending' ? 'New organiser applications will show here.' : 'Try another filter.'}/>`
      : html`<div class="list">${shown.map(a => html`<article class="panel" key=${a.id}>
        <div class="section-head">
          <div><h3>${a.name}</h3><p>@${a.handle} · ${a.type} · ${a.city}</p></div>
          <div class="form-actions"><${SourceBadge} mine=${a.fromThisBrowser}/><${Badge} map=${ORG_STATUS} value=${a.status}/>${a.reviewTrusted && html`<span class="badge">Trusted: skips event review</span>`}</div>
        </div>
        <p><b>What they host</b></p>
        <p>${a.hosting || 'Not given.'}</p>
        <p><b>Bio</b></p>
        <p>${a.bio || 'Not given.'}</p>
        ${a.reason && html`<p class="notice"><b>Last reason</b> ${a.reason}</p>`}
        <div class="form-actions">
          ${a.status === 'pending' && html`<button type="button" class="btn btn-primary" onClick=${() => decideOrganiser(a, 'approve')}>Approve</button>`}
          ${a.status === 'pending' && html`<button type="button" class="btn btn-danger" onClick=${() => ask({ type: 'org-reject', row: a })}>Reject</button>`}
          ${a.status === 'rejected' && html`<button type="button" class="btn btn-primary" onClick=${() => decideOrganiser(a, 'approve')}>Approve anyway</button>`}
          ${a.status === 'approved' && !a.reviewTrusted && html`<button type="button" class="btn btn-secondary" onClick=${() => ask({ type: 'org-trust', row: a })}>Mark as trusted</button>`}
          ${a.reviewTrusted && html`<button type="button" class="btn btn-secondary" onClick=${() => ask({ type: 'org-untrust', row: a })}>Remove trusted mark</button>`}
          ${a.status === 'approved' && html`<button type="button" class="btn btn-danger" onClick=${() => ask({ type: 'org-suspend', row: a })}>Suspend</button>`}
          ${a.status === 'suspended' && html`<button type="button" class="btn btn-primary" onClick=${() => decideOrganiser(a, 'reinstate')}>Reinstate</button>`}
        </div>
      </article>`)}</div>`}
  </section>`;
}

function Reports({ data, ask }) {
  const [filter, setFilter] = useState('queue');
  const closed = r => r.status === 'actioned' || r.status === 'dismissed';
  const shown = data.reports
    .filter(r => filter === 'all' || (filter === 'closed' ? closed(r) : !closed(r)))
    .sort((a, b) => (b.reason === 'suspected_scam') - (a.reason === 'suspected_scam') || a.at - b.at);

  return html`<section>
    <div class="section-head"><div><h2>Reports and moderation</h2><p>Suspected scams first, then oldest. The person reported never sees who sent a report.</p></div></div>
    <${FilterRow} label="Filter reports" options=${REPORT_FILTERS} value=${filter} onPick=${setFilter}/>
    <p class="muted">Check where a ticket link goes and what the payment text asks for. “Hide until fixed” keeps both as evidence. Sample reports: actions change these demo rows only. “Take event down” does not touch any event on Explore.</p>
    ${!shown.length
      ? html`<${EmptyState} icon="check" title=${filter === 'queue' ? 'The queue is clear' : 'No reports here yet'} text=${filter === 'queue' ? 'New reports will show here.' : 'Closed reports will show here.'}/>`
      : html`<div class="list">${shown.map(r => html`<article class="panel" key=${r.id}>
        <div class="section-head">
          <div><h3>${r.targetLabel}</h3><p>${TARGETS[r.targetType]} · ${REASONS[r.reason]} · ${when(r.at)}</p></div>
          <div class="form-actions"><${SourceBadge} mine=${r.fromThisBrowser}/><${Badge} map=${REPORT_STATUS} value=${r.status}/></div>
        </div>
        <p>${r.details || 'No details given.'}</p>
        ${r.targetType === 'event' && data.events.some(e => e.id === r.targetId) && html`<${PaymentInfo} event=${data.events.find(e => e.id === r.targetId)}/>`}
        <p class="muted">Reported by ${r.reporter}${data.takenDown.includes(r.targetId) ? ' · Marked as taken down in this demo' : ''}</p>
        ${r.note && html`<p class="notice"><b>Outcome</b> ${r.note}</p>`}
        <div class="form-actions">
          ${r.status === 'open' && html`<button type="button" class="btn btn-primary" onClick=${() => moveReport(r, 'start')}>Start review</button>`}
          ${r.status === 'in_review' && html`<button type="button" class="btn btn-primary" onClick=${() => ask({ type: 'report-act', row: r })}>Take action</button>`}
          ${!closed(r) && html`<button type="button" class="btn btn-secondary" onClick=${() => ask({ type: 'report-dismiss', row: r })}>Dismiss</button>`}
          ${r.status === 'in_review' && html`<button type="button" class="btn btn-ghost" onClick=${() => moveReport(r, 'release')}>Return to queue</button>`}
          ${closed(r) && html`<button type="button" class="btn btn-secondary" onClick=${() => moveReport(r, 'reopen')}>Reopen</button>`}
        </div>
      </article>`)}</div>`}
  </section>`;
}

function Members({ data, ask }) {
  const [term, setTerm] = useState('');
  const [filter, setFilter] = useState('all');
  const needle = term.trim().toLowerCase();
  const shown = data.members.filter(m => (filter === 'all' || m.status === filter) && (!needle || m.name.toLowerCase().includes(needle)));
  const openCount = id => data.reports.filter(r => r.targetType === 'profile' && r.targetId === id && (r.status === 'open' || r.status === 'in_review')).length;

  return html`<section>
    <div class="section-head"><div><h2>Members</h2><p>Names and account status only. Contact details and preferences are not shown to admins.</p></div></div>
    <div class="form">
      <${Field} label="Search by display name">
        <input class="input" type="search" maxlength="40" autocomplete="off" value=${term} onInput=${e => setTerm(e.target.value)}/>
      <//>
    </div>
    <${FilterRow} label="Filter members" options=${MEMBER_FILTERS} value=${filter} onPick=${setFilter}/>
    <p class="muted">All members listed here are invented sample rows.</p>
    ${!shown.length
      ? html`<${EmptyState} icon="users" title="No members match" text="Try another name or filter." action="Clear search" onClick=${() => { setTerm(''); setFilter('all'); }}/>`
      : html`<div class="list">${shown.map(m => html`<div class="list-row" key=${m.id}>
        <div><b>${m.name}</b><small>${m.city} · joined ${when(m.joined)}${openCount(m.id) ? ` · ${openCount(m.id)} open ${openCount(m.id) === 1 ? 'report' : 'reports'}` : ''}</small></div>
        <${SourceBadge}/>
        ${m.isAdmin && html`<span class="badge">Admin</span>`}
        <span class=${'badge ' + (m.status === 'active' ? 'badge-live' : 'badge-private')}>${m.status === 'active' ? 'Active' : 'Suspended'}</span>
        ${m.isAdmin
          ? html`<small>Admin roles are changed in the database, not here.</small>`
          : html`<div class="form-actions">
            <button type="button" class="btn btn-ghost" aria-label=${'Warn ' + m.name} onClick=${() => ask({ type: 'member-warn', row: m })}>Warn</button>
            ${m.status === 'active'
              ? html`<button type="button" class="btn btn-danger" aria-label=${'Suspend ' + m.name} onClick=${() => ask({ type: 'member-suspend', row: m })}>Suspend</button>`
              : html`<button type="button" class="btn btn-secondary" aria-label=${'Reinstate ' + m.name} onClick=${() => setMember(m, 'reinstate')}>Reinstate</button>`}
          </div>`}
      </div>`)}</div>`}
  </section>`;
}

function AuditLog({ data }) {
  const [filter, setFilter] = useState('all');
  const shown = data.audit.filter(a => filter === 'all' || a.area === filter).sort((a, b) => b.at - a.at);

  return html`<section>
    <div class="section-head"><div><h2>Audit log</h2><p>Newest first. Times are Nairobi time.</p></div></div>
    <${FilterRow} label="Filter the audit log" options=${AUDIT_FILTERS} value=${filter} onPick=${setFilter}/>
    <p class="muted">This demo log is kept in this browser and can be cleared. The planned database log is append-only.</p>
    ${!shown.length
      ? html`<${EmptyState} icon="clock" title="No entries yet" text="Decisions you make are listed here."/>`
      : html`<div class="list">${shown.map(a => html`<div class="list-row" key=${a.id}>
        <div><b>${a.action}: ${a.target}</b><small>${when(a.at)} · ${a.sample ? 'Sample entry' : 'Demo admin, this browser'}</small>${a.note && html`<p>${a.note}</p>`}</div>
      </div>`)}</div>`}
  </section>`;
}

// One dialog for every decision that needs a reason.
const DIALOGS = {
  'org-reject': { title: 'Reject application', button: 'Reject application', label: 'Reason, shown to the organiser', required: true, help: 'so the organiser knows what to fix' },
  'org-suspend': { title: 'Suspend organiser', button: 'Suspend', label: 'Reason (optional)', required: false, intro: 'Publishing stops until you reinstate them. In this demo, events that are already live stay visible.' },
  'org-trust': { title: 'Mark as trusted', button: 'Mark as trusted', label: 'Why they are trusted, for admins', required: true, help: 'so another admin can follow the decision', intro: 'From now on their events can be public without waiting for review. Events already waiting stay in the queue. Reports and takedowns still apply, and suspending them removes the mark.' },
  'org-untrust': { title: 'Remove trusted mark', button: 'Remove trusted mark', label: 'Reason, for admins', required: true, help: 'so another admin can follow the decision', intro: 'Their new events will wait for review again.' },
  'event-changes': { title: 'Request changes', button: 'Send request', label: 'What needs to change, shown to the organiser', required: true, help: 'so the organiser knows what to fix, and do not name or describe any reporter', intro: 'The event stays out of public view until it is approved. Its ticket link and payment details are kept for checking.' },
  'mood-approve': { title: 'Approve mood', button: 'Approve mood', label: '', required: false, intro: 'It goes into one cluster. The organiser’s choice is selected; change it if another fits better.' },
  'mood-decline': { title: 'Decline mood', button: 'Decline mood', label: 'Reason, shown to the organiser', required: true, help: 'so the organiser knows why' },
  'report-dismiss': { title: 'Dismiss report', button: 'Dismiss report', label: 'Note for admins', required: true, help: 'so another admin can follow the decision' },
  'report-act': { title: 'Take action', button: 'Confirm action', label: 'Reason', required: true, help: 'and do not name or describe the reporter', intro: 'The reason may be shown to the person affected. This closes the report.' },
  'member-warn': { title: 'Warn member', button: 'Send warning', label: 'Message, shown to the member', required: true, help: 'so the member knows what to change', intro: 'Demo only. No message is delivered for a sample member.' },
  'member-suspend': { title: 'Suspend member', button: 'Suspend member', label: 'Reason, shown to the member', required: true, help: 'so the member knows why', intro: 'They could still sign in, read their own data, download it and delete their account. They could not post or change anything.' },
};

function Decision({ dialog, data, onClose }) {
  const { type, row } = dialog;
  const cfg = DIALOGS[type];
  // An admin account cannot be suspended from the dashboard.
  const targetIsAdmin = type === 'report-act' && data.members.some(m => m.id === row.targetId && m.isAdmin);
  const actions = type === 'report-act'
    ? (REPORT_ACTIONS[row.targetType] || []).filter(a => !(targetIsAdmin && a[0] === 'suspend_user')
)
    : [];
  const [action, setAction] = useState(type === 'mood-approve' ? row.cluster_id || '' : '');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');

  const confirm = () => {
    const r = reason.trim();
    if (type === 'report-act' && !action) { setErr('Choose an action first.'); return; }
    if (type === 'mood-approve' && !action) { setErr('Choose a cluster first.'); return; }
    if (cfg.required && r.length < MIN_REASON) { setErr(`Add a short reason, at least ${MIN_REASON} characters, ${cfg.help}.`); return; }
    if (type === 'org-reject') decideOrganiser(row, 'reject', r);
    if (type === 'org-suspend') decideOrganiser(row, 'suspend', r);
    if (type === 'report-dismiss') moveReport(row, 'dismiss', r);
    if (type === 'report-act') actOnReport(row, action, r);
    if (type === 'member-warn') setMember(row, 'warn', r);
    if (type === 'member-suspend') setMember(row, 'suspend', r);
    if (type === 'org-trust') setTrusted(row, true, r);
    if (type === 'org-untrust') setTrusted(row, false, r);
    if (type === 'event-changes') reviewEvent(row, 'changes_requested', r);
    if (type === 'mood-approve') decideMood(row, 'approved', { cluster: action });
    if (type === 'mood-decline') decideMood(row, 'rejected', { reason: r });
    onClose();
  };
  const danger = !['report-act', 'member-warn', 'org-trust', 'org-untrust', 'event-changes', 'mood-approve'].includes(type);

  return html`<${Sheet} title=${cfg.title} onClose=${onClose} footer=${html`<button type="button" class="btn btn-ghost" onClick=${onClose}>Cancel</button><button type="button" class=${'btn ' + (danger ? 'btn-danger' : 'btn-primary')} onClick=${confirm}>${cfg.button}</button>`}>
    <p><b>${row.name || row.targetLabel || row.title}</b></p>
    ${cfg.intro && html`<p>${cfg.intro}</p>`}
    ${type === 'report-act' && html`<${FilterRow} label="Action" options=${actions} value=${action} onPick=${v => { setAction(v); setErr(''); }}/>`}
    ${type === 'mood-approve' && html`<${FilterRow} label="Cluster" options=${CLUSTERS.map(c => [c.id, c.label])} value=${action} onPick=${v => { setAction(v); setErr(''); }}/>`}
    ${type === 'mood-approve' && err && html`<p class="field-error" role="alert">${err}</p>`}
    ${cfg.label && html`<${Field} label=${cfg.label} error=${err}>
      <textarea class="input" rows="3" maxlength="300" value=${reason} onInput=${e => { setReason(e.target.value); setErr(''); }}></textarea>
    <//>`}
  <//>`;
}

export function AdminPage() {
  const s = useStore();
  const [section, setSection] = useState('overview');
  const [dialog, setDialog] = useState(null);
  const [initial] = useState(seed); // keeps sample times steady until the first change is saved
  const data = s.adminDemo ? { ...initial, ...s.adminDemo } : initial; // fills sections added since the rows were saved
  const apps = applications(s, data);
  const events = reviewEvents(s, data);
  const moods = moodRows(s, data);
  const counts = {
    organisers: apps.filter(a => a.status === 'pending').length,
    events: events.filter(e => e.reviewStatus === 'pending_review').length,
    moods: moods.filter(m => m.status === 'pending').length,
    reports: data.reports.filter(r => r.status === 'open' || r.status === 'in_review').length,
  };
  const resetSamples = () => {
    setState({ adminDemo: seed() });
    toast('Sample rows reset');
  };

  return html`<div class="page page-admin">
    <${PageHeader} title="Admin dashboard" sub="Demo admin. Anyone can open this; there is no real moderation." backTo="/">
      <button type="button" class="btn btn-secondary" onClick=${resetSamples}>Reset sample rows</button>
    <//>
    <p class="notice"><b>Demo.</b> Rows marked “Sample” are invented. Decisions are saved in this browser only. Anything from this browser’s own organiser pages is marked “From this browser”.</p>
    <nav class="tabs" aria-label="Admin sections">${SECTIONS.map(([id, label]) => html`<button type="button" key=${id}
      class=${id === section ? 'tab on' : 'tab'} aria-current=${id === section ? 'page' : null} onClick=${() => setSection(id)}>
      ${label}${counts[id] > 0 && html` <span class="badge badge-warn" aria-label=${counts[id] + ' waiting'}>${counts[id]}</span>`}
    </button>`)}</nav>
    ${section === 'overview' && html`<${Overview} apps=${apps} data=${data} events=${events} moods=${moods} go=${setSection}/>`}
    ${section === 'events' && html`<${EventReview} events=${events} data=${data} ask=${setDialog}/>`}
    ${section === 'moods' && html`<${MoodQueue} moods=${moods} ask=${setDialog}/>`}
    ${section === 'organisers' && html`<${Organisers} apps=${apps} ask=${setDialog}/>`}
    ${section === 'reports' && html`<${Reports} data=${data} ask=${setDialog}/>`}
    ${section === 'members' && html`<${Members} data=${data} ask=${setDialog}/>`}
    ${section === 'audit' && html`<${AuditLog} data=${data}/>`}
    ${dialog && html`<${Decision} key=${dialog.type + dialog.row.id} dialog=${dialog} data=${data} onClose=${() => setDialog(null)}/>`}
  </div>`;
}
