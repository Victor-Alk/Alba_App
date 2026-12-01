// Tests for backend/supabase/migrations/002_organisers.sql on top of the real 001, run in PGlite
// (Postgres in WebAssembly) against accounts_supabase_stub.sql. No Supabase project is needed or contacted.
//
// Install PGlite OUTSIDE the project folder (it syncs to a cloud drive), then point PGLITE_DIR at that folder:
//   mkdir -p /some/scratch/folder && cd /some/scratch/folder && npm install @electric-sql/pglite@0.6.1
//   PGLITE_DIR=/some/scratch/folder node "<project>/backend/tests/organisers_rls.test.mjs"
//
// Not covered here: the real Supabase Storage API (file size and MIME enforcement happen there, not in SQL),
// PostgREST, signed URLs, and true concurrency (PGlite is a single connection).
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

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
await db.exec(read('../supabase/migrations/001_core_accounts.sql'));
await db.exec(read('../supabase/migrations/002_organisers.sql'));

// ---------- helpers ----------
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [OWNER_A, OWNER_B, MEMBER, ADMIN, HELPER, OWNER_C] = [1, 2, 3, 4, 5, 6].map(uid);
const FANS = [11, 12, 13, 14, 15, 16, 17].map(uid);

async function signUp(id, name) {
  await db.query('insert into auth.users (id, raw_user_meta_data) values ($1, $2)',
    [id, JSON.stringify({ display_name: name })]);
}
// Run fn the way the API would: as the anon or authenticated role, with the JWT subject set.
async function as(who, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [who || '']);
  await db.exec(`set role ${who ? 'authenticated' : 'anon'}`);
  try { return await fn(); }
  finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
const scalar = async (sql, params) => Object.values(await one(sql, params) ?? {})[0];
const num = async (sql, params) => Number(await scalar(sql, params));
const affected = async (sql, params) => (await db.query(sql, params)).affectedRows ?? 0;
// The statement must fail, and for the expected reason.
async function denied(who, sql, params, pattern = /permission denied|row-level security/i) {
  await as(who, () => assert.rejects(() => db.query(sql, params), err => {
    assert.match(err.message, pattern, `wrong error for: ${sql}\n  got: ${err.message}`);
    return true;
  }, `expected to be refused: ${sql}`));
}
// RLS filters silently: the statement runs but must touch nothing.
async function touchesNothing(who, sql, params) {
  assert.equal(await as(who, () => affected(sql, params)), 0, `expected no rows to change: ${sql}`);
}

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok    ' + name); }
  catch (e) { failures.push([name, e]); console.log('  FAIL  ' + name + '\n        ' + e.message.split('\n').join('\n        ')); }
}

const TABLES = ['organisers', 'organiser_applications', 'organiser_members', 'places', 'place_claims', 'events',
  'event_categories', 'event_moods', 'event_audiences', 'event_access', 'media', 'follows', 'event_waitlist',
  'event_reviews', 'mood_library', 'mood_suggestions'];
const STATEMENT = 'We host small music evenings twice a month.';

for (const [id, name] of [[OWNER_A, 'Owner A'], [OWNER_B, 'Owner B'], [MEMBER, 'Member'], [ADMIN, 'Admin'],
  [HELPER, 'Helper'], [OWNER_C, 'Owner C'], ...FANS.map((f, i) => [f, 'Fan ' + (i + 1)])]) await signUp(id, name);
await db.query('insert into public.admins (user_id) values ($1)', [ADMIN]);

const apply = (who, handle, name = 'Test Room') => as(who, () => scalar(
  `select public.apply_as_organiser($1, $2, 'organisation', $3)`, [handle, name, STATEMENT]));
const decide = (org, status, reason = '') => as(ADMIN, () => db.query(
  'select public.admin_set_organiser_status($1, $2, $3)', [org, status, reason]));
async function draft(who, org, over = {}) {
  const row = {
    organiser_id: org, title: 'Listening Night', hook: 'A small room and a good record.',
    starts_at: new Date(Date.now() + 7 * 864e5).toISOString(), neighbourhood: 'Kilimani', capacity: 40, ...over,
  };
  const keys = Object.keys(row);
  return as(who, () => scalar(
    `insert into public.events (${keys}) values (${keys.map((_, i) => '$' + (i + 1))}) returning id`,
    keys.map(k => row[k])));
}
const tag = (who, ev, cats = ['Live Music'], moods = ['Cozy'], aud = ['solo']) => as(who, () => db.query(
  'select public.set_event_tags($1, $2, $3, $4)', [ev, cats, moods, aud]));
const publish = (who, ev) => as(who, () => db.query('select * from public.publish_event($1)', [ev]));
const seen = ev => scalar('select revision from public.events where id = $1', [ev]);
const review = async (ev, decision = 'approved', reason = '', stamp) => {
  const at = stamp === undefined ? await seen(ev) : stamp;
  return as(ADMIN, () => db.query('select public.admin_review_event($1, $2, $3, $4)', [ev, decision, reason, at]));
};
const reviewOf = ev => scalar('select review_status from public.events where id = $1', [ev]);
// Published and passed review, so it is public.
async function liveEvent(who, org, over) {
  const ev = await draft(who, org, over);
  await tag(who, ev);
  await publish(who, ev);
  if (await reviewOf(ev) !== 'approved') await review(ev);
  return ev;
}
const statusOf = ev => scalar('select status from public.events where id = $1', [ev]);
const sees = (who, table, where, params) => as(who, () => num(`select count(*) from public.${table} where ${where}`, params));

let orgA, orgB, draftA, liveA;

// ---------- structure ----------
await test('RLS is enabled on every table this migration creates', async () => {
  const rows = await q(`select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace
    and relname = any($1)`, [TABLES]);
  assert.equal(rows.length, TABLES.length);
  assert.deepEqual(rows.filter(r => !r.relrowsecurity), []);
});

await test('every SECURITY DEFINER function pins search_path', async () => {
  const bad = await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','private') and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`);
  assert.deepEqual(bad, []);
});

await test('anonymous visitors have no write grant on any table, and cannot run action functions', async () => {
  for (const t of TABLES) for (const p of ['INSERT', 'UPDATE', 'DELETE']) {
    assert.equal(await scalar(`select has_table_privilege('anon', $1, $2)`, ['public.' + t, p]), false, `${t} ${p}`);
  }
  const fns = await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') order by 1`);
  assert.deepEqual(fns.map(f => f.proname), ['can_read_media_object', 'can_read_organiser_private', 'can_view_event',
    'get_invite_event', 'is_active_user', 'is_admin', 'is_event_listed', 'is_event_publicly_viewable',
    'is_organiser_public', 'media_object_organiser', 'organiser_follower_count', 'organiser_places',
    'owns_organiser', 'valid_organiser_links']);
  assert.equal(await scalar(`select has_function_privilege('authenticated', 'public.waitlist_offer_next(uuid)', 'execute')`), false);
});

await test('the starting mood library matches data.js MOODS and the clusters in taxonomy.js', async () => {
  const d = await import(pathToFileURL(join(here, '../../web_app/js/data.js')).href);
  const t = await import(pathToFileURL(join(here, '../../web_app/js/taxonomy.js')).href);
  const rows = await q('select name, cluster_id from public.mood_library where active');
  assert.deepEqual(rows.map(r => r.name).sort(), [...d.MOODS].sort());
  for (const r of rows) {
    const cluster = t.CLUSTERS.find(c => c.tags.some(x => x.kind === 'mood' && x.values.includes(r.name)));
    assert.equal(r.cluster_id, cluster?.id, r.name);
  }
  const allowed = await scalar(`select pg_get_constraintdef(oid) from pg_constraint where conname = 'mood_library_cluster'`);
  for (const c of t.CLUSTERS) assert.ok(allowed.includes(`'${c.id}'`), c.id);
});

