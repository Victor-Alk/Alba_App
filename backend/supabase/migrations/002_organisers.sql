-- City Atlas: organisers, places, events, event review, mood library, media, follows, waitlist hooks.
-- Apply after 001_core_accounts.sql and before 003_discovery.sql.
--
-- Needs from 001: public.profiles(id, status), public.member_preferences(user_id, include_in_aggregates),
--                 public.is_admin(), public.is_active_user(), private.require_admin(),
--                 private.record_moderation(), private.notify_user(), private.log_audit(),
--                 private.storage_cleanup.
-- Needs from Supabase: roles anon / authenticated, auth.uid(), storage.buckets, storage.objects.
--
-- Safety model, in two layers:
--   1. Row Level Security and column grants decide who may touch which rows. Deny by default.
--   2. Triggers hold the rules that must be true whoever writes (verification before publishing,
--      the draft -> live -> cancelled state machine, media limits).
-- "guard" triggers are SECURITY INVOKER and restrict only direct API users (roles anon and
-- authenticated). "invariant" triggers are SECURITY DEFINER and apply to every writer.
--
-- Not legal advice: items marked LEGAL REVIEW need a check against Kenya's Data Protection Act, 2019.

-- ---------------------------------------------------------------------------
-- 0. Small pure helpers
-- ---------------------------------------------------------------------------

