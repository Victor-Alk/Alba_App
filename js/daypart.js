// Time of day as part of the identity: morning, afternoon, evening, night (device clock).
// Sets <html data-daypart="…"> so the stylesheet can change light and colour.
// Same boundaries as the quick pills (taxonomy.momentOf). Nothing here names a city.
import { useState, useEffect } from './lib.js';
import { momentOf } from './taxonomy.js';

export const DAYPARTS = {
  morning:   { greeting:'Good morning',   ask:'What are you feeling this morning?',   when:'this morning' },
  afternoon: { greeting:'Good afternoon', ask:'What are you feeling this afternoon?', when:'this afternoon' },
  evening:   { greeting:'Good evening',   ask:'What are you feeling this evening?',   when:'this evening' },
  night:     { greeting:'Up late?',       ask:'What are you feeling tonight?',        when:'tonight' },
};

let current = momentOf().part;
const subs = new Set();
// Pass a Date to preview another time of day while testing.
export function applyDaypart(date = new Date()) {
  const part = momentOf(date).part;
  document.documentElement.dataset.daypart = part;
  if (part !== current) { current = part; subs.forEach(f => f(part)); }
}
applyDaypart();
setInterval(() => applyDaypart(), 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) applyDaypart(); });

export function useDaypart() {
  const [part, set] = useState(current);
  useEffect(() => { subs.add(set); set(current); return () => subs.delete(set); }, []);
  return { part, ...DAYPARTS[part] };
}