await test('database lists match web_app/js/data.js (categories, audiences, neighbourhoods)', async () => {
  const d = await import(pathToFileURL(join(here, '../../web_app/js/data.js')).href);
  for (const [constraint, values] of [
    ['event_categories_value', d.CATEGORIES],
    ['event_audiences_value', d.AUDIENCES.map(a => a.id)], ['events_neighbourhood', Object.keys(d.NEIGHBOURHOODS)]]) {
    const def = await scalar('select pg_get_constraintdef(oid) from pg_constraint where conname = $1', [constraint]);
    const inDb = [...def.matchAll(/'((?:[^']|'')*)'::text/g)].map(m => m[1].replace(/''/g, "'"));
    assert.deepEqual([...inDb].sort(), [...values].sort(), constraint);
  }
});

// ---------- one login, two roles ----------
await test('a member applies and stays a member; the organiser starts pending and is private', async () => {
  orgA = await apply(OWNER_A, 'room-a', 'Room A');
  assert.equal(await scalar('select status from public.organisers where id = $1', [orgA]), 'pending');
  assert.equal(await num('select count(*) from public.profiles where id = $1', [OWNER_A]), 1);
  assert.equal(await sees(OWNER_A, 'organisers', 'id = $1', [orgA]), 1);
  assert.equal(await sees(ADMIN, 'organisers', 'id = $1', [orgA]), 1);
  assert.equal(await sees(MEMBER, 'organisers', 'id = $1', [orgA]), 0);
  assert.equal(await sees(null, 'organisers', 'id = $1', [orgA]), 0);
  const mine = await as(OWNER_A, () => q('select * from public.my_organisers()'));
  assert.deepEqual([mine.length, mine[0].organiser_id, mine[0].relationship], [1, orgA, 'owner']);
});

await test('application rules: one per login, unique and unreserved handle, real statement, signed in', async () => {
  const call = `select public.apply_as_organiser($1, 'Another', 'individual', $2)`;
  await denied(OWNER_A, call, ['room-a2', STATEMENT], /organisers_one_per_owner/);
  await denied(OWNER_B, call, ['room-a', STATEMENT], /organisers_handle_key/);
  await denied(OWNER_B, call, ['admin', STATEMENT], /organisers_handle_reserved/);
  await denied(OWNER_B, call, ['Bad Handle!', STATEMENT], /organisers_handle_format/);
  await denied(OWNER_B, call, ['room-b', 'too short'], /statement_length/);
  await denied(null, call, ['room-n', STATEMENT]);
  assert.equal(await num('select count(*) from public.organisers where owner_id = $1', [OWNER_B]), 0,
    'a failed application must leave nothing behind');
});

await test('no direct insert; the owner cannot verify themselves or change handle or owner', async () => {
  await denied(MEMBER, `insert into public.organisers (owner_id, handle, name, status) values ($1,'sneaky','Sneaky','approved')`, [MEMBER]);
  await denied(OWNER_A, `update public.organisers set status = 'approved' where id = $1`, [orgA]);
  await denied(OWNER_A, `update public.organisers set handle = 'other-handle' where id = $1`, [orgA]);
  await denied(OWNER_A, `update public.organisers set owner_id = $1 where id = $2`, [MEMBER, orgA]);
  await denied(OWNER_A, `select public.admin_set_organiser_status($1, 'approved')`, [orgA], /Admins only/);
});

await test('owner_id is never readable through the API, so a business page does not expose the member account', async () => {
  await denied(null, 'select owner_id from public.organisers');
  await denied(MEMBER, 'select owner_id from public.organisers');
  await denied(MEMBER, 'select * from public.organisers');
});

await test('the application statement is private to the owner and admins', async () => {
  assert.equal(await sees(OWNER_A, 'organiser_applications', 'organiser_id = $1', [orgA]), 1);
  assert.equal(await sees(ADMIN, 'organiser_applications', 'organiser_id = $1', [orgA]), 1);
  assert.equal(await sees(MEMBER, 'organiser_applications', 'organiser_id = $1', [orgA]), 0);
  await denied(null, 'select * from public.organiser_applications');
});

await test('social links accept only known keys, bare handles and http(s) websites', async () => {
  const set = 'update public.organisers set links = $1 where id = $2';
  await as(OWNER_A, () => db.query(set, [JSON.stringify({ instagram: 'room.a', website: 'https://example.test/a' }), orgA]));
  for (const bad of [{ website: 'javascript:alert(1)' }, { instagram: 'https://evil.test' }, { phone: '123' }, { x: 5 }, []]) {
    await denied(OWNER_A, set, [JSON.stringify(bad), orgA], /organisers_links_valid/);
  }
});

// ---------- verification before publishing ----------
await test('an unverified organiser can save and tag a draft but cannot publish it, by any route', async () => {
  draftA = await draft(OWNER_A, orgA);
  await tag(OWNER_A, draftA);
  await denied(OWNER_A, 'select public.publish_event($1)', [draftA], /verified organiser/);
  await denied(OWNER_A, `update public.events set status = 'live' where id = $1`, [draftA], /verified organiser/);
  await denied(OWNER_A, `insert into public.events (organiser_id, title, status) values ($1, 'x', 'live')`, [orgA],
    /must start as a draft|row-level security/);
  // The invariant also binds server-side writers, not only API users.
  await assert.rejects(() => db.query(`update public.events set status = 'live' where id = $1`, [draftA]), /verified organiser/);
  assert.equal(await statusOf(draftA), 'draft');
});

await test('admin decisions need a reason, follow the allowed transitions, and are recorded and notified', async () => {
  await denied(ADMIN, `select public.admin_set_organiser_status($1, 'rejected', 'no')`, [orgA], /at least 5/);
  await denied(ADMIN, `select public.admin_set_organiser_status($1, 'suspended', 'because reasons')`, [orgA], /Cannot change/);
  await denied(ADMIN, `select public.admin_set_organiser_status($1, null, 'because reasons')`, [orgA], /Cannot change/);
  await decide(orgA, 'rejected', 'Tell us more about the venue.');
  await denied(OWNER_B, 'select public.resubmit_organiser_application($1, $2)', [orgA, STATEMENT], /Only the owner/);
  await as(OWNER_A, () => db.query('select public.resubmit_organiser_application($1, $2)', [orgA, STATEMENT + ' In Kilimani.']));
  assert.equal(await scalar('select status from public.organisers where id = $1', [orgA]), 'pending');
  await denied(OWNER_A, 'select public.resubmit_organiser_application($1, $2)', [orgA, STATEMENT], /Only a rejected/);
  await decide(orgA, 'approved');
  assert.ok(await scalar('select verified_at from public.organisers where id = $1', [orgA]));
  assert.deepEqual((await q(`select action from public.moderation_actions where target_id = $1 order by created_at, action`, [orgA]))
    .map(r => r.action).sort(), ['approve_organiser', 'reject_organiser']);
  assert.ok(await num(`select count(*) from public.audit_log where action = 'moderation.approve_organiser'`) > 0);
  assert.equal(await num(`select count(*) from public.notifications where user_id = $1 and kind = 'organiser'`, [OWNER_A]), 2);
});

await test('an administrator cannot verify their own organiser account', async () => {
  const own = await apply(ADMIN, 'admin-side-room', 'Admin Side Room');
  await denied(ADMIN, `select public.admin_set_organiser_status($1, 'approved')`, [own], /their own/);
});

await test('publishing needs every required field', async () => {
  const blanks = { hook: '', starts_at: null, neighbourhood: null, capacity: null };
  for (const [field, value] of Object.entries(blanks)) {
    const ev = await draft(OWNER_A, orgA, { [field]: value });
    await tag(OWNER_A, ev);
    await denied(OWNER_A, 'select public.publish_event($1)', [ev], new RegExp(`Missing: .*${field}`));
  }
  const untagged = await draft(OWNER_A, orgA);
  await denied(OWNER_A, 'select public.publish_event($1)', [untagged], /Missing: category, mood/);
  const unpaid = await draft(OWNER_A, orgA, { price_type: 'paid', price_kes: 0 });
  await tag(OWNER_A, unpaid);
  await denied(OWNER_A, 'select public.publish_event($1)', [unpaid], /Missing: price_kes/);
});

