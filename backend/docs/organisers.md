# Organisers: flows, permissions and dashboard figures

Covers `backend/supabase/migrations/002_organisers.sql` and the organiser pages in `web_app/js/pages/organizer*.js`.
No Supabase project exists. Nothing here has run against real Supabase.

## 1. One login, two roles

A member keeps their `profiles` row and can also own **one** organiser (`organisers.owner_id`). The organiser can be an
`individual` or an `organisation`. Dropping the index `organisers_one_per_owner` allows several later.

`owner_id` cannot be read through the API, so a public business page cannot be linked back to a member account.
Because of this, `select=*` on `organisers` is refused: name the columns, and use `my_organisers()` to find your own.

## 2. Flows

| Flow | Steps | Enforced by |
|---|---|---|
| Become an organiser | `apply_as_organiser(handle, name, kind, statement, ...)` creates a `pending` organiser. The statement is private (`organiser_applications`). | function only; there is no insert policy |
| Verification | Admin calls `admin_set_organiser_status`. Allowed: pending to approved or rejected; rejected to approved; approved to suspended; suspended to approved. Rejecting or suspending needs a reason. | function; records moderation and audit; notifies the owner |
| Re-apply | `resubmit_organiser_application` (rejected only; the handle stays) | function |
| Create an event | Insert a `draft`, then `set_event_tags(event, categories, moods, audiences)` | RLS; a new event must be a draft |
| Publish | `publish_event`. The organiser must be approved and the owner account active, the event complete and in the future. | trigger, for **every** writer including server jobs |
| Review | A published event is `pending_review` until `admin_review_event` sets `approved` or `changes_requested` | trigger and function |
| Fix and resend | After `changes_requested`, edit, then `resubmit_event` | function |
| Cancel | `cancel_event(event, reason)`. Final. | trigger |
| Take down | `admin_cancel_event` | function |
| Invite-only | A code is made at publish (`event_access`, team only). `get_invite_event(id, code)` opens it; `rotate_invite_code` replaces it. | review gate applies too |
| Team | Owner inserts an `invited` member with permission flags; only that person can set `active`; either side can remove the row | RLS and guard trigger |
| Photos | Upload to bucket `organiser-media` at `<organiser_id>/<file>`, then insert a `media` row | RLS, constraints, limit trigger |
| Place claim | `claim_place`, then `admin_decide_place_claim` (approved, rejected, or later revoked) | one approved owner per place; 3 waiting claims at most |
| New mood | `suggest_mood`, then `admin_decide_mood_suggestion` (approved needs a cluster; declined needs a reason) | 5 waiting at most |
| Follow | Insert or delete your own `follows` row | RLS; verified organisers only; not your own |
| Waitlist (hook) | Join your own `event_waitlist` row for a listed **free** event with `waitlist_enabled`; 003 calls `waitlist_offer_next` | RLS; the server hook is not callable from the browser |

### Event states

`status` is `draft`, `live` or `cancelled`. The only moves are **draft to live** and **live to cancelled**.

- Only drafts can be deleted. A published event is cancelled, so the record survives.
- A live event must stay complete. An event with no `ends_at` is over 3 hours after it starts (as in 003). A finished or
  cancelled event cannot be edited by its team. Recap photos can still be added to a finished event.
