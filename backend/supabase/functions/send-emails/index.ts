// Supabase Edge Function: sends queued emails. Called every minute by a database schedule (see backend/docs/emails.md).
// Secrets come from the function's environment only. Never write them into this file or the project folder.
import { sendBatch } from './sender.mjs';

const env = (name: string) => Deno.env.get(name) ?? '';

async function sameSecret(a: string, b: string) {
  const hash = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  return x.reduce((diff, v, i) => diff | (v ^ y[i]), 0) === 0;
}

Deno.serve(async (req: Request) => {
  const cronSecret = env('CRON_SECRET');
  if (req.method !== 'POST' || cronSecret.length < 32 ||
      !(await sameSecret(req.headers.get('x-cron-secret') ?? '', cronSecret))) {
    return new Response('Not allowed', { status: 401 });
  }

  const url = env('SUPABASE_URL');
  const key = env('SUPABASE_SECRET_KEYS')
    ? JSON.parse(env('SUPABASE_SECRET_KEYS')).default
    : env('SUPABASE_SERVICE_ROLE_KEY');
  const apiKey = env('RESEND_API_KEY'), from = env('EMAIL_FROM'), appUrl = env('APP_URL');
  if (!url || !key || !apiKey || !from || !appUrl.startsWith('https://')) {
    // Nothing is claimed, so queued mail waits until the settings are complete.
    return new Response('Email is not configured', { status: 503 });
  }

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        apikey: key,
        'Content-Type': 'application/json',
        ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}),  // older JWT-style keys only
      },
      body: JSON.stringify(args),
    });
    if (!res.ok) throw new Error(`Database call ${fn} failed with ${res.status}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };

  const totals = await sendBatch({ rpc, apiKey, from, appUrl, replyTo: env('EMAIL_REPLY_TO') || undefined });
  return Response.json(totals);  // counts only: no addresses or content
});
