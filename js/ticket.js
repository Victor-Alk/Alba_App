import { html } from './lib.js';
import { Sheet } from './ui.js';
import { qrDataUrl } from './qr.js';
import { dayLabel, timeLabel } from './format.js';
export function TicketSheet({ event:e, ticket, onClose }) {
  return html`<${Sheet} title="Your ticket" onClose=${onClose}>
    <div class="ticket"><h3>${e.title}</h3><p>${dayLabel(e.date)} · ${timeLabel(e.time)} · ${e.neighbourhood}</p>
      <img class="ticket-qr" src=${qrDataUrl(ticket.code)} alt=${'QR code for ticket '+ticket.code}/>
      <code class="ticket-code">${ticket.code}</code>
      <p>${ticket.guests} ${ticket.guests===1?'guest':'guests'}</p>
      <small>Demo ticket. It does not admit anyone to a real event.</small></div><//>`;
}
export function downloadIcs(e) {
  const stamp = e.date.replace(/-/g,'') + 'T' + e.time.replace(':','') + '00';
  const end = new Date(new Date(`${e.date}T${e.time}:00`).getTime() + 2*36e5), p = n => String(n).padStart(2,'0');
  const endStamp = `${end.getFullYear()}${p(end.getMonth()+1)}${p(end.getDate())}T${p(end.getHours())}${p(end.getMinutes())}00`;
  const esc = t => t.replace(/[\;,]/g, m => '\\'+m).replace(/\n/g,'\\n');
  const ics = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//City Atlas demo//EN','BEGIN:VEVENT',`UID:${e.id}@cityatlas.demo`,`DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d{3}/g,'')}`,
    `DTSTART;TZID=Africa/Nairobi:${stamp}`,`DTEND;TZID=Africa/Nairobi:${endStamp}`,`SUMMARY:${esc(e.title+' (demo)')}`,`LOCATION:${esc(e.venue+', '+e.neighbourhood+', Nairobi')}`,'END:VEVENT','END:VCALENDAR'].join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([ics],{type:'text/calendar'})); a.download = e.id+'.ics'; a.click(); URL.revokeObjectURL(a.href);
}
