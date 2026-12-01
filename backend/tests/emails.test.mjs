// Tests for 004_emails.sql and the send-emails function logic, on the real 001 and 002, in PGlite.
// No email is sent and no service is contacted: the provider is a fake.
//   PGLITE_DIR=/folder/outside/the/project node "<project>/backend/tests/emails.test.mjs"
// Not covered: the real Supabase project, the Deno entry point (index.ts), pg_cron, pg_net and Resend itself.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { render } from '../supabase/functions/send-emails/templates.mjs';
import { sendBatch, classify } from '../supabase/functions/send-emails/sender.mjs';

if (!process.env.PGLITE_DIR) {
  console.error('Set PGLITE_DIR to a folder outside the project where @electric-sql/pglite is installed.');
  process.exit(2);
}
const { PGlite } = await import(pathToFileURL(
  join(process.env.PGLITE_DIR, 'node_modules/@electric-sql/pglite/dist/index.js')).href);
const here = dirname(fileURLToPath(import.meta.url));
const read = p => readFileSync(join(here, p), 'utf8');

const db = new PGlite();
await db.exec(read('accounts_supabase_stub.sql'));
await db.exec('alter table auth.users add column if not exists email_confirmed_at timestamptz');  // exists in Supabase
for (const f of ['001_core_accounts', '002_organisers']) await db.exec(read(`../supabase/migrations/${f}.sql`));
await db.exec(read('../supabase/migrations/004_emails.sql'));

const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ADMIN, ADMIN2, APPLICANT, PENDING_USER, OTHER] = [1, 2, 3, 4, 5].map(uid);
const q = async (sql, p) => (await db.query(sql, p)).rows;
const signUp = (id, name, email, confirmed = true) => db.query(
  `insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values ($1, $2, $3, ${confirmed ? 'now()' : 'null'})`,
  [id, email, JSON.stringify({ display_name: name })]);
async function as(who, fn, role = 'authenticated') {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [who || '']);
  await db.exec(`set role ${role}`);
  try { return await fn(); }
  finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claim.sub', '', false)`); }
}
const outbox = where => q(`select * from private.email_outbox ${where ? 'where ' + where : ''} order by id`);

// The sender talks to the database as service_role, like the real function.
const rpc = (fn, a) => as(null, async () => {
  if (fn === 'claim_pending_emails') return q('select * from public.claim_pending_emails($1)', [a.p_limit]);
  await q('select public.record_email_result($1, $2, $3, $4)', [a.p_id, a.p_outcome, a.p_provider_id, a.p_error]);
}, 'service_role');
const sent = [];
const provider = (status = 200, body = { id: 'fake-id' }) => async (url, init) => {
  sent.push({ url, headers: init.headers, ...JSON.parse(init.body) });
  return { status, json: async () => body };
};
const run = (fetchImpl = provider()) => sendBatch({
  rpc, fetchImpl, apiKey: 'test-key', from: 'City Atlas <hello@example.com>', appUrl: 'https://example.com/app/', pauseMs: 0, limit: 50 });

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok    ' + name); }
  catch (e) { failed++; console.log('  FAIL  ' + name + '\n        ' + e.message); }
}

await signUp(ADMIN, 'Admin One', 'admin1@example.com');
await signUp(ADMIN2, 'Admin Two', 'admin2@example.com');
await db.query('insert into public.admins (user_id) values ($1), ($2)', [ADMIN, ADMIN2]);
await db.exec('delete from private.email_outbox');

await test('welcome waits for a confirmed address and is queued once', async () => {
  await signUp(PENDING_USER, 'Not Yet', 'pending@example.com', false);
  assert.equal((await outbox()).length, 0);
  await db.query('update auth.users set email_confirmed_at = now() where id = $1', [PENDING_USER]);
  await db.query('update auth.users set email_confirmed_at = now() where id = $1', [PENDING_USER]);
  const rows = await outbox();
  assert.deepEqual(rows.map(r => r.kind), ['welcome']);
  assert.equal(rows[0].payload.name, 'Not Yet');
});

await test('an account confirmed at creation gets a welcome; no email address means none', async () => {
  await signUp(APPLICANT, 'Applicant', 'applicant@example.com');
  await signUp(OTHER, 'Phone Only', null);
  assert.equal((await outbox("kind = 'welcome'")).length, 2);
});

