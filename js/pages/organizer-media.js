// Photos in the demo: read on this device, redrawn on a canvas (which also drops the camera and
// location data inside the file), shrunk until they fit a size limit, and kept in this browser.
// The real app uploads to the private "organiser-media" bucket described in 002_organisers.sql.
import { html, useState } from '../lib.js';
import { getState } from '../store.js';
import { Field } from '../ui.js';

const MAX_INPUT_BYTES = 15 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const GALLERY_MAX = 8;
export const PHOTO_BUDGET = 2_600_000; // characters of data URL across all organiser photos
export const SIZES = {
  avatar: { maxSide: 400, maxBytes: 50_000 },
  cover: { maxSide: 1600, maxBytes: 240_000 },
  gallery: { maxSide: 1200, maxBytes: 160_000 },
  event: { maxSide: 1200, maxBytes: 180_000 },
};

const loadImage = file => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That image couldn’t be read. Try another photo.')); };
  img.src = url;
});

export async function shrinkPhoto(file, { maxSide, maxBytes }) {
  if (!TYPES.includes(file.type)) throw new Error('Use a JPEG, PNG or WebP photo.');
  if (file.size > MAX_INPUT_BYTES) throw new Error('That file is over 15 MB. Choose a smaller one.');
  const img = await loadImage(file);
  const width = img.naturalWidth || 1, height = img.naturalHeight || 1;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  // Lower the quality first, then the size, until it fits.
  for (let side = Math.min(maxSide, Math.max(width, height)); side >= 160; side = Math.floor(side * 0.8)) {
    const k = side / Math.max(width, height);
    canvas.width = Math.max(1, Math.round(width * k));
    canvas.height = Math.max(1, Math.round(height * k));
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.82, 0.7, 0.58]) {
      const src = canvas.toDataURL('image/jpeg', quality);
      if (src.length * 0.75 <= maxBytes) return { src, width: canvas.width, height: canvas.height };
    }
  }
  throw new Error('That photo couldn’t be made small enough. Try another one.');
}

export function photoChars(state = getState()) {
  const org = state.organizer || {};
  return [org.avatar, org.cover, ...(org.gallery || [])].reduce((n, p) => n + (p?.src?.length || 0), 0)
    + (state.created || []).reduce((n, e) => n + (e.image?.length || 0), 0);
}

// The shared store ignores a failed save, so check there is room BEFORE keeping a photo.
export function roomFor(src) {
  if (photoChars() + src.length > PHOTO_BUDGET) return 'This demo’s photo space is full. Remove a photo first.';
  try {
    localStorage.setItem('cityatlas.demo.probe', src + 'x'.repeat(20_000));
    localStorage.removeItem('cityatlas.demo.probe');
    return '';
  } catch {
    return 'This browser has no room left to keep that photo.';
  }
}

export function PhotoPicker({ label, size, onPhoto, disabled = false, hint }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pick = async ev => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const photo = await shrinkPhoto(file, SIZES[size]);
      const full = roomFor(photo.src);
      if (full) setError(full);
      else onPhoto(photo);
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };
  return html`<div>
    <${Field} label=${label} hint=${hint} error=${error}>
      <input type="file" accept="image/jpeg,image/png,image/webp" disabled=${disabled || busy} onChange=${pick}/>
    <//>
    ${busy && html`<p class="muted" role="status">Making the photo smaller…</p>`}
  </div>`;
}
