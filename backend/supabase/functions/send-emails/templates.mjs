// Email wording. Plain module with no dependencies, so it runs in the Edge Function (Deno) and in the Node tests.
// Voice: warm and plain, no hype, no fake urgency. Every value that a person typed is escaped.

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// One line only: stops typed text from adding lines to a subject or body.
const line = s => String(s ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();

const greeting = name => (!name || name === 'New member') ? 'Hi there,' : `Hi ${line(name)},`;

const content = {
  welcome: d => ({
    subject: 'Welcome to City Atlas',
    paragraphs: [
      greeting(d.name),
      'Welcome to City Atlas. We help you find something worth showing up for in Nairobi.',
      'Start with the quick filters for today, or open the full filters to choose a day, a category and a mood. Tap the heart on anything you want to come back to.',
    ],
    action: ['See what’s on', '#/'],
    why: 'You are getting this because this address was used to create a City Atlas account.',
  }),
  organiser_received: d => ({
    subject: 'We have your organiser application',
    paragraphs: [
      greeting(d.name),
      `Thanks for applying to host on City Atlas as “${line(d.organiser_name)}”.`,
      'Our team reviews every application. We will email you when there is a decision. Until then you can keep using City Atlas as usual.',
    ],
    action: ['View your application', '#/organizer'],
    why: 'You are getting this because you applied to become an organiser.',
  }),
  organiser_team: d => ({
    subject: 'New organiser application to review',
    paragraphs: [
      'A new organiser application is waiting.',
      `Name: ${line(d.organiser_name)}\nType: ${d.organiser_kind === 'organisation' ? 'Organisation' : 'Individual'}`,
      'Sign in to read it, then approve it or give a reason for turning it down.',
    ],
    action: ['Open the review queue', '#/admin'],
    why: 'You are getting this because you are a City Atlas administrator.',
  }),
  organiser_approved: d => ({
    subject: 'You’re approved to host on City Atlas',
    paragraphs: [
      greeting(d.name),
      `“${line(d.organiser_name)}” is now an approved organiser.`,
      'You can create events and send them for publishing. New events may be checked by our team before they appear.',
    ],
    action: ['Create an event', '#/organizer'],
    why: 'You are getting this because you applied to become an organiser.',
  }),
  organiser_rejected: d => ({
    subject: 'About your organiser application',
    paragraphs: [
      greeting(d.name),
      `We could not approve “${line(d.organiser_name)}” this time.`,
      `Reason from our team: ${line(d.reason) || 'not given'}`,
      'You can update your application and send it again. Your member account works as before.',
    ],
    action: ['Update your application', '#/organizer'],
    why: 'You are getting this because you applied to become an organiser.',
  }),
};

export function render(kind, data, appUrl) {
  if (!Object.hasOwn(content, kind)) return null;
  const c = content[kind](data ?? {});
  const [label, route] = c.action;
  const url = appUrl.replace(/#.*$/, '') + route;
  const text = [...c.paragraphs, `${label}: ${url}`, 'City Atlas', c.why].join('\n\n') + '\n';
  const p = (s, style = '') => `<p style="margin:0 0 16px;${style}">${esc(s).replace(/\n/g, '<br>')}</p>`;
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#ffffff;color:#1f1f1f;font:16px/1.5 Arial,Helvetica,sans-serif">
<div style="max-width:520px;margin:0 auto">
${c.paragraphs.map(s => p(s)).join('\n')}
<p style="margin:24px 0"><a href="${esc(url)}" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#1f1f1f;color:#ffffff;text-decoration:none">${esc(label)}</a></p>
${p('City Atlas')}
${p(c.why, 'font-size:13px;color:#666666')}
</div></body></html>`;
  return { subject: c.subject, text, html };
}
