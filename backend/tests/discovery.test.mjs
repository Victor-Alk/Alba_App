// Tests for backend/supabase/migrations/003_discovery.sql, applied after the real 001 and 002, in PGlite
// (Postgres in WebAssembly) against the stub in accounts_supabase_stub.sql. No Supabase project is contacted.
//
// Install PGlite OUTSIDE the project folder (it syncs to a cloud drive), then:
//   PGLITE_DIR=/some/scratch/folder node "<project>/backend/tests/discovery.test.mjs"
//
// PGlite has one connection, so two RSVPs racing for the last place cannot be tested here.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

if (!process.env.PGLITE_DIR) {
  console.error('Set PGLITE_DIR to a folder outside the project where @electric-sql/pglite is installed.');
  process.exit(2);
}
process.env.TZ = 'Africa/Nairobi';  // filters.js and rank.js are compared on Nairobi time
const base = join(process.env.PGLITE_DIR, 'node_modules/@electric-sql/pglite/dist');
const { PGlite } = await import(pathToFileURL(join(base, 'index.js')).href);
const { pg_trgm } = await import(pathToFileURL(join(base, 'contrib/pg_trgm.js')).href);

const here = dirname(fileURLToPath(import.meta.url));
const read = p => readFileSync(join(here, p), 'utf8');
const FILES = ['accounts_supabase_stub.sql', '../supabase/migrations/001_core_accounts.sql',
  '../supabase/migrations/002_organisers.sql', '../supabase/migrations/003_discovery.sql'];
async function freshDb() {
  const d = new PGlite({ extensions: { pg_trgm } });
  for (const f of FILES) await d.exec(read(f));
  return d;
}
const db = await freshDb();

// ---------- helpers ----------
const q = async (sql, p) => (await db.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];
const scalar = async (sql, p) => Object.values((await one(sql, p)) ?? {})[0];
const pad = (n, w = 12) => String(n).padStart(w, '0');
const uid = n => `00000000-0000-4000-8000-${pad(n)}`;
async function as(who, fn) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [who || '']);
  await db.exec(`set role ${who ? 'authenticated' : 'anon'}`);
  try { return await fn(); }
  finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claim.sub', '', false)`); }
}
const refused = async (fn, pattern) => assert.rejects(fn, e => { assert.match(e.message, pattern, e.message); return true; });
let passed = 0; const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok    ' + name); }
  catch (e) { failures.push(name); console.log('  FAIL  ' + name + '\n        ' + e.message.split('\n').slice(0, 12).join('\n        ')); }
}

// A fixed "now": a Wednesday at 10:00 Nairobi time, 7 to 13 days ahead of the real clock, so that
// the few checks in 002 that use the real clock still see these events as future ones.
const NOW = await scalar(`select to_char((d + ((3 - extract(dow from d)::int + 7) % 7)) + time '10:00', 'YYYY-MM-DD"T"HH24:MI:SS') || '+03:00'
                          from (select (now() at time zone 'Africa/Nairobi')::date + 7 as d) x`);
await db.query(`select set_config('cityatlas.test_now', $1, false)`, [NOW]);
const setNow = v => db.query(`select set_config('cityatlas.test_now', $1, false)`, [v]);
const day = (offset, time = '19:00') => {
  const d = new Date(NOW.slice(0, 10) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + offset);
  return `${d.toISOString().slice(0, 10)}T${time}:00+03:00`;
};
const ago = days => new Date(Date.parse(NOW) - days * 864e5).toISOString();

// ---------- fixtures (all invented) ----------
for (let n = 1; n <= 80; n++) {
  await db.query('insert into auth.users (id, raw_user_meta_data) values ($1, $2)', [uid(n), JSON.stringify({ display_name: `Tester ${pad(n, 2)}` })]);
}
const [VIEWER, NEWBIE, STRANGER, TEAMDOOR, TEAMNOFLAG, ADMIN] = [1, 2, 3, 4, 5, 6].map(uid);
await db.query('insert into public.admins (user_id) values ($1)', [ADMIN]);
const crowd = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => uid(from + i));
const orgId = n => `00000000-0000-4000-9000-${pad(n)}`;
const HOSTS = { jazz: [1, 71], walk: [2, 72], table: [3, 73], clay: [4, 74], gone: [5, 75] };
for (const [handle, [n, owner]] of Object.entries(HOSTS)) {
  await db.query(`insert into public.organisers (id, owner_id, handle, name, status, verified_at) values ($1,$2,$3,$4,'approved',now())`,
    [orgId(n), uid(owner), `${handle}-host`, `${handle[0].toUpperCase()}${handle.slice(1)} House`]);
}
const JAZZ_OWNER = uid(71), WALK_OWNER = uid(72);
await db.query(`insert into public.organiser_members (organiser_id,user_id,can_manage_events,can_view_analytics,status)
  values ($1,$2,true,false,'active'), ($1,$3,false,false,'active')`, [orgId(1), TEAMDOOR, TEAMNOFLAG]);

const E = {}; let seq = 0;
async function event(key, o) {
  const id = `00000000-0000-4000-a000-${pad(++seq)}`; E[key] = id;
  const v = { host: 'jazz', title: key, hook: 'A small night worth a look', about: 'About this one.', start: day(3), hood: 'Westlands',
    price: 0, type: o.price ? 'paid' : 'free', cap: 100, vis: 'public', cats: ['Live Music'], moods: ['Intimate'], auds: ['solo'], status: 'live', lat: -1.2639, lng: 36.8086, ...o };
  await db.query(`insert into public.events (id,organiser_id,title,hook,about,starts_at,ends_at,neighbourhood,venue,lat,lng,price_kes,price_type,capacity,visibility,status,payment_details)
    values ($1,$2,$3,$4,$5,$6::timestamptz,$6::timestamptz + interval '3 hours',$7,'A venue',$8,$9,$10,$11,$12,$13,'draft',$14)`,
    [id, orgId(HOSTS[v.host][0]), v.title, v.hook, v.about, v.start, v.hood, v.lat, v.lng, v.price, v.type, v.cap, v.vis, v.type === 'paid' ? 'Pay the host at the door' : '']);
  for (const c of v.cats) await db.query('insert into public.event_categories values ($1,$2)', [id, c]);
  for (const m of v.moods) await db.query('insert into public.event_moods values ($1,$2)', [id, m]);
  for (const a of v.auds) await db.query('insert into public.event_audiences values ($1,$2)', [id, a]);
  if (v.status !== 'draft') {
    await db.query(`update public.events set status='live' where id=$1`, [id]);
    await db.query(`update public.events set review_status=$2 where id=$1`, [id, v.review || 'approved']);
  }
  if (v.status === 'cancelled') await db.query(`update public.events set status='cancelled' where id=$1`, [id]);
  return id;
}
let codeSeq = 0;
async function going(eventKey, people, { at = ago(1), status = 'going', source = 'other' } = {}) {
  for (const p of people) await db.query(`insert into public.rsvps (user_id,event_id,status,guests,ticket_code,source,created_at,updated_at)
    values ($1,$2,$3,1,$4,$5,$6,$6)`, [p, E[eventKey], status, `CA-TEST${pad(++codeSeq)}`, source, at]);
}

