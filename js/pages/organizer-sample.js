// INVENTED sample data for the organiser preview. It is built in memory each time and never saved,
// so sample events can never reach Explore or skip verification and review.
// The numbers come from a fixed seed, so they are the same on every visit on the same day.
import { isoDate, NEIGHBOURHOODS } from '../data.js';
import { DAY } from './organizer-core.js';

function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// [key, title, days from today, time, hood, price, capacity, RSVPs, extra]
const PLAN = [
  ['listen', 'Listening Night', 7, '19:30', 'Kilimani', 0, 30, 27, { waitlist: true }],
  ['supper', 'Rooftop Supper', 12, '18:30', 'Upper Hill', 3500, 24, 17, { visibility: 'invite' }],
  ['walk', 'Morning Walk', 14, '07:30', 'Karen', 0, 25, 0, { status: 'draft' }],
  ['pottery', 'Pottery Morning', 20, '10:00', 'Lavington', 2000, 12, 0,
    { reviewStatus: 'pending_review', ticketUrl: 'https://tickets.example/pottery' }],
  ['mic', 'Open Mic', -9, '18:00', 'Nairobi CBD', 0, 80, 46, {}],
  ['lunch', 'Long Table Lunch', -38, '12:30', 'Karen', 2500, 40, 29, {}],
  ['listen2', 'Listening Night, last round', -66, '19:30', 'Kilimani', 0, 60, 38, {}],
  ['market', 'Courtyard Market', -101, '11:00', 'Spring Valley', 0, 150, 52, {}],
  ['jazz', 'Small Room Jazz', -137, '19:00', 'Westlands', 1500, 50, 33, {}],
];
const CATS = {
  listen: [['Live Music'], ['Intimate', 'Cozy']], supper: [['Food & Drink'], ['Intimate']],
  walk: [['Outdoors'], ['Chill']], pottery: [['Workshops'], ['Cozy']], mic: [['Arts & Culture'], ['Casual']],
  lunch: [['Food & Drink'], ['Relaxed', 'Social']], listen2: [['Live Music'], ['Intimate']],
  market: [['Markets'], ['Lively']], jazz: [['Live Music'], ['Sophisticated']],
};

export function sampleDataset(handle, now = new Date()) {
  const random = rng(20260501);
  const int = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));
  const events = [], rsvps = [], days = [];
  for (const [key, title, offset, time, hood, price, capacity, count, extra] of PLAN) {
    const date = new Date(now); date.setDate(date.getDate() + offset);
    const e = {
      id: 'sample-preview-' + key, preview: true, sample: true, organizer: handle,
      title: 'Sample: ' + title, hook: 'An invented event, here to show how your pages look.', about: '',
      date: isoDate(date), time, neighbourhood: hood, venue: 'Sample venue', lat: NEIGHBOURHOODS[hood].lat, lng: NEIGHBOURHOODS[hood].lng,
      price, priceType: price ? 'paid' : 'free', capacity, going: 0, visibility: 'public', status: 'live',
      reviewStatus: 'approved', categories: CATS[key][0], moods: CATS[key][1], audiences: [], highlights: [],
      ticketUrl: '', paymentDetails: price ? 'Sample text: the organiser explains how to pay.' : '',
      ...extra,
    };
    events.push(e);
    if (e.status === 'draft' || e.reviewStatus !== 'approved') continue;
    // Listings go up about four weeks before the day; activity stops at the event or today.
    const lastAgo = Math.max(0, -offset);
    const firstAgo = Math.max(lastAgo + 1, -offset + 28);
    let places = 0;
    for (let i = 0; i < count; i++) {
      const ago = int(lastAgo, firstAgo);
      const guests = places + 2 + (count - i - 1) <= capacity && random() < 0.2 ? 2 : 1;
      places += guests;
      const at = Math.min(now.getTime() - (i + 1) * 6e4, now.getTime() - ago * DAY - int(1, 10) * 36e5);
      rsvps.push({ eventId: e.id, at, guests, status: offset < 0 ? 'attended' : 'going' });
    }
    for (let ago = lastAgo; ago <= firstAgo; ago++) {
      const viewers = int(2, 12);
      const acted = Math.min(viewers, int(0, 4));
      days.push({ eventId: e.id, ago, viewers, acted, savers: Math.min(acted, int(0, 2)) });
    }
  }
  return {
    sample: true,
    events, rsvps, days,
    profileDays: Array.from({ length: 56 }, (_, ago) => ({ ago, viewers: int(9, 34) })),
    followDays: Array.from({ length: 180 }, (_, ago) => ({ ago, joined: random() < (ago < 30 ? 0.75 : 0.55) ? int(1, 3) : 0 })),
    followBase: 118,
    attendees: { current: { total: 112, repeat: 34 }, previous: { total: 87, repeat: 21 } },
    sources: [
      { id: 'feed', label: 'Feed', people: 164 }, { id: 'search', label: 'Search', people: 71 },
      { id: 'link', label: 'Shared links', people: 38 }, { id: 'map', label: 'Map', people: 22 },
      { id: 'community', label: 'Communities and groups', people: 0 },
    ],
    waitlist: { 'sample-preview-listen': 7 },
  };
}
