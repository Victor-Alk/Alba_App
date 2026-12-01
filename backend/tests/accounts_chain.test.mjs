// Checks that the account rules from 001 still hold once 002 and 003 are applied on top.
// Same setup as accounts_rls.test.mjs: PGLITE_DIR=/folder/outside/project node backend/tests/accounts_chain.test.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

if (!process.env.PGLITE_DIR) {
  console.error('Set PGLITE_DIR to a folder outside the project where @electric-sql/pglite is installed.');
  process.exit(2);
}
const dist = join(process.env.PGLITE_DIR, 'node_modules/@electric-sql/pglite/dist');
const { PGlite } = await import(pathToFileURL(join(dist, 'index.js')).href);
const { pg_trgm } = await import(pathToFileURL(join(dist, 'contrib/pg_trgm.js')).href);
const here = dirname(fileURLToPath(import.meta.url));
const read = p => readFileSync(join(here, p), 'utf8');

const db = new PGlite({ extensions: { pg_trgm } });
await db.exec(read('accounts_supabase_stub.sql'));
for (const f of ['001_core_accounts', '002_organisers', '003_discovery']) {
  await db.exec(read(`../supabase/migrations/${f}.sql`));
  await db.exec('reset search_path');
}

const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [HOST, GUEST, ADMIN, OTHERHOST] = [1, 2, 3, 4].map(uid);
for (const [id, name] of [[HOST, 'Host Person'], [GUEST, 'Guest Person'], [ADMIN, 'Admin Person'], [OTHERHOST, 'Other Host']]) {
  await db.query('insert into auth.users (id, raw_user_meta_data) values ($1, $2)', [id, JSON.stringify({ display_name: name })]);
}
await db.query('insert into public.admins (user_id) values ($1)', [ADMIN]);

async function as(who, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [who || '']);
  await db.exec(`set role ${who ? 'authenticated' : 'anon'}`);
  try { return await fn(); }
  finally {
    try { await db.exec('reset role'); }
    catch {
      // A refused statement inside begin/rollback leaves the transaction aborted. End it, or every later query
      // fails with "current transaction is aborted" and hides the real result. The refusal itself still reaches
      // the caller.
      await db.exec('rollback');
      await db.exec('reset role');
    }
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const q = async (sql, p) => (await db.query(sql, p)).rows;
const scalar = async (sql, p) => Object.values((await q(sql, p))[0] ?? {})[0];

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok    ' + name); }
  catch (e) { failed++; console.log('  FAIL  ' + name + '\n        ' + e.message.split('\n').join('\n        ')); }
}

const approve = event => as(ADMIN, async () => {
  // The admin approves the revision they actually read.
  const seen = await scalar('select revision from public.events where id = $1', [event]);
  await db.query(`select public.admin_review_event($1, 'approved', '', $2::int)`, [event, seen]);
});

// A verified organiser with one published event (waiting for review), made through the real functions.
async function makeHost(who, handle) {
  const org = await as(who, () => scalar(
    `select public.apply_as_organiser($1, 'Test Studio', 'individual', 'Invented hosting statement for tests.')`, [handle]));
  await as(ADMIN, () => db.query(`select public.admin_set_organiser_status($1, 'approved')`, [org]));
  const event = await as(who, async () => {
    const id = await scalar(`insert into public.events (organiser_id, title, hook, starts_at, neighbourhood, capacity)
      values ($1, 'Test evening', 'A test hook.', now() + interval '10 days', 'Kilimani', 20) returning id`, [org]);
    await db.query(`select public.set_event_tags($1, array['Live Music'], array['Chill'])`, [id]);
    await db.query('select public.publish_event($1)', [id]);
    return id;
  });
  return { org, event };
}

let host, other;
await test('organiser sign-up, verification and publishing work on top of 001', async () => {
  host = await makeHost(HOST, 'test-studio');
  other = await makeHost(OTHERHOST, 'other-studio');
});

await test('RLS is enabled on every application table in all three migrations', async () => {
  const off = await q(`select n.nspname || '.' || c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname in ('public','private','discovery_private') and not c.relrowsecurity`);
  assert.deepEqual(off, []);
});

