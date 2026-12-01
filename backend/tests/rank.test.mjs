// Pure tests for web_app/js/server/rank.js and the server adapter's demo mode. No database, no network.
//   node "<project>/backend/tests/rank.test.mjs"
// (The side-by-side comparison with the SQL feeds is in discovery.test.mjs.)
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.env.TZ = 'Africa/Nairobi';
const js = join(dirname(fileURLToPath(import.meta.url)), '../../web_app/js');
const load = f => import(pathToFileURL(join(js, f)).href);
const R = await load('server/rank.js');

// Any network use in demo mode is a failure.
let calls = 0;
globalThis.fetch = () => { calls++; throw new Error('network used in demo mode'); };

const now = Date.parse('2027-03-03T10:00:00+03:00');
const ev = (id, categories, moods, extra = {}) => ({ id, title: id, categories, moods, audiences: ['solo'], neighbourhood: 'Westlands',
  date: '2027-03-06', time: '19:00', price: 0, priceType: 'free', organizer: 'h-' + id, ...extra });
const attendedJazz = ev('past-jazz', ['Live Music'], ['Intimate'], { date: '2027-02-10', organizer: 'jazzhost' });
const events = [
  ev('jazz', ['Live Music'], ['Intimate'], { organizer: 'jazzhost' }),
  ev('walk', ['Outdoors'], ['Intimate']),
  ev('hike', ['Outdoors'], ['Energetic'], { audiences: ['groups'] }),
  ev('yoga', ['Wellness'], ['Chill']),
  ev('secret', ['Live Music'], ['Intimate'], { visibility: 'invite' }),
  ev('waiting', ['Live Music'], ['Intimate'], { reviewStatus: 'pending_review' }),
  ev('draft', ['Live Music'], ['Intimate'], { status: 'draft' }),
  ev('over', ['Live Music'], ['Intimate'], { date: '2027-03-01' }),
  ev('full', ['Live Music'], ['Intimate'], { full: true }),
];
const history = [{ event: attendedJazz, kind: 'attended', ageDays: 20 }];
const ids = list => list.map(x => x.id).sort();
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok    ' + name); }
  catch (e) { failed++; console.log('  FAIL  ' + name + '\n        ' + e.message); }
}

await test('bands: nothing below 5, then steps of 5; the minimum cannot be lowered', () => {
  assert.deepEqual([0, 4, 5, 9, 10, 23].map(n => R.band(n)), [null, null, 5, 5, 10, 20]);
  assert.equal(R.groupSize({ 'privacy.min_group': 1 }), 5);
});
await test('hidden, unapproved, finished and full events never appear in any section', () => {
  const out = R.rankForYou({ events, history, now, social: () => ({ going: 50, peers: 50, peerBase: 50, hostGoing: 50 }) });
  const shown = [...out.attended, ...out.stretch, ...out.others].map(x => x.id);
  for (const bad of ['secret', 'waiting', 'draft', 'over', 'full']) assert.ok(!shown.includes(bad), bad);
  assert.equal(new Set(shown).size, shown.length);
});
await test('section 1 explains itself from attendance; section 2 needs something new and something familiar', () => {
  const all = R.rankSections({ events, history, now });
  assert.equal(all.attended[0].id, 'jazz');
  assert.equal(all.attended[0].reason, 'Because you went to past-jazz');
  assert.deepEqual(ids(all.stretch), ['walk']);
});
await test('section 3 ignores groups of 4 and shows banded counts from 5', () => {
  const four = R.rankSections({ events, history, now, social: () => ({ going: 4, hostGoing: 4, peers: 4, peerBase: 4, trend: null }) });
  assert.ok(four.others.every(x => x.isFallback));
  const some = R.rankSections({ events, history, now, social: id => (id === 'hike' ? { going: 7 } : null) });
  assert.deepEqual(some.others.map(x => [x.id, x.reason]), [['hike', '5+ people are going']]);
});
await test('cold start is labelled as such; openToNew and personalised=false are honoured', () => {
  const cold = R.rankSections({ events, now });
  assert.ok(!cold.hasTaste && [...cold.attended, ...cold.stretch, ...cold.others].every(x => x.isFallback));
  assert.equal(R.rankSections({ events, history, now, prefs: { openToNew: false } }).stretch.length, 0);
  assert.ok(R.rankSections({ events, history, now, prefs: { personalised: false, moods: ['Chill'] } }).attended.every(x => x.isFallback));
});
await test('with personalisation off, hidden events stay hidden but look-alikes are not marked down', () => {
  const run = prefs => R.rankSections({ events, now, prefs, dismissed: ['walk'], social: () => ({ going: 10 }) }).others;
  const off = run({ personalised: false });
  assert.ok(!off.some(x => x.id === 'walk'));
  const plain = R.rankSections({ events: events.filter(e => e.id !== 'walk'), now, prefs: { personalised: false }, social: () => ({ going: 10 }) }).others;
  assert.deepEqual(off.map(x => [x.id, x.score]), plain.map(x => [x.id, x.score]));
  assert.notDeepEqual(run({}).map(x => [x.id, x.score]), plain.map(x => [x.id, x.score]));
});
await test('filters (the taxonomy rule) apply to all three sections', () => {
  const out = R.rankSections({ events, history, now, filters: { tags: ['outdoors'] }, social: () => ({ going: 12 }) });
  for (const s of ['attended', 'stretch', 'others']) assert.ok(out[s].every(x => ['walk', 'hike'].includes(x.id)), s);
});
await test('the page shape matches recommend.js and keeps fallbacks apart', () => {
  const p = R.toPageShape(R.rankForYou({ events, now }));
  assert.deepEqual([p.hasTaste, p.forYou, p.nudge, p.going], [false, [], [], []]);
  assert.ok(p.fallback.forYou.length > 0);
});