await event('jazzPast', { title: 'Cellar Jazz Evening', start: day(-20), price: 1000, moods: ['Intimate', 'Sophisticated'] });
await event('jazzNext', { title: 'Rooftop Saxophone Session', start: day(2), price: 1200, moods: ['Intimate', 'Sophisticated'] });
await event('vinyl', { title: 'Vinyl Listening Night', start: day(0, '19:30'), price: 500, hood: 'Parklands', lat: -1.261, lng: 36.83, cats: ['Live Music', 'Arts & Culture'], moods: ['Intimate', 'Chill'] });
await event('freeTonight', { host: 'table', title: 'Sundowner Board Games', start: day(0, '18:00'), hood: 'Kilimani', lat: -1.2889, lng: 36.7889, cats: ['Networking'], moods: ['Chill', 'Casual'], auds: ['solo', 'groups'] });
await event('walk', { host: 'walk', title: 'Forest Morning Walk', start: day(1, '07:00'), hood: 'Gigiri', lat: -1.2306, lng: 36.8056, cats: ['Outdoors'], moods: ['Chill', 'Relaxed', 'Intimate'], auds: ['solo', 'family', 'muslim'] });
await event('hike', { host: 'walk', title: 'Sunrise Ridge Hike', start: day(3, '05:30'), price: 1200, hood: 'Karen', lat: -1.3197, lng: 36.7073, cats: ['Outdoors'], moods: ['Energetic'], auds: ['groups'] });
await event('pottery', { host: 'clay', title: 'Pottery for Beginners', start: day(4, '10:00'), price: 2000, hood: 'Lavington', lat: -1.2795, lng: 36.7695, cats: ['Workshops'], moods: ['Cozy'], auds: ['beginners', 'solo'], about: 'Make a bowl by hand, with patient help.' });
await event('donation', { host: 'table', title: 'Open Mic Evening', start: day(1, '18:00'), type: 'donation', hood: 'Nairobi CBD', lat: -1.2841, lng: 36.8233, cats: ['Arts & Culture'], moods: ['Lively'] });
await event('market', { host: 'clay', title: 'Makers Market', start: day(10, '10:00'), hood: 'Spring Valley', lat: -1.2417, lng: 36.7889, cats: ['Arts & Culture', 'Food & Drink'], moods: ['Vibrant'], auds: ['family', 'pet'] });
await event('supper', { host: 'table', title: 'Supper Club', start: day(5, '18:30'), price: 5500, hood: 'Upper Hill', lat: -1.299, lng: 36.815, cats: ['Food & Drink'], moods: ['Intimate'], auds: ['groups'] });
await event('tiny', { host: 'clay', title: 'Two Seat Letterpress', start: day(6, '14:00'), cap: 2, cats: ['Workshops'], moods: ['Cozy'] });
await event('secret', { title: 'Zebracorn Private Soiree', about: 'Zebracorn invitation only.', start: day(2), vis: 'invite' });
await event('secretPast', { title: 'Zebracorn Earlier Gathering', start: day(-10), vis: 'invite' });
await event('draft', { title: 'Quokka Draft Night', start: day(2), status: 'draft' });
await event('cancelled', { title: 'Quokka Cancelled Night', start: day(2), status: 'cancelled' });
await event('goneHost', { host: 'gone', title: 'Quokka Suspended Host Night', start: day(2) });
await event('unreviewed', { title: 'Quokka Waiting Night', start: day(2), review: 'pending_review' });
await event('changes', { title: 'Quokka Changes Night', start: day(2), review: 'changes_requested' });
await db.query(`update public.organisers set status='suspended' where id=$1`, [orgId(5)]);
const HIDDEN = ['secret', 'secretPast', 'draft', 'cancelled', 'goneHost', 'unreviewed', 'changes'].map(k => E[k]);

const search = async (args = {}, who = null) => as(who, async () => {
  const keys = Object.keys(args);
  const rows = await q(`select * from public.search_events(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) order by result_position`, keys.map(k => args[k]));
  return rows.map(r => ({ ...r, key: Object.keys(E).find(k => E[k] === r.event_id) }));
});
const keys = rows => rows.map(r => r.key).sort();
const feed = async (name, who, limit = 20) => as(who, async () => {
  const rows = await q(`select * from public.${name}($1) order by result_position`, [limit]);
  return rows.map(r => ({ ...r, key: Object.keys(E).find(k => E[k] === r.event_id) }));
});
const social = async k => (await as(null, () => q('select * from public.event_social($1)', [[E[k]]])))[0];
const trendKeys = async () => (await q('select event_id from discovery_private.trending()')).map(r => Object.keys(E).find(k => E[k] === r.event_id)).sort();

console.log('discovery tests, now = ' + NOW);