-- Social links: a flat object with a fixed set of keys. Only "website" is a URL (http or https);
-- the others are bare handles, so nobody can smuggle a javascript: or look-alike link through them.
create or replace function public.valid_organiser_links(l jsonb)
returns boolean
language sql immutable
set search_path = ''
as $$
  select case
    when l is null or jsonb_typeof(l) <> 'object' or length(l::text) > 1000 then false
    else not exists (
      select 1 from jsonb_each(l) as e(k, v)
      where e.k not in ('instagram', 'x', 'tiktok', 'facebook', 'website')
         or jsonb_typeof(e.v) <> 'string'
         or case when e.k = 'website'
                 then (e.v #>> '{}') !~* '^https?://[^[:space:]<>"]{1,190}$'
                 else (e.v #>> '{}') !~ '^[A-Za-z0-9_.]{1,30}$'
            end
    )
  end
$$;

-- Links that send people away from City Atlas (tickets). http or https only; a host name with a dot;
-- no "user@host" form (a common look-alike trick) and no non-ASCII host (look-alike letters).
create or replace function public.valid_external_url(u text)
returns boolean
language sql immutable
set search_path = ''
as $$
  select u is not null and char_length(u) <= 500
     and u ~* '^https?://[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]{1,5})?([/?#][^[:space:]<>"\\]*)?$'
$$;

-- Free text where an organiser says how to pay them. It must never carry a payment card number
-- (13 to 19 digits that pass the Luhn check) or a PIN, security code or password.
-- This is a safety net, not fraud detection: moderation and reporting are still needed.
create or replace function public.payment_text_is_safe(t text)
returns boolean
language plpgsql immutable
set search_path = ''
as $$
declare
  m      text[];
  digits text;
  total  integer;
  d      integer;
  i      integer;
begin
  if t is null then
    return true;
  end if;
  if t ~* '\m(pin|cvv|cvc|otp)\M[^[:alnum:]]{0,5}(is[^[:alnum:]]{1,3})?[0-9]{3,8}'
     or t ~* '\m(password|passcode)\M[[:space:]]*(:|=|\mis\M)[[:space:]]*[^[:space:]]+' then
    return false;
  end if;
  for m in select regexp_matches(t, '[0-9](?:[ -]?[0-9])*', 'g') loop
    digits := regexp_replace(m[1], '[^0-9]', '', 'g');
    continue when char_length(digits) not between 13 and 19;
    total := 0;
    for i in 1 .. char_length(digits) loop
      d := substr(digits, char_length(digits) - i + 1, 1)::integer;
      if i % 2 = 0 then
        d := d * 2;
        if d > 9 then d := d - 9; end if;
      end if;
      total := total + d;
    end loop;
    if total % 10 = 0 then
      return false;
    end if;
  end loop;
  return true;
end
$$;

-- Minimum group size for anything derived from other people's behaviour:
-- counts of 1 to 4 come back as NULL ("fewer than 5"). Zero and 5+ are returned as they are.
-- LEGAL REVIEW: showing a true zero is a product choice (see backend/docs/organisers.md).
create or replace function public.suppress_small_count(n bigint)
returns integer
language sql immutable
set search_path = ''
as $$
  select case when n between 1 and 4 then null else n::integer end
$$;

-- ---------------------------------------------------------------------------
-- 1. Organisers (one login, two roles)
-- ---------------------------------------------------------------------------

-- A member (public.profiles) stays a member and can ALSO own one organiser profile.
-- To allow several per login later, drop organisers_one_per_owner; nothing else assumes it.
create table public.organisers (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  handle      text not null,
  name        text not null,
  kind        text not null default 'individual',
  bio         text not null default '',
  city        text not null default 'Nairobi',
  links       jsonb not null default '{}'::jsonb,
  status      text not null default 'pending',
  verified_at timestamptz,
  review_trusted boolean not null default false,  -- admin only: published events skip review
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint organisers_handle_key unique (handle),
  constraint organisers_handle_format check (handle ~ '^[a-z0-9-]{3,30}$'),
  constraint organisers_handle_reserved check (handle not in
    ('admin', 'administrator', 'city-atlas', 'cityatlas', 'official', 'support', 'help', 'moderator')),
  constraint organisers_name_length check (char_length(btrim(name)) between 3 and 60),
  constraint organisers_kind check (kind in ('individual', 'organisation')),
  constraint organisers_bio_length check (char_length(bio) <= 300),
  constraint organisers_city_length check (char_length(btrim(city)) between 1 and 40),
  constraint organisers_links_valid check (public.valid_organiser_links(links)),
  constraint organisers_status check (status in ('pending', 'approved', 'rejected', 'suspended'))
);
create unique index organisers_one_per_owner on public.organisers (owner_id);
create index organisers_status_idx on public.organisers (status);

-- Private side of an application. Never public: what the applicant hosts and why a decision was made.
create table public.organiser_applications (
  organiser_id    uuid primary key references public.organisers (id) on delete cascade,
  statement       text not null,
  submitted_at    timestamptz not null default now(),
  decision_reason text,
  decided_at      timestamptz,
  constraint organiser_applications_statement_length check (char_length(btrim(statement)) between 20 and 500),
  constraint organiser_applications_reason_length check (decision_reason is null or char_length(decision_reason) <= 300)
);

-- Team members. The owner is organisers.owner_id and is not stored here.
-- The three flags are the MVP's "Organizer Permissions": analytics, private groups, event tools.
-- Membership needs consent: the owner invites, only the invited person can accept.
create table public.organiser_members (
  organiser_id       uuid not null references public.organisers (id) on delete cascade,
  user_id            uuid not null references public.profiles (id) on delete cascade,
  can_manage_events  boolean not null default false,
  can_view_analytics boolean not null default false,
  can_manage_groups  boolean not null default false,  -- design hook: Communities is out of MVP
  status             text not null default 'invited',
  created_at         timestamptz not null default now(),
  primary key (organiser_id, user_id),
  constraint organiser_members_status check (status in ('invited', 'active'))
);
create index organiser_members_user_idx on public.organiser_members (user_id);

-- ---------------------------------------------------------------------------
-- 2. Permission helpers (SECURITY DEFINER: they read tables without re-entering RLS)
-- ---------------------------------------------------------------------------

-- True when the caller owns the organiser. Says nothing about account state (used for reads).
create or replace function public.owns_organiser(p_organiser uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.organisers o where o.id = p_organiser and o.owner_id = auth.uid())
$$;

-- Owner or accepted team member (any flag): may read drafts and private rows of this organiser.
create or replace function public.is_organiser_team(p_organiser uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.owns_organiser(p_organiser) or exists (
    select 1 from public.organiser_members m
    where m.organiser_id = p_organiser and m.user_id = auth.uid() and m.status = 'active')
$$;

create or replace function public.can_read_organiser_private(p_organiser uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select auth.uid() is not null and (public.is_organiser_team(p_organiser) or coalesce(public.is_admin(), false))
$$;

-- Event tools: active account AND (owner OR active member with can_manage_events).
create or replace function public.can_manage_organiser_events(p_organiser uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_active_user() and (public.owns_organiser(p_organiser) or exists (
    select 1 from public.organiser_members m
    where m.organiser_id = p_organiser and m.user_id = auth.uid()
      and m.status = 'active' and m.can_manage_events))
$$;

-- Public profile, avatar, cover, gallery, team and place claims: the active owner only.
create or replace function public.can_manage_organiser_profile(p_organiser uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_active_user() and public.owns_organiser(p_organiser)
$$;

-- For 003_discovery.sql analytics: call this first in every organiser analytics function.
create or replace function public.can_view_organiser_analytics(p_organiser uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select auth.uid() is not null and (
    coalesce(public.is_admin(), false)
    or (public.is_active_user() and (public.owns_organiser(p_organiser) or exists (
      select 1 from public.organiser_members m
      where m.organiser_id = p_organiser and m.user_id = auth.uid()
        and m.status = 'active' and m.can_view_analytics))))
$$;

-- Verified, and the owner's account is in good standing.
create or replace function public.is_organiser_public(p_organiser uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organisers o
    join public.profiles p on p.id = o.owner_id
    where o.id = p_organiser and o.status = 'approved' and p.status = 'active')
$$;

-- ---------------------------------------------------------------------------
-- 3. Places and place claims
-- ---------------------------------------------------------------------------

-- Column names follow database/schema.sql so database/places.json or places.csv can be loaded.
-- Differences, on purpose:
--   * id is a uuid, because 001's reports and moderation records point at uuids. The text id used
--     by schema.sql is kept in "slug" (unique).
--   * place_type_id, zone_id and neighbourhood are plain text: schema.sql's lookup tables are not
--     created here, and it lists neighbourhoods that web_app/js/data.js does not.
--   * "listed" is the moderation switch ("status" keeps schema.sql's meaning: open or uncertain).
--   * schema.sql's place_contacts is PRIVATE business contact data and is deliberately not created.
-- OpenStreetMap coordinates are ODbL: show attribution. Check each source's terms before reuse.
create table public.places (
  id                     uuid primary key default gen_random_uuid(),
  slug                   text unique,
  name                   text not null,
  place_type_id          text,
  neighbourhood          text,
  zone_id                text,
  address                text,
  address_source         text,
  latitude               double precision,
  longitude              double precision,
  coordinate_source      text,
  osm_type               text,
  osm_id                 bigint,
  google_maps_url        text,
  google_maps_url_status text not null default 'unverified_search_link',
  website                text,
  website_source         text,
  instagram              text,
  schedule_text          text,
  schedule_source_url    text,
  schedule_date_checked  date,
  price_band             text,
  price_band_source_url  text,
  accessibility_notes    text,
  status                 text not null default 'uncertain',
  confidence             text not null default 'low',
  selection_basis        text,
  notes                  text,
  last_verified          date,
  listed                 boolean not null default true,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint places_name_length check (char_length(btrim(name)) between 1 and 160),
  constraint places_website_scheme check (website is null or website ~* '^https?://[^[:space:]<>"]+$'),
  constraint places_maps_scheme check (google_maps_url is null or google_maps_url ~* '^https://[^[:space:]<>"]+$'),
  constraint places_coordinates check (
    (latitude is null and longitude is null)
    or (latitude is not null and longitude is not null and latitude between -90 and 90 and longitude between -180 and 180)),
  constraint places_osm_type check (osm_type is null or osm_type in ('node', 'way', 'relation')),
  constraint places_status check (status in ('open', 'uncertain')),
  constraint places_confidence check (confidence in ('high', 'medium', 'low'))
);
create index places_neighbourhood_idx on public.places (neighbourhood);
create index places_zone_idx on public.places (zone_id);

-- Claims are the single source of truth for "who runs this place". Only an administrator approves.
-- LEGAL REVIEW: proof of ownership is checked off-platform; decide what evidence is kept, and how long.
create table public.place_claims (
  id              uuid primary key default gen_random_uuid(),
  place_id        uuid not null references public.places (id) on delete cascade,
  organiser_id    uuid not null references public.organisers (id) on delete cascade,
  claimant_id     uuid references public.profiles (id) on delete set null,  -- picked up by export_my_data()
  status          text not null default 'pending',
  note            text not null default '',
  created_at      timestamptz not null default now(),
  decided_at      timestamptz,
  decision_reason text,
  constraint place_claims_status check (status in ('pending', 'approved', 'rejected', 'withdrawn', 'revoked')),
  constraint place_claims_note_length check (char_length(note) <= 500),
  constraint place_claims_reason_length check (decision_reason is null or char_length(decision_reason) <= 300)
);
create unique index place_claims_one_owner_per_place on public.place_claims (place_id) where status = 'approved';
create unique index place_claims_one_pending on public.place_claims (place_id, organiser_id) where status = 'pending';
create index place_claims_organiser_idx on public.place_claims (organiser_id);

-- ---------------------------------------------------------------------------
-- 4. Mood library, events and their tags
-- ---------------------------------------------------------------------------

-- The wider library organisers choose from. A mood becomes a filter only once an upcoming public
-- event uses it (core tags are always offered): that rule lives in web_app/js/taxonomy.js.
-- cluster_id matches a CLUSTERS id there. Rows are added by approving a suggestion (or by an admin).
-- Retiring a mood (active = false) stops new use; events that already carry it keep it.
create table public.mood_library (
  name       text primary key,
  cluster_id text not null,
  active     boolean not null default true,
  added_at   timestamptz not null default now(),
  constraint mood_library_name_format check (name = btrim(name) and name ~ '^[A-Za-z][A-Za-z &''-]{1,29}$'),
  constraint mood_library_cluster check (cluster_id in ('turn-up', 'slow-down', 'people', 'table', 'make', 'new'))
);
create unique index mood_library_name_ci on public.mood_library (lower(name));

-- Starting library: MOODS in web_app/js/data.js, placed as in web_app/js/taxonomy.js (tests compare).
insert into public.mood_library (name, cluster_id) values
  ('Energetic', 'turn-up'), ('Lively', 'turn-up'), ('Vibrant', 'turn-up'), ('Late night', 'turn-up'),
  ('Chill', 'slow-down'), ('Relaxed', 'slow-down'), ('Casual', 'slow-down'), ('Slow Sunday', 'slow-down'),
  ('Social', 'people'),
  ('Intimate', 'table'), ('Cozy', 'table'), ('Date night', 'table'), ('Sophisticated', 'table'),
  ('Eclectic', 'new'), ('Hidden gem', 'new');

-- An organiser's suggestion. It is not a filter, and cannot be used, until an admin approves it.
create table public.mood_suggestions (
  id              uuid primary key default gen_random_uuid(),
  organiser_id    uuid not null references public.organisers (id) on delete cascade,
  suggested_by    uuid references public.profiles (id) on delete set null,
  name            text not null,
  cluster_id      text,                        -- the organiser may propose one; the admin decides
  note            text not null default '',
  status          text not null default 'pending',
  decision_reason text,
  created_at      timestamptz not null default now(),
  decided_at      timestamptz,
  constraint mood_suggestions_name_format check (name = btrim(name) and name ~ '^[A-Za-z][A-Za-z &''-]{1,29}$'),
  constraint mood_suggestions_cluster check (cluster_id is null or cluster_id in ('turn-up', 'slow-down', 'people', 'table', 'make', 'new')),
  constraint mood_suggestions_note_length check (char_length(note) <= 200),
  constraint mood_suggestions_reason_length check (decision_reason is null or char_length(decision_reason) <= 300),
  constraint mood_suggestions_status check (status in ('pending', 'approved', 'declined'))
);
create unique index mood_suggestions_one_pending on public.mood_suggestions (organiser_id, lower(name)) where status = 'pending';
create index mood_suggestions_queue_idx on public.mood_suggestions (status, created_at);


create table public.events (
  id               uuid primary key default gen_random_uuid(),
  organiser_id     uuid not null references public.organisers (id) on delete cascade,
  place_id         uuid references public.places (id) on delete set null,
  title            text not null,
  hook             text not null default '',
  about            text not null default '',
  starts_at        timestamptz,                 -- stored in UTC, shown in Africa/Nairobi
  ends_at          timestamptz,
  neighbourhood    text,
  venue            text not null default '',
  lat              double precision,
  lng              double precision,
  price_kes        integer not null default 0,  -- per person; no payments are taken in the MVP
  price_type       text not null default 'free',
  ticket_url       text,                        -- external; the person leaves City Atlas
  payment_details  text not null default '',    -- the organiser's own words; they are paid directly
  capacity         integer,
  visibility       text not null default 'public',
  status           text not null default 'draft',
  -- Gates public visibility once status is live. Meaningless while the event is a draft.
  review_status    text not null default 'pending_review',
  revision         integer not null default 1,  -- bumped by the database on every change to this row
  waitlist_enabled boolean not null default false,
  published_at     timestamptz,
  cancelled_at     timestamptz,
  cancel_reason    text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint events_id_organiser_key unique (id, organiser_id),
  constraint events_title_length check (char_length(btrim(title)) between 1 and 90),
  constraint events_hook_length check (char_length(hook) <= 160),
  constraint events_about_length check (char_length(about) <= 2000),
  constraint events_venue_length check (char_length(venue) <= 120),
  constraint events_cancel_reason_length check (cancel_reason is null or char_length(cancel_reason) <= 300),
  constraint events_time_order check (ends_at is null or (starts_at is not null and ends_at > starts_at)),
  -- Keep in step with NEIGHBOURHOODS in web_app/js/data.js (a test compares them).
  constraint events_neighbourhood check (neighbourhood is null or neighbourhood in (
    'Westlands', 'Parklands', 'Spring Valley', 'Gigiri',
    'Kilimani', 'Kileleshwa', 'Lavington', 'Nairobi CBD', 'Upper Hill',
    'Karen', 'Lang''ata', 'South C',
    'Kasarani', 'Roysambu',
    'Eastleigh', 'Buruburu',
    'Tigoni', 'Ruiru')),
  constraint events_coordinates check (
    (lat is null and lng is null) or (lat between -90 and 90 and lng between -180 and 180)),
  constraint events_price_type check (price_type in ('free', 'paid', 'donation')),
  constraint events_price_range check (price_kes between 0 and 1000000),
  constraint events_price_matches_type check (price_type = 'paid' or price_kes = 0),
  constraint events_capacity_range check (capacity is null or capacity between 1 and 100000),
  constraint events_visibility check (visibility in ('public', 'invite', 'group')),
  constraint events_status check (status in ('draft', 'live', 'cancelled')),
  constraint events_review_status check (review_status in ('pending_review', 'approved', 'changes_requested')),
  constraint events_ticket_url check (ticket_url is null or public.valid_external_url(ticket_url)),
  constraint events_payment_details_length check (char_length(payment_details) <= 500),
  constraint events_payment_details_safe check (public.payment_text_is_safe(payment_details))
);
create index events_organiser_idx on public.events (organiser_id, starts_at);
create index events_listing_idx on public.events (starts_at)
  where status = 'live' and visibility = 'public' and review_status = 'approved';
create index events_review_queue_idx on public.events (updated_at)
  where status = 'live' and review_status = 'pending_review';
create index events_place_idx on public.events (place_id) where place_id is not null;

-- Keep categories and audiences in step with CATEGORIES and AUDIENCES in web_app/js/data.js.
-- Moods come from mood_library, which can grow.
create table public.event_categories (
  event_id uuid not null references public.events (id) on delete cascade,
  category text not null,
  primary key (event_id, category),
  constraint event_categories_value check (category in (
    'Live Music', 'Nightlife', 'Outdoors', 'Food & Drink', 'Arts & Culture', 'Wellness', 'Workshops', 'Networking',
    'Markets', 'Theatre', 'Film & Talks', 'Sport'))
);
create table public.event_moods (
  event_id uuid not null references public.events (id) on delete cascade,
  mood     text not null references public.mood_library (name) on update cascade,
  primary key (event_id, mood)
);
create table public.event_audiences (
  event_id uuid not null references public.events (id) on delete cascade,
  audience text not null,
  primary key (event_id, audience),
  constraint event_audiences_value check (audience in ('solo', 'family', 'groups', 'beginners', 'pet', 'muslim'))
);
create index event_categories_value_idx on public.event_categories (category);
create index event_moods_value_idx on public.event_moods (mood);
create index event_audiences_value_idx on public.event_audiences (audience);

-- Invite codes for invite-only events ("only people with a direct link"). Team only.
create table public.event_access (
  event_id    uuid primary key references public.events (id) on delete cascade,
  invite_code text not null unique,
  rotated_at  timestamptz not null default now()
);

-- The reviewer's note. Kept off the events row because that row is public.
create table public.event_reviews (
  event_id    uuid primary key references public.events (id) on delete cascade,
  note        text not null default '',
  reviewed_at timestamptz not null default now(),
  constraint event_reviews_note_length check (char_length(note) <= 500)
);

-- Listed = what feeds, search and maps may show. 003_discovery.sql should filter with this rule.
create or replace function public.is_event_listed(p_event uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.events e
    where e.id = p_event and e.status = 'live' and e.review_status = 'approved' and e.visibility = 'public'
      and public.is_organiser_public(e.organiser_id))
$$;

-- Anyone may open a public, approved event that was published (live, or cancelled so people learn
-- it is off). An event waiting for review is not public.
create or replace function public.is_event_publicly_viewable(p_event uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.events e
    where e.id = p_event and e.status in ('live', 'cancelled') and e.published_at is not null
      and e.review_status = 'approved' and e.visibility = 'public' and public.is_organiser_public(e.organiser_id))
$$;

create or replace function public.can_view_event(p_event uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_event_publicly_viewable(p_event) or exists (
    select 1 from public.events e
    where e.id = p_event and public.can_read_organiser_private(e.organiser_id))
$$;

create or replace function public.can_manage_event(p_event uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.events e
    where e.id = p_event and public.can_manage_organiser_events(e.organiser_id))
$$;

-- May the caller change this event's content (tags)? Cancelled and finished events are frozen;
-- a published event is frozen while the organiser is not approved.
create or replace function public.can_edit_event_content(p_event uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.events e
    where e.id = p_event
      and public.can_manage_organiser_events(e.organiser_id)
      and (e.status = 'draft'
           or (e.status = 'live'
               and public.is_organiser_public(e.organiser_id)
               and coalesce(e.ends_at, e.starts_at + interval '3 hours') > now())))
$$;

-- May the caller add or edit photos on this event? Recap photos after the event are fine;
-- cancelled events are frozen.
create or replace function public.can_edit_event_media(p_event uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.events e
    where e.id = p_event and e.status <> 'cancelled' and public.can_manage_organiser_events(e.organiser_id))
$$;

-- ---------------------------------------------------------------------------
-- 5. Event rules
-- ---------------------------------------------------------------------------

-- What is still missing before an event may be live. Empty array = complete.
create or replace function public.event_missing_fields(e public.events)
returns text[]
language sql stable security definer
set search_path = ''
as $$
  select array_remove(array[
    case when char_length(btrim(e.title)) = 0 then 'title' end,
    case when char_length(btrim(e.hook)) = 0 then 'hook' end,
    case when e.starts_at is null then 'starts_at' end,
    case when e.neighbourhood is null then 'neighbourhood' end,
    case when e.capacity is null then 'capacity' end,
    case when e.price_type = 'paid' and e.price_kes <= 0 then 'price_kes' end,
    case when e.price_type = 'paid' and e.ticket_url is null and btrim(e.payment_details) = ''
         then 'ticket_url or payment_details' end,
    case when not exists (select 1 from public.event_categories c where c.event_id = e.id) then 'category' end,
    case when not exists (select 1 from public.event_moods m where m.event_id = e.id) then 'mood' end
  ], null)
$$;

-- Invariants for every writer, including administrators and server-side jobs.
create or replace function public.events_invariants()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  org_status   text;
  owner_status text;
  trusted      boolean;
  missing      text[];
begin
  if tg_op = 'INSERT' then
    -- Tags are separate rows, so an event cannot be complete at insert time.
    if new.status <> 'draft' then
      raise exception 'A new event must start as a draft' using errcode = 'check_violation';
    end if;
    new.published_at := null;
    new.cancelled_at := null;
    new.review_status := 'pending_review';
    new.revision := 1;
    return new;
  end if;

  if new.organiser_id <> old.organiser_id then
    raise exception 'An event cannot move to another organiser' using errcode = 'check_violation';
  end if;

  if new.status <> old.status
     and not ((old.status = 'draft' and new.status = 'live') or (old.status = 'live' and new.status = 'cancelled')) then
    raise exception 'Event status cannot change from % to %', old.status, new.status
      using errcode = 'check_violation', hint = 'Allowed: draft to live, live to cancelled.';
  end if;

  if old.status = 'draft' and new.status = 'live' then
    -- Verification before publishing. The row locks stop a suspension slipping in mid-publish.
    select o.status, p.status, o.review_trusted into org_status, owner_status, trusted
      from public.organisers o join public.profiles p on p.id = o.owner_id
     where o.id = new.organiser_id
       for share of o, p;
    if org_status is distinct from 'approved' or owner_status is distinct from 'active' then
      raise exception 'Only a verified organiser in good standing can publish'
        using errcode = 'insufficient_privilege';
    end if;
    new.published_at := now();
    -- Review is on by default. Only an administrator can mark an organiser as trusted.
    new.review_status := case when trusted then 'approved' else 'pending_review' end;
  else
    new.published_at := old.published_at;
    -- What people are told (what, when, where, the price, the ticket link, how to pay) is what was
    -- reviewed, so changing it sends an approved event back to review unless the organiser is trusted.
    if old.status = 'live' and old.review_status = 'approved' and new.review_status = 'approved'
       and (new.title, new.hook, new.about, new.starts_at, new.venue, new.neighbourhood, new.price_type, new.price_kes,
            new.ticket_url, new.payment_details)
           is distinct from
           (old.title, old.hook, old.about, old.starts_at, old.venue, old.neighbourhood, old.price_type, old.price_kes,
            old.ticket_url, old.payment_details)
       and not exists (select 1 from public.organisers o where o.id = new.organiser_id and o.review_trusted) then
      new.review_status := 'pending_review';
    end if;
  end if;

  -- A live event must stay complete. Only re-checked when a required field or the status changes,
  -- so unrelated writes (for example a deleted place setting place_id to null) never fail.
  if new.status = 'live' and (
       old.status <> 'live'
       or (new.title, new.hook, new.starts_at, new.neighbourhood, new.capacity, new.price_type, new.price_kes,
           new.visibility, new.ticket_url, new.payment_details)
          is distinct from
          (old.title, old.hook, old.starts_at, old.neighbourhood, old.capacity, old.price_type, old.price_kes,
           old.visibility, old.ticket_url, old.payment_details)
     ) then
    missing := public.event_missing_fields(new);
    if cardinality(missing) > 0 then
      raise exception 'Event is not ready to be live. Missing: %', array_to_string(missing, ', ')
        using errcode = 'check_violation';
    end if;
    if new.visibility = 'group' then
      -- Design hook: group-only needs a target group, and Communities is out of the MVP.
      -- Remove this block when a groups table and its read policy exist.
      raise exception 'Group-only events cannot be published until groups exist'
        using errcode = 'check_violation';
    end if;
  end if;

  if old.status = 'live' and new.status = 'cancelled' then
    new.cancelled_at := now();
  else
    new.cancelled_at := old.cancelled_at;
  end if;

  new.revision := old.revision + 1;
  new.updated_at := now();
  return new;
end
$$;

-- Extra limits for direct API users.
create or replace function public.events_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if new.review_status is distinct from old.review_status then
    raise exception 'Only the review process can change review status' using errcode = 'insufficient_privilege';
  end if;

  if old.status = 'cancelled' then
    raise exception 'A cancelled event cannot be changed. Create a new one instead.'
      using errcode = 'check_violation';
  end if;

  if old.status = 'live' then
    -- Without an end time an event counts as over 3 hours after it starts (same rule as 003).
    if coalesce(old.ends_at, old.starts_at + interval '3 hours') <= now() then
      raise exception 'A finished event cannot be changed' using errcode = 'check_violation';
    end if;
    if new.status = 'live' then
      if not public.is_organiser_public(old.organiser_id) then
        raise exception 'While your account is not approved, a published event can only be cancelled'
          using errcode = 'insufficient_privilege';
      end if;
      if new.starts_at is distinct from old.starts_at and new.starts_at <= now() then
        raise exception 'A live event cannot be moved into the past' using errcode = 'check_violation';
      end if;
    end if;
  end if;

  if old.status = 'draft' and new.status = 'live' and new.starts_at <= now() then
    raise exception 'The start time must be in the future' using errcode = 'check_violation';
  end if;

  return new;
end
$$;

-- Trigger names set the order: events_a_guard runs before events_b_invariants.
create trigger events_a_guard before update on public.events
  for each row execute function public.events_guard();
create trigger events_b_invariants before insert or update on public.events
  for each row execute function public.events_invariants();

-- Trail for fraud checks: every change to where a published event sends people or their money.
-- The ticket link is recorded; payment text is only flagged as changed (it may name a phone number).
-- LEGAL REVIEW: decide whether the old payment text should be kept for investigations, and how long.
create or replace function public.log_payment_field_changes()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.log_audit('event.payment_fields_changed', 'event', new.id::text,
    jsonb_build_object(
      'ticket_url_from', old.ticket_url, 'ticket_url_to', new.ticket_url,
      'payment_details_changed', new.payment_details is distinct from old.payment_details,
      'review_status', new.review_status));
  return null;
end
$$;
create trigger events_d_payment_audit after update on public.events
  for each row when (old.status = 'live'
    and (old.ticket_url is distinct from new.ticket_url or old.payment_details is distinct from new.payment_details))
  execute function public.log_payment_field_changes();

-- A note from an earlier review no longer applies once the event is waiting again.
create or replace function public.events_clear_review_note()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.event_reviews where event_id = new.id;
  return null;
end
$$;
create trigger events_e_clear_review_note after update on public.events
  for each row when (old.review_status is distinct from new.review_status and new.review_status = 'pending_review')
  execute function public.events_clear_review_note();

-- A live event must always keep at least one category and one mood. Deferred to commit,
-- so tags can be replaced inside one transaction (see set_event_tags).
create or replace function public.events_require_tags()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.events e where e.id = old.event_id and e.status = 'live')
     and (not exists (select 1 from public.event_categories c where c.event_id = old.event_id)
          or not exists (select 1 from public.event_moods m where m.event_id = old.event_id)) then
    raise exception 'A live event needs at least one category and one mood' using errcode = 'check_violation';
  end if;
  return null;
end
$$;
create constraint trigger event_categories_keep_one after delete or update on public.event_categories
  deferrable initially deferred for each row execute function public.events_require_tags();
create constraint trigger event_moods_keep_one after delete or update on public.event_moods
  deferrable initially deferred for each row execute function public.events_require_tags();

-- Every invite-only event gets a hard-to-guess code the first time it goes live.
create or replace function public.events_issue_invite_code()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.status = 'live' and new.visibility = 'invite' then
    insert into public.event_access (event_id, invite_code)
    values (new.id, replace(gen_random_uuid()::text, '-', ''))
    on conflict (event_id) do nothing;
  end if;
  return null;
end
$$;
create trigger events_c_invite_code after update on public.events
  for each row execute function public.events_issue_invite_code();

-- ---------------------------------------------------------------------------
-- 6. Media (organiser avatar, cover, gallery; event photos)
-- ---------------------------------------------------------------------------

-- Limits: 5 MB per file; JPEG, PNG or WebP; 1 avatar; 1 cover; 12 gallery photos;
-- 6 photos per event; 200 files per organiser.
create table public.media (
  id            uuid primary key default gen_random_uuid(),
  organiser_id  uuid not null references public.organisers (id) on delete cascade,
  event_id      uuid,
  role          text not null,
  storage_path  text not null unique,          -- "<organiser_id>/<file>" in bucket organiser-media
  mime_type     text not null,
  byte_size     integer not null,
  width         integer,
  height        integer,
  alt_text      text not null default '',
  sort_order    integer not null default 0,
  hidden        boolean not null default false, -- moderation
  hidden_reason text,
  created_at    timestamptz not null default now(),
  constraint media_event_same_organiser foreign key (event_id, organiser_id)
    references public.events (id, organiser_id) on delete cascade,
  constraint media_role check (role in ('avatar', 'cover', 'gallery', 'event')),
  constraint media_event_role check ((role = 'event') = (event_id is not null)),
  constraint media_path_in_own_folder check (
    storage_path ~ ('^' || organiser_id::text || '/[A-Za-z0-9_-]{1,80}\.(jpg|jpeg|png|webp)$')),
  constraint media_mime check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  constraint media_byte_size check (byte_size between 1 and 5242880),
  constraint media_dimensions check (
    (width is null or width between 1 and 8000) and (height is null or height between 1 and 8000)),
  constraint media_alt_length check (char_length(alt_text) <= 160)
);
create unique index media_one_avatar on public.media (organiser_id) where role = 'avatar';
create unique index media_one_cover on public.media (organiser_id) where role = 'cover';
create index media_organiser_idx on public.media (organiser_id, role, sort_order);
create index media_event_idx on public.media (event_id) where event_id is not null;

create or replace function public.media_limits()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  -- Runs AFTER insert, so Row Level Security has already refused anyone who may not add this row.
  -- One uploader at a time per organiser, so two parallel inserts cannot both pass the count.
  perform pg_advisory_xact_lock(hashtextextended('media:' || new.organiser_id::text, 0));
  if new.role = 'gallery'
     and (select count(*) from public.media m where m.organiser_id = new.organiser_id and m.role = 'gallery') > 12 then
    raise exception 'A gallery holds at most 12 photos' using errcode = 'check_violation';
  end if;
  if new.role = 'event'
     and (select count(*) from public.media m where m.event_id = new.event_id) > 6 then
    raise exception 'An event holds at most 6 photos' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.media m where m.organiser_id = new.organiser_id) > 200 then
    raise exception 'This organiser has reached the limit of 200 files' using errcode = 'check_violation';
  end if;
  return null;
end
$$;
create trigger media_limits after insert on public.media
  for each row execute function public.media_limits();

-- Rows vanish by delete or cascade (event, organiser or account removed). SQL cannot safely delete
-- the file itself, so the path goes on 001's queue for a server job that uses the Storage API.
create or replace function public.queue_media_cleanup()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into private.storage_cleanup (bucket_id, object_name) values ('organiser-media', old.storage_path);
  return null;
end
$$;
create trigger media_cleanup after delete on public.media
  for each row execute function public.queue_media_cleanup();

-- ---------------------------------------------------------------------------
-- 7. Follows and waitlist hooks
-- ---------------------------------------------------------------------------

-- Who follows whom is private to the follower. Organisers only ever see a suppressed count.
create table public.follows (
  user_id      uuid not null references public.profiles (id) on delete cascade,
  organiser_id uuid not null references public.organisers (id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (user_id, organiser_id)
);
create index follows_organiser_idx on public.follows (organiser_id, created_at);

-- Hook for waitlists (free events only: the app does not know how many paid places have sold).
-- Whether an event is full depends on RSVPs (003_discovery.sql):
-- 003 should call waitlist_offer_next() when a place frees up.
create table public.event_waitlist (
  event_id   uuid not null references public.events (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  guests     integer not null default 1,
  status     text not null default 'waiting',
  created_at timestamptz not null default now(),
  offered_at timestamptz,
  primary key (event_id, user_id),
  constraint event_waitlist_guests check (guests between 1 and 6),
  constraint event_waitlist_status check (status in ('waiting', 'offered', 'converted', 'withdrawn'))
);
create index event_waitlist_queue_idx on public.event_waitlist (event_id, created_at) where status = 'waiting';

create or replace function public.event_accepts_waitlist(p_event uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_event_listed(p_event) and exists (
    select 1 from public.events e
    where e.id = p_event and e.waitlist_enabled and e.price_type = 'free' and e.starts_at > now())
$$;

-- ---------------------------------------------------------------------------
-- 8. Guard triggers for organisers, members and the waitlist
-- ---------------------------------------------------------------------------

create or replace function public.organisers_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Column grants already block these for API users; this is the second lock.
  if current_user in ('anon', 'authenticated')
     and (new.id, new.owner_id, new.handle, new.status, new.verified_at, new.review_trusted, new.created_at)
         is distinct from (old.id, old.owner_id, old.handle, old.status, old.verified_at, old.review_trusted, old.created_at) then
    raise exception 'Owner, handle and verification cannot be changed here' using errcode = 'insufficient_privilege';
  end if;
  new.updated_at := now();
  return new;
end
$$;
create trigger organisers_guard before update on public.organisers
  for each row execute function public.organisers_guard();

create or replace function public.organiser_members_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'invited' then
      raise exception 'A member must accept an invitation first' using errcode = 'insufficient_privilege';
    end if;
    new.created_at := now();
    return new;
  end if;
  if (new.organiser_id, new.user_id, new.created_at) is distinct from (old.organiser_id, old.user_id, old.created_at) then
    raise exception 'Membership identity cannot be changed' using errcode = 'insufficient_privilege';
  end if;
  if old.user_id = auth.uid() then
    -- The invited person may only accept. They cannot grant themselves anything.
    if (new.can_manage_events, new.can_view_analytics, new.can_manage_groups)
       is distinct from (old.can_manage_events, old.can_view_analytics, old.can_manage_groups)
       or not (old.status = 'invited' and new.status = 'active') then
      raise exception 'You can only accept your invitation' using errcode = 'insufficient_privilege';
    end if;
  elsif new.status <> old.status then
    raise exception 'Only the invited person can accept' using errcode = 'insufficient_privilege';
  end if;
  return new;
end
$$;
create trigger organiser_members_guard before insert or update on public.organiser_members
  for each row execute function public.organiser_members_guard();

create or replace function public.event_waitlist_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'waiting';
    new.created_at := now();
    new.offered_at := null;
    return new;
  end if;
  if (new.event_id, new.user_id, new.offered_at) is distinct from (old.event_id, old.user_id, old.offered_at) then
    raise exception 'Waitlist identity cannot be changed' using errcode = 'insufficient_privilege';
  end if;
  new.created_at := old.created_at;
  if new.status <> old.status then
    if new.status = 'withdrawn' then
      return new;
    elsif new.status = 'waiting' and old.status = 'withdrawn' and public.event_accepts_waitlist(new.event_id) then
      new.created_at := now();  -- re-joining goes to the back of the queue
      return new;
    end if;
    raise exception 'You can only leave or re-join the waitlist' using errcode = 'insufficient_privilege';
  end if;
  return new;
end
$$;
create trigger event_waitlist_guard before insert or update on public.event_waitlist
  for each row execute function public.event_waitlist_guard();

-- A verified name is what people trust, so a change after verification is written to the audit log
-- (impersonation check). Renaming does not reset verification in the MVP.
create or replace function public.log_organiser_changes()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if old.verified_at is not null and (new.name is distinct from old.name or new.kind is distinct from old.kind) then
    perform private.log_audit('organiser.renamed', 'organiser', new.id::text,
      jsonb_build_object('from', old.name, 'to', new.name, 'from_kind', old.kind, 'to_kind', new.kind));
  end if;
  return null;
end
$$;
create trigger organisers_log_changes after update on public.organisers
  for each row execute function public.log_organiser_changes();

-- ---------------------------------------------------------------------------
-- 9. Actions (RPC)
-- ---------------------------------------------------------------------------

-- A member becomes an organiser as well. Starts as pending: nothing is public until verified.
create or replace function public.apply_as_organiser(
  p_handle text, p_name text, p_kind text, p_statement text,
  p_bio text default '', p_city text default 'Nairobi', p_links jsonb default '{}'::jsonb)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  if not public.is_active_user() then
    raise exception 'Sign in with an active account to apply' using errcode = 'insufficient_privilege';
  end if;
  insert into public.organisers (owner_id, handle, name, kind, bio, city, links, status)
  values (auth.uid(), lower(btrim(p_handle)), btrim(p_name), p_kind, coalesce(btrim(p_bio), ''),
          coalesce(nullif(btrim(p_city), ''), 'Nairobi'), coalesce(p_links, '{}'::jsonb), 'pending')
  returning id into new_id;
  insert into public.organiser_applications (organiser_id, statement) values (new_id, btrim(p_statement));
  return new_id;
end
$$;

-- After a rejection the owner may update the statement and send it again. The handle stays.
create or replace function public.resubmit_organiser_application(p_organiser uuid, p_statement text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.can_manage_organiser_profile(p_organiser) then
    raise exception 'Only the owner can do this' using errcode = 'insufficient_privilege';
  end if;
  update public.organisers set status = 'pending' where id = p_organiser and status = 'rejected';
  if not found then
    raise exception 'Only a rejected application can be sent again' using errcode = 'check_violation';
  end if;
  update public.organiser_applications
     set statement = btrim(p_statement), submitted_at = now(),
         decision_reason = null, decided_at = null
   where organiser_id = p_organiser;
end
$$;

-- The caller's own organiser(s) and memberships. owner_id itself is never exposed through the API.
create or replace function public.my_organisers()
returns table (organiser_id uuid, handle text, name text, status text, relationship text, membership_status text,
               can_manage_events boolean, can_view_analytics boolean, can_manage_groups boolean, review_trusted boolean)
language sql stable security definer
set search_path = ''
as $$
  select o.id, o.handle, o.name, o.status, 'owner', 'active', true, true, true, o.review_trusted
    from public.organisers o where o.owner_id = auth.uid()
  union all
  select o.id, o.handle, o.name, o.status, 'member', m.status,
         m.can_manage_events, m.can_view_analytics, m.can_manage_groups, o.review_trusted
    from public.organiser_members m join public.organisers o on o.id = m.organiser_id
   where m.user_id = auth.uid()
$$;

-- Replaces all tags of an event in one transaction. Runs as the caller, so RLS still applies.
create or replace function public.set_event_tags(
  p_event uuid, p_categories text[], p_moods text[], p_audiences text[] default '{}')
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not public.can_edit_event_content(p_event) then
    raise exception 'You cannot change this event' using errcode = 'insufficient_privilege';
  end if;
  delete from public.event_categories where event_id = p_event;
  delete from public.event_moods where event_id = p_event;
  delete from public.event_audiences where event_id = p_event;
  insert into public.event_categories select p_event, v from (select distinct unnest(p_categories) as v) s;
  insert into public.event_moods select p_event, v from (select distinct unnest(p_moods) as v) s;
  insert into public.event_audiences select p_event, v from (select distinct unnest(p_audiences) as v) s;
end
$$;

create or replace function public.publish_event(p_event uuid)
returns public.events
language plpgsql
set search_path = ''
as $$
declare
  result public.events;
begin
  update public.events set status = 'live' where id = p_event and status = 'draft' returning * into result;
  if result.id is null then
    raise exception 'No draft you can publish was found' using errcode = 'insufficient_privilege';
  end if;
  return result;
end
$$;

create or replace function public.cancel_event(p_event uuid, p_reason text default null)
returns public.events
language plpgsql
set search_path = ''
as $$
declare
  result public.events;
begin
  update public.events set status = 'cancelled', cancel_reason = nullif(btrim(p_reason), '')
   where id = p_event and status = 'live' returning * into result;
  if result.id is null then
    raise exception 'No live event you can cancel was found' using errcode = 'insufficient_privilege';
  end if;
  return result;
end
$$;

-- After "changes requested", the organiser fixes the event and sends it back.
create or replace function public.resubmit_event(p_event uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.can_edit_event_content(p_event) then
    raise exception 'You cannot change this event' using errcode = 'insufficient_privilege';
  end if;
  update public.events set review_status = 'pending_review'
   where id = p_event and status = 'live' and review_status = 'changes_requested';
  if not found then
    raise exception 'Only an event with requested changes can be sent back' using errcode = 'check_violation';
  end if;
end
$$;

create or replace function public.suggest_mood(p_organiser uuid, p_name text, p_cluster text default null, p_note text default '')
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  new_id uuid;
  wanted text := btrim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g'));
begin
  if not public.can_manage_organiser_events(p_organiser) then
    raise exception 'You cannot suggest moods for this organiser' using errcode = 'insufficient_privilege';
  end if;
  perform 1 from public.organisers o where o.id = p_organiser and o.status in ('pending', 'approved') for update;
  if not found then
    raise exception 'This organiser account cannot suggest moods' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from public.mood_library m where lower(m.name) = lower(wanted)) then
    raise exception 'That mood is already in the library' using errcode = 'unique_violation';
  end if;
  if (select count(*) from public.mood_suggestions s where s.organiser_id = p_organiser and s.status = 'pending') >= 5 then
    raise exception 'At most 5 suggestions can be waiting at once' using errcode = 'check_violation';
  end if;
  insert into public.mood_suggestions (organiser_id, suggested_by, name, cluster_id, note)
  values (p_organiser, auth.uid(), wanted, p_cluster, coalesce(btrim(p_note), '')) returning id into new_id;
  return new_id;
end
$$;

-- Opening an invite-only event by its link. Returns NULL for a wrong code, so ids cannot be probed.
create or replace function public.get_invite_event(p_event uuid, p_code text)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select to_jsonb(e) || jsonb_build_object(
           'categories', coalesce((select jsonb_agg(c.category order by c.category) from public.event_categories c where c.event_id = e.id), '[]'::jsonb),
           'moods', coalesce((select jsonb_agg(m.mood order by m.mood) from public.event_moods m where m.event_id = e.id), '[]'::jsonb),
           'audiences', coalesce((select jsonb_agg(a.audience order by a.audience) from public.event_audiences a where a.event_id = e.id), '[]'::jsonb))
    from public.events e join public.event_access x on x.event_id = e.id
   where e.id = p_event and x.invite_code = p_code
     and e.visibility = 'invite' and e.status in ('live', 'cancelled') and e.review_status = 'approved'
     and public.is_organiser_public(e.organiser_id)
$$;

create or replace function public.rotate_invite_code(p_event uuid)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  code text := replace(gen_random_uuid()::text, '-', '');
begin
  if not public.can_manage_event(p_event) then
    raise exception 'You cannot change this event' using errcode = 'insufficient_privilege';
  end if;
  update public.event_access set invite_code = code, rotated_at = now() where event_id = p_event;
  if not found then
    raise exception 'This event has no invite link' using errcode = 'check_violation';
  end if;
  return code;
end
$$;

-- Follower count: public for verified organisers, and for the team. NULL means "fewer than 5".
-- Suspended accounts and members who switched off include_in_aggregates are not counted.
create or replace function public.organiser_follower_count(p_organiser uuid)
returns integer
language sql stable security definer
set search_path = ''
as $$
  select case
    when public.is_organiser_public(p_organiser) or public.can_read_organiser_private(p_organiser) then
      public.suppress_small_count((
        select count(*) from public.follows f join public.profiles p on p.id = f.user_id
         where f.organiser_id = p_organiser and p.status = 'active'
           and not exists (select 1 from public.member_preferences mp
                            where mp.user_id = f.user_id and not mp.include_in_aggregates)))
    else 0
  end
$$;

-- Waitlist size for the team (people waiting). NULL means "fewer than 5". Names are never returned.
create or replace function public.event_waitlist_count(p_event uuid)
returns integer
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.events e
                  where e.id = p_event and public.can_read_organiser_private(e.organiser_id)) then
    raise exception 'Not your event' using errcode = 'insufficient_privilege';
  end if;
  return public.suppress_small_count((
    select count(*) from public.event_waitlist w join public.profiles p on p.id = w.user_id
     where w.event_id = p_event and w.status = 'waiting' and p.status = 'active'
       and not exists (select 1 from public.member_preferences mp
                        where mp.user_id = w.user_id and not mp.include_in_aggregates)));
end
$$;

-- Server hook only (not callable from the browser). 003 calls this from its own SECURITY DEFINER
-- RSVP-cancel path. Marks the longest-waiting person as offered and returns their id.
create or replace function public.waitlist_offer_next(p_event uuid)
returns uuid
language sql security definer
set search_path = ''
as $$
  update public.event_waitlist w set status = 'offered', offered_at = now()
   where (w.event_id, w.user_id) in (
     select q.event_id, q.user_id from public.event_waitlist q
      where q.event_id = p_event and q.status = 'waiting'
      order by q.created_at, q.user_id limit 1 for update skip locked)
  returning w.user_id
$$;

-- Places an organiser runs (approved claims only), for the public business page.
create or replace function public.organiser_places(p_organiser uuid)
returns setof public.places
language sql stable security definer
set search_path = ''
as $$
  select p.* from public.places p
    join public.place_claims c on c.place_id = p.id
   where c.organiser_id = p_organiser and c.status = 'approved' and p.listed
     and (public.is_organiser_public(p_organiser) or public.can_read_organiser_private(p_organiser))
$$;

create or replace function public.claim_place(p_organiser uuid, p_place uuid, p_note text default '')
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  if not public.can_manage_organiser_profile(p_organiser) then
    raise exception 'Only the owner can claim a place' using errcode = 'insufficient_privilege';
  end if;
  -- Locking the organiser row serialises its claims, so the pending limit holds under concurrency.
  perform 1 from public.organisers o where o.id = p_organiser and o.status in ('pending', 'approved') for update;
  if not found then
    raise exception 'This organiser account cannot claim places' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.places p where p.id = p_place and p.listed) then
    raise exception 'Place not found' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from public.place_claims c
              where c.place_id = p_place and c.organiser_id = p_organiser and c.status = 'approved') then
    raise exception 'You already hold this place' using errcode = 'unique_violation';
  end if;
  if (select count(*) from public.place_claims c where c.organiser_id = p_organiser and c.status = 'pending') >= 3 then
    raise exception 'At most 3 place claims can be waiting at once' using errcode = 'check_violation';
  end if;
  insert into public.place_claims (place_id, organiser_id, claimant_id, note)
  values (p_place, p_organiser, auth.uid(), coalesce(btrim(p_note), '')) returning id into new_id;
  return new_id;
end
$$;

-- The owner can withdraw a waiting claim, or give up an approved one.
create or replace function public.withdraw_place_claim(p_claim uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.place_claims c set status = 'withdrawn', decided_at = now()
   where c.id = p_claim and c.status in ('pending', 'approved')
     and public.can_manage_organiser_profile(c.organiser_id);
  if not found then
    raise exception 'No claim you can withdraw was found' using errcode = 'insufficient_privilege';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 10. Administrator actions
-- Each one checks the caller, changes the row, writes 001's moderation record (which also writes
-- the audit log) and tells the owner. p_report_id links the action to a report when there is one.
-- ---------------------------------------------------------------------------

create or replace function public.admin_set_organiser_status(
  p_organiser uuid, p_status text, p_reason text default '', p_report_id uuid default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  old_status text;
  owner      uuid;
  reason     text := btrim(coalesce(p_reason, ''));
  act        text;
begin
  perform private.require_admin();
  select o.status, o.owner_id into old_status, owner from public.organisers o where o.id = p_organiser for update;
  if old_status is null then
    raise exception 'Organiser not found' using errcode = 'no_data_found';
  end if;
  if owner = auth.uid() then
    raise exception 'An administrator cannot decide on their own organiser account' using errcode = 'insufficient_privilege';
  end if;
  act := case
    when old_status = 'pending'   and p_status = 'approved'  then 'approve_organiser'
    when old_status = 'pending'   and p_status = 'rejected'  then 'reject_organiser'
    when old_status = 'rejected'  and p_status = 'approved'  then 'approve_organiser'
    when old_status = 'approved'  and p_status = 'suspended' then 'suspend_organiser'
    when old_status = 'suspended' and p_status = 'approved'  then 'reinstate_organiser'
  end;
  if act is null then
    raise exception 'Cannot change organiser status from % to %', old_status, p_status using errcode = 'check_violation';
  end if;
  if p_status in ('rejected', 'suspended') and char_length(reason) < 5 then
    raise exception 'Give a reason of at least 5 characters' using errcode = 'check_violation';
  end if;
  if char_length(reason) > 300 then
    raise exception 'Keep the reason under 300 characters' using errcode = 'check_violation';
  end if;
  update public.organisers
     set status = p_status,
         review_trusted = review_trusted and p_status = 'approved',
         verified_at = case when p_status = 'approved' then coalesce(verified_at, now()) else verified_at end
   where id = p_organiser;
  update public.organiser_applications
     set decision_reason = nullif(reason, ''), decided_at = now()
   where organiser_id = p_organiser;
  perform private.record_moderation('organiser', p_organiser, act, reason, p_report_id);
  perform private.notify_user(owner, 'organiser',
    case act when 'approve_organiser' then 'Your organiser account is verified'
             when 'reject_organiser' then 'Your organiser application was not approved'
             when 'suspend_organiser' then 'Your organiser account is suspended'
             else 'Your organiser account is active again' end,
    case when p_status = 'approved' then 'You can publish events.' else 'Reason: ' || reason end,
    '#/organizer');
end
$$;

-- Event review. p_seen_revision is the events.revision the reviewer was looking at: approval is
-- refused if the row changed in the meantime, so nobody can swap a ticket link between the read and
-- the click. (A counter, not a timestamp: two writes can share a timestamp.) Tags and photos are
-- separate rows and are not covered by the revision.
create or replace function public.admin_review_event(
  p_event uuid, p_decision text, p_reason text default '', p_seen_revision integer default null,
  p_report_id uuid default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  e      public.events;
  reason text := btrim(coalesce(p_reason, ''));
  owner  uuid;
begin
  perform private.require_admin();
  select * into e from public.events where id = p_event for update;
  if e.id is null or e.status <> 'live' then
    raise exception 'No live event found' using errcode = 'no_data_found';
  end if;
  if public.owns_organiser(e.organiser_id) then
    raise exception 'An administrator cannot review their own event' using errcode = 'insufficient_privilege';
  end if;
  if not coalesce((p_decision = 'approved' and e.review_status in ('pending_review', 'changes_requested'))
               or (p_decision = 'changes_requested' and e.review_status in ('pending_review', 'approved')), false) then
    raise exception 'Cannot change review status from % to %', e.review_status, p_decision using errcode = 'check_violation';
  end if;
  if p_decision = 'approved' and p_seen_revision is distinct from e.revision then
    raise exception 'The event changed after you opened it. Read it again.' using errcode = 'serialization_failure';
  end if;
  if char_length(reason) > 500 or (p_decision = 'changes_requested' and char_length(reason) < 5) then
    raise exception 'Say what needs to change, in 5 to 500 characters' using errcode = 'check_violation';
  end if;
  update public.events set review_status = p_decision where id = p_event;
  insert into public.event_reviews (event_id, note, reviewed_at) values (p_event, reason, now())
    on conflict (event_id) do update set note = excluded.note, reviewed_at = excluded.reviewed_at;
  perform private.record_moderation('event', p_event, 'note', reason, p_report_id, 'review: ' || p_decision);
  select o.owner_id into owner from public.organisers o where o.id = e.organiser_id;
  perform private.notify_user(owner, 'organiser',
    case p_decision when 'approved' then 'Approved: ' || e.title else 'Changes requested: ' || e.title end,
    case p_decision when 'approved' then 'Your event can now be seen.' else reason end, '#/organizer');
end
$$;

-- Trusted organisers skip review for events published (or re-priced) from now on.
-- Events already waiting stay in the queue.
create or replace function public.admin_set_organiser_trusted(p_organiser uuid, p_trusted boolean, p_reason text default '')
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  reason text := btrim(coalesce(p_reason, ''));
begin
  perform private.require_admin();
  if public.owns_organiser(p_organiser) then
    raise exception 'An administrator cannot decide on their own organiser account' using errcode = 'insufficient_privilege';
  end if;
  if p_trusted is null or char_length(reason) not between 5 and 500 then
    raise exception 'Give a reason of 5 to 500 characters' using errcode = 'check_violation';
  end if;
  update public.organisers set review_trusted = p_trusted
   where id = p_organiser and (not p_trusted or status = 'approved');
  if not found then
    raise exception 'Only a verified organiser can be trusted' using errcode = 'check_violation';
  end if;
  -- No reason is passed to the shared record: it could be shown to the organiser.
  perform private.record_moderation('organiser', p_organiser, 'note', '', null,
    case when p_trusted then 'review: trusted. ' else 'review: not trusted. ' end || reason);
end
$$;

-- Approving adds the mood to the library. The admin may tidy the name or move it to another cluster.
create or replace function public.admin_decide_mood_suggestion(
  p_suggestion uuid, p_decision text, p_reason text default '', p_name text default null, p_cluster text default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  s      public.mood_suggestions;
  reason text := btrim(coalesce(p_reason, ''));
  final  text;
  owner  uuid;
begin
  perform private.require_admin();
  select * into s from public.mood_suggestions where id = p_suggestion for update;
  if s.id is null or s.status <> 'pending' then
    raise exception 'No waiting suggestion found' using errcode = 'no_data_found';
  end if;
  if not coalesce(p_decision in ('approved', 'declined'), false) then
    raise exception 'Decide approved or declined' using errcode = 'check_violation';
  end if;
  if p_decision = 'declined' and char_length(reason) < 5 then
    raise exception 'Give a reason of at least 5 characters' using errcode = 'check_violation';
  end if;
  final := coalesce(nullif(btrim(p_name), ''), s.name);
  if p_decision = 'approved' then
    if coalesce(p_cluster, s.cluster_id) is null then
      raise exception 'Choose a cluster for the new mood' using errcode = 'check_violation';
    end if;
    -- Each suggestion is decided on its own, so every organiser is told what happened to theirs.
    insert into public.mood_library (name, cluster_id) values (final, coalesce(p_cluster, s.cluster_id));
  end if;
  update public.mood_suggestions
     set status = p_decision, decided_at = now(), decision_reason = nullif(reason, '')
   where id = s.id;
  perform private.log_audit('mood.suggestion_' || p_decision, 'mood_suggestion', s.id::text,
    jsonb_build_object('suggested', s.name, 'final', case when p_decision = 'approved' then final end));
  select o.owner_id into owner from public.organisers o where o.id = s.organiser_id;
  perform private.notify_user(owner, 'organiser',
    case p_decision when 'approved' then 'New mood added: ' || final else 'Mood not added: ' || s.name end,
    case p_decision when 'approved' then 'You can now use it on your events.' else reason end, '#/organizer');
end
$$;

-- Moderation: take a live event down. It stays on record as cancelled.
create or replace function public.admin_cancel_event(p_event uuid, p_reason text, p_report_id uuid default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  reason text := btrim(coalesce(p_reason, ''));
  owner  uuid;
  title  text;
begin
  perform private.require_admin();
  if char_length(reason) not between 5 and 300 then
    raise exception 'Give a reason of 5 to 300 characters' using errcode = 'check_violation';
  end if;
  select o.owner_id, e.title into owner, title
    from public.events e join public.organisers o on o.id = e.organiser_id where e.id = p_event;
  update public.events set status = 'cancelled', cancel_reason = reason
   where id = p_event and status = 'live';
  if not found then
    raise exception 'No live event found' using errcode = 'no_data_found';
  end if;
  perform private.record_moderation('event', p_event, 'cancel_event', reason, p_report_id);
  perform private.notify_user(owner, 'moderation', 'An event was taken down: ' || title,
    'Reason: ' || reason, '#/organizer');
end
$$;

create or replace function public.admin_set_media_hidden(
  p_media uuid, p_hidden boolean, p_reason text default '', p_report_id uuid default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  reason text := btrim(coalesce(p_reason, ''));
  owner  uuid;
begin
  perform private.require_admin();
  if p_hidden and char_length(reason) not between 5 and 300 then
    raise exception 'Give a reason of 5 to 300 characters' using errcode = 'check_violation';
  end if;
  update public.media set hidden = p_hidden, hidden_reason = case when p_hidden then reason end
   where id = p_media;
  if not found then
    raise exception 'Media not found' using errcode = 'no_data_found';
  end if;
  perform private.record_moderation('media', p_media,
    case when p_hidden then 'hide_content' else 'restore_content' end, reason, p_report_id);
  select o.owner_id into owner from public.media m join public.organisers o on o.id = m.organiser_id where m.id = p_media;
  perform private.notify_user(owner, 'moderation',
    case when p_hidden then 'A photo was hidden' else 'A photo is visible again' end,
    case when p_hidden then 'Reason: ' || reason else '' end, '#/organizer');
end
$$;

create or replace function public.admin_decide_place_claim(
  p_claim uuid, p_decision text, p_reason text default '', p_report_id uuid default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  c      public.place_claims;
  reason text := btrim(coalesce(p_reason, ''));
  owner  uuid;
begin
  perform private.require_admin();
  select * into c from public.place_claims where id = p_claim for update;
  if c.id is null then
    raise exception 'Claim not found' using errcode = 'no_data_found';
  end if;
  if public.owns_organiser(c.organiser_id) then
    raise exception 'An administrator cannot decide on their own claim' using errcode = 'insufficient_privilege';
  end if;
  if not coalesce((c.status = 'pending' and p_decision in ('approved', 'rejected'))
               or (c.status = 'approved' and p_decision = 'revoked'), false) then
    raise exception 'Cannot change a claim from % to %', c.status, p_decision using errcode = 'check_violation';
  end if;
  if p_decision = 'approved' and not public.is_organiser_public(c.organiser_id) then
    raise exception 'Verify the organiser before approving a place claim' using errcode = 'check_violation';
  end if;
  if p_decision <> 'approved' and char_length(reason) < 5 then
    raise exception 'Give a reason of at least 5 characters' using errcode = 'check_violation';
  end if;
  update public.place_claims
     set status = p_decision, decided_at = now(), decision_reason = nullif(reason, '')
   where id = p_claim;
  -- 001's action list has no "revoke"; a revocation is logged as a rejection with a note.
  perform private.record_moderation('place', c.place_id,
    case when p_decision = 'approved' then 'approve_place_claim' else 'reject_place_claim' end,
    reason, p_report_id, 'claim ' || c.id::text || ' ' || p_decision);
  select o.owner_id into owner from public.organisers o where o.id = c.organiser_id;
  perform private.notify_user(owner, 'organiser', 'Your place claim was ' || p_decision,
    case when reason = '' then '' else 'Reason: ' || reason end, '#/organizer/settings');
end
$$;

-- ---------------------------------------------------------------------------
-- 11. Storage (bucket organiser-media, private)
-- ---------------------------------------------------------------------------

-- Private bucket: a photo is readable only while a visible media row allows it, so drafts,
-- hidden (moderated) photos and unverified organisers stay private. The client uses signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('organiser-media', 'organiser-media', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- The organiser id at the start of a well-formed object name, otherwise NULL.
create or replace function public.media_object_organiser(p_name text)
returns uuid
language sql immutable
set search_path = ''
as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]{1,80}\.(jpg|jpeg|png|webp)$'
    then substring(p_name from 1 for 36)::uuid
  end
$$;

create or replace function public.can_read_media_object(p_name text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.media_object_organiser(p_name) is not null and (
    public.can_read_organiser_private(public.media_object_organiser(p_name))
    or exists (
      select 1 from public.media m
       where m.storage_path = p_name and not m.hidden
         and case when m.role = 'event' then public.is_event_publicly_viewable(m.event_id)
                  else public.is_organiser_public(m.organiser_id) end))
$$;

-- Upload: event-tool members and the owner, inside their own folder, up to 200 objects.
create or replace function public.can_upload_media_object(p_name text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.media_object_organiser(p_name) is not null
     and public.can_manage_organiser_events(public.media_object_organiser(p_name))
     and (select count(*) from storage.objects s
           where s.bucket_id = 'organiser-media'
             and s.name like public.media_object_organiser(p_name)::text || '/%') < 200
$$;

-- Delete: as upload, but a file in use as avatar, cover or gallery photo needs the owner.
create or replace function public.can_delete_media_object(p_name text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.media_object_organiser(p_name) is not null
     and public.can_manage_organiser_events(public.media_object_organiser(p_name))
     and (public.can_manage_organiser_profile(public.media_object_organiser(p_name))
          or not exists (select 1 from public.media m where m.storage_path = p_name and m.role <> 'event'))
$$;

-- No update policy: files are never overwritten in place, so an approved photo cannot be swapped.
create policy organiser_media_read on storage.objects for select to anon, authenticated
  using (bucket_id = 'organiser-media' and public.can_read_media_object(name));
create policy organiser_media_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'organiser-media' and public.can_upload_media_object(name));
create policy organiser_media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'organiser-media' and public.can_delete_media_object(name));

-- ---------------------------------------------------------------------------
-- 12. Row Level Security and grants (deny by default)
-- ---------------------------------------------------------------------------

alter table public.organisers             enable row level security;
alter table public.organiser_applications enable row level security;
alter table public.organiser_members      enable row level security;
alter table public.places                 enable row level security;
alter table public.place_claims           enable row level security;
alter table public.events                 enable row level security;
alter table public.event_categories       enable row level security;
alter table public.event_moods            enable row level security;
alter table public.event_audiences        enable row level security;
alter table public.event_access           enable row level security;
alter table public.media                  enable row level security;
alter table public.follows                enable row level security;
alter table public.event_waitlist         enable row level security;
alter table public.event_reviews          enable row level security;
alter table public.mood_library           enable row level security;
alter table public.mood_suggestions       enable row level security;

-- Supabase grants everything on new public tables to the API roles by default. Take it back,
-- then grant exactly what is needed.
revoke all on
  public.organisers, public.organiser_applications, public.organiser_members, public.places,
  public.place_claims, public.events, public.event_categories, public.event_moods,
  public.event_audiences, public.event_access, public.media, public.follows, public.event_waitlist,
  public.event_reviews, public.mood_library, public.mood_suggestions
from public, anon, authenticated;

-- organisers: owner_id is deliberately NOT readable through the API, so a public business page
-- cannot be linked back to a member account. Clients must name columns (select=* is refused);
-- use my_organisers() to find your own.
grant select (id, handle, name, kind, bio, city, links, status, verified_at, created_at, updated_at)
  on public.organisers to anon, authenticated;
grant update (name, kind, bio, city, links) on public.organisers to authenticated;
create policy organisers_read on public.organisers for select to anon, authenticated
  using (public.is_organiser_public(id) or public.can_read_organiser_private(id));
create policy organisers_owner_update on public.organisers for update to authenticated
  using (public.can_manage_organiser_profile(id))
  with check (public.can_manage_organiser_profile(id));
-- No insert or delete policy: creation goes through apply_as_organiser().

grant select on public.organiser_applications to authenticated;
create policy organiser_applications_read on public.organiser_applications for select to authenticated
  using (public.owns_organiser(organiser_id) or public.is_admin());

grant select, insert, delete on public.organiser_members to authenticated;
grant update (can_manage_events, can_view_analytics, can_manage_groups, status) on public.organiser_members to authenticated;
create policy organiser_members_read on public.organiser_members for select to authenticated
  using (user_id = auth.uid() or public.owns_organiser(organiser_id) or public.is_admin());
create policy organiser_members_invite on public.organiser_members for insert to authenticated
  with check (public.can_manage_organiser_profile(organiser_id) and user_id <> auth.uid());
create policy organiser_members_update on public.organiser_members for update to authenticated
  using ((user_id = auth.uid() and public.is_active_user()) or public.can_manage_organiser_profile(organiser_id))
  with check ((user_id = auth.uid() and public.is_active_user()) or public.can_manage_organiser_profile(organiser_id));
create policy organiser_members_remove on public.organiser_members for delete to authenticated
  using ((user_id = auth.uid() and public.is_active_user()) or public.can_manage_organiser_profile(organiser_id) or public.is_admin());

-- places: public directory. Writes are for administrators (and server-side imports).
grant select on public.places to anon, authenticated;
grant insert, update, delete on public.places to authenticated;
create policy places_read on public.places for select to anon, authenticated
  using (listed);
create policy places_admin on public.places for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

grant select on public.place_claims to authenticated;
create policy place_claims_read on public.place_claims for select to authenticated
  using (public.can_read_organiser_private(organiser_id));

grant select on public.mood_library to anon, authenticated;
grant insert, update on public.mood_library to authenticated;
create policy mood_library_read on public.mood_library for select to anon, authenticated using (true);
create policy mood_library_admin_add on public.mood_library for insert to authenticated with check (public.is_admin());
create policy mood_library_admin_change on public.mood_library for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

grant select on public.mood_suggestions to authenticated;
create policy mood_suggestions_read on public.mood_suggestions for select to authenticated
  using (public.can_read_organiser_private(organiser_id));

grant select on public.event_reviews to authenticated;
create policy event_reviews_read on public.event_reviews for select to authenticated
  using (exists (select 1 from public.events e
                  where e.id = event_id and public.can_read_organiser_private(e.organiser_id)));

grant select on public.events to anon, authenticated;
grant insert (id, organiser_id, place_id, title, hook, about, starts_at, ends_at, neighbourhood, venue,
              lat, lng, price_kes, price_type, ticket_url, payment_details, capacity, visibility, status, waitlist_enabled)
  on public.events to authenticated;
grant update (place_id, title, hook, about, starts_at, ends_at, neighbourhood, venue, lat, lng,
              price_kes, price_type, ticket_url, payment_details, capacity, visibility, status, waitlist_enabled,
              cancel_reason)
  on public.events to authenticated;
grant delete on public.events to authenticated;
-- Written with row columns (not can_view_event) so INSERT ... RETURNING works.
-- 003 should ADD a policy letting people with an RSVP read the events they hold.
create policy events_read on public.events for select to anon, authenticated
  using (
    (status in ('live', 'cancelled') and published_at is not null and visibility = 'public'
      and review_status = 'approved' and public.is_organiser_public(organiser_id))
    or public.can_read_organiser_private(organiser_id));
create policy events_insert on public.events for insert to authenticated
  with check (status = 'draft' and public.can_manage_organiser_events(organiser_id));
create policy events_update on public.events for update to authenticated
  using (public.can_manage_organiser_events(organiser_id))
  with check (public.can_manage_organiser_events(organiser_id));
-- Only drafts can be deleted. Published events are cancelled, so the record survives.
create policy events_delete_draft on public.events for delete to authenticated
  using (status = 'draft' and public.can_manage_organiser_events(organiser_id));

grant select on public.event_categories, public.event_moods, public.event_audiences to anon, authenticated;
grant insert, delete on public.event_categories, public.event_moods, public.event_audiences to authenticated;
create policy event_categories_read on public.event_categories for select to anon, authenticated
  using (public.can_view_event(event_id));
create policy event_categories_insert on public.event_categories for insert to authenticated
  with check (public.can_edit_event_content(event_id));
create policy event_categories_delete on public.event_categories for delete to authenticated
  using (public.can_edit_event_content(event_id));
create policy event_moods_read on public.event_moods for select to anon, authenticated
  using (public.can_view_event(event_id));
create policy event_moods_insert on public.event_moods for insert to authenticated
  with check (public.can_edit_event_content(event_id)
              and exists (select 1 from public.mood_library m where m.name = mood and m.active));
create policy event_moods_delete on public.event_moods for delete to authenticated
  using (public.can_edit_event_content(event_id));
create policy event_audiences_read on public.event_audiences for select to anon, authenticated
  using (public.can_view_event(event_id));
create policy event_audiences_insert on public.event_audiences for insert to authenticated
  with check (public.can_edit_event_content(event_id));
create policy event_audiences_delete on public.event_audiences for delete to authenticated
  using (public.can_edit_event_content(event_id));

grant select on public.event_access to authenticated;
create policy event_access_team_read on public.event_access for select to authenticated
  using (public.can_manage_event(event_id));

grant select, delete on public.media to authenticated;
grant select (id, organiser_id, event_id, role, storage_path, mime_type, byte_size, width, height,
              alt_text, sort_order, hidden, created_at)
  on public.media to anon;
grant insert (id, organiser_id, event_id, role, storage_path, mime_type, byte_size, width, height, alt_text, sort_order)
  on public.media to authenticated;
grant update (alt_text, sort_order) on public.media to authenticated;
create policy media_read on public.media for select to anon, authenticated
  using (
    (not hidden and case when role = 'event' then public.is_event_publicly_viewable(event_id)
                         else public.is_organiser_public(organiser_id) end)
    or public.can_read_organiser_private(organiser_id));
create policy media_insert on public.media for insert to authenticated
  with check (
    case when role = 'event'
         then public.can_manage_organiser_events(organiser_id) and public.can_edit_event_media(event_id)
         else public.can_manage_organiser_profile(organiser_id) end);
create policy media_update on public.media for update to authenticated
  using (case when role = 'event' then public.can_manage_organiser_events(organiser_id)
              else public.can_manage_organiser_profile(organiser_id) end)
  with check (case when role = 'event' then public.can_manage_organiser_events(organiser_id)
                   else public.can_manage_organiser_profile(organiser_id) end);
create policy media_delete on public.media for delete to authenticated
  using (public.is_admin() or case when role = 'event' then public.can_manage_organiser_events(organiser_id)
                                   else public.can_manage_organiser_profile(organiser_id) end);

grant select, insert, delete on public.follows to authenticated;
create policy follows_read_own on public.follows for select to authenticated
  using (user_id = auth.uid());
create policy follows_add_own on public.follows for insert to authenticated
  with check (user_id = auth.uid() and public.is_active_user()
              and public.is_organiser_public(organiser_id) and not public.owns_organiser(organiser_id));
create policy follows_remove_own on public.follows for delete to authenticated
  using (user_id = auth.uid() and public.is_active_user());

grant select, insert, delete on public.event_waitlist to authenticated;
grant update (guests, status) on public.event_waitlist to authenticated;
create policy event_waitlist_read_own on public.event_waitlist for select to authenticated
  using (user_id = auth.uid());
create policy event_waitlist_join on public.event_waitlist for insert to authenticated
  with check (user_id = auth.uid() and public.is_active_user() and public.event_accepts_waitlist(event_id));
create policy event_waitlist_update_own on public.event_waitlist for update to authenticated
  using (user_id = auth.uid() and public.is_active_user())
  with check (user_id = auth.uid() and public.is_active_user());
create policy event_waitlist_leave on public.event_waitlist for delete to authenticated
  using (user_id = auth.uid() and public.is_active_user());

-- Function privileges: nothing is callable unless listed here.
revoke all on function
  public.valid_organiser_links(jsonb), public.suppress_small_count(bigint),
  public.owns_organiser(uuid), public.is_organiser_team(uuid),
  public.can_read_organiser_private(uuid), public.can_manage_organiser_events(uuid),
  public.can_manage_organiser_profile(uuid), public.can_view_organiser_analytics(uuid),
  public.is_organiser_public(uuid), public.is_event_listed(uuid), public.is_event_publicly_viewable(uuid),
  public.can_view_event(uuid), public.can_manage_event(uuid), public.can_edit_event_content(uuid),
  public.can_edit_event_media(uuid), public.event_missing_fields(public.events),
  public.events_invariants(), public.events_guard(), public.events_require_tags(),
  public.events_issue_invite_code(), public.media_limits(), public.event_accepts_waitlist(uuid),
  public.organisers_guard(), public.organiser_members_guard(), public.event_waitlist_guard(),
  public.apply_as_organiser(text, text, text, text, text, text, jsonb),
  public.resubmit_organiser_application(uuid, text), public.my_organisers(),
  public.set_event_tags(uuid, text[], text[], text[]), public.publish_event(uuid), public.cancel_event(uuid, text),
  public.get_invite_event(uuid, text), public.rotate_invite_code(uuid),
  public.organiser_follower_count(uuid), public.event_waitlist_count(uuid), public.waitlist_offer_next(uuid),
  public.organiser_places(uuid), public.claim_place(uuid, uuid, text), public.withdraw_place_claim(uuid),
  public.admin_set_organiser_status(uuid, text, text, uuid), public.admin_cancel_event(uuid, text, uuid),
  public.admin_set_media_hidden(uuid, boolean, text, uuid), public.admin_decide_place_claim(uuid, text, text, uuid),
  public.queue_media_cleanup(), public.log_organiser_changes(),
  public.valid_external_url(text), public.payment_text_is_safe(text),
  public.log_payment_field_changes(), public.events_clear_review_note(),
  public.resubmit_event(uuid), public.suggest_mood(uuid, text, text, text),
  public.admin_review_event(uuid, text, text, integer, uuid),
  public.admin_set_organiser_trusted(uuid, boolean, text),
  public.admin_decide_mood_suggestion(uuid, text, text, text, text),
  public.media_object_organiser(text), public.can_read_media_object(text),
  public.can_upload_media_object(text), public.can_delete_media_object(text)
from public, anon, authenticated;

-- Needed by RLS policies and constraints, which run with the caller's privileges.
grant execute on function
  public.valid_organiser_links(jsonb), public.owns_organiser(uuid), public.can_read_organiser_private(uuid),
  public.is_organiser_public(uuid), public.can_view_event(uuid), public.is_event_listed(uuid),
  public.is_event_publicly_viewable(uuid), public.media_object_organiser(text), public.can_read_media_object(text)
to anon, authenticated;
-- Check constraints on events run with the writer's privileges.
grant execute on function public.valid_external_url(text), public.payment_text_is_safe(text) to authenticated;
grant execute on function
  public.suppress_small_count(bigint), public.is_organiser_team(uuid),
  public.can_manage_organiser_events(uuid), public.can_manage_organiser_profile(uuid),
  public.can_view_organiser_analytics(uuid), public.can_manage_event(uuid), public.can_edit_event_content(uuid),
  public.can_edit_event_media(uuid), public.event_accepts_waitlist(uuid),
  public.can_upload_media_object(text), public.can_delete_media_object(text)
to authenticated;

-- Actions.
grant execute on function
  public.get_invite_event(uuid, text), public.organiser_follower_count(uuid), public.organiser_places(uuid)
to anon, authenticated;
grant execute on function
  public.apply_as_organiser(text, text, text, text, text, text, jsonb),
  public.resubmit_organiser_application(uuid, text), public.my_organisers(),
  public.set_event_tags(uuid, text[], text[], text[]), public.publish_event(uuid), public.cancel_event(uuid, text),
  public.rotate_invite_code(uuid), public.event_waitlist_count(uuid),
  public.claim_place(uuid, uuid, text), public.withdraw_place_claim(uuid),
  public.resubmit_event(uuid), public.suggest_mood(uuid, text, text, text),
  public.admin_review_event(uuid, text, text, integer, uuid),
  public.admin_set_organiser_trusted(uuid, boolean, text),
  public.admin_decide_mood_suggestion(uuid, text, text, text, text),
  public.admin_set_organiser_status(uuid, text, text, uuid), public.admin_cancel_event(uuid, text, uuid),
  public.admin_set_media_hidden(uuid, boolean, text, uuid), public.admin_decide_place_claim(uuid, text, text, uuid)
to authenticated;
