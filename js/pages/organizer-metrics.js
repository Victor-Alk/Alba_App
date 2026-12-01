// Organiser dashboard figures. Pure functions, testable in Node.
// Definitions are written out in backend/docs/organisers.md and follow the SQL in 003_discovery.sql
// where it exists. Every figure is computed from the rows in a dataset; nothing is typed in by hand.
//
// Dataset:
//   events          organiser's events
//   rsvps           [{eventId, at (ms), guests, status 'going'|'attended'|'used'|'cancelled'}]
//   days            [{eventId, ago (days before today), viewers, acted, savers}]
//   profileDays     [{ago, viewers}]
//   followDays      [{ago, joined}]    followers who still follow, by the day they started
//   followBase      followers who started before the oldest followDays row
//   attendees       {current:{total, repeat}, previous:{total, repeat}}
//   sources         [{id, label, people}]
//   waitlist        {eventId: people waiting}
import { DAY, stageOf, startOf, isFreeEvent } from './organizer-core.js';

export const MIN_GROUP = 5;
// Counts that describe other people's behaviour: 1 to 4 are withheld (null). 0 and 5+ are shown.
export const suppress = n => (n >= 1 && n < MIN_GROUP ? null : n);
export const showCount = n => (n === null ? 'Under 5' : n.toLocaleString('en-KE'));
export const showPct = n => (n === null ? 'Not enough data' : n + '%');

const round1 = n => Math.round(n * 10) / 10;
const counted = r => r.status !== 'cancelled';
const sum = (rows, key) => rows.reduce((n, r) => n + (r[key] || 0), 0);
const inWindow = (at, now, days, back) => {
  const end = now.getTime() - back * days * DAY;
  return at > end - days * DAY && at <= end;
};
const agoWindow = (rows, days, back) => rows.filter(r => r.ago >= back * days && r.ago < (back + 1) * days);
// RSVPs are the app-managed places on free events; "I'm going" on paid and donation events is separate.
const splitRows = (ds, rows) => {
  const free = new Set(ds.events.filter(isFreeEvent).map(e => e.id));
  return { rsvps: rows.filter(r => free.has(r.eventId)), going: rows.filter(r => !free.has(r.eventId)) };
};

// Compare with the period before. Never invents a percentage from zero or from a withheld number.
export function change(current, previous, period) {
  if (current === null || previous === null) return { tone: 'none', text: `No comparison: under ${MIN_GROUP} in one period` };
  if (current === previous) return { tone: 'flat', text: `No change from ${period}` };
  if (previous === 0) return { tone: 'up', text: `Up from 0 in ${period}` };
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return { tone: 'flat', text: `About the same as ${period}` };
  return { tone: pct > 0 ? 'up' : 'down', text: `${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)}% vs ${period}` };
}
export function changePoints(current, previous, period) {
  if (current === null || previous === null) return { tone: 'none', text: 'No comparison yet' };
  const diff = round1(current - previous);
  if (!diff) return { tone: 'flat', text: `No change from ${period}` };
  return { tone: diff > 0 ? 'up' : 'down', text: `${diff > 0 ? '↑' : '↓'} ${Math.abs(diff)} points vs ${period}` };
}

// Share of (person, event) views that went on to a save or an RSVP.
export function engagementRate(rows) {
  const viewers = sum(rows, 'viewers');
  const acted = sum(rows, 'acted');
  if (!viewers) return 0;
  if (viewers < MIN_GROUP || acted < MIN_GROUP) return null;
  return round1((acted / viewers) * 100);
}

export function overview(ds, now = new Date()) {
  const period = back => {
    const { rsvps, going } = splitRows(ds, ds.rsvps.filter(r => counted(r) && inWindow(r.at, now, 30, back)));
    return {
      rsvps: rsvps.length,
      places: rsvps.reduce((n, r) => n + (r.guests || 1), 0),
      going: suppress(going.length), // paid and donation events
      engagement: engagementRate(agoWindow(ds.days, 30, back)),
      profileViews: suppress(sum(agoWindow(ds.profileDays, 7, back), 'viewers')),
    };
  };
  return { current: period(0), previous: period(1) };
}

// ---------------------------------------------------------------- activity graph
const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export function buckets(unit, now = new Date()) {
  const today = startOfDay(now);
  if (unit === 'month') {
    return Array.from({ length: 6 }, (_, i) => {
      const from = new Date(today.getFullYear(), today.getMonth() - (5 - i), 1);
      return { from, to: new Date(from.getFullYear(), from.getMonth() + 1, 1), label: from.toLocaleDateString('en-GB', { month: 'short' }) };
    });
  }
  const monday = new Date(today); monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  return Array.from({ length: 8 }, (_, i) => {
    const from = new Date(monday); from.setDate(monday.getDate() - 7 * (7 - i));
    const to = new Date(from); to.setDate(from.getDate() + 7);
    return { from, to, label: from.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) };
  });
}
// metric 'rsvps' (exact) | 'savers' | 'viewers' (withheld under 5)
export function series(ds, metric, unit, now = new Date()) {
  const today = startOfDay(now);
  const dayOf = ago => { const d = new Date(today); d.setDate(d.getDate() - ago); return d; };
  return buckets(unit, now).map(b => {
    if (metric === 'rsvps') {
      return { label: b.label, value: splitRows(ds, ds.rsvps).rsvps.filter(r => counted(r) && r.at >= b.from.getTime() && r.at < b.to.getTime()).length };
    }
    const rows = ds.days.filter(r => { const d = dayOf(r.ago); return d >= b.from && d < b.to; });
    return { label: b.label, value: suppress(sum(rows, metric)) };
  });
}

