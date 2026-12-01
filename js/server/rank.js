// The three For You sections, in plain JavaScript: the same formulas as backend/supabase/migrations/003_discovery.sql.
// Pure functions: no DOM, no app store, no network. See backend/docs/recommendations.md.
// backend/tests/rank.test.mjs checks the weights and the results against the SQL.
//
// Anything about OTHER people ("social") must already be an aggregate. This file cannot work it out:
// it only accepts totals, rounds them down to steps of 5 and ignores any total below 5.
import { NEIGHBOURHOODS } from '../data.js';
import { matchTags } from '../taxonomy.js';

// Starting guesses, not tuned values. Same keys and numbers as public.discovery_config.
export const DEFAULT_CONFIG = Object.freeze({
  'privacy.min_group':5,
  'history.half_life_days':180, 'history.w_attended':1.0, 'history.w_went':0.7, 'history.w_going':0.6, 'history.w_saved':0.4,
  'history.w_share':0.3, 'history.w_click':0.15, 'history.w_view':0.05, 'history.pref_weight':1.5,
  'attended.w_category':0.28, 'attended.w_mood':0.28, 'attended.w_organiser':0.14, 'attended.w_zone':0.08, 'attended.w_price':0.05,
  'attended.w_co':0.10, 'attended.w_soon':0.05, 'attended.w_new':0.02,
  'stretch.new_category_below':0.2, 'stretch.novelty_target':0.7, 'stretch.min_relevance':0.15, 'stretch.min_price_fit':0.5,
  'stretch.w_relevance':0.65, 'stretch.w_closeness':0.35,
  'stretch.r_mood':0.40, 'stretch.r_co':0.35, 'stretch.r_audience':0.10, 'stretch.r_zone':0.05, 'stretch.r_price':0.10,
  'others.w_going':0.5, 'others.w_trend':0.3, 'others.w_host':0.2,
  'soon.half_life_days':7, 'new.window_days':7, 'dismiss.penalty':0.15,
  'diversity.lambda':0.75, 'diversity.max_per_organiser':2, 'diversity.max_per_category':4,
});

const DAY = 864e5;
// Nairobi has no daylight saving, so a fixed offset is exact.
export const startMs = e => Date.parse(`${e.date}T${e.time || '00:00'}:00+03:00`);
const organiserKey = e => String(e.organizer ?? e.organiserId ?? '');
const organiserName = e => e.organizerName || e.organizer || 'this host';
const isFree = e => (e.priceType ? e.priceType === 'free' : !e.price);
const tagsOf = e => [...(e.categories || []).map(x => 'c:' + x), ...(e.moods || []).map(x => 'm:' + x), 'o:' + organiserKey(e)];
const jaccard = (a, b) => {
  const A = new Set(a), B = new Set(b); let both = 0;
  for (const x of A) if (B.has(x)) both++;
  const all = A.size + B.size - both;
  return all ? both / all : 0;
};
const half = (age, halfLife) => Math.pow(0.5, Math.max(age, 0) / halfLife);
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export const groupSize = cfg => Math.max(5, cfg['privacy.min_group']);   // never below 5, whatever the config says
export const band = (n, k = 5) => (n >= k ? Math.floor(n / k) * k : null);

// One row per event with its strongest signal. history: [{ event, kind, ageDays }]
// kind: attended | went | going | saved | share | click | view
function bestHistory(history, cfg) {
  const best = new Map();
  for (const h of history) {
    const w = cfg['history.w_' + h.kind];
    if (!h.event || w == null) continue;
    const weight = w * half(h.ageDays || 0, cfg['history.half_life_days']);
    const have = best.get(h.event.id);
    if (!have || weight > have.weight) best.set(h.event.id, { ...h, weight, tags: tagsOf(h.event) });
  }
  return [...best.values()];
}