await test('price, capacity, neighbourhood and tag values are constrained', async () => {
  const ins = 'insert into public.events (organiser_id, title, price_type, price_kes) values ($1, $2, $3, $4)';
  await denied(OWNER_A, ins, [orgA, 'x', 'free', 500], /events_price_matches_type/);
  await denied(OWNER_A, ins, [orgA, 'x', 'paid', -1], /events_price_range/);
  await denied(OWNER_A, `insert into public.events (organiser_id, title, neighbourhood) values ($1,'x','Atlantis')`, [orgA], /events_neighbourhood/);
  await denied(OWNER_A, `insert into public.events (organiser_id, title, capacity) values ($1,'x',0)`, [orgA], /events_capacity_range/);
  await denied(OWNER_A, `select public.set_event_tags($1, array['Fireworks'], array['Cozy'])`, [draftA], /event_categories_value/);
});

await test('a past start time and group-only visibility cannot be published', async () => {
  const past = await draft(OWNER_A, orgA, { starts_at: new Date(Date.now() - 3600e3).toISOString() });
  await tag(OWNER_A, past);
  await denied(OWNER_A, 'select public.publish_event($1)', [past], /must be in the future/);
  const grp = await draft(OWNER_A, orgA, { visibility: 'group' });
  await tag(OWNER_A, grp);
  await denied(OWNER_A, 'select public.publish_event($1)', [grp], /Group-only/);
});

await test('a verified organiser publishes a complete event; it stays private until review approves it', async () => {
  assert.equal(await sees(null, 'events', 'id = $1', [draftA]), 0, 'drafts are private');
  assert.equal(await sees(null, 'event_categories', 'event_id = $1', [draftA]), 0);
  await publish(OWNER_A, draftA);
  liveA = draftA;
  assert.equal(await statusOf(liveA), 'live');
  assert.equal(await reviewOf(liveA), 'pending_review');
  assert.ok(await scalar('select published_at from public.events where id = $1', [liveA]));
  for (const who of [null, MEMBER]) {
    assert.equal(await sees(who, 'events', 'id = $1', [liveA]), 0);
    assert.equal(await sees(who, 'event_categories', 'event_id = $1', [liveA]), 0);
  }
  assert.equal(await scalar('select public.is_event_listed($1)', [liveA]), false);
  assert.equal(await sees(OWNER_A, 'events', 'id = $1', [liveA]), 1);
  assert.equal(await sees(ADMIN, 'events', `id = $1 and review_status = 'pending_review'`, [liveA]), 1);
  await review(liveA);
  assert.equal(await sees(null, 'events', 'id = $1', [liveA]), 1);
  assert.equal(await sees(null, 'event_categories', 'event_id = $1', [liveA]), 1);
  assert.equal(await scalar('select public.is_event_listed($1)', [liveA]), true);
});

// ---------- one organiser cannot touch another's things ----------
await test('another verified organiser cannot read drafts or change, tag, publish, cancel or delete events', async () => {
  orgB = await apply(OWNER_B, 'room-b', 'Room B');
  await decide(orgB, 'approved');
  const secret = await draft(OWNER_A, orgA);
  await tag(OWNER_A, secret);
  for (const who of [OWNER_B, MEMBER]) {
    assert.equal(await sees(who, 'events', 'id = $1', [secret]), 0);
    assert.equal(await sees(who, 'event_moods', 'event_id = $1', [secret]), 0);
    await touchesNothing(who, `update public.events set title = 'Hijacked' where id = $1`, [secret]);
    await touchesNothing(who, `update public.events set title = 'Hijacked' where id = $1`, [liveA]);
    await touchesNothing(who, 'delete from public.events where id = $1', [secret]);
    await touchesNothing(who, 'delete from public.event_categories where event_id = $1', [liveA]);
    await denied(who, 'select public.publish_event($1)', [secret], /No draft you can publish/);
    await denied(who, 'select public.cancel_event($1)', [liveA], /No live event you can cancel/);
    await denied(who, `select public.set_event_tags($1, array['Wellness'], array['Chill'])`, [liveA], /cannot change/);
    await denied(who, `insert into public.event_moods (event_id, mood) values ($1, 'Chill')`, [liveA]);
    await denied(who, `insert into public.events (organiser_id, title) values ($1, 'Planted')`, [orgA]);
    await touchesNothing(who, `update public.organisers set name = 'Hijacked' where id = $1`, [orgA]);
  }
  await denied(OWNER_B, 'update public.events set organiser_id = $1 where id = $2', [orgB, secret]);
  assert.equal(await scalar('select title from public.events where id = $1', [liveA]), 'Listening Night');
  assert.equal(await statusOf(secret), 'draft');
});

await test('anonymous visitors cannot write', async () => {
  await denied(null, `insert into public.events (organiser_id, title) values ($1, 'x')`, [orgA]);
  await denied(null, `update public.events set title = 'x' where id = $1`, [liveA]);
  await denied(null, 'delete from public.events where id = $1', [liveA]);
});

// ---------- draft -> live -> cancelled ----------
await test('a live event cannot go back to draft or be deleted; drafts cannot be cancelled but can be deleted', async () => {
  await denied(OWNER_A, `update public.events set status = 'draft' where id = $1`, [liveA], /cannot change from live to draft/);
  await touchesNothing(OWNER_A, 'delete from public.events where id = $1', [liveA]);
  const d = await draft(OWNER_A, orgA);
  await denied(OWNER_A, `update public.events set status = 'cancelled' where id = $1`, [d], /cannot change from draft to cancelled/);
  assert.equal(await as(OWNER_A, () => affected('delete from public.events where id = $1', [d])), 1);
});

await test('a live event stays complete: edits are allowed, blanking required fields is not', async () => {
  await as(OWNER_A, () => db.query(`update public.events set title = 'Listening Night II' where id = $1`, [liveA]));
  await denied(OWNER_A, `update public.events set hook = '' where id = $1`, [liveA], /Missing: hook/);
  await denied(OWNER_A, `update public.events set capacity = null where id = $1`, [liveA], /Missing: capacity/);
  await denied(OWNER_A, `update public.events set visibility = 'group' where id = $1`, [liveA], /Group-only/);
  await denied(OWNER_A, `update public.events set starts_at = now() - interval '1 day' where id = $1`, [liveA], /into the past/);
  await denied(OWNER_A, 'delete from public.event_categories where event_id = $1', [liveA], /at least one category and one mood/);
  await denied(OWNER_A, `select public.set_event_tags($1, array[]::text[], array['Cozy'])`, [liveA], /at least one category/);
  await tag(OWNER_A, liveA, ['Nightlife', 'Nightlife', 'Live Music'], ['Lively'], []);
  assert.equal(await num('select count(*) from public.event_categories where event_id = $1', [liveA]), 2);
  assert.equal(await reviewOf(liveA), 'pending_review', 'the new title has not been checked yet');
  await review(liveA);
});

await test('cancelling is final; a cancelled public event stays visible so people learn it is off', async () => {
  const ev = await liveEvent(OWNER_A, orgA);
  await as(OWNER_A, () => db.query(`select * from public.cancel_event($1, 'Venue flooded')`, [ev]));
  assert.equal(await statusOf(ev), 'cancelled');
  assert.ok(await scalar('select cancelled_at from public.events where id = $1', [ev]));
  assert.equal(await sees(null, 'events', 'id = $1', [ev]), 1);
  assert.equal(await scalar('select public.is_event_listed($1)', [ev]), false);
  await denied(OWNER_A, `update public.events set status = 'live' where id = $1`, [ev], /cancelled event cannot be changed/);
  await denied(OWNER_A, `update public.events set title = 'x' where id = $1`, [ev], /cancelled event cannot be changed/);
  await denied(OWNER_A, `select public.set_event_tags($1, array['Wellness'], array['Chill'])`, [ev], /cannot change/);
  await touchesNothing(OWNER_A, 'delete from public.events where id = $1', [ev]);
});

await test('a finished event is frozen', async () => {
  const ev = await liveEvent(OWNER_A, orgA);
  await db.query(`update public.events set starts_at = now() - interval '2 days' where id = $1`, [ev]); // server backfill
  await denied(OWNER_A, `update public.events set title = 'Rewritten history' where id = $1`, [ev], /finished event/);
  await denied(OWNER_A, 'select public.cancel_event($1)', [ev], /finished event/);
  await denied(OWNER_A, `select public.set_event_tags($1, array['Wellness'], array['Chill'])`, [ev], /cannot change/);
});

