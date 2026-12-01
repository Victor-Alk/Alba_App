// Organiser area router, and the exports the app uses: OrganizerPage, ScannerPage,
// PublicOrganizerPage and AdminPage. Demo only: everything lives in this browser.
//   organizer-core.js       rules (mirrors backend/supabase/migrations/002_organisers.sql)
//   organizer-metrics.js    dashboard and audience figures   organizer-sample.js   invented preview data
//   organizer-dashboard.js  organizer-events.js  organizer-form.js  organizer-manage.js
//   organizer-guests.js     organizer-audience.js  organizer-settings.js  organizer-public.js
//   organizer-media.js      photo shrinking and limits        organizer-shared.js  frame and badges
import { html } from '../lib.js';
import { useStore } from '../store.js';
import { EmptyState } from '../ui.js';
import { OrgShell } from './organizer-shared.js';
import { DashboardPage } from './organizer-dashboard.js';
import { EventsPage } from './organizer-events.js';
import { EventFormPage } from './organizer-form.js';
import { ManagePage } from './organizer-manage.js';
import { GuestsPage } from './organizer-guests.js';
import { AudiencePage } from './organizer-audience.js';
import { ApplyPage, SettingsPage } from './organizer-settings.js';
import { AdminPage as AdminDashboard } from './admin.js';
import { PlaceClaimReview } from './organizer-claims.js';

export { ScannerPage } from './organizer-guests.js';
export { PublicOrganizerPage } from './organizer-public.js';

export function OrganizerPage({ parts = [], query = {} }) {
  const s = useStore();
  const [a, b] = parts;
  if (!s.organizer || a === 'apply') return html`<${ApplyPage}/>`;
  if (a === undefined || a === 'dashboard') return html`<${DashboardPage}/>`;
  if (a === 'events') return html`<${EventsPage} initialFilter=${query.filter}/>`;
  if (a === 'create') return html`<${EventFormPage} key="new"/>`;
  if (a === 'edit' && b) return html`<${EventFormPage} key=${b} eventId=${b}/>`;
  if (a === 'manage' && b) return html`<${ManagePage} key=${b} id=${b}/>`;
  if (a === 'guests' && b) return html`<${GuestsPage} key=${b} id=${b}/>`;
  if (a === 'audience') return html`<${AudiencePage}/>`;
  if (a === 'settings') return html`<${SettingsPage}/>`;
  return html`<${OrgShell} active="dashboard" title="That page isn’t here" showActions=${false}>
    <${EmptyState} title="Nothing at this address" text="Try the dashboard or your events." action="Go to dashboard" href="#/organizer"/>
  <//>`;
}

// The admin dashboard lives in admin.js. Place claims are an organiser feature, so their demo
// decision is added underneath it.
export function AdminPage() {
  return html`<${AdminDashboard}/><${PlaceClaimReview}/>`;
}