// ---------- security ----------
const TABLES = ['rsvps', 'saved_events', 'interactions', 'feed_impression_daily', 'discovery_neighbourhoods', 'discovery_config', 'event_search', 'filter_clusters', 'filter_tags'];
await test('row level security is on for every discovery table', async () => {
  const rows = await q(`select relname from pg_class where relname = any($1) and relnamespace='public'::regnamespace and relrowsecurity`, [TABLES]);
  assert.equal(rows.length, TABLES.length);
});
await test('every SECURITY DEFINER function added by 003 pins search_path', async () => {
  const bad = await q(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','discovery_private') and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) c where c like 'search_path=%')`);
  assert.deepEqual(bad, []);
});
await test('anon cannot read personal tables, the search index or internal functions', async () => {
  for (const t of ['rsvps', 'saved_events', 'interactions', 'event_search', 'feed_impression_daily']) {
    await refused(() => as(null, () => q(`select * from public.${t}`)), /permission denied/);
  }
  await refused(() => as(VIEWER, () => q('select * from public.event_search')), /permission denied/);
  await refused(() => as(VIEWER, () => q('select * from discovery_private.trending()')), /permission denied/);
  await refused(() => as(VIEWER, () => q('select * from discovery_private.history($1)', [STRANGER])), /permission denied/);
  await refused(() => as(null, () => q('select public.rsvp_to_event($1)', [E.walk])), /permission denied/);
  await refused(() => as(null, () => q('select public.organiser_overview($1)', [orgId(1)])), /permission denied/);
});
await test('members cannot write rsvps or interactions directly, or change weights', async () => {
  await refused(() => as(VIEWER, () => q(`insert into public.rsvps (user_id,event_id,ticket_code) values ($1,$2,'x')`, [VIEWER, E.walk])), /permission denied/);
  await refused(() => as(VIEWER, () => q(`update public.rsvps set status='attended'`)), /permission denied/);
  await refused(() => as(VIEWER, () => q(`insert into public.interactions (user_id,event_id,kind,day) values ($1,$2,'view',current_date)`, [VIEWER, E.walk])), /permission denied/);
  await as(VIEWER, () => q(`update public.discovery_config set value=1 where key='privacy.min_group'`));
  assert.equal(Number(await scalar(`select value from public.discovery_config where key='privacy.min_group'`)), 5);
  await refused(() => as(VIEWER, () => q('select public.purge_old_interactions(30)')), /not allowed/);
  await refused(() => as(null, () => q('select public.purge_old_interactions(30)')), /permission denied/);
});
await test('the minimum group cannot be configured below 5', async () => {
  await db.query(`update public.discovery_config set value=1 where key='privacy.min_group'`);
  assert.equal(Number(await scalar('select discovery_private.k()')), 5);
  await db.query(`update public.discovery_config set value=5 where key='privacy.min_group'`);
});
await test('the listing view agrees with public.is_event_listed() from 002', async () => {
  const diff = await q(`select e.id from public.events e where public.is_event_listed(e.id)
    is distinct from exists (select 1 from discovery_private.public_events v where v.id = e.id)`);
  assert.deepEqual(diff, []);
});

// ---------- search phrases ----------
const parse = async s => (await one('select public.parse_search_query($1) as j', [s])).j;
await test('phrase: free chill things tonight in kilimani under 2000', async () => {
  const p = await parse('free chill things tonight in Kilimani under 2000');
  assert.deepEqual([p.price, p.when, p.times, p.neighbourhood, p.max_price, p.tags, p.words],
    ['free', 'today', ['evening', 'late'], 'Kilimani', 2000, ['chill'], []]);
});
await test('phrases: money, weekday, audience tags, places', async () => {
  assert.equal((await parse('jazz under 2k')).max_price, 2000);
  assert.equal((await parse('dinner below KES 1,500')).max_price, 1500);
  const d = await parse('date night this weekend');
  assert.deepEqual([d.tags, d.when, d.times], [['date', 'intimate'], 'weekend', []]);
  const ss = await parse('slow sunday, meet people');
  assert.deepEqual([ss.tags, ss.when], [['slow-sunday', 'social'], null]);
  const s = await parse('something for the kids on Saturday');
  assert.equal(s.when, 'date'); assert.equal(s.date.slice(0, 10), day(3).slice(0, 10)); assert.deepEqual(s.tags, ['family']);
  assert.equal((await parse('walk in langata')).neighbourhood, "Lang'ata");
  assert.equal((await parse('walk in Lang’ata')).neighbourhood, "Lang'ata");
  assert.equal((await parse('something in the cbd')).neighbourhood, 'Nairobi CBD');
  assert.equal((await parse('anything on thika road')).zone, 'thika-road');
  const m = await parse('live music near me tomorrow morning');
  assert.deepEqual([m.tags, m.near_me, m.when, m.times], [['live-music'], true, 'tomorrow', ['morning']]);
  assert.deepEqual((await parse("pottery' ; drop table events; --")).words, ['pottery', 'drop', 'table']);
  assert.deepEqual((await parse('%_ \\ :* & | !()')).words, []);
});
await test('hostile or very long input does not break search', async () => {
  for (const s of ["'", '((( &&& |||', 'a:* !b', 'x'.repeat(5000), 'under 99999999999999999999', '']) await search({ p_q: s });
});

// ---------- search filters ----------
const LISTED = ['jazzNext', 'vinyl', 'freeTonight', 'walk', 'hike', 'pottery', 'donation', 'market', 'supper', 'tiny'];
await test('search with no filter returns exactly the upcoming public listed events', async () => {
  const r = await search({ p_limit: 100 });
  assert.deepEqual(keys(r), [...LISTED].sort());
  assert.equal(Number(r[0].total_count), LISTED.length);
});
await test('hidden events never appear, for anyone, even when searched by their own words', async () => {
  for (const who of [null, VIEWER]) {
    for (const p_q of ['zebracorn', 'quokka', 'zebracron']) assert.deepEqual(await search({ p_q }, who), []);
    const all = await search({ p_limit: 100 }, who);
    assert.ok(all.every(r => !HIDDEN.includes(r.event_id)));
  }
  assert.deepEqual(await search({ p_q: 'zebracorn' }, JAZZ_OWNER), [], 'not even the host sees it in discovery');
});
await test('when: today, tonight, tomorrow, weekend, week and a chosen date', async () => {
  assert.deepEqual(keys(await search({ p_when: 'today' })), ['freeTonight', 'vinyl']);
  assert.deepEqual(keys(await search({ p_when: 'tonight' })), ['freeTonight', 'vinyl']);
  assert.deepEqual(keys(await search({ p_when: 'tomorrow' })), ['donation', 'walk']);
  assert.deepEqual(keys(await search({ p_when: 'weekend' })), ['hike', 'pottery']);
  assert.ok(!keys(await search({ p_when: 'week' })).includes('market'));
  assert.deepEqual(keys(await search({ p_when: 'date', p_date: day(5).slice(0, 10) })), ['supper']);
});
await test('time of day, audiences (all), moods and categories (any), mood shortcut', async () => {
  assert.deepEqual(keys(await search({ p_times: ['morning'] })), ['hike', 'market', 'pottery', 'walk']);
  assert.deepEqual(keys(await search({ p_audiences: ['solo', 'family'] })), ['walk']);
  assert.deepEqual(keys(await search({ p_moods: ['Cozy', 'Energetic'] })), ['hike', 'pottery', 'tiny']);
  assert.deepEqual(keys(await search({ p_categories: ['Outdoors', 'Workshops'] })), ['hike', 'pottery', 'tiny', 'walk']);
  assert.deepEqual(keys(await search({ p_moods: ['Chill'], p_intent_moods: ['Casual'] })), ['freeTonight']);
});
await test('price: free, paid with a ceiling, donation', async () => {
  assert.ok((await search({ p_price: 'free' })).every(r => ['freeTonight', 'walk', 'market', 'tiny'].includes(r.key)));
  assert.deepEqual(keys(await search({ p_price: 'paid', p_max_price: 1200 })), ['hike', 'jazzNext', 'vinyl']);
  assert.deepEqual(keys(await search({ p_price: 'donation' })), ['donation']);
});
await test('neighbourhood, zone and map viewport', async () => {
  assert.deepEqual(keys(await search({ p_neighbourhood: 'Gigiri' })), ['walk']);
  assert.deepEqual(keys(await search({ p_zone: 'south-langata' })), ['hike']);
  assert.deepEqual(keys(await search({ p_min_lat: -1.325, p_max_lat: -1.315, p_min_lng: 36.70, p_max_lng: 36.72 })), ['hike']);
});
await test('free text: full text, stemming, typo tolerance, and combined with phrase filters', async () => {
  assert.deepEqual(keys(await search({ p_q: 'pottery' })), ['pottery']);
  assert.deepEqual(keys(await search({ p_q: 'potery' })), ['pottery']);
  assert.deepEqual(keys(await search({ p_q: 'bowls' })), ['pottery']);
  assert.deepEqual(keys(await search({ p_q: 'saxophone' })), ['jazzNext']);
  assert.deepEqual(keys(await search({ p_q: 'free chill things tonight in kilimani under 2000' })), ['freeTonight']);
  assert.deepEqual(await search({ p_q: 'submarine' }), []);
});
await test('sorting: nearest, tonight first, relevance; paging keeps the total', async () => {
  const near = await search({ p_sort: 'nearest', p_lat: -1.3197, p_lng: 36.7073 });
  assert.equal(near[0].key, 'hike'); assert.ok(near.every((r, i) => i === 0 || +r.distance_km >= +near[i - 1].distance_km));
  assert.equal((await search({ p_sort: 'nearest', p_neighbourhood: 'Gigiri' }))[0].distance_km !== null, true);
  const t = await search({ p_sort: 'tonight' });
  assert.deepEqual(t.slice(0, 2).map(r => r.key), ['freeTonight', 'vinyl']);
  assert.equal((await search({ p_sort: 'relevance', p_q: 'pottery' }))[0].key, 'pottery');
  const page = await search({ p_limit: 3, p_offset: 3 });
  assert.deepEqual([page.length, Number(page[0].total_count), page[0].result_position], [3, LISTED.length, 4]);
  await refused(() => search({ p_sort: 'secret' }), /unknown sort/);
});
await test('the search index follows edits to an event and its tags', async () => {
  await db.query(`update public.events set title='Pottery and Kiln Morning' where id=$1`, [E.pottery]);
  await db.query(`update public.events set review_status='approved' where id=$1`, [E.pottery]); // a new title is reviewed again
  assert.deepEqual(keys(await search({ p_q: 'kiln' })), ['pottery']);
  await db.query(`update public.event_categories set category='Wellness' where event_id=$1`, [E.pottery]);
  assert.deepEqual(keys(await search({ p_q: 'wellness pottery' })), ['pottery'], 'the new tag is a phrase filter straight away');
  assert.deepEqual(keys(await search({ p_categories: ['Wellness'] })), ['pottery']);
  await db.query(`update public.event_categories set category='Workshops' where event_id=$1`, [E.pottery]);
});

// ---------- the filter map: SQL must behave exactly like web_app/js/taxonomy.js ----------
const T = await import(pathToFileURL(join(here, '../../web_app/js/taxonomy.js')).href);
const D_ = await import(pathToFileURL(join(here, '../../web_app/js/data.js')).href);
await test('the tag tables are the same map as taxonomy.js', async () => {
  const rows = await q('select * from public.filter_tags where sort_order < 100 order by sort_order');
  assert.equal(Number(await scalar('select count(*) from public.filter_tags')), rows.length, 'no extra tag was needed for the starting mood library');
  const want = [...T.CLUSTERS.flatMap(c => c.tags.map(t => [t, c.id])), ...T.NEEDS.map(t => [t, null])];
  assert.deepEqual(rows.map(r => [r.id, r.cluster_id, r.label, r.kind, r.field, r.match_values, r.core]),
    want.map(([t, c]) => [t.id, c, t.label, t.kind, t.field, t.values, t.core]));
  const clusters = await q('select id, label, hint, icon from public.filter_clusters order by sort_order');
  assert.deepEqual(clusters.map(c => [c.id, c.label, c.hint, c.icon]), T.CLUSTERS.map(c => [c.id, c.label, c.hint, c.icon]));
  assert.deepEqual(rows.filter(r => r.required).map(r => r.id), want.filter(([tag]) => T.isRequired(tag.id)).map(([tag]) => tag.id), 'required tags');
});
await test('parity: SQL match_tags equals matchTags() on 4,000 seeded random cases and every tag pair', async () => {
  let seed = 20261201; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pick = (list, max) => { const out = new Set(); const n = Math.floor(rnd() * (max + 1)); while (out.size < n) out.add(list[Math.floor(rnd() * list.length)]); return [...out]; };
  const values = f => [...new Set(T.ALL_TAGS.filter(t => t.field === f).flatMap(t => t.values))];
  const cats = [...new Set([...D_.CATEGORIES, ...values('categories')])], moods = [...new Set([...D_.MOODS, ...values('moods')])], auds = D_.AUDIENCES.map(a => a.id);
  const ids = [...T.ALL_TAGS.map(t => t.id), 'not-a-tag'];
  const event = () => ({ categories: pick(cats, 4), moods: pick(moods, 6), audiences: pick(auds, 4) });
  const cases = [];
  for (let i = 0; i < 4000; i++) cases.push({ e: event(), ids: pick(ids, 5) });
  const probes = Array.from({ length: 12 }, event);
  for (const a of ids) for (const b of ids) for (const e of probes.slice(0, 4)) cases.push({ e, ids: [a, b] });
  for (const e of probes) cases.push({ e, ids: [] });
  const sql = await q(`select discovery_private.match_tags(
       array(select jsonb_array_elements_text(c -> 'e' -> 'categories')), array(select jsonb_array_elements_text(c -> 'e' -> 'moods')),
       array(select jsonb_array_elements_text(c -> 'e' -> 'audiences')), array(select jsonb_array_elements_text(c -> 'ids'))) as ok
     from jsonb_array_elements($1::jsonb) with ordinality x(c, n) order by n`, [JSON.stringify(cases)]);
  const wrong = cases.filter((c, i) => T.matchTags(c.e, c.ids) !== sql[i].ok);
  assert.equal(wrong.length, 0, `${wrong.length} differ, first: ${JSON.stringify(wrong[0])}`);
  const yes = sql.filter(r => r.ok).length;
  assert.ok(yes > 300 && yes < cases.length - 300, 'the cases exercise both outcomes: ' + yes + '/' + cases.length);
});
const asJs = async () => (await q(`select v.id, discovery_private.cats(v.id) as categories, discovery_private.moods(v.id) as moods,
  discovery_private.audiences(v.id) as audiences from discovery_private.public_events v
  where discovery_private.ends(v.starts_at, v.ends_at) > discovery_private.now_()`)).map(r => ({ ...r, key: Object.keys(E).find(k => E[k] === r.id) }));
const TAG_SETS = [['live-music'], ['groups', 'solo'], ['groups', 'social'], ['live-music', 'outdoors'], ['live-music', 'nightlife'], ['intimate', 'solo'], ['chill', 'outdoors', 'wellness'], ['family', 'pet'], ['solo', 'groups'], ['workshops', 'arts', 'beginners'], ['muslim', 'outdoors'], ['markets']];
await test('parity end to end: search with tags returns what matchTags() keeps', async () => {
  const listed = await asJs();
  for (const ids of TAG_SETS) {
    assert.deepEqual(keys(await search({ p_tags: ids, p_limit: 100 })), listed.filter(e => T.matchTags(e, ids)).map(e => e.key).sort(), ids.join('+'));
  }
});
const options = async (f = {}) => Object.fromEntries((await as(null, () => q('select * from public.filter_options($1)', [JSON.stringify(f)]))).map(r => [r.tag_id, r]));
// filters.js reads the device clock, so give it the test clock in Nairobi time while it runs.
async function onTestClock(fn) {
  const Real = globalThis.Date, at = Real.parse(NOW);
  globalThis.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [at])); } static now() { return at; } };
  try { return await fn(); } finally { globalThis.Date = Real; }
}
const F = await import(pathToFileURL(join(here, '../../web_app/js/filters.js')).href);
const asWebEvents = async () => (await q(`select v.id, v.title, v.hook, v.about, v.venue, v.neighbourhood, v.price_kes as price, v.price_type as "priceType",
    to_char(v.starts_at at time zone 'Africa/Nairobi', 'YYYY-MM-DD') as date, to_char(v.starts_at at time zone 'Africa/Nairobi', 'HH24:MI') as time,
    discovery_private.cats(v.id) as categories, discovery_private.moods(v.id) as moods, discovery_private.audiences(v.id) as audiences
  from discovery_private.public_events v where discovery_private.ends(v.starts_at, v.ends_at) > discovery_private.now_()`));