// ---------- suspension ----------
await test('suspension hides the page and events; the owner can still cancel and work on drafts, not publish or edit', async () => {
  const keep = await liveEvent(OWNER_A, orgA);
  const wip = await draft(OWNER_A, orgA);
  await tag(OWNER_A, wip);
  await decide(orgA, 'suspended', 'Reports under review.');
  assert.equal(await sees(null, 'organisers', 'id = $1', [orgA]), 0);
  assert.equal(await sees(null, 'events', 'organiser_id = $1', [orgA]), 0);
  assert.equal(await sees(MEMBER, 'event_categories', 'event_id = $1', [keep]), 0);
  await denied(OWNER_A, 'select public.publish_event($1)', [wip], /verified organiser/);
  await denied(OWNER_A, `update public.events set title = 'x' where id = $1`, [keep], /can only be cancelled/);
  await denied(OWNER_A, `select public.set_event_tags($1, array['Wellness'], array['Chill'])`, [keep], /cannot change/);
  await as(OWNER_A, () => db.query(`update public.events set title = 'Draft still editable' where id = $1`, [wip]));
  await as(OWNER_A, () => db.query('select * from public.cancel_event($1)', [keep]));
  await decide(orgA, 'approved');
  assert.equal(await sees(null, 'events', 'id = $1', [liveA]), 1);
});

await test('a suspended member account cannot run its organiser, and its page is hidden', async () => {
  await as(ADMIN, () => db.query(`select public.admin_set_user_status($1, 'suspended', 'Abuse reports')`, [OWNER_B]));
  const d = 'insert into public.events (organiser_id, title) values ($1, $2)';
  await denied(OWNER_B, d, [orgB, 'x']);
  await touchesNothing(OWNER_B, `update public.organisers set bio = 'x' where id = $1`, [orgB]);
  await denied(OWNER_B, `select public.claim_place($1, gen_random_uuid())`, [orgB], /Only the owner/);
  assert.equal(await sees(null, 'organisers', 'id = $1', [orgB]), 0);
  await denied(MEMBER, 'insert into public.follows (user_id, organiser_id) values ($1, $2)', [MEMBER, orgB]);
  await as(ADMIN, () => db.query(`select public.admin_set_user_status($1, 'active')`, [OWNER_B]));
  assert.equal(await sees(null, 'organisers', 'id = $1', [orgB]), 1);
});

// ---------- invite only ----------
await test('invite-only events are reachable only with the code', async () => {
  const ev = await liveEvent(OWNER_A, orgA, { visibility: 'invite' });
  assert.equal(await sees(null, 'events', 'id = $1', [ev]), 0);
  assert.equal(await sees(MEMBER, 'events', 'id = $1', [ev]), 0);
  assert.equal(await sees(MEMBER, 'event_access', 'event_id = $1', [ev]), 0);
  const code = await as(OWNER_A, () => scalar('select invite_code from public.event_access where event_id = $1', [ev]));
  assert.match(code, /^[0-9a-f]{32}$/);
  const open = c => as(null, () => scalar('select public.get_invite_event($1, $2)', [ev, c]));
  assert.equal((await open(code)).title, 'Listening Night');
  assert.deepEqual((await open(code)).categories, ['Live Music']);
  assert.equal(await open('wrong'), null);
  assert.equal(await open(null), null);
  await denied(OWNER_B, 'select public.rotate_invite_code($1)', [ev], /cannot change/);
  const fresh = await as(OWNER_A, () => scalar('select public.rotate_invite_code($1)', [ev]));
  assert.equal(await open(code), null);
  assert.ok(await open(fresh));
});

// ---------- ticket links and payment details ----------
await test('ticket links: http or https only, real host, no user@host trick', async () => {
  const set = 'update public.events set ticket_url = $1 where id = $2';
  const d = await draft(OWNER_A, orgA);
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://example.test/a', 'https://localhost/pay',
    'https://paybank.example.com@evil.test/x', 'https://exa mple.test', '//example.test', 'example.test/tickets',
    'https://\u0440aypal.test/x', 'https://example.test/' + 'a'.repeat(500)]) {
    await denied(OWNER_A, set, [bad, d], /events_ticket_url/);
  }
  for (const good of ['https://example.test/tickets/1?ref=ca#buy', 'http://tickets.example.co.ke', 'https://example.test:8443/a@b']) {
    await as(OWNER_A, () => db.query(set, [good, d]));
  }
});

await test('payment details refuse card numbers, PINs and passwords but accept till or paybill instructions', async () => {
  const set = 'update public.events set payment_details = $1 where id = $2';
  const d = await draft(OWNER_A, orgA);
  for (const bad of ['Card 4111 1111 1111 1111', 'send to 4111-1111-1111-1111 thanks', '5555555555554444',
    'Use PIN 4821', 'my pin is: 0000', 'CVV 123', 'password: hunter2', 'passcode = abc123']) {
    await denied(OWNER_A, set, [bad, d], /events_payment_details_safe/);
  }
  await denied(OWNER_A, set, ['x'.repeat(501), d], /events_payment_details_length/);
  for (const good of ['Buy Goods till 123456. Show the confirmation at the door.', 'Paybill 400200, account NIGHT-12',
    'Pay at the door, cash or M-Pesa. We never ask for your PIN.', 'Drop a pin and we will meet you. Gate 12.']) {
    await as(OWNER_A, () => db.query(set, [good, d]));
  }
});

await test('a paid event needs a ticket link or payment details before it can be published, and to stay live', async () => {
  const ev = await draft(OWNER_A, orgA, { price_type: 'paid', price_kes: 1500 });
  await tag(OWNER_A, ev);
  await denied(OWNER_A, 'select public.publish_event($1)', [ev], /ticket_url or payment_details/);
  await as(OWNER_A, () => db.query(`update public.events set payment_details = 'Pay at the door.' where id = $1`, [ev]));
  await publish(OWNER_A, ev);
  await denied(OWNER_A, `update public.events set payment_details = '   ' where id = $1`, [ev], /ticket_url or payment_details/);
  const linked = await draft(OWNER_A, orgA, { price_type: 'paid', price_kes: 500, ticket_url: 'https://example.test/t' });
  await tag(OWNER_A, linked);
  await publish(OWNER_A, linked);
});

// ---------- review ----------
await test('only the review process changes review status, and only admins review', async () => {
  const ev = await draft(OWNER_A, orgA);
  await tag(OWNER_A, ev);
  await publish(OWNER_A, ev);
  await denied(OWNER_A, `update public.events set review_status = 'approved' where id = $1`, [ev]);
  await denied(OWNER_A, `insert into public.events (organiser_id, title, review_status) values ($1, 'x', 'approved')`, [orgA]);
  await denied(OWNER_A, `select public.admin_review_event($1, 'approved', '', 1)`, [ev], /Admins only/);
  await denied(OWNER_B, `select public.admin_review_event($1, 'approved', '', 1)`, [ev], /Admins only/);
  await denied(OWNER_A, 'update public.events set revision = 1 where id = $1', [ev]);
  await assert.rejects(() => review(ev, 'approved', '', null), /changed after you opened it/);
  await assert.rejects(() => review(ev, 'pending_review'), /Cannot change review status/);
  await assert.rejects(() => review(ev, 'changes_requested', 'no'), /5 to 500/);
});

await test('approval is refused if the organiser changed the event after the reviewer read it', async () => {
  const ev = await draft(OWNER_A, orgA, { ticket_url: 'https://good.example.test/t' });
  await tag(OWNER_A, ev);
  await publish(OWNER_A, ev);
  const read = await seen(ev);
  await as(OWNER_A, () => db.query(`update public.events set ticket_url = 'https://swapped.example.test/t' where id = $1`, [ev]));
  await assert.rejects(() => review(ev, 'approved', '', read), /changed after you opened it/);
  assert.equal(await reviewOf(ev), 'pending_review');
  await review(ev);
  assert.equal(await sees(null, 'events', 'id = $1', [ev]), 1);
});

