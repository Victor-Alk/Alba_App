// Account, profile, settings and notification pages for the demo.
// Everything here reads and writes this browser's saved state only. No network requests.
import { html, useState } from '../lib.js';
import { useStore, setState, resetDemo } from '../store.js';
import { MOODS, CATEGORIES } from '../data.js';
import { Icon, PageHeader, EmptyState, Toggle, Field, Stat, Chip, toast } from '../ui.js';
import { go } from '../router.js';

const DEFAULT_CITY = 'Nairobi';
const NAME_MIN = 2;
const BIO_MAX = 240;

const initials = name => (name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
const bookedCount = s => Object.values(s.rsvps).filter(t => t.status !== 'cancelled').length;
const when = at => new Date(at).toLocaleString('en-GB', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' });

const signOut = () => { setState({ user: null }); toast('Signed out. Saved events stay in this browser.'); };
const resetWithConfirm = () => {
  if (!window.confirm('Reset all demo data in this browser? Your profile, saved events, bookings, preferences, notifications and anything you added as an organiser will be removed. This cannot be undone.')) return;
  resetDemo();
  toast('Demo data has been reset');
  go('/');
};
const setPref = (key, value) => setState(s => ({ prefs: { ...s.prefs, [key]: value } }));
const toggleChip = (key, value) => setState(s => {
  const list = s.prefs[key] || [];
  return { prefs: { ...s.prefs, [key]: list.includes(value) ? list.filter(x => x !== value) : [...list, value] } };
});
const setSetting = (key, value) => setState(s => ({ settings: { ...s.settings, [key]: value } }));

function MenuItem({ to, icon, title, hint }) {
  return html`<a class="menu-item" href=${'#' + to}>
    <${Icon} name=${icon}/>
    <span><b>${title}</b><small>${hint}</small></span>
    <${Icon} name="right" size=${16}/>
  </a>`;
}

export function AccountPage() {
  const s = useStore();
  const organiser = s.organizer;
  return html`<div class="page">
    <${PageHeader} title="Account" sub="Your demo profile, your plans and your settings. All of it stays in this browser."/>
    ${s.user ? html`<section class="panel">
        <div class="profile-head">
          <span class="avatar avatar-lg" aria-hidden="true">${initials(s.user.name)}</span>
          <div>
            <h2>${s.user.name}</h2>
            <p class="muted"><${Icon} name="pin" size=${15}/> ${s.user.city || DEFAULT_CITY}</p>
            <p>${s.user.bio || html`<span class="muted">No bio yet.</span>`}</p>
            <a class="link-more" href="#/account/edit">Edit profile <${Icon} name="edit" size=${14}/></a>
          </div>
        </div>
        <div class="grid-stats">
          <${Stat} label="Booked" value=${bookedCount(s)} note="Demo bookings here" icon="ticket"/>
          <${Stat} label="Saved" value=${s.saved.length} note="Events you saved" icon="heart"/>
        </div>
      </section>`
      : html`<section class="panel">
        <h2>Welcome to City Atlas</h2>
        <p>Set up a demo profile to save events and book a place. There are no passwords. You only give a first name or nickname, and nothing leaves this browser.</p>
        <a class="btn btn-primary" href="#/signin">Set up a demo profile</a>
      </section>`}
    <div class="menu-list">
      <${MenuItem} to="/account/preferences" icon="sliders" title="Moods & interests" hint="Shapes what For You suggests first"/>
      <${MenuItem} to="/account/notifications" icon="settings" title="Notification settings" hint="Choose what you would like to hear about"/>
      <${MenuItem} to="/account/privacy" icon="shield" title="Privacy" hint="What this browser keeps, and how to clear it"/>
      <${MenuItem} to="/notifications" icon="bell" title="Notifications" hint="Messages from the demo"/>
      <${MenuItem} to=${organiser ? '/organizer' : '/organizer/apply'} icon="chart" title="Organiser tools" hint=${organiser ? 'Your events and guest lists' : 'Host your own events'}/>
      ${organiser && html`<${MenuItem} to="/scan" icon="scan" title="Scan tickets" hint="Check guests in at the door"/>`}
      <${MenuItem} to="/terms" icon="edit" title="Terms" hint="Draft placeholder, not legally reviewed"/>
      <${MenuItem} to="/admin" icon="users" title="Admin demo" hint="Review organiser applications"/>
    </div>
    <p class="muted">Signing out keeps your saved events in this browser. Reset demo data removes everything.</p>
    <div class="form-actions">
      ${s.user && html`<button type="button" class="btn btn-secondary" onClick=${signOut}><${Icon} name="logout" size=${16}/> Sign out</button>`}
      <button type="button" class="btn btn-danger" onClick=${resetWithConfirm}>Reset demo data</button>
    </div>
  </div>`;
}

export function EditProfilePage() {
  const s = useStore();
  const [name, setName] = useState(s.user?.name || '');
  const [city, setCity] = useState(s.user?.city || '');
  const [bio, setBio] = useState(s.user?.bio || '');
  const [error, setError] = useState('');
  if (!s.user) return html`<div class="page">
    <${PageHeader} title="Edit profile" backTo="/account"/>
    <${EmptyState} icon="user" title="No profile yet" text="Set up a demo profile first. There are no passwords." action="Set up a demo profile" href="#/signin"/>
  </div>`;
  const save = e => {
    e.preventDefault();
    const clean = name.trim();
    if (clean.length < NAME_MIN) { setError(`Please use at least ${NAME_MIN} characters.`); return; }
    setState(st => ({ user: { ...st.user, name: clean, city: city.trim() || DEFAULT_CITY, bio: bio.trim() } }));
    toast('Profile saved in this browser');
    go('/account');
  };
  return html`<div class="page">
    <${PageHeader} title="Edit profile" sub="Only this browser sees these details." backTo="/account"/>
    <form class="form panel" novalidate onSubmit=${save}>
      <${Field} label="Display name" hint="A first name or nickname is fine." error=${error}>
        <input class="input" type="text" name="name" required maxLength="40" autocomplete="nickname" value=${name}
          aria-invalid=${!!error} onInput=${e => { setName(e.target.value); setError(''); }}/>
      <//>
      <${Field} label="City" hint="Leave blank to use Nairobi.">
        <input class="input" type="text" name="city" maxLength="60" autocomplete="off" value=${city} onInput=${e => setCity(e.target.value)}/>
      <//>
      <${Field} label="Bio" hint=${`Optional. Up to ${BIO_MAX} characters. ${bio.length}/${BIO_MAX}`}>
        <textarea class="input" name="bio" rows="4" maxLength=${BIO_MAX} value=${bio} onInput=${e => setBio(e.target.value)}></textarea>
      <//>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" onClick=${() => go('/account')}>Cancel</button>
        <button type="submit" class="btn btn-primary">Save profile</button>
      </div>
    </form>
  </div>`;
}

export function PreferencesPage() {
  const s = useStore();
  const moods = s.prefs.moods || [];
  const categories = s.prefs.categories || [];
  return html`<div class="page">
    <${PageHeader} title="Moods & interests" sub="Choose what you like. For You updates straight away." backTo="/account"/>
    <section class="panel">
      <h2>Moods</h2>
      <p class="muted">Pick as many as you like.</p>
      <div class="chip-row wrap">${MOODS.map(m => html`<${Chip} key=${m} on=${moods.includes(m)} onClick=${() => toggleChip('moods', m)}>${m}<//>`)}</div>
    </section>
    <section class="panel">
      <h2>Categories</h2>
      <div class="chip-row wrap">${CATEGORIES.map(c => html`<${Chip} key=${c} on=${categories.includes(c)} onClick=${() => toggleChip('categories', c)}>${c}<//>`)}</div>
    </section>
    <section class="panel">
      <h2>For You</h2>
      <${Toggle} label="Open to new things" hint="Shows the Something different row in For You." checked=${!!s.prefs.openToNew} onChange=${v => setPref('openToNew', v)}/>
      <${Toggle} label="Free picks only in For You" hint="Hides paid events from For You." checked=${!!s.prefs.freeOnly} onChange=${v => setPref('freeOnly', v)}/>
    </section>
  </div>`;
}

export function SettingsPage() {
  const s = useStore();
  const st = s.settings;
  return html`<div class="page">
    <${PageHeader} title="Notification settings" sub="Choose what you would like to hear about." backTo="/account"/>
    <div class="notice">This demo sends no emails and no push messages. These switches are saved in this browser, so you can see the choices the real app would offer.</div>
    <section class="panel">
      <${Toggle} label="In-app notifications" hint="Show new items in the Notifications list." checked=${!!st.inApp} onChange=${v => setSetting('inApp', v)}/>
      <${Toggle} label="Booking confirmation emails" hint="Sent when you book a place. This demo sends none." checked=${!!st.rsvpEmails} onChange=${v => setSetting('rsvpEmails', v)}/>
      <${Toggle} label="Event updates" hint="Changes to times, places or cancellations for events you have booked." checked=${!!st.eventUpdates} onChange=${v => setSetting('eventUpdates', v)}/>
      <${Toggle} label="Summary digest" hint="A short round-up of upcoming events. Off by default." checked=${!!st.digest} onChange=${v => setSetting('digest', v)}/>
    </section>
  </div>`;
}

export function PrivacyPage() {
  const s = useStore();
  return html`<div class="page">
    <${PageHeader} title="Privacy" sub="What this demo keeps, and where it is kept." backTo="/account"/>
    <section class="panel">
      <h2>Stored in this browser only</h2>
      <p>The demo keeps the following in this browser's local storage:</p>
      <ul>
        <li>Your demo profile: a first name or nickname, city and bio.</li>
        <li>Saved events and demo bookings.</li>
        <li>Mood and category choices, and your settings.</li>
        <li>Notifications, and anything you add as an organiser.</li>
      </ul>
      <p>Nothing is sent to a server. The demo has no server that receives what you enter. Map tiles, fonts and code libraries load from third-party servers, which can see your IP address.</p>
    </section>
    <section class="panel">
      <h2>Your choices</h2>
      <${Toggle} label="Show my profile in events I attend" hint="Used by the real app. In this demo it only changes this setting." checked=${!!s.settings.profileVisible} onChange=${v => setSetting('profileVisible', v)}/>
    </section>
    <section class="panel">
      <h2>Sign-in</h2>
      <p>Sign-in with Google or email is planned for the real app. This demo has no passwords and no accounts.</p>
    </section>
    <section class="panel">
      <h2>Clear everything</h2>
      <p>Reset demo data removes everything listed above from this browser.</p>
      <button type="button" class="btn btn-danger" onClick=${resetWithConfirm}>Reset demo data</button>
    </section>
  </div>`;
}

export function SignInPage() {
  const s = useStore();
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [error, setError] = useState('');
  const submit = e => {
    e.preventDefault();
    const clean = name.trim();
    if (clean.length < NAME_MIN) { setError(`Please enter at least ${NAME_MIN} characters.`); return; }
    setState({ user: { name: clean, city: city.trim() || DEFAULT_CITY, bio: '' } });
    toast(`Welcome, ${clean}. You are on the demo profile.`);
    go('/account');
  };
  return html`<div class="page">
    <${PageHeader} title="Set up a demo profile" sub="A first name or nickname is enough." backTo="/account"/>
    ${s.user && html`<div class="notice">You are signed in as ${s.user.name}. Saving this form replaces that profile and clears its bio.</div>`}
    <div class="notice">There are no passwords here. No password, email address, phone number or ID is asked for, and nothing is sent anywhere. Your details stay in this browser.</div>
    <form class="form panel" novalidate onSubmit=${submit}>
      <${Field} label="First name or nickname" hint="At least two characters." error=${error}>
        <input class="input" type="text" name="name" required maxLength="40" autocomplete="nickname" value=${name}
          aria-invalid=${!!error} onInput=${e => { setName(e.target.value); setError(''); }}/>
      <//>
      <${Field} label="City (optional)" hint="Leave blank to use Nairobi.">
        <input class="input" type="text" name="city" maxLength="60" autocomplete="off" placeholder=${DEFAULT_CITY} value=${city} onInput=${e => setCity(e.target.value)}/>
      <//>
      <div class="form-actions"><button type="submit" class="btn btn-primary btn-block">Continue</button></div>
    </form>
  </div>`;
}

export function NotificationsPage() {
  const s = useStore();
  const list = s.notifications;
  const unread = list.filter(n => !n.read).length;
  const markOne = id => setState(st => ({ notifications: st.notifications.map(n => n.id === id ? { ...n, read: true } : n) }));
  const markAll = () => setState(st => ({ notifications: st.notifications.map(n => ({ ...n, read: true })) }));
  const remove = id => setState(st => ({ notifications: st.notifications.filter(n => n.id !== id) }));
  return html`<div class="page">
    <${PageHeader} title="Notifications" sub=${unread ? `${unread} unread` : 'Nothing new'} backTo="/account">
      <button type="button" class="btn btn-secondary" disabled=${!unread} onClick=${markAll}>Mark all as read</button>
    <//>
    ${list.length ? html`<div class="list">${list.map(n => html`<article class="list-row" key=${n.id}>
          <div>
            <b>${n.title}</b>${!n.read && html` <span class="badge badge-live">New</span>`}
            <p>${n.text}</p>
            <small class="muted">${when(n.at)}</small>
          </div>
          <div class="form-actions">
            ${!n.read && html`<button type="button" class="btn btn-ghost" onClick=${() => markOne(n.id)}>Mark as read</button>`}
            <button type="button" class="btn btn-ghost" aria-label=${`Delete notification: ${n.title}`} onClick=${() => remove(n.id)}><${Icon} name="trash" size=${16}/></button>
          </div>
        </article>`)}</div>`
      : html`<${EmptyState} icon="bell" title="All caught up" text="New notifications will appear here."/>`}
  </div>`;
}

export function TermsPage() {
  return html`<div class="page">
    <${PageHeader} title="Terms" sub="Draft placeholder for the demo." backTo="/account"/>
    <section class="panel prose">
      <p class="notice"><b>DRAFT.</b> This is placeholder text. It has not been reviewed by a lawyer and is not a binding agreement.</p>
      <h2>Demo use only</h2>
      <p>City Atlas is a demonstration. You can explore it, set up a demo profile and try the booking and organiser screens.</p>
      <h2>Invented content</h2>
      <p>Events, hosts, venues, prices and ticket codes are all made up for the demo. Any resemblance to a real event, business or person is coincidental.</p>
      <h2>No purchases</h2>
      <p>Nothing on this site can be bought. No payment is taken, and no ticket is valid for entry to any real event.</p>
      <h2>Your data</h2>
      <p>The app does not collect data for us. What you enter stays in this browser's local storage and is not sent anywhere. Using Reset demo data removes it.</p>
      <h2>Third-party services</h2>
      <p>Map tiles, fonts and code libraries load from third-party servers. Those servers can see your IP address, as they can on any website.</p>
    </section>
  </div>`;
}
