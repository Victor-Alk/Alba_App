// The facts about the city these features describe. One city today. Name and map view come from
// ../city.js, areas from data.js. Share links carry `id`, so links made now can still be read
// when there is more than one city.
import { CITY as BASE } from '../city.js';
import { ZONES, NEIGHBOURHOODS } from '../data.js';

export const CITY = Object.freeze({
  id: 'nairobi',
  name: BASE.name,
  currency: 'KES',
  locale: 'en-KE',
  timeZone: 'Africa/Nairobi',
  centre: BASE.view,
  zones: ZONES,
  neighbourhoods: NEIGHBOURHOODS,
});

export const money = n => `${CITY.currency} ${n.toLocaleString(CITY.locale)}`;
export const zoneLabel = id => CITY.zones.find(z => z.id === id)?.label || id;
export const zoneOfHood = hood => CITY.neighbourhoods[hood]?.zone;

// A Date whose local fields read as the wall clock in the city, so "today" and "started"
// follow city time wherever the phone is. Falls back to the device clock.
export function cityNow(at = new Date()) {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: CITY.timeZone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(at).map(x => [x.type, x.value]));
    return new Date(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute);
  } catch { return at; }
}
