// Demo decision for a place claim made in this browser. In the real app this is
// admin_decide_place_claim() in 002_organisers.sql. Shown under the admin dashboard only when a claim waits.
import { html } from '../lib.js';
import { useStore, notify } from '../store.js';
import { toast } from '../ui.js';
import { setOrg } from './organizer-shared.js';

export function PlaceClaimReview() {
  const s = useStore();
  const org = s.organizer;
  if (!org?.place || org.place.status !== 'pending') return null;
  const approved = org.status === 'approved';
  const decide = status => {
    setOrg({ place: { ...org.place, status } });
    notify(status === 'approved' ? 'Place claim approved' : 'Place claim not approved', `${org.place.name}, ${org.place.neighbourhood}. This is a demo decision.`);
    toast(status === 'approved' ? 'Claim approved' : 'Claim declined');
  };
  return html`<div class="page"><section class="panel">
    <h2>Place claim waiting <span class="badge badge-private">From this browser</span></h2>
    <p><b>${org.place.name}</b>, ${org.place.neighbourhood}, claimed by ${org.name}.</p>
    <p class="muted">In real use, check proof that the organiser runs this place before approving.</p>
    ${!approved && html`<p class="notice">Verify the organiser before approving a place claim.</p>`}
    <div class="form-actions">
      <button type="button" class="btn btn-primary" disabled=${!approved} onClick=${() => decide('approved')}>Approve claim</button>
      <button type="button" class="btn btn-secondary" onClick=${() => decide('declined')}>Decline claim</button>
    </div>
  </section></div>`;
}
