// The one door between the web app and the server (Supabase). No page needs to know table names.
// Demo mode (config.js empty): every function returns null and nothing goes over the network;
// forYou() then ranks on the device. How to wire this in: backend/docs/connect_server.md
//
// The database enforces who may see and do what. Nothing here is a security control.
import { SUPABASE_URL, SUPABASE_PUBLIC_KEY, SUPABASE_JS_URL, AUTH_REDIRECT_URL } from './config.js';
import { rankForYou, toPageShape } from './rank.js';
import { CLUSTERS, NEEDS, ALL_TAGS, getTag } from '../taxonomy.js';
import { distanceKm } from '../filters.js';

export const isConfigured = () => Boolean(SUPABASE_URL && SUPABASE_PUBLIC_KEY);

// ---------------------------------------------------------------- connection
// Refuses anything that is not clearly a public key.
export function assertPublicKey(key) {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return key;
  let role = null;
  try { role = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role; } catch {}
  if (role === 'anon') return key;
  throw new Error('config.js needs the PUBLIC (publishable or anon) key. Never put a secret or service_role key in the website.');
}

let pending = null;
export function client() {
  if (!isConfigured()) return Promise.resolve(null);
  if (!pending) {
    assertPublicKey(SUPABASE_PUBLIC_KEY);
    if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(SUPABASE_URL)) throw new Error('The server address must use https.');
    pending = import(SUPABASE_JS_URL)
      .then(({ createClient }) => createClient(SUPABASE_URL, SUPABASE_PUBLIC_KEY, { auth: { flowType: 'pkce' } }))
      .catch(err => { pending = null; throw err; });
  }
  return pending;
}

const FRIENDLY = [
  [/event is full/i, 'Sorry, there are not enough places left.'],
  [/event has ended/i, 'This event has already finished.'],
  [/event not available/i, 'This event is not open for booking right now.'],
  [/already checked in/i, 'This ticket has already been checked in.'],
  [/sign in|JWT|permission denied|active account/i, 'Please sign in with an active account to do that.'],
  [/not allowed|row-level security/i, 'You do not have access to that.'],
  [/Failed to fetch|NetworkError/i, 'We could not reach City Atlas. Check your connection and try again.'],
];
function friendly(error) {
  const hit = FRIENDLY.find(([re]) => re.test(error.message || ''));
  const out = new Error(hit ? hit[1] : 'Something went wrong. Please try again.');
  out.code = error.code; out.detail = error.message;
  return out;
}
// Runs one request. Returns null in demo mode; throws a readable Error if the server says no.
async function run(request) {
  const c = await client();
  if (!c) return null;
  const { data, error } = await request(c);
  if (error) throw friendly(error);
  return data ?? true;
}
const rpc = (name, args) => run(c => c.rpc(name, args));

// ---------------------------------------------------------------- sign-in (no passwords: see accounts_and_dashboards.md)
const returnTo = () => AUTH_REDIRECT_URL || (typeof location === 'undefined' ? undefined : location.origin + location.pathname);
export const sendSignInLink = (email, displayName) =>
  run(c => c.auth.signInWithOtp({ email, options: { emailRedirectTo: returnTo(), data: displayName ? { display_name: displayName } : undefined } }));
export const signInWithGoogle = () => run(c => c.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: returnTo(), scopes: 'email profile' } }));
export const signOut = () => run(c => c.auth.signOut());
export async function currentUser() {
  const c = await client();
  if (!c) return null;
  const { data } = await c.auth.getSession();
  return data.session?.user ?? null;
}
export async function onAuthChange(fn) {
  const c = await client();
  if (!c) return () => {};
  const { data } = c.auth.onAuthStateChange((_event, session) => setTimeout(() => fn(session?.user ?? null), 0));
  return () => data.subscription.unsubscribe();
}

// ---------------------------------------------------------------- events
const EVENT_COLUMNS = 'id,organiser_id,title,hook,about,starts_at,ends_at,neighbourhood,venue,lat,lng,price_kes,price_type,ticket_url,payment_details,'
  + 'capacity,visibility,status,review_status,published_at,event_categories(category),event_moods(mood),event_audiences(audience),'
  + 'organisers!events_organiser_id_fkey(handle,name)';

