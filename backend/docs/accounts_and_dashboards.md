# Accounts, roles and dashboards

Back-end design for City Atlas accounts. Written 1 December 2026, and updated the same day for the "Owner
decisions" in [CONTRACT.md](../CONTRACT.md): event review, trusted organisers, mood suggestions, external ticket
links and payment details. Automatic emails (`004_emails.sql`) are another session's work and are not described here.

| Item | File |
|---|---|
| Schema, security rules, functions | [001_core_accounts.sql](../supabase/migrations/001_core_accounts.sql) |
| Organisers, places, events, media | [organisers.md](organisers.md) (organiser agent) and [002_organisers.sql](../supabase/migrations/002_organisers.sql) |
| RSVPs, saves, feeds, analytics | [recommendations.md](recommendations.md) (discovery agent) and [003_discovery.sql](../supabase/migrations/003_discovery.sql) |
| Admin dashboard front end (demo) | [admin.js](../../web_app/js/pages/admin.js) |
| Tests | [accounts_rls.test.mjs](../tests/accounts_rls.test.mjs), [accounts_chain.test.mjs](../tests/accounts_chain.test.mjs) |

The organiser and discovery documents are written by other agents; check that those links resolve.

**Status.** No Supabase project exists. Everything was tested in PGlite against a stand-in for Supabase's `auth` and
`storage` schemas. Nothing here is a statement of legal compliance.

---

## 1. The account model

One person has **one login**. Roles add to it; they do not replace it.

```
auth.users (Supabase Auth: credentials, email, sessions)
   1 | 1
profiles  ---- member_preferences        every account is a member
   |  \------- admins                    optional, granted by hand
   |  \------- organisers (002)          optional: individual or organisation, one per owner in the MVP
   |  \------- organiser_members (002)   optional: helps on someone else's organiser page
   \--- notifications, reports (as reporter)
```

- A **business** is an organiser of kind `organisation`. It has public pages (profile, photos, events) and may claim
  a place. The person who owns it signs in with their own account and stays a member.
- An **individual** can become an organiser too (`kind = 'individual'`).
- **Suspension** is a property of the account (`profiles.status`). **Organiser verification** is a separate property
  of the organiser page (`organisers.status`). Suspending an organiser page does not stop its owner using the app
  as a member. Suspending the account stops both.

### Sign-up
Supabase Auth creates the `auth.users` row. A trigger then creates the profile and default preferences.

- Only a display name is read from sign-up details, because the person signing up can write anything there. Role,
  status and visibility always take the defaults.
- From a social sign-in, only the first word of the name is kept. The picture is not copied. A name that looks like an
  email address becomes "New member".
- Client sign-up should pass `display_name`, then ask for it again if the profile says "New member".

### Where the MVP draft contradicts the brief or the contract
| MVP draft says | Brief or contract says | What was built |
|---|---|---|
| Organiser interface is separate and out of scope for v1; elsewhere it is in scope | Organisers are in the brief | Built into the same account |
| No administrator among the user types | Administrators are a user type | Admin role added |
| "Account details: name, email, password" | We never store passwords | Auth holds credentials; passwordless recommended (section 7) |
| Privacy switch makes the profile visible in events and groups; the demo has it **on** | Attendance is private by default | `profile_visible` is **off** by default. The demo's `store.js` still defaults it to on |
| Account mood list (Chill socials, Date vibes, Hidden gems and others) | Match `web_app/js/data.js` | The `data.js` moods, categories and zones |
| Guests cannot save; elsewhere saving works without login | Not settled | Guests save on the device only; no guest rows in the database |
| Premium tier, payment methods, communities, push notifications | Out of MVP | No tables. `group` visibility and `can_manage_groups` are hooks in 002 |
| Booking panel, ticket checkout, M-Pesa, stored cards, billing | No payment links or checkout from City Atlas | Organisers give an external `ticket_url` or `payment_details`; admins check and moderate them. QR tickets only for free events the app manages |
| Organisers publish directly | Events are reviewed before they are public | `review_status` queue (002); admins may mark trusted organisers |

---

## 2. Roles and permissions

- **Guest**: not signed in (database role `anon`).
- **Member**: signed in, `status = 'active'`.
- **Organiser**: a member who owns an organiser page. Publishing needs `organisers.status = 'approved'`.
- **Team member**: a member who accepted an invitation to help on a page. Permissions are per flag (002).
- **Admin**: an active account listed in `admins`.
- **Suspended**: any account with `status = 'suspended'`. A suspended admin has no admin powers.

Yes = allowed. Own = only their own rows. No = refused by the database. 002 and 003 rows are summaries; their files
are authoritative.