await test('no later migration gives members a way to write admins, profile status or history', async () => {
  for (const t of ['admins', 'reports', 'moderation_actions', 'audit_log']) {
    for (const p of ['insert', 'update', 'delete']) {
      assert.equal(await scalar(`select has_table_privilege('authenticated', 'public.${t}', '${p}')`), false, `${t} ${p}`);
    }
  }
  assert.equal(await scalar(`select has_column_privilege('authenticated', 'public.profiles', 'status', 'update')`), false);
  assert.equal(await scalar(`select has_schema_privilege('authenticated', 'private', 'usage')`), false);
});

await test('an event still waiting for review is not public and cannot be booked or saved', async () => {
  assert.equal((await as(GUEST, () => q('select id from public.events where id = $1', [host.event]))).length, 0);
  await as(GUEST, async () => {
    await assert.rejects(() => db.query('select * from public.rsvp_to_event($1)', [host.event]), /not available/);
    await assert.rejects(() => db.query('insert into public.saved_events (user_id, event_id) values ($1, $2)', [GUEST, host.event]), /row-level security/);
  });
});

await test('members cannot use the review, trust or mood admin functions, or set those fields', async () => {
  await as(HOST, async () => {
    for (const [sql, p] of [
      [`select public.admin_review_event($1, 'approved', '', 1)`, [host.event]],
      [`select public.admin_set_organiser_trusted($1, true, 'trust me please')`, [host.org]],
      [`select public.admin_decide_mood_suggestion($1, 'approved')`, [uid(1)]],
      [`update public.organisers set review_trusted = true where id = $1`, [host.org]],
      [`update public.events set review_status = 'approved' where id = $1`, [host.event]],
      [`insert into public.mood_library (name, cluster_id) values ('Sneaky', 'new')`, []],
    ]) {
      await assert.rejects(() => db.query(sql, p), /Admins only|permission denied|row-level security|review process/i, sql);
    }
  });
});

await test('admin review, trust and mood decisions work with 001, are audited, and are counted', async () => {
  const before = await as(ADMIN, () => scalar('select public.admin_overview()'));
  assert.equal(before.events_pending_review, 2);
  await approve(host.event);
  await approve(other.event);
  const suggestion = await as(HOST, () => scalar(`select public.suggest_mood($1, 'Candlelit', 'table', 'Invented test note.')`, [host.org]));
  await as(GUEST, () => assert.rejects(() => db.query(`update public.member_preferences set moods = '{Candlelit}'`), /not one of the options/));
  assert.equal((await as(ADMIN, () => scalar('select public.admin_overview()'))).mood_suggestions_pending, 1);
  await as(ADMIN, () => db.query(`select public.admin_decide_mood_suggestion($1, 'approved')`, [suggestion]));
  // An approved mood can now be saved as a preference.
  await as(GUEST, () => db.query(`update public.member_preferences set moods = '{Candlelit,Chill}'`));
  await as(ADMIN, () => db.query(`select public.admin_set_organiser_trusted($1, true, 'Reliable test host.')`, [host.org]));
  assert.equal(await scalar('select review_trusted from public.organisers where id = $1', [host.org]), true);
  const audit = await q('select action, entity_type, entity_id from public.audit_log');
  for (const [type, id] of [['organiser', host.org], ['event', host.event], ['mood_suggestion', suggestion]]) {
    assert.ok(audit.some(a => a.entity_type === type && a.entity_id === id && /^(moderation|mood)\./.test(a.action)), type);
  }
  const notes = await q(`select internal_note from public.moderation_actions where target_id = $1`, [host.org]);
  assert.ok(notes.some(n => /review: trusted/.test(n.internal_note)));
  const owner = await as(HOST, () => scalar('select public.export_my_data()'));
  assert.equal(owner.mood_suggestions.length, 1);
  assert.equal(owner.my_event_reviews.length, 2 - 1);
  assert.ok(!JSON.stringify(owner).includes('Reliable test host.'), 'the admin trust note leaked to the organiser');
});

await test('reports on real events and organisers are accepted, including suspected scam', async () => {
  await as(GUEST, () => db.query(`select public.submit_report('event', $1, 'suspected_scam', 'Invented test report.')`, [other.event]));
  await as(GUEST, async () => {
    await db.query(`select public.submit_report('event', $1, 'wrong_info')`, [host.event]);
    await db.query(`select public.submit_report('organiser', $1, 'impersonation')`, [host.org]);
  });
});

