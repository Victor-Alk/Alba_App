// "Report a problem" for events and places. In the demo the report stays in this browser.
import { html, useState } from './lib.js';
import { Icon, Sheet, Field, Chip, toast } from './ui.js';
import { getState } from './store.js';
import { fileReport } from './pages/admin.js';

const REASONS = {
  event: [['suspected_scam','Suspected scam'], ['wrong_info','Wrong information'], ['unsafe','Unsafe'], ['spam','Spam'], ['other','Something else']],
  place: [['wrong_info','Wrong or out of date'], ['privacy','Privacy'], ['impersonation','Not who it says it is'], ['other','Something else']],
};

export function ReportButton({ targetType, targetId, targetLabel }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const send = () => {
    fileReport({ targetType, targetId, targetLabel, reason, details: details.trim().slice(0, 500), reporter: getState().user?.name });
    setOpen(false); setReason(''); setDetails('');
    toast('Report saved. In this demo it stays in your browser, in the admin queue.');
  };
  return html`<p class="report-line"><button type="button" class="link-btn" onClick=${() => setOpen(true)}><${Icon} name="shield" size=${15}/> ${targetType === 'event' ? 'Report this event or a suspected scam' : 'Report a problem with this listing'}</button></p>
    ${open && html`<${Sheet} title="Report a problem" onClose=${() => setOpen(false)} footer=${html`<button type="button" class="btn btn-ghost" onClick=${() => setOpen(false)}>Cancel</button><button type="button" class="btn btn-primary" disabled=${!reason} onClick=${send}>Save report</button>`}>
      <div class="chip-row wrap">${REASONS[targetType].map(([v, l]) => html`<${Chip} on=${reason === v} onClick=${() => setReason(v)}>${l}<//>`)}</div>
      <${Field} label="What happened (optional)" hint="Do not include PINs, passwords or card numbers."><textarea class="input" rows="4" maxlength="500" value=${details} onInput=${e => setDetails(e.target.value)}></textarea><//>
      <p class="notice">This demo has no server. Nothing is sent to anyone.</p><//>`}`;
}
