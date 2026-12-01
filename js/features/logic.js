// Pure planning logic: no DOM, no storage, no network. Events and places are passed in.
// `now` is always city time (see cityNow in config.js). Tag meaning comes from taxonomy.js.
import { isoDate } from '../data.js';
import { parseDate, timeOfDay, timeLabel } from '../format.js';
import { whenMatch, distanceKm, TONIGHT } from '../filters.js';
import { CLUSTERS, getTag, eventHasTag, matchTags, isRequired } from '../taxonomy.js';
import { isFreeRsvp, priceKind } from '../payment.js';
import { CITY, money, zoneLabel, zoneOfHood } from './config.js';

// ---------------------------------------------------------------- shared basics
export const hourOf = e => +e.time.slice(0, 2);
const minutesOf = e => { const [h, m] = e.time.split(':').map(Number); return h * 60 + m; };
export const notStarted = (e, now) => {
  const today = isoDate(now);
  return e.date > today || (e.date === today && minutesOf(e) >= now.getHours() * 60 + now.getMinutes());
};
const soonest = (a, b) => (a.date + a.time).localeCompare(b.date + b.time) || a.id.localeCompare(b.id);
// Upcoming, not already started, and not a free event whose (sample) places are all taken.
export const plannable = (events, now) => events
  .filter(e => e.status === 'live' && notStarted(e, now) && !(isFreeRsvp(e) && e.capacity != null && e.going >= e.capacity))
  .sort(soonest);

