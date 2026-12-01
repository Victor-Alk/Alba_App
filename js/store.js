// App state, saved in this browser only (localStorage). Nothing is sent anywhere.
import { useState, useEffect } from './lib.js';
import { SAMPLE_EVENTS, ORGANIZERS, isoDate } from './data.js';

const KEY = 'cityatlas.demo.v1';
const initial = () => ({
  user: null,                 // {name, city, bio}
  saved: [],                  // event ids
  savedPlaces: [],            // place ids
  rsvps: {},                  // id -> {code, status:'going'|'cancelled'|'used', guests, at}
  prefs: { moods: [], categories: [], freeOnly: false, openToNew: true },
  settings: { inApp:true, rsvpEmails:true, eventUpdates:true, digest:false, profileVisible:true },
  notifications: [ {id:'welcome', title:'Welcome to City Atlas', text:'Tap the heart on anything that catches your eye.', read:false, at:Date.now()} ],
  organizer: null,            // {status:'pending'|'approved'|'rejected'|'suspended', handle, name, bio, type, instagram, x, website, city, reason}
  created: [],                // events made in this browser
  checkins: {},               // eventId -> [guest names]
});

let state = load();
const subs = new Set();
function load() {
  try { return { ...initial(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return initial(); }
}
export function setState(patch) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
  subs.forEach(f => f(state));
}
export const getState = () => state;
export function useStore() {
  const [s, set] = useState(state);
  useEffect(() => { subs.add(set); set(state); return () => subs.delete(set); }, []);
  return s;
}

// ---- selectors
export const allEvents = (s=state) => [...SAMPLE_EVENTS, ...s.created];
// Only reviewed events are public. Events without a review status are the built-in samples.
export const isApproved = e => !e.reviewStatus || e.reviewStatus === 'approved';
export const publicEvents = (s=state) => allEvents(s).filter(e => e.status === 'live' && e.visibility === 'public' && isApproved(e));
export const upcoming = list => list.filter(e => e.date >= isoDate(new Date())).sort((a,b) => (a.date+a.time).localeCompare(b.date+b.time));
export const getEvent = (id, s=state) => allEvents(s).find(e => e.id === id);
export const getOrganizer = (handle, s=state) =>
  (s.organizer && s.organizer.handle === handle) ? { type:'Individual', since:new Date().getFullYear(), ...s.organizer } : ORGANIZERS.find(o => o.handle === handle);

// ---- actions
export function notify(title, text) {
  setState(s => ({ notifications: [{ id:'n'+Date.now()+Math.random().toString(36).slice(2,6), title, text, read:false, at:Date.now() }, ...s.notifications] }));
}
export function toggleSaved(id) {
  const on = !state.saved.includes(id);
  setState({ saved: on ? [...state.saved, id] : state.saved.filter(x => x !== id) });
  return on;
}
export function ticketCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return 'CA-' + Array.from(crypto.getRandomValues(new Uint8Array(8)), b => A[b % A.length]).join('');
}
export function rsvp(id, guests=1) {
  const code = ticketCode();
  setState(s => ({ rsvps: { ...s.rsvps, [id]: { code, status:'going', guests, at:Date.now() } } }));
  const e = getEvent(id);
  notify("You're on the list", `Your spot for ${e.title} is saved.`);
  return code;
}
export function cancelRsvp(id) {
  setState(s => ({ rsvps: { ...s.rsvps, [id]: { ...s.rsvps[id], status:'cancelled' } } }));
}
export function upsertEvent(e) {
  setState(s => ({ created: s.created.some(x => x.id === e.id) ? s.created.map(x => x.id === e.id ? e : x) : [e, ...s.created] }));
}
export function deleteEvent(id) { setState(s => ({ created: s.created.filter(x => x.id !== id) })); }
export function resetDemo() { localStorage.removeItem(KEY); state = initial(); subs.forEach(f => f(state)); }
