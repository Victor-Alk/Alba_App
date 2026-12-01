import { isoDate } from './data.js';
export const parseDate = iso => { const [y,m,d] = iso.split('-').map(Number); return new Date(y,m-1,d); };
export function dayLabel(iso) {
  const t = new Date(); const tm = new Date(); tm.setDate(t.getDate()+1);
  if (iso === isoDate(t)) return 'Today';
  if (iso === isoDate(tm)) return 'Tomorrow';
  return parseDate(iso).toLocaleDateString('en-GB', { weekday:'short', day:'numeric', month:'short' });
}
export function timeLabel(t) { const [h,m] = t.split(':').map(Number); return `${h%12||12}${m?':'+String(m).padStart(2,'0'):''}${h<12?'am':'pm'}`; }
export const priceLabel = e => e.priceType === 'donation' ? 'Donation' : e.price ? `KES ${e.price.toLocaleString('en-KE')}` : 'Free';
export const timeOfDay = t => { const h = +t.slice(0,2); return h < 5 ? 'late' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 21 ? 'evening' : 'late'; };
export function greeting(d=new Date()) {
  const h = d.getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
export function momentLabel(d=new Date()) {
  const h = d.getHours(); return `${d.toLocaleDateString('en-GB',{weekday:'long'})} ${h<12?'morning':h<17?'afternoon':'evening'}`;
}