// ---------------------------------------------------------------- per event
export function eventStats(ds, e) {
  const rows = ds.rsvps.filter(r => r.eventId === e.id && counted(r));
  const free = isFreeEvent(e);
  // Preview data carries every RSVP as a row. Stored demo events may also carry a seeded "going" figure.
  const places = free ? (e.preview ? 0 : e.going || 0) + rows.reduce((n, r) => n + (r.guests || 1), 0) : null;
  const days = ds.days.filter(r => r.eventId === e.id);
  return {
    free,
    rsvps: free ? rows.length : null,
    places,
    fill: free && e.capacity > 0 ? Math.min(100, Math.round((places / e.capacity) * 100)) : null,
    going: free ? undefined : suppress(rows.length),
    waitlist: free && e.waitlist ? suppress(ds.waitlist[e.id] || 0) : undefined,
    viewers: suppress(sum(days, 'viewers')),
    savers: suppress(sum(days, 'savers')),
  };
}

// Published events still to come, soonest first. Drafts and cancelled events are not "upcoming".
export const upcomingEvents = (ds, now = new Date()) => ds.events
  .filter(e => ['live', 'in_review', 'changes'].includes(stageOf(e, now)))
  .sort((a, b) => (startOf(a)?.getTime() || 0) - (startOf(b)?.getTime() || 0));

// Recent activity, always grouped: no names, and no browsing figure under 5.
export function recentActivity(ds, now = new Date(), limit = 6) {
  const items = [];
  for (const e of ds.events) {
    const rows = ds.rsvps.filter(r => r.eventId === e.id && counted(r) && inWindow(r.at, now, 7, 0));
    if (isFreeEvent(e) && rows.length) {
      items.push({ eventId: e.id, kind: 'RSVPs', at: Math.max(...rows.map(r => r.at)),
        text: `${rows.length} new ${rows.length === 1 ? 'RSVP' : 'RSVPs'} for ${e.title}` });
    }
    if (!isFreeEvent(e) && rows.length >= MIN_GROUP) {
      items.push({ eventId: e.id, kind: 'Going', at: Math.max(...rows.map(r => r.at)),
        text: `${rows.length} more people say they’re going to ${e.title}` });
    }
    const week = ds.days.filter(r => r.eventId === e.id && r.ago < 7 && r.savers > 0);
    const saves = sum(week, 'savers');
    if (saves >= MIN_GROUP) {
      items.push({ eventId: e.id, kind: 'Saves', at: now.getTime() - Math.min(...week.map(r => r.ago)) * DAY - 1,
        text: `${e.title} was saved ${saves} times` });
    }
    const waiting = ds.waitlist[e.id] || 0;
    if (isFreeEvent(e) && e.waitlist && waiting >= MIN_GROUP && stageOf(e, now) === 'live') {
      items.push({ eventId: e.id, kind: 'Waitlist', at: now.getTime() - 1,
        text: `${waiting} people are on the waitlist for ${e.title}` });
    }
    if (stageOf(e, now) === 'changes') {
      items.push({ eventId: e.id, kind: 'Review', at: e.at || now.getTime(), text: `Changes were requested for ${e.title}` });
    }
  }
  return items.sort((a, b) => b.at - a.at).slice(0, limit);
}

// ---------------------------------------------------------------- audience
export const returnRate = ({ total, repeat }) => {
  if (!total) return 0;
  // Both sides of the split must reach the minimum, or the rate would describe a handful of people.
  return repeat >= MIN_GROUP && total - repeat >= MIN_GROUP ? round1((repeat / total) * 100) : null;
};
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function audience(ds, now = new Date()) {
  const everyone = ds.followBase + sum(ds.followDays, 'joined');
  const joined = back => sum(agoWindow(ds.followDays, 30, back), 'joined');
  const recent = ds.rsvps.filter(r => counted(r) && inWindow(r.at, now, 90, 0));
  const shownSources = ds.sources.filter(x => x.people >= MIN_GROUP).sort((a, b) => b.people - a.people);
  const sourceTotal = sum(shownSources, 'people');
  return {
    followers: { current: suppress(everyone), previous: suppress(everyone - joined(0)) },
    growth: { current: suppress(joined(0)), previous: suppress(joined(1)) },
    returnRate: { current: returnRate(ds.attendees.current), previous: returnRate(ds.attendees.previous) },
    repeaters: { current: suppress(ds.attendees.current.repeat), previous: suppress(ds.attendees.previous.repeat) },
    weekdays: WEEKDAYS.map((label, i) => ({
      label, value: suppress(recent.filter(r => (new Date(r.at).getDay() + 6) % 7 === i).length),
    })),
    sources: shownSources.map(x => ({ ...x, share: Math.round((x.people / sourceTotal) * 100) })),
    hiddenSources: ds.sources.some(x => x.people > 0 && x.people < MIN_GROUP),
  };
}

// What this browser really knows about the organiser's events. Views, saves and followers by other
// people do not exist in a one-browser demo, so they are zero.
export function localDataset(events, rsvps = {}) {
  const ids = new Set(events.map(e => e.id));
  return {
    sample: false,
    events,
    rsvps: Object.entries(rsvps).filter(([id]) => ids.has(id))
      .map(([id, t]) => ({ eventId: id, at: t.at || 0, guests: t.guests || 1, status: t.status })),
    days: [], profileDays: [], followDays: [], followBase: 0,
    attendees: { current: { total: 0, repeat: 0 }, previous: { total: 0, repeat: 0 } },
    sources: [], waitlist: {},
  };
}
