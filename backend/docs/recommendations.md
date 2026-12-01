# Filtering, search and For You

Code: [`003_discovery.sql`](../supabase/migrations/003_discovery.sql) (server) and
[`web_app/js/server/rank.js`](../../web_app/js/server/rank.js) (the same ranking in the browser).
Setup: [connect_server.md](connect_server.md). Written 1 December 2026.

> **Every weight and threshold below is a starting guess.** Nothing has been fitted, tuned or tested on real people.
> No accuracy, relevance or engagement figure has been measured. The tests show only that the code does what this
> document says.

This is a rules-based ranking. It uses no machine learning and no paid AI service.

## 1. What may appear, and what may be counted

**Listed event**: live, review status `approved`, public, from a verified organiser whose owner account is active.
Search, feeds, tag counts, trending, co-attendance and public totals use listed events only. A test checks that this
matches `is_event_listed()` in 002. Invite-only, group, draft, cancelled and unreviewed events never enter any of
them, including as a hidden link between two people.

**Contributing member**: active, with `include_in_aggregates` on. A member with no preferences row is left out.

**Anything about other people** needs at least `k = max(5, privacy.min_group)` distinct contributing people. The
database cannot be configured below 5. Before a count reaches a member it is rounded down to a multiple of `k`:
`band(n) = floor(n / k) * k` when `n >= k`, otherwise nothing. So 4 shows nothing, 5 to 9 show "5+".

**Own data** shapes only the member's own feed. With `personalised_feed` off, 003 ignores history, follows and chosen
moods, categories and zones, and does not mark down look-alikes of hidden events. It still honours "free only" and
"open to new", and hidden (dismissed) events stay hidden.

## 2. Filtering (the core)

One SQL function, `discovery_private.filter_events`, serves search, all three For You sections, the filter counts and
the quick pills. An unknown filter key is an error, so a typo can never silently show unfiltered results.

| Filter | Server key | Rule |
|---|---|---|
| Filter-map tags | `tags` | `matchTags()` from `taxonomy.js` (below) |
| When | `when`, `date` | today, tonight, tomorrow, weekend, week, next_week, a date |
| Day of week | `days` | 0 = Sunday; any of |
| Time of day | `times` | morning 05-12, afternoon 12-17, evening 17-21, late 21-05; any of |
| Who is coming | audience tags, or `audiences` | all must be met |
| Price | `price`, `max_price` | free, paid, donation; ceiling in KES |
| Area | `zone`, `neighbourhood` | exact match |
| Map | `min_lat`, `max_lat`, `min_lng`, `max_lng` | inside the visible box |
| Words and phrases | `q` | section 3 |

**Combining rule.** Every picked audience tag must match. Other picks in the same cluster widen (live music **or**
nightlife). Different clusters narrow (live music **and** outdoors). Unknown ids are ignored. Tags typed in the search
box join the picked tags before the rule is applied.

The tags live in `filter_clusters` and `filter_tags`, generated from `taxonomy.js`; "required" is computed from the
tag kind. When an admin approves a new mood (002 `mood_library`), a tag is created for it automatically. It is not
"core", so it is offered only once an upcoming listed event uses it.

**Parity tests** (`backend/tests/discovery.test.mjs`):
- the tag tables equal `taxonomy.js`;
- `match_tags` equals `matchTags()` on 4,000 seeded random cases plus every pair of tag ids;
- `search_events` returns the same events as `applyFilters()` on 29 filter and phrase cases;
- pill and refine-panel counts equal `togglePill()` and `facetCount()` for the cases listed in the test.

These cover fixtures, not every possible phrase. **If `taxonomy.js` or `filters.js` changes, rerun the tests.** If the
tags change before the database exists, regenerate the two `insert` statements in 003; after it exists, add a new
migration.