await test('the sender delivers welcomes with an idempotency key and clears the stored data', async () => {
  const t = await run();
  assert.equal(t.sent, 2);
  const mail = sent.find(m => m.to[0] === 'applicant@example.com');
  assert.equal(mail.subject, 'Welcome to City Atlas');
  assert.equal(mail.headers['Idempotency-Key'], 'welcome:' + APPLICANT);
  assert.match(mail.text, /Hi Applicant,[\s\S]*https:\/\/example\.com\/app\/#\//);
  assert.ok((await outbox("status = 'sent'")).every(r => JSON.stringify(r.payload) === '{}' && r.sent_at));
  assert.equal((await run()).claimed, 0);
});

let ORG;
await test('applying emails the applicant and every admin, without the private statement', async () => {
  ORG = (await as(APPLICANT, () => q(
    `select public.apply_as_organiser('tiny-hall', 'Tiny <b>Hall</b>', 'organisation', 'SECRET statement about our evenings.') id`)))[0].id;
  sent.length = 0;
  assert.equal((await run()).sent, 3);
  assert.deepEqual(sent.map(m => m.to[0]).sort(), ['admin1@example.com', 'admin2@example.com', 'applicant@example.com']);
  assert.ok(!JSON.stringify(sent).includes('SECRET'));
  assert.ok(sent.every(m => !m.html.includes('<b>') && m.html.includes('&lt;b&gt;')));
});

await test('rejection sends the reason; resubmitting alerts the team again; approval sends once', async () => {
  await as(ADMIN, () => q(`select public.admin_set_organiser_status($1, 'rejected', 'Please add a link to past events.')`, [ORG]));
  sent.length = 0;
  assert.equal((await run()).sent, 1);
  assert.match(sent[0].text, /Please add a link to past events\./);
  await new Promise(r => setTimeout(r, 5));
  await as(APPLICANT, () => q(`select public.resubmit_organiser_application($1, 'We have added the link to past evenings.')`, [ORG]));
  sent.length = 0;
  assert.equal((await run()).sent, 3);
  await as(ADMIN, () => q(`select public.admin_set_organiser_status($1, 'approved')`, [ORG]));
  sent.length = 0;
  assert.equal((await run()).sent, 1);
  assert.equal(sent[0].subject, 'You’re approved to host on City Atlas');
  await as(ADMIN, () => q(`select public.admin_set_organiser_status($1, 'suspended', 'Test suspension')`, [ORG]));
  await as(ADMIN, () => q(`select public.admin_set_organiser_status($1, 'approved')`, [ORG]));
  assert.equal((await run()).claimed, 0);
});

await test('only an admin can decide, and the applicant cannot approve themselves', async () => {
  await assert.rejects(() => as(APPLICANT, () => q(`select public.admin_set_organiser_status($1, 'approved')`, [ORG])));
});

await test('members and guests cannot read the queue or call the sender functions', async () => {
  for (const [who, role] of [[APPLICANT, 'authenticated'], [ADMIN, 'authenticated'], [null, 'anon']]) {
    for (const sql of ['select * from private.email_outbox', 'select * from public.claim_pending_emails(5)',
      `select public.record_email_result(1, 'sent')`]) {
      await assert.rejects(() => as(who, () => q(sql), role), /permission denied/);
    }
  }
});

await test('a decided application does not send stale team alerts', async () => {
  const id = (await as(PENDING_USER, () => q(
    `select public.apply_as_organiser('late-club', 'Late Club', 'individual', 'We run a monthly late-night book club.') id`)))[0].id;
  await as(ADMIN, () => q(`select public.admin_set_organiser_status($1, 'approved')`, [id]));
  sent.length = 0;
  await run();
  assert.deepEqual(sent.map(m => m.subject), ['You’re approved to host on City Atlas']);
});

const requeue = async n => { await signUp(uid(n), 'Retry', `retry${n}@example.com`); };
await test('quota errors defer the whole batch without using attempts', async () => {
  await requeue(20); await requeue(21);
  sent.length = 0;
  const t = await run(provider(429, { name: 'daily_quota_exceeded' }));
  assert.equal(t.defer, 2);
  assert.equal(sent.length, 1);
  assert.ok((await outbox("status = 'pending'")).every(r => r.attempts === 0 && r.next_attempt_at > new Date()));
});

await test('server errors back off and give up after five attempts; no address is stored', async () => {
  for (let i = 0; i < 6; i++) {
    await db.exec(`update private.email_outbox set next_attempt_at = now() where status = 'pending'`);
    await run(provider(500, { name: 'application_error', message: 'bad retry20@example.com' }));
  }
  const rows = await outbox("status = 'failed'");
  assert.equal(rows.length, 2);
  assert.ok(rows.every(r => r.attempts === 5 && !r.last_error.includes('@')));
});

await test('a crashed sender is retried, old mail expires, deleted accounts leave no rows', async () => {
  await requeue(22);
  assert.equal((await rpc('claim_pending_emails', { p_limit: 50 })).length, 1);
  assert.equal((await run()).claimed, 0);
  await db.exec(`update private.email_outbox set claimed_at = now() - interval '11 minutes' where status = 'sending'`);
  assert.equal((await run()).sent, 1);
  await requeue(23);
  await db.exec(`update private.email_outbox set created_at = now() - interval '8 days' where status = 'pending'`);
  assert.equal((await run()).claimed, 0);
  await db.query('delete from auth.users where id = $1', [uid(23)]);
  await db.query('delete from public.profiles where id = $1', [uid(23)]);
  assert.equal((await outbox(`user_id = '${uid(23)}'`)).length, 0);
});

await test('a broken email queue never blocks sign-up or applying', async () => {
  await db.exec('alter table private.email_outbox rename to email_outbox_gone');
  await signUp(uid(30), 'Still Works', 'works@example.com');
  assert.equal((await q('select 1 from public.profiles where id = $1', [uid(30)])).length, 1);
  await as(uid(30), () => q(`select public.apply_as_organiser('still-works', 'Still Works', 'individual', 'We host walking tours on Saturdays.')`));
  await db.exec('alter table private.email_outbox_gone rename to email_outbox');
});

await test('templates and error classes', async () => {
  assert.equal(render('nope', {}, 'https://example.com/'), null);
  assert.equal(render('toString', {}, 'https://example.com/'), null);
  assert.match(render('welcome', { name: 'New member' }, 'https://example.com/').text, /^Hi there,/);
  assert.ok(!render('organiser_rejected', { name: 'A\r\nBcc: x', reason: 'r' }, 'https://example.com/').text.includes('\nBcc'));
  assert.deepEqual([200, 429, 403, 500, 422].map(s => classify(s)), ['sent', 'defer', 'defer', 'retry', 'failed']);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
