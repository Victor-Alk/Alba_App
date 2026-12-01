// Filtering and phrase search. Pure functions (no DOM), so they are easy to test and to swap for a server search.
// The tag vocabulary and the rule for combining tags live in taxonomy.js (the one filter map).
import { NEIGHBOURHOODS, ZONES, isoDate } from './data.js';
import { parseDate, timeOfDay } from './format.js';
import { CLUSTERS, NEEDS, TIME_PILLS, getTag, eventHasTag, matchTags, isRequired, quickPills } from './taxonomy.js';
import { isFreeRsvp, priceKind } from './payment.js';

export const emptyFilters = () => ({ q:'', when:'any', times:[], tags:[], price:'any', maxPrice:null, zone:'any', hood:'any', sort:'soonest' });

export const TONIGHT = { when:'today', times:['evening','late'] };
export const isTonight = f => f.when === 'today' && f.times.length === 2 && TONIGHT.times.every(t => f.times.includes(t));

// Straight-line distance in kilometres.
export function distanceKm(a, b) {
  const rad = d => d * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export function whenMatch(e, when, now = new Date()) {
  if (when === 'any') return true;
  const today = new Date(now); today.setHours(0,0,0,0);
  const diff = Math.round((parseDate(e.date) - today) / 864e5);
  if (when === 'today') return diff === 0;
  if (when === 'tomorrow') return diff === 1;
  // The coming Saturday and Sunday. On a Sunday that means today only.
  if (when === 'weekend') { const toSunday = (7 - today.getDay()) % 7; return diff >= 0 && diff <= toSunday && [0,6].includes(parseDate(e.date).getDay()); }
  if (when === 'week') return diff >= 0 && diff < 7;
  return e.date === when;
}

const DAYS = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const cap = s => s[0].toUpperCase() + s.slice(1);
const ALIASES = { 'cbd':'Nairobi CBD', 'langata':"Lang'ata" };
const STOP = new Set(('a an the in on at for with and or of to from near me my i we us our can could do is are there any anything what whats what’s what\'s '
  + 'where show find get go going want looking some somewhere place places something things thing stuff events event this that good fun nice happening '
  + 'out up night friendly vibes vibe nairobi around under over please').split(' '));

// Phrases that mean a tag on the filter map. `pill` links a phrase to a quick pill.
// "A date" widens to two tags from the same cluster, so either one counts.
const TAG_PHRASES = [
  [/\b(?:a )?date(?:[- ](?:night|vibes?|spot|idea))?\b|\bromantic\b/, ['date','intimate'], 'date'],
  [/\b(?:chill|low-key|lowkey|relaxed)\b/, ['chill']],
  [/\blive music\b/, ['live-music']],
  [/\bhigh[- ]energy\b|\blively\b/, ['high-energy']],
  [/\bsolo(?:[- ]friendly)?\b|\balone\b|\bon my own\b/, ['solo']],
  [/\b(?:family(?:[- ]friendly)?|kid[- ]friendly|kids?|children)\b/, ['family']],
  [/\b(?:pet|dog)(?:s|[- ]friendly)?\b/, ['pet']],
  [/\bmuslim(?:[- ]friendly)?\b/, ['muslim']],
  [/\bno experience(?: needed)?\b|\bbeginners?\b/, ['beginners']],
  [/\bmeet(?:ing)? (?:new )?people\b|\bsocial\b/, ['social']],
  [/\bhidden gems?\b/, ['hidden-gem']],
  [/\bsomething different\b/, ['different']],
];
const orList = ids => ids.map(id => getTag(id).label).join(' or ');

// Phrase search: understands things like "free chill things tonight in kilimani under 2000"
// or "somewhere for a date on friday". `matched` records what was understood, so the UI can show it.
export function parseQuery(q, now = new Date()) {
  let text = ' ' + q.toLowerCase() + ' ';
  const out = { matched: [], tags: [] };
  const take = (re, fn) => {
    const m = text.match(re);
    if (!m) return;
    const found = fn(m);
    if (found) out.matched.push({ source: re.source, ...(typeof found === 'string' ? { label: found } : found) });
    text = text.replace(re, ' ');
  };
  take(/\b(?:under|below|less than)\s+(?:kes\s*)?([\d,]+)(k\b)?/, m => { out.maxPrice = +m[1].replace(/,/g,'') * (m[2]?1000:1); return `Up to KES ${out.maxPrice.toLocaleString('en-KE')}`; });
  take(/\bnear ?by\b|\bnear me\b|\bclose to me\b|\baround me\b/, () => { out.near = true; return 'Near me'; });
  take(TAG_PHRASES[0][0], () => { out.tags.push(...TAG_PHRASES[0][1]); return { label: orList(TAG_PHRASES[0][1]), pill: 'date' }; });
  take(/\bfree\b/, () => { out.free = true; return { label:'Free', pill:'free' }; });
  take(/\bby donation\b|\bdonations?\b/, () => { out.donation = true; return 'Donation'; });
  take(/\btonight\b/, () => { out.when = TONIGHT.when; out.times = TONIGHT.times; return { label:'Tonight', pill:'when:tonight' }; });
  take(/\btoday\b/, () => { out.when = 'today'; return { label:'Today', pill:'when:today' }; });
  take(/\btomorrow\b/, () => { out.when = 'tomorrow'; return { label:'Tomorrow', pill:'when:tomorrow' }; });
  take(/\b(?:this )?weekend\b/, () => { out.when = 'weekend'; return { label:'This weekend', pill:'when:weekend' }; });
  take(/\bthis week\b/, () => { out.when = 'week'; return 'Next 7 days'; });
  take(new RegExp(`\\b(${DAYS.join('|')})\\b`), m => {
    const d = new Date(now); d.setDate(d.getDate() + (DAYS.indexOf(m[1]) - d.getDay() + 7) % 7);
    out.when = isoDate(d); return cap(m[1]);
  });
  for (const t of ['morning','afternoon','evening']) take(new RegExp(`\\b${t}\\b`), () => { out.times = [t]; return cap(t); });
  take(/\blate night\b/, () => { out.times = ['late']; return 'Late night'; });
  for (const h of Object.keys(NEIGHBOURHOODS)) take(new RegExp(`\\b${h.toLowerCase()}\\b`), () => { out.hood = h; return h; });
  for (const [a, h] of Object.entries(ALIASES)) take(new RegExp(`\\b${a}\\b`), () => { out.hood = h; return h; });
  for (const [re, ids] of TAG_PHRASES.slice(1)) take(re, () => { out.tags.push(...ids); return { label: orList(ids), pill: ids.length === 1 ? ids[0] : null }; });
  out.words = text.split(/[^a-z0-9’']+/).filter(w => w && !STOP.has(w));
  return out;
}

// Tags picked in the filters plus tags typed in the search box, combined by the one rule.
const allTags = (f, p) => [...new Set([...f.tags, ...p.tags])];

// `origin` ({lat,lng} or null) is only used for the "nearest" sort. It never hides results.
export function applyFilters(events, f, origin = null, tagIds = null) {
  const p = parseQuery(f.q);
  const tags = tagIds || allTags(f, p);
  const list = events.filter(e => {
    const tod = timeOfDay(e.time);
    const hay = [e.title,e.hook,e.about,e.neighbourhood,e.venue,...e.categories,...e.moods].join(' ').toLowerCase();
    return whenMatch(e, f.when) && (!p.when || whenMatch(e, p.when))
      && (!f.times.length || f.times.includes(tod)) && (!p.times || p.times.includes(tod))
      && matchTags(e, tags)
      && (f.price !== 'free' || isFreeRsvp(e)) && (!p.free || isFreeRsvp(e))
      && (f.price !== 'paid' || priceKind(e) === 'paid')
      && (f.price !== 'donation' || priceKind(e) === 'donation') && (!p.donation || priceKind(e) === 'donation')
      && (f.maxPrice == null || (e.price || 0) <= f.maxPrice) && (p.maxPrice == null || (e.price || 0) <= p.maxPrice)
      && (f.zone === 'any' || NEIGHBOURHOODS[e.neighbourhood]?.zone === f.zone)
      && (f.hood === 'any' || e.neighbourhood === f.hood) && (!p.hood || e.neighbourhood === p.hood)
      && p.words.every(w => hay.includes(w) || (w.length > 3 && hay.includes(w.replace(/s$/,''))));
  });
  const soonest = (a,b) => (a.date+a.time).localeCompare(b.date+b.time);
  if (f.sort === 'popular') list.sort((a,b) => (b.going - a.going) || soonest(a,b));
  else if ((f.sort === 'nearest' || p.near) && origin) list.sort((a,b) => distanceKm(origin,a) - distanceKm(origin,b));
  else list.sort(soonest);
  return list;
}

// The number beside a tag in the refine panel: how many events with this tag fit everything else.
// For a category or mood, other picks in the same cluster are set aside, because they only widen.
export function facetCount(events, f, id) {
  const tag = getTag(id);
  let tags = null;
  if (!isRequired(id)) {
    const siblings = new Set(CLUSTERS.find(c => c.tags.some(t => t.id === id))?.tags.filter(t => !isRequired(t.id)).map(t => t.id));
    tags = allTags(f, parseQuery(f.q)).filter(t => !siblings.has(t));
  }
  return applyFilters(events, f, null, tags).filter(e => eventHasTag(e, tag)).length;
}
export const toggleTag = (f, id) => ({ ...f, tags: f.tags.includes(id) ? f.tags.filter(x => x !== id) : [...f.tags, id] });

// ---------------------------------------------------------------- quick pills
const WHEN_PILL = { 'when:today':{ when:'today', times:[] }, 'when:tonight':TONIGHT, 'when:tomorrow':{ when:'tomorrow', times:[] }, 'when:weekend':{ when:'weekend', times:[] } };
function pickedByPill(f, id) {
  if (id === 'when:tonight') return isTonight(f);
  if (WHEN_PILL[id]) return f.when === WHEN_PILL[id].when && !f.times.length;
  if (id === 'free') return f.price === 'free';
  return f.tags.includes(id);
}
export const isPillOn = (f, id) => pickedByPill(f, id) || parseQuery(f.q).matched.some(m => m.pill === id);
const tidy = q => q.replace(/\s+/g,' ').trim();
const cut = (q, source) => tidy(q.replace(new RegExp(source,'i'), ' '));

export function togglePill(f, id) {
  if (isPillOn(f, id)) {
    let next = { ...f };
    if (pickedByPill(f, id)) {
      if (WHEN_PILL[id]) next = { ...next, when:'any', times:[] };
      else if (id === 'free') next.price = 'any';
      else next = toggleTag(next, id);
    }
    for (const m of parseQuery(f.q).matched) if (m.pill === id) next.q = cut(next.q, m.source);
    return next;
  }
  if (WHEN_PILL[id]) return { ...f, ...WHEN_PILL[id], times:[...WHEN_PILL[id].times] };
  if (id === 'free') return { ...f, price:'free' };
  return toggleTag(f, id);
}

// The pills for this day and time. Each count is what you would see after tapping, so none leads to nothing.
export function pillRow(f, events, now = new Date()) {
  const after = id => applyFilters(events, togglePill(f, id)).length;
  return quickPills(now, id => isPillOn(f, id) ? 1 : after(id))
    .map(p => { const on = isPillOn(f, p.id); return { ...p, label: TIME_PILLS[p.id] || p.label, on, count: on ? null : after(p.id) }; });
}

// ---------------------------------------------------------------- describing what is active
const AREA = f => f.hood !== 'any' ? f.hood : f.zone !== 'any' ? ZONES.find(z => z.id === f.zone)?.label || f.zone : null;
const whenText = when => ({ today:'Today', tomorrow:'Tomorrow', weekend:'This weekend', week:'Next 7 days' }[when]
  || parseDate(when).toLocaleDateString('en-GB',{ weekday:'short', day:'numeric', month:'short' }));
const timeText = t => t === 'late' ? 'Late night' : cap(t);
const priceText = p => ({ free:'Free', paid:'Paid', donation:'Donation' }[p]);
const maxText = n => `Up to KES ${n.toLocaleString('en-KE')}`;
const MAP_ORDER = [...CLUSTERS.flatMap(c => c.tags), ...NEEDS].map(t => t.id);

// Every active constraint, with the filters you get if you remove it.
// Used for the removable summary chips and for the suggestions when nothing matches.
export function describeFilters(f) {
  const out = [];
  const add = (id, label, patch) => out.push({ id, label, next: { ...f, ...patch } });
  if (isTonight(f)) add('tonight', 'Tonight', { when:'any', times:[] });
  else {
    if (f.when !== 'any') add('when', whenText(f.when), { when:'any' });
    f.times.forEach(t => add('time-'+t, timeText(t), { times:f.times.filter(x => x !== t) }));
  }
  [...f.tags].sort((a,b) => MAP_ORDER.indexOf(a) - MAP_ORDER.indexOf(b))
    .forEach(id => add('tag-'+id, getTag(id)?.label || id, { tags:f.tags.filter(x => x !== id) }));
  if (f.price !== 'any') add('price', priceText(f.price), { price:'any' });
  if (f.maxPrice != null) add('max', maxText(f.maxPrice), { maxPrice:null });
  if (f.zone !== 'any') add('zone', ZONES.find(z => z.id === f.zone)?.label || f.zone, { zone:'any' });
  if (f.hood !== 'any') add('hood', f.hood, { hood:'any' });
  const p = parseQuery(f.q);
  p.matched.filter(m => m.label !== 'Near me').forEach((m, i) => add('q-'+i, m.label, { q: cut(f.q, m.source) }));
  if (p.words.length) add('words', `“${p.words.join(' ')}”`, { q: tidy(f.q.split(/\s+/).filter(w => !p.words.includes(w.toLowerCase().replace(/[^a-z0-9’']/g,''))).join(' ')) });
  return out;
}
export const pickCount = f => describeFilters({ ...f, q:'' }).length;

// One line that reads the way the results are combined: "or" inside a cluster, "·" between requirements.
export function summarise(f) {
  const p = parseQuery(f.q), tags = allTags(f, p), parts = [];
  const when = f.when !== 'any' ? f : p.when ? p : null;
  const times = f.times.length ? f.times : p.times || [];
  if (isTonight({ when:when?.when, times })) parts.push('Tonight');
  else { if (when) parts.push(whenText(when.when)); if (times.length) parts.push(times.map(timeText).join(' or ')); }
  for (const c of CLUSTERS) {
    const ids = c.tags.map(t => t.id).filter(id => tags.includes(id) && !isRequired(id));
    if (ids.length) parts.push(orList(ids));
  }
  tags.filter(isRequired).forEach(id => parts.push(getTag(id).label));
  if (f.price !== 'any') parts.push(priceText(f.price)); else if (p.free) parts.push('Free'); else if (p.donation) parts.push('Donation');
  const max = f.maxPrice ?? p.maxPrice;
  if (max != null) parts.push(maxText(max));
  const area = AREA(f) || p.hood;
  if (area) parts.push(area);
  if (p.words.length) parts.push(`“${p.words.join(' ')}”`);
  return parts.join(' · ');
}
