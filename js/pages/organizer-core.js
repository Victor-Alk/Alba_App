// Organiser rules for the demo. Pure functions only (no browser or UI imports), so they can be tested in Node.
// They mirror backend/supabase/migrations/002_organisers.sql. In the real app the database enforces them;
// here they only keep the demo honest.
//
// Demo event fields used here: status 'draft'|'live'|'cancelled', reviewStatus 'pending_review'|'approved'|
// 'changes_requested' (only meaningful once published; missing means approved, for older and sample events),
// reviewNote, ticketUrl, paymentDetails, waitlist, unset (form fields a draft has not filled in yet).
import { CATEGORIES, MOODS, AUDIENCES, NEIGHBOURHOODS, ORGANIZERS, isoDate } from '../data.js';
import { CLUSTERS, NEEDS } from '../taxonomy.js';

export const HOUR = 36e5;
export const DAY = 864e5;
export const EVENT_LENGTH_HOURS = 3; // an event with no end time counts as over 3 hours after it starts
export const MAX_PENDING_MOODS = 5;
export const ORG_TYPES = ['Individual', 'Organisation'];
export const VISIBILITY = [
  ['public', 'Public', 'Anyone can find it once it is approved.'],
  ['invite', 'Invite only', 'Only people with your link can open it.'],
  ['group', 'Group only', 'For one of your groups.'],
];
export const TICKET_TYPES = [['free', 'Free'], ['paid', 'Paid'], ['donation', 'Donation']];
export const FILTERS = [
  ['all', 'All'], ['live', 'Live'], ['review', 'In review'], ['drafts', 'Drafts'], ['past', 'Past'],
  ['public', 'Public'], ['private', 'Private'], ['cancelled', 'Cancelled'],
];