| Action | Guest | Member | Organiser | Admin | Suspended |
|---|---|---|---|---|---|
| Browse approved public events and verified organiser pages (002) | Yes | Yes | Yes | Yes | Yes |
| See an event waiting for review or with changes requested | No | No. Exception (003): a free event with no link or payment text stays visible to members marked "going" | Own | Yes | Same as member or organiser reads |
| Suggest a new mood (002) | No | No | Own pages, 5 waiting at most | Own pages | No |
| Review events, mark organisers trusted, decide mood suggestions | No | No | No | Yes, not on their own pages | No |
| Read a profile row | No | Own | Own | All | Own |
| See another member's name, city, bio, picture | No | One id at a time, only if they opted in | Same | Yes | Same as member |
| List all members | No | No | No | Yes | No |
| Read email or phone of others | No | No | No | No (not in the app; the project owner can see them in the Supabase console) | No |
| Edit own profile and picture | No | Own | Own | Own | No |
| Read and edit preferences | No | Own | Own | Own only | Read only |
| Read notifications / mark read / delete | No | Own | Own | Own only | Read only |
| RSVP, save, follow, log activity (003, 002) | No | Own | Own | Own | No new ones |
| Remove own saves and view history (003) | No | Own | Own | Own | Yes (see section 11) |
| Apply as organiser; manage own page and events (002) | No | Apply | Own | Own | No |
| Publish events | No | No | If approved | If they own an approved page | No |
| See other people's attendance | No | No | Guest list of own events (003) | Per 003 | No |
| File a report, including "suspected scam" | No | Yes, 10 a day | Yes | Yes | No |
| See reports | No | Own, without admin fields | Own only (never reports about them) | All | Own |
| Decide reports, warn, suspend, verify | No | No | No | Yes, with limits below | No |
| Read moderation history and audit log | No | No | No | Yes | No |
| Edit or delete history | No | No | No | No | No |
| Make someone an admin | No | No | No | No (SQL editor only) | No |
| Download own data | No | Yes | Yes | Yes | Yes |
| Delete own account | No | Yes | Yes | Only after the admin role is removed | Yes |

Limits on admins: they cannot change their own status, suspend another admin, decide a report about their own
profile, or (002) decide on their own organiser page or place claim.

**How it is enforced.** Row Level Security (RLS) on every table, with no access unless a policy grants it. Supabase
grants all privileges on new public tables and functions by default, so the migration revokes them and grants back
only what is needed. Members can update only named columns. A trigger separately blocks changes to `status`, `id` and
`created_at`. Writes to reports, moderation history and the audit log go through functions that check the caller. The
web page is never the thing that protects data.

---

## 3. What the client calls

| Need | Call |
|---|---|
| Own profile | `from('profiles').select().eq('id', uid).single()`, then `update(...)` |
| Preferences | `from('member_preferences').update(...).eq('user_id', uid)`. Use **update**, not upsert |
| Someone else's profile | `rpc('public_profile', { p_id })` (zero rows if hidden or suspended) |
| Notifications | select; `update({ read_at })`; delete |
| Report | `rpc('submit_report', { p_target_type, p_target_id, p_reason, p_details })`. Reasons: `suspected_scam`, `spam`, `harassment`, `hate`, `unsafe`, `sexual_content`, `impersonation`, `wrong_info`, `intellectual_property`, `privacy`, `other` |
| My reports | `rpc('my_reports')` |
| Download my data | `rpc('export_my_data')`, saved by the browser as a JSON file |
| Delete my account | confirm; remove files in `avatars/<uid>/` with the Storage API; `rpc('delete_my_account', { p_confirm: 'DELETE' })`; sign out |
| Avatar | upload to `avatars/<uid>/<random>.webp`; store that **path** in `avatar_url`; show with a signed URL |

`avatar_url` holds a file path, not a web address, despite its name. This stops anyone setting it to an outside
address that records viewers. The bucket is private: others can load only the current picture of a visible, active
member. A signed URL keeps working until it expires, so keep lifetimes short. Before upload the client must resize
the picture and strip photo metadata, which can include location.

When `profiles.status` is `suspended`, show a banner with the reason (from the latest moderation notification) and
disable write controls. Some blocked updates return **zero rows and no error**, so check the row count.

---

## 4. Member dashboard

The member's home is the feed. "My Events" and "Account" are their private side.

### Wireframe: For You (main feed)
```
+------------------------------------------------------------------+
| City Atlas                                   [bell 2]  [account]  |
+------------------------------------------------------------------+
| (suspended banner, only if suspended)                             |
| Tuesday evening                                                   |
| (Tonight)(Chill)(Live music)(Food & drinks)(Free)  [refine icon]  |
|   quick pills chosen by day and time; same bar on Explore         |
+------------------------------------------------------------------+
| PICKED FOR YOU            event cards ->   why: "Because you ..."  |
| SOMETHING DIFFERENT       event cards ->   (if open_to_new)        |
| WHERE PEOPLE ARE GOING    event cards ->   (grouped figures only)  |
+------------------------------------------------------------------+
| PLACES AND HOSTS TO KNOW  organiser cards -> [Follow]              |
| FROM HOSTS YOU FOLLOW     event cards ->                           |
+------------------------------------------------------------------+
| For You | Explore | My Events                                     |
+------------------------------------------------------------------+
```