**`filter_options(filters)`** returns, for each tag: `offered` (core, or used by an upcoming listed event),
`upcoming_count`, `matching_count` (results if that pill is switched on; 0 means do not offer it) and `facet_count`
(the refine panel's number). It also returns the Today, Tonight, Tomorrow, This weekend and Free pills. These count
events, never people.

## 3. Search

1. `parse_search_query` turns a phrase into filters. Rules only. It follows `parseQuery()` in `filters.js`:
   price ("free", "under 2k", "donation"), dates, weekdays, times, neighbourhoods and the tag phrases.
   Server-only extras: "cheap" (up to `search.cheap_max_kes`), zone names, "next week", and "slow sunday" read as the
   mood. **The browser parser does not have these four**, so demo mode treats them as ordinary words.
2. Remaining words (at most eight) must **all** match, by English full-text prefix or by substring.
3. Typo tolerance (`pg_trgm` word similarity of at least `search.trgm_threshold`) applies only to a word of four or
   more letters that matches **no** listed event exactly. Without that limit, "kiln" matched "Kilimani" in testing.

Searched text: title, hook, description, venue, neighbourhood, organiser name, categories, moods. Payment text and
ticket links are not indexed. Because the server also matches stems and organiser names, it can return more than
`applyFilters()` for free words. English only: **Swahili and Sheng are not handled**.

Sorts: `soonest`; `nearest` (straight-line distance); `tonight` (tonight, then rest of today, then later);
`trending`; `relevance` (text rank plus word similarity). The web adapter does **not** send device coordinates; it
sorts "nearest" in the browser, over one page of up to 100 results.

## 4. A member's taste profile

One signal per event, the strongest of:

`signal = w_kind * 0.5 ^ (age_days / 180)`

| Kind | w | Age counted from |
|---|---|---|
| attended (checked in) | 1.00 | event start |
| went (RSVP, event over, no check-in) | 0.70 | event start |
| going (future) | 0.60 | RSVP |
| saved | 0.40 | save |
| share / click / view | 0.30 / 0.15 / 0.05 | action |

Paid and donation events cannot be checked in, so they reach at most "went" (an intention, not proof of attendance).

Signals add up per tag in five groups: category, mood, audience, organiser, zone. Chosen preferences add 1.5 each to
category, mood and zone. Within a group, divide by the largest value, giving `f(tag)` from 0 to 1.

For a candidate: `affinity(group) = 0.5 * max f + 0.5 * mean f` over its tags. The mean stops an organiser gaining by
ticking every tag. `familiarity(group)` is the mean alone.

Shared terms:
- `price_fit`: 1 if not paid, or price <= 1.25 m, where m is the member's median paid price; 0.5 with no paid history;
  otherwise `max(0, 1 - (price - 1.25m) / (1.25m + 1000))`.
- `soon = 0.5 ^ (days_until / 7)`; `new = 1` if published within 7 days.
- `dismiss`: largest Jaccard similarity (categories, moods, organiser) to an event the member hid.
- `co` (co-attendance): let P be contributing members who went or are going to any listed event in the member's own
  RSVP history, and C those going to the candidate.
  `co = min(1, band(|P and C|) / sqrt(band(|P|) * band(|C|)))`, and 0 unless `|P and C| >= k`.
  This is a cosine similarity on rounded counts; dividing by `|C|` stops large events winning by size alone.

Candidates exclude events already saved, booked or hidden, the member's own events, full free events, events that
started over an hour ago, and paid events when "free only" is on.

## 5. Section 1: based on what you have been to

Eligible if category, mood or organiser affinity, a follow, or `co` is above 0.

```
score = 0.28 category + 0.28 mood + 0.14 max(organiser, followed) + 0.08 zone + 0.05 price_fit
      + 0.10 co + 0.05 soon + 0.02 new - 0.15 dismiss
```

**Reason**: the most similar past event with Jaccard >= 0.15, preferring attended, then went, going, saved ("Because you
went to X"). Otherwise: a followed host, the picked preferences, co-attendance, or "close to what you have been looking
at". A save is never described as attendance.

## 6. Section 2: what you have been missing

The aim is a step outside the usual that still has a reason to appeal. Eligible only if **all** hold:
- at least one category with `f < 0.2` (new to the member);
- a real link: shared mood, or `co > 0` (nearby or "good for groups" alone is not enough);
- `price_fit >= 0.5` (do not stretch on price as well);
- `relevance >= 0.15`.

```
relevance = 0.40 mood + 0.35 co + 0.10 audience + 0.05 zone + 0.10 price_fit
novelty   = 0.60 (1 - category familiarity) + 0.25 (1 - mood familiarity) + 0.15 (1 - zone)
closeness = 1 - |novelty - 0.7| / max(0.7, 0.3)
score     = 0.65 relevance + 0.35 closeness - 0.15 dismiss
```

The target of 0.7 prefers a moderate stretch to the most unfamiliar item. **Reason**: names the new category and the
link ("Something new: Outdoors, with the Intimate mood you like", or "People who go to the same things as you are
going"). "Open to new things" off returns nothing. This covers the MVP's "events that other people have gone to who
have also gone to events where the user has been".

## 7. Section 3: where other people are going

Eligible only with a banded going count, or banded recent turnout for the host (distinct people at that host's public
events that ended in the last 90 days). **Views alone never count as "going".**

```
score = 0.5 ln(1+going)/ln(1+max going) + 0.3 trend/max trend + 0.2 ln(1+host)/ln(1+max host) - 0.15 dismiss
```

**Reason**: "10+ people are going", or "20+ people have been to X events lately". Not personalised apart from
exclusions and filters. "Going" on a paid event is self-declared, not a sale.

### Trending (also a search sort)

Over the last 14 days, per contributing member and listed event:
`strength = max over signals of w * 0.5 ^ (age_hours / 72)`, with w = 3 RSVP, 2 save, 2 share, 1 click, 0.25 view.
Activity that came from the "others are going" row counts half. Anyone on the host's team is ignored.

`trend = band(distinct people) * round(mean strength, 1)`, and nothing below `k` people. The trend value itself is not
returned; it affects the search order and, as a share of the largest, the section 3 (and cold-start) score, which the
browser does receive. In demo mode `rank.js` has no trend unless one is supplied, and never derives one.

## 8. Variety

Each section takes its top 100 and re-ranks greedily, in the manner of maximal marginal relevance
(Carbonell & Goldstein, 1998):

`value = 0.75 * score / best score - 0.25 * max Jaccard similarity to those already chosen`

At most 2 per host and 4 per category per section. The caps relax only if the section could not otherwise be filled.
In `for_you_feed` the three sections **take turns** picking, so no event appears twice and, in a small catalogue, the
third section is not starved.

## 9. Cold start

| Situation | Section 1 | Section 2 | Section 3 |
|---|---|---|---|
| Guest or new member | `0.6 soon + 0.4 trend + 0.02 new`; "A place to start..." | one per category in turn; "Something to try: X" | if no group reaches k: soonest; "Too little activity so far..." |
| Preferences, no history | personalised from picks | personalised from picks | as above |
| History, nothing eligible (for example under filters) | "Coming up soon. Nothing here is close to your past plans yet" | empty | fallback or real |

Fallback rows carry `is_fallback = true`. **The page must not show them under "Suggested for you" or "Where people are
going"**; use a neutral heading such as "Coming up". Content-based rules let a brand-new event appear in sections 1 and
2 with no activity at all; item cold start is a known problem for collaborative methods (Schein et al., 2002).

In a new community section 3 will be empty for a while. That is the correct behaviour with a minimum of five.

## 10. Changing weights

All numbers are rows in `discovery_config`; anyone can read them, only admins can change them:

```sql
update public.discovery_config set value = 0.75 where key = 'stretch.novelty_target';
```

Change one thing at a time and record the date, old value, new value and reason (the table keeps no history).
`rank.js` holds the same defaults in `DEFAULT_CONFIG`; a test compares the ranking weights. Server changes do not
reach demo mode. Section weights are not forced to sum to 1, so **scores are comparable only within one section**.

## 11. Why these choices, and what the literature does and does not support

The design choices are judgement calls for a small, young catalogue. The works below give names and background for
techniques or risks. **They do not validate these weights or this app.** I checked each reference's authors, title,
venue and pages in Crossref on 1 December 2026. I read only the arXiv abstract of Chaney et al.; I did not read the
other papers, so I attribute no findings to them beyond the topic or method their titles name.

- Context-aware recommendation for events is an established research problem (Macedo et al., 2015).
- Re-ranking for variety: Carbonell and Goldstein (1998); for recommendation lists, Ziegler et al. (2005).
- Popularity bias: Abdollahpouri et al. (2017); a survey of recommender biases, Chen et al. (2023).
- Feedback loops: the abstract of Chaney et al. (2018) reports, from simulations, that training or evaluating on data
  already shaped by recommendations "homogenizes user behavior without increasing utility"
  ([arXiv:1710.11214v2](https://arxiv.org/abs/1710.11214v2), abstract).
- Evaluation: Herlocker et al. (2004); on rigour and reproducibility in offline comparisons, Sun et al. (2020).
- The minimum group is **inspired by** group-size thinking such as k-anonymity (Sweeney, 2002). It is a display
  threshold, **not** a k-anonymity guarantee, and not differential privacy.

### References

Abdollahpouri, H., Burke, R., & Mobasher, B. (2017). Controlling popularity bias in learning-to-rank recommendation.
In *Proceedings of the Eleventh ACM Conference on Recommender Systems* (pp. 42-46). https://doi.org/10.1145/3109859.3109912

Carbonell, J., & Goldstein, J. (1998). The use of MMR, diversity-based reranking for reordering documents and
producing summaries. In *Proceedings of the 21st Annual International ACM SIGIR Conference* (pp. 335-336).
https://doi.org/10.1145/290941.291025

Chaney, A. J. B., Stewart, B. M., & Engelhardt, B. E. (2018). How algorithmic confounding in recommendation systems
increases homogeneity and decreases utility. In *Proceedings of the 12th ACM Conference on Recommender Systems*
(pp. 224-232). https://doi.org/10.1145/3240323.3240370

Chen, J., Dong, H., Wang, X., Feng, F., Wang, M., & He, X. (2023). Bias and debias in recommender system: A survey and
future directions. *ACM Transactions on Information Systems, 41*(3), 1-39. https://doi.org/10.1145/3564284

Herlocker, J. L., Konstan, J. A., Terveen, L. G., & Riedl, J. T. (2004). Evaluating collaborative filtering
recommender systems. *ACM Transactions on Information Systems, 22*(1), 5-53. https://doi.org/10.1145/963770.963772

Macedo, A. Q., Marinho, L. B., & Santos, R. L. T. (2015). Context-aware event recommendation in event-based social
networks. In *Proceedings of the 9th ACM Conference on Recommender Systems* (pp. 123-130).
https://doi.org/10.1145/2792838.2800187

Schein, A. I., Popescul, A., Ungar, L. H., & Pennock, D. M. (2002). Methods and metrics for cold-start
recommendations. In *Proceedings of the 25th Annual International ACM SIGIR Conference* (pp. 253-260).
https://doi.org/10.1145/564376.564421

Sun, Z., Yu, D., Fang, H., Yang, J., Qu, X., Zhang, J., & Geng, C. (2020). Are we evaluating rigorously? Benchmarking
recommendation for reproducible evaluation and fair comparison. In *Fourteenth ACM Conference on Recommender Systems*
(pp. 23-32). https://doi.org/10.1145/3383313.3412489

Sweeney, L. (2002). k-anonymity: A model for protecting privacy. *International Journal of Uncertainty, Fuzziness and
Knowledge-Based Systems, 10*(5), 557-570. https://doi.org/10.1142/S0218488502001648

Ziegler, C.-N., McNee, S. M., Konstan, J. A., & Lausen, G. (2005). Improving recommendation lists through topic
diversification. In *Proceedings of the 14th International Conference on World Wide Web* (starting p. 22).
https://doi.org/10.1145/1060745.1060754

## 12. Risks

### Bias and popularity feedback
| Risk | What is done | What remains |
|---|---|---|
| Popular events get seen, so get more popular | Cosine `co`; logarithm of counts; 72-hour half-life; own-row discount; host cap | Section 3 is popularity by design. Measure host concentration |
| New or small hosts never reach 5 | Sections 1 and 2 need no crowd; new-listing boost; host cap | No guaranteed exposure or random exploration |
| The feed narrows tastes | Section 2; variety re-ranking; 180-day decay | One neighbourhood or price level can still dominate |
| Price and area act as proxies for income | Price only affects fit mildly; free events get full fit | Zone affinity may keep people in familiar parts of the city. Audit by zone |
| Tag stuffing by hosts | Half-mean affinity; review before publishing | Reviewers should check that tags are honest |
| Gaming with fake accounts | One action per person, event, kind and day; host team excluded; daily limit | Several fake accounts can still fake popularity. Need sign-up protection and moderation |
| Muslim-friendly and family tags | Used as event filters; 001 does not store them as preferences | History-based audience affinity can still reflect sensitive traits. **Legal review** |

### Privacy limits that remain
- **Not anonymity.** Someone controlling four accounts could add them to an event and learn from "5+" that one other,
  particular person is there or went to a linked event. Rounding makes this harder, not impossible.
- **Changes over time.** A band, an order or a "similar people" suggestion can change right after one person acts.
- **Availability** ("few places left") reflects bookings, including opted-out members, because capacity must be true.
- **Hosts** see names for their own **free** events (a door list). For paid and donation events they get no names, and
  "going" counts of 1 to 4 are hidden. A host can still compare figures over time.
- Zero is shown as zero in organiser figures (002's convention), and 1 to 4 as blank.
- Anyone with database-owner or service-role access can read everything.
- Profiling, lawful basis, the opt-out default for aggregates and retention need **legal review** under Kenya's Data
  Protection Act, 2019; see [accounts_and_dashboards.md](accounts_and_dashboards.md), section 10. No compliance is
  claimed. Old activity is removed only when someone runs `purge_old_interactions(400)`.

## 13. How to evaluate and tune

Do not tune on the demo seed: its patterns were invented to exercise the code.

### Before changing anything
Write down the question, one primary measure, the period, the exclusions (host teams, test accounts), and what result
would change the decision. Treat everything else as exploratory. Report counts, effect sizes and 95% intervals, not
only percentages; correct for multiple comparisons (for example Holm). With a few dozen members, expect intervals too
wide to separate weight settings.

### Offline (once there is real history)
- **Split by time**, never at random: build profiles and counts using data before time T, predict RSVPs after T, and
  only among events that were listed at T. Co-attendance and trending must also be cut at T, or the future leaks in.
  The server cannot yet replay a past state exactly (events are edited in place and cancellations overwrite
  RSVPs), so start from snapshots taken going forward.
- Measures at k = 8, per section: recall and nDCG for section 1; for section 2, the share of later RSVPs that were in a
  category new to the member; across all: catalogue coverage, hosts shown, concentration of exposure across hosts
  (Gini), average pairwise dissimilarity within a list, share of members with a non-fallback section.
- Compare with simple baselines: soonest first, and banded popularity. Keep the extra complexity only if it beats them.
- Average per member, then bootstrap over members for intervals.
- Logged RSVPs were shaped by what the app showed, so offline results favour the current ranking.

### Online
| Measure | Numerator | Denominator |
|---|---|---|
| Opens per card shown | `interactions` kind `click`, source = the section | `feed_impression_daily.shown` |
| Saves and RSVPs after a recommendation | `rsvps.source` = the section | cards shown |
| Hides | kind `dismiss`, source = the section | cards shown |
| Turn-up (free events only) | attended | RSVPs from that source |
| Stretch success | section-2 RSVPs in a category new to that member | section-2 RSVPs |

The first three are **ratios, not true click-through rates**: clicks count at most once per member, event and day, while
cards shown count every impression the page reports (and the client can over-report). Guests are not logged. Saves
carry no source. The wiring must send the section as `source`.

```sql
-- Weekly opens per card shown, by section. Run in the SQL editor.
with s as (select date_trunc('week', day)::date wk, section, sum(shown) shown from public.feed_impression_daily group by 1,2),
     c as (select date_trunc('week', day)::date wk, source section, count(*) opens from public.interactions
           where kind = 'click' and source like 'feed\_%' group by 1,2)
select s.wk, s.section, s.shown, coalesce(c.opens,0) opens, round(coalesce(c.opens,0)::numeric / nullif(s.shown,0), 4) ratio
from s left join c using (wk, section) order by 1,2;
```

Do not publish member-level results, and apply the five-person rule to any cut you share. An A/B test would need a
stored, consented assignment of members to variants, which is **not built**; before/after comparisons are confounded by
season and by which events were on.

### Order of tuning
1. Filtering: log nothing extra; read user feedback on missing or wrong results and fix tags and phrases.
2. Data quality: honest tags matter more than any weight here.
3. Eligibility thresholds for section 2.
4. Weights, one group at a time.
5. Only with substantial history, test a learned model against this one. See the libraries noted in
   [components_and_apis.md](../../documentation_md/research/components_and_apis.md).

## 14. Organiser figures

`organiser_overview`, `organiser_event_stats`, `organiser_timeseries`, `organiser_discovery_sources` and
`organiser_audience`. Allowed: owner, a member with `can_view_analytics`, or an admin. No `organisers.md` existed when
this was written, so these follow 002's permissions and its 1-to-4 suppression.

Where the MVP draft asks for something not provided:
| MVP draft | Here |
|---|---|
| Ticket revenue per month | **None.** City Atlas takes no payments, so any figure would be invented |
| Age ranges | None. Age is not collected |
| Profile views per week | Not tracked. Only event views |
| Communities as a discovery source | Source value reserved; Communities is out of the MVP |
| Recent-activity list, waitlist per event | Not built here (002 has a waitlist count) |
| Engagement rate | Of people-event views, the share that led to a save or RSVP; hidden unless 5 viewers and 5 who acted |

## 15. Not built, and not measured
- A "People also attended" row on the event page, and a ranked feed of businesses.
- Swahili or Sheng search; synonyms; semantic search.
- Performance at scale: see the note in [connect_server.md](connect_server.md).
- Behaviour on a real Supabase project, and two bookings racing for the last place.