// Tag weights scaled 0..1 within each dimension.
function profileOf(history, prefs, follows, cfg) {
  const dims = { c:new Map(), m:new Map(), a:new Map(), o:new Map(), z:new Map() };
  const add = (d, tag, w) => { if (tag) dims[d].set(tag, (dims[d].get(tag) || 0) + w); };
  for (const { event, weight } of history) {
    (event.categories || []).forEach(x => add('c', x, weight));
    (event.moods || []).forEach(x => add('m', x, weight));
    (event.audiences || []).forEach(x => add('a', x, weight));
    add('o', organiserKey(event), weight);
    add('z', NEIGHBOURHOODS[event.neighbourhood]?.zone, weight);
  }
  const pw = cfg['history.pref_weight'];
  (prefs.categories || []).forEach(x => add('c', x, pw));
  (prefs.moods || []).forEach(x => add('m', x, pw));
  (prefs.zones || []).forEach(x => add('z', x, pw));
  for (const map of Object.values(dims)) {
    const top = Math.max(0, ...map.values());
    for (const [k, v] of map) map.set(k, top ? v / top : 0);
  }
  return { ...dims, follows: new Set(follows), empty: !follows.length && Object.values(dims).every(m => !m.size) };
}

// affinity = half the best match + half the average, so tagging an event with everything does not pay
function affinity(tags = [], map) {
  if (!tags.length) return { aff:0, fam:0 };
  const w = tags.map(t => map.get(t) || 0), avg = w.reduce((a, b) => a + b, 0) / w.length;
  return { aff: 0.5 * Math.max(...w) + 0.5 * avg, fam: avg };
}

function median(list) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b), mid = (s.length - 1) / 2;
  return (s[Math.floor(mid)] + s[Math.ceil(mid)]) / 2;
}

const RANK = { attended:0, went:1, going:2, saved:3 };

function featuresFor(ctx) {
  const { cfg, now, profile, history, prefs, social, dismissedTags, k } = ctx;
  const paid = history.filter(h => h.kind in RANK && !isFree(h.event) && h.event.priceType !== 'donation' && h.event.price > 0).map(h => h.event.price);
  const usual = median(paid);
  const picked = [...(prefs.moods || []), ...(prefs.categories || [])];
  return e => {
    const cats = e.categories || [], moods = e.moods || [], tags = tagsOf(e), s = social(e.id) || {};
    const dc = affinity(cats, profile.c), dm = affinity(moods, profile.m), da = affinity(e.audiences || [], profile.a);
    const zone = profile.z.get(NEIGHBOURHOODS[e.neighbourhood]?.zone) || 0;
    const priced = e.priceType ? e.priceType === 'paid' : e.price > 0;
    let priceFit = 1;
    if (priced && e.price) {
      if (usual == null) priceFit = 0.5;
      else if (e.price > usual * 1.25) priceFit = Math.max(0, 1 - (e.price - usual * 1.25) / (usual * 1.25 + 1000));
    }
    // Co-attendance: cosine similarity on banded totals, so popular events are not favoured.
    // `s.co` is the already-computed value; otherwise raw totals { peers, peerBase, going }.
    let co = s.co || 0;
    if (s.co == null && band(s.peers, k) && band(s.peerBase, k) && band(s.going, k)) {
      co = Math.min(1, band(s.peers, k) / Math.sqrt(band(s.peerBase, k) * band(s.going, k)));
    }
    const days = Math.max(startMs(e) - now, 0) / DAY;
    const anchor = history
      .filter(h => h.kind in RANK).map(h => ({ h, sim: jaccard(tags, h.tags) })).filter(x => x.sim >= 0.15)
      .sort((a, b) => RANK[a.h.kind] - RANK[b.h.kind] || b.sim - a.sim || b.h.weight - a.h.weight || byText(a.h.event.title, b.h.event.title))[0];
    const novelCats = cats.filter(c => (profile.c.get(c) || 0) < cfg['stretch.new_category_below'])
      .sort((a, b) => (profile.c.get(a) || 0) - (profile.c.get(b) || 0) || byText(a, b));
    const bridge = moods.filter(m => profile.m.has(m)).sort((a, b) => profile.m.get(b) - profile.m.get(a) || byText(a, b))[0];
    return {
      event:e, tags, starts: startMs(e),
      aCat:dc.aff, aMood:dm.aff, aOrg: profile.o.get(organiserKey(e)) || 0, aZone:zone, aAud:da.aff,
      followed: profile.follows.has(organiserKey(e)), priceFit, co,
      soon: half(days, cfg['soon.half_life_days']),
      isNew: e.listedAt && now - Date.parse(e.listedAt) < cfg['new.window_days'] * DAY ? 1 : 0,
      dismissSim: Math.max(0, ...dismissedTags.map(d => jaccard(tags, d))),
      novelty: 0.6 * (1 - dc.fam) + 0.25 * (1 - dm.fam) + 0.15 * (1 - zone),
      newCategory: novelCats[0] || null, bridgeMood: bridge || null,
      anchor: anchor ? anchor.h : null,
      prefMatch: picked.filter(x => cats.includes(x) || moods.includes(x)).sort(byText).slice(0, 2).join(', ') || null,
      goingBand: s.goingBand ?? band(s.going, k), hostBand: s.hostBand ?? band(s.hostGoing, k),
      // `trend` must come from the server (it needs per-person decay). It is never derived here.
      trend: s.trend ?? null,
    };
  };
}

