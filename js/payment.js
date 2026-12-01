// City Atlas takes no payment and sells no tickets. These pure helpers decide what the app may offer.
export const priceKind = e => e.priceType || (e.price ? 'paid' : 'free');

// Only free events get an RSVP that the app manages, with a QR ticket.
// Paid and donation events can only be marked "I'm going": money and tickets stay with the organiser.
export const isFreeRsvp = e => priceKind(e) === 'free' && !e.price;

// An organiser's ticket link, or null. Plain http(s) only. Links that disguise the destination
// with "name@" are refused. `host` is shown so people see where they are about to go.
export function externalLink(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null;
    return { href:u.href, host:u.hostname.replace(/^www\./, ''), secure:u.protocol === 'https:' };
  } catch { return null; }
}