// ---------------------------------------------------------------- event state
export const reviewOf = e => e.reviewStatus || 'approved';
// City Atlas manages places only for free events. For paid and donation events people can only say
// "I'm going": money and tickets stay with the organiser, so the app cannot know what has sold.
export const isFreeEvent = e => !e.price && (!e.priceType || e.priceType === 'free');
export const hasField = (e, key) => !(e.unset || []).includes(key);
export const eventHasDate = e => hasField(e, 'date');
export function startOf(e) {
  if (!hasField(e, 'date')) return null;
  const d = new Date(`${e.date}T${hasField(e, 'time') ? e.time : '23:59'}:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}
export function isFinished(e, now = new Date()) {
  const start = startOf(e);
  return !!start && start.getTime() + EVENT_LENGTH_HOURS * HOUR <= now.getTime();
}

// One word for where an event stands. 'live' means published, approved and not over.
export function stageOf(e, now = new Date()) {
  if (e.status === 'cancelled') return 'cancelled';
  if (e.status === 'draft') return 'draft';
  if (isFinished(e, now)) return 'past';
  if (reviewOf(e) === 'pending_review') return 'in_review';
  if (reviewOf(e) === 'changes_requested') return 'changes';
  return 'live';
}
export const STAGE_LABEL = {
  draft: ['Draft', 'badge-draft'], in_review: ['In review', 'badge-draft'], changes: ['Changes requested', 'badge-warn'],
  live: ['Published', 'badge-live'], past: ['Past', 'badge-past'], cancelled: ['Cancelled', 'badge-warn'],
};
export const VISIBILITY_LABEL = { public: 'Public', invite: 'Invite only', group: 'Group only' };

// May strangers see it in lists? The same gate as the database: published, approved and public.
export const isListed = e => e.status === 'live' && reviewOf(e) === 'approved' && e.visibility === 'public';

export function matchesFilter(e, filter, now = new Date()) {
  const stage = stageOf(e, now);
  if (filter === 'live') return stage === 'live';
  if (filter === 'review') return stage === 'in_review' || stage === 'changes';
  if (filter === 'drafts') return stage === 'draft';
  if (filter === 'past') return stage === 'past';
  if (filter === 'public') return e.visibility === 'public';
  if (filter === 'private') return e.visibility !== 'public';
  if (filter === 'cancelled') return stage === 'cancelled';
  return true;
}

// List order: still to come first (soonest at the top, undated drafts before them), then
// finished and cancelled ones, newest first.
export function listOrder(events, now = new Date()) {
  const when = e => startOf(e)?.getTime() ?? 0;
  const over = e => ['past', 'cancelled'].includes(stageOf(e, now));
  return [...events].sort((a, b) => (over(a) - over(b)) || (over(a) ? when(b) - when(a) : when(a) - when(b)));
}

// The one calendar dot for a day. The most useful state wins.
const MARKER_ORDER = ['upcoming', 'private', 'pending', 'past'];
export function markerFor(e, now = new Date()) {
  const stage = stageOf(e, now);
  if (stage === 'cancelled') return null;
  if (stage === 'past') return 'past';
  if (stage === 'live') return e.visibility === 'public' ? 'upcoming' : 'private';
  return 'pending';
}
export function dayMarker(events, now = new Date()) {
  const found = events.map(e => markerFor(e, now));
  return MARKER_ORDER.find(m => found.includes(m)) || null;
}

export function actionsFor(e, org, now = new Date()) {
  const stage = stageOf(e, now);
  const none = { edit: false, publish: false, resubmit: false, cancel: false, remove: false, duplicate: false };
  if (e.preview) return none;
  const approved = org.status === 'approved';
  if (stage === 'draft') return { ...none, edit: true, publish: true, remove: true, duplicate: true };
  if (stage === 'past' || stage === 'cancelled') return { ...none, duplicate: true, remove: !!e.sample };
  // Published and still to come. While the account is not approved it can only be cancelled.
  return { ...none, edit: approved, resubmit: approved && stage === 'changes', cancel: true, duplicate: true, remove: !!e.sample };
}

// ---------------------------------------------------------------- links, payment text, voice
// Same pattern as public.valid_external_url in the migration. A test compares the two.
const URL_OK = /^https?:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]{1,5})?([/?#][^\s<>"\\]*)?$/i;
export const ticketUrlOk = u => typeof u === 'string' && u.length <= 500 && URL_OK.test(u);
export function linkHost(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; }
}
export function safeWebsite(u) {
  const text = String(u || '').trim();
  return /^https?:\/\/[^\s<>"]{1,190}$/i.test(text) ? text : '';
}

function luhnOk(digits) {
  let total = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    total += d;
  }
  return total % 10 === 0;
}
// Same rule as public.payment_text_is_safe. Returns a message, or '' when the text is acceptable.
export function paymentTextProblem(text) {
  const t = String(text || '');
  if (/\b(pin|cvv|cvc|otp)\b[^a-z0-9]{0,5}(is[^a-z0-9]{1,3})?[0-9]{3,8}/i.test(t)
      || /\b(password|passcode)\b\s*(:|=|\bis\b)\s*\S+/i.test(t)) {
    return 'Take out the PIN, security code or password. Never share these with anyone.';
  }
  for (const run of t.match(/[0-9](?:[ -]?[0-9])*/g) || []) {
    const digits = run.replace(/[^0-9]/g, '');
    if (digits.length >= 13 && digits.length <= 19 && luhnOk(digits)) return 'This looks like a card number. Take it out.';
  }
  return '';
}

const VOICE = [
  [/\bvibes?\b/i, '“Vibe” works as a tag. In a sentence, try “good energy” or “what it’s like”.'],
  [/\b(unmissable|must[- ]see|iconic|epic|amazing|incredible|lit)\b/i, 'Let the facts do the work. “12 seats only” says more than a big adjective.'],
  [/(don[’']?t miss|\bhurry\b|last chance|selling fast|filling fast)/i, 'No pressure. Try “Worth a look if you’re free.”'],
  [/!{2,}|!.*!/s, 'One exclamation mark is plenty. None is usually better.'],
];
// Gentle, optional writing tips from the brand voice guide. They never block publishing.
export const voiceTips = text => VOICE.filter(([re]) => re.test(String(text || ''))).map(([, tip]) => tip);

// ---------------------------------------------------------------- the filter map for the form
export const libraryMoods = (suggestions = []) =>
  [...new Set([...MOODS, ...suggestions.filter(m => m.status === 'approved').map(m => m.label)])];

// The same clusters people filter by. Each group is one filter and the values an organiser can pick for it.
export function formMap(suggestions = []) {
  const toGroup = tag => ({
    id: tag.id, filter: tag.label, field: tag.field,
    values: tag.values.map(value => ({
      value, label: tag.field === 'audiences' || tag.values.length === 1 ? tag.label : value,
    })),
  });
  const clusters = CLUSTERS.map(c => ({ id: c.id, label: c.label, hint: c.hint, groups: c.tags.map(toGroup) }));
  const known = new Set(MOODS.map(m => m.toLowerCase()));
  suggestions.filter(m => m.status === 'approved' && !known.has(m.label.toLowerCase())).forEach(m => {
    const home = clusters.find(c => c.id === m.cluster) || clusters[clusters.length - 1];
    home.groups.push({ id: 'new-' + m.label, filter: m.label, field: 'moods', values: [{ value: m.label, label: m.label }] });
  });
  clusters.push({ id: 'needs', label: 'Good to know', hint: 'Needs people filter by', groups: NEEDS.map(toGroup) });
  return clusters;
}

export function validateMoodSuggestion(name, suggestions = []) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  const lower = clean.toLowerCase();
  if (!/^[A-Za-z][A-Za-z &'-]{1,29}$/.test(clean)) return 'Use 2 to 30 letters. No numbers or links.';
  const tags = [...CLUSTERS.flatMap(c => c.tags), ...NEEDS];
  if (libraryMoods(suggestions).some(m => m.toLowerCase() === lower)
      || tags.some(t => t.label.toLowerCase() === lower)) return 'That one is already on the list.';
  if (suggestions.some(m => m.status === 'pending' && m.label.toLowerCase() === lower)) return 'You have already suggested it.';
  if (suggestions.filter(m => m.status === 'pending').length >= MAX_PENDING_MOODS) return `At most ${MAX_PENDING_MOODS} suggestions can wait at once.`;
  return '';
}

// ---------------------------------------------------------------- the event form
export function blankForm() {
  return {
    title: '', hook: '', about: '', date: '', time: '', neighbourhood: '', venue: '', capacity: '',
    priceType: 'free', price: '', ticketUrl: '', paymentDetails: '', categories: [], moods: [], audiences: [],
    visibility: 'public', waitlist: false, image: '',
  };
}

export function fromEvent(e) {
  if (!e) return blankForm();
  const keep = (key, value) => (hasField(e, key) ? value : '');
  return {
    title: e.title || '', hook: e.hook || '', about: e.about || '',
    date: keep('date', e.date), time: keep('time', e.time),
    neighbourhood: keep('neighbourhood', e.neighbourhood), venue: e.venue || '',
    capacity: keep('capacity', String(e.capacity || '')),
    priceType: e.priceType || (e.price ? 'paid' : 'free'), price: e.price ? String(e.price) : '',
    ticketUrl: e.ticketUrl || '', paymentDetails: e.paymentDetails || '',
    categories: [...(e.categories || [])], moods: [...(e.moods || [])], audiences: [...(e.audiences || [])],
    visibility: e.visibility || 'public', waitlist: !!e.waitlist, image: e.image || '',
  };
}

const whole = v => (/^\s*\d+\s*$/.test(String(v)) ? Number(v) : NaN);

// mode 'draft': only a name is needed, but anything filled in must be valid.
// mode 'publish' and 'live' (saving a published event): everything required must be there.
export function validateEvent(f, { mode, orgStatus, now = new Date(), previousStart = null }) {
  const out = [];
  const need = (field, message) => out.push({ field, message });
  const full = mode !== 'draft';
  if (!f.title.trim()) need('title', full ? 'Event name' : 'Event name. A draft needs only this.');
  const url = f.ticketUrl.trim();
  if (url && !ticketUrlOk(url)) need('ticketUrl', 'Ticket link: use a full web address that starts with https:// or http://');
  const unsafe = paymentTextProblem(f.paymentDetails);
  if (unsafe) need('paymentDetails', 'Payment details: ' + unsafe);
  const capacity = whole(f.capacity);
  if (String(f.capacity).trim() && !(capacity >= 1 && capacity <= 100000)) need('capacity', 'Capacity: a whole number from 1 to 100,000');
  const price = whole(f.price);
  if (f.priceType === 'paid' && String(f.price).trim() && !(price >= 1 && price <= 1000000)) need('price', 'Price: whole shillings, from 1 to 1,000,000');
  if (!full) return out;

  if (!f.hook.trim()) need('hook', '“Why go?” line');
  if (!f.date) need('date', 'Date');
  if (!f.time) need('time', 'Start time');
  if (f.date && f.time) {
    const start = new Date(`${f.date}T${f.time}:00`);
    const moved = !previousStart || start.getTime() !== previousStart.getTime();
    if (moved && !(start > now)) need('date', 'Date and time: choose a time in the future');
  }
  if (!NEIGHBOURHOODS[f.neighbourhood]) need('neighbourhood', 'Neighbourhood');
  if (!String(f.capacity).trim()) need('capacity', 'Capacity');
  if (f.priceType === 'paid') {
    if (!String(f.price).trim()) need('price', 'Price in KES');
    if (!url && !f.paymentDetails.trim()) need('ticketUrl', 'A paid event needs a ticket link or payment details');
  }
  if (!f.categories.length) need('categories', 'At least one category');
  if (!f.moods.length) need('moods', 'At least one mood');
  if (f.visibility === 'group') need('visibility', 'Groups are not open yet. Choose public or invite only, or save a draft.');
  if (mode === 'publish' && orgStatus !== 'approved') need('account', 'Publishing unlocks once your organiser account is verified');
  return out;
}

// A change that must be checked again: what people are told, when and where, the price,
// the picture, where they are sent and how they are told to pay.
const REVIEWED = ['title','hook','about','date','time','venue','neighbourhood','price','priceType','image','ticketUrl','paymentDetails'];
export const isMaterialChange = (before, after) => REVIEWED.some(k => (before[k] || '') !== (after[k] || ''));

// Builds the stored event. Every field other pages read gets a safe value; the ones a draft has not
// filled in are listed in "unset" so the organiser still sees them as blank.
export function buildEvent(f, { existing = null, id, handle, mode, trusted = false, now = new Date() }) {
  const unset = [];
  const blank = (key, value, fallback) => { if (value) return value; unset.push(key); return fallback; };
  const hood = blank('neighbourhood', NEIGHBOURHOODS[f.neighbourhood] ? f.neighbourhood : '', 'Westlands');
  const later = new Date(now); later.setDate(later.getDate() + 30);
  const moved = !existing || existing.neighbourhood !== hood;
  const ev = {
    ...(existing || {}),
    id, organizer: handle,
    title: f.title.trim(), hook: f.hook.trim(), about: f.about.trim(),
    date: blank('date', f.date, isoDate(later)), time: blank('time', f.time, '18:00'),
    neighbourhood: hood, venue: f.venue.trim(),
    lat: moved ? NEIGHBOURHOODS[hood].lat : existing.lat, lng: moved ? NEIGHBOURHOODS[hood].lng : existing.lng,
    capacity: blank('capacity', whole(f.capacity) || 0, 0),
    priceType: f.priceType, price: f.priceType === 'paid' ? whole(f.price) || 0 : 0,
    ticketUrl: f.ticketUrl.trim(), paymentDetails: f.paymentDetails.trim(),
    categories: [...f.categories], moods: [...f.moods], audiences: [...f.audiences],
    visibility: f.visibility, waitlist: f.priceType === 'free' && !!f.waitlist,
    going: existing?.going || 0, popularity: existing?.popularity || 0, highlights: existing?.highlights || [],
    views: existing?.views || 0, saves: existing?.saves || 0, shares: existing?.shares || 0,
    revision: (existing?.revision || 0) + 1, unset,
  };
  if (f.image) ev.image = f.image; else delete ev.image;

  if (mode === 'draft') {
    ev.status = 'draft';
    delete ev.reviewStatus;
    delete ev.reviewNote;
  } else if (mode === 'publish') {
    ev.status = 'live';
    ev.reviewStatus = trusted ? 'approved' : 'pending_review';
    ev.reviewNote = '';
    ev.publishedAt = now.getTime();
    ev.at = now.getTime(); // the demo admin sorts its review queue by this
  } else { // 'live': saving changes to a published event
    ev.status = 'live';
    ev.reviewStatus = reviewOf(existing);
    if (ev.reviewStatus === 'approved' && !trusted && isMaterialChange(existing, ev)) {
      ev.reviewStatus = 'pending_review';
      ev.reviewNote = '';
      ev.at = now.getTime();
    }
  }
  return ev;
}

export const resubmit = (e, now = new Date()) =>
  ({ ...e, reviewStatus: 'pending_review', reviewNote: '', at: now.getTime(), revision: (e.revision || 0) + 1 });

export const cancelEvent = (e, reason, now = new Date()) =>
  ({ ...e, status: 'cancelled', cancelReason: String(reason || '').trim().slice(0, 300), cancelledAt: now.getTime() });

export function duplicateEvent(e, id) {
  const copy = {
    ...e, id, status: 'draft', going: 0, views: 0, saves: 0, shares: 0, popularity: 0, revision: 1,
    unset: [...new Set([...(e.unset || []), 'date', 'time'])],
  };
  for (const k of ['reviewStatus', 'reviewNote', 'publishedAt', 'at', 'cancelReason', 'cancelledAt', 'sample', 'preview']) delete copy[k];
  return copy;
}

// ---------------------------------------------------------------- application and profile
const SOCIAL_OK = /^[A-Za-z0-9_.]{1,30}$/;
export const cleanSocial = v => String(v || '').trim().replace(/^@+/, '');
const RESERVED = ['admin', 'administrator', 'city-atlas', 'cityatlas', 'official', 'support', 'help', 'moderator'];

export function validateApplication(f, { reapply = false } = {}) {
  const e = {};
  const handle = String(f.handle || '').trim().toLowerCase();
  if (f.name.trim().length < 3 || f.name.trim().length > 60) e.name = 'Use 3 to 60 characters.';
  if (!reapply) {
    if (!/^[a-z0-9-]{3,30}$/.test(handle)) e.handle = 'Use 3 to 30 lowercase letters, numbers or hyphens.';
    else if (RESERVED.includes(handle) || ORGANIZERS.some(o => o.handle === handle)) e.handle = 'That handle is taken. Try another.';
  }
  if (f.bio.trim().length > 300) e.bio = 'Keep the bio to 300 characters.';
  if (!f.city.trim()) e.city = 'Which city do you host in?';
  const hosting = f.hosting.trim().length;
  if (hosting < 20) e.hosting = `At least 20 characters. You have ${hosting} so far.`;
  else if (hosting > 500) e.hosting = 'Keep it to 500 characters.';
  return e;
}

export function validateProfile(f) {
  const e = {};
  if (f.name.trim().length < 3 || f.name.trim().length > 60) e.name = 'Use 3 to 60 characters.';
  if (f.bio.trim().length > 300) e.bio = 'Keep the bio to 300 characters.';
  if (!f.city.trim() || f.city.trim().length > 40) e.city = 'Add a city, up to 40 characters.';
  for (const key of ['instagram', 'x']) {
    const v = cleanSocial(f[key]);
    if (v && !SOCIAL_OK.test(v)) e[key] = 'Just the handle: letters, numbers, dots or underscores.';
  }
  if (f.website.trim() && !safeWebsite(f.website)) e.website = 'Start with https:// or http://';
  return e;
}

// ---------------------------------------------------------------- door check
export const CHECKIN_HOURS = 12;
// Only the organiser's own events. A code for anyone else's event gets the same answer as a wrong code.
export function checkTicket(state, rawCode, now = new Date()) {
  const org = state.organizer;
  const code = String(rawCode || '').trim().toUpperCase();
  const no = (title, text) => ({ ok: false, title, text });
  if (!org) return no('For organisers', 'Only the organiser of an event can check its tickets.');
  if (org.status !== 'approved') return no('Not yet', 'Check-in opens once your organiser account is verified.');
  if (!code) return no('Enter a ticket code', 'Codes look like CA-XXXXXXXX.');
  const own = new Map((state.created || []).filter(e => e.organizer === org.handle).map(e => [e.id, e]));
  const hit = Object.entries(state.rsvps || {}).find(([id, t]) => own.has(id) && t.code === code);
  if (!hit) return no('Not a ticket for your events', 'Check the code and try again.');
  const [id, ticket] = hit;
  const event = own.get(id);
  if (!isFreeEvent(event)) return no('No City Atlas ticket', 'Only free events have tickets here.');
  if (ticket.status === 'cancelled') return no('RSVP cancelled', event.title);
  if (ticket.status === 'used') return no('Already checked in', event.title);
  const start = startOf(event);
  const open = start && event.status === 'live'
    && now.getTime() >= start.getTime() - CHECKIN_HOURS * HOUR
    && now.getTime() <= start.getTime() + (EVENT_LENGTH_HOURS + CHECKIN_HOURS) * HOUR;
  if (!open) return no('Check-in is not open', `It opens ${CHECKIN_HOURS} hours before the start. Nothing was changed.`);
  const guests = ticket.guests || 1;
  return { ok: true, title: 'Checked in', text: `${event.title} · ${guests} ${guests === 1 ? 'guest' : 'guests'}`, eventId: id };
}

// CSV cells are quoted, quotes doubled, and cells that a spreadsheet could run as a formula are defused.
export const csvCell = v => {
  let t = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
};

export const ALL_VALUES = { categories: CATEGORIES, audiences: AUDIENCES.map(a => a.id) };