- While an organiser is not approved, a published event can only be cancelled. Drafts stay editable.
- Suspension (of the organiser or the owner's account) hides the page, events and photos from the public. It also removes trust.

**Required to publish:** title, "why go" line, start time, neighbourhood, capacity, ticket type, a price if paid,
at least one category and one mood. A paid event also needs `ticket_url` or `payment_details`.
Venue name, long description and photo are optional. The MVP lists neighbourhood only for location.
Requiring a category and a mood is our choice, because filtering depends on them.

**Group-only** events can be saved but not published: there is no group to show them to until Communities exists.

### Review status

`review_status` is meaningful once an event is published: `pending_review`, `approved`, `changes_requested`.
**Only `approved` events are public** (lists, event page, tags, photos, invite link, waitlist).

- Review is on by default. `admin_set_organiser_trusted` (admin only) lets an organiser skip it.
- On an approved event, changing `ticket_url` or `payment_details` returns it to `pending_review`, unless the organiser is
  trusted. The change is written to the audit log.
- An admin can move an approved event to `changes_requested`, for example after a report.
- Approval needs the `revision` the admin was looking at. If the event row changed since, approval is refused.
- The reviewer's note is private to the team (`event_reviews`).

**Gaps to decide.** Changes to the title, description, date, venue, price, tags or photos do **not** trigger a new review,
so an approved listing could be turned into something else. `revision` does not cover tags or photos.

### Ticket links and payment details

City Atlas takes no payments. `ticket_url` must be http or https with a real host name; `user@host` forms and non-ASCII
host names are refused. `payment_details` is plain text, 500 characters at most. The database refuses card numbers
(13 to 19 digits passing the Luhn check) and text that looks like a PIN, security code or password.

This is a safety net, not fraud detection. Review, reports (`submit_report`, including `scam_or_fraud`), the audit trail
and `admin_cancel_event` are the real controls. Pages that show these fields must say that the person is leaving
City Atlas or paying the organiser directly, and must show the text as plain text.

## 3. Permissions

| Action | Visitor | Member | Team: events flag | Team: analytics flag | Owner | Admin |
|---|---|---|---|---|---|---|
| See verified organisers, approved public events and their photos | yes | yes | yes | yes | yes | yes |
| See drafts and unapproved events of an organiser | no | no | yes | yes | yes | yes |
| Create, edit, publish, cancel events; event photos; mood suggestions | no | no | yes | no | yes | takedown only |
| Dashboard and audience figures | no | no | no | yes | yes | yes |
| Profile, cover, gallery, team, place claims | no | no | no | no | yes | no |
| Read the application statement | no | no | no | no | yes | yes |
| Verify, trust, review events, decide claims and moods, hide photos | no | no | no | no | no | yes, never on their own organiser, events or claims |
| See who follows | no | own follows | no | no | no | no |

`can_manage_groups` is stored for Communities (out of the MVP). A suspended account can read but not write.
Guest names for the door list come from 003 (`event_guest_list`): free events only, events flag or owner, not admins.

**Own-organiser limit.** An admin cannot verify, trust or review their own organiser, so a second admin is needed for that.

### Photos and storage

Private bucket; JPEG, PNG or WebP; 5 MB a file. One avatar, one cover, 12 gallery photos, 6 per event, 200 files per
organiser. A file is publicly readable only while a visible `media` row allows it, so the client uses signed URLs.
Files are never overwritten. Deleting a `media` row queues the path on 001's `private.storage_cleanup`.
**Not tested:** the real Storage API (which enforces size and type), signed URLs, and removal of the files themselves.
The upload client must strip photo metadata, which can hold location.

### Places

Column names follow `database/schema.sql`; a test loads `database/places.json` into the table. `id` is a uuid, because
001's reports need uuids, and schema.sql's text id goes in `slug`. Lookup tables are not created. `place_contacts` is
private and deliberately left out. Admins and server imports write places.

## 4. Dashboard and audience figures

The discovery migration (003) owns RSVPs, interactions and analytics SQL. Every analytics function there calls
`can_view_organiser_analytics()`.

**Shared rules.** "Last N days" is `(now - N days, now]`; the previous period is the N days before. Members who switched off
`include_in_aggregates`, and suspended members, are left out of browsing and behaviour figures. Counts of 1 to 4 come back
as `null` and show as "Under 5"; 0 and 5 or more show as they are. A change is `round((current - previous) / previous x 100)`.
With `previous = 0` the page says "Up from 0" (no percentage). If either side is withheld there is no comparison.
Rates are compared in percentage points.

| Figure | Exact definition | Source tables | In 003 today |
|---|---|---|---|
| RSVPs, 30 days | Rows with status going or attended, `created_at` in the window, on this organiser's **free** events. Exact. Re-booking after a cancel resets `created_at`. | rsvps, events | `organiser_overview.rsvps` (and `places` = sum of guests) |
| "I'm going", paid and donation, 30 days | Distinct contributing members with a going or attended row created in the window on non-free events. 1 to 4 withheld. Not a sale. | rsvps, events | `going_to_paid_or_donation` |
| Engagement rate, 30 days | Of (member, event) pairs with a `view` in the window, the share with a save, or a non-cancelled RSVP, for that event (at any time). One decimal. Null unless at least 5 distinct viewers and 5 distinct members who acted. If `viewers = 0`, the client shows 0%. | interactions, saved_events, rsvps | `engagement_rate_pct`, `viewers` |
| Profile views, 7 days | Distinct (member, day in Africa/Nairobi) views of the organiser's public page, team excluded | **missing** | **not available**, see below |
| Ticket revenue | **Not shown.** The app takes no payments, so any figure would be invented. | none | deliberately absent |
| Activity graph, weekly | 8 weeks starting Monday, Africa/Nairobi, current week partial. RSVPs: free events, exact. Viewers and savers: distinct per week, 1 to 4 withheld. | rsvps, interactions, saved_events | `organiser_timeseries` |
| Activity graph, monthly | As weekly, by calendar month, 6 months | same | **missing** |
| Upcoming events | `status = 'live'` and `coalesce(ends_at, starts_at + 3h) > now`, soonest first, with review status and visibility. Free: RSVPs, places and fill % (= places / capacity). Paid and donation: "I'm going" count only. | events, rsvps | `organiser_event_stats` |
| Waitlist | Rows with status `waiting` on a free event, opted-out and suspended left out, 1 to 4 withheld | event_waitlist | 002 `event_waitlist_count` |
| Recent activity | Grouped by event and kind, last 7 days, no names: new free RSVPs (exact), "I'm going" (5+), saves (5+), waitlist (5+), review decisions. Invite requests and community activity: out of MVP. | rsvps, saved_events, event_waitlist, event_reviews | **missing** |
| Total followers | Active, not opted-out members following now. 1 to 4 withheld. | follows | 002 `organiser_follower_count` (see below) |
| Followers 30 days ago, and growth | Followers now whose `created_at` is at or before the cut. Growth = new follows in 30 days still following, against the 30 days before. Unfollows delete the row, so past figures are net of them. | follows | `followers_at_end` per period |
| Return attendee rate, 90 days | Contributing members with a going or attended row on this organiser's events that started in the window and have ended: share with 2 or more. Both groups need 5 or more. `going` counts, so this is not proof of attendance, and paid "I'm going" is included. If there are no attendees the client shows 0%. | rsvps, events | `organiser_audience.return_rate_pct`; previous period **missing** |
| Repeat attendees (count) | The "2 or more" group above, 1 to 4 withheld | rsvps | **missing** |
| When people RSVP | RSVP rows by weekday of `created_at`, 90 days, each day withheld at 1 to 4 | rsvps | **missing** |
| Discovery sources, 30 days | Distinct members who viewed or clicked, by source (all `feed_*` count as feed). Only groups of 5 or more. | interactions | `organiser_discovery_sources` |
| Age ranges | **Not collected.** The MVP lists them; collecting age needs an owner decision and a privacy review. | none | deliberately absent |
| Event page: views, saves, shares | Distinct contributing members, 1 to 4 withheld | interactions, saved_events | `organiser_event_stats` |

### What 003 still needs to add

1. **Profile views:** `organiser_profile_views(user_id, organiser_id, day, source)`, unique per member, organiser and day;
   `log_profile_view(organiser, source)` that ignores the team and unapproved organisers; a `profile_viewers` figure for
   7 days against the 7 before, with the 1-to-4 rule; the same opt-out, clear-my-activity and purge handling as interactions.
   Signed-out visitors are not counted.
2. **Follower figures:** `organiser_overview.followers_at_end` and `organiser_audience.followers` leave out opted-out
   members but return 1 to 4 exactly. Pass both through `suppress_small_count()`.
3. **Monthly series:** a unit argument on `organiser_timeseries`. Do not add up weekly values in the browser: withheld
   weeks are lost and people are counted twice.
4. **`organiser_recent_activity(organiser, days)`** returning `(kind, event_id, count, latest_day)`. Return a day, not a time.
5. **Audience:** previous period for the return rate, the repeat count, and RSVPs by weekday.

**Privacy risk to review:** free-event RSVP totals are exact, and the organiser also has the door list. Watching a total
change could show when one person responded. LEGAL REVIEW.

## 5. The demo

The demo has no server, so these rules are copied into `organizer-core.js` and tested against the same cases.
They are not security: anyone can edit browser storage.

- **Review is simulated on `#/admin`** (the accounts agent's `admin.js`): "Organiser checks" verifies and trusts, "Event
  review" approves or asks for changes, "Mood suggestions" approves or declines. Place claims appear under that dashboard.
  A published demo event is stored as `status: 'live'` with `reviewStatus`; trust is `organizer.trusted`.
- **Sample data** is a switch. It is built in memory, never saved or published, and every figure is labelled. With it off,
  figures come only from this browser, so views, saves and followers are zero.
- Demo figures differ from the SQL in small ways: engagement adds up daily pairs instead of counting each pair once per
  window; "I'm going" counts rows; days use the device's time zone.
- **Gating on shared pages depends on files outside the organiser pages.** `store.js` `publicEvents()` must also require
  `!e.reviewStatus || e.reviewStatus === 'approved'`, and `event.js` should treat other review states as not bookable.
  Until then an unreviewed demo event can appear on Explore.
- `admin.js` keeps the trust mark through a suspension. The database removes it.
- Demo photos are redrawn smaller (cover 240 KB, gallery 160 KB, event 180 KB, picture 50 KB), up to 8 gallery photos.
- A newly approved mood appears in the organiser form but not in the demo's Explore filters. In the database, 003 adds a
  filter tag for it.
- Team invitations and invite-link access control need real accounts and are not simulated.

## 6. Where this departs from the MVP draft

| MVP draft | Now | Why |
|---|---|---|
| Ticket revenue; ticket status as sales % | No revenue; fill % for free events only | Latest owner decision: no payments or checkout |
| Payment methods, billing, subscription | Text only: none exist | Payments out of MVP |
| Age ranges | Not collected | Data minimisation |
| Invite requests, community activity, group posting | Hooks only | Communities out of MVP |
| Organiser interface out of scope (user-type table) | Built | The scope list and the latest brief include it |
| Publish immediately | Publish, then review | Latest owner decision |
| AI rewriting of organiser text | Optional writing tips from the voice guide | No AI service in this version |

The mockups also show reviews and "Top rated" badges. Ratings are out of the MVP.

## 7. Items for legal review (Kenya Data Protection Act, 2019)

Application statements and decision reasons; what proof a place claim needs and how long it is kept; payment text that may
name a phone number, and whether old versions should be kept for fraud checks; photos of identifiable people; guest lists
and their export; showing a true zero in grouped figures; exact free-event totals; retention for organiser, audit and
claim records. Nothing here claims compliance.

## 8. Other limits

- Deleting an owner's account (001) removes their organiser and events, including live ones with RSVPs, without
  cancelling them or telling anyone. Recommended: cancel live events first.
- A verified organiser can rename. It is logged (`organiser.renamed`) but does not reset verification.
- Place claims can be filed by pending organisers but approved only for verified ones.

## 9. Tests

```bash
# PGlite must be installed outside the project folder
PGLITE_DIR=/folder/with/node_modules node backend/tests/organisers_rls.test.mjs
node backend/tests/organisers_frontend.test.mjs
```

`organisers_rls.test.mjs` runs 001 and 002 on `accounts_supabase_stub.sql`. With 003 and 004 also loaded, one check
differs by design: it lists the functions visitors may run under 002 alone, and 003 adds search and feed functions.
PGlite is a single connection, so races (publish against suspend, parallel uploads, parallel claims) are protected by
locks that no test exercises.

## Re-review after edits (updated 1 December 2026)
For an untrusted organiser, an approved live event returns to review when its title, hook, description, start time, venue, neighbourhood, price type, price, ticket link or payment details change (the app also treats a new picture this way). This replaces any earlier statement that only ticket and payment edits do so. **Still not covered in the database:** changes to categories, moods, audiences and gallery media.