await test('a member can use organiser and discovery features before the export test', async () => {
  await as(GUEST, async () => {
    await db.query('insert into public.follows (user_id, organiser_id) values ($1, $2)', [GUEST, host.org]);
    await db.query('insert into public.saved_events (user_id, event_id) values ($1, $2)', [GUEST, host.event]);
    await db.query('select * from public.rsvp_to_event($1)', [host.event]);
    await db.query(`select public.log_interaction($1, 'view')`, [host.event]);
  });
});

await test('export includes a member’s rows from 002 and 003 and nobody else’s', async () => {
  const guest = await as(GUEST, () => scalar('select public.export_my_data()'));
  for (const k of ['follows', 'saved_events', 'rsvps', 'interactions']) assert.equal(guest[k].length, 1, k);
  assert.deepEqual(guest.my_events, []);
  const mine = await as(HOST, () => scalar('select public.export_my_data()'));
  assert.equal(mine.organisers.length, 1);
  assert.equal(mine.my_organiser_applications.length, 1);
  assert.equal(mine.my_events.length, 1);
  const text = JSON.stringify(mine);
  assert.ok(!text.includes(GUEST), 'a guest’s id leaked into the organiser export');
  assert.ok(!text.includes(guest.rsvps[0].ticket_code), 'a guest’s ticket leaked into the organiser export');
  assert.ok(!text.includes(other.event), 'another organiser’s event leaked');
});

await test('admin overview counts pending organisers once 002 is present', async () => {
  const o = await as(ADMIN, () => scalar('select public.admin_overview()'));
  assert.equal(o.organisers_pending, 0);
});

await test('after a paid event is pulled for checking, a member marked going cannot read its payment link', async () => {
  await db.exec('begin');
  try {
    await db.query(`update public.events set price_type = 'paid', price_kes = 100, ticket_url = 'https://pay.example/test' where id = $1`, [host.event]);
    assert.equal((await as(GUEST, () => q('select ticket_url from public.events where id = $1', [host.event]))).length, 1);
    await as(ADMIN, () => db.query(`select public.admin_review_event($1, 'changes_requested', 'Checking the payment link.')`, [host.event]));
    assert.equal((await as(GUEST, () => q('select ticket_url from public.events where id = $1', [host.event]))).length, 0);
  } finally { await db.exec('rollback'); }
});

await test('hiding first and then taking down keeps the payment link from a member marked going', async () => {
  await db.exec('begin');
  try {
    await db.query(`update public.events set price_type = 'paid', price_kes = 100, ticket_url = 'https://pay.example/test' where id = $1`, [host.event]);
    await as(ADMIN, () => db.query(`select public.admin_review_event($1, 'changes_requested', 'Checking the payment link.')`, [host.event]));
    await as(ADMIN, () => db.query(`select public.admin_cancel_event($1, 'Suspected scam in this test.')`, [host.event]));
    assert.equal((await as(GUEST, () => q('select ticket_url from public.events where id = $1', [host.event]))).length, 0);
  } finally { await db.exec('rollback'); }
});

// Reported, not failed (002/003 own this): taking an event down WITHOUT hiding it first.
{
  await db.exec('begin');
  await db.query(`update public.events set price_type = 'paid', price_kes = 100, ticket_url = 'https://pay.example/test' where id = $1`, [host.event]);
  await as(ADMIN, () => db.query(`select public.admin_cancel_event($1, 'Suspected scam in this test.')`, [host.event]));
  const seen = await as(GUEST, () => q('select ticket_url from public.events where id = $1', [host.event]));
  await db.exec('rollback');
  console.log(`  note  taken down directly (not hidden first): a member marked going can still read the payment link: ${seen.length && seen[0].ticket_url ? 'YES (gap)' : 'no'}`);
}