### Wireframe: My Events and Account
```
REFINE (sheet, For You and Explore)
 Day | Date | Time of day
 Filter map by cluster: Turn it up | Take it slow | Good company |
                        Eat, drink, linger | See, make, learn | Something new
 Who is coming (and needs) | Price | Area          [Clear all] [See X events]

MY EVENTS                              ACCOUNT
[month calendar: booked, saved]        (avatar) Name, city     [Edit]
Booked      card [Ticket QR] [Cancel]  Bio
Saved       card [heart]               [Moods and interests]
Waitlist    row  [Leave]               [Notifications (n unread)]
Past        row                        [Privacy and your data]
                                       [My reports]
                                       [Organiser tools / Become an organiser]
                                       [Admin]  (admins only)
                                       [Sign out]
```

### Widgets
| Widget | Reads | Actions | Empty state |
|---|---|---|---|
| Header and unread count | `profiles` (own); `notifications` where `read_at is null` | Open notifications, account | No count shown |
| Quick pills and refine | `web_app/js/taxonomy.js` (`quickPills`, `offeredMap`, `matchTags`); new moods from `mood_library` (002) and 003's filter tables | Filter the page. Choices are not saved to the account | Pills with no matches are not offered. No results: "Nothing matches yet." [Clear all] |
| Event page: money and safety | `events.ticket_url`, `payment_details` | Open the link after a "You are leaving City Atlas" notice naming the site; payment text labelled "Paid to the organiser directly"; [Report suspected scam] (`submit_report`, reason `suspected_scam`). Paid and donation events offer "I'm going", not a ticket | Both empty: show nothing about payment |
| Feed rows | `for_you_feed()` (003); `event_social()` for grouped bands | Open, save, dismiss, share | "Pick a few moods and we will start from there." [Choose moods]. With no events at all: "Nothing new yet. Try Explore." |
| Places and hosts | approved `organisers` (002), `organiser_follower_count()` | Follow, open page, report | "Verified hosts will appear here." |
| From hosts you follow | own `follows` joined to listed `events` | Open, save, unfollow | "Follow a host to see their next events here." |
| Calendar and Booked | own `rsvps`, `events` | Show ticket (free, app-managed events only), cancel, calendar file | "No plans yet." [Browse events] |
| Saved | own `saved_events` | Remove, RSVP | "Tap the heart on anything that catches your eye." |
| Waitlist | own `event_waitlist` | Leave | Row hidden |
| Notifications | own `notifications` | Mark read, delete, follow in-app link | "All caught up." |
| Preferences | own `member_preferences` | Moods, categories, zones, free only, open to new | Defaults, nothing selected |
| Privacy and data | `profiles.profile_visible`; `personalised_feed`, `targeted_promotions`, `include_in_aggregates` | Toggle, download, clear view history (`clear_my_activity()`), delete account | Not applicable |
| My reports | `my_reports()` | None | "You have not reported anything." |

**Gap to close.** The brief says members scroll through **businesses** in a main feed and also get events targeted to
them. Targeted events are covered by `for_you_feed()`. None of the three migrations ranks organisers or businesses,
or returns a mixed business-and-event feed. The "Places and hosts" row can start as a plain list of approved
organisers; the owner should decide whether a ranked business feed is needed (section 11).

**The three privacy switches**
| Switch | Default | Meaning |
|---|---|---|
| `personalised_feed` | On | Moods, categories, zones and own activity may order the feed. Off: 003 ignores the chosen lists (it still honours "free only" and "open to new") |
| `targeted_promotions` | **Off** | Opt in to events organisers pay or ask to push to chosen members. Nothing uses it yet |
| `include_in_aggregates` | On | Own activity may count in grouped figures (at least 5 distinct people). Off excludes it |

---

## 5. Organiser dashboard (summary)

Owned by the organiser and discovery agents. See [organisers.md](organisers.md) and
[recommendations.md](recommendations.md).

```
[Overview] [Events] [Audience] [Settings]              [Create event] [Scan]
status banner: pending / not approved (reason) / suspended
RSVPs | engagement | views | followers     (grouped figures)
trend by week          upcoming events: places taken, waitlist
recent activity
```

| Area | Reads (check the owning documents) |
|---|---|
| Which pages am I on | `my_organisers()` |
| Overview, trends, event table | `organiser_overview()`, `organiser_timeseries()`, `organiser_event_stats()` |
| Audience and sources | `organiser_audience()`, `organiser_discovery_sources()` |
| Guests and check-in | `event_guest_list()`, `check_in_ticket()` |
| Review state and reviewer's note | `events.review_status`, `event_reviews`; send back with `resubmit_event()` |
| New moods | `mood_library`, own `mood_suggestions`, `suggest_mood()` |
| Profile, photos, events, claims | `organisers`, `media`, `events`, `place_claims` |

Review gate: publishing puts an event in `pending_review` unless the organiser is trusted. Only `approved` events are
meant to be public. For an organiser who is not trusted, changing the link or payment text of an approved live event
sends it back to review (002).

Account effects: a pending page can save drafts but not publish. A suspended **account** loses all write access, and
002 treats its page as no longer public. Deleting the owner's account deletes the page, its events, and other
members' bookings for those events (section 10).

---

## 6. Admin dashboard

Seven sections. In the real app, every read below is allowed only because `is_admin()` is true.