const toSql = f => ({ p_q: f.q || null, p_when: /^\d{4}-/.test(f.when) ? 'date' : f.when, p_date: /^\d{4}-/.test(f.when) ? f.when : null,
  p_times: f.times, p_tags: f.tags, p_price: f.price, p_max_price: f.maxPrice, p_zone: f.zone, p_neighbourhood: f.hood, p_limit: 100 });
const WEB_CASES = [
  {}, { tags: ['live-music'] }, { tags: ['live-music', 'nightlife', 'outdoors'] }, { tags: ['groups', 'solo'] }, { when: 'today' }, { when: 'tomorrow' },
  { when: 'weekend' }, { when: 'week' }, { when: day(5).slice(0, 10) }, { when: 'today', times: ['evening', 'late'] }, { times: ['morning'] },
  { price: 'free' }, { price: 'paid' }, { price: 'donation' }, { maxPrice: 1200 }, { zone: 'uptown' }, { hood: 'Karen' },
  { q: 'live music', tags: ['nightlife'] }, { q: 'something chill', tags: ['wellness'] }, { q: 'date night' }, { q: 'solo under 1000' },
  { q: 'free tonight' }, { q: 'a walk on thursday' }, { q: 'pottery this weekend' }, { q: 'saxophone' }, { q: 'outdoors tomorrow morning' },
  { q: 'for kids' }, { q: 'in gigiri' }, { q: 'chill in kilimani tonight under 500', tags: ['solo'] },
];
await test('parity: search_events returns what applyFilters() in filters.js returns, phrases included', async () => {
  const listed = await asWebEvents();
  let nonEmpty = 0;
  for (const c of WEB_CASES) {
    const f = { ...F.emptyFilters(), ...c };
    const want = (await onTestClock(() => F.applyFilters(listed, f))).map(e => e.id).sort();
    const got = (await search(toSql(f))).map(r => r.event_id).sort();
    const name = id => Object.keys(E).find(k => E[k] === id);
    assert.deepEqual(got.map(name), want.map(name), JSON.stringify(c));
    if (want.length) nonEmpty++;
  }
  assert.ok(nonEmpty >= 22, 'most cases return something: ' + nonEmpty);
});
await test('parity: pill and refine-panel counts equal togglePill() and facetCount()', async () => {
  const listed = await asWebEvents();
  for (const c of [{}, { tags: ['live-music'] }, { tags: ['solo', 'outdoors'] }, { price: 'free' }, { q: 'chill' }, { when: 'weekend' }]) {
    const f = { ...F.emptyFilters(), ...c };
    const o = await options(Object.fromEntries(Object.entries({ q: f.q || undefined, when: f.when === 'any' ? undefined : f.when, tags: f.tags, price: f.price === 'any' ? undefined : f.price }).filter(([, v]) => v !== undefined)));
    await onTestClock(() => {
      for (const id of ['live-music', 'nightlife', 'outdoors', 'intimate', 'solo', 'groups', 'workshops', 'chill']) {
        assert.equal(o[id].facet_count, F.facetCount(listed, f, id), 'facet ' + id + ' ' + JSON.stringify(c));
        if (!F.isPillOn(f, id)) assert.equal(o[id].matching_count, F.applyFilters(listed, F.togglePill(f, id)).length, 'pill ' + id + ' ' + JSON.stringify(c));
      }
      for (const id of ['when:today', 'when:tonight', 'when:tomorrow', 'when:weekend', 'free']) {
        if (!F.isPillOn(f, id)) assert.equal(o[id].matching_count, F.applyFilters(listed, F.togglePill(f, id)).length, 'pill ' + id + ' ' + JSON.stringify(c));
      }
    });
  }
});
await test('tag counts match countTags() over public upcoming events only; non-core tags appear with supply', async () => {
  const o = await options(); const js = T.countTags(await asJs());
  for (const t of T.ALL_TAGS) {
    assert.equal(o[t.id].upcoming_count, js[t.id], t.id);
    assert.equal(o[t.id].offered, T.isOffered(t, js), t.id);
  }
  assert.equal(o.markets.offered, false);
  await event('stall', { host: 'clay', title: 'Quiet Stall Day', start: day(8, '11:00'), cats: ['Markets'], moods: ['Casual'], status: 'draft' });
  assert.equal((await options()).markets.offered, false, 'a draft does not open a filter');
  await db.query(`update public.events set status='live' where id=$1`, [E.stall]);
  assert.equal((await options()).markets.offered, false, 'nor does an event waiting for review');
  await db.query(`update public.events set review_status='approved' where id=$1`, [E.stall]);
  assert.deepEqual([(await options()).markets.offered, (await options()).markets.upcoming_count], [true, 1]);
  await db.query('delete from public.events where id=$1', [E.stall]); delete E.stall;
});
await test('no dead ends: every matching_count equals the results of adding that pill', async () => {
  for (const f of [{}, { tags: ['live-music'] }, { tags: ['solo'], price: 'free' }, { when: 'weekend' }]) {
    const o = await options(f);
    const args = Object.fromEntries(Object.entries({ p_tags: f.tags, p_price: f.price, p_when: f.when }).filter(([, v]) => v));
    for (const id of ['outdoors', 'intimate', 'solo', 'nightlife']) {
      assert.equal(o[id].matching_count, (await search({ ...args, p_tags: [...(f.tags || []), id], p_limit: 100 })).length, id + JSON.stringify(f));
    }
    assert.equal(o['when:tonight'].matching_count, (await search({ ...args, p_when: 'today', p_times: ['evening', 'late'] })).length);
    assert.equal(o.free.matching_count, (await search({ ...args, p_price: 'free' })).length);
  }
});
await test('days of the week filter; unknown filter keys are refused, not ignored', async () => {
  assert.deepEqual(keys(await search({ p_days: [6] })), ['hike', 'market'], 'Saturdays are 3 and 10 days after the Wednesday clock');
  await refused(() => options({ catgories: ['Outdoors'] }), /unknown filter/);
  await refused(() => as(null, () => q(`select * from public.feed_others_going(5, '{}', '{"neighborhood":"Karen"}')`)), /unknown filter/);
});