// Nairobi is UTC+3 all year.
function nairobi(iso) {
  const s = new Date(Date.parse(iso) + 3 * 36e5).toISOString();
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
}
export function toWebEvent(row) {
  return {
    id: row.id, title: row.title, hook: row.hook, about: row.about, ...nairobi(row.starts_at),
    categories: (row.event_categories || []).map(x => x.category), moods: (row.event_moods || []).map(x => x.mood),
    audiences: (row.event_audiences || []).map(x => x.audience),
    neighbourhood: row.neighbourhood, venue: row.venue, lat: row.lat, lng: row.lng,
    price: row.price_kes, priceType: row.price_type, ticketUrl: row.ticket_url || '', paymentDetails: row.payment_details || '',
    capacity: row.capacity, visibility: row.visibility, status: row.status, reviewStatus: row.review_status,
    organizer: row.organisers?.handle, organizerName: row.organisers?.name, organiserId: row.organiser_id, listedAt: row.published_at,
    highlights: [],
    going: null,   // the server only ever gives rounded totals: see withSocial()
  };
}
export async function catalogue({ limit = 500 } = {}) {
  const since = new Date(Date.now() - 864e5).toISOString();
  const rows = await run(c => c.from('events').select(EVENT_COLUMNS).eq('status', 'live').eq('visibility', 'public')
    .eq('review_status', 'approved').gte('starts_at', since).order('starts_at').limit(limit));
  return rows && rows.map(toWebEvent);
}
// Keeps the order of `ids`.
export async function eventsById(ids) {
  if (!isConfigured()) return null;
  if (!ids.length) return [];
  const rows = await run(c => c.from('events').select(EVENT_COLUMNS).in('id', ids));
  const byId = new Map(rows.map(r => [r.id, toWebEvent(r)]));
  return ids.map(id => byId.get(id)).filter(Boolean);
}
// { [id]: { going: null | 5 | 10 ..., availability: 'open'|'few_left'|'full'|'ask_organiser' } }
export async function eventSocial(ids) {
  const rows = await rpc('event_social', { p_event_ids: ids.slice(0, 200) });
  return rows && Object.fromEntries(rows.map(r => [r.event_id, { going: r.going_band, availability: r.availability }]));
}
export const withSocial = (events, social) => events.map(e => ({ ...e, going: social?.[e.id]?.going ?? null, availability: social?.[e.id]?.availability }));

// ---------------------------------------------------------------- filtering and search
// The web app's filter object (filters.js emptyFilters()) as the server's filter object.
export function toServerFilters(f = {}, bounds = null) {
  const out = {};
  const set = (key, v) => { if (v !== undefined && v !== null && v !== '' && v !== 'any' && !(Array.isArray(v) && !v.length)) out[key] = v; };
  set('q', f.q);
  if (/^\d{4}-\d{2}-\d{2}$/.test(f.when || '')) { out.when = 'date'; out.date = f.when; } else set('when', f.when);
  set('times', f.times); set('tags', f.tags); set('days', f.days); set('price', f.price); set('max_price', f.maxPrice);
  set('zone', f.zone); set('neighbourhood', f.hood);
  if (bounds) Object.assign(out, { min_lat: bounds.south, max_lat: bounds.north, min_lng: bounds.west, max_lng: bounds.east });
  return out;
}
const SORT = { soonest: 'soonest', popular: 'trending', trending: 'trending', tonight: 'tonight', relevance: 'relevance', nearest: 'soonest' };