export const dayName = (iso, now) => {
  if (iso === isoDate(now)) return 'today';
  const t = new Date(now); t.setDate(t.getDate() + 1);
  if (iso === isoDate(t)) return 'tomorrow';
  return parseDate(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
};
const cap = s => s[0].toUpperCase() + s.slice(1);
export const eventWhen = (e, now) => `${cap(dayName(e.date, now))} · ${timeLabel(e.time)}`;
export const eventPrice = e => priceKind(e) === 'donation' ? 'Donation' : e.price ? money(e.price) : 'Free';

// Places we are willing to suggest: marked open and not low-confidence. Still unchecked.
export const isSuggestable = p => p.status === 'open' && (p.confidence === 'high' || p.confidence === 'medium');

// Small stable hash, used to rotate lists without pretending anything is more popular.
export function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

// ---------------------------------------------------------------- plan finder
export const WHEN_OPTIONS = [
  { id: 'today', label: 'Today', phrase: 'today' },
  { id: 'tonight', label: 'Tonight', phrase: 'tonight' },
  { id: 'tomorrow', label: 'Tomorrow', phrase: 'tomorrow' },
  { id: 'weekend-day', label: 'Weekend, in daylight', phrase: 'in weekend daylight' },
  { id: 'weekend', label: 'Any time this weekend', phrase: 'this weekend' },
  { id: 'week', label: 'In the next 7 days', phrase: 'in the next 7 days' },
];
// Each company answer is its own limit. Audience tags are needs: they are never relaxed.
export const WHO_OPTIONS = [
  { id: 'solo', label: 'Just me', phrase: 'on my own', tags: ['solo'], need: true },
  { id: 'date', label: 'A date', phrase: 'on a date', tags: ['date', 'intimate'] },
  { id: 'friends', label: 'A group of friends', phrase: 'with friends', tags: ['groups'], need: true },
  { id: 'kids', label: 'With children', phrase: 'with children', tags: ['family'], need: true },
  { id: 'people', label: 'Hoping to meet people', phrase: 'hoping to meet people', tags: ['social'] },
];
// Feelings may be combined. taxonomy.js decides: same cluster widens, different clusters narrow.
export const FEEL_IDS = ['chill', 'high-energy', 'outdoors', 'wellness', 'arts', 'workshops', 'food-drink', 'live-music', 'different', 'hidden-gem', 'nightlife'];
export const BUDGETS = [0, 1000, 2500, 5000];

// Reads the way taxonomy.js combines: "or" inside a cluster, "and" between clusters.
export function feelText(ids) {
  const groups = CLUSTERS.map(c => c.tags.filter(t => ids.includes(t.id) && !isRequired(t.id)).map(t => t.label.toLowerCase()).join(' or ')).filter(Boolean);
  return groups.join(', and ');
}

export const emptyAnswers = () => ({ when: null, who: null, feel: [], budget: null, area: null });
export const whenOption = id => WHEN_OPTIONS.find(o => o.id === id);
export const whoOption = id => WHO_OPTIONS.find(o => o.id === id);
export const budgetLabel = b => b === 0 ? 'Free only' : `Up to ${money(b)}`;

function whenFits(e, when, now) {
  if (when === 'tonight') return whenMatch(e, TONIGHT.when, now) && TONIGHT.times.includes(timeOfDay(e.time));
  if (when === 'weekend-day') return whenMatch(e, 'weekend', now) && ['morning', 'afternoon'].includes(timeOfDay(e.time));
  return whenMatch(e, when, now);
}
const budgetFits = (e, b) => b === 0 ? isFreeRsvp(e) : (e.price || 0) <= b;

const LIMITS = {
  when: { on: a => !!a.when, fits: (e, a, now) => whenFits(e, a.when, now) },
  who: { on: a => !!a.who, fits: (e, a) => matchTags(e, whoOption(a.who).tags) },
  feel: { on: a => a.feel.length > 0, fits: (e, a) => matchTags(e, a.feel) },
  budget: { on: a => a.budget != null, fits: (e, a) => budgetFits(e, a.budget) },
  area: { on: a => !!a.area, fits: (e, a) => zoneOfHood(e.neighbourhood) === a.area },
};
export const activeLimits = a => Object.keys(LIMITS).filter(k => LIMITS[k].on(a));
export const brokenLimits = (e, a, now) => activeLimits(a).filter(k => !LIMITS[k].fits(e, a, now));
export const strictMatches = (events, a, now) => plannable(events, now).filter(e => !brokenLimits(e, a, now).length);
export const dropLimit = (a, key) => ({ ...a, [key]: key === 'feel' ? [] : null });

// Order in which a single limit may be bent for a near miss: the cheapest to bend first.
const BEND = ['area', 'feel', 'when', 'who', 'budget'];
export const MAX_OVER = 1.5; // a near miss is never more than half as much again over budget

function mayBend(e, a, key) {
  if (key === 'who') return !whoOption(a.who).need;
  if (key === 'budget') return a.budget > 0 && (e.price || 0) <= a.budget * MAX_OVER; // "free only" is never bent
  return true;
}
export function missText(e, a, key, now) {
  if (key === 'area') return `Outside your area: it is in ${e.neighbourhood}, not ${zoneLabel(a.area)}.`;
  if (key === 'feel') return `Different feel: it does not match “${feelText(a.feel)}”.`;
  if (key === 'when') return `Different time: it is ${dayName(e.date, now)} at ${timeLabel(e.time)}, not ${whenOption(a.when).phrase}.`;
  if (key === 'who') return `Not tagged for ${a.who === 'date' ? 'a date' : 'meeting people'}.`;
  return `Over your budget: ${eventPrice(e)}, and your limit is ${money(a.budget)}.`;
}
// Events that break exactly one limit that may be bent.
export function nearMisses(events, a, now, max = 3) {
  return plannable(events, now)
    .map(e => ({ event: e, broken: brokenLimits(e, a, now) }))
    .filter(x => x.broken.length === 1 && mayBend(x.event, a, x.broken[0]))
    .sort((x, y) => BEND.indexOf(x.broken[0]) - BEND.indexOf(y.broken[0]) || soonest(x.event, y.event))
    .slice(0, max)
    .map(x => ({ event: x.event, relaxed: x.broken[0], note: missText(x.event, a, x.broken[0], now) }));
}

// Soonest first, but prefer a kind of event not already picked. No popularity or ratings.
export function varied(list, n) {
  const left = [...list].sort(soonest), out = [], seen = new Set();
  while (out.length < n && left.length) {
    let i = left.findIndex(e => !seen.has(e.categories[0]));
    if (i < 0) i = 0;
    const [e] = left.splice(i, 1); out.push(e); seen.add(e.categories[0]);
  }
  return out;
}
// Pages of picks, so "show others" walks through every strict match once.
export function pickPages(matches, size = 3) {
  const pages = []; let left = matches;
  while (left.length) { const page = varied(left, size); pages.push(page.sort(soonest)); left = left.filter(e => !page.includes(e)); }
  return pages;
}

// One plain sentence saying why this fits, using only facts on the listing.
export function reasonFor(e, a, now) {
  const broken = new Set(brokenLimits(e, a, now)), bits = [];
  if (a.when && !broken.has('when')) bits.push(`it is ${dayName(e.date, now)} at ${timeLabel(e.time)}`);
  if (a.who && !broken.has('who')) {
    const hit = whoOption(a.who).tags.map(getTag).filter(t => eventHasTag(e, t)).map(t => t.label);
    bits.push(`it is listed as ${hit.join(' and ')}`);
  }
  if (a.feel.length && !broken.has('feel')) bits.push(`it is tagged ${a.feel.map(getTag).filter(t => eventHasTag(e, t)).map(t => t.label).join(' and ')}`);
  if (a.budget != null && !broken.has('budget')) bits.push(isFreeRsvp(e) ? 'entry is free' : priceKind(e) === 'donation' ? 'entry is by donation' : `${eventPrice(e)} is within your ${money(a.budget)}`);
  if (a.area && !broken.has('area')) bits.push(`it is in ${e.neighbourhood}`);
  if (!bits.length) return 'Coming up soon, and a different kind of plan from the other picks.';
  const last = bits.pop();
  return cap((bits.length ? bits.join(', ') + ' and ' : '') + last) + '.';
}

// "Surprise me, within my limits": strict matches only. Returns null rather than bend a limit.
export function surprise(events, a, now, seen = [], rng = Math.random) {
  const fits = strictMatches(events, a, now);
  if (!fits.length) return null;
  let pool = fits.filter(e => !seen.includes(e.id));
  const restarted = !pool.length;
  if (restarted) pool = fits.filter(e => e.id !== seen[seen.length - 1]);
  if (!pool.length) pool = fits;
  return { event: pool[Math.floor(rng() * pool.length)], total: fits.length, restarted };
}

// Real places with a similar feel. Day, time and price are unknown for places, so they are never "checked".
export function placeIdeas(places, a, seed = '', n = 3) {
  const who = a.who === 'kids' ? ['family'] : a.who === 'date' ? ['date', 'intimate'] : [];
  if (!a.feel.length && !a.area && !who.length) return [];
  const fits = places.filter(p => isSuggestable(p)
    && matchTags(p, a.feel) && matchTags(p, who)
    && (!a.area || p.zone === a.area)
    && !(a.who === 'kids' && isBarLike(p)))
    .sort((x, y) => hash(seed + x.id) - hash(seed + y.id));
  return oneOfEachType(fits, n);
}
function oneOfEachType(list, n) {
  const out = [], types = new Set();
  for (const p of list) if (out.length < n && !types.has(p.type)) { out.push(p); types.add(p.type); }
  for (const p of list) if (out.length < n && !out.includes(p)) out.push(p);
  return out;
}

// ---------------------------------------------------------------- make a day of it
export const NEAR_KM = 3, FAR_KM = 6;
const isBarLike = p => p.type === 'bar' || p.type === 'nightclub' || p.categories.includes('Nightlife');

export const stageOf = e => { const h = hourOf(e); return h < 5 ? 'late' : h < 10 ? 'early' : h < 15 ? 'midday' : h < 17 ? 'afternoon' : h < 21 ? 'evening' : 'late'; };

// Which KINDS of place we offer on each side, best fit first. This is a judgement about the kind of
// stop, never a statement that a particular place is open.
const KINDS = {
  early: { before: ['cafe'], after: ['cafe', 'restaurant', 'park_outdoor', 'market', 'museum', 'gallery'] },
  midday: { before: ['cafe', 'park_outdoor', 'museum', 'gallery', 'market'], after: ['park_outdoor', 'gallery', 'museum', 'market', 'cafe', 'cultural_centre'] },
  afternoon: { before: ['museum', 'gallery', 'market', 'park_outdoor', 'cafe', 'cultural_centre'], after: ['restaurant', 'cafe', 'gallery'] },
  evening: { before: ['cafe', 'gallery', 'museum', 'restaurant', 'cultural_centre'], after: ['restaurant', 'cafe', 'bar', 'live_music_venue'] },
  late: { before: ['restaurant', 'bar', 'cafe'], after: ['restaurant', 'bar'] },
};
// Very early or very late: we offer the stop but do not add it on our own.
export const autoSlot = (e, slot) => !(slot === 'before' && stageOf(e) === 'early') && !(slot === 'after' && stageOf(e) === 'late');

export function kindsFor(e, slot) {
  const stage = stageOf(e);
  let kinds = [...KINDS[stage][slot]];
  const family = e.audiences.includes('family');
  const night = e.categories.includes('Nightlife');
  if (family && (stage === 'midday' || stage === 'afternoon')) kinds.push('family_attraction');
  if (night && slot === 'after' && stage !== 'early') kinds.push('nightclub');
  if (family || e.audiences.includes('muslim') || !(night || e.categories.includes('Live Music'))) kinds = kinds.filter(k => k !== 'bar' && k !== 'nightclub');
  // Not a second meal beside a food event.
  if (e.categories.includes('Food & Drink')) kinds = kinds.filter(k => k !== 'restaurant');
  if (/caf[eé]|coffee/i.test(`${e.title} ${e.venue}`)) kinds = kinds.filter(k => k !== 'cafe');
  return kinds;
}

const plain = s => ` ${s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
const isSameSpot = (e, p) => plain(`${e.venue} ${e.title}`).includes(plain(p.name));

// Every place we are willing to offer in one slot, best first.
export function slotCandidates(e, places, slot) {
  if (e.lat == null || e.lng == null) return [];
  const kinds = kindsFor(e, slot), family = e.audiences.includes('family'), halal = e.audiences.includes('muslim');
  return places
    .filter(p => isSuggestable(p) && p.lat != null && p.lng != null && kinds.includes(p.type)
      && !((family || halal) && isBarLike(p)) && !isSameSpot(e, p))
    .map(p => {
      const km = distanceKm(e, p);
      const listedFamily = family && p.audiences.includes('family');
      const sharedMood = p.moods.some(m => e.moods.includes(m));
      // Lower is better: distance in km, plus a step for each place down the list of kinds.
      return { place: p, km, listedFamily, score: km + kinds.indexOf(p.type) * 0.7 - (listedFamily ? 1.2 : 0) - (sharedMood ? 0.3 : 0) };
    })
    .filter(c => c.km <= FAR_KM)
    .sort((x, y) => x.score - y.score || x.place.name.localeCompare(y.place.name));
}

// The first suggestion: at most one stop each side, within NEAR_KM if possible.
export function suggestOuting(e, places) {
  const out = { before: null, after: null, widened: false };
  const used = new Set(), types = new Set();
  const order = stageOf(e) === 'early' ? ['after', 'before'] : ['before', 'after'];
  for (const slot of order) {
    if (!autoSlot(e, slot)) continue;
    const all = slotCandidates(e, places, slot).filter(c => !used.has(c.place.id));
    const near = all.filter(c => c.km <= NEAR_KM);
    const pool = near.length ? near : all;
    const pick = pool.find(c => !types.has(c.place.type)) || pool[0];
    if (!pick) continue;
    out[slot] = pick.place.id; used.add(pick.place.id); types.add(pick.place.type);
    if (pick.km > NEAR_KM) out.widened = true;
  }
  return out;
}
export const canMakeDay = (e, places, now) => !!e && e.status === 'live' && e.visibility === 'public' && notStarted(e, now)
  && ['before', 'after'].some(s => slotCandidates(e, places, s).length > 0);

// Rounded, because sample event pins are approximate.
export function straightLine(a, b) {
  const km = distanceKm(a, b);
  return km < 1 ? 'under 1 km' : `about ${km < 10 ? Math.round(km * 2) / 2 : Math.round(km)} km`;
}

// ---------------------------------------------------------------- the weekend shortlist
export const CULTURE = ['Arts & Culture', 'Theatre', 'Film & Talks'];
export const isAfterDark = e => e.categories.includes('Nightlife') || hourOf(e) >= 17 || hourOf(e) < 5;
export function qualities(e) {
  const q = [];
  if (!isAfterDark(e)) q.push('Daytime');
  if (e.categories.some(c => CULTURE.includes(c))) q.push('Culture');
  if (e.categories.includes('Outdoors')) q.push('Outdoors');
  if (e.audiences.includes('family')) q.push('Kid-friendly');
  if (isFreeRsvp(e)) q.push('Free');
  return q;
}
const addDays = (d, n) => { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() + n); return x; };
export function weekendDays(now, weeksAhead = 0) {
  const sunday = addDays(now, (7 - now.getDay()) % 7 + 7 * weeksAhead);
  return [isoDate(addDays(sunday, -1)), isoDate(sunday)].filter(d => d >= isoDate(now));
}
// Cover as many of the lead qualities as possible, then prefer events with more of them, then soonest.
function leadPick(list, n) {
  const left = [...list].sort(soonest), out = [], covered = new Set();
  const gain = e => qualities(e).filter(q => !covered.has(q)).length * 10 + qualities(e).length;
  while (out.length < n && left.length) {
    let best = 0; for (let i = 1; i < left.length; i++) if (gain(left[i]) > gain(left[best])) best = i;
    const [e] = left.splice(best, 1); out.push(e); qualities(e).forEach(q => covered.add(q));
  }
  return out.sort(soonest);
}
export const LEAD_PLACE_TYPES = ['park_outdoor', 'museum', 'market', 'family_attraction', 'gallery', 'cultural_centre'];
export function weekendShortlist(events, places, now, { maxDay = 5, maxDark = 2, maxPlaces = 4 } = {}) {
  const open = plannable(events, now);
  let days = weekendDays(now), rolled = false;
  let inWeekend = open.filter(e => days.includes(e.date));
  if (!inWeekend.length) { days = weekendDays(now, 1); rolled = true; inWeekend = open.filter(e => days.includes(e.date)); }
  const daylight = leadPick(inWeekend.filter(e => !isAfterDark(e)), maxDay);
  // After dark: one nightlife listing if there is one, then the rest by soonest.
  const dark = inWeekend.filter(isAfterDark);
  const club = dark.find(e => e.categories.includes('Nightlife'));
  const after = [...(club ? [club] : []), ...varied(dark.filter(e => e !== club), maxDark)].slice(0, maxDark).sort(soonest);
  // Places: one per kind, rotated by the weekend's date. The same weekend gives the same list.
  const seed = days[days.length - 1];
  const pool = places.filter(p => isSuggestable(p) && p.confidence === 'high' && p.lat != null && LEAD_PLACE_TYPES.includes(p.type))
    .sort((a, b) => hash(seed + a.id) - hash(seed + b.id));
  return { days, rolled, daylight, after, places: oneOfEachType(pool, maxPlaces), total: inWeekend.length };
}

// ---------------------------------------------------------------- share links: ids only
const ID = /^[a-z0-9][a-z0-9-]{0,89}$/;
export const MAX_EVENTS = 8, MAX_PLACES = 6;
const ids = (raw, max) => [...new Set(String(raw || '').slice(0, 1200).split('.').filter(x => ID.test(x)))].slice(0, max);
const rawCount = raw => String(raw || '').split('.').filter(Boolean).length;
// No city in the link means the first city, so a link without one stays readable.
export const cityOk = q => (q.c || CITY.id) === CITY.id;

export function listLink(path, eventIds, placeIds) {
  const parts = [`c=${CITY.id}`];
  const e = ids(eventIds.join('.'), MAX_EVENTS), p = ids(placeIds.join('.'), MAX_PLACES);
  if (e.length) parts.push('e=' + e.join('.'));
  if (p.length) parts.push('p=' + p.join('.'));
  return `#/${path}?${parts.join('&')}`;
}
export const isListQuery = q => q.e != null || q.p != null;
// Only ids that resolve to a public event or a suggestable place survive. Everything else is counted, not shown.
export function readList(q, events, places) {
  if (!cityOk(q)) return { wrongCity: true, events: [], places: [], missing: 0 };
  const ev = ids(q.e, MAX_EVENTS).map(id => events.find(e => e.id === id)).filter(Boolean);
  const pl = ids(q.p, MAX_PLACES).map(id => places.find(p => p.id === id)).filter(p => p && isSuggestable(p));
  return { wrongCity: false, events: ev, places: pl, missing: rawCount(q.e) + rawCount(q.p) - ev.length - pl.length };
}
export function outingLink(eventId, stops) {
  return `#/outing?c=${CITY.id}&e=${eventId}&b=${stops.before || ''}&a=${stops.after || ''}`;
}
// With neither b nor a in the link, we suggest stops. With them (even empty), we rebuild exactly.
export function readOuting(q, events, places) {
  if (!cityOk(q)) return { wrongCity: true };
  const event = ID.test(q.e || '') ? events.find(e => e.id === q.e) : null;
  if (!event) return { event: null };
  if (q.b == null && q.a == null) return { event, stops: suggestOuting(event, places), explicit: false, dropped: 0 };
  const stops = { before: null, after: null }; let dropped = 0;
  for (const [slot, key] of [['before', 'b'], ['after', 'a']]) {
    if (!q[key]) continue;
    const ok = slotCandidates(event, places, slot).some(c => c.place.id === q[key]);
    if (ok && q[key] !== stops.before) stops[slot] = q[key]; else dropped++;
  }
  return { event, stops, explicit: true, dropped };
}

// The message that goes with a link. It says what is invented and what is unchecked.
export function shareText(heading, events, places, now, isSample = () => true) {
  const lines = [heading,
    ...events.map(e => `• ${e.title}, ${eventWhen(e, now)}, ${e.neighbourhood} (${isSample(e) ? 'sample event, not real' : 'demo listing'})`),
    ...places.map(p => `• ${p.name}${p.neighbourhood ? ', ' + p.neighbourhood : ''} (real place, not checked)`),
    `From the City Atlas demo (${CITY.name}). Check anything before you go.`];
  return lines.join('\n');
}
export const whatsAppUrl = (text, url) => `https://wa.me/?text=${encodeURIComponent(text + '\n' + url)}`;
