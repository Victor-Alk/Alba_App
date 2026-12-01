// Tests for backend/supabase/migrations/001_core_accounts.sql, run in PGlite (Postgres in WebAssembly)
// against the stub in accounts_supabase_stub.sql. No Supabase project is needed or contacted.
//
// Install PGlite OUTSIDE the project folder (it syncs to a cloud drive), then point PGLITE_DIR at that folder:
//   mkdir -p /some/scratch/folder && cd /some/scratch/folder && npm install @electric-sql/pglite@0.6.1
//   PGLITE_DIR=/some/scratch/folder node "<project>/backend/tests/accounts_rls.test.mjs"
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

// One person signs up BEFORE the migration, to test the backfill.
const early = '00000000-0000-4000-8000-0000000000e1';
await db.query('insert into auth.users (id) values ($1)', [early]);
await db.exec(read('../supabase/migrations/001_core_accounts.sql'));

// ---------- helpers ----------
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ALICE, BOB, CAROL, ADMIN, ADMIN2, DAVE] = [1, 2, 3, 4, 5, 6].map(uid);

async function signUp(id, meta = null, email = null) {
  await db.query('insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)',
    [id, email, meta === null ? null : JSON.stringify(meta)]);
}
// Run fn the way the API would: as the anon or authenticated role, with the JWT subject set.
async function as(who, fn) {
  const role = who ? 'authenticated' : 'anon';
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [who || '']);
  await db.exec(`set role ${role}`);
  try { return await fn(); }
  finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const q = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
const count = async (sql, params) => (await db.query(sql, params)).affectedRows ?? 0;
const scalar = async (sql, params) => Object.values(await one(sql, params) ?? {})[0];
async function denied(sql, params, pattern = /permission denied|row-level security|Admins only|active account|cannot|Sign in/i) {
  await assert.rejects(() => db.query(sql, params), err => {
    assert.match(err.message, pattern, `wrong error for: ${sql}\n  got: ${err.message}`);
    return true;
  }, `expected to be refused: ${sql}`);
}

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok    ' + name); }
  catch (e) { failures.push([name, e]); console.log('  FAIL  ' + name + '\n        ' + e.message.split('\n').join('\n        ')); }
}

const CORE = ['profiles', 'member_preferences', 'admins', 'notifications', 'reports', 'moderation_actions', 'audit_log'];

// ---------- sign-up ----------
await test('backfill creates a profile and preferences for an earlier sign-up', async () => {
  assert.equal(await scalar('select display_name from public.profiles where id = $1', [early]), 'New member');
  assert.equal(Number(await scalar('select count(*) from public.member_preferences where user_id = $1', [early])), 1);
});

await signUp(ALICE, { display_name: 'Alice Test' }, 'alice@example.test');
await signUp(BOB, { full_name: 'Bobtest Surname Example' }, 'bob@example.test');
await signUp(CAROL, { display_name: 'Carol Test' });
await signUp(ADMIN, { display_name: 'Admin One' });
await signUp(ADMIN2, { display_name: 'Admin Two' });

await test('sign-up creates a private, active profile with default preferences', async () => {
  const p = await one('select * from public.profiles where id = $1', [ALICE]);
  assert.deepEqual([p.display_name, p.city, p.status, p.profile_visible], ['Alice Test', 'Nairobi', 'active', false]);
  const m = await one('select * from public.member_preferences where user_id = $1', [ALICE]);
  assert.deepEqual([m.targeted_promotions, m.include_in_aggregates, m.notify_digest], [false, true, false]);
});

await test('social sign-in keeps only the first word of a full name', async () => {
  assert.equal(await scalar('select display_name from public.profiles where id = $1', [BOB]), 'Bobtest');
});

await test('hostile or broken sign-up metadata cannot set a role, status or visibility, and never blocks sign-up', async () => {
  const cases = [
    [uid(101), { display_name: 'Mallory', is_admin: true, role: 'admin', status: 'suspended', profile_visible: true }, 'Mallory'],
    [uid(102), { display_name: 'someone@example.test' }, 'New member'],
    [uid(103), { display_name: ' ' }, 'New member'],
    [uid(104), { display_name: 'x'.repeat(500) }, 'x'.repeat(40)],
    [uid(105), { display_name: 'Tab\tand\n\nnewline' }, 'Tab and newline'],
    [uid(106), null, 'New member'],
    [uid(107), { display_name: 'a'.repeat(39) + ' tail' }, 'a'.repeat(39)],
    [uid(108), { name: 'Q' }, 'New member'],
  ];
  for (const [id, meta, expected] of cases) {
    await signUp(id, meta, 'x@example.test');
    const p = await one('select display_name, status, profile_visible from public.profiles where id = $1', [id]);
    assert.deepEqual(p, { display_name: expected, status: 'active', profile_visible: false });
  }
  assert.equal(Number(await scalar('select count(*) from public.admins')), 0);
});