await test('unapproved events are invisible to counts too, however busy', async () => {
  await going('unreviewed', crowd(20, 30));
  assert.equal(await social('unreviewed'), undefined);
  assert.ok(!(await trendKeys()).includes('unreviewed'));
  assert.equal((await options()).nightlife.upcoming_count, 0);
  await db.query('delete from public.rsvps where event_id=$1', [E.unreviewed]);
});
await test('a changed ticket link pulls the event from discovery, and holders do not see the unreviewed link', async () => {
  const [holder, host] = [uid(79), JAZZ_OWNER];
  await as(holder, () => q('select * from public.rsvp_to_event($1)', [E.jazzNext]));
  const read = () => as(holder, () => q('select ticket_url from public.events where id=$1', [E.jazzNext]));
  assert.equal((await read()).length, 1);
  await as(host, () => q(`update public.events set ticket_url='https://example.com/changed' where id=$1`, [E.jazzNext]));
  assert.equal(await scalar('select review_status from public.events where id=$1', [E.jazzNext]), 'pending_review');
  assert.ok(!keys(await search({ p_limit: 100 })).includes('jazzNext'));
  assert.equal((await read()).length, 0);
  assert.equal(await as(holder, () => scalar('select public.cancel_rsvp($1)', [E.jazzNext])), true, 'they can still step back');
  await db.query(`update public.events set review_status='approved' where id=$1`, [E.jazzNext]);
  await db.query('delete from public.rsvps where user_id=$1', [holder]);
});
await test('an admin-approved mood becomes a filter once an upcoming event uses it', async () => {
  await refused(() => as(NEWBIE, () => q(`insert into public.mood_library (name, cluster_id) values ('Candlelit','table')`)), /row-level security/);
  await as(ADMIN, () => q(`insert into public.mood_library (name, cluster_id) values ('Candlelit','table')`));
  let o = await options();
  assert.deepEqual([o.candlelit.cluster_id, o.candlelit.offered, o.candlelit.core], ['table', false, false]);
  await db.query(`insert into public.event_moods values ($1, 'Candlelit')`, [E.supper]);
  o = await options();
  assert.deepEqual([o.candlelit.offered, o.candlelit.upcoming_count], [true, 1]);
  assert.deepEqual(keys(await search({ p_tags: ['candlelit'] })), ['supper']);
  assert.deepEqual(keys(await search({ p_q: 'candlelit' })), ['supper']);
  await db.query(`delete from public.event_moods where mood='Candlelit'`);
});

// ---------- cold start ----------
await test('cold start (guest and new member): honest fallback reasons, nothing hidden', async () => {
  for (const who of [null, NEWBIE]) {
    const a = await feed('feed_because_you_went', who);
    assert.ok(a.length > 3 && a.every(r => r.is_fallback && r.reason_code === 'cold_start'));
    const b = await feed('feed_missing_out', who);
    assert.ok(b.length > 3 && b.every(r => r.is_fallback && r.reason.startsWith('Something to try')));
    const c = await feed('feed_others_going', who);
    assert.ok(c.length > 3 && c.every(r => r.is_fallback && /Too little activity/.test(r.reason)));
    for (const r of [...a, ...b, ...c]) assert.ok(!HIDDEN.includes(r.event_id));
  }
});

// ---------- minimum group size, opt-outs ----------
await test('4 people: no count, no trending, no "others are going"; 5 people: a banded "5+"', async () => {
  await going('market', crowd(10, 13));
  assert.equal((await social('market')).going_band, null);
  assert.deepEqual(await trendKeys(), []);
  assert.ok((await feed('feed_others_going', NEWBIE)).every(r => r.is_fallback));
  await going('market', [uid(14)]);
  assert.equal((await social('market')).going_band, 5);
  assert.deepEqual(await trendKeys(), ['market']);
  const c = await feed('feed_others_going', NEWBIE);
  assert.deepEqual(c.map(r => [r.key, r.reason, r.is_fallback]), [['market', '5+ people are going', false]]);
});
await test('counts move in steps of 5 and never show the exact number', async () => {
  await going('market', crowd(15, 18));
  assert.equal((await social('market')).going_band, 5);
  await going('market', [uid(19)]);
  assert.equal((await social('market')).going_band, 10);
});
await test('opted-out and suspended members are left out of totals', async () => {
  await as(uid(10), () => q('update public.member_preferences set include_in_aggregates=false where user_id=$1', [uid(10)]));
  assert.equal((await social('market')).going_band, 5);
  await db.query(`update public.profiles set status='suspended' where id = any($1::uuid[])`, [crowd(11, 15)]);
  assert.equal((await social('market')).going_band, null);
  assert.deepEqual(await trendKeys(), []);
  await db.query(`update public.profiles set status='active' where id = any($1::uuid[])`, [crowd(11, 15)]);
});
await test('a host team cannot lift its own event', async () => {
  await going('supper', crowd(20, 23));
  await going('supper', [uid(73)]);
  assert.ok(!(await trendKeys()).includes('supper'));
});
await test('private events never reach counts, trending or feeds, however busy', async () => {
  await going('secret', crowd(20, 40));
  assert.equal(await social('secret'), undefined);
  assert.ok(!(await trendKeys()).includes('secret'));
  for (const f of ['feed_because_you_went', 'feed_missing_out', 'feed_others_going']) {
    assert.ok((await feed(f, VIEWER)).every(r => !HIDDEN.includes(r.event_id)), f);
  }
  const t = await search({ p_sort: 'trending' });
  assert.ok(t.every(r => !HIDDEN.includes(r.event_id)));
});

// ---------- trending ----------
await test('trending orders by recent activity: old activity counts for less', async () => {
  await going('walk', crowd(41, 45), { at: ago(12) });
  await going('hike', crowd(46, 50), { at: ago(0.1) });
  const t = await search({ p_sort: 'trending' });
  const pos = k => t.findIndex(r => r.key === k);
  assert.ok(pos('hike') < pos('walk'), `hike ${pos('hike')} walk ${pos('walk')}`);
  assert.ok(pos('market') < pos('pottery'));
  await db.query('delete from public.rsvps where event_id = any($1::uuid[])', [[E.walk, E.hike]]);
});