// Greedy maximal-marginal-relevance re-ranking with per-host and per-category caps.
// Caps are relaxed only if the list could not otherwise be filled.
export function diversify(items, limit, cfg = DEFAULT_CONFIG) {
  const lambda = cfg['diversity.lambda'], capOrg = cfg['diversity.max_per_organiser'], capCat = cfg['diversity.max_per_category'];
  const top = Math.max(0, ...items.map(i => i.score));
  let pool = [...items], strict = true;
  const chosen = [];
  const allowed = c => chosen.filter(s => s.org === c.org).length < capOrg
    && c.cats.every(cat => chosen.filter(s => s.cats.includes(cat)).length < capCat);
  const value = c => lambda * (top ? c.score / top : 0) - (1 - lambda) * Math.max(0, ...chosen.map(s => jaccard(c.tags, s.tags)));
  while (chosen.length < limit && pool.length) {
    const open = pool.filter(c => !strict || allowed(c));
    if (!open.length) { if (!strict) break; strict = false; continue; }
    const best = open.map(c => [c, value(c)])
      .sort(([a, va], [b, vb]) => (Math.abs(vb - va) > 1e-12 ? vb - va : 0) || b.score - a.score || a.starts - b.starts || byText(String(a.id), String(b.id)))[0][0];
    chosen.push(best);
    pool = pool.filter(c => c.id !== best.id);
  }
  return chosen.map((c, i) => ({ id:c.id, score:Math.round(c.score * 1e4) / 1e4, reason:c.reason, reasonCode:c.reasonCode, isFallback:c.isFallback, position:i + 1 }));
}

const item = (f, score, reason, reasonCode, isFallback = false) => ({
  id:f.event.id, score, reason, reasonCode, isFallback, org:organiserKey(f.event), cats:f.event.categories || [], tags:f.tags, starts:f.starts,
});
const topN = (list, n = 100) => list.sort((a, b) => b.score - a.score || a.starts - b.starts || byText(String(a.id), String(b.id))).slice(0, n);

/**
 * @param events     candidate events in the web app's shape: { id, title, categories, moods, audiences, neighbourhood,
 *                   date:'YYYY-MM-DD', time:'HH:MM', price, priceType, organizer, organizerName?, listedAt?, full?,
 *                   visibility?, status?, reviewStatus? }
 * @param history    [{ event, kind, ageDays }] for this person only
 * @param prefs      { moods, categories, zones, freeOnly, openToNew, personalised }
 * @param saved      ids already saved   @param booked ids with a current RSVP
 * @param dismissed  events (or ids) the person hid      @param follows organiser keys
 * @param social     (id) => aggregate totals: { going, peers, peerBase, hostGoing, trend } (see featuresFor)
 * @param filters    { tags:[taxonomy ids], match:(event) => boolean } applied to ALL three sections
 * @param isOwn      (event) => true for events the person helps run
 */
