// Becoming an organiser, and "Profile & Settings" (MVP "SubScreen 5"): public profile, photos,
// linked place, account and billing, and permissions. No password, payment, ID or phone fields.
import { html, useState } from '../lib.js';
import { useStore, setState, notify } from '../store.js';
import { NEIGHBOURHOODS } from '../data.js';
import { Chip, Field, Toggle, PageHeader, toast } from '../ui.js';
import { ORG_TYPES, validateApplication, validateProfile, cleanSocial, safeWebsite } from './organizer-core.js';
import { OrgShell, setOrg, newId } from './organizer-shared.js';
import { PhotoPicker, GALLERY_MAX, PHOTO_BUDGET, photoChars } from './organizer-media.js';

const TypePicker = ({ value, onPick }) => html`<fieldset>
  <legend class="field-label">Organiser type</legend>
  <div class="chip-row wrap">${ORG_TYPES.map(t => html`<${Chip} key=${t} on=${value === t} onClick=${() => onPick(t)}>${t}<//>`)}</div>
</fieldset>`;

// Apply, or re-apply after a rejection. The handle is fixed on re-apply because events belong to it.
export function ApplyPage() {
  const s = useStore();
  const org = s.organizer;
  const reapply = !!org && org.status === 'rejected';
  const [f, setF] = useState(() => ({
    name: reapply ? org.name : '',
    handle: reapply ? org.handle : '',
    type: reapply ? org.type : 'Individual',
    bio: reapply ? org.bio || '' : '',
    city: reapply ? org.city || 'Nairobi' : 'Nairobi',
    hosting: reapply ? org.hosting || '' : '',
  }));
  const [errs, setErrs] = useState({});
  const set = patch => setF(p => ({ ...p, ...patch }));

  if (org && !reapply) {
    return html`<div class="page">
      <${PageHeader} title="You’re set up as an organiser" sub="Manage everything from your organiser dashboard."/>
      <div class="form-actions"><a class="btn btn-primary" href="#/organizer">Go to your dashboard</a></div>
    </div>`;
  }

  const submit = () => {
    const problems = validateApplication(f, { reapply });
    setErrs(problems);
    if (Object.keys(problems).length) return;
    const handle = reapply ? org.handle : f.handle.trim().toLowerCase();
    setState(st => ({
      organizer: {
        instagram: '', x: '', website: '', since: new Date().getFullYear(),
        ...(st.organizer || {}), // keeps photos, place and settings when re-applying
        status: 'pending', handle, name: f.name.trim(), type: f.type, bio: f.bio.trim(),
        city: f.city.trim(), hosting: f.hosting.trim(), reason: '',
      },
    }));
    notify('Application received', 'Every organiser is checked before publishing. In this demo, that happens at #/admin.');
    toast(reapply ? 'Application sent again' : 'Application sent');
  };

  return html`<div class="page page-apply">
    <${PageHeader} title=${reapply ? 'Update and re-apply' : 'Become an organiser'} sub="For one person or a whole organisation. You keep your member side: same account, one extra section."/>
    ${reapply && html`<div class="notice" role="status"><b>Application not approved</b><p>${org.reason ? 'Reason: ' + org.reason : 'No reason was given.'}</p></div>`}
    <div class="form">
      <${TypePicker} value=${f.type} onPick=${type => set({ type })}/>
      <${Field} label="Organiser name" hint="The name people see on your events." error=${errs.name}>
        <input class="input" maxlength="60" value=${f.name} onInput=${e => set({ name: e.target.value })}/>
      <//>
      <${Field} label="Handle" hint=${reapply ? 'Fixed, because your events use it.' : 'Lowercase letters, numbers and hyphens. Example: my-studio'} error=${errs.handle}>
        <input class="input" maxlength="30" value=${f.handle} disabled=${reapply} placeholder="your-handle" onInput=${e => set({ handle: e.target.value })}/>
      <//>
      <${Field} label="Bio (public, optional)" hint=${`One or two lines about you. ${f.bio.length}/300`} error=${errs.bio}>
        <textarea class="input" rows="3" maxlength="300" value=${f.bio} onInput=${e => set({ bio: e.target.value })}></textarea>
      <//>
      <${Field} label="City" error=${errs.city}>
        <input class="input" maxlength="40" value=${f.city} onInput=${e => set({ city: e.target.value })}/>
      <//>
      <${Field} label="What you host (only the review team sees this)" hint="At least 20 characters." error=${errs.hosting}>
        <textarea class="input" rows="4" maxlength="500" value=${f.hosting} onInput=${e => set({ hosting: e.target.value })}></textarea>
      <//>
      <p class="notice">Demo only. Don’t add phone numbers, email addresses, ID numbers, bank details or passwords.</p>
      <div class="form-actions"><button type="button" class="btn btn-primary btn-block" onClick=${submit}>${reapply ? 'Update and re-apply' : 'Send application'}</button></div>
    </div>
  </div>`;
}

function ProfilePanel({ org }) {
  const [f, setF] = useState(() => ({
    name: org.name, bio: org.bio || '', type: org.type || 'Individual', city: org.city || 'Nairobi',
    instagram: org.instagram || '', x: org.x || '', website: org.website || '',
  }));
  const [errs, setErrs] = useState({});
  const set = patch => setF(p => ({ ...p, ...patch }));
  const save = () => {
    const problems = validateProfile(f);
    setErrs(problems);
    if (Object.keys(problems).length) return;
    setOrg({
      name: f.name.trim(), bio: f.bio.trim(), type: f.type, city: f.city.trim(),
      instagram: cleanSocial(f.instagram), x: cleanSocial(f.x), website: safeWebsite(f.website),
    });
    toast('Profile saved');
  };
  return html`<section class="panel">
    <h2>Organiser profile</h2>
    <div class="form">
      <${Field} label="Organiser name" error=${errs.name}><input class="input" maxlength="60" value=${f.name} onInput=${e => set({ name: e.target.value })}/><//>
      <${TypePicker} value=${f.type} onPick=${type => set({ type })}/>
      <${Field} label="Bio" hint=${`${f.bio.length}/300`} error=${errs.bio}><textarea class="input" rows="3" maxlength="300" value=${f.bio} onInput=${e => set({ bio: e.target.value })}></textarea><//>
      <${Field} label="City" error=${errs.city}><input class="input" maxlength="40" value=${f.city} onInput=${e => set({ city: e.target.value })}/><//>
      <${Field} label="Instagram handle" hint="Shown as text on your page." error=${errs.instagram}><input class="input" maxlength="31" value=${f.instagram} onInput=${e => set({ instagram: e.target.value })}/><//>
      <${Field} label="X handle" hint="Shown as text on your page." error=${errs.x}><input class="input" maxlength="31" value=${f.x} onInput=${e => set({ x: e.target.value })}/><//>
      <${Field} label="Website (optional)" hint="Starts with https:// or http://" error=${errs.website}><input class="input" type="url" maxlength="200" value=${f.website} onInput=${e => set({ website: e.target.value })}/><//>
      <div class="form-actions"><button type="button" class="btn btn-primary" onClick=${save}>Save profile</button></div>
      <p class="muted">Handle: @${org.handle}. Handles can’t be changed. In the real app, a name change after verification is logged for the review team.</p>
    </div>
  </section>`;
}

function PhotosPanel({ org }) {
  const s = useStore();
  const gallery = org.gallery || [];
  const used = Math.min(100, Math.round((photoChars(s) / PHOTO_BUDGET) * 100));
  const describe = (id, alt) => setOrg({ gallery: gallery.map(p => p.id === id ? { ...p, alt } : p) });
  return html`<section class="panel">
    <h2>Your page photos</h2>
    <p>Real photos of your place and your events. No stock images. Only use photos you have the right to share, and ask people before showing their faces.</p>
    <p class="muted">Demo: photos are made smaller, stripped of camera and location data, and kept only in this browser. Photo space used: ${used}%.</p>

    <h3>Cover</h3>
    ${org.cover && html`<div class="photo-preview"><img src=${org.cover.src} alt=${org.cover.alt || 'Your cover photo'}/>
      <button type="button" class="link-btn" onClick=${() => setOrg({ cover: null })}>Remove cover</button></div>
      <${Field} label="Describe the cover" hint="Read aloud to people who can’t see it."><input class="input" maxlength="160" value=${org.cover.alt || ''} onInput=${e => setOrg({ cover: { ...org.cover, alt: e.target.value } })}/><//>`}
    <${PhotoPicker} label=${org.cover ? 'Replace the cover' : 'Add a cover photo'} size="cover" onPhoto=${p => setOrg({ cover: { src: p.src, alt: org.cover?.alt || '' } })}/>

    <h3>Profile picture</h3>
    ${org.avatar && html`<div class="profile-head"><span class="avatar avatar-lg"><img src=${org.avatar.src} alt="Your profile picture"/></span>
      <button type="button" class="link-btn" onClick=${() => setOrg({ avatar: null })}>Remove picture</button></div>`}
    <${PhotoPicker} label=${org.avatar ? 'Replace the picture' : 'Add a profile picture or logo'} size="avatar" onPhoto=${p => setOrg({ avatar: { src: p.src } })}/>

    <h3>Gallery (${gallery.length} of ${GALLERY_MAX})</h3>
    ${gallery.length > 0 && html`<div class="card-grid compact">${gallery.map((p, i) => html`<div class="photo-preview" key=${p.id}>
      <img src=${p.src} alt=${p.alt || `Gallery photo ${i + 1}`}/>
      <${Field} label=${`Describe photo ${i + 1}`}><input class="input" maxlength="160" value=${p.alt || ''} onInput=${e => describe(p.id, e.target.value)}/><//>
      <button type="button" class="link-btn" aria-label=${`Remove gallery photo ${i + 1}`} onClick=${() => setOrg({ gallery: gallery.filter(x => x.id !== p.id) })}>Remove</button>
    </div>`)}</div>`}
    ${gallery.length < GALLERY_MAX
      ? html`<${PhotoPicker} label="Add a gallery photo" size="gallery" onPhoto=${p => setOrg({ gallery: [...gallery, { id: newId('photo'), src: p.src, alt: '' }] })}/>`
      : html`<p class="muted">The gallery is full. Remove a photo to add another.</p>`}
  </section>`;
}

const PLACE_STATUS = { pending: ['Waiting for an admin', 'badge-draft'], approved: ['Linked', 'badge-live'], declined: ['Not approved', 'badge-warn'] };

function PlacePanel({ org }) {
  const place = org.place;
  const [name, setName] = useState('');
  const [hood, setHood] = useState('');
  const [error, setError] = useState('');
  const claim = () => {
    if (!name.trim()) { setError('Name the place.'); return; }
    if (!NEIGHBOURHOODS[hood]) { setError('Choose its neighbourhood.'); return; }
    setOrg({ place: { name: name.trim(), neighbourhood: hood, status: 'pending', at: Date.now() } });
    toast('Claim sent. An admin checks it before it shows on your page.');
  };
  return html`<section class="panel">
    <h2>Your place</h2>
    <p>If you run a venue, claim it. An admin checks that it’s yours before it appears on your page.</p>
    ${place
      ? html`<p><b>${place.name}</b>, ${place.neighbourhood} <span class=${'badge ' + (PLACE_STATUS[place.status] || PLACE_STATUS.pending)[1]}>${(PLACE_STATUS[place.status] || PLACE_STATUS.pending)[0]}</span></p>
        ${place.status === 'pending' && html`<p class="muted">In this demo, decide it at <a href="#/admin">#/admin</a> (below the dashboard).</p>`}
        <button type="button" class="link-btn" onClick=${() => setOrg({ place: null })}>${place.status === 'approved' ? 'Unlink this place' : 'Withdraw claim'}</button>`
      : html`<div class="form">
        <${Field} label="Place name" error=${error}><input class="input" maxlength="160" value=${name} onInput=${e => { setName(e.target.value); setError(''); }}/><//>
        <${Field} label="Neighbourhood"><select class="input" value=${hood} onChange=${e => { setHood(e.target.value); setError(''); }}>
          <option value="">Choose an area</option>${Object.keys(NEIGHBOURHOODS).map(h => html`<option key=${h} value=${h}>${h}</option>`)}</select><//>
        <div class="form-actions"><button type="button" class="btn btn-secondary" onClick=${claim}>Claim this place</button></div>
      </div>`}
  </section>`;
}

const PERMISSIONS = [
  ['Analytics', 'Dashboard and audience figures.'],
  ['Event management tools', 'Create, publish, edit and cancel events; guest lists and check-in.'],
  ['Private groups', 'Arrives with Communities.'],
];

export function SettingsPage() {
  const s = useStore();
  const org = s.organizer;
  return html`<${OrgShell} active="settings" title="Profile & settings" sub="Your public page, photos, place and account.">
    <div class="form-actions"><a class="btn btn-secondary" href=${'#/host/' + org.handle}>View your public page</a></div>
    <div class="grid-2">
      <${ProfilePanel} org=${org}/>
      <${PhotosPanel} org=${org}/>
      <${PlacePanel} org=${org}/>
      <section class="panel">
        <h2>Account & billing</h2>
        <p><b>Plan</b> Demo plan. No subscription exists yet.</p>
        <p><b>Payment methods</b> None. City Atlas takes no payments in this version, so there is nothing to add.</p>
        <p><b>Billing</b> No charges and no invoices.</p>
        <p class="muted">Your sign-in and member details are on your <a href="#/account">account page</a>.</p>
      </section>
      <section class="panel">
        <h2>Organiser permissions</h2>
        <p>You are the owner, so you have all of these.</p>
        <div class="list">${PERMISSIONS.map(([name, text]) => html`<div class="list-row" key=${name}><div class="list-main"><b>${name}</b><span>${text}</span></div></div>`)}</div>
        <p class="muted">Inviting team members needs real accounts, so it isn’t in the demo. In the real app each person accepts an invitation and gets only the permissions you tick.</p>
      </section>
      <section class="panel">
        <h2>Demo options</h2>
        <${Toggle} label="Preview with sample data" hint="Fills the dashboard, My Events and Audience with invented, clearly labelled figures. Nothing is published." checked=${!!org.samplePreview} onChange=${v => setOrg({ samplePreview: v })}/>
      </section>
    </div>
  <//>`;
}
