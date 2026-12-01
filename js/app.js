import { html, render, useEffect } from './lib.js';
import { useRoute } from './router.js';
import { useStore } from './store.js';
import { Icon, Toaster, EmptyState } from './ui.js';
import { ExplorePage, showCategory } from './pages/explore.js';
import { ForYouPage, CollectionPage } from './pages/foryou.js';
import { EventPage } from './pages/event.js';
import { MyEventsPage } from './pages/myevents.js';
import { AccountPage, EditProfilePage, PreferencesPage, SettingsPage, PrivacyPage, SignInPage, NotificationsPage, TermsPage } from './pages/account.js';
import { OrganizerPage, ScannerPage, PublicOrganizerPage, AdminPage } from './pages/organizer.js';

const NAV = [['/','Explore','map'],['/for-you','For You','sparkles'],['/my-events','My Events','calendar']];

function view({ parts, query }) {
  const [a,b] = parts;
  if (!a) return html`<${ExplorePage}/>`;
  if (a==='for-you') return html`<${ForYouPage}/>`;
  if (a==='my-events') return html`<${MyEventsPage}/>`;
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
  useEffect(() => { scrollTo(0,0); }, [route.path]);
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
    <main id="main" tabindex="-1"><div class="demo-banner">Demo preview. Events, hosts and tickets are made up. Anything you enter stays in this browser.</div>${view(route)}</main>
    <nav class="bottom-nav" aria-label="Main navigation">${links}${organizer}</nav>
    <${Toaster}/>
  </div>`;
}
render(html`<${App}/>`, document.getElementById('root'));