// ---------- structure ----------
await test('RLS is enabled on every table this migration creates', async () => {
  const off = await q(`select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname in ('public','private') and not c.relrowsecurity`);
  assert.deepEqual(off, []);
});

await test('every SECURITY DEFINER function pins search_path', async () => {
  const bad = await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','private') and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`);
  assert.deepEqual(bad, []);
});

await test('anonymous visitors can run only is_admin() and is_active_user()', async () => {
  const fns = await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') order by 1`);
  assert.deepEqual(fns.map(f => f.proname), ['is_active_user', 'is_admin']);
  const priv = await q(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and (has_function_privilege('authenticated', p.oid, 'execute')
                                     or has_function_privilege('anon', p.oid, 'execute'))`);
  assert.deepEqual(priv, []);
});

await test('every write policy on these tables checks the account is active', async () => {
  const bad = await q(`select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename = any($1) and cmd <> 'SELECT'
      and coalesce(qual, '') || coalesce(with_check, '') not like '%is_active_user%'`, [CORE]);
  assert.deepEqual(bad, []);
});

await test('anonymous visitors cannot read or write any account table', async () => {
  await as(null, async () => {
    for (const t of CORE) await denied(`select * from public.${t}`, [], /permission denied/);
    await denied(`update public.profiles set bio = 'x'`, [], /permission denied/);
    await denied(`truncate public.profiles cascade`, [], /permission denied/);
    assert.equal(await scalar('select public.is_admin()'), false);
    assert.equal(await scalar('select public.is_active_user()'), false);
    await denied('select public.export_my_data()', [], /permission denied/);
    await denied(`select public.delete_my_account('DELETE')`, [], /permission denied/);
    await denied(`select public.public_profile($1)`, [ALICE], /permission denied/);
  });
});

// ---------- reading other people's data ----------
await db.query(`insert into public.notifications (user_id, title) values ($1, 'For Alice'), ($2, 'For Bob')`, [ALICE, BOB]);
await db.query(`update public.member_preferences set moods = '{Chill}' where user_id = $1`, [BOB]);

await test('a member sees only their own profile, preferences and notifications', async () => {
  await as(ALICE, async () => {
    assert.deepEqual((await q('select id from public.profiles')).map(r => r.id), [ALICE]);
    assert.deepEqual((await q('select user_id from public.member_preferences')).map(r => r.user_id), [ALICE]);
    assert.deepEqual((await q('select title from public.notifications')).map(r => r.title), ['For Alice']);
    for (const t of ['admins', 'reports', 'moderation_actions', 'audit_log']) {
      assert.equal((await q(`select * from public.${t}`)).length, 0, t);
    }
    await denied('select * from auth.users', []);
    await denied('select * from private.storage_cleanup', []);
  });
});

await test('another profile is shared only after opt-in, one id at a time, without status', async () => {
  assert.equal((await as(ALICE, () => q('select * from public.public_profile($1)', [BOB]))).length, 0);
  await as(BOB, () => db.query('update public.profiles set profile_visible = true where id = $1', [BOB]));
  const rows = await as(ALICE, () => q('select * from public.public_profile($1)', [BOB]));
  assert.deepEqual(Object.keys(rows[0]).sort(), ['avatar_url', 'bio', 'city', 'display_name', 'id']);
  // Even a visible profile cannot be listed through the table.
  assert.equal((await as(ALICE, () => q('select * from public.profiles where id = $1', [BOB]))).length, 0);
});

// ---------- writing ----------
await test('a member can edit their own profile and preferences', async () => {
  await as(ALICE, async () => {
    assert.equal(await count(`update public.profiles set bio = 'Hello', city = 'Nairobi' where id = $1`, [ALICE]), 1);
    assert.equal(await count(`update public.member_preferences set moods = '{Chill,Cozy}', zones = '{uptown}', targeted_promotions = true`), 1);
  });
});

await test('preference values must match the app lists', async () => {
  await as(ALICE, async () => {
    await denied(`update public.member_preferences set moods = '{Spooky}'`, [], /not one of the options/);
    await denied(`update public.member_preferences set moods = array['Chill', null]`, [], /check constraint|not one of/);
    assert.equal(await count(`update public.member_preferences set moods = '{Chill,Cozy,"Date night"}', categories = '{Markets,Sport}'`), 1);
    await db.query(`update public.member_preferences set moods = '{Chill,Cozy}', categories = '{}'`);
    await denied(`update public.member_preferences set categories = '{Gambling}'`, [], /check constraint/);
    await denied(`update public.member_preferences set zones = '{Atlantis}'`, [], /check constraint/);
  });
});

await test('a member cannot change or create other people’s rows', async () => {
  await as(ALICE, async () => {
    assert.equal(await count(`update public.profiles set bio = 'hacked' where id = $1`, [BOB]), 0);
    assert.equal(await count(`update public.member_preferences set moods = '{}' where user_id = $1`, [BOB]), 0);
    assert.equal(await count(`update public.notifications set read_at = now() where user_id = $1`, [BOB]), 0);
    assert.equal(await count(`delete from public.notifications where user_id = $1`, [BOB]), 0);
    await denied(`insert into public.member_preferences (user_id) values ($1)`, [uid(999)], /row-level security/);
    await denied(`insert into public.profiles (id, display_name) values ($1, 'Fake')`, [uid(998)]);
    await denied(`delete from public.profiles where id = $1`, [ALICE]);
    await denied(`insert into public.notifications (user_id, title) values ($1, 'spoof')`, [BOB]);
  });
});

await test('a member cannot change status, id or join date, nor rewrite a notification', async () => {
  await as(ALICE, async () => {
    await denied(`update public.profiles set status = 'suspended' where id = $1`, [ALICE], /permission denied/);
    await denied(`update public.profiles set created_at = now() where id = $1`, [ALICE], /permission denied/);
    await denied(`update public.profiles set id = $2 where id = $1`, [ALICE, uid(997)], /permission denied/);
    await denied(`update public.member_preferences set user_id = $1`, [BOB], /permission denied/);
    await denied(`update public.notifications set title = 'changed'`, [], /permission denied/);
    assert.equal(await count(`update public.notifications set read_at = now()`), 1);
  });
});

await test('the guard trigger still blocks status changes if the column grant is widened by mistake', async () => {
  await db.exec('grant update on public.profiles to authenticated');
  try {
    await as(ALICE, () => denied(`update public.profiles set status = 'suspended' where id = $1`, [ALICE], /cannot be changed/));
  } finally {
    await db.exec(`revoke update on public.profiles from authenticated;
      grant update (display_name, city, bio, avatar_url, profile_visible) on public.profiles to authenticated`);
  }
});

await test('a member cannot make themselves admin by any route', async () => {
  await as(ALICE, async () => {
    await denied('insert into public.admins (user_id) values ($1)', [ALICE], /permission denied/);
    await denied('update public.admins set user_id = $1', [ALICE], /permission denied/);
    await denied('delete from public.admins', [], /permission denied/);
    await denied(`select private.notify_user($1, 'system', 'x')`, [BOB], /permission denied/);
    await denied(`select private.log_audit('x', 'y')`, [], /permission denied/);
    await denied(`select private.record_moderation('profile', $1, 'note')`, [BOB], /permission denied/);
    await denied('select private.purge_expired_records()', [], /permission denied/);
    assert.equal(await scalar('select public.is_admin()'), false);
  });
  await db.exec('grant insert on public.admins to authenticated'); // even then, RLS has no insert policy
  try { await as(ALICE, () => denied('insert into public.admins (user_id) values ($1)', [ALICE], /row-level security/)); }
  finally { await db.exec('revoke insert on public.admins from authenticated'); }
});

await test('a member cannot call any admin function', async () => {
  await as(ALICE, async () => {
    const calls = [
      ['select public.admin_set_user_status($1, $2, $3)', [BOB, 'suspended', 'because reasons']],
      ['select public.admin_warn_user($1, $2)', [BOB, 'because reasons']],
      ['select public.admin_remove_avatar($1, $2)', [BOB, 'because reasons']],
      ['select public.admin_update_report($1, $2, $3)', [uid(1), 'dismissed', 'because reasons']],
      ['select public.admin_add_note($1, $2, $3)', ['event', uid(1), 'a long note']],
      ['select public.admin_overview()', []],
      ['select * from public.admin_list_members()', []],
    ];
    for (const [sql, params] of calls) await denied(sql, params, /Admins only/);
  });
});

await test('a member cannot write reports, moderation records or the audit log directly', async () => {
  await as(ALICE, async () => {
    await denied(`insert into public.reports (reporter_id, target_type, target_id, reason) values ($1, 'profile', $2, 'spam')`, [ALICE, BOB], /permission denied/);
    await denied(`insert into public.moderation_actions (target_type, target_id, action) values ('profile', $1, 'note')`, [BOB], /permission denied/);
    await denied(`insert into public.audit_log (actor_role, action, entity_type) values ('admin', 'x', 'y')`, [], /permission denied/);
    await denied(`update public.reports set status = 'dismissed'`, [], /permission denied/);
    await denied(`delete from public.audit_log`, [], /permission denied/);
  });
});

// ---------- avatars ----------
await test('avatar_url must be a file path in the member’s own folder', async () => {
  await as(ALICE, async () => {
    for (const bad of ['https://tracker.example/p.png', `${BOB}/a.png`, `${ALICE}/../${BOB}/a.png`, `${ALICE}/a.svg`, 'javascript:alert(1)']) {
      await denied('update public.profiles set avatar_url = $2 where id = $1', [ALICE, bad], /check constraint/);
    }
    assert.equal(await count('update public.profiles set avatar_url = $2 where id = $1', [ALICE, `${ALICE}/me.webp`]), 1);
  });
});

const put = (name, bucket = 'avatars') => db.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [bucket, name]);
const visibleObjects = async who => (await as(who, () => q('select name from storage.objects order by name'))).map(r => r.name);

await test('the avatar bucket is private, limited to 2 MB and three image types', async () => {
  const b = await one(`select * from storage.buckets where id = 'avatars'`);
  assert.equal(b.public, false);
  assert.equal(Number(b.file_size_limit), 2097152);
  assert.deepEqual(b.allowed_mime_types, ['image/jpeg', 'image/png', 'image/webp']);
});

await test('members upload only into their own folder with an allowed file name', async () => {
  await as(ALICE, async () => {
    await put(`${ALICE}/me.webp`);
    for (const bad of [`${BOB}/x.png`, `${ALICE}/x.exe`, `${ALICE}/sub/x.png`, 'x.png']) {
      await assert.rejects(() => put(bad), /row-level security/, bad);
    }
  });
  await assert.rejects(() => as(null, () => put(`${ALICE}/anon.png`)), /row-level security/);
});

await test('hidden avatars are private; a visible member shares only the current one', async () => {
  await as(BOB, async () => {
    await put(`${BOB}/old.png`);
    await put(`${BOB}/now.png`);
    await db.query('update public.profiles set avatar_url = $2 where id = $1', [BOB, `${BOB}/now.png`]);
  });
  assert.deepEqual(await visibleObjects(null), []);
  assert.deepEqual(await visibleObjects(CAROL), [`${BOB}/now.png`]); // Bob is visible, Alice is not
  await as(CAROL, async () => {
    assert.equal(await count('delete from storage.objects where name like $1', [`${BOB}/%`]), 0);
    assert.equal(await count(`update storage.objects set metadata = '{}' where name like $1`, [`${BOB}/%`]), 0);
  });
  await as(BOB, () => db.query('update public.profiles set profile_visible = false where id = $1', [BOB]));
  assert.deepEqual(await visibleObjects(CAROL), []);
});

// ---------- reports ----------
await test('reports on tables that do not exist yet are refused', async () => {
  await as(ALICE, () => denied(`select public.submit_report('event', $1, 'spam')`, [uid(500)], /cannot be reported yet|not find/));
});

// Stand-ins for tables that later migrations create (only the columns these tests need).
await db.exec(`
  create table public.events (id uuid primary key);
  create table public.rsvps (user_id uuid references public.profiles(id) on delete cascade, note text);
  alter table public.events enable row level security;
  alter table public.rsvps enable row level security;
`);
for (let i = 0; i < 14; i++) await db.query('insert into public.events (id) values ($1)', [uid(500 + i)]);
await db.query(`insert into public.rsvps values ($1, 'alice rsvp'), ($2, 'bob rsvp')`, [ALICE, BOB]);

const report = (who, type, target, reason = 'spam', details = '') =>
  as(who, () => scalar('select public.submit_report($1, $2, $3, $4)', [type, target, reason, details]));
let reportOnBob, aliceEventReport;

await test('a member can report; a repeat with the same reason returns the same report', async () => {
  reportOnBob = await report(ALICE, 'profile', BOB, 'harassment', 'Details from Alice');
  assert.equal(await report(ALICE, 'profile', BOB, 'harassment'), reportOnBob);
  aliceEventReport = await report(ALICE, 'event', uid(500), 'wrong_info');
});

await test('bad reports are refused: self, missing target, unknown type or reason, long text', async () => {
  await assert.rejects(() => report(ALICE, 'profile', ALICE), /report yourself/);
  await assert.rejects(() => report(ALICE, 'event', uid(9999)), /could not find/);
  await assert.rejects(() => report(ALICE, 'admins', BOB), /Choose what/);
  await assert.rejects(() => report(ALICE, 'event', uid(501), 'dislike'), /check constraint/);
  await assert.rejects(() => report(ALICE, 'event', uid(501), 'spam', 'x'.repeat(1001)), /check constraint/);
});

await test('a suspected-scam report is kept even when the member already has an open report on that event', async () => {
  const scam = await report(ALICE, 'event', uid(500), 'suspected_scam', 'The payment instructions look wrong.');
  assert.notEqual(scam, aliceEventReport);
  assert.equal(await report(ALICE, 'event', uid(500), 'suspected_scam'), scam);
  assert.equal((await as(ADMIN2, () => scalar('select count(*) from public.reports'))) + '', '0'); // not an admin yet
});

await test('reporting is limited to 10 a day', async () => {
  for (let i = 0; i < 10; i++) await report(CAROL, 'event', uid(501 + i));
  await assert.rejects(() => report(CAROL, 'event', uid(512)), /try again tomorrow/);
});

await test('the reported member cannot see the report or who filed it; the reporter sees no admin fields', async () => {
  await as(BOB, async () => {
    assert.equal((await q('select * from public.reports')).length, 0);
    assert.equal((await q('select * from public.my_reports()')).length, 0);
  });
  const mine = await as(ALICE, () => q('select * from public.my_reports()'));
  assert.equal(mine.length, 3);
  for (const hidden of ['reporter_id', 'assigned_to', 'resolved_by', 'resolution_note']) assert.ok(!(hidden in mine[0]), hidden);
});

// ---------- admin ----------
await test('a manual SQL grant creates an admin and is audited as a system action', async () => {
  await db.query('insert into public.admins (user_id) values ($1), ($2)', [ADMIN, ADMIN2]);
  const rows = await q(`select actor_role, actor_id from public.audit_log where action = 'admin.granted'`);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { actor_role: 'system', actor_id: null });
  assert.equal(await as(ADMIN, () => scalar('select public.is_admin()')), true);
});

await test('an admin reads accounts, reports and history, but not preferences or notifications', async () => {
  await as(ADMIN, async () => {
    assert.ok((await q('select * from public.profiles')).length >= 5);
    assert.ok((await q('select * from public.reports')).length >= 2);
    assert.ok((await q('select * from public.audit_log')).length >= 2);
    assert.equal((await q('select * from public.admins')).length, 2);
    assert.equal((await q('select * from public.member_preferences where user_id <> $1', [ADMIN])).length, 0);
    assert.equal((await q('select * from public.notifications where user_id <> $1', [ADMIN])).length, 0);
  });
});

await test('an admin cannot bypass the functions with direct writes', async () => {
  await as(ADMIN, async () => {
    assert.equal(await count(`update public.profiles set bio = 'edited' where id = $1`, [BOB]), 0);
    await denied(`update public.profiles set status = 'suspended' where id = $1`, [BOB], /permission denied/);
    await denied('insert into public.admins (user_id) values ($1)', [ALICE], /permission denied/);
    await denied(`update public.reports set status = 'dismissed'`, [], /permission denied/);
    await denied(`delete from public.audit_log`, [], /permission denied/);
    await denied(`delete from public.moderation_actions`, [], /permission denied/);
  });
});

const handle = (who, id, status, note = '') =>
  as(who, () => db.query('select public.admin_update_report($1, $2, $3)', [id, status, note]));

await test('report workflow: allowed moves only, closing needs a note, reporter is told', async () => {
  await handle(ADMIN, reportOnBob, 'in_review');
  await assert.rejects(() => handle(ADMIN, reportOnBob, 'actioned', 'no'), /at least 5/);
  await assert.rejects(() => handle(ADMIN, reportOnBob, 'in_review'), /cannot be moved/);
  await assert.rejects(() => handle(ADMIN, reportOnBob, 'banana', 'a long note'), /cannot be moved/);
  await handle(ADMIN, aliceEventReport, 'dismissed', 'Checked: the details are right.');
  await assert.rejects(() => handle(ADMIN, aliceEventReport, 'actioned', 'second thoughts'), /cannot be moved/);
  await handle(ADMIN, aliceEventReport, 'in_review');
  const r = await one('select status, resolved_at, resolution_note from public.reports where id = $1', [aliceEventReport]);
  assert.deepEqual(r, { status: 'in_review', resolved_at: null, resolution_note: '' });
  const n = await as(ALICE, () => q(`select body from public.notifications where kind = 'report'`));
  assert.equal(n.length, 1);
  assert.doesNotMatch(n[0].body, /details are right/);
  const acts = await q('select action from public.moderation_actions where report_id = $1 order by created_at', [aliceEventReport]);
  assert.deepEqual(acts.map(a => a.action), ['dismiss_report', 'reopen_report']);
});

await test('an admin cannot decide a report about themselves', async () => {
  const id = await report(ALICE, 'profile', ADMIN, 'other');
  await assert.rejects(() => handle(ADMIN, id, 'dismissed', 'nothing to see'), /Another admin/);
  await handle(ADMIN2, id, 'dismissed', 'Reviewed by a second admin.');
});

await test('an admin note is recorded as a note only, never as an action', async () => {
  await as(ADMIN, async () => {
    await db.query(`select public.admin_add_note('event', $1, 'Venue checked by phone book.')`, [uid(500)]);
    await denied(`select public.admin_add_note('event', $1, 'no')`, [uid(500)], /at least 5/);
  });
  const rows = await q(`select action, reason from public.moderation_actions where target_id = $1`, [uid(500)]);
  assert.deepEqual(rows, [{ action: 'note', reason: '' }]);
});

const setStatus = (who, target, status, reason = '', note = '') => as(who, () =>
  db.query('select public.admin_set_user_status($1, $2, $3, null, $4)', [target, status, reason, note]));

await test('suspension needs a reason and cannot target yourself or another admin', async () => {
  await assert.rejects(() => setStatus(ADMIN, BOB, 'suspended', 'bad'), /at least 5/);
  await assert.rejects(() => setStatus(ADMIN, ADMIN, 'suspended', 'a long reason'), /your own status/);
  await assert.rejects(() => setStatus(ADMIN, ADMIN2, 'suspended', 'a long reason'), /Remove the admin role/);
  await assert.rejects(() => setStatus(ADMIN, uid(9999), 'suspended', 'a long reason'), /not found/);
  await assert.rejects(() => setStatus(ADMIN, BOB, 'banned', 'a long reason'), /Unknown status/);
  await assert.rejects(() => setStatus(ADMIN, BOB, 'active'), /already active/);
});

await as(BOB, () => db.query('update public.profiles set profile_visible = true where id = $1', [BOB]));
await setStatus(ADMIN, BOB, 'suspended', 'Repeated harassment.', 'INTERNAL-ONLY-NOTE');

await test('suspension is applied, recorded, audited and explained to the member', async () => {
  assert.equal(await scalar('select status from public.profiles where id = $1', [BOB]), 'suspended');
  assert.equal(Number(await scalar(`select count(*) from public.moderation_actions where action = 'suspend_user' and target_id = $1`, [BOB])), 1);
  assert.equal(await scalar(`select actor_role from public.audit_log where action = 'moderation.suspend_user'`), 'admin');
  const n = await as(BOB, () => q(`select body from public.notifications where kind = 'moderation'`));
  assert.match(n[0].body, /Repeated harassment/);
  assert.doesNotMatch(n[0].body, /INTERNAL/);
});

await test('a suspended member cannot write anything', async () => {
  await as(BOB, async () => {
    assert.equal(await scalar('select public.is_active_user()'), false);
    assert.equal(await count(`update public.profiles set bio = 'still here' where id = $1`, [BOB]), 0);
    assert.equal(await count(`update public.profiles set profile_visible = false where id = $1`, [BOB]), 0);
    assert.equal(await count(`update public.member_preferences set moods = '{}'`), 0);
    assert.equal(await count(`update public.notifications set read_at = now()`), 0);
    assert.equal(await count(`delete from public.notifications`), 0);
    await denied(`select public.submit_report('event', $1, 'spam')`, [uid(500)], /active account/);
    await assert.rejects(() => put(`${BOB}/again.png`), /row-level security/);
    assert.equal(await count(`update storage.objects set metadata = '{}'`), 0);
    assert.equal(await count(`delete from storage.objects`), 0);
    await denied(`update public.profiles set status = 'active' where id = $1`, [BOB], /permission denied/);
    await denied('select public.admin_set_user_status($1, $2, $3)', [BOB, 'active', ''], /Admins only/);
  });
  await db.query('delete from public.member_preferences where user_id = $1', [BOB]);
  await as(BOB, () => denied('insert into public.member_preferences (user_id) values ($1)', [BOB], /row-level security/));
  await db.query('insert into public.member_preferences (user_id) values ($1)', [BOB]);
});

await test('a suspended member can still read their own data, and is hidden from others', async () => {
  await as(BOB, async () => {
    assert.equal((await q('select * from public.profiles')).length, 1);
    assert.ok((await q('select * from public.notifications')).length >= 1);
  });
  assert.equal((await as(ALICE, () => q('select * from public.public_profile($1)', [BOB]))).length, 0);
  assert.ok(!(await visibleObjects(ALICE)).includes(`${BOB}/now.png`));
});

await test('reinstating restores writing', async () => {
  await setStatus(ADMIN, BOB, 'active');
  assert.equal(await as(BOB, () => count(`update public.profiles set bio = 'back' where id = $1`, [BOB])), 1);
});

await test('a suspended admin loses every admin power', async () => {
  await db.query(`update public.profiles set status = 'suspended' where id = $1`, [ADMIN2]); // server-side only
  await as(ADMIN2, async () => {
    assert.equal(await scalar('select public.is_admin()'), false);
    assert.equal((await q('select * from public.reports')).length, 0);
    await denied('select public.admin_overview()', [], /Admins only/);
  });
  await db.query(`update public.profiles set status = 'active' where id = $1`, [ADMIN2]);
});

await test('warnings and picture removal work and queue the file for deletion', async () => {
  await as(ADMIN, async () => {
    await db.query(`select public.admin_warn_user($1, 'Please keep it civil.')`, [BOB]);
    await db.query(`select public.admin_remove_avatar($1, 'Not suitable.')`, [BOB]);
    assert.ok((await q('select name from storage.objects')).length >= 3);
  });
  assert.equal(await scalar('select avatar_url from public.profiles where id = $1', [BOB]), null);
  assert.equal(Number(await scalar('select count(*) from private.storage_cleanup where object_name = $1', [`${BOB}/now.png`])), 1);
});

await test('admin overview and member list', async () => {
  await as(ADMIN, async () => {
    const o = await scalar('select public.admin_overview()');
    assert.deepEqual([o.organisers_pending, o.events_pending_review, o.mood_suggestions_pending], [null, null, null]);
    assert.equal(o.scam_reports_open, 1);
    assert.equal(o.members_total, Number(await scalar('select count(*) from public.profiles')));
    assert.ok(o.reports_open >= 10);
    const list = await q(`select * from public.admin_list_members('alice')`);
    assert.equal(list.length, 1);
    assert.deepEqual(Object.keys(list[0]).sort(), ['city', 'created_at', 'display_name', 'id', 'is_admin', 'open_reports', 'status', 'total_count']);
    assert.equal((await q(`select * from public.admin_list_members('%')`)).length, 0); // not a wildcard
    assert.equal((await q(`select * from public.admin_list_members('', null, 2)`)).length, 2);
    assert.equal((await q(`select * from public.admin_list_members('', 'suspended')`)).length, 0);
  });
});

// ---------- append-only ----------
await test('the audit log and moderation history cannot be edited, deleted or truncated', async () => {
  for (const t of ['audit_log', 'moderation_actions']) {
    await denied(`update public.${t} set created_at = now()`, [], /append-only/);
    await denied(`delete from public.${t}`, [], /append-only/);
    await denied(`truncate public.${t}`, [], /append-only/);
  }
});

// ---------- export ----------
await test('export holds only the caller’s data and no admin-only notes', async () => {
  const mine = await as(BOB, () => scalar('select public.export_my_data()'));
  const text = JSON.stringify(mine);
  assert.equal(mine.profile.id, BOB);
  assert.equal(mine.account.email, 'bob@example.test');
  assert.deepEqual(mine.rsvps.map(r => r.note), ['bob rsvp']);
  assert.ok(mine.moderation_about_me.some(m => m.action === 'suspend_user'));
  assert.ok(!text.includes('INTERNAL-ONLY-NOTE'), 'internal note leaked');
  assert.ok(!text.includes('Details from Alice'), 'a report about the member leaked');
  assert.ok(!text.includes(ALICE), 'another member’s id leaked');
  assert.ok(!text.includes(ADMIN), 'an admin id leaked');
});

await test('an admin’s own export does not contain other members’ data', async () => {
  const text = JSON.stringify(await as(ADMIN, () => scalar('select public.export_my_data()')));
  for (const other of [ALICE, BOB, CAROL]) assert.ok(!text.includes(other), 'leaked ' + other);
});

// ---------- deletion ----------
await test('deletion needs the confirmation word, and admins must be removed first', async () => {
  await as(ALICE, async () => {
    await denied(`select public.delete_my_account('yes')`, [], /not confirmed/);
    await denied(`select public.delete_my_account(null)`, [], /not confirmed/);
  });
  await as(ADMIN, () => denied(`select public.delete_my_account('DELETE')`, [], /admin role removed/));
});

await signUp(DAVE, { display_name: 'Dave Test' });
await report(DAVE, 'profile', ALICE, 'spam', 'Dave about Alice');

await test('deleting an account removes the member’s data and nobody else’s', async () => {
  await handle(ADMIN, reportOnBob, 'actioned', 'Account was suspended.');
  await as(ALICE, () => db.query(`select public.delete_my_account('DELETE')`));
  for (const [t, col] of [['profiles', 'id'], ['member_preferences', 'user_id'], ['notifications', 'user_id'], ['rsvps', 'user_id']]) {
    assert.equal(Number(await scalar(`select count(*) from public.${t} where ${col} = $1`, [ALICE])), 0, t);
  }
  assert.equal(Number(await scalar('select count(*) from auth.users where id = $1', [ALICE])), 0);
  assert.equal(Number(await scalar('select count(*) from public.profiles where id in ($1, $2)', [BOB, CAROL])), 2);
  const filed = await one('select reporter_id, details from public.reports where id = $1', [reportOnBob]);
  assert.deepEqual(filed, { reporter_id: null, details: '' });
  const about = await one(`select status, resolution_note from public.reports where target_type = 'profile' and target_id = $1`, [ALICE]);
  assert.deepEqual(about, { status: 'dismissed', resolution_note: 'The reported account was deleted.' });
  assert.equal(Number(await scalar('select count(*) from private.storage_cleanup where object_name = $1', [`${ALICE}/me.webp`])), 1);
  assert.equal(Number(await scalar(`select count(*) from public.audit_log where action = 'account.deleted' and entity_id = $1`, [ALICE])), 1);
});

await test('a still-valid token of a deleted account can do nothing', async () => {
  await as(ALICE, async () => {
    assert.equal(await scalar('select public.is_active_user()'), false);
    await denied('select public.export_my_data()', [], /Sign in first/);
    await denied(`select public.submit_report('event', $1, 'spam')`, [uid(500)], /active account/);
    await denied('insert into public.member_preferences (user_id) values ($1)', [ALICE], /row-level security/);
  });
});

await test('a suspended member may still export and delete their account', async () => {
  await setStatus(ADMIN, DAVE, 'suspended', 'Testing suspension.');
  await as(DAVE, async () => {
    assert.ok(await scalar('select public.export_my_data()'));
    await db.query(`select public.delete_my_account('DELETE')`);
  });
  assert.equal(Number(await scalar('select count(*) from public.profiles where id = $1', [DAVE])), 0);
});

await test('removing an admin is audited and takes effect at once', async () => {
  await db.query('delete from public.admins where user_id = $1', [ADMIN2]);
  assert.equal(await as(ADMIN2, () => scalar('select public.is_admin()')), false);
  assert.equal(Number(await scalar(`select count(*) from public.audit_log where action = 'admin.removed'`)), 1);
});

// ---------- retention ----------
await test('the retention job removes only expired records and leaves history protected', async () => {
  await db.exec(`
    insert into public.audit_log (actor_role, action, entity_type, created_at) values ('system','old','x', now() - interval '25 months');
    insert into public.moderation_actions (target_type, target_id, action, created_at) values ('profile', '${BOB}', 'note', now() - interval '25 months');
    insert into public.notifications (user_id, title, created_at, read_at) values ('${BOB}','old read', now() - interval '91 days', now()),
      ('${BOB}','old unread', now() - interval '91 days', null);
  `);
  const out = await scalar('select private.purge_expired_records()');
  assert.deepEqual(out, { notifications: 1, reports: 0, moderation_actions: 1, audit_log: 1 });
  await denied('delete from public.audit_log', [], /append-only/);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
await db.close();
process.exit(failures.length ? 1 : 0);