// ---------- the three sections ----------
await going('jazzPast', [VIEWER], { at: ago(25), status: 'attended' });
await test('section 1 follows what you attended and says why', async () => {
  const a = await feed('feed_because_you_went', VIEWER);
  assert.ok(['jazzNext', 'vinyl'].includes(a[0].key), a[0].key);
  assert.equal(a.find(r => r.key === 'jazzNext').reason, 'Because you went to Cellar Jazz Evening');
  assert.ok(a.every(r => !r.is_fallback && r.reason.length > 0 && +r.score > 0));
  assert.ok(!a.some(r => ['jazzPast', 'hike'].includes(r.key)));
});
await test('section 2 steps outside the usual, and always with a real link', async () => {
  const b = await feed('feed_missing_out', VIEWER);
  assert.ok(b.some(r => r.key === 'walk'), 'a walk shares the Intimate mood');
  assert.ok(!b.some(r => ['jazzNext', 'vinyl'].includes(r.key) && !/Arts/.test(r.reason)), 'no more of the same');
  assert.ok(!b.some(r => r.key === 'hike'), 'new but with nothing in common is not relevant');
  assert.match(b.find(r => r.key === 'walk').reason, /^Something new: Outdoors, with the Intimate mood you like$/);
});
await test('co-attendance counts only from 5 distinct other people', async () => {
  const peers = crowd(51, 55);
  await going('jazzPast', peers, { at: ago(25), status: 'attended' });
  await going('hike', peers.slice(0, 4));
  assert.ok(!(await feed('feed_missing_out', VIEWER)).some(r => r.key === 'hike'));
  await going('hike', peers.slice(4));
  const b = await feed('feed_missing_out', VIEWER);
  const h = b.find(r => r.key === 'hike');
  assert.ok(h, 'hike should now be offered');
  assert.equal(h.reason_code, 'stretch_co_attendance');
});
await test('a shared PRIVATE event creates no co-attendance link', async () => {
  const peers = crowd(56, 62);
  await going('secretPast', [VIEWER, ...peers], { at: ago(12), status: 'attended' });
  await going('pottery', peers);
  const b = await feed('feed_missing_out', VIEWER);
  assert.ok(!b.some(r => r.key === 'pottery' && r.reason_code === 'stretch_co_attendance'));
  await db.query('delete from public.rsvps where event_id=$1 and user_id=$2', [E.secretPast, VIEWER]);
});
await test('saved, booked, dismissed and full events are not suggested', async () => {
  await as(VIEWER, () => q('insert into public.saved_events (event_id, user_id) values ($1,$2)', [E.vinyl, VIEWER]));
  await as(VIEWER, () => q(`select public.log_interaction($1,'dismiss','feed_attended')`, [E.supper]));
  await going('tiny', crowd(63, 64));
  for (const f of ['feed_because_you_went', 'feed_missing_out', 'feed_others_going']) {
    const r = await feed(f, VIEWER);
    assert.ok(!r.some(x => ['vinyl', 'supper', 'tiny'].includes(x.key)), f + ' ' + keys(r));
  }
});
await test('preferences: free only, not open to new things, personalisation off', async () => {
  const set = sql => as(VIEWER, () => q(`update public.member_preferences set ${sql} where user_id=$1`, [VIEWER]));
  await set('free_only=true');
  const ids = (await feed('feed_because_you_went', VIEWER)).map(r => r.event_id);
  assert.equal(Number(await scalar(`select count(*) from public.events where id = any($1::uuid[]) and price_type <> 'free'`, [ids])), 0);
  await set('free_only=false, open_to_new=false');
  assert.deepEqual(await feed('feed_missing_out', VIEWER), []);
  await set(`open_to_new=true, personalised_feed=false, moods='{Intimate}'`);
  assert.ok((await feed('feed_because_you_went', VIEWER)).every(r => r.is_fallback));
  const marks = await q(`select max(dismiss_sim) as m from discovery_private.features($1, '{}', '{}')`, [VIEWER]);
  assert.equal(Number(marks[0].m), 0, 'no mark-down for look-alikes of hidden events');
  assert.ok(!(await feed('feed_because_you_went', VIEWER)).some(r => r.key === 'supper'), 'the hidden event stays hidden');
  await set('personalised_feed=true');
});
await test('explicit preferences alone personalise a new member', async () => {
  await as(NEWBIE, () => q(`update public.member_preferences set categories='{Outdoors}' where user_id=$1`, [NEWBIE]));
  const a = await feed('feed_because_you_went', NEWBIE);
  assert.ok(a.every(r => ['walk', 'hike'].includes(r.key) && r.reason === 'Matches your picks: Outdoors'), JSON.stringify(a.map(r => [r.key, r.reason])));
});
await test('all three sections obey the same filters as search', async () => {
  for (const f of [{ tags: ['outdoors'] }, { price: 'free' }, { tags: ['live-music'], when: 'week' }, { neighbourhood: 'Karen' }, { q: 'under 600' }]) {
    const args = Object.fromEntries(Object.entries({ p_tags: f.tags, p_price: f.price, p_when: f.when, p_neighbourhood: f.neighbourhood, p_q: f.q }).filter(([, v]) => v));
    const allowed = new Set((await search({ ...args, p_limit: 100 })).map(r => r.event_id));
    for (const name of ['feed_because_you_went', 'feed_missing_out', 'feed_others_going']) {
      const rows = await as(VIEWER, () => q(`select * from public.${name}(20, '{}', $1)`, [JSON.stringify(f)]));
      assert.ok(rows.every(r => allowed.has(r.event_id)), name + ' ignored ' + JSON.stringify(f));
    }
    const all = await as(VIEWER, () => q('select * from public.for_you_feed(5, $1)', [JSON.stringify(f)]));
    assert.ok(all.every(r => allowed.has(r.event_id)) && (all.length > 0) === (allowed.size > 0), 'for_you_feed ' + JSON.stringify(f));
  }
  const narrowed = await as(VIEWER, () => q(`select * from public.feed_because_you_went(20, '{}', '{"tags":["wellness"]}')`));
  assert.ok(narrowed.every(r => r.reason_code !== 'cold_start'), 'a member with history is never told they have none');
});

await test('the combined feed never repeats an event across sections', async () => {
  const rows = await as(VIEWER, () => q('select * from public.for_you_feed(4)'));
  assert.equal(new Set(rows.map(r => r.event_id)).size, rows.length);
  assert.ok(rows.every(r => r.reason));
  assert.ok(rows.every(r => !HIDDEN.includes(r.event_id)));
});
await test('diversity: one host cannot fill a section while others qualify', async () => {
  for (let i = 0; i < 5; i++) await event(`clone${i}`, { title: `Clone Jazz ${i}`, start: day(2, `1${i}:00`), moods: ['Intimate', 'Sophisticated'] });
  const a = await feed('feed_because_you_went', VIEWER, 4);
  const hosts = await q('select organiser_id, count(*)::int as n from public.events where id = any($1::uuid[]) group by 1', [a.map(r => r.event_id)]);
  assert.ok(hosts.every(h => h.n <= 2), JSON.stringify(hosts));
  const wide = await feed('feed_because_you_went', VIEWER, 20);
  assert.ok(wide.length >= 6, 'caps relax rather than leave the list short');
  await db.query(`delete from public.events where title like 'Clone Jazz%'`);
});

// ---------- RSVP, tickets, check-in ----------
const rsvp = (who, k, guests = 1, code = null) => as(who, () => one('select * from public.rsvp_to_event($1,$2,$3,$4)', [E[k], guests, 'search', code]));
await test('paid and donation events record "going" only: no code, no capacity hold, no door list', async () => {
  await db.query('update public.events set capacity=1 where id=$1', [E.supper]);
  const a = await rsvp(uid(76), 'supper'), b = await rsvp(uid(77), 'supper'), c = await rsvp(uid(78), 'donation');
  assert.deepEqual([a.ticket_code, b.ticket_code, c.ticket_code, a.status], [null, null, null, 'going']);
  assert.equal((await social('supper')).availability, 'ask_organiser');
  assert.equal((await as(uid(73), () => q('select * from public.event_guest_list($1)', [E.supper]))).length, 0);
  assert.equal((await as(uid(73), async () => (await one('select public.check_in_ticket($1,$2) as j', [E.supper, ''])).j)).result, 'invalid');
  const st = (await as(uid(73), () => q('select * from public.organiser_event_stats($1)', [orgId(3)]))).find(r => r.event_id === E.supper);
  assert.ok(st.places_taken === null && st.checked_in === null);
  assert.equal(Number(await scalar(`select count(*) from public.notifications where user_id=$1 and title='Marked as going' and body like '%not booked a place or taken money%'`, [uid(76)])), 1);
  const cols = await q(`select pg_get_function_result('public.organiser_event_stats(uuid)'::regprocedure) as r`);
  assert.ok(!/revenue/i.test(cols[0].r));
});
await test('RSVP to a free event issues an unguessable code and a notification; editing keeps it', async () => {
  const a = await rsvp(uid(65), 'freeTonight', 1);
  assert.match(a.ticket_code, /^CA-[A-HJ-NP-Z2-9]{16}$/);
  const b = await rsvp(uid(65), 'freeTonight', 3);
  assert.deepEqual([b.ticket_code, b.guests], [a.ticket_code, 3]);
  assert.equal(Number(await scalar(`select count(*) from public.notifications where user_id=$1 and title='You''re on the list'`, [uid(65)])), 1);
  const codes = await q('select discovery_private.new_ticket_code() as c from generate_series(1,500)');
  assert.equal(new Set(codes.map(r => r.c)).size, 500);
});
await test('capacity is never exceeded; cancelling frees places and re-booking changes the code', async () => {
  await db.query('delete from public.rsvps where event_id=$1', [E.tiny]);
  const first = await rsvp(uid(65), 'tiny', 1);
  await refused(() => rsvp(uid(66), 'tiny', 2), /event is full/);
  await rsvp(uid(66), 'tiny', 1);
  await refused(() => rsvp(uid(67), 'tiny', 1), /event is full/);
  await refused(() => rsvp(uid(65), 'tiny', 2), /event is full/);
  assert.equal((await social('tiny')).availability, 'full');
  assert.equal(Number(await scalar(`select sum(guests) from public.rsvps where event_id=$1 and status='going'`, [E.tiny])), 2);
  assert.equal(await as(uid(65), () => scalar('select public.cancel_rsvp($1)', [E.tiny])), true);
  assert.equal(await as(uid(65), () => scalar('select public.cancel_rsvp($1)', [E.tiny])), false);
  await rsvp(uid(67), 'tiny', 1);
  await as(uid(67), () => q('select public.cancel_rsvp($1)', [E.tiny]));
  assert.notEqual((await rsvp(uid(65), 'tiny', 1)).ticket_code, first.ticket_code);
});
await test('a cancellation offers the place to the waitlist; booking converts the entry', async () => {
  await db.query('update public.events set waitlist_enabled=true where id=$1', [E.tiny]);
  await as(uid(68), () => q('insert into public.event_waitlist (event_id,user_id) values ($1,$2)', [E.tiny, uid(68)]));
  await as(uid(66), () => q('select public.cancel_rsvp($1)', [E.tiny]));
  assert.equal(await scalar('select status from public.event_waitlist where user_id=$1', [uid(68)]), 'offered');
  assert.equal(Number(await scalar(`select count(*) from public.notifications where user_id=$1 and title='A place opened up'`, [uid(68)])), 1);
  await rsvp(uid(68), 'tiny', 1);
  assert.equal(await scalar('select status from public.event_waitlist where user_id=$1', [uid(68)]), 'converted');
});
await test('RSVP is refused for bad guest counts, drafts, cancelled, finished and suspended hosts', async () => {
  for (const g of [0, 7]) await refused(() => rsvp(uid(65), 'walk', g), /between 1 and 6/);
  for (const k of ['draft', 'cancelled', 'goneHost', 'unreviewed', 'changes']) await refused(() => rsvp(uid(65), k), /not available/);
  await refused(() => rsvp(uid(65), 'jazzPast'), /ended/);
  await db.query(`update public.profiles set status='suspended' where id=$1`, [uid(65)]);
  await refused(() => rsvp(uid(65), 'walk'), /active account/i);
  await db.query(`update public.profiles set status='active' where id=$1`, [uid(65)]);
});
await test('invite-only: no code no ticket; with the code the holder can read the event', async () => {
  await refused(() => rsvp(STRANGER, 'secret'), /not available/);
  await refused(() => rsvp(STRANGER, 'secret', 1, 'wrong'), /not available/);
  const see = () => as(STRANGER, () => q('select id from public.events where id=$1', [E.secret]));
  assert.equal((await see()).length, 0);
  const code = await scalar('select invite_code from public.event_access where event_id=$1', [E.secret]);
  assert.ok((await rsvp(STRANGER, 'secret', 1, code)).ticket_code);
  assert.equal((await see()).length, 1);
  assert.ok((await as(STRANGER, () => q('select * from public.event_categories where event_id=$1', [E.secret]))).length > 0);
  assert.deepEqual(await search({ p_q: 'zebracorn' }, STRANGER), [], 'holding a ticket still does not list it in search');
});
await test('members see only their own tickets', async () => {
  const mine = await as(uid(65), () => q('select distinct user_id from public.rsvps'));
  assert.deepEqual(mine.map(r => r.user_id), [uid(65)]);
  assert.equal((await as(ADMIN, () => q('select * from public.rsvps'))).length, 0);
});

