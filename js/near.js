// "Where am I measuring from?" Either the browser's location (asked only when the person taps for it)
// or a neighbourhood they choose. Held in memory only: never saved and never sent anywhere.
import { useState, useEffect } from './lib.js';
import { NEIGHBOURHOODS } from './data.js';
import { distanceKm } from './filters.js';

const CITY = { lat:-1.2864, lng:36.8172 };
const FAR_KM = 80;

let state = { status:'idle', origin:null, source:null, label:null };
const subs = new Set();
const set = next => { state = next; subs.forEach(f => f(state)); return state; };

export function useNear() {
  const [s, setLocal] = useState(state);
  useEffect(() => { subs.add(setLocal); setLocal(state); return () => subs.delete(setLocal); }, []);
  return s;
}

const off = status => set({ status, origin:null, source:null, label:null });

export function locate() {
  if (!navigator.geolocation) return Promise.resolve(off('unavailable'));
  set({ ...state, status:'asking' });
  return new Promise(resolve => navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      const here = { lat:coords.latitude, lng:coords.longitude };
      resolve(distanceKm(here, CITY) > FAR_KM ? off('far') : set({ status:'on', origin:here, source:'device', label:'you' }));
    },
    err => resolve(off(err.code === 1 ? 'denied' : 'unavailable')),
    { enableHighAccuracy:false, timeout:10000, maximumAge:300000 },
  ));
}

export function measureFrom(hood) {
  const n = NEIGHBOURHOODS[hood];
  if (n) set({ status:'on', origin:{ lat:n.lat, lng:n.lng }, source:'hood', label:hood });
}
export const forgetLocation = () => off('idle');

export const NEAR_MESSAGES = {
  denied:'Location is switched off for this page. Choose a neighbourhood to measure from.',
  unavailable:'Your location is not available right now. Choose a neighbourhood to measure from.',
  far:'You seem to be outside Nairobi. Choose a neighbourhood to measure from.',
};

// Sample event pins are approximate, so distances are rounded and marked "~".
export function distanceLabel(origin, e) {
  if (!origin) return null;
  const km = distanceKm(origin, e);
  return km < 1 ? 'under 1 km' : `~${km < 10 ? Math.round(km * 2) / 2 : Math.round(km)} km`;
}
