// For You scoring. Pure functions: no DOM, no app store, no network.
//
// TO REPLACE WITH A BACKEND: keep the shape returned by recommend():
//   { hasTaste:boolean,
//     forYou:[{ id, reason }],        // based on what the person picked, saved, booked or attended
//     nudge: [{ id, reason }],        // a step outside their usual, with the reason
//     going: [{ id, going }] }        // where other people are going (counts)
// A server version would be async, so pages/foryou.js would hold the result in state.
// Server rules (backend/CONTRACT.md): any figure derived from other people must be aggregated over
// at least MIN_GROUP distinct people and must leave out anyone who opted out.
// "People who went where you went also went to..." needs that server data, so it is not faked here.
import { NEIGHBOURHOODS } from './data.js';
import { isFreeRsvp } from './payment.js';

export const MIN_GROUP = 5;
const WEIGHT = { picked:2, saved:2, going:3, booked:3, attended:4 };
// 'booked' means a past plan with no check-in: we know the intention, not that they turned up.
const VERB = { saved:'saved', going:'are going to', booked:'planned to go to', attended:'went to' };

// [{ event, kind }] from RSVPs and saves. Cancelled RSVPs say nothing about taste, so they are skipped.
export function buildHistory({ rsvps = {}, saved = [] }, lookup, today) {
  const out = [], seen = new Set();
  for (const [id, t] of Object.entries(rsvps)) {
    const event = lookup(id);
    if (!event || t.status === 'cancelled') continue;
    seen.add(id);
    out.push({ event, kind: t.status === 'used' || t.status === 'attended' ? 'attended' : event.date < today ? 'booked' : 'going' });
  }
  for (const id of saved) {
    const event = lookup(id);
    if (event && !seen.has(id)) out.push({ event, kind:'saved' });
  }
  return out;
}

function tasteProfile(history, prefs) {
  const cats = new Map(), moods = new Map(), hoods = new Set(), zones = new Set();
  const bump = (map, key, w) => map.set(key, (map.get(key) || 0) + w);
  (prefs.categories || []).forEach(c => bump(cats, c, WEIGHT.picked));
  (prefs.moods || []).forEach(m => bump(moods, m, WEIGHT.picked));
  for (const { event, kind } of history) {
    event.categories.forEach(c => bump(cats, c, WEIGHT[kind]));
    event.moods.forEach(m => bump(moods, m, WEIGHT[kind]));
    hoods.add(event.neighbourhood);
    zones.add(NEIGHBOURHOODS[event.neighbourhood]?.zone);
  }
  return { cats, moods, hoods, zones, topCat: Math.max(1, ...cats.values()), topMood: Math.max(1, ...moods.values()) };
}

const list = items => items.length < 2 ? items.join('') : items.slice(0,-1).join(', ') + ' and ' + items[items.length-1];
const bySoonest = (a, b) => (a.event.date + a.event.time).localeCompare(b.event.date + b.event.time);

function matchScore(e, p) {
  const c = e.categories.reduce((n, x) => n + (p.cats.get(x) || 0) / p.topCat, 0);
  const m = e.moods.reduce((n, x) => n + (p.moods.get(x) || 0) / p.topMood, 0);
  if (!c && !m) return 0; // never pad "based on your taste" with things that do not match it
  return c * 3 + m * 1.5 + (p.hoods.has(e.neighbourhood) ? .5 : 0);
}

// Names the one piece of evidence that best explains a match.
function explainMatch(e, history, prefs) {
  let best = null;
  for (const h of history) {
    const cats = e.categories.filter(c => h.event.categories.includes(c));
    const moods = e.moods.filter(m => h.event.moods.includes(m));
    const n = (cats.length * 2 + moods.length) * WEIGHT[h.kind];
    if (n > 0 && (!best || n > best.n)) best = { h, n, shared:[...cats, ...moods].slice(0,2) };
  }
  if (best) return `Because you ${VERB[best.h.kind]} ${best.h.event.title}. Shared tags: ${list(best.shared)}.`;
  const picked = [...e.categories.filter(c => prefs.categories?.includes(c)), ...e.moods.filter(m => prefs.moods?.includes(m))].slice(0,2);
  return `Matches what you picked: ${list(picked)}.`;
}

// "A little outside": a category you have not tried, joined to your taste by a familiar mood or neighbourhood.
function nudgeCandidate(e, p) {
  const fresh = e.categories.filter(c => !p.cats.has(c));
  if (!fresh.length) return null;
  const moods = e.moods.filter(m => p.moods.has(m)).sort((a,b) => p.moods.get(b) - p.moods.get(a));
  const sameHood = p.hoods.has(e.neighbourhood);
  if (!moods.length && !sameHood) return null; // different is not enough; it has to stay relevant
  const familiar = e.categories.find(c => p.cats.has(c));
  const easy = e.audiences.includes('beginners');
  const score = moods.reduce((n, m) => n + p.moods.get(m) / p.topMood, 0) + (familiar ? .8 : 0) + (sameHood ? .5 : 0) + (easy ? .4 : 0);
  const bridge = moods.length ? `The ${list(moods.slice(0,2).map(m => m.toLowerCase()))} side matches your taste` : `It is in ${e.neighbourhood}, where you have looked before`;
  const reason = `New for you: ${fresh[0]}. ${bridge}${familiar ? `, and ${familiar} is familiar ground` : ''}.${easy ? ' No experience needed.' : ''}`;
  return { id:e.id, event:e, score, reason, key:fresh[0] };
}

export function recommend({ events, history = [], prefs = {}, dismissed = [], limit = 8 }) {
  const p = tasteProfile(history, prefs);
  const hasTaste = p.cats.size > 0 || p.moods.size > 0;
  const pool = prefs.freeOnly ? events.filter(isFreeRsvp) : events;
  const known = new Set([...history.map(h => h.event.id), ...dismissed]);
  const fresh = pool.filter(e => !known.has(e.id));

  const forYou = !hasTaste ? [] : fresh.map(event => ({ id:event.id, event, score:matchScore(event, p) }))
    .filter(x => x.score > 0).sort((a,b) => b.score - a.score || bySoonest(a,b)).slice(0, limit)
    .map(x => ({ id:x.id, reason:explainMatch(x.event, history, prefs) }));

  const taken = new Set(forYou.map(x => x.id)), perNewCategory = {};
  const nudge = !hasTaste || prefs.openToNew === false ? [] : fresh.filter(e => !taken.has(e.id))
    .map(e => nudgeCandidate(e, p)).filter(Boolean).sort((a,b) => b.score - a.score || bySoonest(a,b))
    .filter(x => (perNewCategory[x.key] = (perNewCategory[x.key] || 0) + 1) <= 2) // keep the row varied
    .slice(0, limit).map(x => ({ id:x.id, reason:x.reason }));

  const going = pool.filter(e => e.going >= MIN_GROUP).sort((a,b) => b.going - a.going).slice(0, limit)
    .map(e => ({ id:e.id, going:e.going }));

  return { hasTaste, forYou, nudge, going };
}