const ticket = async (who, k) => scalar('select ticket_code from public.rsvps where user_id=$1 and event_id=$2', [who, E[k]]);
const checkIn = (who, k, code) => as(who, async () => (await one('select public.check_in_ticket($1,$2) as j', [E[k], code])).j);
for (const n of [51, 52, 53, 54]) await as(uid(n), () => q('select * from public.rsvp_to_event($1)', [E.walk]));
await test('check-in is limited to the host team with event tools', async () => {
  const code = await ticket(uid(51), 'walk');
  for (const who of [STRANGER, WALK_OWNER]) await refused(() => checkIn(who, 'jazzNext', code), who === STRANGER ? /not allowed/ : /not allowed/);
  await refused(() => checkIn(TEAMNOFLAG, 'jazzNext', code), /not allowed/);
  await refused(() => checkIn(ADMIN, 'walk', code), /not allowed/);
  assert.equal((await checkIn(TEAMDOOR, 'jazzNext', code)).result, 'invalid', 'a ticket for another event is just invalid');
});
await test('check-in: not open early, once only, cancelled tickets rejected', async () => {
  const code = await ticket(uid(51), 'walk');
  assert.equal((await checkIn(WALK_OWNER, 'walk', code)).result, 'not_open');
  await setNow(day(1, '06:30'));
  const ok = await checkIn(WALK_OWNER, 'walk', ' ' + code.toLowerCase() + ' ');
  assert.deepEqual([ok.result, ok.display_name], ['checked_in', 'Tester 51']);
  assert.equal((await checkIn(WALK_OWNER, 'walk', code)).result, 'already_checked_in');
  await refused(() => rsvp(uid(51), 'walk', 2), /already checked in/);
  await db.query(`update public.rsvps set status='cancelled' where user_id=$1 and event_id=$2`, [uid(52), E.walk]);
  assert.equal((await checkIn(WALK_OWNER, 'walk', await ticket(uid(52), 'walk'))).result, 'cancelled');
  assert.equal((await checkIn(WALK_OWNER, 'walk', 'CA-NOPE')).result, 'invalid');
  await setNow(NOW);
});
await test('the door list has names and no ticket codes', async () => {
  const rows = await as(WALK_OWNER, () => q('select * from public.event_guest_list($1)', [E.walk]));
  assert.deepEqual(rows.map(r => r.display_name), ['Tester 51', 'Tester 53', 'Tester 54'], 'cancelled places are left off');
  assert.ok(!('ticket_code' in rows[0]) && !('user_id' in rows[0]));
  await refused(() => as(ADMIN, () => q('select * from public.event_guest_list($1)', [E.walk])), /not allowed/);
});
await test('cancelling an event tells ticket holders', async () => {
  await db.query(`update public.events set status='cancelled' where id=$1`, [E.freeTonight]);
  assert.equal(Number(await scalar(`select count(*) from public.notifications where user_id=$1 and title='An event was cancelled'`, [uid(65)])), 1);
});

// ---------- saves and interactions ----------
await test('saves are private; hidden events cannot be saved; others cannot be saved for', async () => {
  const save = (who, k, owner = who) => as(who, () => q('insert into public.saved_events (event_id,user_id) values ($1,$2)', [E[k], owner]));
  await save(uid(69), 'walk');
  for (const k of ['draft', 'secret', 'goneHost']) await refused(() => save(uid(69), k), /row-level security/);
  await refused(() => save(uid(69), 'hike', uid(70)), /row-level security/);
  assert.equal((await as(uid(70), () => q('select * from public.saved_events'))).length, 0);
});
await test('interactions are counted once a day, and can be cleared by their owner', async () => {
  const log = (k, kind = 'view') => as(uid(69), () => scalar('select public.log_interaction($1,$2,$3)', [E[k], kind, 'bogus']));
  assert.equal(await log('walk'), true);
  assert.equal(await log('walk'), false);
  assert.equal(await log('draft'), false);
  await refused(() => log('walk', 'like'), /unknown kind/);
  assert.equal((await as(uid(69), () => q('select source from public.interactions')))[0].source, 'other');
  assert.equal(await as(uid(69), () => scalar('select public.clear_my_activity()')), 1);
});

// ---------- organiser analytics ----------
await test('analytics: only the owner, an analytics-flagged member or an admin', async () => {
  for (const who of [STRANGER, WALK_OWNER, TEAMDOOR]) {
    for (const f of ['organiser_event_stats', 'organiser_overview', 'organiser_timeseries', 'organiser_discovery_sources', 'organiser_audience']) {
      await refused(() => as(who, () => q(`select * from public.${f}($1)`, [orgId(1)])), /not allowed/);
    }
  }
  await db.query('update public.organiser_members set can_view_analytics=true where user_id=$1', [TEAMDOOR]);
  assert.ok((await as(TEAMDOOR, () => q('select * from public.organiser_event_stats($1)', [orgId(1)]))).length > 0);
  assert.ok((await as(ADMIN, () => q('select * from public.organiser_event_stats($1)', [orgId(1)]))).length > 0);
});
await test('analytics hide browsing figures for 1 to 4 people and show them from 5', async () => {
  const stats = async () => (await as(JAZZ_OWNER, () => q('select * from public.organiser_event_stats($1)', [orgId(1)]))).find(r => r.event_id === E.jazzNext);
  const view = n => as(uid(n), () => q(`select public.log_interaction($1,'view','search')`, [E.jazzNext]));
  for (let n = 41; n <= 44; n++) await view(n);
  assert.equal((await stats()).viewers, null);
  assert.equal((await as(JAZZ_OWNER, () => q('select * from public.organiser_discovery_sources($1)', [orgId(1)]))).length, 0);
  await view(45);
  assert.equal(Number((await stats()).viewers), 5);
  const src = await as(JAZZ_OWNER, () => q('select * from public.organiser_discovery_sources($1)', [orgId(1)]));
  assert.deepEqual(src.map(r => [r.source, Number(r.people)]), [['search', 5]]);
  const o = (await as(JAZZ_OWNER, () => one('select public.organiser_overview($1) as j', [orgId(1)]))).j;
  assert.equal(o.current.viewers, 5); assert.equal(o.previous.viewers, 0); assert.equal(o.current.engagement_rate_pct, null);
  const a = (await as(JAZZ_OWNER, () => one('select public.organiser_audience($1) as j', [orgId(1)]))).j;
  assert.equal(a.return_rate_pct, null);
  assert.equal((await as(JAZZ_OWNER, () => q('select * from public.organiser_timeseries($1,4)', [orgId(1)]))).length, 4);
});
await test('impressions are stored as daily totals without a member id', async () => {
  await as(VIEWER, () => q(`select public.record_feed_impressions('feed_stretch', 6)`));
  await as(VIEWER, () => q(`select public.record_feed_impressions('feed_stretch', 500)`));
  assert.equal(Number(await scalar(`select shown from public.feed_impression_daily where section='feed_stretch'`)), 36);
  assert.equal((await as(VIEWER, () => q('select * from public.feed_impression_daily'))).length, 0);
});