```
Admin dashboard                                           (demo: [Reset sample rows])
[Overview] [Organiser checks 2] [Event review 2] [Mood suggestions 2] [Reports 4] [Members] [Audit log]

OVERVIEW
 [Organisers waiting] [Events to review] [Suspected scams] [Mood suggestions]
 [Open reports] [In review] [Members] [Suspended] [Logged in 7 days]
 Needs attention
   1 suspected scam to check first .................. [Check scam reports]
   2 events waiting for review ...................... [Open event review]
   2 organiser applications to check ................ [Open organiser checks]
   2 mood suggestions ............................... [Open mood suggestions]
   4 reports not closed, oldest 4 days .............. [Open reports]

ORGANISER CHECKS     filter: Pending | Approved | Not approved | Suspended | All
 Name  @handle  type  city                          [Trusted badge] [status]
 What they host / Bio / Last reason
 [Approve] [Reject] | [Approve anyway] | [Mark as trusted / Remove trusted mark] [Suspend] | [Reinstate]

EVENT REVIEW         filter: Waiting | Changes requested | Approved | All
 Title   organiser, time, price                              [status]
 Listing line, tags
 Ticket link (leaves City Atlas): goes to <site>  + full address as plain text
 Payment details (paid to the organiser directly): organiser's text
 warnings: not https | not a plain web link | paid with neither (cannot approve)
 [Approve] [Request changes]

MOOD SUGGESTIONS     filter: Waiting | Approved | Declined | All
 Mood   suggested by, proposed cluster, reason               [status]
 warning if it repeats an existing tag
 [Approve -> choose one cluster] [Decline -> reason]

REPORTS              filter: To do | Closed | All      suspected scams first, then oldest
 Target  type, reason, time                                  [status]
 Details / ticket link and payment text for events / Reported by / Outcome
 [Start review] [Take action] [Dismiss] [Return to queue] [Reopen]

MEMBERS              search by name      filter: All | Active | Suspended
 Name  city, joined, open reports      [Admin] [status]   [Warn] [Suspend/Reinstate]

AUDIT LOG            filter: All | Organisers | Events | Moods | Reports | Members | Admin roles
 Action: target        time (Nairobi), who, note
```

| Section | Reads | Actions (function) | Empty state |
|---|---|---|---|
| Overview | `admin_overview()`: member counts, new in 7 days, report counts, `scam_reports_open`, oldest open report, actions in 7 days, `organisers_pending`, `events_pending_review`, `mood_suggestions_pending` | Jump to a queue | "Nothing is waiting" |
| Organiser checks | `organisers` (incl. `review_trusted`) and `organiser_applications` (002) | `admin_set_organiser_status(p_organiser, p_status, p_reason, p_report_id)`; `admin_set_organiser_trusted(p_organiser, p_trusted, p_reason)` | "No applications waiting" |
| Event review | `events` where `status = 'live'` and `review_status`, tag tables, `media`, `organisers`, `event_reviews` | `admin_review_event(p_event, 'approved' or 'changes_requested', p_reason, p_seen_revision, p_report_id)`. Pass the `revision` the admin actually read; tags and photos are not covered by it | "No events waiting" |
| Mood suggestions | `mood_suggestions` (`name`, `cluster_id`, `note`, `status`), `mood_library` | `admin_decide_mood_suggestion(p_suggestion, 'approved' or 'rejected', p_reason, p_name, p_cluster)` | "No suggestions waiting" |
| Reports | `reports`; reporter and target names from `profiles`, `organisers`, `events`, `media`, `places`; for events also `ticket_url`, `payment_details`; history from `moderation_actions` and `audit_log` | `admin_update_report`, plus the action table in section 8 | "The queue is clear" |
| Members | `admin_list_members(p_search, p_status, p_limit, p_offset)`: no email, phone or preferences | `admin_set_user_status`, `admin_warn_user`, `admin_remove_avatar` | "No members match" |
| Audit log | `audit_log` (select), actor names from `profiles` | None | "No entries yet" |

Other admin work in 002 with no screen in this demo: `admin_set_media_hidden`, `admin_decide_place_claim`, and
managing `places`. `admin_add_note` (001) records an admin-only note.

### Demo and real behaviour
`AdminPage` keeps its sample rows under `adminDemo` in the browser's saved state, using `store.js` as it is. "Reset
demo data" clears them. It has no access control and says so on screen.

| Topic | Demo page | Database |
|---|---|---|
| Organiser application made in this browser | Approve, reject (reason of 5+), suspend, reinstate; notifies, as before | Same moves |
| Reason for suspending an organiser | Optional (kept from the old page) | **Required, 5+ characters.** Add this check when wiring |
| Admin deciding their own page | Possible (one browser is everyone) | Refused |
| Remove picture, hide photo, place claims | Not shown | Available |
| "Take event down" | Marks a demo row only | `admin_cancel_event` |
| "Hide until fixed" / "Request changes" | Sets the demo row to `changes_requested`; link and text are kept | `admin_review_event` |
| Approving an event | One click | Needs the `revision` that was read; refused if the event changed |
| Approved mood | Recorded; Explore filters do not change | Added to `mood_library`, and 003 adds it to its filter tables. The web app still uses the fixed list in `taxonomy.js` until it reads them |
| Rows made in this browser | The organiser application, plus `created` events with a `reviewStatus` and `moodSuggestions` entries, if the organiser pages save them (`name`, `cluster_id`, `note`, `status`). The trusted mark is saved as `organizer.reviewTrusted` | Not applicable |
| Audit log | Browser data, can be cleared | Append-only |