await test('a suspended member cannot create or change anything in any of the three migrations', async () => {
  await as(ADMIN, () => db.query(`select public.admin_set_user_status($1, 'suspended', 'Testing suspension.')`, [HOST]));
  await as(ADMIN, () => db.query(`select public.admin_set_user_status($1, 'suspended', 'Testing suspension.')`, [GUEST]));
  // Each attempt must either raise or change no rows.
  const attempts = [
    [HOST, `select public.suggest_mood($1, 'Rainy', 'new')`, [host.org]],
    [HOST, `select public.resubmit_event($1)`, [host.event]],
    [HOST, `update public.events set ticket_url = 'https://tickets.example/x' where id = $1`, [host.event]],
    [HOST, `update public.organisers set bio = 'x' where id = $1`, [host.org]],
    [HOST, `update public.events set about = 'x' where id = $1`, [host.event]],
    [HOST, `insert into public.events (organiser_id, title) values ($1, 'new')`, [host.org]],
    [HOST, `select public.set_event_tags($1, array['Outdoors'], array['Chill'])`, [host.event]],
    [HOST, `select public.cancel_event($1)`, [host.event]],
    [HOST, `delete from public.event_moods where event_id = $1`, [host.event]],
    [HOST, `insert into public.media (organiser_id, role, storage_path, mime_type, byte_size) values ($1, 'cover', $1::text || '/a.png', 'image/png', 10)`, [host.org]],
    [HOST, `insert into storage.objects (bucket_id, name) values ('organiser-media', $1::text || '/a.png')`, [host.org]],
    [HOST, `insert into public.organiser_members (organiser_id, user_id) values ($1, $2)`, [host.org, ADMIN]],
    [GUEST, `select public.apply_as_organiser('guest-studio', 'Guest Studio', 'individual', 'Invented hosting statement for tests.')`, []],
    [GUEST, `insert into public.follows (user_id, organiser_id) values ($1, $2)`, [GUEST, other.org]],
    [GUEST, `insert into public.saved_events (user_id, event_id) values ($1, $2)`, [GUEST, other.event]],
    [GUEST, `select * from public.rsvp_to_event($1)`, [other.event]],
    [GUEST, `select public.cancel_rsvp($1)`, [host.event]],
    [GUEST, `select public.log_interaction($1, 'share')`, [other.event]],
    [GUEST, `select public.record_feed_impressions('feed_others', 3)`, []],
    [GUEST, `select public.submit_report('event', $1, 'spam')`, [other.event]],
    [GUEST, `delete from public.follows where user_id = $1`, [GUEST]],
  ];
  const allowed = [];
  for (const [who, sql, params] of attempts) {
    await as(who, async () => {
      try {
        const r = await db.query(sql, params);
        const changed = /^\s*select/i.test(sql) ? 1 : r.affectedRows;
        if (changed) allowed.push(sql);
      } catch { /* refused */ }
    });
  }
  assert.deepEqual(allowed, [], 'suspended member was able to run:\n' + allowed.join('\n'));
});

// 003 lets a member remove their own saves and view history even while suspended (erasing, not publishing).
// This is reported, not failed: the owner should confirm it is wanted.
for (const t of ['saved_events', 'interactions']) {
  let n = 0;
  await db.exec('begin');
  await as(GUEST, async () => { try { n = (await db.query(`delete from public.${t} where user_id = $1`, [GUEST])).affectedRows; } catch {} });
  await db.exec('rollback');
  console.log(`  note  suspended member can delete own ${t}: ${n > 0 ? 'yes' : 'no'}`);
}

await test('a verified organiser with a live event and another member’s booking can delete their account', async () => {
  await as(HOST, () => db.query(`select public.delete_my_account('DELETE')`));
  for (const [t, col, val] of [['profiles', 'id', HOST], ['organisers', 'id', host.org], ['events', 'id', host.event],
    ['rsvps', 'event_id', host.event], ['follows', 'organiser_id', host.org]]) {
    assert.equal(Number(await scalar(`select count(*) from public.${t} where ${col} = $1`, [val])), 0, t);
  }
  assert.equal(Number(await scalar('select count(*) from public.events where id = $1', [other.event])), 1);
});

await test('a member with bookings, saves and history can delete their account', async () => {
  await as(GUEST, () => db.query(`select public.delete_my_account('DELETE')`));
  assert.equal(Number(await scalar('select count(*) from public.profiles where id = $1', [GUEST])), 0);
});

console.log(`\n${passed} passed, ${failed} failed`);
await db.close();
process.exit(failed ? 1 : 0);