// PRIVACY: the device's location is never sent. "Nearest" is sorted here, in the browser, over one page of
// up to 100 results; the app's promise ("City Atlas does not save or send your location") stays true.
export async function search(filters = {}, { origin = null, bounds = null, limit = 100, offset = 0 } = {}) {
  if (!isConfigured()) return null;
  const f = toServerFilters(filters, bounds);
  const rows = await rpc('search_events', {
    p_q: f.q ?? null, p_when: f.when ?? 'any', p_date: f.date ?? null, p_times: f.times ?? [], p_tags: f.tags ?? [], p_days: f.days ?? [],
    p_price: f.price ?? 'any', p_max_price: f.max_price ?? null, p_zone: f.zone ?? null, p_neighbourhood: f.neighbourhood ?? null,
    p_min_lat: f.min_lat ?? null, p_min_lng: f.min_lng ?? null, p_max_lat: f.max_lat ?? null, p_max_lng: f.max_lng ?? null,
    p_sort: SORT[filters.sort] ?? 'soonest', p_limit: limit, p_offset: offset,
  });
  const events = await eventsById(rows.map(r => r.event_id));
  if (filters.sort === 'nearest' && origin) events.sort((a, b) => distanceKm(origin, a) - distanceKm(origin, b));
  return { total: Number(rows[0]?.total_count ?? 0), events: withSocial(events, await eventSocial(events.map(e => e.id))) };
}
// { [tagId or pillId]: { clusterId, label, kind, core, offered, upcoming, ifAdded, facet } }
export async function filterOptions(filters = {}, bounds = null) {
  const rows = await rpc('filter_options', { p_filters: toServerFilters(filters, bounds) });
  return rows && Object.fromEntries(rows.map(r => [r.tag_id, { clusterId: r.cluster_id, label: r.label, kind: r.kind, core: r.core,
    offered: r.offered, upcoming: r.upcoming_count, ifAdded: r.matching_count, facet: r.facet_count }]));
}
// Adds admin-approved moods to the filter map in memory, so matchTags() and the filter panel know them.
export async function syncTags() {
  const rows = await run(c => c.from('filter_tags').select('id,cluster_id,label,kind,field,match_values,core').order('sort_order'));
  if (!rows) return null;
  let added = 0;
  for (const r of rows) {
    if (getTag(r.id)) continue;
    const tag = { id: r.id, label: r.label, kind: r.kind, field: r.field, values: r.match_values, core: r.core };
    (CLUSTERS.find(c => c.id === r.cluster_id)?.tags ?? NEEDS).push(tag);
    ALL_TAGS.push(tag); added++;
  }
  return added;
}

// ---------------------------------------------------------------- For You
const SECTION = { feed_attended: 'forYou', feed_stretch: 'nudge', feed_others: 'going' };
// Returns recommend.js's shape plus { events, fallback, source }:
//   { hasTaste, forYou:[{id,reason}], nudge:[{id,reason}], going:[{id,going,reason}], fallback:{...} }
// Fallback rows are NOT personal and NOT "popular": show their own reason under a neutral heading.
// Demo mode: pass `local`, the input of rankForYou(), with `events` already narrowed by applyFilters().
export async function forYou(filters = {}, local = null, limit = 8) {
  if (!isConfigured()) {
    return local ? { ...toPageShape(rankForYou({ ...local, limit, filters: { tags: filters.tags } })), source: 'device' } : null;
  }
  const rows = await rpc('for_you_feed', { p_limit: limit, p_filters: toServerFilters(filters) });
  const events = await eventsById(rows.map(r => r.event_id));
  const social = await eventSocial(events.map(e => e.id));
  const out = { hasTaste: false, forYou: [], nudge: [], going: [], fallback: { forYou: [], nudge: [], going: [] }, events: withSocial(events, social), source: 'server' };
  const visible = new Set(events.map(e => e.id));
  for (const r of rows) {
    if (!visible.has(r.event_id)) continue;
    const key = SECTION[r.section];
    const item = { id: r.event_id, reason: r.reason, ...(key === 'going' ? { going: social?.[r.event_id]?.going ?? null } : {}) };
    (r.is_fallback ? out.fallback[key] : out[key]).push(item);
  }
  out.hasTaste = out.forYou.length + out.nudge.length > 0;
  return out;
}
// For click-through rates. Daily totals only; no member id is stored. Quietly does nothing for guests.
export async function recordImpressions(section, count) {
  if (!(await currentUser()) || !count) return null;
  try { return await rpc('record_feed_impressions', { p_section: section, p_count: count }); } catch { return null; }
}
// kind: view | share | click | dismiss. source: feed_attended | feed_stretch | feed_others | search | map | link | other
// Guests are never logged. A failure must never get in the person's way.
export async function logInteraction(eventId, kind, source = 'other') {
  if (!(await currentUser())) return null;
  try { return await rpc('log_interaction', { p_event_id: eventId, p_kind: kind, p_source: source }); } catch { return null; }
}
export const clearMyActivity = () => rpc('clear_my_activity', {});
// Brings hidden suggestions back: one event, or all of them when no id is given.
export async function restoreHidden(eventId = null) {
  const user = await currentUser();
  if (!user) return null;
  return run(c => {
    const q = c.from('interactions').delete().eq('user_id', user.id).eq('kind', 'dismiss');
    return eventId ? q.eq('event_id', eventId) : q;
  });
}

