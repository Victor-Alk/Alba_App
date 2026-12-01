// Tests for the organiser demo logic in web_app/js/pages/organizer-core.js, -metrics.js and -sample.js.
// Plain Node, no packages:   node backend/tests/organisers_frontend.test.mjs
// The link and payment-text cases are the same ones organisers_rls.test.mjs runs against the database,
// so the browser checks and the SQL checks cannot drift apart unnoticed.
import assert from 'node:assert/strict';

const base = new URL('../../web_app/js/', import.meta.url);
const core = await import(new URL('pages/organizer-core.js', base));
const m = await import(new URL('pages/organizer-metrics.js', base));
const { sampleDataset } = await import(new URL('pages/organizer-sample.js', base));
const data = await import(new URL('data.js', base));

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ok    ' + name); }
  catch (e) { failures.push(name); console.log('  FAIL  ' + name + '\n        ' + e.message.split('\n').join('\n        ')); }
}

const NOW = new Date('2026-06-10T12:00:00');
const full = (over = {}) => ({
  ...core.blankForm(), title: 'Listening Night', hook: 'Small room, good records.', date: '2026-06-20', time: '19:00',
  neighbourhood: 'Kilimani', capacity: '40', categories: ['Live Music'], moods: ['Cozy'], ...over,
});
const problems = (f, over = {}) => core.validateEvent(f, { mode: 'publish', orgStatus: 'approved', now: NOW, ...over }).map(p => p.field);
const build = (f, over = {}) => core.buildEvent(f, { id: 'e1', handle: 'me', mode: 'publish', now: NOW, ...over });

test('a complete event from a verified organiser has no problems', () => assert.deepEqual(problems(full()), []));

test('every required field blocks publishing; venue and long description do not', () => {
  for (const key of ['title', 'hook', 'date', 'time', 'neighbourhood', 'capacity', 'categories', 'moods']) {
    const blank = Array.isArray(full()[key]) ? [] : '';
    assert.ok(problems(full({ [key]: blank })).includes(key), key);
  }
  assert.deepEqual(problems(full({ venue: '', about: '' })), []);
});

test('unverified organisers, past times, group-only and bad numbers cannot publish', () => {
  for (const status of ['pending', 'rejected', 'suspended']) assert.deepEqual(problems(full(), { orgStatus: status }), ['account']);
  assert.ok(problems(full({ date: '2026-06-10', time: '11:00' })).includes('date'));
  assert.ok(problems(full({ visibility: 'group' })).includes('visibility'));
  for (const capacity of ['0', '-3', '1.5', 'lots']) assert.ok(problems(full({ capacity })).includes('capacity'), capacity);
});

test('a paid event needs a price and a ticket link or payment details', () => {
  assert.deepEqual(problems(full({ priceType: 'paid' })), ['price', 'ticketUrl']);
  assert.deepEqual(problems(full({ priceType: 'paid', price: '500', ticketUrl: 'https://example.com/t' })), []);
  assert.deepEqual(problems(full({ priceType: 'paid', price: '500', paymentDetails: 'Pay at the door.' })), []);
});

test('a draft needs only a name, but unsafe links and payment text are refused even in drafts', () => {
  const draft = f => core.validateEvent(f, { mode: 'draft', orgStatus: 'pending', now: NOW }).map(p => p.field);
  assert.deepEqual(draft({ ...core.blankForm(), title: 'Idea' }), []);
  assert.deepEqual(draft({ ...core.blankForm(), title: 'Idea', ticketUrl: 'javascript:alert(1)' }), ['ticketUrl']);
  assert.deepEqual(draft({ ...core.blankForm(), title: 'Idea', paymentDetails: 'PIN 1234' }), ['paymentDetails']);
});

test('ticket link rule matches the database cases', () => {
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://example.test/a', 'https://localhost/pay',
    'https://paybank.example.com@evil.test/x', 'https://exa mple.test', '//example.test', 'example.test/tickets',
    'https://рaypal.test/x', 'https://example.test/' + 'a'.repeat(500)]) assert.equal(core.ticketUrlOk(bad), false, bad);
  for (const good of ['https://example.test/tickets/1?ref=ca#buy', 'http://tickets.example.co.ke', 'https://example.test:8443/a@b']) {
    assert.equal(core.ticketUrlOk(good), true, good);
  }
});