await test('changes requested: private note, hidden from the public, sent back by the organiser', async () => {
  const ev = await draft(OWNER_A, orgA);
  await tag(OWNER_A, ev);
  await publish(OWNER_A, ev);
  await denied(OWNER_A, 'select public.resubmit_event($1)', [ev], /Only an event with requested changes/);
  await review(ev, 'changes_requested', 'Add the real start time.');
  assert.equal(await sees(null, 'events', 'id = $1', [ev]), 0);
  assert.equal(await as(OWNER_A, () => scalar('select note from public.event_reviews where event_id = $1', [ev])), 'Add the real start time.');
  assert.equal(await sees(MEMBER, 'event_reviews', 'event_id = $1', [ev]), 0);
  await denied(null, 'select * from public.event_reviews');
  await as(OWNER_A, () => db.query(`update public.events set title = 'Fixed' where id = $1`, [ev]));
  assert.equal(await reviewOf(ev), 'changes_requested', 'an edit alone does not resubmit');
  await denied(OWNER_B, 'select public.resubmit_event($1)', [ev], /cannot change/);
  await as(OWNER_A, () => db.query('select public.resubmit_event($1)', [ev]));
  assert.equal(await reviewOf(ev), 'pending_review');
  assert.equal(await sees(OWNER_A, 'event_reviews', 'event_id = $1', [ev]), 0, 'the old note is cleared');
  await review(ev);
  assert.equal(await sees(null, 'events', 'id = $1', [ev]), 1);
  assert.ok(await num(`select count(*) from public.notifications where user_id = $1 and title like 'Changes requested%'`, [OWNER_A]) >= 1);
});

await test('changing the ticket link or payment details sends an approved event back to review, and is logged', async () => {
  for (const [column, value] of [['ticket_url', 'https://new.example.test/pay'], ['payment_details', 'Send to till 999999']]) {
    const ev = await liveEvent(OWNER_A, orgA, { price_type: 'paid', price_kes: 900, ticket_url: 'https://old.example.test/t' });
    await as(OWNER_A, () => db.query(`update public.events set capacity = 31 where id = $1`, [ev]));
    assert.equal(await reviewOf(ev), 'approved', 'changing capacity stays approved');
    await as(OWNER_A, () => db.query(`update public.events set ${column} = $1 where id = $2`, [value, ev]));
    assert.equal(await reviewOf(ev), 'pending_review', column);
    assert.equal(await sees(null, 'events', 'id = $1', [ev]), 0);
    assert.equal(await num(`select count(*) from public.audit_log where action = 'event.payment_fields_changed' and entity_id = $1`, [ev]), 1);
  }
  // The same rule binds server-side writers.
  const ev = await liveEvent(OWNER_A, orgA);
  await db.query(`update public.events set ticket_url = 'https://server.example.test' where id = $1`, [ev]);
  assert.equal(await reviewOf(ev), 'pending_review');
});

await test('changing what people are told sends an approved event back to review', async () => {
  for (const set of [`title = 'A different night'`, `hook = 'A new hook'`, `about = 'New description'`, `venue = 'Another room'`,
    `neighbourhood = 'Karen'`, `starts_at = starts_at + interval '1 day', ends_at = null`]) {
    const ev = await liveEvent(OWNER_A, orgA);
    await as(OWNER_A, () => db.query(`update public.events set ${set} where id = $1`, [ev]));
    assert.equal(await reviewOf(ev), 'pending_review', set);
    await db.query('delete from public.events where id = $1', [ev]);
  }
});

await test('an admin can pull an approved event back into changes requested', async () => {
  const ev = await liveEvent(OWNER_A, orgA);
  await review(ev, 'changes_requested', 'A member reported the ticket link.');
  assert.equal(await sees(null, 'events', 'id = $1', [ev]), 0);
});

await test('invite-only events are also held for review', async () => {
  const ev = await draft(OWNER_A, orgA, { visibility: 'invite' });
  await tag(OWNER_A, ev);
  await publish(OWNER_A, ev);
  const code = await scalar('select invite_code from public.event_access where event_id = $1', [ev]);
  assert.equal(await as(null, () => scalar('select public.get_invite_event($1, $2)', [ev, code])), null);
  await review(ev);
  assert.ok(await as(null, () => scalar('select public.get_invite_event($1, $2)', [ev, code])));
});

await test('only an admin can mark an organiser trusted; trusted events skip review until trust ends', async () => {
  const trust = 'select public.admin_set_organiser_trusted($1, $2, $3)';
  await denied(OWNER_A, trust, [orgA, true, 'I trust myself'], /Admins only/);
  await denied(OWNER_A, 'update public.organisers set review_trusted = true where id = $1', [orgA]);
  await denied(null, 'select review_trusted from public.organisers');
  await denied(ADMIN, trust, [orgA, true, 'no'], /5 to 500/);
  await as(ADMIN, () => db.query(trust, [orgA, true, 'Long record of good events']));
  assert.equal((await as(OWNER_A, () => one('select review_trusted from public.my_organisers()'))).review_trusted, true);
  const ev = await draft(OWNER_A, orgA);
  await tag(OWNER_A, ev);
  await publish(OWNER_A, ev);
  assert.equal(await reviewOf(ev), 'approved');
  await as(OWNER_A, () => db.query(`update public.events set ticket_url = 'https://trusted.example.test' where id = $1`, [ev]));
  assert.equal(await reviewOf(ev), 'approved');
  await decide(orgA, 'suspended', 'Checking a report.');
  await decide(orgA, 'approved');
  assert.equal(await scalar('select review_trusted from public.organisers where id = $1', [orgA]), false,
    'suspension removes trust');
  await as(OWNER_A, () => db.query(`update public.events set ticket_url = 'https://later.example.test' where id = $1`, [ev]));
  assert.equal(await reviewOf(ev), 'pending_review');
});

// ---------- mood library ----------
await test('moods come from the library; organisers cannot add to it', async () => {
  assert.equal(await as(null, () => num('select count(*) from public.mood_library')), 15);
  await denied(OWNER_A, `insert into public.mood_library (name, cluster_id) values ('Rowdy', 'turn-up')`, [], /row-level security/);
  await touchesNothing(OWNER_A, 'update public.mood_library set active = false', []);
  const d = await draft(OWNER_A, orgA);
  await denied(OWNER_A, `select public.set_event_tags($1, array['Sport'], array['Rowdy'])`, [d], /row-level security|foreign key/);
  await tag(OWNER_A, d, ['Sport', 'Markets', 'Theatre', 'Film & Talks'], ['Social', 'Slow Sunday']);
});

await test('a suggested mood is usable only after an admin approves it', async () => {
  const sql = `select public.suggest_mood($1, $2, $3, 'Because')`;
  const d = await draft(OWNER_A, orgA);
  await denied(OWNER_B, sql, [orgA, 'Rowdy', 'turn-up'], /cannot suggest/);
  await denied(OWNER_A, sql, [orgA, 'chill', 'slow-down'], /already in the library/);
  await denied(OWNER_A, sql, [orgA, 'Buy now www.example.test', 'new'], /mood_suggestions_name_format/);
  await denied(OWNER_A, sql, [orgA, 'Rowdy', 'nowhere'], /mood_suggestions_cluster/);
  const id = await as(OWNER_A, () => scalar(sql, [orgA, '  Candle   lit ', 'table']));
  const other = await as(OWNER_B, () => scalar(sql, [orgB, 'candle lit', 'table']));
  assert.equal(await sees(OWNER_B, 'mood_suggestions', 'id = $1', [id]), 0);
  assert.equal(await sees(MEMBER, 'mood_suggestions', 'id = $1', [id]), 0);
  await denied(OWNER_A, `update public.mood_suggestions set status = 'approved' where id = $1`, [id]);
  await denied(OWNER_A, `select public.admin_decide_mood_suggestion($1, 'approved')`, [id], /Admins only/);
  await denied(OWNER_A, `select public.set_event_tags($1, array['Sport'], array['Candle lit'])`, [d], /row-level security|foreign key/);
  await as(ADMIN, () => db.query(`select public.admin_decide_mood_suggestion($1, 'approved', '', 'Candlelit')`, [id]));
  await tag(OWNER_A, d, ['Food & Drink'], ['Candlelit']);
  assert.equal(await scalar('select cluster_id from public.mood_library where name = $1', ['Candlelit']), 'table');
  assert.equal(await scalar('select status from public.mood_suggestions where id = $1', [other]), 'pending',
    'another organiser’s suggestion is decided separately');
  await denied(ADMIN, `select public.admin_decide_mood_suggestion($1, 'declined', 'no')`, [other], /at least 5/);
  await as(ADMIN, () => db.query(`select public.admin_decide_mood_suggestion($1, 'declined', 'We added Candlelit instead')`, [other]));
  const open = await as(OWNER_B, () => scalar('select public.suggest_mood($1, $2)', [orgB, 'Rainy day']));
  await denied(ADMIN, `select public.admin_decide_mood_suggestion($1, 'approved')`, [open], /Choose a cluster/);
  await as(ADMIN, () => db.query(`select public.admin_decide_mood_suggestion($1, 'approved', '', null, 'slow-down')`, [open]));
  for (const n of ['One', 'Two', 'Three', 'Four', 'Five']) await as(OWNER_A, () => db.query(sql, [orgA, 'Mood ' + n, 'new']));
  await denied(OWNER_A, sql, [orgA, 'Mood Six', 'new'], /At most 5/);
});

