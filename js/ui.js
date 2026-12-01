// Shared components. Every page builds from these so the design stays consistent.
import { html, useState, useEffect, useRef } from './lib.js';
import { useStore, toggleSaved } from './store.js';
import { dayLabel, timeLabel, priceLabel } from './format.js';
import { isoDate } from './data.js';
import { artFor } from './art.js';
import { go, back } from './router.js';
import './daypart.js'; // sets the time-of-day theme as soon as the app loads

// The demo disclosure in one line, with the full wording one tap away.
export function DemoNote() {
  return html`<details class="demo-note"><summary><b>Demo:</b> made-up events, unchecked places. <span>More</span></summary>
    <p>Demo preview. Events, hosts and tickets are made up. Places are real, from unchecked desk research. Anything you enter stays in this browser.</p></details>`;
}

const P = {
  map:'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Zm0 0v14m6-12v14',
  sparkles:'M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8L11 3Zm7 11 .9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9L18 14Z',
  calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm-2 5h18M8 3v4m8-4v4',
  user:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 9c0-4 4-6 8-6s8 2 8 6',
  users:'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-7 9c0-3.500 3.500-5.500 7-5.500s7 2 7 5.500M16 4.500a3.500 3.500 0 0 1 0 6.500m2 3.700c2.400.700 4 2.500 4 5.300',
  search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 5 5',
  sliders:'M4 7h10m4 0h2M4 17h2m4 0h10M16 5v4M8 15v4M4 12h16',
  heart:'M12 20s-8-4.600-8-11a4.500 4.500 0 0 1 8-2.800A4.500 4.500 0 0 1 20 9c0 6.400-8 11-8 11Z',
  pin:'M12 21s7-6 7-11.500a7 7 0 1 0-14 0C5 15 12 21 12 21Zm0-9a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z',
  clock:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-14v5l3 2',
  ticket:'M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V8Zm11-2v12',
  bell:'M6 10a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7Zm4 10a2 2 0 0 0 4 0',
  back:'M19 12H5m6-7-7 7 7 7', right:'M9 5l7 7-7 7', left:'M15 5l-7 7 7 7', close:'M6 6l12 12M18 6 6 18',
  check:'M5 12.500 10 17l9-10', plus:'M12 5v14M5 12h14', minus:'M5 12h14',
  flame:'M12 3c1 4 6 5 6 11a6 6 0 0 1-12 0c0-3 2-4 2-6 2 1 3 2 3 4 2-2 2-5 1-9Z',
  leaf:'M5 19C4 10 10 4 20 4c0 10-6 16-15 15Zm0 0 8-8',
  compass:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm3.500-12.500-2 5-5 2 2-5 5-2Z',
  music:'M9 18V6l11-2v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm11-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  glass:'M5 4h14l-7 8-7-8Zm7 8v8m-4 0h8', food:'M6 3v7a2 2 0 0 0 4 0V3M8 12v9M17 3c-2 2-3 5-3 9h3m0-9v18',
  palette:'M12 21a9 9 0 1 1 9-9c0 3-3 3-5 3h-2c-2 0-1 2-1 3s0 3-1 3ZM7.500 11h.01M10 7.500h.01M15 7.500h.01',
  mic:'M12 15a3.500 3.500 0 0 0 3.500-3.500v-5a3.500 3.500 0 0 0-7 0v5A3.500 3.500 0 0 0 12 15Zm-6.500-4a6.500 6.500 0 0 0 13 0M12 18v3',
  sun:'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0-14v2m0 16v2M2 12h2m16 0h2M5 5l1.500 1.500m11 11L19 19M19 5l-1.500 1.500m-11 11L5 19',
  moon:'M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500Z',
  coffee:'M4 9h12v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9Zm12 1h2a3 3 0 0 1 0 6h-2M8 3v3m4-3v3',
  chart:'M4 20V10m6 10V4m6 16v-7m4 7H3', home:'M4 11 12 4l8 7v9h-5v-6H9v6H4v-9Z',
  settings:'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0-12v3m0 12v3M3 12h3m12 0h3M5.600 5.600l2.100 2.100m8.600 8.600 2.100 2.100m0-12.800-2.100 2.100m-8.600 8.600-2.100 2.100',
  scan:'M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4m0-4h16', edit:'M4 20h4L20 8l-4-4L4 16v4Zm10-14 4 4',
  trash:'M4 7h16M10 7V4h4v3m-8 0 1 14h10l1-14', share:'M12 15V3m-5 5 5-5 5 5M5 13v7h14v-7',
  download:'M12 3v12m-5-5 5 5 5-5M5 21h14', eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  shield:'M12 3 4 6v6c0 5 4 8 8 9 4-1 8-4 8-9V6l-8-3Z', logout:'M14 4H5v16h9m-4-8h11m-4-4 4 4-4 4',
  external:'M14 4h6v6m0-6-9 9M19 14v6H4V5h6',
  locate:'M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12Zm0-16v4m0 12v4M2 12h4m12 0h4', navigate:'M21 3 3 10.500l7.500 3 3 7.500L21 3Z',
  expand:'M14 4h6v6m0-6-7 7M10 20H4v-6m0 6 7-7', shrink:'M20 10h-6V4m0 6 7-7M4 14h6v6m0-6-7 7', info:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-10v6m0-9.500h.01',
};
export function Icon({ name, size=20, fill=false, cls='' }) {
  return html`<svg class=${'icon '+cls} width=${size} height=${size} viewBox="0 0 24 24" fill=${fill?'currentColor':'none'} stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${P[name]||P.sparkles}/></svg>`;
}