export function rankSections({ events = [], history = [], prefs = {}, saved = [], booked = [], dismissed = [], follows = [],
  social = () => null, filters = {}, isOwn = () => false, exclude = [], limit = 10, now = Date.now(), config = {} } = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...config }, k = groupSize(cfg);
  const personalised = prefs.personalised !== false;
  const used = personalised ? prefs : { freeOnly:prefs.freeOnly, openToNew:prefs.openToNew };
  const mine = bestHistory(personalised ? history : [], cfg);
  const profile = profileOf(mine, used, personalised ? follows : [], cfg);
  const byId = new Map(events.map(e => [e.id, e]));
  const hidden = new Set(dismissed.map(d => (typeof d === 'object' ? d.id : d)));
  // Hidden events stay hidden either way; marking down look-alikes is personalisation.
  const dismissedTags = (personalised ? dismissed : []).map(d => (typeof d === 'object' ? d : byId.get(d))).filter(Boolean).map(tagsOf);
  const out = new Set([...exclude, ...saved, ...booked, ...hidden, ...history.filter(h => ['attended','went','going'].includes(h.kind)).map(h => h.event?.id)]);

  const candidates = events.filter(e =>
    (e.visibility ?? 'public') === 'public' && (e.status ?? 'live') === 'live' && (e.reviewStatus ?? 'approved') === 'approved'
    && startMs(e) > now - 36e5 && !out.has(e.id) && !isOwn(e) && !(e.full && isFree(e))
    && (!prefs.freeOnly || isFree(e))
    && (!filters.tags?.length || matchTags(e, filters.tags)) && (!filters.match || filters.match(e)));
  const f = candidates.map(featuresFor({ cfg, now, profile, history: mine, prefs: used, social, dismissedTags, k }));
  const maxTrend = Math.max(0, ...f.map(x => x.trend || 0));
  const take = list => diversify(topN(list), limit, cfg);

  // 1. Based on what you have been to.
  let first = f.filter(x => x.aCat > 0 || x.aMood > 0 || x.aOrg > 0 || x.followed || x.co > 0).map(x => {
    const score = cfg['attended.w_category'] * x.aCat + cfg['attended.w_mood'] * x.aMood
      + cfg['attended.w_organiser'] * Math.max(x.aOrg, x.followed ? 1 : 0) + cfg['attended.w_zone'] * x.aZone
      + cfg['attended.w_price'] * x.priceFit + cfg['attended.w_co'] * x.co + cfg['attended.w_soon'] * x.soon
      + cfg['attended.w_new'] * x.isNew - cfg['dismiss.penalty'] * x.dismissSim;
    const a = x.anchor;
    const [reason, code] =
      a && (a.kind === 'attended' || a.kind === 'went') ? [`Because you went to ${a.event.title}`, 'attended']
      : a?.kind === 'going' ? [`Because you're going to ${a.event.title}`, 'going']
      : a?.kind === 'saved' ? [`Because you saved ${a.event.title}`, 'saved']
      : x.followed ? [`From ${organiserName(x.event)}, a host you follow`, 'follow']
      : x.prefMatch ? [`Matches your picks: ${x.prefMatch}`, 'preference']
      : x.co > 0 ? ['Popular with people who go to the same things as you', 'co_attendance']
      : ['Close to what you have been looking at', 'browsing'];
    return item(x, score, reason, code);
  }).filter(i => i.score > 0);
  if (!first.length) {
    first = f.map(x => item(x, 0.6 * x.soon + 0.4 * (maxTrend ? (x.trend || 0) / maxTrend : 0) + 0.02 * x.isNew,
      profile.empty ? 'A place to start. Save or RSVP and this gets personal' : 'Coming up soon. Nothing here is close to your past plans yet',
      profile.empty ? 'cold_start' : 'nothing_close', true));
  }

  // 2. What you have been missing.
  let second = [];
  if (prefs.openToNew !== false) {
    if (profile.c.size || profile.m.size) {
      const target = cfg['stretch.novelty_target'];
      second = f.filter(x => x.newCategory && (x.aMood > 0 || x.co > 0) && x.priceFit >= cfg['stretch.min_price_fit']).map(x => {
        const relevance = cfg['stretch.r_mood'] * x.aMood + cfg['stretch.r_co'] * x.co + cfg['stretch.r_audience'] * x.aAud
          + cfg['stretch.r_zone'] * x.aZone + cfg['stretch.r_price'] * x.priceFit;
        const score = cfg['stretch.w_relevance'] * relevance
          + cfg['stretch.w_closeness'] * (1 - Math.abs(x.novelty - target) / Math.max(target, 1 - target))
          - cfg['dismiss.penalty'] * x.dismissSim;
        return { relevance, row: item(x, score,
          x.co > 0 ? `Something new: ${x.newCategory}. People who go to the same things as you are going`
                   : `Something new: ${x.newCategory}, with the ${x.bridgeMood} mood you like`,
          x.co > 0 ? 'stretch_co_attendance' : 'stretch_mood') };
      }).filter(r => r.relevance >= cfg['stretch.min_relevance'] && r.row.score > 0).map(r => r.row);
    } else {
      const seen = new Map();
      second = [...f].sort((a, b) => a.starts - b.starts || byText(String(a.event.id), String(b.event.id))).map(x => {
        const first_ = [...(x.event.categories || [])].sort(byText)[0];
        const n = (seen.get(first_) || 0) + 1; seen.set(first_, n);
        return item(x, 1 / n, `Something to try: ${first_ || 'a first look'}`, 'cold_start', true);
      });
    }
  }

  // 3. Where other people have been going. Views alone are not "going".
  const maxGoing = Math.max(0, ...f.map(x => x.goingBand || 0)), maxHost = Math.max(0, ...f.map(x => x.hostBand || 0));
  const scaled = (n, max) => (n && max ? Math.log(1 + n) / Math.log(1 + max) : 0);
  let third = f.filter(x => x.goingBand || x.hostBand).map(x => item(x,
    cfg['others.w_going'] * scaled(x.goingBand, maxGoing) + cfg['others.w_trend'] * (maxTrend ? (x.trend || 0) / maxTrend : 0)
      + cfg['others.w_host'] * scaled(x.hostBand, maxHost) - cfg['dismiss.penalty'] * x.dismissSim,
    x.goingBand ? `${x.goingBand}+ people are going` : `${x.hostBand}+ people have been to ${organiserName(x.event)} events lately`,
    x.goingBand ? 'going' : 'host_turnout')).filter(i => i.score > 0);
  if (!third.length) third = f.map(x => item(x, x.soon, 'Coming up soon. Too little activity so far to say where people are going', 'cold_start', true));

  const bands = new Map(f.map(x => [x.event.id, x.goingBand]));
  return { hasTaste: !profile.empty, attended: take(first), stretch: take(second), others: take(third), goingBands: bands };
}