await test('a retired mood cannot be newly applied', async () => {
  await as(ADMIN, () => db.query(`update public.mood_library set active = false where name = 'Candlelit'`));
  const d = await draft(OWNER_A, orgA);
  await denied(OWNER_A, `select public.set_event_tags($1, array['Food & Drink'], array['Candlelit'])`, [d], /row-level security/);
});

// ---------- team ----------
await test('team access needs consent, grants only the flags given, and cannot be self-granted', async () => {
  const invite = 'insert into public.organiser_members (organiser_id, user_id, can_manage_events, status) values ($1,$2,$3,$4)';
  await denied(HELPER, invite, [orgA, HELPER, true, 'invited']);
  await denied(OWNER_B, invite, [orgA, HELPER, true, 'invited']);
  await denied(OWNER_A, invite, [orgA, HELPER, true, 'active'], /accept an invitation/);
  await as(OWNER_A, () => db.query(invite, [orgA, HELPER, true, 'invited']));
  await denied(HELPER, 'insert into public.events (organiser_id, title) values ($1, $2)', [orgA, 'before accepting']);
  assert.equal(await sees(HELPER, 'events', 'organiser_id = $1 and status = $2', [orgA, 'draft']), 0);
  await denied(OWNER_A, `update public.organiser_members set status = 'active' where user_id = $1`, [HELPER], /Only the invited person/);
  await denied(HELPER, `update public.organiser_members set status = 'active', can_view_analytics = true where user_id = $1`,
    [HELPER], /only accept your invitation/);
  await as(HELPER, () => db.query(`update public.organiser_members set status = 'active' where user_id = $1`, [HELPER]));
  await denied(HELPER, 'update public.organiser_members set can_view_analytics = true where user_id = $1', [HELPER], /only accept/);
  const ev = await draft(HELPER, orgA, { title: 'Helper draft' });
  await tag(HELPER, ev);
  await publish(HELPER, ev);
  assert.equal(await as(HELPER, () => scalar('select public.can_view_organiser_analytics($1)', [orgA])), false);
  assert.equal(await as(OWNER_A, () => scalar('select public.can_view_organiser_analytics($1)', [orgA])), true);
  assert.equal(await as(OWNER_B, () => scalar('select public.can_view_organiser_analytics($1)', [orgA])), false);
  await touchesNothing(HELPER, `update public.organisers set name = 'Helper takeover' where id = $1`, [orgA]);
  await denied(HELPER, 'select public.claim_place($1, gen_random_uuid())', [orgA], /Only the owner/);
  await denied(HELPER, 'select * from public.draft_nothing', [], /does not exist/);
  assert.equal(await sees(HELPER, 'organiser_applications', 'organiser_id = $1', [orgA]), 0);
  assert.equal(await as(HELPER, () => affected('delete from public.organiser_members where user_id = $1', [HELPER])), 1);
  await denied(HELPER, 'insert into public.events (organiser_id, title) values ($1, $2)', [orgA, 'after leaving']);
});

// ---------- media and storage ----------
const path = (org, n, ext = 'jpg') => `${org}/${n}.${ext}`;
const addMedia = (who, org, role, name, over = {}) => {
  const row = { organiser_id: org, role, storage_path: path(org, name), mime_type: 'image/jpeg', byte_size: 200000, ...over };
  const keys = Object.keys(row);
  return as(who, () => scalar(`insert into public.media (${keys}) values (${keys.map((_, i) => '$' + (i + 1))}) returning id`,
    keys.map(k => row[k])));
};

await test('media rules: own folder, allowed types, 5 MB, one cover, 12 gallery and 6 event photos', async () => {
  await addMedia(OWNER_A, orgA, 'cover', 'cover');
  await assert.rejects(() => addMedia(OWNER_A, orgA, 'cover', 'cover2'), /media_one_cover/);
  await assert.rejects(() => addMedia(OWNER_A, orgA, 'gallery', 'g', { storage_path: path(orgB, 'g') }), /media_path_in_own_folder/);
  await assert.rejects(() => addMedia(OWNER_A, orgA, 'gallery', 'g', { storage_path: `${orgA}/../${orgB}/g.jpg` }), /media_path_in_own_folder/);
  await assert.rejects(() => addMedia(OWNER_A, orgA, 'gallery', 'g', { mime_type: 'image/svg+xml' }), /media_mime/);
  await assert.rejects(() => addMedia(OWNER_A, orgA, 'gallery', 'g', { byte_size: 5242881 }), /media_byte_size/);
  for (let i = 0; i < 12; i++) await addMedia(OWNER_A, orgA, 'gallery', 'gal' + i);
  await assert.rejects(() => addMedia(OWNER_A, orgA, 'gallery', 'gal12'), /at most 12/);
  for (let i = 0; i < 6; i++) await addMedia(OWNER_A, orgA, 'event', 'ev' + i, { event_id: liveA });
  await assert.rejects(() => addMedia(OWNER_A, orgA, 'event', 'ev6', { event_id: liveA }), /at most 6/);
  await assert.rejects(() => addMedia(OWNER_A, orgA, 'event', 'noevent'), /media_event_role|row-level security/);
});

await test('one organiser cannot add, edit or delete another’s photos, or attach their own to a foreign event', async () => {
  await assert.rejects(() => addMedia(OWNER_B, orgA, 'gallery', 'planted'), /row-level security/);
  await assert.rejects(() => addMedia(OWNER_B, orgB, 'event', 'cross', { event_id: liveA }), /media_event_same_organiser|row-level security/);
  await touchesNothing(OWNER_B, `update public.media set alt_text = 'x' where organiser_id = $1`, [orgA]);
  await touchesNothing(OWNER_B, 'delete from public.media where organiser_id = $1', [orgA]);
  await denied(OWNER_A, 'update public.media set storage_path = $1 where organiser_id = $2', [path(orgA, 'swap'), orgA]);
  await denied(OWNER_A, 'update public.media set hidden = false where organiser_id = $1', [orgA]);
});

await test('the public sees media only of verified organisers and viewable events; admins can hide it', async () => {
  const wip = await draft(OWNER_A, orgA);
  await addMedia(OWNER_A, orgA, 'event', 'draftphoto', { event_id: wip });
  const pub = () => as(null, () => num('select count(*) from public.media where organiser_id = $1', [orgA]));
  assert.equal(await pub(), 19, 'cover, 12 gallery, 6 live event photos; not the draft photo');
  const cover = await scalar(`select id from public.media where organiser_id = $1 and role = 'cover'`, [orgA]);
  await denied(OWNER_B, `select public.admin_set_media_hidden($1, true, 'not mine to hide')`, [cover], /Admins only/);
  await as(ADMIN, () => db.query(`select public.admin_set_media_hidden($1, true, 'Not the venue shown')`, [cover]));
  assert.equal(await pub(), 18);
  assert.equal(await sees(OWNER_A, 'media', 'id = $1', [cover]), 1, 'the owner still sees it and the reason');
  await as(ADMIN, () => db.query('select public.admin_set_media_hidden($1, false)', [cover]));
  assert.equal(await pub(), 19);
});