// ---------- data rights ----------
await test('data export includes discovery records, and deleting an account removes them', async () => {
  const j = (await as(VIEWER, () => one('select public.export_my_data() as j'))).j;
  for (const k of ['rsvps', 'saved_events', 'interactions']) assert.ok(Array.isArray(j[k]) && j[k].length > 0, k);
  await as(VIEWER, () => q(`select public.delete_my_account('DELETE')`));
  for (const t of ['rsvps', 'saved_events', 'interactions']) {
    assert.equal(Number(await scalar(`select count(*) from public.${t} where user_id=$1`, [VIEWER])), 0, t);
  }
});
await test('the test clock is ignored on API connections (session user "authenticator")', async () => {
  await db.exec('create role authenticator login noinherit');
  await setNow('2000-01-01T00:00:00+03:00');
  await db.exec('set session authorization authenticator');
  const year = await scalar('select extract(year from discovery_private.now_())::int').catch(e => e.message);
  await db.exec('reset session authorization');
  // authenticator has no USAGE on the private schema; either way the year 2000 must not come back
  assert.notEqual(year, 2000);
  await setNow(NOW);
});

// ---------- rank.js must give the same three sections as the SQL ----------
async function compareWithRankJs(d) {
  const R = await import(pathToFileURL(join(here, '../../web_app/js/server/rank.js')).href);
  const rows = async (sql, p) => (await d.query(sql, p)).rows;
  const at = new Date().toISOString(), now = Date.parse(at);
  await d.query(`select set_config('cityatlas.test_now', $1, false)`, [at]);
  const cfg = Object.fromEntries((await rows('select key, value from public.discovery_config')).map(r => [r.key, Number(r.value)]));
  for (const [k, v] of Object.entries(R.DEFAULT_CONFIG)) assert.equal(v, cfg[k], 'rank.js default differs from discovery_config: ' + k);
  const shape = `e.id, e.title, e.organiser_id as organizer, o.name as "organizerName", e.neighbourhood, e.price_kes as price, e.price_type as "priceType",
    to_char(e.starts_at at time zone 'Africa/Nairobi','YYYY-MM-DD') as date, to_char(e.starts_at at time zone 'Africa/Nairobi','HH24:MI') as time,
    discovery_private.cats(e.id) as categories, discovery_private.moods(e.id) as moods, discovery_private.audiences(e.id) as audiences`;
  const all = await rows(`select ${shape}, e.published_at, e.capacity,
    (e.capacity <= coalesce((select sum(guests) from public.rsvps r where r.event_id = e.id and r.status in ('going','attended')),0)) as full
    from public.events e join public.organisers o on o.id = e.organiser_id`);
  const byId = new Map(all.map(e => [e.id, { ...e, listedAt: e.published_at?.toISOString?.() ?? e.published_at }]));
  const listed = (await rows(`select id from discovery_private.public_events v where discovery_private.ends(v.starts_at, v.ends_at) > discovery_private.now_()`)).map(r => byId.get(r.id));
  const member = n => `de000000-0000-4000-8000-${pad(n)}`;
  await d.query(`update public.member_preferences set moods='{Chill}', categories='{Workshops}', zones='{westlands}' where user_id=$1`, [member(35)]);
  await d.query(`update public.member_preferences set free_only=true where user_id=$1`, [member(15)]);
  await d.query(`insert into public.follows (user_id, organiser_id) values ($1, 'de000000-0000-4000-9000-000000000004')`, [member(4)]);
  await d.query(`insert into public.interactions (user_id,event_id,kind,day,created_at) values ($1,'de000000-0000-4000-a000-000000000006','dismiss',current_date,now() - interval '1 hour')`, [member(2)]);
  let compared = 0;
  const people = [null, ...[1, 2, 4, 6, 11, 15, 18, 23, 30, 35, 36].map(member)];
  for (const who of people) {
    const raw = who ? await rows(`
      select r.event_id as id, case when r.status='attended' then 'attended' when discovery_private.ends(e.starts_at,e.ends_at) <= discovery_private.now_() then 'went' else 'going' end as kind,
        extract(epoch from discovery_private.now_() - case when r.status='attended' or discovery_private.ends(e.starts_at,e.ends_at) <= discovery_private.now_() then least(e.starts_at, discovery_private.now_()) else r.created_at end)/86400 as age
        from public.rsvps r join public.events e on e.id=r.event_id where r.user_id=$1 and r.status in ('going','attended')
      union all select event_id, 'saved', extract(epoch from discovery_private.now_() - created_at)/86400 from public.saved_events where user_id=$1
      union all select event_id, kind, extract(epoch from discovery_private.now_() - created_at)/86400 from public.interactions where user_id=$1 and kind <> 'dismiss'`, [who]) : [];
    const pr = who ? (await rows('select * from public.member_preferences where user_id=$1', [who]))[0] : null;
    const social = who === null ? null : who;
    const features = await rows(`select event_id, going_band, host_band, co::float8 as co, trend::float8 as trend from discovery_private.features($1::uuid, '{}', '{}')`, [social]);
    const agg = new Map(features.map(f => [f.event_id, { goingBand: f.going_band, hostBand: f.host_band, co: f.co, trend: f.trend }]));
    const ids = async sql => who ? (await rows(sql, [who])).map(r => r.event_id) : [];
    const input = {
      events: listed, now,
      history: raw.map(h => ({ event: byId.get(h.id), kind: h.kind, ageDays: Number(h.age) })),
      prefs: pr ? { moods: pr.moods, categories: pr.categories, zones: pr.zones, freeOnly: pr.free_only, openToNew: pr.open_to_new, personalised: pr.personalised_feed } : {},
      saved: await ids('select event_id from public.saved_events where user_id=$1'),
      booked: await ids(`select event_id from public.rsvps where user_id=$1 and status <> 'cancelled'`),
      dismissed: await ids(`select event_id from public.interactions where user_id=$1 and kind='dismiss'`),
      follows: who ? (await rows('select organiser_id from public.follows where user_id=$1', [who])).map(r => r.organiser_id) : [],
      social: id => agg.get(id),
    };
    for (const filters of [{}, { tags: ['outdoors', 'live-music'] }, { tags: ['solo'] }]) {
      await d.query(`select set_config('request.jwt.claim.sub', $1, false)`, [who || '']);
      const sql = (await d.query('select * from public.for_you_feed(5, $1)', [JSON.stringify(filters)])).rows;
      const js = R.rankForYou({ ...input, filters, limit: 5 });
      for (const [section, key] of [['feed_attended', 'attended'], ['feed_stretch', 'stretch'], ['feed_others', 'others']]) {
        const a = sql.filter(r => r.section === section), b = js[key], label = `${who?.slice(-3) ?? 'guest'} ${JSON.stringify(filters)} ${section}`;
        assert.deepEqual(b.map(r => [byId.get(r.id).title, r.reason, r.isFallback]), a.map(r => [byId.get(r.event_id).title, r.reason, r.is_fallback]), label);
        a.forEach((r, i) => assert.ok(Math.abs(Number(r.score) - b[i].score) < 2e-3, `${label} score ${r.score} vs ${b[i].score}`));
        compared += a.length;
      }
    }
  }
  await d.query(`select set_config('request.jwt.claim.sub', '', false)`);
  assert.ok(compared > 150, 'compared rows: ' + compared);
  console.log(`  ..    rank.js matched the SQL on ${compared} feed rows (${people.length} people x 3 filter sets)`);
}

// ---------- demo seed ----------
await test('seed_demo.sql loads, can be run twice, and gives all three sections real content', async () => {
  const d = await freshDb();
  const seed = read('../supabase/seed_demo.sql');
  await d.exec(seed); await d.exec(seed);
  const n = async s => Number(Object.values((await d.query(s)).rows[0])[0]);
  assert.equal(await n('select count(*) from public.events'), 17);
  assert.equal(await n(`select count(*) from (select event_id from public.rsvps r join public.events e on e.id=r.event_id where r.status<>'cancelled' group by event_id, e.capacity having sum(guests) > e.capacity) x`), 0);
  await d.query(`select set_config('request.jwt.claim.sub','de000000-0000-4000-8000-000000000001',false)`);
  await d.exec('set role authenticated');
  const rows = (await d.query('select * from public.for_you_feed(5)')).rows;
  await d.exec('reset role');
  for (const s of ['feed_attended', 'feed_stretch', 'feed_others']) {
    assert.ok(rows.some(r => r.section === s && !r.is_fallback), s + ' has no personalised rows: ' + JSON.stringify(rows.map(r => [r.section, r.reason])));
  }
  await compareWithRankJs(d);
  if (process.env.SHOW) {
    const t = new Map((await d.query('select id,title from public.events')).rows.map(r => [r.id, r.title]));
    console.table(rows.map(r => ({ section: r.section, event: t.get(r.event_id), score: r.score, reason: r.reason })));
  }
  await d.close();
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }
