// The public business page: cover, profile, linked place, photo gallery, upcoming and past events.
// It only lists events that are published, approved and public (the database applies the same gate).
import { html, useState } from '../lib.js';
import { useStore, setState, getOrganizer, publicEvents } from '../store.js';
import { Icon, EventCard, EmptyState, Sheet, toast } from '../ui.js';
import { artFor } from '../art.js';
import { isListed, isFinished, startOf, safeWebsite, linkHost, cleanSocial } from './organizer-core.js';

// Invented details for the invented hosts that ship with the demo.
const SAMPLE_HOSTS = {
  'lantern-room': { followers: 128, place: { name: 'The Lantern Room Rooftop', neighbourhood: 'Westlands' } },
  'slow-sunday': { followers: 94 },
  'green-steps': { followers: 210 },
  'clay-and-co': { followers: 57, place: { name: 'Clay & Co. Studio', neighbourhood: 'Lavington' } },
};
const byStart = (a, b) => (startOf(a)?.getTime() || 0) - (startOf(b)?.getTime() || 0);
const mapSearch = p => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.name}, ${p.neighbourhood}, Nairobi`)}`;

export function PublicOrganizerPage({ handle }) {
  const s = useStore();
  const [open, setOpen] = useState(null);
  const o = getOrganizer(handle, s);
  if (!o) {
    return html`<div class="page"><${EmptyState} title="We couldn’t find that host" text="Check the link, or browse events to find hosts." action="Back to Explore" href="#/"/></div>`;
  }
  const own = s.organizer?.handle === o.handle;
  const sample = !own;
  const extra = SAMPLE_HOSTS[o.handle] || {};
  const approved = !own || o.status === 'approved';
  // Nothing of an unverified or suspended organiser is public.
  const mine = approved ? publicEvents(s).filter(e => e.organizer === o.handle && isListed(e)) : [];
  const next = mine.filter(e => !isFinished(e)).sort(byStart);
  const past = mine.filter(e => isFinished(e)).sort((a, b) => byStart(b, a));

  // The seeded hosts have no photos, so their page uses the generated artwork of their events.
  const art = sample ? mine.slice(0, 4).map((e, i) => ({ id: 'art-' + e.id, src: artFor(e), alt: `Sample artwork ${i + 1} for ${e.title}` })) : [];
  const cover = own ? o.cover : art[0];
  const gallery = own ? o.gallery || [] : art;
  const place = own ? (o.place?.status === 'approved' ? o.place : null) : extra.place;
  const website = safeWebsite(o.website);
  const instagram = cleanSocial(o.instagram);
  const xHandle = cleanSocial(o.x);
  const following = (s.follows || []).includes(o.handle);
  const follow = () => {
    setState(st => ({ follows: following ? (st.follows || []).filter(h => h !== o.handle) : [...(st.follows || []), o.handle] }));
    toast(following ? 'Unfollowed' : 'Following. Only you can see who you follow.');
  };
  const kindLine = `${o.type} · ${o.city || 'Nairobi'} · Hosting since ${o.since}`;
  const badges = html`${own && o.status === 'approved' && html`<span class="badge badge-live">Verified organiser</span>`}
    ${sample && html`<span class="badge badge-sample">Sample host</span>`}`;

  return html`<div class="page page-host">
    ${own && html`<div class="notice" role="status">
      <b>${o.status === 'approved' ? 'This is your public page' : 'Only you can see this preview'}</b>
      <p>${o.status === 'approved' ? 'Events show here once they are published, approved and public.' : o.status === 'suspended' ? 'While your account is suspended, your page and events are hidden.' : 'Your page becomes public once your organiser account is verified.'}</p>
      <a class="btn btn-secondary" href="#/organizer/settings">Edit profile and photos</a>
    </div>`}

    ${cover
      ? html`<header class="event-hero"><img src=${cover.src} alt=${cover.alt || ''}/>
          <div class="event-hero-text"><div class="card-tags">${badges}</div><h1>${o.name}</h1><p>@${o.handle} · ${kindLine}</p></div></header>`
      : html`<header class="profile-head">
          <div><h1>${o.name}</h1><p>@${o.handle}</p><p>${kindLine}</p><div>${badges}</div></div></header>`}

    <section class="organizer-card" aria-label="About this host">
      <div class="avatar avatar-lg">${o.avatar ? html`<img src=${o.avatar.src} alt=""/>` : o.name.slice(0, 1).toUpperCase()}</div>
      <div><b>Followers</b><span>${own
        ? 'The count shows once at least 5 people follow'
        : `${extra.followers + (following ? 1 : 0)} (sample figure)`}</span></div>
      ${!own && html`<button type="button" class=${following ? 'btn btn-secondary' : 'btn btn-primary'} aria-pressed=${following} onClick=${follow}>${following ? 'Following' : 'Follow'}</button>`}
    </section>
    ${cover && sample && html`<p class="fine">Cover and gallery are sample artwork, not photos.</p>`}

    ${o.bio && html`<p class="lead">${o.bio}</p>`}

    ${(instagram || xHandle || website) && html`<section class="panel detail-list" aria-label="Elsewhere">
      ${instagram && html`<p><b>Instagram</b> @${instagram}</p>`}
      ${xHandle && html`<p><b>X</b> @${xHandle}</p>`}
      ${website && html`<p><b>Website</b> <a href=${website} target="_blank" rel="noopener noreferrer nofollow">${linkHost(website)}</a> <span class="muted">(leaves City Atlas)</span></p>`}
    </section>`}

    ${place && html`<section class="panel">
      <h2>Their place</h2>
      <p><${Icon} name="pin" size=${16}/> <b>${place.name}</b>, ${place.neighbourhood}, Nairobi</p>
      ${sample
        ? html`<p class="muted">Sample place. It is invented, so there are no directions.</p>`
        : html`<a class="link-more" href=${mapSearch(place)} target="_blank" rel="noopener noreferrer">Search for it on Google Maps<span class="sr-only"> (leaves City Atlas)</span></a>`}
    </section>`}

    ${gallery.length > 0 && html`<section>
      <header class="section-head"><div><h2>Gallery ${sample && html`<span class="badge badge-sample">Sample artwork</span>`}</h2></div></header>
      <div class="card-grid compact">${gallery.map((p, i) => html`<button type="button" key=${p.id} class="photo-preview" style="padding:0;border:0;background:none" aria-label=${'View larger: ' + (p.alt || `photo ${i + 1} by ${o.name}`)} onClick=${() => setOpen({ ...p, alt: p.alt || `Photo ${i + 1} by ${o.name}` })}>
        <img src=${p.src} alt=${p.alt || `Photo ${i + 1} by ${o.name}`} loading="lazy"/></button>`)}</div>
    </section>`}

    <section>
      <header class="section-head"><div><h2>Coming up</h2></div></header>
      ${next.length
        ? html`<div class="card-grid">${next.map(e => html`<${EventCard} key=${e.id} event=${e}/>`)}</div>`
        : html`<p class="muted">Nothing scheduled right now.</p>`}
    </section>
    ${past.length > 0 && html`<section><header class="section-head"><div><h2>Past events</h2></div></header><div class="card-grid">${past.map(e => html`<${EventCard} key=${e.id} event=${e}/>`)}</div></section>`}

    ${open && html`<${Sheet} title=${open.alt} onClose=${() => setOpen(null)}><img src=${open.src} alt=${open.alt}/><//>`}
  </div>`;
}