await test('removing a media row queues its file for Storage cleanup', async () => {
  const before = await num(`select count(*) from private.storage_cleanup where bucket_id = 'organiser-media'`);
  await as(OWNER_A, () => db.query('delete from public.media where storage_path = $1', [path(orgA, 'gal0')]));
  assert.equal(await num(`select count(*) from private.storage_cleanup where bucket_id = 'organiser-media'`), before + 1);
});

await test('storage policies: private bucket, own folder only, readable only when the media row is public', async () => {
  const b = await one(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'organiser-media'`);
  assert.deepEqual([b.public, Number(b.file_size_limit), b.allowed_mime_types.length], [false, 5242880, 3]);
  const put = `insert into storage.objects (bucket_id, name) values ('organiser-media', $1)`;
  const mediaRead = (who, name) => as(who, () => num(`select count(*) from storage.objects where name = $1`, [name]));
  const coverName = path(orgA, 'cover'), draftName = path(orgA, 'draftphoto'), loose = path(orgA, 'noRow');
  for (const n of [coverName, draftName, loose]) await as(OWNER_A, () => db.query(put, [n]));
  await denied(OWNER_B, put, [path(orgA, 'intruder')]);
  await denied(MEMBER, put, [path(orgA, 'intruder')]);
  await denied(null, put, [path(orgA, 'intruder')]);
  await denied(OWNER_A, put, ['not-a-uuid/file.jpg']);
  await denied(OWNER_A, put, [`${orgA}/nested/file.jpg`]);
  await denied(OWNER_A, put, [path(orgA, 'script', 'svg')]);
  assert.equal(await mediaRead(null, coverName), 1);
  assert.equal(await mediaRead(null, draftName), 0);
  assert.equal(await mediaRead(null, loose), 0);
  assert.equal(await mediaRead(OWNER_B, draftName), 0);
  assert.equal(await mediaRead(OWNER_A, draftName), 1);
  // An unverified or suspended organiser's files and photo rows stop being public at once.
  await decide(orgA, 'suspended', 'Checking the photos.');
  assert.equal(await mediaRead(null, coverName), 0);
  assert.equal(await mediaRead(MEMBER, coverName), 0);
  assert.equal(await sees(null, 'media', 'organiser_id = $1', [orgA]), 0);
  await decide(orgA, 'approved');
  assert.equal(await mediaRead(null, coverName), 1);
  await touchesNothing(OWNER_A, `update storage.objects set name = $1 where name = $2`, [path(orgA, 'swapped'), coverName]);
  await touchesNothing(OWNER_B, 'delete from storage.objects where name = $1', [coverName]);
  // An events-only team member may not delete profile photos.
  await as(OWNER_A, () => db.query(
    'insert into public.organiser_members (organiser_id, user_id, can_manage_events) values ($1,$2,true)', [orgA, HELPER]));
  await as(HELPER, () => db.query(`update public.organiser_members set status = 'active' where user_id = $1`, [HELPER]));
  await touchesNothing(HELPER, 'delete from storage.objects where name = $1', [coverName]);
  await assert.rejects(() => addMedia(HELPER, orgA, 'gallery', 'helpergallery'), /row-level security/);
  assert.equal(await as(HELPER, () => affected('delete from storage.objects where name = $1', [draftName])), 1);
});

await test('storage upload stops at 200 files per organiser', async () => {
  await db.query(`insert into storage.objects (bucket_id, name)
    select 'organiser-media', $1 || '/bulk' || g || '.jpg' from generate_series(1, 200) g`, [orgB]);
  await denied(OWNER_B, `insert into storage.objects (bucket_id, name) values ('organiser-media', $1)`, [path(orgB, 'one-more')]);
});

// ---------- places and claims ----------
await test('places table takes database/places.json and keeps schema.sql column names', async () => {
  const file = join(here, '../../database/places.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const rows = Array.isArray(data) ? data : data.places;
  const columns = (await q(`select column_name from information_schema.columns
    where table_schema = 'public' and table_name = 'places'`)).map(r => r.column_name);
  const schema = readFileSync(join(here, '../../database/schema.sql'), 'utf8');
  const block = schema.match(/CREATE TABLE places \(([\s\S]*?)\n\);/)[1];
  const theirs = [...block.matchAll(/^\s{2}([a-z_0-9]+)\s+(?:TEXT|DOUBLE|BIGINT|DATE|INTEGER|BOOLEAN)/gm)].map(m => m[1]);
  assert.ok(theirs.length > 20, 'schema.sql places columns were parsed');
  assert.deepEqual(theirs.filter(c => !columns.includes(c)), []);
  const same = theirs.filter(c => c !== 'id');
  await db.exec('begin');
  try {
    for (const r of rows) {
      const row = { slug: r.id };
      for (const c of same) if (r[c] !== undefined && r[c] !== null && r[c] !== '') row[c] = r[c];
      row.place_type_id ??= r.category ?? null;
      row.zone_id ??= r.zone ?? null;
      row.schedule_text ??= r.typical_days_or_schedule || null;
      const keys = Object.keys(row);
      await db.query(`insert into public.places (${keys}) values (${keys.map((_, i) => '$' + (i + 1))})`, keys.map(k => row[k]));
    }
    assert.equal(await num('select count(*) from public.places where slug is not null'), rows.length);
  } finally { await db.exec('rollback'); }
});

let place1, place2;
await test('places are public to read; only admins write them', async () => {
  await denied(OWNER_A, `insert into public.places (name) values ('Self-made place')`, []);
  await touchesNothing(OWNER_A, `update public.places set name = 'x'`, []);
  place1 = await as(ADMIN, () => scalar(`insert into public.places (name, neighbourhood) values ('Test Hall', 'Westlands') returning id`));
  place2 = await as(ADMIN, () => scalar(`insert into public.places (name) values ('Test Garden') returning id`));
  assert.equal(await sees(null, 'places', 'id = $1', [place1]), 1);
});

await test('place claims: owner only, admin approval, one owner per place, private until approved', async () => {
  const claim = (who, org, place) => as(who, () => scalar(`select public.claim_place($1, $2, 'We run it')`, [org, place]));
  await denied(OWNER_B, 'select public.claim_place($1, $2)', [orgA, place1], /Only the owner/);
  const ca = await claim(OWNER_A, orgA, place1);
  const cb = await claim(OWNER_B, orgB, place1);
  await denied(OWNER_A, 'select public.claim_place($1, $2)', [orgA, place1], /place_claims_one_pending/);
  assert.equal(await sees(OWNER_B, 'place_claims', 'id = $1', [ca]), 0);
  assert.equal(await sees(MEMBER, 'place_claims', 'id = $1', [ca]), 0);
  await denied(OWNER_A, `update public.place_claims set status = 'approved' where id = $1`, [ca]);
  await denied(OWNER_A, `select public.admin_decide_place_claim($1, 'approved')`, [ca], /Admins only/);
  assert.equal(await as(null, () => num('select count(*) from public.organiser_places($1)', [orgA])), 0);
  await as(ADMIN, () => db.query(`select public.admin_decide_place_claim($1, 'approved')`, [ca]));
  assert.equal(await as(null, () => num('select count(*) from public.organiser_places($1)', [orgA])), 1);
  await denied(ADMIN, `select public.admin_decide_place_claim($1, 'approved')`, [cb], /place_claims_one_owner_per_place/);
  await denied(ADMIN, `select public.admin_decide_place_claim($1, null, 'no decision')`, [cb], /Cannot change a claim/);
  await denied(OWNER_B, 'select public.withdraw_place_claim($1)', [ca], /No claim you can withdraw/);
  await as(ADMIN, () => db.query(`select public.admin_decide_place_claim($1, 'rejected', 'Held by someone else')`, [cb]));
  await as(OWNER_A, () => db.query('select public.withdraw_place_claim($1)', [ca]));
  assert.equal(await as(null, () => num('select count(*) from public.organiser_places($1)', [orgA])), 0);
});

await test('an unverified organiser may ask but cannot be given a place; at most 3 waiting claims', async () => {
  const orgC = await apply(OWNER_C, 'room-c', 'Room C');
  const places = [place1, place2];
  for (const n of ['P3', 'P4']) places.push(await scalar('insert into public.places (name) values ($1) returning id', [n]));
  const ids = [];
  for (const p of places.slice(0, 3)) ids.push(await as(OWNER_C, () => scalar('select public.claim_place($1, $2)', [orgC, p])));
  await denied(OWNER_C, 'select public.claim_place($1, $2)', [orgC, places[3]], /At most 3/);
  await denied(ADMIN, `select public.admin_decide_place_claim($1, 'approved')`, [ids[1]], /Verify the organiser/);
});

await test('deleting a place never breaks events that used it, even for a suspended organiser', async () => {
  const p = await scalar(`insert into public.places (name) values ('Temporary') returning id`);
  const ev = await liveEvent(OWNER_A, orgA, { place_id: p });
  await decide(orgA, 'suspended', 'Checking something.');
  await as(ADMIN, () => db.query('delete from public.places where id = $1', [p]));
  assert.equal(await scalar('select place_id from public.events where id = $1', [ev]), null);
  await decide(orgA, 'approved');
});

// ---------- follows ----------
await test('follows are private, and the count is hidden between 1 and 4', async () => {
  const count = who => as(who, () => scalar('select public.organiser_follower_count($1)', [orgA]));
  assert.equal(await count(null), 0);
  const follow = who => as(who, () => db.query('insert into public.follows (user_id, organiser_id) values ($1, $2)', [who, orgA]));
  for (let i = 0; i < 4; i++) await follow(FANS[i]);
  assert.equal(await count(OWNER_A), null);
  assert.equal(await count(null), null);
  await follow(FANS[4]);
  assert.equal(await count(OWNER_A), 5);
  assert.equal(await sees(OWNER_A, 'follows', 'organiser_id = $1', [orgA]), 0, 'the organiser never sees who follows');
  assert.equal(await sees(ADMIN, 'follows', 'organiser_id = $1', [orgA]), 0);
  assert.equal(await sees(FANS[0], 'follows', 'organiser_id = $1', [orgA]), 1);
  await denied(MEMBER, 'insert into public.follows (user_id, organiser_id) values ($1, $2)', [FANS[5], orgA]);
  await denied(OWNER_A, 'insert into public.follows (user_id, organiser_id) values ($1, $2)', [OWNER_A, orgA]);
  await denied(null, 'select * from public.follows');
});

await test('the follower count leaves out opted-out and suspended members', async () => {
  const count = () => as(OWNER_A, () => scalar('select public.organiser_follower_count($1)', [orgA]));
  for (const f of [FANS[5], FANS[6]]) await as(f, () => db.query('insert into public.follows (user_id, organiser_id) values ($1,$2)', [f, orgA]));
  assert.equal(await count(), 7);
  await as(FANS[0], () => db.query('update public.member_preferences set include_in_aggregates = false where user_id = $1', [FANS[0]]));
  assert.equal(await count(), 6);
  await as(ADMIN, () => db.query(`select public.admin_set_user_status($1, 'suspended', 'Spam account')`, [FANS[1]]));
  assert.equal(await count(), 5);
  await as(FANS[2], () => db.query('delete from public.follows where user_id = $1', [FANS[2]]));
  assert.equal(await count(), null);
});

// ---------- waitlist hooks ----------
await test('waitlist: join only open listed events; entries are private; the team sees a suppressed count', async () => {
  const ev = await liveEvent(OWNER_A, orgA, { waitlist_enabled: true });
  const join = 'insert into public.event_waitlist (event_id, user_id) values ($1, $2)';
  await denied(MEMBER, join, [liveA, MEMBER]);
  const paid = await liveEvent(OWNER_A, orgA, { waitlist_enabled: true, price_type: 'paid', price_kes: 500, payment_details: 'Pay at the door.' });
  await denied(MEMBER, join, [paid, MEMBER]);
  await denied(MEMBER, join, [ev, FANS[3]]);
  await as(MEMBER, () => db.query(
    `insert into public.event_waitlist (event_id, user_id, status) values ($1, $2, 'offered')`, [ev, MEMBER]));
  assert.equal(await scalar('select status from public.event_waitlist where user_id = $1', [MEMBER]), 'waiting');
  await denied(MEMBER, `update public.event_waitlist set status = 'offered' where user_id = $1`, [MEMBER], /only leave or re-join/);
  assert.equal(await sees(OWNER_A, 'event_waitlist', 'event_id = $1', [ev]), 0);
  assert.equal(await as(OWNER_A, () => scalar('select public.event_waitlist_count($1)', [ev])), null);
  await denied(OWNER_B, 'select public.event_waitlist_count($1)', [ev], /Not your event/);
  for (const f of FANS.slice(2, 6)) await as(f, () => db.query(join, [ev, f]));
  assert.equal(await as(OWNER_A, () => scalar('select public.event_waitlist_count($1)', [ev])), 5);
  await denied(OWNER_A, 'select public.waitlist_offer_next($1)', [ev]);
  assert.equal(await scalar('select public.waitlist_offer_next($1)', [ev]), MEMBER, 'first in, first offered');
  await as(FANS[2], () => db.query(`update public.event_waitlist set status = 'withdrawn' where user_id = $1`, [FANS[2]]));
  await as(FANS[2], () => db.query(`update public.event_waitlist set status = 'waiting' where user_id = $1`, [FANS[2]]));
  assert.equal(await scalar('select public.waitlist_offer_next($1)', [ev]), FANS[3], 're-joining goes to the back');
});

// ---------- works with 001 ----------
await test('001 features see these tables: reports, admin overview, takedown and data export', async () => {
  assert.ok(await as(MEMBER, () => scalar(`select public.submit_report('event', $1, 'wrong_info')`, [liveA])));
  assert.ok(await as(MEMBER, () => scalar(`select public.submit_report('organiser', $1, 'impersonation')`, [orgA])));
  assert.ok((await as(ADMIN, () => scalar('select public.admin_overview()'))).organisers_pending >= 1);
  await denied(OWNER_B, `select public.admin_cancel_event($1, 'competitor sabotage')`, [liveA], /Admins only/);
  await as(ADMIN, () => db.query(`select public.admin_cancel_event($1, 'Listing was misleading')`, [liveA]));
  assert.equal(await statusOf(liveA), 'cancelled');
  assert.equal(await num(`select count(*) from public.moderation_actions where target_id = $1 and action = 'cancel_event'`, [liveA]), 1);
  const mine = await as(OWNER_A, () => scalar('select public.export_my_data()'));
  assert.equal(mine.organisers.length, 1);
  assert.ok(mine.place_claims.length >= 1);
  const fan = await as(FANS[3], () => scalar('select public.export_my_data()'));
  assert.equal(fan.follows.length, 1);
});

await test('renaming after verification is written to the audit log', async () => {
  await as(OWNER_A, () => db.query(`update public.organisers set name = 'A Very Different Name' where id = $1`, [orgA]));
  assert.equal(await num(`select count(*) from public.audit_log where action = 'organiser.renamed' and entity_id = $1`, [orgA]), 1);
});

await test('deleting the owner account removes the organiser, events and media, and queues the files', async () => {
  const queued = await num(`select count(*) from private.storage_cleanup where bucket_id = 'organiser-media'`);
  const files = await num('select count(*) from public.media where organiser_id = $1', [orgA]);
  await as(OWNER_A, () => db.query(`select public.delete_my_account('DELETE')`));
  assert.equal(await num('select count(*) from public.organisers where id = $1', [orgA]), 0);
  assert.equal(await num('select count(*) from public.events where organiser_id = $1', [orgA]), 0);
  assert.equal(await num(`select count(*) from private.storage_cleanup where bucket_id = 'organiser-media'`), queued + files);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