// ---------------------------------------------------------------- preferences (table owned by 001)
const PREFS = { moods: 'moods', categories: 'categories', zones: 'zones', freeOnly: 'free_only', openToNew: 'open_to_new',
  personalised: 'personalised_feed', includeInTotals: 'include_in_aggregates' };
export async function myPreferences() {
  const user = await currentUser();
  if (!user) return null;
  const row = await run(c => c.from('member_preferences').select(Object.values(PREFS).join(',')).eq('user_id', user.id).single());
  return Object.fromEntries(Object.entries(PREFS).map(([web, column]) => [web, row[column]]));
}
export async function savePreferences(patch) {
  const user = await currentUser();
  if (!user) return null;
  const columns = Object.fromEntries(Object.entries(patch).filter(([k]) => PREFS[k]).map(([k, v]) => [PREFS[k], v]));
  if (!Object.keys(columns).length) return true;
  return run(c => c.from('member_preferences').update(columns).eq('user_id', user.id));  // update, not upsert (001)
}

// An invite-only event opened by its link. null for a wrong code.
export async function inviteEvent(eventId, code) {
  const e = await rpc('get_invite_event', { p_event: eventId, p_code: code });
  if (!e || e === true) return null;
  return toWebEvent({ ...e, event_categories: e.categories.map(category => ({ category })), event_moods: e.moods.map(mood => ({ mood })),
    event_audiences: e.audiences.map(audience => ({ audience })) });
}

// ---------------------------------------------------------------- saved events and RSVPs
export async function mySaved() {
  const rows = await run(c => c.from('saved_events').select('event_id').order('created_at', { ascending: false }));
  return rows && rows.map(r => r.event_id);
}
export async function saveEvent(eventId) {
  const user = await currentUser();
  if (!user) return null;
  try { return await run(c => c.from('saved_events').insert({ event_id: eventId, user_id: user.id })); }
  catch (err) { if (err.code === '23505') return true; throw err; }  // already saved
}
export const unsaveEvent = eventId => run(c => c.from('saved_events').delete().eq('event_id', eventId));

// Free events: returns a ticket code. Paid and donation events: ticket_code is null ("I'm going" only).
export async function rsvp(eventId, guests = 1, source = 'other', inviteCode = null) {
  const rows = await rpc('rsvp_to_event', { p_event_id: eventId, p_guests: guests, p_source: source, p_invite_code: inviteCode });
  return rows && rows[0];
}
export const cancelRsvp = eventId => rpc('cancel_rsvp', { p_event_id: eventId });
// In the shape of store.js `rsvps`: { [eventId]: { code, status:'going'|'cancelled'|'used', guests, at } }
export async function myRsvps() {
  const rows = await run(c => c.from('rsvps').select('event_id,status,guests,ticket_code,created_at'));
  return rows && Object.fromEntries(rows.map(r => [r.event_id,
    { code: r.ticket_code, status: r.status === 'attended' ? 'used' : r.status, guests: r.guests, at: Date.parse(r.created_at) }]));
}

// ---------------------------------------------------------------- door and organiser figures
// result: checked_in | already_checked_in | cancelled | invalid | not_open
export const checkIn = (eventId, code) => rpc('check_in_ticket', { p_event_id: eventId, p_code: code });
export const guestList = eventId => rpc('event_guest_list', { p_event_id: eventId });
export const organiserOverview = (organiserId, days = 30) => rpc('organiser_overview', { p_organiser_id: organiserId, p_days: days });
export const organiserEventStats = organiserId => rpc('organiser_event_stats', { p_organiser_id: organiserId });
export const organiserTimeseries = (organiserId, weeks = 8) => rpc('organiser_timeseries', { p_organiser_id: organiserId, p_weeks: weeks });
export const organiserSources = (organiserId, days = 30) => rpc('organiser_discovery_sources', { p_organiser_id: organiserId, p_days: days });
export const organiserAudience = (organiserId, days = 90) => rpc('organiser_audience', { p_organiser_id: organiserId, p_days: days });
