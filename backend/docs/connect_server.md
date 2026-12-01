# Connecting City Atlas to a server

Written 1 December 2026. Related: [recommendations.md](recommendations.md) (filtering and ranking),
[accounts_and_dashboards.md](accounts_and_dashboards.md) (accounts, sign-in, admins, privacy),
[emails.md](emails.md) (automatic emails).

## 1. Where things stand

| Part | State |
|---|---|
| Database (migrations 001 to 004) | Written. 001 to 003 tested in PGlite (Postgres in WebAssembly) with a stand-in for Supabase. **Never run on a real Supabase project** |
| Adapter (`web_app/js/server/config.js`, `api.js`, `rank.js`) | Written. Syntax checked; demo mode, key checks, filter translation and ranking tested. **No request has ever reached a server** |
| The web app | **Not connected.** No page imports the adapter. Connecting it is development work (section 4) |

With `config.js` empty the app stays in demo mode: no server requests and no server library. (Maps, fonts and other
libraries still load from third parties, as before.)

## 2. What is needed before real people use it

The aim is a small, real launch with some members and organisers. Filling in `config.js` is **not** enough.

**Must have**
1. A Supabase project with migrations 001 to 004 (section 3).
2. **Your own email sending service for sign-in.** Supabase's built-in one sends only to your project team's
   addresses, was limited to 2 messages an hour when checked, and is
   [not meant for production](https://supabase.com/docs/guides/auth/auth-smtp). Without this, members cannot sign in.
3. The web app wired to the adapter (section 4), including organiser and admin screens. Until organisers can create
   events and an admin can verify them and review events through the app, there is nothing real to show.
4. A first administrator with multi-factor sign-in, and ideally a second.
5. **People to run it:** someone who verifies organisers, reviews events (review is on by default), decides reports
   and mood suggestions, on a stated timetable. Check ticket links and payment text carefully: that is where fraud
   would appear.
6. **Real supply:** enough verified organisers and approved upcoming events that filters lead somewhere. Pills with no
   results are hidden, so a thin catalogue looks sparse. Use real events with permission only.
7. A reviewed privacy notice and terms (the app's Terms page is a placeholder), a minimum age decision, and legal
   advice on Kenya's Data Protection Act, 2019, including registration with the ODPC and sending data outside Kenya.
   See [accounts_and_dashboards.md](accounts_and_dashboards.md), section 10. Nothing here claims compliance.
8. Honest wording: remove "demo" banners and "sample" figures **only** where the data is real; rewrite every "stays in
   this browser" and "nothing is sent" statement; remove `noindex` only when ready.
9. A map tile provider suited to real use (the web app README says the public OpenStreetMap server suits a light demo
   only).
10. Backups and a contact route. The free plan includes no backups (section 6).

**Can wait:** waitlist screens, organiser charts beyond the basics, Google sign-in, recommendation tuning (sections 1
and 2 of For You work from preferences from the first day; "where people are going" stays empty until 5 people are
going to something).

## 3. Setup in Supabase (the project owner does this)

These steps need your own accounts. Nobody has created any account, project or key for you. Use a **separate test
project** first. Menu names may differ from what you see.

1. Create an account at supabase.com and a project. Save the database password in a password manager. Do not put it in
   the project folder.
2. **Region.** The [region list](https://supabase.com/docs/guides/platform/regions) showed no African region when
   checked. Which region is closest in practice from Nairobi was not measured. The choice means personal data leaves
   Kenya: **get legal advice**.
3. In the SQL editor, run each file **once, in this order**, and stop at any error:
   1. `backend/supabase/migrations/001_core_accounts.sql`
   2. `backend/supabase/migrations/002_organisers.sql`
   3. `backend/supabase/migrations/003_discovery.sql`
   4. `backend/supabase/migrations/004_emails.sql` (then follow [emails.md](emails.md) to switch sending on)

   They are not written to be run twice. 003 creates the `pg_trgm` extension.
4. **Test project only:** optionally run `backend/supabase/seed_demo.sql` (invented data). It refuses to run if the
   database has non-demo events, but **never** run it on the real project: invented members would distort feeds.
5. Check: Table editor shows row level security on every table; the Security Advisor has been reviewed.
6. **Sign-in** (details in [accounts_and_dashboards.md](accounts_and_dashboards.md), section 7): keep "Confirm email"
   on; set up custom SMTP; set the Site URL and allow **only** your exact addresses as redirects; turn on bot
   protection for sign-up and sign-in codes; keep rate limits on. Add Google only if you want it.
7. Sign up yourself through the app (or Authentication > Users in the test project), copy your user id, then run
   `insert into public.admins (user_id) values ('<USER_UUID>');`. Turn on multi-factor sign-in for admins.
8. In the project's API settings copy the **project URL** and the **publishable** key (`sb_publishable_...`). Paste
   them into `web_app/js/server/config.js`.

   | Key | May it be in the website? |
   |---|---|
   | Publishable `sb_publishable_...`, or legacy `anon` | Yes. Row level security is what protects data |
   | Secret `sb_secret_...`, or legacy `service_role` | **Never.** It bypasses every rule. The adapter refuses it |

   Supabase's [API keys page](https://supabase.com/docs/guides/api/api-keys) said legacy keys are to be deprecated in
   early 2027, so use the publishable key. If a secret key is ever committed or shared, revoke it at once.
9. **Smoke test on the test project**, because none of this has been tested there:
   - signed out: search works; `rsvps`, `interactions` and `event_search` cannot be read;
   - two test members: neither sees the other's tickets, saves or activity;
   - an unapproved event, and an event whose ticket link just changed, do not appear in search or feeds;
   - **two browsers booking the last free place at the same moment: only one succeeds** (not testable in PGlite);
   - sign-in link returns to the app (the app uses `#/` routes; the adapter uses the PKCE flow);
   - `catalogue()` returns events with categories, moods and host name (this relies on the relationship name
     `events_organiser_id_fkey`);
   - Storage uploads and photo limits (see 002).
10. Schedule housekeeping (SQL editor or `pg_cron`), after the retention periods are approved:
    `select public.purge_old_interactions(400);`

## 4. Changes needed to wire the adapter in

No existing web file was edited for this. File contents below are as read on 1 December 2026 while other work was in
progress, so **check them again before editing**. Keep demo behaviour whenever `isConfigured()` is false.

### 4.1 Rules for the whole app
- Import only from `./server/api.js`. Calls are async and throw an `Error` with a readable message: show it in a
  toast, and show loading and error states.
- Server ids are UUIDs, so locally saved demo ids will not match. Start with a new `localStorage` key in server mode.
- **`e.going` is `null` from the server.** Never calculate places from it. Use `e.availability`
  (`open`, `few_left`, `full`, `ask_organiser`) and, if set, `e.going` after `withSocial` as "N+ going".
- Events have `ticketUrl` and `paymentDetails` already in the names `event.js` uses. Server events have no
  `highlights`, `popularity` or `image`; photos come from 002's `media` table (signed URLs), which the adapter does not
  load yet.
- Never pass the device's location to the server. `api.search` sorts "nearest" in the browser, so the wording in
  `near.js` and `explore.js` stays true.

### 4.2 File by file

| File | Change |
|---|---|
| `store.js` | Add `server: { events: null, social: {} }` (do not persist it). When configured, `allEvents(s)` returns `s.server.events` in place of `SAMPLE_EVENTS` plus `created`. Add `hydrate()`: `await api.syncTags()`, then `events = await api.catalogue()`, `social = await api.eventSocial(ids)`, and store `api.withSocial(events, social)`. If signed in, replace `saved`, `rsvps` and `prefs` with `api.mySaved()`, `api.myRsvps()`, `api.myPreferences()`. `getOrganizer` must read 002 `organisers` (columns `id, handle, name, kind, bio, city, links, status`; `select('*')` is refused) |
| `store.js` actions | `toggleSaved`: update the screen, then `api.saveEvent`/`unsaveEvent` if signed in, and undo on error. Guests keep saves on the device; after sign-in call `saveEvent` for each. `rsvp(id, guests, source)`: `const row = await api.rsvp(...)`, store `{ code: row.ticket_code, status, guests: row.guests }`; drop `ticketCode()` and local `notify` in server mode (the server writes notifications; read 001 `notifications`). `cancelRsvp`: `await api.cancelRsvp(id)` |
| `app.js` | Call `hydrate()` at start and from `api.onAuthChange`. Show loading and "could not reach City Atlas" states. Replace the demo banner only in server mode |
| `ui.js` | `HeartButton`: keep calling `toggleSaved`. `EventCard` links should carry where they were seen, for example `#/event/<id>?from=search`; on click call `api.logInteraction(id, 'click', from)` |
| `pages/foryou.js` | When configured, replace the direct `recommend()` call with state filled by an effect: `api.forYou(filters)` (refresh when filters, saves, RSVPs or preferences change; ignore late replies). It returns the same `{ hasTaste, forYou, nudge, going }` plus `fallback`, `events` and `source`. Build `byId` from `events`. **Render `fallback.*` under a neutral heading such as "Coming up"**, with each row's own reason, never as "Suggested for you" or "Where people are going". For "going": remove the "Sample data" badge and text, show the server's `reason` (it may be about the host's turnout, with `going` null). Pass `from=feed_attended`, `feed_stretch` or `feed_others` on links. After rendering call `api.recordImpressions(section, count)` once per load. "Hide": `api.logInteraction(id, 'dismiss', section)`; undo: `api.restoreHidden(id)`; "Show hidden again": `api.restoreHidden()`. TastePicker and preference toggles: `api.savePreferences(...)`. Update "How these are picked" (see recommendations.md) and delete "your activity stays in this browser". The server returns up to 10 per section |
| `pages/foryou.js`, demo mode | `recommend.js` can stay. To use the same ranking as the server, call `api.forYou(filters, input)` where `input` is the argument of `rankForYou` with `events: fit`. History kinds must be `attended, went, going, saved` (`recommend.js` uses `booked` for `went`). Label any sample `social` figures as sample |
| `pages/explore.js` | Smallest step: keep `applyFilters` on the loaded catalogue (instant, and tested to match the server for the cases in the tests). Call `api.search(filters, { origin })` when the search box has words (stemming, typo tolerance) or the sort is "popular" (server trending; do not sort by `going`). **Move to `api.search` and `api.filterOptions` before the catalogue nears `catalogue()`'s 500 limit** or your project's maximum rows per request. Debounce typing (about 300 ms) |
| `filterbar.js` | No change while counts are local. Server counts: `api.filterOptions(filters)` gives `ifAdded` (pills), `facet` (refine panel) and `offered` per tag |
| `taxonomy.js` | No change. `api.syncTags()` adds approved moods in memory. If the file changes, update the database tags too (recommendations.md, section 2) |
| `pages/event.js` | On open: `api.logInteraction(id, 'view', route.query.from)`. On share: kind `share`. Replace the places calculation and "(sample figure)" with `availability`. `markGoing` becomes `api.rsvp(id, 1, from)` (no code comes back) and `notGoing` becomes `api.cancelRsvp`. Handle "event is full" and "not available". Invite links: `#/event/<id>?code=<code>`, load with `api.inviteEvent`, book with `api.rsvp(id, guests, 'link', code)`; keep the code out of logs |
| `ticket.js`, `pages/myevents.js` | Show a QR only when the stored RSVP has a `code`. A free event's code is `CA-` plus 16 characters. Remove "Demo ticket" text in server mode. My Events must still show past and held events: fetch them with `api.eventsById(Object.keys(rsvps))`, since the catalogue holds only upcoming ones. While a changed payment link is in review, that event is hidden from holders: show "being checked by our team" |
| `pages/account.js` | Real sign-in with `api.sendSignInLink` (see accounts doc); preferences through `api.savePreferences`, including "personalised feed" and "count me in anonymous totals"; "Clear my activity" with `api.clearMyActivity()`. Rewrite the Privacy and Terms pages |
| `pages/organizer-*.js` | Guest list `api.guestList(eventId)` and door check `api.checkIn(eventId, code)` (free events only). Figures: `api.organiserOverview`, `organiserEventStats`, `organiserTimeseries`, `organiserSources`, `organiserAudience`. **`null` means "fewer than 5", not zero**; show it that way. There is no revenue, age or profile-view figure. Map these onto the dataset shape in `organizer-metrics.js`. Creating, publishing, media, claims and mood suggestions use 002's functions, which this adapter does not wrap |
| `pages/admin.js` | Uses 001 and 002 admin functions, which this adapter does not wrap |
| `index.html` | Add a Content-Security-Policy allowing your Supabase address and the pinned library host, and test it |

### 4.3 The server library
`config.js` pins `@supabase/supabase-js` **2.120.0** (MIT) from jsDelivr; on 1 December 2026 it was the current npm
release and its sub-packages were pinned to the same version. It is loaded only when configured, and the adapter was
never run with it. A version pin is not an integrity check: for stronger protection, host a reviewed copy of the
library with the site. Update the pin deliberately.

## 5. Running the tests

```bash
# once, in a folder OUTSIDE the project (the project folder syncs to a cloud drive)
npm install @electric-sql/pglite@0.6.1
# then
PGLITE_DIR=/that/folder node backend/tests/discovery.test.mjs   # 001+002+003, seed, parity with filters.js, taxonomy.js, rank.js
node backend/tests/rank.test.mjs                                # no database or network
```
Other suites: `accounts_rls`, `accounts_chain`, `organisers_rls`, `organisers_frontend`, `emails`.
`discovery.test.mjs` runs the SQL as the `anon` and `authenticated` roles with a stand-in `auth` schema. It does
**not** cover PostgREST, real Supabase Auth or Storage, or two requests at once.

### Speed (rough)
One laptop, PGlite, invented load: 1,000 members, up to about 5,000 RSVPs and 10,000 views, 3 runs each, median.

| Query | 300 events | 1,000 events |
|---|---|---|
| search, no filter | 71 ms | 130 ms |
| search, words and tags | 13 ms | 31 ms |
| filter_options | 443 ms | 1,021 ms |
| for_you_feed(8) | 635 ms | 1,132 ms |

PGlite is not a Postgres server and the free plan uses shared hardware, so treat these only as a sign of what to
watch. Measure on the test project. If slow: cache `filter_options` for a few seconds in the browser or keep counts
local, then precompute event tags and trending on a schedule.

## 6. Free-plan limits and cost

From the [official pricing page](https://supabase.com/pricing), read 1 December 2026. **Check it again before relying
on it.**

| Free plan | Limit |
|---|---|
| Projects | 2 active |
| Database | 500 MB (shared CPU, 500 MB RAM) |
| File storage | 1 GB |
| Egress | 5 GB, plus 5 GB cached |
| Monthly active users | 50,000 |
| Edge Function calls | 500,000 |
| Realtime | 200 peak connections; 2 million messages |
| Logs | 1 day |
| Backups | **Not included** |
| Inactivity | **Paused after 1 week of inactivity** |

The Pro plan was listed from US$25 a month, with, among other things, 8 GB disk per project, 100 GB file storage,
250 GB egress and daily backups kept 7 days. The
[pausing guide](https://supabase.com/docs/guides/platform/free-project-pausing) said a paused project can be restored
for up to one year; an older Supabase changelog gave 90 days, so do not depend on it. Photos will probably reach the
storage and egress limits first (an estimate, not measured). **For real members, budget for a paid plan**, mainly for
backups and no pausing. Email, domain and map tiles may cost extra; see [emails.md](emails.md).

## 7. Hosting alternatives

The website can stay on GitHub Pages whichever server you choose. Only Supabase has been designed for; prices and
limits of the others were **not** checked.

| Option | What it means for this code |
|---|---|
| Supabase hosted (recommended) | Runs as written |
| [Self-hosted Supabase](https://supabase.com/docs/guides/self-hosting) | The same SQL and adapter should apply (not tested). You take on servers, security updates, database upkeep, uptime, monitoring and backups; the guide lists managed backups and point-in-time recovery among features not offered. Allows choosing where data lives. Only with someone who can operate it |
| Other managed Postgres plus a separate sign-in service | Tables and most SQL could move, but `auth.uid()`, the `anon`/`authenticated` roles, Storage policies and the API the adapter calls must be replaced. Substantial work |
| Firebase, PocketBase, Appwrite | A rewrite of the database layer. See the notes in [components_and_apis.md](../../documentation_md/research/components_and_apis.md), section 9 |

Leaving later: the data is ordinary Postgres and can be exported. Sign-in accounts need separate care.
