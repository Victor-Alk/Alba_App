// The sending loop, kept apart from Deno so that it can be tested in Node with a fake provider.
import { render } from './templates.mjs';

const RESEND_URL = 'https://api.resend.com/emails';

// Turns a provider response into the outcome that record_email_result understands.
export function classify(status, errorName) {
  if (status >= 200 && status < 300) return 'sent';
  if (status === 429) return 'defer';                                   // rate limit or daily/monthly quota
  if (status === 401 || status === 403) return 'defer';                 // our key or domain is wrong: keep the mail
  if (status === 409 && errorName === 'concurrent_idempotent_requests') return 'retry';
  if (status >= 500) return 'retry';
  return 'failed';
}

export async function sendBatch({ rpc, fetchImpl = fetch, apiKey, from, replyTo, appUrl, limit = 20, pauseMs = 150 }) {
  const rows = await rpc('claim_pending_emails', { p_limit: limit });
  const totals = { claimed: rows.length, sent: 0, retry: 0, defer: 0, failed: 0 };
  let stop = false;
  for (const row of rows) {
    let outcome = 'defer', providerId = null, error = 'Batch stopped early';
    if (!stop) {
      const mail = render(row.kind, row.payload, appUrl);
      if (!mail) {
        [outcome, error] = ['failed', 'No template for this kind'];
      } else {
        try {
          const res = await fetchImpl(RESEND_URL, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              'Idempotency-Key': row.dedupe_key,   // a retry within 24 hours does not send twice
            },
            body: JSON.stringify({ from, to: [row.to_email], ...(replyTo ? { reply_to: replyTo } : {}), ...mail }),
            signal: AbortSignal.timeout(15000),
          });
          const body = await res.json().catch(() => ({}));
          outcome = classify(res.status, body.name);
          providerId = body.id ?? null;
          // Only the status and error name are stored: provider messages can contain email addresses.
          error = outcome === 'sent' ? null : `${res.status} ${body.name ?? ''}`.trim();
          if (outcome === 'defer') stop = true;
        } catch (e) {
          [outcome, error] = ['retry', `Network error: ${e.name}`];
        }
        if (pauseMs) await new Promise(r => setTimeout(r, pauseMs));
      }
    }
    await rpc('record_email_result', { p_id: row.id, p_outcome: outcome, p_provider_id: providerId, p_error: error });
    totals[outcome]++;
  }
  return totals;
}