// ---------- adapter in demo mode ----------
const C = await load('server/config.js');
const A = await load('server/api.js');
await test('the shipped config is empty, so the app is in demo mode', () => {
  assert.deepEqual([C.SUPABASE_URL, C.SUPABASE_PUBLIC_KEY], ['', '']);
  assert.equal(A.isConfigured(), false);
});
await test('demo mode: every server call returns null (or ranks locally) without touching the network', async () => {
  for (const [name, args] of [['search', [{}]], ['filterOptions', [{}]], ['rsvp', ['x']], ['cancelRsvp', ['x']], ['saveEvent', ['x']], ['logInteraction', ['x', 'view']],
    ['mySaved', []], ['myRsvps', []], ['eventSocial', [['x']]], ['catalogue', []], ['organiserOverview', ['x']], ['checkIn', ['x', 'y']], ['sendSignInLink', ['a@example.test']], ['syncTags', []],
    ['restoreHidden', []], ['myPreferences', []], ['savePreferences', [{ openToNew: false }]], ['inviteEvent', ['x', 'y']], ['eventsById', [['x']]], ['currentUser', []], ['recordImpressions', ['feed_others', 3]], ['clearMyActivity', []]]) {
    assert.equal(await A[name](...args), null, name);
  }
  const local = await A.forYou({}, { events, history, now });
  assert.equal(local.source, 'device');
  assert.ok(local.forYou.length > 0 && local.going.length === 0);
  assert.equal(calls, 0);
});
await test('secret keys are refused', () => {
  const jwt = role => `x.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.y`;
  for (const key of ['sb_secret_abc123', jwt('service_role'), jwt('supabase_admin'), 'something-else']) assert.throws(() => A.assertPublicKey(key), /public|publishable|secret/i, key);
  for (const key of ['sb_publishable_abc123', jwt('anon')]) assert.equal(A.assertPublicKey(key), key);
});
await test('web filters are translated to the server filter object', () => {
  assert.deepEqual(A.toServerFilters({ q: '', when: 'any', times: [], tags: [], price: 'any', maxPrice: null, zone: 'any', hood: 'any', sort: 'soonest' }), {});
  assert.deepEqual(A.toServerFilters({ q: 'jazz', when: '2027-03-06', times: ['evening'], tags: ['live-music'], price: 'free', maxPrice: 500, zone: 'uptown', hood: 'Karen', days: [6] }),
    { q: 'jazz', when: 'date', date: '2027-03-06', times: ['evening'], tags: ['live-music'], price: 'free', max_price: 500, zone: 'uptown', neighbourhood: 'Karen', days: [6] });
});
await test('external ticket links: plain http(s) only', async () => {
  const P = await load('payment.js');
  assert.equal(P.externalLink('javascript:alert(1)'), null);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