let pushToast = () => {};
// toast('Saved') or toast('Hidden', { label:'Undo', onClick }) for a reversible action.
export const toast = (msg, action) => pushToast(msg, action);
export function Toaster() {
  const [item, set] = useState(null);
  useEffect(() => { let t; pushToast = (msg, action) => { set({ msg, action }); clearTimeout(t); t = setTimeout(() => set(null), action ? 8000 : 3200); }; }, []);
  return html`<div class="toast-wrap" role="status" aria-live="polite">${item && html`<div class="toast">${item.msg}
    ${item.action && html`<button type="button" class="toast-action" onClick=${() => { item.action.onClick(); set(null); }}>${item.action.label}</button>`}</div>`}</div>`;
}

export function useMedia(query) {
  const [on, set] = useState(() => matchMedia(query).matches);
  useEffect(() => { const m = matchMedia(query), f = () => set(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, [query]);
  return on;
}
export const smooth = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

// When it is, in the words you would use. States facts only: no countdowns.
export function whenLabel(e, now = new Date()) {
  const today = isoDate(now), time = timeLabel(e.time);
  if (e.date === today) {
    const [h, m] = e.time.split(':').map(Number);
    if (h * 60 + m < now.getHours() * 60 + now.getMinutes()) return `Today · started ${time}`;
    return `${h >= 17 ? 'Tonight' : 'Today'} · ${time}`;
  }
  if (e.date < today) return `Past · ${dayLabel(e.date)}`;
  return `${dayLabel(e.date)} · ${time}`;
}
export const directionsUrl = e => `https://www.google.com/maps/dir/?api=1&destination=${e.lat},${e.lng}`;

export function HeartButton({ id, cls='' }) {
  const s = useStore(); const on = s.saved.includes(id);
  return html`<button type="button" class=${`heart ${on?'on':''} ${cls}`} aria-pressed=${on} aria-label=${on?'Remove from saved':'Save this event'}
    onClick=${ev => { ev.preventDefault(); ev.stopPropagation(); const now = toggleSaved(id); toast(now ? (s.user ? 'Saved to My Events' : 'Saved on this device. Sign in to keep it.') : 'Removed from saved'); }}>
    <${Icon} name="heart" fill=${on} size=${18}/></button>`;
}

export const eventImage = e => e.image || artFor(e);

// variant: 'tall' (grid/rail card) | 'row' (list row)
// Optional: distance (text), reason (why it is suggested), note (a labelled fact), onDismiss ("Not for me").
export function EventCard({ event:e, variant='tall', active=false, onHover, distance, reason, note, onDismiss }) {
  return html`<article class=${`card card-${variant} ${active?'is-active':''}`} onMouseEnter=${onHover} onfocusin=${onHover}>
    <a class="card-link" href=${'#/event/'+e.id} aria-label=${`${e.title}, ${whenLabel(e)}, ${e.neighbourhood}, ${priceLabel(e)}`}></a>
    <div class="card-media">
      <img src=${eventImage(e)} alt="" loading="lazy"/>
      <div class="card-tags">${e.categories.slice(0,2).map(c => html`<span class="tag">${c}</span>`)}</div>
      <${HeartButton} id=${e.id} cls="card-heart"/>
    </div>
    <div class="card-body">
      <p class="card-when">${whenLabel(e)}</p>
      <h3 class="card-title">${e.title}</h3>
      <p class="card-hook">${e.hook}</p>
      <p class="card-meta"><span>${e.neighbourhood}${distance ? ' · ' + distance : ''}</span><strong>${priceLabel(e)}</strong></p>
      ${note && html`<p class="card-note"><${Icon} name="users" size=${14}/>${note}</p>`}
      ${reason && html`<p class="card-why"><b>Why this</b> ${reason}</p>`}
      ${onDismiss && html`<button type="button" class="card-dismiss" aria-label=${`Not for me: hide ${e.title}`} onClick=${() => onDismiss(e)}>Not for me</button>`}
    </div>
  </article>`;
}

// A sideways row. Touch devices swipe; pointer users also get arrow buttons when there is more to see.
export function RailTrack({ children, label }) {
  const el = useRef(null);
  const [edge, setEdge] = useState({ left:false, right:false });
  const measure = () => {
    const t = el.current; if (!t) return;
    const next = { left:t.scrollLeft > 8, right:t.scrollLeft + t.clientWidth < t.scrollWidth - 8 };
    setEdge(p => p.left === next.left && p.right === next.right ? p : next);
  };
  useEffect(() => { const ro = new ResizeObserver(measure); ro.observe(el.current); return () => ro.disconnect(); }, []);
  useEffect(measure);
  const move = dir => el.current.scrollBy({ left:dir * el.current.clientWidth * .8, behavior:smooth() });
  return html`<div class="rail-wrap">
    <div class="rail-track" ref=${el} onScroll=${measure}>${children}</div>
    ${edge.left && html`<button type="button" class="rail-arrow prev" aria-label=${'Scroll back: ' + label} onClick=${() => move(-1)}><${Icon} name="left"/></button>`}
    ${edge.right && html`<button type="button" class="rail-arrow next" aria-label=${'Scroll for more: ' + label} onClick=${() => move(1)}><${Icon} name="right"/></button>`}
  </div>`;
}

// cardProps(event) can add distance, reason, note or onDismiss to each card.
export function Rail({ title, sub, events, more, onMore, badge, cardProps }) {
  if (!events.length) return null;
  return html`<section class="rail">
    <header class="section-head"><div><h2>${title}${badge && html` <span class="badge badge-sample">${badge}</span>`}</h2>${sub && html`<p>${sub}</p>`}</div>${more && html`<a class="link-more" href=${more} onClick=${onMore} aria-label=${'See all: ' + title}>See all <${Icon} name="right" size=${14}/></a>`}</header>
    <${RailTrack} label=${title}>${events.map(e => html`<${EventCard} key=${e.id} event=${e} ...${cardProps ? cardProps(e) : {}}/>`)}<//>
  </section>`;
}

export function Chip({ on, onClick, icon, children }) {
  return html`<button type="button" class=${`chip ${on?'on':''}`} aria-pressed=${!!on} onClick=${onClick}>${icon && html`<${Icon} name=${icon} size=${15}/>`}${children}</button>`;
}

export function Sheet({ title, onClose, children, footer }) {
  const box = useRef(null), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement;
    box.current.focus();
    const f = e => {
      if (e.key === 'Escape') return close.current();
      if (e.key !== 'Tab') return;
      const items = [...box.current.querySelectorAll('a[href],button:not([disabled]),input,select,textarea')];
      if (!items.length) return;
      const first = items[0], last = items[items.length-1], at = document.activeElement;
      if (!box.current.contains(at) || (e.shiftKey && (at === first || at === box.current))) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    };
    addEventListener('keydown', f); document.body.classList.add('no-scroll');
    return () => { removeEventListener('keydown', f); document.body.classList.remove('no-scroll'); if (opener?.isConnected) opener.focus(); };
  }, []);
  return html`<div class="sheet-backdrop" onClick=${e => e.target === e.currentTarget && onClose()}>
    <div class="sheet" ref=${box} tabindex="-1" role="dialog" aria-modal="true" aria-label=${title}>
      <header class="sheet-head"><h2>${title}</h2><button type="button" class="icon-btn" aria-label="Close" onClick=${onClose}><${Icon} name="close"/></button></header>
      <div class="sheet-body">${children}</div>
      ${footer && html`<footer class="sheet-foot">${footer}</footer>`}
    </div></div>`;
}

export function EmptyState({ icon='compass', title, text, action, href, onClick }) {
  return html`<div class="empty"><div class="empty-icon"><${Icon} name=${icon} size=${30}/></div><h3>${title}</h3>${text && html`<p>${text}</p>`}
    ${action && (href ? html`<a class="btn btn-primary" href=${href}>${action}</a>` : html`<button type="button" class="btn btn-primary" onClick=${onClick}>${action}</button>`)}</div>`;
}

export function PageHeader({ title, sub, backTo, children }) {
  return html`<header class="page-head">
    ${backTo && html`<button type="button" class="back-link" onClick=${() => back(backTo)}><${Icon} name="back" size=${16}/> Back</button>`}
    <div class="page-head-row"><div><h1>${title}</h1>${sub && html`<p>${sub}</p>`}</div>${children && html`<div class="page-actions">${children}</div>`}</div>
  </header>`;
}

export function Toggle({ label, hint, checked, onChange }) {
  return html`<label class="toggle-row"><span><b>${label}</b>${hint && html`<small>${hint}</small>`}</span><input type="checkbox" class="switch" checked=${checked} onChange=${e => onChange(e.target.checked)}/></label>`;
}
export function Field({ label, hint, error, children }) {
  return html`<label class="field"><span class="field-label">${label}</span>${children}${hint && html`<small class="field-hint">${hint}</small>`}${error && html`<small class="field-error" role="alert">${error}</small>`}</label>`;
}
export function Stat({ label, value, note, icon }) {
  return html`<div class="stat">${icon && html`<${Icon} name=${icon} size=${18}/>`}<span class="stat-label">${label}</span><strong class="stat-value">${value}</strong>${note && html`<small>${note}</small>`}</div>`;
}
export function Bars({ data }) { // [{label, value}]
  const max = Math.max(1, ...data.map(d => d.value));
  return html`<div class="bars">${data.map(d => html`<div class="bar-col"><span class="bar-val">${d.value}</span><div class="bar-track"><i style=${`height:${(d.value/max)*100}%`}></i></div><span class="bar-label">${d.label}</span></div>`)}</div>`;
}
export function Meter({ label, value }) { // percent
  return html`<div class="meter"><div><span>${label}</span><b>${value}%</b></div><div class="meter-track"><i style=${`width:${value}%`}></i></div></div>`;
}
