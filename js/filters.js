import { VIBE_INTENTS, NEIGHBOURHOODS } from './data.js';
import { isoDate } from './data.js';
import { parseDate, timeOfDay } from './format.js';

export const emptyFilters = () => ({ q:'', intent:null, when:'any', times:[], audiences:[], moods:[], categories:[], price:'any', maxPrice:6000, zone:'any', hood:'any', sort:'soonest' });

function whenMatch(e, when) {
  if (when === 'any') return true;
  const today = new Date(); today.setHours(0,0,0,0);
  const diff = Math.round((parseDate(e.date) - today) / 864e5);
  if (when === 'today') return diff === 0;
  if (when === 'tomorrow') return diff === 1;
  if (when === 'weekend') return diff >= 0 && diff < 7 && [0,6].includes(parseDate(e.date).getDay());
  if (when === 'week') return diff >= 0 && diff < 7;
  return e.date === when;
}

// Simple phrase search: understands things like "free chill things tonight in kilimani under 2000".
export function parseQuery(q) {
  let text = ' ' + q.toLowerCase() + ' ';
  const out = {};
  const take = (re, fn) => { const m = text.match(re); if (m) { fn(m); text = text.replace(re, ' '); } };
  take(/\bunder\s+(?:kes\s*)?([\d,]+)(k\b)?/, m => out.maxPrice = +m[1].replace(/,/g,'') * (m[2]?1000:1));
  take(/\bfree\b/, () => out.free = true);
  take(/\btonight\b/, () => { out.when = 'today'; out.times = ['evening','late']; });
  take(/\btoday\b/, () => out.when = 'today');
  take(/\btomorrow\b/, () => out.when = 'tomorrow');
  take(/\b(this )?weekend\b/, () => out.when = 'weekend');
  take(/\bthis week\b/, () => out.when = 'week');
  for (const t of ['morning','afternoon','evening']) take(new RegExp(`\\b${t}\\b`), () => out.times = [t]);
  take(/\blate night\b/, () => out.times = ['late']);
  for (const h of Object.keys(NEIGHBOURHOODS)) take(new RegExp(`\\b${h.toLowerCase()}\\b`), () => out.hood = h);
  take(/\bsolo\b/, () => out.audience = 'solo');
  take(/\b(family|kids?)\b/, () => out.audience = 'family');
  take(/\b(chill|low-key|lowkey|relaxed)\b/, () => out.moods = ['Chill','Relaxed','Casual']);
  const stop = new Set(['a','an','the','in','on','at','for','with','and','or','of','to','near','me','something','things','thing','stuff','events','event','do','this','friendly','vibes','vibe']);
  out.words = text.split(/[^a-z0-9’']+/).filter(w => w && !stop.has(w));
  return out;
}

export function applyFilters(events, f) {
  const p = parseQuery(f.q);
  const intent = VIBE_INTENTS.find(v => v.id === f.intent);
  const list = events.filter(e => {
    const tod = timeOfDay(e.time);
    const hay = [e.title,e.hook,e.about,e.neighbourhood,e.venue,...e.categories,...e.moods].join(' ').toLowerCase();
    return whenMatch(e, f.when) && (!p.when || whenMatch(e, p.when))
      && (!f.times.length || f.times.includes(tod)) && (!p.times || p.times.includes(tod))
      && (!f.audiences.length || f.audiences.every(a => e.audiences.includes(a))) && (!p.audience || e.audiences.includes(p.audience))
      && (!p.moods || e.moods.some(m => p.moods.includes(m)))
      && (!intent || e.moods.some(m => intent.moods.includes(m)))
      && (!f.moods.length || e.moods.some(m => f.moods.includes(m)))
      && (!f.categories.length || e.categories.some(c => f.categories.includes(c)))
      && (f.price !== 'free' || e.price === 0) && (!p.free || e.price === 0)
      && (f.price !== 'paid' || (e.price > 0 && e.price <= f.maxPrice))
      && (f.price !== 'donation' || e.priceType === 'donation')
      && (p.maxPrice == null || e.price <= p.maxPrice)
      && (f.zone === 'any' || NEIGHBOURHOODS[e.neighbourhood]?.zone === f.zone)
      && (f.hood === 'any' || e.neighbourhood === f.hood) && (!p.hood || e.neighbourhood === p.hood)
      && p.words.every(w => hay.includes(w) || (w.length > 3 && hay.includes(w.replace(/s$/,''))));
  });
  if (f.sort === 'popular') list.sort((a,b) => b.popularity - a.popularity);
  else list.sort((a,b) => (a.date+a.time).localeCompare(b.date+b.time));
  return list;
}
export const activeCount = f => (f.when!=='any') + f.times.length + f.audiences.length + f.moods.length + f.categories.length + (f.price!=='any') + (f.zone!=='any') + (f.hood!=='any');