// One screen with no event twice: the sections take turns picking, so the last one is not starved.
export function combineSections(sections, limit = 8) {
  const names = ['attended', 'stretch', 'others'], shown = new Set(), out = { attended:[], stretch:[], others:[] };
  for (let turn = 0; turn < limit; turn++) {
    for (const n of names) {
      const next = sections[n].find(x => !shown.has(x.id));
      if (!next) continue;
      shown.add(next.id);
      out[n].push({ ...next, position: out[n].length + 1 });
    }
  }
  return out;
}

export function rankForYou(options = {}) {
  const limit = Math.min(Math.max(options.limit ?? 8, 1), 10);
  const all = rankSections({ ...options, limit: limit * 3 });
  return { hasTaste: all.hasTaste, goingBands: all.goingBands, ...combineSections(all, limit) };
}

// The shape pages/foryou.js already reads from web_app/js/recommend.js: { hasTaste, forYou, nudge, going }.
// Fallback rows are kept apart, so the page cannot present them as personalised or as popular.
export function toPageShape({ hasTaste, attended, stretch, others, goingBands }) {
  const real = list => list.filter(x => !x.isFallback);
  return {
    hasTaste,
    forYou: real(attended).map(({ id, reason }) => ({ id, reason })),
    nudge: real(stretch).map(({ id, reason }) => ({ id, reason })),
    going: real(others).map(x => ({ id:x.id, going: goingBands?.get?.(x.id) ?? null, reason:x.reason })),
    fallback: { forYou: attended.filter(x => x.isFallback), nudge: stretch.filter(x => x.isFallback), going: others.filter(x => x.isFallback) },
  };
}
