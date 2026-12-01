import { html, render, useEffect, useRef } from './lib.js';
import { useRoute, parse } from './router.js';
import { useStore, getEvent } from './store.js';
import { Icon, Toaster, EmptyState, DemoNote } from './ui.js';
import { PlanPage } from './features/plan.js';
import { WeekendPage } from './features/weekend.js';
import { OutingPage } from './features/outing.js';
import { ExplorePage } from './pages/explore.js';
import { ForYouPage, CollectionPage } from './pages/foryou.js';
import { EventPage } from './pages/event.js';
import { MyEventsPage } from './pages/myevents.js';
import { AccountPage, EditProfilePage, PreferencesPage, SettingsPage, PrivacyPage, SignInPage, NotificationsPage, TermsPage } from './pages/account.js';
import { PlacesPage, PlacePage } from './pages/places.js';
import { OrganizerPage, ScannerPage, PublicOrganizerPage, AdminPage } from './pages/organizer.js';

// Tab order follows the spec: For You sits to the left of Explore. Explore still opens first.
const NAV = [['/for-you','For You','sparkles'],['/','Explore','map'],['/places','Places','pin'],['/my-events','My Events','calendar']];

// Going back from an event should land where you were in the list.
// Registered before the router's own listener, so the old page is still on screen when we read it.
const scrollMemory = new Map();
history.scrollRestoration = 'manual';
let here = parse().path;
addEventListener('hashchange', () => { scrollMemory.set(here, scrollY); here = parse().path; });

const TITLES = { '':'Explore', 'for-you':'For You', 'my-events':'My Events', places:'Places', account:'Account', notifications:'Notifications', organizer:'Organise', signin:'Sign in', terms:'Terms', scan:'Scan tickets', plan:'Plan finder', weekend:'The Weekend Shortlist', outing:'Make a day of it', host:'Host', admin:'Admin' };
function pageTitle({ parts }) {
  const [a = '', b] = parts;
  const name = a === 'event' ? getEvent(b)?.title : a === 'place' ? b?.replace(/-/g, ' ') : a === 'collection' ? b : TITLES[a];
  return `${name || 'City Atlas'} · City Atlas (demo)`;
}

function view({ parts, query }) {
  const [a,b] = parts;
  if (!a) return html`<${ExplorePage}/>`;
  if (a==='for-you') return html`<${ForYouPage}/>`;
  if (a==='my-events') return html`<${MyEventsPage}/>`;
  if (a==='plan') return html`<${PlanPage} query=${query}/>`;
  if (a==='weekend') return html`<${WeekendPage} query=${query}/>`;
  if (a==='outing') return html`<${OutingPage} query=${query}/>`;
  if (a==='places') return html`<${PlacesPage} key=${query.q || ''} query=${query}/>`;
  if (a==='place') return html`<${PlacePage} key=${b} id=${b}/>`;
  if (a==='event') return html`<${EventPage} key=${b} id=${b}/>`;
  if (a==='collection') return html`<${CollectionPage} name=${b}/>`;
  if (a==='account') { const P = { edit:EditProfilePage, preferences:PreferencesPage, notifications:SettingsPage, privacy:PrivacyPage }[b] || AccountPage; return html`<${P}/>`; }
  if (a==='signin') return html`<${SignInPage}/>`;
  if (a==='notifications') return html`<${NotificationsPage}/>`;
  if (a==='terms') return html`<${TermsPage}/>`;
  if (a==='organizer') return html`<${OrganizerPage} parts=${parts.slice(1)} query=${query}/>`;
  if (a==='scan') return html`<${ScannerPage}/>`;
  if (a==='host') return html`<${PublicOrganizerPage} handle=${b}/>`;
  if (a==='admin') return html`<${AdminPage}/>`;
  return html`<div class="page"><${EmptyState} title="That page isn’t on the map" action="Back to Explore" href="#/"/></div>`;
}

function App() {
  const route = useRoute(); const s = useStore();
  const current = '/' + (route.parts[0] || '');
  const previous = useRef(null);
  useEffect(() => {
    const from = previous.current; previous.current = route.path;
    document.title = pageTitle(route);
    // Restore only when coming back from an event to a list; everything else starts at the top.
    const returning = from?.startsWith('/event/') && !route.path.startsWith('/event/') && scrollMemory.has(route.path);
    scrollTo(0, returning ? scrollMemory.get(route.path) : 0); // the new page is already in the DOM here
  }, [route.path]);
  const unread = s.notifications.filter(n => !n.read).length;
  const links = NAV.map(([to,label,icon]) => html`<a href=${'#'+to} class=${current===to?'nav-item on':'nav-item'} aria-current=${current===to?'page':null}><${Icon} name=${icon}/><span>${label}</span></a>`);
  const organizer = s.organizer && html`<a href="#/organizer" class=${current==='/organizer'?'nav-item on':'nav-item'}><${Icon} name="chart"/><span>Organise</span></a>`;
  return html`<div class="app">
    <a class="skip-link" href="#main" onClick=${e => { e.preventDefault(); document.getElementById('main').focus(); }}>Skip to content</a>
    <aside class="sidebar">
      <a href="#/" class="brand"><img src="./assets/wordmark.svg" alt="City Atlas" width="140"/></a>
      <nav aria-label="Main navigation">${links}${organizer}</nav>
      <div class="sidebar-foot">
        <a class="nav-item" href="#/notifications"><${Icon} name="bell"/><span>Notifications</span>${unread>0 && html`<span class="count-dot">${unread}</span>`}</a>
        <a class="account-chip" href="#/account"><span class="avatar">${s.user ? s.user.name.slice(0,1).toUpperCase() : html`<${Icon} name="user" size=${18}/>`}</span><span><b>${s.user?.name || 'My account'}</b><small>View profile</small></span></a>
      </div>
    </aside>
    <header class="topbar"><a href="#/" class="brand"><img src="./assets/wordmark.svg" alt="City Atlas" width="118"/></a>
      <div><a class="icon-btn" href="#/notifications" aria-label=${`Notifications, ${unread} unread`}><${Icon} name="bell"/>${unread>0 && html`<span class="count-dot">${unread}</span>`}</a><a class="icon-btn" href="#/account" aria-label="Account"><${Icon} name="user"/></a></div></header>
    <main id="main" tabindex="-1"><${DemoNote}/>${view(route)}</main>
    <nav class="bottom-nav" aria-label="Main navigation">${links}${organizer}</nav>
    <${Toaster}/>
  </div>`;
}
render(html`<${App}/>`, document.getElementById('root'));