**To wire it in (lead):** in `app.js`, import `AdminPage` from `./pages/admin.js` and remove it from the
`organizer.js` import. Then remove the old `AdminPage` from `organizer.js`. The route `#/admin` stays. When Supabase
is connected, show the page only if `rpc('is_admin')` is true. The "Admin" menu item in `account.js` should then be
hidden for everyone else.

---

## 7. Sign-in methods

Supabase Auth holds credentials. City Atlas tables never hold a password.

| Method | Recommendation | Notes |
|---|---|---|
| Email link or one-time code | **Offer at launch** | No password for the member to manage. Needs your own email sending service: Supabase's built-in one only delivers to your project team, was limited to 2 messages an hour when checked, and is [not meant for production](https://supabase.com/docs/guides/auth/auth-smtp). Test one-time codes against email scanners that open links |
| Google | **Offer at launch** | The draft's earlier plan. Request name and email only |
| Apple or another privacy-preserving login | Needed if an iOS app offers Google sign-in | [App Review Guideline 4.8](https://developer.apple.com/app-store/review/guidelines/) asks for an equivalent option that limits data to name and email, lets people keep the address private, and does not collect app interactions for advertising without consent. An app using only its own sign-in is exempt. 5.1.1(v) requires in-app account deletion. Website only: not affected |
| Phone code | Later | Familiar locally (assumption, not researched), but costs per message and is open to message-pumping abuse. Costs and delivery in Kenya were not researched |
| Email and password | Not recommended | Possible in Supabase, but adds reset and leaked-password handling |

Project settings to apply when a project exists: confirm email addresses; allow only the exact site addresses as
redirect targets (the app uses `#/` routes, so test the return from the email link and Google); turn on bot
protection for sign-up and code requests; keep rate limits on; use the PKCE flow in the browser. Only the public
anon key goes in the site. **Never** put the service-role key in the front end or the project folder.

---

## 8. Moderation

### Reports
```
member files report            open --start review--> in_review --> actioned
 (submit_report)                 \                        |  \----> dismissed
                                  \------------------------+------> actioned / dismissed
                               in_review --return--> open        closed --reopen--> in_review
```
- Targets: member, organiser, event, photo, place. Types from 002 are refused until 002 exists.
- One open report per person per target; 10 reports per person in 24 hours.
- Closing needs an admin note of at least 5 characters. The reporter gets a general "we reviewed it" message with no
  outcome or note. The person reported never sees the report or who sent it.

### Acting on a report
Take the action first, passing the report id where the function accepts it, then close the report with
`admin_update_report`. These are **two separate calls**, so if the second fails the report stays open.

| Target | Action | Function |
|---|---|---|
| Member | Warn / suspend / reinstate / remove picture | `admin_warn_user`, `admin_set_user_status`, `admin_remove_avatar` |
| Organiser | Approve, reject, suspend, reinstate; trust or untrust | `admin_set_organiser_status`, `admin_set_organiser_trusted` |
| Event, including its ticket link and payment text | Hide until fixed (reversible) | `admin_review_event` |
| Event | Take down (cannot be reversed to live in 002) | `admin_cancel_event` |
| Photo | Hide or restore | `admin_set_media_hidden` |
| Place claim | Approve, reject, revoke | `admin_decide_place_claim` |

`reason` text can be shown to the affected person: never name or describe the reporter in it. Private reasoning goes
in `internal_note` or the report's closing note.

### Event review
```
publish --> pending_review --approve--> approved        (trusted organisers start here)
                 |                         |
                 +--> changes_requested <--+
                      organiser edits and resubmits --> pending_review
live event --admin takes down--> cancelled (stays on record)
```
Check before approving: the listing is real, original and complete; the organiser matches the event; the tags are
fair; the link goes to the site you would expect (https, no look-alike spelling); the payment text asks for nothing
unusual, such as passwords, one-time codes, PINs or ID. 002 refuses some unsafe text and link forms, but automatic
checks cannot tell whether a recipient is honest. **A link can change what it shows after approval**, so approval is
not a guarantee. Say so to members.

### Ticket links, payment details and suspected scams
1. A member uses "Report suspected scam" on the event. It is stored even if they already reported the event for
   another reason, and the dashboard lists it first.
2. An admin reads the link and text, and the change trail (`event.payment_fields_changed` in the audit log).
3. If in doubt, hide first: `admin_review_event(..., 'changes_requested', reason, ..., report_id)`. The link and text
   are **kept as evidence**. 002 does not let a live paid event have both cleared.
4. If confirmed: **hide first (step 3), then** `admin_cancel_event`. Taking an event down without hiding it first
   leaves the payment link readable to members who marked "going" (shown by the tests). Then suspend the organiser page (`admin_set_organiser_status`, which also
   removes trust) and, if needed, the account.
5. Close the report with `admin_update_report`.

While a paid event is hidden, 003 stops members who marked "going" from reading it. City Atlas takes no payment, so
it cannot refund anyone, and it cannot recall a link someone already saved or paid through. **Not built:** a warning to
members who marked "going" that an event was pulled as unsafe. Decide who contacts
the police or the payment provider, and publish that route.

### Trusted organisers
Admin only, with a reason, recorded in moderation history and the audit log. The organiser is not shown the reason.
It applies to events published or re-priced from then on; events already waiting stay in the queue; suspension removes
it. 002 records trust and review decisions with the general action `note` and the decision in the admin note, so the
audit entry reads `moderation.note`. 001 now also accepts the clearer actions `trust_organiser`, `untrust_organiser`,
`approve_event` and `request_event_changes`, which 002 can switch to. **Trust criteria are not defined.** Because a
trusted organiser's link changes are not reviewed, grant it sparingly and review it periodically.

### Mood suggestions
Approve only a general, kind, plain word that no existing tag covers, and put it in one cluster. Otherwise decline with
a reason. An approved mood becomes a filter only once an upcoming public event uses it.

### Organiser verification
```
pending --> approved --> suspended --> approved
   \--> rejected --> (applicant resubmits) or approved
```
What counts as proof for verification is **not defined**. The MVP asks for no ID, and this design collects none.
Suggested checks: the name and linked social accounts or website match what they host; no impersonation. Decide
before launch, especially for businesses claiming a place.

### Proposed working rules (owner to confirm)
1. `suspected_scam` first, then safety reports (`unsafe`, `harassment`, `hate`, `sexual_content`): same day. Others: three days. Nothing enforces
   or alerts on these times yet, and no email is sent to admins.
2. Use the lightest action that works: note, warn, hide or take down, suspend.
3. A second admin reviews appeals. **There is no appeal channel yet.** A suspended member sees the reason but cannot
   reply in the app. Publish a contact route in the terms.
4. Urgent danger to a person goes to emergency services. Define who escalates and what must be preserved.
5. Written community rules are needed before anyone is suspended under them. None exist yet.

---

## 9. Admin security and the first admin

**Granting the first admin (manual).** The person signs up like anyone else. The project owner copies their user id
from Dashboard > Authentication > Users and runs in the SQL editor:

```sql
insert into public.admins (user_id) values ('<USER_UUID>');
```
Remove with `delete from public.admins where user_id = '<USER_UUID>';`. Both are written to the audit log as system
actions. No app role has permission to write this table, and admins cannot appoint admins. Further admins are added
the same way. Keep at least two, so reports about one admin can be handled by another.

**Before launch:**
- Require multi-factor sign-in for admins. **Not enforced by the migration.** One way: once admins have enrolled,
  make `is_admin()` also require `auth.jwt() ->> 'aal' = 'aal2'`. Test this on a real project first, or admins
  could be locked out of the admin functions.
- Limit who can open the Supabase console and who holds the service-role key. Those people can read everything,
  including emails, and can bypass every rule here. The append-only triggers do not stop a database owner.
- Admin reads (for example, browsing members) are **not** logged. Only changes are.

---

## 10. Privacy

### Data inventory
| Data | Where | Why | Who can read it in the app |
|---|---|---|---|
| Email or phone, sign-in provider, sign-in times, IP and session records | Supabase `auth` schema and logs | Sign-in and security | The person (export holds email, phone, dates). Not admins. Console users can |
| Display name, city, bio, picture | `profiles`, `avatars` bucket | Account and optional public identity | Self; admins; others only with opt-in |
| Visibility, status, join date | `profiles` | Privacy and safety | Self; admins |
| Moods, categories, zones, switches | `member_preferences` | Feed and choices | Self only (003's server functions use them) |
| Notifications | `notifications` | Service and moderation messages | Self only |
| Reports (including free text, which may mention other people or sensitive matters) | `reports` | Safety | Admins; reporter (limited fields) |
| Moderation history | `moderation_actions` | Accountability | Admins; the affected member gets action, reason and date in their export |
| Audit log (user ids, actions) | `audit_log` | Accountability | Admins; own actions in export |
| Admin list | `admins` | Access control | Admins |
| Files waiting to be removed | `private.storage_cleanup` (paths contain ids) | Finish deletions | Server only |
| Ticket link and payment text (the text may name a person or a phone number) | `events` (002); old links also in the audit log | Letting members pay the organiser; fraud checks | Whoever can read the event; admins |
| Mood suggestions and reviewer notes | `mood_suggestions`, `event_reviews` (002) | Filters and event review | The organiser's team; admins |
| Organiser, event, RSVP, save, follow and activity data | 002 and 003 | See their documents | See their documents |

**Deliberately not collected:** date of birth, gender, ID numbers, precise location, contacts, payment details,
passwords. Audience preferences such as family-friendly or Muslim-friendly are **not** stored on members: the Act's
definition of sensitive personal data includes belief and family details. They remain tags on events. Note that other
data can still hint at such things (for example, what someone saves or attends). The filter map does include these
labels: keep filter choices in the browser, and check what 003 records about searches before adding any logging.

### Retention (all periods are proposals)
| Data | Proposed period | Done by |
|---|---|---|
| Account data | Until the member deletes the account | `delete_my_account` |
| Read notifications / any notification | 90 days / 12 months | `private.purge_expired_records()` |
| Closed reports | 24 months after closing | same |
| Moderation history and audit log | 24 months | same |
| Queued files | Remove within 7 days | **Server job not built** |
| Never-confirmed sign-ups | 7 days | **Not built** |
| Inactive accounts | Not decided | Not built |
| Activity history | See 003 (`purge_old_interactions`) | 003 |
| Backups and provider logs | Per the Supabase plan; **not checked** | Provider |

The purge function exists but is **not scheduled**. Schedule it (for example with `pg_cron`) after periods are
approved. Build a small server job that uses the Storage API to delete the files listed in
`private.storage_cleanup` (buckets `avatars` and `organiser-media`).

### Download and deletion
- **Download** includes: account basics, profile, preferences, admin flag, notifications, reports filed,
  moderation actions about the member's profile, own audit entries, rows in organiser, membership, claim, follow,
  waitlist, mood suggestion, RSVP, save and activity tables, and, for page owners, their application, events, review
  notes and photo records.
- It does **not** include: picture files (download them separately), admin notes, reports other people filed about
  the member, moderation actions aimed at their organiser page, events or photos, provider logs, or backups. It is a
  starting point for an access request, not a complete answer to one. A new table with member data must be added to
  the list in `export_my_data()`.
- **Deletion** is immediate and permanent. It removes the sign-in record, profile, preferences, notifications, and
  cascaded rows. Reports they filed lose the link to them; text on closed reports is erased, while text on open
  reports stays until retention removes the report. Open reports about their profile are closed. **Ids remain** in
  moderation history and the audit log (pseudonymous data), and reason or note text may still describe them.
- An organiser's deletion also removes their page, events, and **other members' bookings, saves and follows for
  them, without telling those members**. Recommended before launch: require live future events to be cancelled
  first, so guests are notified.
- Nothing stops a suspended person deleting and signing up again. Preventing that would mean keeping an identifier.
- A deleted account's sign-in token stays technically valid until it expires, but every account-gated action fails.
- Deletion does not ask for a fresh sign-in. The client should, especially on shared devices.

### Items needing legal review (Kenya Data Protection Act, 2019)
Section numbers below were checked on 1 December 2026 against the
[2019 Gazette text on the ODPC site](https://www.odpc.go.ke/wp-content/uploads/2024/02/TheDataProtectionAct__No24of2019.pdf):
headings from its list of sections, and the text of sections 2 (definitions on pp. 907-908), 4, 35 to 40 and 43 where
relied on. Later amendments and the 2021 Regulations were **not** checked. This is not legal advice.

1. **Registration** with the ODPC (s. 18). The research note
   [components_and_apis.md](../../documentation_md/research/components_and_apis.md), section 10, reports guidance that
   some sectors, including hospitality and direct marketing, get no small-business exemption.
2. **Lawful basis and notice** (ss. 29, 30, 32): privacy notice and terms at sign-up, and a record of what was agreed.
   No acceptance record is stored yet.
3. **Commercial use** (s. 37): the text requires express consent for commercial use of personal data, unless a
   written law authorises it and the person was told. Decide whether the personalised feed, organiser analytics and
   any promoted event count. If they do, defaults that are on (`personalised_feed`, `include_in_aggregates`) may
   have to be off with an explicit opt-in. The 2019 list of sections calls s. 37 "processing for direct marketing"
   while the margin note says "commercial use of data": check the current consolidated text.
4. **Profiling and automated decisions** (ss. 35, 36): recommendations are profiling; assess their effect and how
   objections are handled.
5. **Impact assessment** (s. 31): consider before launch, given attendance, location areas and behaviour data.
6. **Children** (s. 33): there is **no age check**. Nightlife content makes the minimum age a launch decision.
7. **Sensitive data** (s. 2, ss. 44-47): free text, report details, event attendance and mood or category patterns.
8. **Retention** (s. 39) and the periods above.
9. **Erasure and evidence** (s. 40): s. 40(3) provides for restricting rather than erasing data needed as evidence.
   Check immediate deletion against this for open safety reports, and keeping ids in history against erasure.
10. **Access and portability** (ss. 26, 38): s. 38 sets a 30-day period for portability requests and limits the
    right where others' rights may be harmed. Check what the export leaves out.
11. **Transfers outside Kenya** (ss. 48-50): the hosting region, email provider, sign-in providers and the
    third-party script, font and map servers the web app loads from.
12. **Breach response** (s. 43): the text sets 72 hours to notify the Data Commissioner where there is a real risk
    of harm. No incident plan exists yet.
13. **Security and contracts** (ss. 41, 42): written processor terms with Supabase and the email provider.
14. **Data protection officer and contact** (s. 24): decide whether to appoint one; publish a contact route.
15. **Payment text and fraud records**: how long to keep payment text and old links after a scam report, and who may
    receive them. Also what City Atlas must tell members, and its liability, when it lists third-party payment routes
    (a consumer-protection question as well as a data one; not researched).

---

## 11. Decisions for the owner

1. **Consent defaults:** keep personalisation and grouped-figure inclusion on (opt out), or make them opt in?
2. **Minimum age** and how it is confirmed.
3. **Sign-in methods** at launch, and who sends the email.
4. **Business feed:** is a ranked feed of businesses needed in the main feed? It is not built.
5. **Verification evidence** for organisers and for place claims.
6. **Admins:** who, at least two, multi-factor required, and review times for reports.
7. **Retention periods** in section 10, after legal advice.
8. **Organiser deletion:** require cancelling future events first?
9. **Suspended members** can still remove their own saves and view history (003) but cannot edit their profile,
   change privacy switches or unfollow. Letting them switch privacy settings to the more private choice is worth
   considering; today they must ask an admin, or delete the account.
10. **Appeals** route and community rules.
11. **Visibility:** profiles can be looked up one at a time when opted in. The MVP wording ("visible in events you
    attend") is narrower. Should lookup be limited to people at the same event? 003 would need to enforce that.
12. **Trusted organisers:** what earns the mark, and how often is it reviewed? Should a trusted organiser's changed
    payment link still go back to review? (Today it does not.)
13. **Scams:** hide on the first report or only after an admin looks? (Today nothing is automatic.) Who tells members
    who marked "going", and who deals with police or payment providers?

---

## 12. For other migrations

| Helper | Use |
|---|---|
| `public.is_admin()` | Admin check in policies and functions |
| `public.is_active_user()` | Put it in **every** write policy |
| `private.require_active_user()`, `private.require_admin()` | First line of write functions; both return the caller's id |
| `private.notify_user(user_id, kind, title, body, link)` | Kinds: system, moderation, organiser, event, report. Links start `#/`. Only `event` respects the in-app switch |
| `private.record_moderation(target_type, target_id, action, reason, report_id, internal_note)` | Admin callers only; also writes the audit log. Actions are a fixed list in the table check |
| `private.log_audit(action, entity_type, entity_id, details)` | Keep personal data out of `details` |
| `private.storage_cleanup` | Queue files to delete |

Names that changed during this work: `admin_record_moderation` is now `admin_add_note` (nothing else used it), and the
report reason `scam_or_fraud` is now `suspected_scam`. No table was renamed. The tables and functions the email work
relies on (`organisers`, `organiser_applications`, `apply_as_organiser`, `admin_set_organiser_status`) belong to 002;
001 renamed none of them. The email switches are `notify_rsvp_emails`, `notify_event_updates` and `notify_digest` on
`member_preferences`.

Private functions work only inside `security definer` functions owned by the migration role. Reference
`profiles(id)` with `on delete cascade` or `set null`, or account deletion will fail. Add new member-data tables to
`export_my_data()`.

`profiles` and `admins` hold the contract's columns (`admins` adds `granted_at`). `member_preferences` mirrors the
demo's `prefs` and notification switches, plus `zones` and the three privacy switches. Its categories are the 12 in
`data.js`; its moods are checked against 002's `mood_library`, so approved moods can be saved.

---

## 13. Testing and known gaps

**Open gaps** (found while testing; the files that would change belong to other agents or to the app)
1. `admin_cancel_event` on its own leaves payment information readable to members marked "going". Proposed fix in
   002 or 003: have takedown also set `changes_requested`, or tighten `events_read_ticket_holder` for cancelled events.
   Until then, hide first.
2. No warning is sent to members marked "going" when an event is pulled.
3. 002 logs trust and review decisions as `note` (section 8).
4. No ranked business feed (section 4).

```bash
# once, in a folder outside the project (the project folder syncs to a cloud drive)
npm install @electric-sql/pglite@0.6.1
# then
PGLITE_DIR=/that/folder node backend/tests/accounts_rls.test.mjs     # 001 alone
PGLITE_DIR=/that/folder node backend/tests/accounts_chain.test.mjs   # 001 with 002 and 003
```

The first covers sign-up, grants, own-row access, self-promotion, admin limits, suspension, avatar rules, reports,
moderation, append-only history, export, deletion and retention. The second covers suspension, export, deletion,
event review, trust, mood decisions and pulled-event visibility across 001 to 003. It does **not** apply
`004_emails.sql`.

**Not testable without a Supabase project:** real tokens and the API layer; the real `auth.users` and `storage`
tables, their ownership and privileges (including whether the migration role may add the `auth.users` trigger,
create `storage.objects` policies and delete from `auth.users` inside `delete_my_account`; if it may not, deletion
needs a server function using the Auth admin API); Storage enforcing file size and type; signed URLs; email, Google
and multi-factor sign-in; concurrent requests (for example, the report limit); scheduled jobs; speed at scale.
Run both the migrations and these checks on a throwaway project before real users.