test('payment text rule matches the database cases', () => {
  for (const bad of ['Card 4111 1111 1111 1111', 'send to 4111-1111-1111-1111 thanks', '5555555555554444',
    'Use PIN 4821', 'my pin is: 0000', 'CVV 123', 'password: hunter2', 'passcode = abc123']) {
    assert.notEqual(core.paymentTextProblem(bad), '', bad);
  }
  for (const good of ['Buy Goods till 123456. Show the confirmation at the door.', 'Paybill 400200, account NIGHT-12',
    'Pay at the door, cash or M-Pesa. We never ask for your PIN.', 'Drop a pin and we will meet you. Gate 12.']) {
    assert.equal(core.paymentTextProblem(good), '', good);
  }
});

test('a blank draft keeps blanks blank in the form while other pages still get a valid shape', () => {
  const e = build({ ...core.blankForm(), title: 'Idea' }, { mode: 'draft' });
  const back = core.fromEvent(e);
  assert.deepEqual([back.date, back.time, back.neighbourhood, back.capacity], ['', '', '', '']);
  assert.match(e.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(Number.isFinite(e.lat) && e.neighbourhood in data.NEIGHBOURHOODS);
  assert.equal(e.ticketUrl, '');
  assert.equal(e.paymentDetails, '');
  assert.ok(problems(back).includes('date'), 'publishing it must still ask for the date');
});

test('publishing goes to review unless the organiser is trusted; only approved public events are listed', () => {
  const e = build(full());
  assert.deepEqual([e.status, e.reviewStatus, core.stageOf(e, NOW), core.isListed(e)], ['live', 'pending_review', 'in_review', false]);
  const approved = { ...e, reviewStatus: 'approved' };
  assert.equal(core.isListed(approved), true);
  assert.equal(core.isListed({ ...approved, visibility: 'invite' }), false);
  assert.equal(core.isListed(build(full(), { trusted: true })), true);
});

test('changing the ticket link or payment details sends an approved event back to review', () => {
  const approved = { ...build(full()), reviewStatus: 'approved' };
  const save = (over, trusted) => build({ ...core.fromEvent(approved), ...over }, { existing: approved, mode: 'live', trusted });
  assert.equal(save({ capacity: '31' }).reviewStatus, 'approved');
  assert.equal(save({ title: 'A different night' }).reviewStatus, 'pending_review');
  assert.equal(save({ venue: 'Another room' }).reviewStatus, 'pending_review');
  assert.equal(save({ ticketUrl: 'https://example.com/new' }).reviewStatus, 'pending_review');
  assert.equal(save({ paymentDetails: 'Till 555555' }).reviewStatus, 'pending_review');
  assert.equal(save({ ticketUrl: 'https://example.com/new' }, true).reviewStatus, 'approved');
  const asked = { ...approved, reviewStatus: 'changes_requested' };
  assert.equal(build(core.fromEvent(asked), { existing: asked, mode: 'live' }).reviewStatus, 'changes_requested');
  assert.equal(core.resubmit(asked, NOW).reviewStatus, 'pending_review');
});

test('allowed actions follow draft, published, finished and cancelled', () => {
  const org = { status: 'approved' };
  const live = { ...build(full()), reviewStatus: 'approved' };
  const acts = (e, o = org) => Object.entries(core.actionsFor(e, o, NOW)).filter(([, v]) => v).map(([k]) => k).sort();
  assert.deepEqual(acts(build(full(), { mode: 'draft' })), ['duplicate', 'edit', 'publish', 'remove']);
  assert.deepEqual(acts(live), ['cancel', 'duplicate', 'edit']);
  assert.deepEqual(acts(live, { status: 'suspended' }), ['cancel', 'duplicate']);
  assert.deepEqual(acts({ ...live, date: '2026-06-01' }), ['duplicate']);
  assert.deepEqual(acts(core.cancelEvent(live, 'Rain', NOW)), ['duplicate']);
  const copy = core.duplicateEvent(core.cancelEvent(live, 'Rain', NOW), 'e2');
  assert.deepEqual([copy.status, copy.reviewStatus, copy.going, core.fromEvent(copy).date], ['draft', undefined, 0, '']);
});

test('filters and calendar markers', () => {
  const live = { ...build(full()), reviewStatus: 'approved' };
  const priv = { ...live, visibility: 'invite' };
  const past = { ...live, date: '2026-06-01' };
  const draft = build(full(), { mode: 'draft' });
  const hit = f => [live, priv, past, draft].filter(e => core.matchesFilter(e, f, NOW)).length;
  assert.deepEqual(['all', 'live', 'drafts', 'past', 'public', 'private'].map(hit), [4, 2, 1, 1, 3, 1]);
  assert.equal(core.dayMarker([past, priv, live], NOW), 'upcoming');
  assert.equal(core.dayMarker([past, priv], NOW), 'private');
  assert.equal(core.dayMarker([draft, past], NOW), 'pending');
  assert.equal(core.dayMarker([core.cancelEvent(live, '', NOW)], NOW), null);
});

test('the event list shows what is coming first, then finished and cancelled ones, newest first', () => {
  const ev = (id, date, over = {}) => ({ ...build(full({ date }), { now: new Date('2026-01-01T00:00:00') }), id, reviewStatus: 'approved', ...over });
  const list = [ev('old', '2026-04-01'), ev('later', '2026-07-01'), ev('recent', '2026-06-01'), ev('soon', '2026-06-15'),
    ev('off', '2026-06-20', { status: 'cancelled' })];
  assert.deepEqual(core.listOrder(list, NOW).map(e => e.id), ['soon', 'later', 'off', 'recent', 'old']);
});

test('the form offers every category, mood and audience exactly once, grouped like the filters', () => {
  const values = core.formMap().flatMap(c => c.groups.flatMap(g => g.values.map(v => g.field + ':' + v.value)));
  const expected = [...data.CATEGORIES.map(v => 'categories:' + v), ...data.MOODS.map(v => 'moods:' + v),
    ...data.AUDIENCES.map(a => 'audiences:' + a.id)];
  assert.deepEqual([...values].sort(), expected.sort());
});

test('mood suggestions: no repeats, no links, five waiting at most; approved ones join their cluster', () => {
  const sug = (label, status = 'pending', cluster = '') => ({ label, status, cluster });
  assert.notEqual(core.validateMoodSuggestion('chill'), '');
  assert.notEqual(core.validateMoodSuggestion('High energy'), '');
  assert.notEqual(core.validateMoodSuggestion('see www.x.com'), '');
  assert.equal(core.validateMoodSuggestion('Candlelit'), '');
  assert.notEqual(core.validateMoodSuggestion('candlelit', [sug('Candlelit')]), '');
  assert.notEqual(core.validateMoodSuggestion('Sixth', ['A1', 'B', 'C', 'D', 'E'].map(l => sug('M ' + l))), '');
  const map = core.formMap([sug('Candlelit', 'approved', 'table'), sug('Waiting one')]);
  assert.ok(map.find(c => c.id === 'table').groups.some(g => g.filter === 'Candlelit'));
  assert.ok(!map.some(c => c.groups.some(g => g.filter === 'Waiting one')));
});

test('application and profile checks', () => {
  const f = { name: 'Room A', handle: 'room-a', bio: '', city: 'Nairobi', hosting: 'Small music nights twice a month.' };
  assert.deepEqual(core.validateApplication(f), {});
  for (const handle of ['admin', 'lantern-room', 'No Spaces', 'ab']) assert.ok(core.validateApplication({ ...f, handle }).handle, handle);
  const p = { name: 'Room A', bio: '', city: 'Nairobi', instagram: '@room.a', x: '', website: '' };
  assert.deepEqual(core.validateProfile(p), {});
  assert.ok(core.validateProfile({ ...p, instagram: 'https://evil.test' }).instagram);
  assert.ok(core.validateProfile({ ...p, website: 'javascript:alert(1)' }).website);
});

test('door check works only for the organiser’s own free events, inside the window', () => {
  const mine = { ...build(full({ date: '2026-06-10', time: '18:00' }), { now: new Date('2026-06-09T10:00:00') }), id: 'mine', reviewStatus: 'approved' };
  const paid = { ...mine, id: 'paid', price: 500, priceType: 'paid' };
  const later = { ...mine, id: 'later', date: '2026-06-30' };
  const state = {
    organizer: { handle: 'me', status: 'approved' }, created: [mine, paid, later, { ...mine, id: 'other', organizer: 'them' }],
    rsvps: Object.fromEntries(['mine', 'paid', 'later', 'other'].map(id => [id, { code: 'CA-' + id.toUpperCase(), status: 'going', guests: 2 }])),
  };
  const check = (code, s = state) => core.checkTicket(s, code, NOW);
  assert.equal(check('ca-mine').ok, true);
  assert.equal(check('CA-OTHER').title, check('CA-NOPE').title, 'another host’s code looks like a wrong code');
  for (const code of ['CA-OTHER', 'CA-PAID', 'CA-LATER', '']) assert.equal(check(code).ok, false, code);
  assert.equal(check('CA-MINE', { ...state, organizer: null }).ok, false);
  assert.equal(check('CA-MINE', { ...state, organizer: { handle: 'me', status: 'pending' } }).ok, false);
});

test('CSV cells cannot run as spreadsheet formulas', () => {
  assert.equal(core.csvCell('=1+1'), '"\'=1+1"');
  assert.equal(core.csvCell('a "b"'), '"a ""b"""');
});

// ---------------------------------------------------------------- metrics
const ago = d => NOW.getTime() - d * core.DAY;
const emptySet = () => m.localDataset([]);

test('empty state: every headline figure is zero', () => {
  const o = m.overview(emptySet(), NOW);
  assert.deepEqual(o.current, { rsvps: 0, places: 0, going: 0, engagement: 0, profileViews: 0 });
  const a = m.audience(emptySet(), NOW);
  assert.deepEqual([a.followers.current, a.growth.current, a.returnRate.current], [0, 0, 0]);
  assert.ok(m.series(emptySet(), 'rsvps', 'week', NOW).every(b => b.value === 0));
});

test('minimum group: 1 to 4 withheld, 0 and 5 shown', () => {
  assert.deepEqual([0, 1, 4, 5].map(m.suppress), [0, null, null, 5]);
  assert.equal(m.engagementRate([{ viewers: 4, acted: 4 }]), null);
  assert.equal(m.engagementRate([{ viewers: 40, acted: 4 }]), null);
  assert.equal(m.engagementRate([{ viewers: 40, acted: 10 }]), 25);
  assert.equal(m.returnRate({ total: 20, repeat: 4 }), null);
  assert.equal(m.returnRate({ total: 20, repeat: 17 }), null);
  assert.equal(m.returnRate({ total: 20, repeat: 5 }), 25);
});

test('30-day windows: RSVPs are free events; paid "I’m going" is separate and hidden under 5; no revenue', () => {
  const ds = m.localDataset([{ id: 'p', priceType: 'paid', price: 1000 }, { id: 'f', priceType: 'free', price: 0 }], {});
  ds.rsvps = [
    { eventId: 'p', at: ago(1), guests: 2, status: 'going' }, { eventId: 'f', at: ago(29), guests: 1, status: 'attended' },
    { eventId: 'p', at: ago(2), guests: 4, status: 'cancelled' }, { eventId: 'p', at: ago(31), guests: 1, status: 'going' },
    { eventId: 'p', at: ago(61), guests: 1, status: 'going' },
  ];
  const o = m.overview(ds, NOW);
  assert.deepEqual([o.current.rsvps, o.current.places, o.current.going], [1, 1, null]);
  assert.deepEqual([o.previous.rsvps, o.previous.going], [0, null]);
  assert.ok(!('value' in o.current));
  ds.rsvps.push(...Array.from({ length: 5 }, () => ({ eventId: 'p', at: ago(3), guests: 1, status: 'going' })));
  assert.equal(m.overview(ds, NOW).current.going, 6);
});

test('paid events report no places, fill or waitlist, because the app cannot know what has sold', () => {
  const paid = { id: 'p', priceType: 'paid', price: 1000, capacity: 20, waitlist: true };
  const ds = m.localDataset([paid], { p: { at: ago(1), guests: 2, status: 'going' } });
  const s = m.eventStats(ds, paid);
  assert.deepEqual([s.free, s.rsvps, s.places, s.fill, s.waitlist, s.going], [false, null, null, null, undefined, null]);
  assert.equal(build(full({ priceType: 'paid', price: '5', paymentDetails: 'At the door', waitlist: true })).waitlist, false);
});

test('comparisons never invent a percentage', () => {
  assert.equal(m.change(15, 10, 'last month').text, '↑ 50% vs last month');
  assert.equal(m.change(3, 0, 'last month').text, 'Up from 0 in last month');
  assert.equal(m.change(0, 0, 'last month').tone, 'flat');
  assert.equal(m.change(null, 10, 'x').tone, 'none');
  assert.equal(m.changePoints(76, 68, 'last month').text, '↑ 8 points vs last month');
});

test('graph buckets: 8 Monday weeks or 6 calendar months that add up to the rows inside them', () => {
  const ds = sampleDataset('me', NOW);
  for (const unit of ['week', 'month']) {
    const b = m.buckets(unit, NOW);
    assert.equal(b.length, unit === 'week' ? 8 : 6);
    if (unit === 'week') assert.ok(b.every(x => x.from.getDay() === 1));
    const total = m.series(ds, 'rsvps', unit, NOW).reduce((n, x) => n + x.value, 0);
    const free = new Set(ds.events.filter(core.isFreeEvent).map(e => e.id));
    const inside = ds.rsvps.filter(r => free.has(r.eventId) && r.status !== 'cancelled' && r.at >= b[0].from.getTime() && r.at < b.at(-1).to.getTime()).length;
    assert.equal(total, inside);
    assert.ok(total > 0);
  }
});

test('sample data is consistent, repeatable, labelled and never counts unapproved events', () => {
  const ds = sampleDataset('me', NOW);
  assert.deepEqual(ds, sampleDataset('me', NOW));
  assert.ok(ds.events.every(e => e.preview && e.title.startsWith('Sample: ')));
  for (const e of ds.events) {
    const s = m.eventStats(ds, e);
    if (s.free) assert.ok(s.places <= e.capacity, `${e.title}: ${s.places} places over capacity ${e.capacity}`);
    if (e.status === 'draft' || e.reviewStatus !== 'approved') assert.equal(ds.rsvps.filter(r => r.eventId === e.id).length, 0, e.title);
  }
  assert.ok(ds.rsvps.every(r => r.at <= NOW.getTime()));
  assert.ok(ds.days.every(d => d.acted <= d.viewers && d.savers <= d.acted));
  const o = m.overview(ds, NOW);
  assert.ok(o.current.engagement > 0 && o.current.engagement <= 100);
  assert.deepEqual(m.upcomingEvents(ds, NOW).map(e => e.id.replace('sample-preview-', '')), ['listen', 'supper', 'pottery']);
});

test('recent activity and sources never show names or browsing groups under 5', () => {
  const ds = sampleDataset('me', NOW);
  ds.sources.push({ id: 'tiny', label: 'Tiny', people: 3 });
  assert.ok(!m.audience(ds, NOW).sources.some(s => s.people < 5));
  assert.equal(m.audience(ds, NOW).hiddenSources, true);
  for (const item of m.recentActivity(ds, NOW)) assert.match(item.text, /^(\d+ new RSVPs? for |\d+ more people say they’re going to |.* was saved \d+ times|\d+ people are on the waitlist|Changes were requested)/);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
