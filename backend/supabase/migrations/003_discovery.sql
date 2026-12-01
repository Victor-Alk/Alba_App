-- City Atlas 003: discovery (RSVPs, saves, interactions, search, For You feeds, organiser analytics).
-- Apply after 001_core_accounts.sql and 002_organisers.sql. See backend/docs/recommendations.md.
--
-- Rules this file enforces:
--   * Everything derived from OTHER people needs at least 5 distinct people, excludes people who opted
--     out, and is counted in steps of 5 before it reaches a member.
--   * Only events that are live, review-approved, public and from a verified organiser enter search,
--     feeds, counts or any cross-user signal. Invite and group events never do.
--   * City Atlas takes no payment. Ticket codes exist only for free events.
--   * Weights live in public.discovery_config. They are starting guesses, not tuned values.
--
-- Opt-outs come from 001: member_preferences.include_in_aggregates and .personalised_feed.
-- Team permissions, listing rules and the waitlist hook come from 002.

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
grant usage on schema extensions to anon, authenticated;
set search_path = public, extensions;

-- Internal helpers. Not exposed through the API: no role other than the owner gets USAGE.
create schema if not exists discovery_private;
revoke all on schema discovery_private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.rsvps (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete cascade,
  event_id      uuid not null references public.events(id) on delete cascade,
  status        text not null default 'going' check (status in ('going','cancelled','attended')),
  guests        int  not null default 1 check (guests between 1 and 6),  -- total places, including the member
  ticket_code   text unique,  -- only for free events, whose places the app manages. Null = "I'm going".
  source        text not null default 'other',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  checked_in_at timestamptz,
  unique (user_id, event_id)
);
create index rsvps_event_idx on public.rsvps (event_id, status);

create table public.saved_events (
  user_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  event_id   uuid not null references public.events(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);
create index saved_events_event_idx on public.saved_events (event_id);

create table public.interactions (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  event_id   uuid not null references public.events(id) on delete cascade,
  kind       text not null check (kind in ('view','share','click','dismiss')),
  source     text not null default 'other'
             check (source in ('feed','feed_attended','feed_stretch','feed_others','search','map','link','community','other')),
  day        date not null,
  created_at timestamptz not null default now(),
  unique (user_id, event_id, kind, day)
);
create index interactions_event_idx on public.interactions (event_id, created_at);
create index interactions_recent_idx on public.interactions (created_at);

-- Daily totals only (no member id): the denominator for click-through rates.
create table public.feed_impression_daily (
  day     date not null,
  section text not null check (section in ('feed_attended','feed_stretch','feed_others')),
  shown   bigint not null default 0,
  primary key (day, section)
);

create table public.discovery_neighbourhoods (  -- mirrors web_app/js/data.js
  name text primary key,
  zone text not null check (zone in ('westlands','uptown','south-langata','thika-road','eastlands','greater-nairobi')),
  lat  double precision not null,
  lng  double precision not null
);
insert into public.discovery_neighbourhoods (name, zone, lat, lng) values
 ('Westlands','westlands',-1.2639,36.8086),('Parklands','westlands',-1.261,36.83),('Spring Valley','westlands',-1.2417,36.7889),('Gigiri','westlands',-1.2306,36.8056),
 ('Kilimani','uptown',-1.2889,36.7889),('Kileleshwa','uptown',-1.275,36.7861),('Lavington','uptown',-1.2795,36.7695),('Nairobi CBD','uptown',-1.2841,36.8233),('Upper Hill','uptown',-1.299,36.815),
 ('Karen','south-langata',-1.3197,36.7073),('Lang''ata','south-langata',-1.3626,36.755),('South C','south-langata',-1.318,36.827),
 ('Kasarani','thika-road',-1.2218,36.8987),('Roysambu','thika-road',-1.219,36.886),
 ('Eastleigh','eastlands',-1.272,36.851),('Buruburu','eastlands',-1.286,36.877),
 ('Tigoni','greater-nairobi',-1.14,36.67),('Ruiru','greater-nairobi',-1.148,36.96);

-- THE FILTER MAP, mirroring web_app/js/taxonomy.js (a test compares them; regenerate both together).
-- An admin-approved new mood is one more row in filter_tags: it then works in search, feeds and counts.
create table public.filter_clusters (
  id text primary key, label text not null, hint text not null default '', icon text not null default '', sort_order int not null default 0
);
create table public.filter_tags (
  id           text primary key check (id ~ '^[a-z0-9-]{2,40}$'),
  cluster_id   text references public.filter_clusters(id),  -- null = a "need", listed with "Who is coming"
  label        text not null check (char_length(label) between 2 and 40),
  kind         text not null check (kind in ('category','mood','audience')),
  field        text not null check (field in ('categories','moods','audiences')),
  match_values text[] not null check (cardinality(match_values) > 0),
  core         boolean not null default false,  -- always offered; others only once an upcoming event uses them
  required     boolean generated always as (kind = 'audience') stored,  -- audience tags must ALL be met
  sort_order   int not null default 100
);
insert into public.filter_clusters (id, label, hint, icon, sort_order) values
 ('turn-up','Turn it up','Noise, movement, a full room','flame',1),
 ('slow-down','Take it slow','Easy pace, room to breathe','leaf',2),
 ('people','Good company','Who you are going with, or hoping to meet','users',3),
 ('table','Eat, drink, linger','Tables, tastings and close corners','glass',4),
 ('make','See, make, learn','Culture you can look at or join in','palette',5),
 ('new','Something new','Off your usual route','compass',6);
insert into public.filter_tags (id, cluster_id, label, kind, field, match_values, core, sort_order) values
 ('high-energy','turn-up','High energy','mood','moods',array['Energetic','Lively','Vibrant'],true,1),
 ('live-music','turn-up','Live music','category','categories',array['Live Music'],true,2),
 ('nightlife','turn-up','Nightlife','category','categories',array['Nightlife'],true,3),
 ('late-night','turn-up','Late night','mood','moods',array['Late night'],false,4),
 ('sport','turn-up','Sport & movement','category','categories',array['Sport'],false,5),
 ('chill','slow-down','Chill & low-key','mood','moods',array['Chill','Relaxed','Casual'],true,6),
 ('outdoors','slow-down','Outdoors','category','categories',array['Outdoors'],true,7),
 ('wellness','slow-down','Wellness','category','categories',array['Wellness'],true,8),
 ('slow-sunday','slow-down','Slow Sunday','mood','moods',array['Slow Sunday'],false,9),
 ('solo','people','Solo-friendly','audience','audiences',array['solo'],true,10),
 ('social','people','Social & meet people','mood','moods',array['Social'],true,11),
 ('groups','people','Good for groups','audience','audiences',array['groups'],true,12),
 ('family','people','Kid-friendly','audience','audiences',array['family'],true,13),
 ('pet','people','Pet-friendly','audience','audiences',array['pet'],false,14),
 ('networking','people','Networking','category','categories',array['Networking'],false,15),
 ('food-drink','table','Food & drinks','category','categories',array['Food & Drink'],true,16),
 ('intimate','table','Intimate & small','mood','moods',array['Intimate','Cozy'],true,17),
 ('date','table','Date night','mood','moods',array['Date night'],false,18),
 ('dressed-up','table','A bit dressed up','mood','moods',array['Sophisticated'],false,19),
 ('markets','table','Markets & shopping','category','categories',array['Markets'],false,20),
 ('arts','make','Art & culture','category','categories',array['Arts & Culture'],true,21),
 ('workshops','make','Workshops & classes','category','categories',array['Workshops'],true,22),
 ('beginners','make','No experience needed','audience','audiences',array['beginners'],false,23),
 ('theatre','make','Theatre & performance','category','categories',array['Theatre'],false,24),
 ('film-talks','make','Film & talks','category','categories',array['Film & Talks'],false,25),
 ('different','new','Something different','mood','moods',array['Eclectic'],true,26),
 ('hidden-gem','new','Hidden gem','mood','moods',array['Hidden gem'],false,27),
 ('muslim',null,'Muslim-friendly','audience','audiences',array['muslim'],false,28);

create table public.discovery_config (
  key   text primary key,
  value numeric not null,
  note  text not null default ''
);
-- Every number below is a starting guess. None has been fitted or evaluated on real data.
insert into public.discovery_config (key, value, note) values
 ('privacy.min_group',5,'Floor of 5 is enforced in code; this can only raise it'),
 ('history.half_life_days',180,'Older activity counts less'),
 ('history.w_attended',1.0,'Checked in'),
 ('history.w_went',0.7,'RSVP for an event that has ended, no check-in recorded'),
 ('history.w_going',0.6,'RSVP for a future event'),
 ('history.w_saved',0.4,''),
 ('history.w_share',0.3,''),
 ('history.w_click',0.15,''),
 ('history.w_view',0.05,''),
 ('history.pref_weight',1.5,'Pseudo-count for each mood or category picked in preferences'),
 ('attended.w_category',0.28,''),('attended.w_mood',0.28,''),('attended.w_organiser',0.14,''),
 ('attended.w_zone',0.08,''),('attended.w_price',0.05,''),('attended.w_co',0.10,''),
 ('attended.w_soon',0.05,''),('attended.w_new',0.02,'Small boost so new listings get seen'),
 ('stretch.new_category_below',0.2,'A category is unfamiliar if its familiarity is below this'),
 ('stretch.novelty_target',0.7,'How far outside the usual we aim (0 = same, 1 = nothing familiar)'),
 ('stretch.min_relevance',0.15,''),
 ('stretch.min_price_fit',0.5,'Do not stretch on price as well'),
 ('stretch.w_relevance',0.65,''),('stretch.w_closeness',0.35,''),
 ('stretch.r_mood',0.40,''),('stretch.r_co',0.35,''),('stretch.r_audience',0.10,''),('stretch.r_zone',0.05,''),('stretch.r_price',0.10,''),
 ('others.w_going',0.5,''),('others.w_trend',0.3,''),('others.w_host',0.2,''),
 ('others.host_window_days',90,'How far back a host''s turnout counts'),
 ('soon.half_life_days',7,''),
 ('new.window_days',7,''),
 ('dismiss.penalty',0.15,'Applied to events resembling ones the member dismissed'),
 ('diversity.lambda',0.75,'1 = pure score, 0 = pure variety'),
 ('diversity.max_per_organiser',2,''),
 ('diversity.max_per_category',4,''),
 ('trending.window_days',14,''),
 ('trending.half_life_hours',72,''),
 ('trending.w_rsvp',3,''),('trending.w_save',2,''),('trending.w_share',2,''),('trending.w_click',1,''),('trending.w_view',0.25,''),
 ('trending.own_feed_discount',0.5,'Down-weights activity that came from the "others are going" row'),
 ('search.trgm_threshold',0.5,'Word similarity needed for a typo-tolerant match'),
 ('search.cheap_max_kes',1000,'What "cheap" means in a typed phrase'),
 ('checkin.opens_hours_before',12,''),('checkin.closes_hours_after',12,''),
 ('limits.interactions_per_day',500,'Per member');

-- Search documents. No API role can read this table (it holds text of private events too).
create table public.event_search (
  event_id uuid primary key references public.events(id) on delete cascade,
  doc      text not null,
  tsv      tsvector not null
);
create index event_search_tsv_idx on public.event_search using gin (tsv);
create index event_search_trgm_idx on public.event_search using gin (doc gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- Links to 001 / 002
-- ---------------------------------------------------------------------------
-- Anyone on the organiser's side, whatever their permissions. Used to keep hosts from lifting their own events.
create function discovery_private.is_team(p_uid uuid, p_organiser uuid) returns boolean
language sql stable set search_path = public, extensions, pg_temp as $$
  select p_uid is not null and (
    exists (select 1 from public.organisers o where o.id = p_organiser and o.owner_id = p_uid)
    or exists (select 1 from public.organiser_members m where m.organiser_id = p_organiser and m.user_id = p_uid and m.status = 'active'))
$$;

-- The member's preferences as JSON. With personalised_feed off, only the hard filters survive.
create function discovery_private.prefs(p_uid uuid) returns jsonb
language sql stable set search_path = public, extensions, pg_temp as $$
  select coalesce((
    select case when mp.personalised_feed then to_jsonb(mp)
                else jsonb_build_object('free_only', mp.free_only, 'open_to_new', mp.open_to_new, 'personalised_feed', false) end
    from public.member_preferences mp where mp.user_id = p_uid), '{}'::jsonb)
$$;

create function discovery_private.pref_list(p jsonb, p_key text) returns text[]
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct v), '{}')
  from jsonb_array_elements_text(case when jsonb_typeof(p -> p_key) = 'array' then p -> p_key else '[]'::jsonb end) v
$$;

create function discovery_private.personalised(p_uid uuid) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select coalesce((select mp.personalised_feed from public.member_preferences mp where mp.user_id = p_uid), true)
$$;

-- The one definition of "may appear in discovery" (live, review approved, public, verified host in good
-- standing): the same rule as public.is_event_listed() in 002,
-- written as a join. Tests compare the two.
create view discovery_private.public_events as
  select e.* from public.events e
  join public.organisers o on o.id = e.organiser_id
  join public.profiles owner_ on owner_.id = o.owner_id
  where e.status = 'live' and e.review_status = 'approved' and e.visibility = 'public'
    and o.status = 'approved' and owner_.status = 'active'
    and e.starts_at is not null;

-- ---------------------------------------------------------------------------
-- General helpers
-- ---------------------------------------------------------------------------
-- A test clock. It is ignored for API connections (Supabase connects them as "authenticator").
create function discovery_private.now_() returns timestamptz
language sql stable set search_path = pg_catalog, pg_temp as $$
  select case when session_user <> 'authenticator'
              then coalesce(nullif(current_setting('cityatlas.test_now', true), '')::timestamptz, now())
              else now() end
$$;

create function discovery_private.cfg(p_key text) returns numeric
language plpgsql stable set search_path = public, pg_temp as $$
declare v numeric;
begin
  select value into v from public.discovery_config where key = p_key;
  if v is null then raise exception 'missing discovery_config key %', p_key; end if;
  return v;
end $$;

create function discovery_private.k() returns int
language sql stable set search_path = public, pg_temp as $$
  select greatest(5, discovery_private.cfg('privacy.min_group')::int)
$$;

-- Counts leave the database only as null (fewer than k) or a multiple of k.
create function discovery_private.band(n bigint) returns int
language sql stable set search_path = public, pg_temp as $$
  select case when n >= discovery_private.k() then (n / discovery_private.k())::int * discovery_private.k() end
$$;

create function discovery_private.ends(p_start timestamptz, p_end timestamptz) returns timestamptz
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(p_end, p_start + interval '3 hours')
$$;

create function discovery_private.local_ts(t timestamptz) returns timestamp
language sql stable set search_path = pg_catalog, pg_temp as $$ select t at time zone 'Africa/Nairobi' $$;

-- Same buckets as web_app/js/format.js timeOfDay().
create function discovery_private.time_bucket_(t timestamptz) returns text
language sql stable set search_path = public, pg_temp as $$
  select case when h < 5 then 'late' when h < 12 then 'morning' when h < 17 then 'afternoon' when h < 21 then 'evening' else 'late' end
  from (select extract(hour from discovery_private.local_ts(t)) as h) x
$$;

create function discovery_private.km(lat1 float8, lng1 float8, lat2 float8, lng2 float8) returns float8
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select 2 * 6371.0088 * asin(least(1, sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))
$$;

create function discovery_private.cats(p_event uuid) returns text[]
language sql stable set search_path = public, pg_temp as $$
  select coalesce(array_agg(category order by category), '{}') from public.event_categories where event_id = p_event $$;
create function discovery_private.moods(p_event uuid) returns text[]
language sql stable set search_path = public, pg_temp as $$
  select coalesce(array_agg(mood order by mood), '{}') from public.event_moods where event_id = p_event $$;
create function discovery_private.audiences(p_event uuid) returns text[]
language sql stable set search_path = public, pg_temp as $$
  select coalesce(array_agg(audience order by audience), '{}') from public.event_audiences where event_id = p_event $$;

create function discovery_private.tags(p_event uuid) returns text[]
language sql stable set search_path = public, pg_temp as $$
  select array(select 'c:' || category from public.event_categories where event_id = p_event)
      || array(select 'm:' || mood from public.event_moods where event_id = p_event)
      || array(select 'o:' || organiser_id::text from public.events where id = p_event)
$$;

create function discovery_private.jaccard(a text[], b text[]) returns numeric
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select coalesce(
    (select count(*) from (select unnest(a) intersect select unnest(b)) i)::numeric
    / nullif((select count(*) from (select unnest(a) union select unnest(b)) u), 0), 0)
$$;

-- Members whose activity may count in totals shown to others (active, and has not opted out).
-- With no preferences row we cannot know the member's choice, so they are left out.
create function discovery_private.contributes(p_uid uuid) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select exists (select 1 from public.profiles p join public.member_preferences mp on mp.user_id = p.id
                 where p.id = p_uid and p.status = 'active' and mp.include_in_aggregates)
$$;

create function discovery_private.follower_count(p_organiser uuid, p_before timestamptz) returns bigint
language sql stable set search_path = public, pg_temp as $$
  select count(*) from public.follows f
  where f.organiser_id = p_organiser and f.created_at <= p_before and discovery_private.contributes(f.user_id)
$$;

-- The same two rules as sets, for queries over many rows (calling a function per row was slow).
create view discovery_private.contributors as
  select p.id as user_id from public.profiles p join public.member_preferences mp on mp.user_id = p.id
  where p.status = 'active' and mp.include_in_aggregates;
create view discovery_private.team as
  select o.id as organiser_id, o.owner_id as user_id from public.organisers o
  union
  select m.organiser_id, m.user_id from public.organiser_members m where m.status = 'active';

-- ---------------------------------------------------------------------------
-- Search index maintenance
-- ---------------------------------------------------------------------------
create function discovery_private.refresh_search(p_event uuid) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  insert into public.event_search (event_id, doc, tsv)
  select e.id,
         lower(concat_ws(' ', e.title, e.hook, e.about, e.venue, e.neighbourhood, o.name,
                         array_to_string(discovery_private.cats(e.id), ' '), array_to_string(discovery_private.moods(e.id), ' '))),
         setweight(to_tsvector('english', coalesce(e.title,'')), 'A')
         || setweight(to_tsvector('english', concat_ws(' ', array_to_string(discovery_private.cats(e.id), ' '),
                       array_to_string(discovery_private.moods(e.id), ' '), e.neighbourhood, o.name)), 'B')
         || setweight(to_tsvector('english', concat_ws(' ', e.hook, e.venue)), 'C')
         || setweight(to_tsvector('english', coalesce(e.about,'')), 'D')
  from public.events e left join public.organisers o on o.id = e.organiser_id
  where e.id = p_event
  on conflict (event_id) do update set doc = excluded.doc, tsv = excluded.tsv;
end $$;

create function discovery_private.tg_event_search() returns trigger
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if tg_table_name = 'events' then
    perform discovery_private.refresh_search(new.id);
  elsif tg_table_name = 'organisers' then
    perform discovery_private.refresh_search(e.id) from public.events e where e.organiser_id = new.id;
  else
    if tg_op <> 'INSERT' then perform discovery_private.refresh_search(old.event_id); end if;
    if tg_op <> 'DELETE' then perform discovery_private.refresh_search(new.event_id); end if;
  end if;
  return null;
end $$;

create trigger discovery_search_events after insert or update on public.events
  for each row execute function discovery_private.tg_event_search();
create trigger discovery_search_organisers after update of name on public.organisers
  for each row execute function discovery_private.tg_event_search();
create trigger discovery_search_categories after insert or update or delete on public.event_categories
  for each row execute function discovery_private.tg_event_search();
create trigger discovery_search_moods after insert or update or delete on public.event_moods
  for each row execute function discovery_private.tg_event_search();
select discovery_private.refresh_search(id) from public.events;

-- ---------------------------------------------------------------------------
-- Moods grow with supply: when an admin approves a new mood (002 mood_library), it gets its own filter tag.
-- The tag is not "core", so it is offered only once an upcoming public event uses it.
-- ---------------------------------------------------------------------------
create function discovery_private.ensure_mood_tag(p_name text, p_cluster text) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare slug text := left(trim(both '-' from regexp_replace(lower(p_name), '[^a-z0-9]+', '-', 'g')), 34);
begin
  if exists (select 1 from public.filter_tags t where t.field = 'moods' and p_name = any (t.match_values)) then return; end if;
  if exists (select 1 from public.filter_tags t where t.id = slug) then slug := slug || '-mood'; end if;
  insert into public.filter_tags (id, cluster_id, label, kind, field, match_values, core, sort_order)
  values (slug, p_cluster, p_name, 'mood', 'moods', array[p_name], false, 100)
  on conflict (id) do nothing;
end $$;

create function discovery_private.tg_mood_library() returns trigger
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if tg_op = 'UPDATE' and new.name <> old.name then
    update public.filter_tags set match_values = array_replace(match_values, old.name, new.name),
           label = case when label = old.name then new.name else label end
     where field = 'moods' and old.name = any (match_values);
  end if;
  perform discovery_private.ensure_mood_tag(new.name, new.cluster_id);
  return null;
end $$;
create trigger discovery_mood_tags after insert or update of name, cluster_id on public.mood_library
  for each row execute function discovery_private.tg_mood_library();
select discovery_private.ensure_mood_tag(name, cluster_id) from public.mood_library;

-- ---------------------------------------------------------------------------
-- Which events a member may act on (save, log, book)
-- ---------------------------------------------------------------------------
create function discovery_private.has_ticket(p_uid uuid, p_event uuid) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select exists (select 1 from public.rsvps r where r.user_id = p_uid and r.event_id = p_event and r.status in ('going','attended'))
$$;

create function discovery_private.can_see(p_uid uuid, p_event uuid) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select exists (select 1 from discovery_private.public_events x where x.id = p_event)
      or exists (select 1 from public.events e where e.id = p_event and discovery_private.is_team(p_uid, e.organiser_id))
      or discovery_private.has_ticket(p_uid, p_event)
$$;

create function public.can_save_event(p_event_id uuid) returns boolean
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select auth.uid() is not null and discovery_private.can_see(auth.uid(), p_event_id)
$$;

-- Requested by 002: people who hold a place may keep reading that event (needed for invite-only events).
create function public.holds_event_ticket(p_event_id uuid) returns boolean
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select discovery_private.has_ticket(auth.uid(), p_event_id)
$$;

-- ---------------------------------------------------------------------------
-- RSVP, cancel, check-in
-- Free events: the app holds the places and issues a ticket code.
-- Paid and donation events: the organiser handles entry and money. The app records "I'm going" only,
-- with no code, no capacity limit and no claim that a place is held.
-- ---------------------------------------------------------------------------
-- 16 characters from a 32-letter alphabet (80 bits), hashed from two random UUIDs. No look-alike characters.
create function discovery_private.new_ticket_code() returns text
language plpgsql volatile set search_path = pg_catalog, pg_temp as $$
declare a constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        b bytea := sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8'));
        out_ text := 'CA-';
begin
  for i in 0..15 loop out_ := out_ || substr(a, (get_byte(b, i) % 32) + 1, 1); end loop;
  return out_;
end $$;

-- p_invite_code is needed only for invite-only events (002 event_access).
create function public.rsvp_to_event(p_event_id uuid, p_guests int default 1, p_source text default 'other', p_invite_code text default null)
returns table (rsvp_id uuid, status text, guests int, ticket_code text)
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
#variable_conflict use_column
declare u uuid := private.require_active_user();
        e public.events%rowtype; mine public.rsvps%rowtype; taken bigint; now_ timestamptz := discovery_private.now_();
begin
  if p_guests is null or p_guests < 1 or p_guests > 6 then raise exception 'guests must be between 1 and 6' using errcode = '22023'; end if;
  if not (discovery_private.can_see(u, p_event_id) or exists (
            select 1 from public.event_access a join public.events x on x.id = a.event_id
            where a.event_id = p_event_id and a.invite_code = p_invite_code and x.visibility = 'invite'
              and public.is_organiser_public(x.organiser_id)))
  then raise exception 'event not available' using errcode = 'P0002'; end if;
  -- Lock the event row: concurrent RSVPs for the same event queue here, so capacity cannot be oversold.
  select * into e from public.events where id = p_event_id for update;
  if not found or e.status <> 'live' or e.review_status <> 'approved' or not public.is_organiser_public(e.organiser_id)
  then raise exception 'event not available' using errcode = 'P0002'; end if;
  if discovery_private.ends(e.starts_at, e.ends_at) <= now_ then raise exception 'event has ended' using errcode = '22023'; end if;
  select * into mine from public.rsvps r where r.user_id = u and r.event_id = p_event_id for update;
  if mine.status = 'attended' then raise exception 'already checked in' using errcode = '22023'; end if;
  select coalesce(sum(r.guests), 0) into taken from public.rsvps r
   where r.event_id = p_event_id and r.status in ('going','attended') and r.user_id <> u;
  if e.price_type = 'free' and e.capacity is not null and taken + p_guests > e.capacity then raise exception 'event is full' using errcode = '53400'; end if;
  if mine.id is null then
    insert into public.rsvps (user_id, event_id, status, guests, ticket_code, source, created_at, updated_at)
    values (u, p_event_id, 'going', p_guests, case when e.price_type = 'free' then discovery_private.new_ticket_code() end, left(coalesce(p_source,'other'), 20), now_, now_);
  else
    -- A cancelled ticket never comes back to life: re-booking issues a new code.
    update public.rsvps r set status = 'going', guests = p_guests, updated_at = now_,
      ticket_code = case when mine.status = 'going' and r.ticket_code is not null then r.ticket_code
                         when e.price_type = 'free' then discovery_private.new_ticket_code() end,
      created_at = case when mine.status = 'cancelled' then now_ else r.created_at end
    where r.id = mine.id;
  end if;
  update public.event_waitlist w set status = 'converted'
   where w.event_id = p_event_id and w.user_id = u and w.status in ('waiting','offered');
  if mine.id is null or mine.status = 'cancelled' then
    if e.price_type = 'free' then
      perform private.notify_user(u, 'event', 'You''re on the list', left('Your spot for ' || e.title || ' is saved.', 500), '#/my-events');
    else
      perform private.notify_user(u, 'event', 'Marked as going', left('City Atlas has not booked a place or taken money for ' || e.title || '. Arrange that with the organiser.', 500), '#/my-events');
    end if;
  end if;
  return query select r.id, r.status, r.guests, r.ticket_code from public.rsvps r where r.user_id = u and r.event_id = p_event_id;
end $$;

create function public.cancel_rsvp(p_event_id uuid) returns boolean
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare u uuid := private.require_active_user(); n int; now_ timestamptz := discovery_private.now_();
        e public.events%rowtype; next_ uuid;
begin
  select * into e from public.events where id = p_event_id for update;
  if not found or discovery_private.ends(e.starts_at, e.ends_at) <= now_ then return false; end if;
  update public.rsvps r set status = 'cancelled', updated_at = now_
   where r.user_id = u and r.event_id = p_event_id and r.status = 'going';
  get diagnostics n = row_count;
  if n > 0 and e.status = 'live' and e.waitlist_enabled and e.price_type = 'free' then
    -- One offer per cancellation. The place is not held: the first to book it gets it.
    next_ := public.waitlist_offer_next(p_event_id);
    if next_ is not null then
      perform private.notify_user(next_, 'event', 'A place opened up', left(e.title || ': a place is free. It is not held for you.', 500), '#/event/' || p_event_id);
    end if;
  end if;
  return n > 0;
end $$;

-- Tell ticket holders when an event is called off.
create function discovery_private.tg_event_cancelled() returns trigger
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  perform private.notify_user(r.user_id, 'event', 'An event was cancelled', left(new.title || ' is no longer happening.', 500), '#/my-events')
  from public.rsvps r where r.event_id = new.id and r.status = 'going';
  return null;
end $$;
create trigger discovery_event_cancelled after update of status on public.events
  for each row when (old.status = 'live' and new.status = 'cancelled')
  execute function discovery_private.tg_event_cancelled();

-- Door tools: the owner or a team member with "can_manage_events" (002), while the organiser is approved.
-- Administrators have no door access: they do not need guests' names.
create function discovery_private.require_event_team(p_event uuid) returns public.events
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare e public.events%rowtype;
begin
  perform private.require_active_user();
  select * into e from public.events where id = p_event;
  -- The same message for "no such event" and "not yours".
  if not found or not public.can_manage_organiser_events(e.organiser_id) or not public.is_organiser_public(e.organiser_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return e;
end $$;

create function public.check_in_ticket(p_event_id uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare e public.events%rowtype := discovery_private.require_event_team(p_event_id);
        r public.rsvps%rowtype; who text; now_ timestamptz := discovery_private.now_();
begin
  select * into r from public.rsvps x
   where x.event_id = p_event_id and x.ticket_code = upper(trim(coalesce(p_code, ''))) for update;
  if not found then return jsonb_build_object('result', 'invalid'); end if;  -- includes codes for other events
  select display_name into who from public.profiles where id = r.user_id;
  if r.status = 'cancelled' then return jsonb_build_object('result', 'cancelled'); end if;
  if r.status = 'attended' then
    return jsonb_build_object('result','already_checked_in','display_name',who,'guests',r.guests,'checked_in_at',r.checked_in_at);
  end if;
  if e.status <> 'live'
     or now_ < e.starts_at - make_interval(hours => discovery_private.cfg('checkin.opens_hours_before')::int)
     or now_ > discovery_private.ends(e.starts_at, e.ends_at) + make_interval(hours => discovery_private.cfg('checkin.closes_hours_after')::int)
  then return jsonb_build_object('result', 'not_open'); end if;
  update public.rsvps set status = 'attended', checked_in_at = now_, updated_at = now_ where id = r.id;
  return jsonb_build_object('result','checked_in','display_name',who,'guests',r.guests,'checked_in_at',now_);
end $$;

-- Door list for the organiser's own event. Ticket codes are deliberately not returned.
create function public.event_guest_list(p_event_id uuid)
returns table (rsvp_id uuid, display_name text, guests int, status text, checked_in_at timestamptz)
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
#variable_conflict use_column
declare e public.events%rowtype := discovery_private.require_event_team(p_event_id);
begin
  -- The app does not manage entry to paid or donation events, so it does not hand out names for them.
  if e.price_type <> 'free' then return; end if;
  return query select r.id, p.display_name::text, r.guests, r.status, r.checked_in_at
    from public.rsvps r join public.profiles p on p.id = r.user_id
    where r.event_id = p_event_id and r.status <> 'cancelled'
    order by p.display_name, r.id;
end $$;

-- ---------------------------------------------------------------------------
-- Interactions
-- ---------------------------------------------------------------------------
create function public.log_interaction(p_event_id uuid, p_kind text, p_source text default 'other') returns boolean
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare u uuid := private.require_active_user(); now_ timestamptz := discovery_private.now_();
        d date := discovery_private.local_ts(discovery_private.now_())::date; n int;
begin
  if p_kind is null or p_kind not in ('view','share','click','dismiss') then raise exception 'unknown kind' using errcode = '22023'; end if;
  if not discovery_private.can_see(u, p_event_id) then return false; end if;
  if (select count(*) from public.interactions i where i.user_id = u and i.day = d) >= discovery_private.cfg('limits.interactions_per_day') then return false; end if;
  insert into public.interactions (user_id, event_id, kind, source, day, created_at)
  values (u, p_event_id, p_kind,
          case when p_source in ('feed','feed_attended','feed_stretch','feed_others','search','map','link','community') then p_source else 'other' end,
          d, now_)
  on conflict (user_id, event_id, kind, day) do nothing;  -- one per member, event, kind and day
  get diagnostics n = row_count;
  return n > 0;
end $$;

create function public.record_feed_impressions(p_section text, p_count int) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  perform private.require_active_user();
  if p_section not in ('feed_attended','feed_stretch','feed_others') or p_count is null or p_count < 1 then return; end if;
  insert into public.feed_impression_daily (day, section, shown)
  values (discovery_private.local_ts(discovery_private.now_())::date, p_section, least(p_count, 30))
  on conflict (day, section) do update set shown = public.feed_impression_daily.shown + excluded.shown;
end $$;

-- "Clear my activity": removes views, clicks, shares and dismissals. RSVPs and saves are managed separately.
create function public.clear_my_activity() returns int
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare u uuid := private.require_active_user(); n int;
begin
  delete from public.interactions where user_id = u;
  get diagnostics n = row_count;
  return n;
end $$;

-- Retention. An admin, or the database owner (SQL editor or a scheduled job), where there is no signed-in user.
create function public.purge_old_interactions(p_keep_days int default 400) returns int
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare n int;
begin
  -- Guests have no grant on this function, so "no signed-in user" can only be a database-side caller.
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from public.interactions where created_at < discovery_private.now_() - make_interval(days => greatest(p_keep_days, 30));
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Trending (time-decayed, per distinct person, aggregated)
-- ---------------------------------------------------------------------------
-- Not callable by API roles. A score exists only when at least k distinct contributing people were active.
create function discovery_private.trending()
returns table (event_id uuid, score numeric)
language sql stable set search_path = public, extensions, pg_temp as $$
  with c as (
    select discovery_private.now_() as t,
           discovery_private.cfg('trending.window_days')::int as win,
           discovery_private.cfg('trending.half_life_hours')::float8 as hl,
           discovery_private.cfg('trending.own_feed_discount') as disc,
           discovery_private.cfg('trending.w_rsvp') as w_rsvp, discovery_private.cfg('trending.w_save') as w_save,
           discovery_private.cfg('trending.w_share') as w_share, discovery_private.cfg('trending.w_click') as w_click,
           discovery_private.cfg('trending.w_view') as w_view
  ), sig as (
    select r.user_id, r.event_id, r.created_at as at, c.w_rsvp * case when r.source = 'feed_others' then c.disc else 1 end as w
      from public.rsvps r, c where r.status in ('going','attended')
    union all
    select s.user_id, s.event_id, s.created_at, c.w_save from public.saved_events s, c
    union all
    select i.user_id, i.event_id, i.created_at,
           (case i.kind when 'share' then c.w_share when 'click' then c.w_click else c.w_view end)
           * case when i.source = 'feed_others' then c.disc else 1 end
      from public.interactions i, c where i.kind <> 'dismiss'
  ), per_person as (
    select s.user_id, s.event_id,
           max(s.w::float8 * power(0.5::float8, greatest(extract(epoch from (c.t - s.at)) / 3600, 0)::float8 / c.hl)) as strength
    from sig s cross join c
    join discovery_private.public_events e on e.id = s.event_id
    where s.at > c.t - make_interval(days => c.win) and s.at <= c.t
      -- hosts cannot lift their own events
      and not exists (select 1 from discovery_private.team tm where tm.organiser_id = e.organiser_id and tm.user_id = s.user_id)
    group by s.user_id, s.event_id
  )
  select p.event_id, discovery_private.band(count(*)) * round(avg(p.strength)::numeric, 1)
  from per_person p join discovery_private.contributors co on co.user_id = p.user_id
  group by p.event_id
  having count(*) >= discovery_private.k()
$$;

-- What anyone may know about how busy an event is. No exact numbers.
create function public.event_social(p_event_ids uuid[])
returns table (event_id uuid, going_band int, availability text)
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select e.id,
    (select discovery_private.band(count(*)) from public.rsvps r
      where r.event_id = e.id and r.status in ('going','attended') and discovery_private.contributes(r.user_id)),
    case when e.price_type <> 'free' then 'ask_organiser'
         when e.capacity is null then 'open'
         when e.capacity - t.taken <= 0 then 'full'
         when e.capacity - t.taken <= greatest(2, ceil(e.capacity * 0.1)) then 'few_left'
         else 'open' end
  from discovery_private.public_events e
  cross join lateral (select coalesce(sum(r.guests),0) as taken from public.rsvps r where r.event_id = e.id and r.status in ('going','attended')) t
  where e.id = any (p_event_ids[1:200])
$$;

-- ---------------------------------------------------------------------------
-- Natural-language phrases -> filters (rules only, no external service)
-- ---------------------------------------------------------------------------
create function public.parse_search_query(p_q text) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
-- Mirrors parseQuery() in web_app/js/filters.js (a test compares results). Phrases that mean a tag on the
-- filter map become TAGS, so they combine with picked tags by the one matching rule.
-- Server-only extras: "cheap", zone names, "next week", "slow sunday" (read as the mood, not as Sunday).
declare
  t text := ' ' || regexp_replace(lower(left(coalesce(p_q, ''), 200)), '[’‘]', '''', 'g') || ' ';
  today date := discovery_private.local_ts(discovery_private.now_())::date;
  m text[]; r record; w text; words text[] := '{}';
  v_when text; v_date date; v_times text[] := '{}'; v_max numeric; v_price text; v_hood text; v_zone text;
  v_tags text[] := '{}'; v_near boolean := false; pat text; i int;
  stop constant text[] := string_to_array('a an the in on at for with and or of to from near me my i we us our can could do is are there any '
    'anything what whats what''s where show find get go going want looking some somewhere place places something things thing stuff events '
    'event this that good fun nice happening out up night friendly vibes vibe nairobi around under over please', ' ');
begin
  m := regexp_match(t, '\y(?:under|below|less than)\s+(?:kes\s*)?(\d[\d,]{0,8})(k\y)?');
  if m is not null then
    v_max := replace(m[1], ',', '')::numeric * case when m[2] is null then 1 else 1000 end;
    t := regexp_replace(t, '\y(?:under|below|less than)\s+(?:kes\s*)?\d[\d,]{0,8}(?:k\y)?', ' ');
  end if;
  if t ~ '\ycheap\y' then
    v_max := least(coalesce(v_max, 1e12), discovery_private.cfg('search.cheap_max_kes'));
    t := regexp_replace(t, '\ycheap\y', ' ', 'g');
  end if;
  pat := '\ynear ?by\y|\ynear me\y|\yclose to me\y|\yaround me\y';
  if t ~ pat then v_near := true; t := regexp_replace(t, pat, ' '); end if;
  pat := '\y(?:a )?date(?:[- ](?:night|vibes?|spot|idea))?\y|\yromantic\y';
  if t ~ pat then v_tags := v_tags || array['date','intimate']; t := regexp_replace(t, pat, ' '); end if;
  if t ~ '\yslow sunday\y' then v_tags := v_tags || 'slow-sunday'::text; t := regexp_replace(t, '\yslow sunday\y', ' '); end if;
  if t ~ '\yfree\y' then v_price := 'free'; t := regexp_replace(t, '\yfree\y', ' '); end if;
  pat := '\yby donation\y|\ydonations?\y';
  if t ~ pat then v_price := coalesce(v_price, 'donation'); t := regexp_replace(t, pat, ' '); end if;

  for r in select * from (values
      (1,'\ytonight\y','today',array['evening','late']), (2,'\ytoday\y','today',null::text[]), (3,'\ytomorrow\y','tomorrow',null),
      (4,'\y(?:this )?weekend\y','weekend',null), (5,'\ynext week\y','next_week',null), (6,'\ythis week\y','week',null)) v(o, re, wh, tm) order by o
  loop
    if t ~ r.re then
      v_when := r.wh;
      if r.tm is not null then v_times := r.tm; end if;
      t := regexp_replace(t, r.re, ' ');
    end if;
  end loop;
  m := regexp_match(t, '\y(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\y');
  if m is not null then  -- the next such day, today included
    i := array_position(array['sunday','monday','tuesday','wednesday','thursday','friday','saturday'], m[1]) - 1;
    v_when := 'date'; v_date := today + ((i - extract(dow from today)::int + 7) % 7);
    t := regexp_replace(t, '\y' || m[1] || '\y', ' ');
  end if;
  for r in select * from (values (1,'\ymorning\y','morning'), (2,'\yafternoon\y','afternoon'), (3,'\yevening\y','evening'), (4,'\ylate night\y','late')) v(o, re, tm) order by o
  loop
    if t ~ r.re then v_times := array[r.tm]; t := regexp_replace(t, r.re, ' '); end if;
  end loop;

  -- neighbourhoods before zones
  for r in select x.name, replace(lower(x.name), '''', '''?') as re, 0 as o from public.discovery_neighbourhoods x
           union all select 'Nairobi CBD', 'cbd', 1
           order by 3, 2
  loop
    pat := '\y' || r.re || '\y';
    if t ~ pat then v_hood := r.name; t := regexp_replace(t, pat, ' '); end if;
  end loop;
  for r in select * from (values ('uptown','\yuptown\y'), ('thika-road','\ythika (road|rd)\y'), ('eastlands','\yeastlands\y'),
      ('greater-nairobi','\ygreater nairobi\y')) as v(z, re)
  loop
    if v_hood is null and v_zone is null and t ~ r.re then v_zone := r.z; t := regexp_replace(t, r.re, ' '); end if;
  end loop;

  -- phrases that mean a tag on the filter map (same list as TAG_PHRASES in filters.js)
  for r in select * from (values
      (1,'chill','\y(?:chill|low-key|lowkey|relaxed)\y'), (2,'live-music','\ylive music\y'),
      (3,'high-energy','\yhigh[- ]energy\y|\ylively\y'), (4,'solo','\ysolo(?:[- ]friendly)?\y|\yalone\y|\yon my own\y'),
      (5,'family','\y(?:family(?:[- ]friendly)?|kid[- ]friendly|kids?|children)\y'), (6,'pet','\y(?:pet|dog)(?:s|[- ]friendly)?\y'),
      (7,'muslim','\ymuslim(?:[- ]friendly)?\y'), (8,'beginners','\yno experience(?: needed)?\y|\ybeginners?\y'),
      (9,'social','\ymeet(?:ing)? (?:new )?people\y|\ysocial\y'), (10,'hidden-gem','\yhidden gems?\y'),
      (11,'different','\ysomething different\y')) v(o, tag, re) order by o
  loop
    if t ~ r.re then v_tags := v_tags || r.tag::text; t := regexp_replace(t, r.re, ' '); end if;
  end loop;

  foreach w in array regexp_split_to_array(t, '[^[:alnum:]'']+') loop
    w := trim(both '''' from w);
    if length(w) > 1 and not (w = any (stop)) and coalesce(array_length(words, 1), 0) < 8 then
      words := words || regexp_split_to_array(w, '''+');
    end if;
  end loop;
  words := array(select x from unnest(words) with ordinality u(x, o) where length(x) > 1 and not (x = any (stop)) order by o);

  return jsonb_build_object('when', v_when, 'date', v_date, 'times', to_jsonb(v_times), 'price', v_price, 'max_price', v_max,
    'neighbourhood', v_hood, 'zone', v_zone, 'near_me', v_near, 'tags', to_jsonb(v_tags), 'words', to_jsonb(words));
end $$;

create function discovery_private.when_match(p_when text, p_date date, p_start timestamptz) returns boolean
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare now_local timestamp := discovery_private.local_ts(discovery_private.now_());
        today date := discovery_private.local_ts(discovery_private.now_())::date;
        s timestamp := discovery_private.local_ts(p_start);
        d date := discovery_private.local_ts(p_start)::date; night date; sat date;
begin
  if p_when is null or p_when = 'any' then return true; end if;
  if p_when = 'today' then return d = today; end if;
  if p_when = 'tomorrow' then return d = today + 1; end if;
  if p_when = 'tonight' then  -- 17:00 to 05:00; before 05:00 "tonight" is still last night
    night := (now_local - interval '5 hours')::date;
    return s >= night + time '17:00' and s < (night + 1) + time '05:00';
  end if;
  if p_when = 'weekend' then  -- the coming Saturday and Sunday (on a Sunday, just that day)
    sat := today + case when extract(dow from today) = 0 then -1 else (6 - extract(dow from today)::int) end;
    return d in (sat, sat + 1) and d >= today;
  end if;
  if p_when = 'week' then return d between today and today + 6; end if;
  if p_when = 'next_week' then return d between today + 7 and today + 13; end if;
  if p_when = 'date' then return d = p_date; end if;
  raise exception 'unknown "when" value: %', p_when using errcode = '22023';
end $$;

-- Does an event match the picked filter-map tags? Same rule as matchTags() in web_app/js/taxonomy.js:
-- every picked audience ("required") tag must match; within each cluster the other picks widen (any one will do);
-- different clusters narrow (each must be satisfied). Unknown ids are ignored.
create function discovery_private.match_tags(p_cats text[], p_moods text[], p_auds text[], p_ids text[]) returns boolean
language sql stable set search_path = public, pg_temp as $$
  with picked as (
    select t.cluster_id, t.required,
           (case t.field when 'categories' then p_cats when 'moods' then p_moods else p_auds end) && t.match_values as hit
    from public.filter_tags t where t.id = any (p_ids))
  select not exists (select 1 from picked where required and not hit)
     and not exists (select 1 from picked where not required and cluster_id is not null
                     group by cluster_id having not bool_or(hit))
$$;

-- THE filter. Search and all three For You sections use this one function, so they cannot drift apart.
-- p keys (all optional): tags[], q, when, date, days[] (0 = Sunday), times[], audiences[] (all of),
-- moods[], intent_moods[], categories[] (any of), price, max_price, zone, neighbourhood,
-- min_lat, min_lng, max_lat, max_lng. An unknown key is an error, never silently ignored.
create function discovery_private.filter_events(p jsonb)
returns table (event_id uuid, relevance real)
language plpgsql stable set search_path = public, extensions, pg_temp as $$
#variable_conflict use_column
declare f jsonb := coalesce(jsonb_strip_nulls(p), '{}'::jsonb); bad text; q jsonb; thr numeric := discovery_private.cfg('search.trgm_threshold');
  now_ timestamptz := discovery_private.now_(); q_words text[]; q_fuzzy text[];
  f_tags text[]; f_times text[]; f_aud text[]; f_moods text[]; f_intent text[]; f_cats text[]; f_days int[];
  q_times text[];
begin
  if jsonb_typeof(f) <> 'object' or length(f::text) > 4000 then raise exception 'filters must be a small object' using errcode = '22023'; end if;
  select string_agg(k, ', ') into bad from jsonb_object_keys(f) k where k not in ('tags','q','when','date','days','times','audiences',
    'moods','intent_moods','categories','price','max_price','zone','neighbourhood','min_lat','min_lng','max_lat','max_lng','ignore_tags');
  if bad is not null then raise exception 'unknown filter: %', bad using errcode = '22023'; end if;
  f_tags := array(select jsonb_array_elements_text(coalesce(f -> 'tags', '[]')));
  f_times := array(select jsonb_array_elements_text(coalesce(f -> 'times', '[]')));
  f_aud := array(select jsonb_array_elements_text(coalesce(f -> 'audiences', '[]')));
  f_moods := array(select jsonb_array_elements_text(coalesce(f -> 'moods', '[]')));
  f_intent := array(select jsonb_array_elements_text(coalesce(f -> 'intent_moods', '[]')));
  f_cats := array(select jsonb_array_elements_text(coalesce(f -> 'categories', '[]')));
  f_days := array(select jsonb_array_elements_text(coalesce(f -> 'days', '[]'))::int);
  q := public.parse_search_query(f ->> 'q');
  q_words := array(select jsonb_array_elements_text(q -> 'words'));
  q_times := array(select jsonb_array_elements_text(q -> 'times'));
  -- Tags typed in the search box join the picked ones, then ONE matching rule applies to all of them.
  -- "ignore_tags" is used by filter_options, which applies its own tag sets.
  if coalesce((f ->> 'ignore_tags')::boolean, false) then f_tags := '{}';
  else f_tags := f_tags || array(select jsonb_array_elements_text(q -> 'tags')); end if;
  -- Typo tolerance applies only to a word that matches no listed event exactly, so that a correctly
  -- spelt word ("kiln") is not stretched to a look-alike ("Kilimani").
  q_fuzzy := array(select w from unnest(q_words) w where length(w) >= 4 and not exists (
    select 1 from public.event_search s join discovery_private.public_events e on e.id = s.event_id
    where discovery_private.ends(e.starts_at, e.ends_at) > now_
      and (s.tsv @@ to_tsquery('english', w || ':*') or strpos(s.doc, w) > 0)));

  return query
  select e.id,
    (select coalesce(sum(ts_rank(s.tsv, to_tsquery('english', w || ':*')) + word_similarity(w, s.doc)), 0)::real from unnest(q_words) w)
  from discovery_private.public_events e
  join public.event_search s on s.event_id = e.id
  left join public.discovery_neighbourhoods n on n.name = e.neighbourhood
  where discovery_private.ends(e.starts_at, e.ends_at) > now_
    and discovery_private.when_match(f ->> 'when', (f ->> 'date')::date, e.starts_at)
    and discovery_private.when_match(q ->> 'when', (q ->> 'date')::date, e.starts_at)
    and (cardinality(f_days) = 0 or extract(dow from discovery_private.local_ts(e.starts_at))::int = any (f_days))
    and (cardinality(f_times) = 0 or discovery_private.time_bucket_(e.starts_at) = any (f_times))
    and (cardinality(q_times) = 0 or discovery_private.time_bucket_(e.starts_at) = any (q_times))
    and (cardinality(f_tags) = 0 or discovery_private.match_tags(discovery_private.cats(e.id), discovery_private.moods(e.id), discovery_private.audiences(e.id), f_tags))
    and discovery_private.audiences(e.id) @> f_aud
    and (cardinality(f_moods) = 0 or discovery_private.moods(e.id) && f_moods)
    and (cardinality(f_intent) = 0 or discovery_private.moods(e.id) && f_intent)
    and (cardinality(f_cats) = 0 or discovery_private.cats(e.id) && f_cats)
    and (coalesce(f ->> 'price', 'any') = 'any' or e.price_type = f ->> 'price')
    and (q ->> 'price' is null or e.price_type = q ->> 'price')
    and (f ->> 'max_price' is null or coalesce(e.price_kes, 0) <= (f ->> 'max_price')::numeric)
    and (q ->> 'max_price' is null or coalesce(e.price_kes, 0) <= (q ->> 'max_price')::numeric)
    and (coalesce(f ->> 'zone', 'any') = 'any' or n.zone = f ->> 'zone')
    and (q ->> 'zone' is null or n.zone = q ->> 'zone')
    and (coalesce(f ->> 'neighbourhood', 'any') = 'any' or e.neighbourhood = f ->> 'neighbourhood')
    and (q ->> 'neighbourhood' is null or e.neighbourhood = q ->> 'neighbourhood')
    and (f ->> 'min_lat' is null or f ->> 'max_lat' is null or e.lat::float8 between (f ->> 'min_lat')::float8 and (f ->> 'max_lat')::float8)
    and (f ->> 'min_lng' is null or f ->> 'max_lng' is null or e.lng::float8 between (f ->> 'min_lng')::float8 and (f ->> 'max_lng')::float8)
    and not exists (
      select 1 from unnest(q_words) w
      where not (s.tsv @@ to_tsquery('english', w || ':*')
                 or strpos(s.doc, w) > 0
                 or (w = any (q_fuzzy) and word_similarity(w, s.doc) >= thr)));
end $$;

create function public.search_events(
  p_q text default null,
  p_when text default 'any',            -- any | today | tonight | tomorrow | weekend | week | next_week | date
  p_date date default null,             -- with p_when = 'date'
  p_times text[] default '{}',          -- morning | afternoon | evening | late (any of)
  p_audiences text[] default '{}',      -- who is coming (all of)
  p_moods text[] default '{}',          -- any of
  p_intent_moods text[] default '{}',   -- mood shortcut chip: any of, applied on top of p_moods
  p_categories text[] default '{}',     -- any of
  p_price text default 'any',           -- any | free | paid | donation
  p_max_price int default null,         -- KES
  p_zone text default null,
  p_neighbourhood text default null,
  p_min_lat double precision default null, p_min_lng double precision default null,  -- map viewport
  p_max_lat double precision default null, p_max_lng double precision default null,
  p_lat double precision default null, p_lng double precision default null,          -- for "nearest"; never stored
  p_sort text default 'soonest',        -- soonest | nearest | tonight | trending | relevance
  p_limit int default 50,
  p_offset int default 0,
  p_tags text[] default '{}',           -- filter-map tag ids (taxonomy.js rule)
  p_days int[] default '{}')            -- days of the week, 0 = Sunday
returns table (event_id uuid, distance_km numeric, total_count bigint, result_position int)
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
#variable_conflict use_column
declare q jsonb := public.parse_search_query(p_q);
  lat0 double precision := p_lat; lng0 double precision := p_lng; v_sort text := coalesce(p_sort, 'soonest'); hood text;
  filters jsonb := jsonb_build_object('q', left(p_q, 200), 'when', p_when, 'date', p_date, 'times', to_jsonb(coalesce(p_times, '{}')),
    'audiences', to_jsonb(coalesce(p_audiences, '{}')), 'moods', to_jsonb(coalesce(p_moods, '{}')),
    'intent_moods', to_jsonb(coalesce(p_intent_moods, '{}')), 'categories', to_jsonb(coalesce(p_categories, '{}')),
    'price', p_price, 'max_price', p_max_price, 'zone', p_zone, 'neighbourhood', p_neighbourhood,
    'min_lat', p_min_lat, 'min_lng', p_min_lng, 'max_lat', p_max_lat, 'max_lng', p_max_lng,
    'tags', to_jsonb(coalesce(p_tags, '{}')), 'days', to_jsonb(coalesce(p_days, '{}')));
begin
  if v_sort not in ('soonest','nearest','tonight','trending','popular','relevance') then raise exception 'unknown sort: %', v_sort using errcode = '22023'; end if;
  if v_sort = 'popular' then v_sort := 'trending'; end if;
  if (q ->> 'near_me')::boolean and lat0 is not null then v_sort := 'nearest'; end if;
  -- "Nearest" without a device location measures from the chosen neighbourhood, if there is one.
  hood := coalesce(p_neighbourhood, q ->> 'neighbourhood');
  if lat0 is null or lng0 is null then
    select n.lat, n.lng into lat0, lng0 from public.discovery_neighbourhoods n where n.name = hood;
  end if;

  return query
  with trend as (select * from discovery_private.trending()),
  hits as (
    select e.id, e.starts_at, m.relevance as rel, tr.score as trend,
      case when lat0 is not null and e.lat is not null then
        discovery_private.km(lat0, lng0, e.lat::float8, e.lng::float8) end as dist
    from discovery_private.filter_events(filters) m
    join discovery_private.public_events e on e.id = m.event_id
    left join trend tr on tr.event_id = e.id
  ), ordered as (
    select h.id, h.dist, count(*) over () as total,
      row_number() over (order by
        case when v_sort = 'nearest' then h.dist end asc nulls last,
        case when v_sort = 'tonight' then
          case when discovery_private.when_match('tonight', null, h.starts_at) then 0
               when discovery_private.when_match('today', null, h.starts_at) then 1 else 2 end end asc,
        case when v_sort = 'trending' then h.trend end desc nulls last,
        case when v_sort = 'relevance' then h.rel end desc nulls last,
        h.starts_at, h.id) as pos
    from hits h
  )
  select o.id, round(o.dist::numeric, 2), o.total, o.pos::int from ordered o
  order by o.pos
  limit least(greatest(coalesce(p_limit, 50), 1), 100) offset greatest(coalesce(p_offset, 0), 0);
end $$;

-- For the filter panel and the floating pills. Counts are of public, upcoming events, never of people.
--   upcoming_count : listed upcoming events carrying the tag (drives "core, or offered once used")
--   matching_count : results if this pill were added to p_filters. 0 means a dead end: hide the pill.
-- Besides the map's tags it returns the time pills 'when:today', 'when:tonight', 'when:tomorrow',
-- 'when:weekend' (each replaces the current time choice) and 'free'.
-- For the filter panel and the floating pills. Counts are of public, upcoming events, never of people.
--   upcoming_count : listed upcoming events carrying the tag (drives "core, or offered once used")
--   matching_count : results if this pill were switched on. 0 means a dead end: do not offer the pill.
--   facet_count    : refine panel, like facetCount() in filters.js: events WITH this tag that fit everything
--                    else; other picks in the same cluster are set aside, because they only widen.
-- Besides the map's tags it returns the time pills 'when:today', 'when:tonight', 'when:tomorrow',
-- 'when:weekend' (each replaces the current time choice) and 'free'.
create function public.filter_options(p_filters jsonb default '{}')
returns table (tag_id text, cluster_id text, label text, kind text, core boolean, offered boolean,
               upcoming_count int, matching_count int, sort_order int, facet_count int)
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
#variable_conflict use_column
declare f jsonb := coalesce(p_filters, '{}'::jsonb) - 'ignore_tags'; picked text[]; pill record; with_pill jsonb;
begin
  picked := array(select jsonb_array_elements_text(coalesce(f -> 'tags', '[]')))
            || array(select jsonb_array_elements_text(public.parse_search_query(f ->> 'q') -> 'tags'));
  return query
  with everything as (
    select discovery_private.cats(m.event_id) as c, discovery_private.moods(m.event_id) as m, discovery_private.audiences(m.event_id) as a
    from discovery_private.filter_events('{}') m),
  others as materialized (  -- everything that passes the filters that are not tags
    select discovery_private.cats(m.event_id) as c, discovery_private.moods(m.event_id) as m, discovery_private.audiences(m.event_id) as a
    from discovery_private.filter_events(f || '{"ignore_tags":true}') m),
  counted as (
    select t.*,
      (select count(*)::int from everything x where (case t.field when 'categories' then x.c when 'moods' then x.m else x.a end) && t.match_values) as up,
      (select count(*)::int from others x where discovery_private.match_tags(x.c, x.m, x.a, picked || t.id)) as hit,
      (select count(*)::int from others x
        where (case t.field when 'categories' then x.c when 'moods' then x.m else x.a end) && t.match_values
          and discovery_private.match_tags(x.c, x.m, x.a, array(
                select p from unnest(picked) p where t.required or not exists (
                  select 1 from public.filter_tags s where s.id = p and not s.required and s.cluster_id = t.cluster_id)))) as facet
    from public.filter_tags t)
  select x.id, x.cluster_id, x.label, x.kind, x.core, x.core or x.up > 0, x.up, x.hit, x.sort_order, x.facet from counted x order by x.sort_order, x.id;

  for pill in select * from (values
      (901,'when:today','Today','{"when":"today"}'::jsonb), (902,'when:tonight','Tonight','{"when":"today","times":["evening","late"]}'),
      (903,'when:tomorrow','Tomorrow','{"when":"tomorrow"}'), (904,'when:weekend','This weekend','{"when":"weekend"}'),
      (905,'free','Free','{"price":"free"}')) v(o, id, lbl, patch)
  loop
    with_pill := case when pill.id = 'free' then f || pill.patch else (f - 'when' - 'date' - 'days' - 'times') || pill.patch end;
    return query
      with a as (select count(*)::int as n from discovery_private.filter_events(pill.patch)),
           b as (select count(*)::int as n from discovery_private.filter_events(with_pill))
      select pill.id::text, null::text, pill.lbl::text, 'pill'::text, true, true, a.n, b.n, pill.o::int, b.n from a, b;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- For You: shared features, three scorers, diversity re-ranking
-- ---------------------------------------------------------------------------
-- The member's own history: one row per event, with its strongest signal after time decay.
create function discovery_private.history(p_uid uuid)
returns table (event_id uuid, kind text, weight numeric)
language sql stable set search_path = public, extensions, pg_temp as $$
  with on_ as (
    select discovery_private.personalised(p_uid) as p,
           discovery_private.now_() as t, discovery_private.cfg('history.half_life_days')::float8 as hl
  ), raw as (
    select r.event_id,
      case when r.status = 'attended' then 'attended'
           when discovery_private.ends(e.starts_at, e.ends_at) <= o.t then 'went' else 'going' end as kind,
      case when r.status = 'attended' or discovery_private.ends(e.starts_at, e.ends_at) <= o.t then least(e.starts_at, o.t) else r.created_at end as at
    from public.rsvps r join public.events e on e.id = r.event_id, on_ o
    where r.user_id = p_uid and r.status in ('going','attended') and e.status <> 'cancelled'
    union all select s.event_id, 'saved', s.created_at from public.saved_events s where s.user_id = p_uid
    union all select i.event_id, i.kind, i.created_at from public.interactions i where i.user_id = p_uid and i.kind <> 'dismiss'
  ), w as (
    select x.event_id, x.kind,
      (discovery_private.cfg('history.w_' || x.kind)::float8
        * power(0.5::float8, greatest(extract(epoch from (o.t - x.at)) / 86400, 0)::float8 / o.hl))::numeric as weight
    from raw x, on_ o where o.p
  )
  select distinct on (w.event_id) w.event_id, w.kind, w.weight from w order by w.event_id, w.weight desc
$$;

-- Normalised tag weights (0..1 within each dimension), from history plus explicit preferences and follows.
create function discovery_private.profile_weights(p_uid uuid)
returns table (dim text, tag text, f numeric)
language sql stable set search_path = public, extensions, pg_temp as $$
  with h as (select * from discovery_private.history(p_uid)),
  p as (select discovery_private.prefs(p_uid) as j),
  raw as (
    select 'c' as dim, c.category as tag, h.weight as w from h join public.event_categories c on c.event_id = h.event_id
    union all select 'm', m.mood, h.weight from h join public.event_moods m on m.event_id = h.event_id
    union all select 'a', a.audience, h.weight from h join public.event_audiences a on a.event_id = h.event_id
    union all select 'o', e.organiser_id::text, h.weight from h join public.events e on e.id = h.event_id
    union all select 'z', n.zone, h.weight from h join public.events e on e.id = h.event_id
              join public.discovery_neighbourhoods n on n.name = e.neighbourhood
    union all select 'c', x, discovery_private.cfg('history.pref_weight') from p, unnest(discovery_private.pref_list(p.j, 'categories')) x
    union all select 'm', x, discovery_private.cfg('history.pref_weight') from p, unnest(discovery_private.pref_list(p.j, 'moods')) x
    union all select 'z', x, discovery_private.cfg('history.pref_weight') from p, unnest(discovery_private.pref_list(p.j, 'zones')) x
  ), s as (select raw.dim, raw.tag, sum(raw.w) as w from raw group by 1, 2)
  select s.dim, s.tag, s.w / nullif(max(s.w) over (partition by s.dim), 0) from s
  union all
  select 'follow', fo.organiser_id::text, 1 from public.follows fo
  where fo.user_id = p_uid and discovery_private.personalised(p_uid)
$$;

-- Everything the three scorers need, for each event that may be recommended to this member.
create function discovery_private.features(p_uid uuid, p_exclude uuid[], p_filters jsonb)
returns table (
  event_id uuid, title text, organiser_id uuid, organiser_name text, cats text[], moods text[], starts_at timestamptz,
  a_cat numeric, a_mood numeric, a_org numeric, a_zone numeric, a_aud numeric, followed boolean, price_fit numeric,
  co numeric, soon numeric, is_new numeric, dismiss_sim numeric, novelty numeric, new_category text, bridge_mood text,
  anchor_title text, anchor_kind text, pref_match text, going_band int, host_band int, trend numeric)
language sql stable set search_path = public, extensions, pg_temp as $$
  with t as (select discovery_private.now_() as t),
  j as (select discovery_private.prefs(p_uid) as j),
  hist as (select h.*, discovery_private.tags(h.event_id) as tags from discovery_private.history(p_uid) h),
  w as (select * from discovery_private.profile_weights(p_uid)),
  pr as (  -- what this member usually pays
    select percentile_cont(0.5) within group (order by e.price_kes) as med
    from hist h join public.events e on e.id = h.event_id
    where h.kind in ('attended','went','going','saved') and e.price_type = 'paid' and e.price_kes > 0),
  dismissed as (
    select i.event_id, discovery_private.tags(i.event_id) as tags from public.interactions i where i.user_id = p_uid and i.kind = 'dismiss'),
  cand as (
    select e.id, e.title::text as title, e.organiser_id, o.name::text as organiser_name, e.starts_at, e.price_type, e.price_kes, e.neighbourhood,
      discovery_private.cats(e.id) as cats, discovery_private.moods(e.id) as moods, discovery_private.audiences(e.id) as auds,
      discovery_private.tags(e.id) as tags, coalesce(e.published_at, e.created_at) as listed_at
    from discovery_private.public_events e
    join public.organisers o on o.id = e.organiser_id, t, j
    where e.starts_at > t.t - interval '1 hour' and discovery_private.ends(e.starts_at, e.ends_at) > t.t
      and not (e.id = any (coalesce(p_exclude, '{}')))
      and (coalesce(p_filters, '{}'::jsonb) = '{}'::jsonb or e.id in (select fe.event_id from discovery_private.filter_events(p_filters) fe))
      and not exists (select 1 from public.rsvps r where r.user_id = p_uid and r.event_id = e.id and r.status in ('going','attended'))
      and not exists (select 1 from public.saved_events s where s.user_id = p_uid and s.event_id = e.id)
      and not exists (select 1 from dismissed d where d.event_id = e.id)
      and not discovery_private.is_team(p_uid, e.organiser_id)
      and (coalesce(j.j ->> 'free_only', 'false') <> 'true' or e.price_type = 'free')
      and (e.price_type <> 'free' or e.capacity is null or e.capacity > (select coalesce(sum(r.guests), 0) from public.rsvps r where r.event_id = e.id and r.status in ('going','attended')))
  ),
  -- Co-attendance. Only public events are used, on both sides, and only contributing members.
  my_past as (
    select h.event_id from hist h
    where h.kind in ('attended','went','going') and exists (select 1 from discovery_private.public_events pe where pe.id = h.event_id)),
  peers as (
    select distinct r.user_id from public.rsvps r join my_past m on m.event_id = r.event_id
    join discovery_private.contributors ct on ct.user_id = r.user_id
    where r.status in ('going','attended') and r.user_id is distinct from p_uid),
  peer_n as (select count(*) as n from peers),
  turnout as (  -- contributing people per candidate, and how many of them are peers
    select r.event_id, count(*) as total, count(*) filter (where pe.user_id is not null) as peer
    from public.rsvps r join cand c on c.id = r.event_id
    join discovery_private.contributors ct on ct.user_id = r.user_id
    left join peers pe on pe.user_id = r.user_id
    where r.status in ('going','attended') and r.user_id is distinct from p_uid
      and not exists (select 1 from discovery_private.team tm where tm.organiser_id = c.organiser_id and tm.user_id = r.user_id)
    group by r.event_id),
  host as (  -- people who went to a host's recently finished public events
    select e.organiser_id, count(distinct r.user_id) as people
    from public.rsvps r join discovery_private.public_events e on e.id = r.event_id
    join discovery_private.contributors ct on ct.user_id = r.user_id, t
    where r.status in ('going','attended') and r.user_id is distinct from p_uid
      and discovery_private.ends(e.starts_at, e.ends_at) <= t.t
      and e.starts_at > t.t - make_interval(days => discovery_private.cfg('others.host_window_days')::int)
      and not exists (select 1 from discovery_private.team tm where tm.organiser_id = e.organiser_id and tm.user_id = r.user_id)
    group by e.organiser_id),
  trend as (select * from discovery_private.trending())
  select c.id, c.title, c.organiser_id, c.organiser_name, c.cats, c.moods, c.starts_at,
    dc.aff, dm.aff, coalesce(org.f, 0), coalesce(zn.f, 0), da.aff,
    fol.tag is not null,
    case when c.price_type <> 'paid' or coalesce(c.price_kes, 0) = 0 then 1
         when pr.med is null then 0.5
         when c.price_kes <= pr.med * 1.25 then 1
         else greatest(0, 1 - (c.price_kes - pr.med::numeric * 1.25) / (pr.med::numeric * 1.25 + 1000)) end::numeric,
    -- cosine similarity between "people like me" and this event's people, on banded counts; popular events are not favoured
    case when discovery_private.band(tn.peer) is not null then
      least(1, discovery_private.band(tn.peer)
               / sqrt(discovery_private.band((select n from peer_n))::numeric * discovery_private.band(tn.total)))
    else 0 end::numeric,
    power(0.5::float8, (greatest(extract(epoch from (c.starts_at - t.t)), 0) / 86400)::float8
                        / discovery_private.cfg('soon.half_life_days')::float8)::numeric,
    case when c.listed_at > t.t - make_interval(days => discovery_private.cfg('new.window_days')::int) then 1 else 0 end::numeric,
    -- hidden events stay hidden for everyone; marking down look-alikes is personalisation
    case when discovery_private.personalised(p_uid)
         then coalesce((select max(discovery_private.jaccard(c.tags, d.tags)) from dismissed d), 0) else 0 end,
    (0.6 * (1 - dc.fam) + 0.25 * (1 - dm.fam) + 0.15 * (1 - coalesce(zn.f, 0)))::numeric,
    (select x from unnest(c.cats) x left join w on w.dim = 'c' and w.tag = x
      where coalesce(w.f, 0) < discovery_private.cfg('stretch.new_category_below') order by coalesce(w.f, 0), x limit 1),
    (select w.tag from w where w.dim = 'm' and w.tag = any (c.moods) order by w.f desc, w.tag limit 1),
    an.title, an.kind,
    (select string_agg(x, ', ') from (
       select x from unnest(discovery_private.pref_list(j.j, 'moods') || discovery_private.pref_list(j.j, 'categories')) x
       where x = any (c.moods || c.cats) order by x limit 2) y),
    discovery_private.band(coalesce(tn.total, 0)),
    discovery_private.band(coalesce(hs.people, 0)),
    tr.score
  from cand c
  cross join t cross join j cross join pr
  -- affinity = half the best match + half the average, so tagging an event with everything does not pay
  cross join lateral (select coalesce(0.5 * max(coalesce(w.f,0)) + 0.5 * avg(coalesce(w.f,0)), 0) as aff, coalesce(avg(coalesce(w.f,0)), 0) as fam
     from unnest(c.cats) x left join w on w.dim = 'c' and w.tag = x) dc
  cross join lateral (select coalesce(0.5 * max(coalesce(w.f,0)) + 0.5 * avg(coalesce(w.f,0)), 0) as aff, coalesce(avg(coalesce(w.f,0)), 0) as fam
     from unnest(c.moods) x left join w on w.dim = 'm' and w.tag = x) dm
  cross join lateral (select coalesce(0.5 * max(coalesce(w.f,0)) + 0.5 * avg(coalesce(w.f,0)), 0) as aff
     from unnest(c.auds) x left join w on w.dim = 'a' and w.tag = x) da
  left join w org on org.dim = 'o' and org.tag = c.organiser_id::text
  left join w fol on fol.dim = 'follow' and fol.tag = c.organiser_id::text
  left join public.discovery_neighbourhoods nb on nb.name = c.neighbourhood
  left join w zn on zn.dim = 'z' and zn.tag = nb.zone
  left join turnout tn on tn.event_id = c.id
  left join host hs on hs.organiser_id = c.organiser_id
  left join trend tr on tr.event_id = c.id
  left join lateral (  -- the past event that best explains this suggestion; real attendance wins over saves
    select e2.title::text as title, h.kind
    from hist h join public.events e2 on e2.id = h.event_id
    where h.kind in ('attended','went','going','saved') and discovery_private.jaccard(c.tags, h.tags) >= 0.15
    order by case h.kind when 'attended' then 0 when 'went' then 1 when 'going' then 2 else 3 end,
             discovery_private.jaccard(c.tags, h.tags) desc, h.weight desc, e2.title
    limit 1) an on true
$$;

-- Greedy maximal-marginal-relevance re-ranking with per-host and per-category caps.
-- Caps are relaxed only if the list could not otherwise be filled.
create function discovery_private.diversify(p_items jsonb, p_limit int)
returns table (event_id uuid, score numeric, reason text, reason_code text, is_fallback boolean, result_position int)
language plpgsql volatile set search_path = public, extensions, pg_temp as $$
declare lam numeric := discovery_private.cfg('diversity.lambda');
  cap_org int := discovery_private.cfg('diversity.max_per_organiser')::int;
  cap_cat int := discovery_private.cfg('diversity.max_per_category')::int;
  pool jsonb := coalesce(p_items, '[]'::jsonb); best jsonb; strict boolean := true;
  org_n jsonb := '{}'; cat_n jsonb := '{}'; top numeric; i int := 0; best_tags text[]; c text;
begin
  select nullif(max((x ->> 'score')::numeric), 0) into top from jsonb_array_elements(pool) x;
  while i < p_limit and jsonb_array_length(pool) > 0 loop
    best := null;
    -- "sim" on each waiting item is its largest similarity to anything already chosen
    select t.x into best from jsonb_array_elements(pool) t(x)
    where not strict or (
      coalesce((org_n ->> (t.x ->> 'org'))::int, 0) < cap_org
      and not exists (select 1 from jsonb_array_elements_text(t.x -> 'cats') cc where coalesce((cat_n ->> cc)::int, 0) >= cap_cat))
    order by lam * coalesce((t.x ->> 'score')::numeric / top, 0) - (1 - lam) * coalesce((t.x ->> 'sim')::numeric, 0) desc,
             (t.x ->> 'score')::numeric desc, (t.x ->> 'starts_at')::timestamptz, t.x ->> 'id'
    limit 1;
    if best is null then
      exit when not strict;
      strict := false; continue;
    end if;
    i := i + 1;
    org_n := jsonb_set(org_n, array[best ->> 'org'], to_jsonb(coalesce((org_n ->> (best ->> 'org'))::int, 0) + 1));
    for c in select jsonb_array_elements_text(best -> 'cats') loop
      cat_n := jsonb_set(cat_n, array[c], to_jsonb(coalesce((cat_n ->> c)::int, 0) + 1));
    end loop;
    best_tags := array(select jsonb_array_elements_text(best -> 'tags'));
    select coalesce(jsonb_agg(t.x || jsonb_build_object('sim', greatest(coalesce((t.x ->> 'sim')::numeric, 0),
             discovery_private.jaccard(array(select jsonb_array_elements_text(t.x -> 'tags')), best_tags)))), '[]'::jsonb)
      into pool from jsonb_array_elements(pool) t(x) where t.x ->> 'id' <> best ->> 'id';
    event_id := (best ->> 'id')::uuid; score := round((best ->> 'score')::numeric, 4); reason := best ->> 'reason';
    reason_code := best ->> 'code'; is_fallback := (best ->> 'fallback')::boolean; result_position := i;
    return next;
  end loop;
end $$;

create function discovery_private.item(p_id uuid, p_score numeric, p_reason text, p_code text, p_fallback boolean, p_org uuid, p_cats text[], p_moods text[], p_start timestamptz)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('id', p_id, 'score', p_score, 'reason', p_reason, 'code', p_code, 'fallback', p_fallback, 'org', p_org,
    'cats', to_jsonb(p_cats), 'starts_at', p_start,
    'tags', to_jsonb(array(select 'c:' || x from unnest(p_cats) x) || array(select 'm:' || x from unnest(p_moods) x) || array['o:' || p_org::text]))
$$;

-- Section 1: based on what you have been to.
create function public.feed_because_you_went(p_limit int default 10, p_exclude uuid[] default '{}', p_filters jsonb default '{}')
returns table (event_id uuid, score numeric, reason text, reason_code text, is_fallback boolean, result_position int)
language plpgsql volatile security definer set search_path = public, extensions, pg_temp as $$
#variable_conflict use_column
declare u uuid := auth.uid(); items jsonb; n int := least(greatest(coalesce(p_limit, 10), 1), 30);
  has_taste boolean := exists (select 1 from discovery_private.profile_weights(auth.uid()));
begin
  with f as (select * from discovery_private.features(u, p_exclude, p_filters)),
  s as (
    select f.*,
      discovery_private.cfg('attended.w_category') * f.a_cat + discovery_private.cfg('attended.w_mood') * f.a_mood
      + discovery_private.cfg('attended.w_organiser') * greatest(f.a_org, case when f.followed then 1 else 0 end)
      + discovery_private.cfg('attended.w_zone') * f.a_zone + discovery_private.cfg('attended.w_price') * f.price_fit
      + discovery_private.cfg('attended.w_co') * f.co + discovery_private.cfg('attended.w_soon') * f.soon
      + discovery_private.cfg('attended.w_new') * f.is_new - discovery_private.cfg('dismiss.penalty') * f.dismiss_sim as sc
    from f
    where f.a_cat > 0 or f.a_mood > 0 or f.a_org > 0 or f.followed or f.co > 0),
  top as (select * from s where sc > 0 order by sc desc, starts_at, event_id limit 100)
  select jsonb_agg(discovery_private.item(top.event_id, top.sc,
      case
        when anchor_kind in ('attended','went') then 'Because you went to ' || anchor_title
        when anchor_kind = 'going' then 'Because you''re going to ' || anchor_title
        when anchor_kind = 'saved' then 'Because you saved ' || anchor_title
        when followed then 'From ' || organiser_name || ', a host you follow'
        when pref_match is not null then 'Matches your picks: ' || pref_match
        when co > 0 then 'Popular with people who go to the same things as you'
        else 'Close to what you have been looking at' end,
      case when anchor_kind in ('attended','went') then 'attended' when anchor_kind = 'going' then 'going'
           when anchor_kind = 'saved' then 'saved' when followed then 'follow' when pref_match is not null then 'preference'
           when co > 0 then 'co_attendance' else 'browsing' end,
      false, organiser_id, cats, moods, starts_at))
  into items from top;

  if items is null then  -- cold start: nothing to go on, so say so
    with f as (select * from discovery_private.features(u, p_exclude, p_filters)),
    top as (
      select f.*, 0.6 * f.soon + 0.4 * coalesce(f.trend / nullif(max(f.trend) over (), 0), 0) + 0.02 * f.is_new as sc
      from f order by sc desc, starts_at, event_id limit 100)
    select jsonb_agg(discovery_private.item(top.event_id, top.sc,
        case when has_taste then 'Coming up soon. Nothing here is close to your past plans yet'
             else 'A place to start. Save or RSVP and this gets personal' end,
        case when has_taste then 'nothing_close' else 'cold_start' end, true, organiser_id, cats, moods, starts_at))
    into items from top;
  end if;
  return query select * from discovery_private.diversify(items, n);
end $$;

-- Section 2: what you have been missing. A step outside the usual, with a reason to believe you will like it.
create function public.feed_missing_out(p_limit int default 10, p_exclude uuid[] default '{}', p_filters jsonb default '{}')
returns table (event_id uuid, score numeric, reason text, reason_code text, is_fallback boolean, result_position int)
language plpgsql volatile security definer set search_path = public, extensions, pg_temp as $$
#variable_conflict use_column
declare u uuid := auth.uid(); items jsonb; n int := least(greatest(coalesce(p_limit, 10), 1), 30); known boolean;
  tgt numeric := discovery_private.cfg('stretch.novelty_target');
begin
  if coalesce(discovery_private.prefs(u) ->> 'open_to_new', 'true') = 'false' then return; end if;
  known := exists (select 1 from discovery_private.profile_weights(u) w where w.dim in ('c','m'));
  if known then
    with f as (select * from discovery_private.features(u, p_exclude, p_filters)),
    r as (
      select f.*,
        discovery_private.cfg('stretch.r_mood') * f.a_mood + discovery_private.cfg('stretch.r_co') * f.co
        + discovery_private.cfg('stretch.r_audience') * f.a_aud + discovery_private.cfg('stretch.r_zone') * f.a_zone
        + discovery_private.cfg('stretch.r_price') * f.price_fit as rel
      from f
      where f.new_category is not null and (f.a_mood > 0 or f.co > 0)
        and f.price_fit >= discovery_private.cfg('stretch.min_price_fit')),
    s as (
      select r.*, discovery_private.cfg('stretch.w_relevance') * r.rel
        + discovery_private.cfg('stretch.w_closeness') * (1 - abs(r.novelty - tgt) / greatest(tgt, 1 - tgt))
        - discovery_private.cfg('dismiss.penalty') * r.dismiss_sim as sc
      from r where r.rel >= discovery_private.cfg('stretch.min_relevance')),
    top as (select * from s where sc > 0 order by sc desc, starts_at, event_id limit 100)
    select jsonb_agg(discovery_private.item(top.event_id, top.sc,
        case when co > 0 then 'Something new: ' || new_category || '. People who go to the same things as you are going'
             else 'Something new: ' || new_category || ', with the ' || bridge_mood || ' mood you like' end,
        case when co > 0 then 'stretch_co_attendance' else 'stretch_mood' end,
        false, organiser_id, cats, moods, starts_at))
    into items from top;
  else  -- cold start: offer variety and make no claim about the person
    with f as (select * from discovery_private.features(u, p_exclude, p_filters)),
    ranked as (select f.*, row_number() over (partition by f.cats[1] order by f.starts_at, f.event_id) as rn from f),
    top as (select * from ranked order by rn, starts_at, event_id limit 100)
    select jsonb_agg(discovery_private.item(top.event_id, 1.0 / rn,
        'Something to try: ' || coalesce(cats[1], 'a first look'), 'cold_start', true, organiser_id, cats, moods, starts_at))
    into items from top;
  end if;
  return query select * from discovery_private.diversify(items, n);
end $$;

-- Section 3: where other people have been going. Banded totals only.
create function public.feed_others_going(p_limit int default 10, p_exclude uuid[] default '{}', p_filters jsonb default '{}')
returns table (event_id uuid, score numeric, reason text, reason_code text, is_fallback boolean, result_position int)
language plpgsql volatile security definer set search_path = public, extensions, pg_temp as $$
#variable_conflict use_column
declare u uuid := auth.uid(); items jsonb; n int := least(greatest(coalesce(p_limit, 10), 1), 30);
begin
  with f as (select * from discovery_private.features(u, p_exclude, p_filters)),
  m as (select max(going_band) as g, max(trend) as tr, max(host_band) as h from f),
  s as (
    select f.*,
      discovery_private.cfg('others.w_going') * coalesce(ln(1 + f.going_band) / nullif(ln(1 + m.g), 0), 0)::numeric
      + discovery_private.cfg('others.w_trend') * coalesce(f.trend / nullif(m.tr, 0), 0)
      + discovery_private.cfg('others.w_host') * coalesce(ln(1 + f.host_band) / nullif(ln(1 + m.h), 0), 0)::numeric
      - discovery_private.cfg('dismiss.penalty') * f.dismiss_sim as sc
    from f cross join m
    where f.going_band is not null or f.host_band is not null),  -- views alone are not "going"
  top as (select * from s where sc > 0 order by sc desc, starts_at, event_id limit 100)
  select jsonb_agg(discovery_private.item(top.event_id, top.sc,
      case when going_band is not null then going_band || '+ people are going'
           else host_band || '+ people have been to ' || organiser_name || ' events lately' end,
      case when going_band is not null then 'going' else 'host_turnout' end,
      false, organiser_id, cats, moods, starts_at))
  into items from top;

  if items is null then
    with f as (select * from discovery_private.features(u, p_exclude, p_filters)),
    top as (select * from f order by starts_at, event_id limit 100)
    select jsonb_agg(discovery_private.item(top.event_id, top.soon,
        'Coming up soon. Too little activity so far to say where people are going', 'cold_start', true, organiser_id, cats, moods, starts_at))
    into items from top;
  end if;
  return query select * from discovery_private.diversify(items, n);
end $$;

-- All three sections in one call, with no event shown twice.
create function public.for_you_feed(p_limit int default 8, p_filters jsonb default '{}')
returns table (section text, event_id uuid, score numeric, reason text, reason_code text, is_fallback boolean, result_position int)
language plpgsql volatile security definer set search_path = public, extensions, pg_temp as $$
#variable_conflict use_column
declare n int := least(greatest(coalesce(p_limit, 8), 1), 10);
  lists jsonb; shown uuid[] := '{}'; taken int[] := array[0,0,0]; x jsonb; i int; turn int;
  names constant text[] := array['feed_attended','feed_stretch','feed_others'];
begin
  lists := jsonb_build_array(
    (select coalesce(jsonb_agg(to_jsonb(a) order by a.result_position), '[]') from public.feed_because_you_went(n * 3, '{}', p_filters) a),
    (select coalesce(jsonb_agg(to_jsonb(b) order by b.result_position), '[]') from public.feed_missing_out(n * 3, '{}', p_filters) b),
    (select coalesce(jsonb_agg(to_jsonb(c) order by c.result_position), '[]') from public.feed_others_going(n * 3, '{}', p_filters) c));
  -- The sections take turns picking, so a small catalogue is shared out and the last section is not starved.
  for turn in 1..n loop
    for i in 1..3 loop
      select y into x from jsonb_array_elements(lists -> (i - 1)) with ordinality t(y, o)
       where not ((y ->> 'event_id')::uuid = any (shown)) order by o limit 1;
      continue when x is null;
      taken[i] := taken[i] + 1; shown := shown || (x ->> 'event_id')::uuid;
      section := names[i]; event_id := (x ->> 'event_id')::uuid; score := (x ->> 'score')::numeric;
      reason := x ->> 'reason'; reason_code := x ->> 'reason_code'; is_fallback := (x ->> 'is_fallback')::boolean;
      result_position := taken[i]; return next;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Organiser analytics (own organisation only, or admin)
-- ---------------------------------------------------------------------------
create function discovery_private.require_organiser(p_organiser uuid) returns void
language plpgsql stable set search_path = public, extensions, pg_temp as $$
begin
  if not coalesce(public.can_view_organiser_analytics(p_organiser), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
end $$;

-- 002's convention for figures about browsing: 0 and 5+ are shown, 1 to 4 come back as null.
create function discovery_private.suppress(n bigint) returns bigint
language sql stable set search_path = public, pg_temp as $$ select public.suppress_small_count(n)::bigint $$;

-- Per event. RSVP and check-in totals are exact (the host also has the door list). Browsing figures are suppressed below k.
create function public.organiser_event_stats(p_organiser_id uuid)
returns table (event_id uuid, title text, starts_at timestamptz, status text, visibility text, capacity int,
               rsvp_count bigint, places_taken bigint, checked_in bigint, cancelled bigint, fill_pct numeric,
               savers bigint, viewers bigint, sharers bigint)
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
#variable_conflict use_column
begin
  perform discovery_private.require_organiser(p_organiser_id);
  return query
  select e.id, e.title::text, e.starts_at, e.status::text, e.visibility::text, e.capacity::int,
    -- Free events have a door list, so totals are exact. "I'm going" on other events follows the 1-to-4 rule.
    case when e.price_type = 'free' then r.n else discovery_private.suppress(
      (select count(*) from public.rsvps y where y.event_id = e.id and y.status in ('going','attended') and discovery_private.contributes(y.user_id))) end,
    case when e.price_type = 'free' then r.places end,
    case when e.price_type = 'free' then r.came end,
    case when e.price_type = 'free' then r.gone end,
    case when e.price_type = 'free' then round(100.0 * r.places / nullif(e.capacity, 0), 1) end,
    discovery_private.suppress((select count(*) from public.saved_events s where s.event_id = e.id and discovery_private.contributes(s.user_id))),
    discovery_private.suppress((select count(distinct i.user_id) from public.interactions i where i.event_id = e.id and i.kind = 'view' and discovery_private.contributes(i.user_id))),
    discovery_private.suppress((select count(distinct i.user_id) from public.interactions i where i.event_id = e.id and i.kind = 'share' and discovery_private.contributes(i.user_id)))
  from public.events e
  cross join lateral (
    select count(*) filter (where x.status in ('going','attended')) as n,
           coalesce(sum(x.guests) filter (where x.status in ('going','attended')), 0)::bigint as places,
           count(*) filter (where x.status = 'attended') as came,
           count(*) filter (where x.status = 'cancelled') as gone
    from public.rsvps x where x.event_id = e.id) r
  where e.organiser_id = p_organiser_id
  order by e.starts_at desc, e.id;
end $$;

-- Headline figures for the last p_days against the p_days before.
create function public.organiser_overview(p_organiser_id uuid, p_days int default 30) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare d int := least(greatest(coalesce(p_days, 30), 7), 365); now_ timestamptz := discovery_private.now_();
  periods jsonb := '{}'::jsonb; i int; a timestamptz; b timestamptz; one jsonb;
begin
  perform discovery_private.require_organiser(p_organiser_id);
  for i in 0..1 loop
    b := now_ - make_interval(days => d * i); a := b - make_interval(days => d);
    with mine as (select id, price_type from public.events where organiser_id = p_organiser_id),
    rs as (select r.* from public.rsvps r join mine m on m.id = r.event_id
            where m.price_type = 'free' and r.status in ('going','attended') and r.created_at > a and r.created_at <= b),
    interest as (select distinct r.user_id from public.rsvps r join mine m on m.id = r.event_id
            where m.price_type <> 'free' and r.status in ('going','attended') and r.created_at > a and r.created_at <= b
              and discovery_private.contributes(r.user_id)),
    viewed as (select distinct x.user_id, x.event_id from public.interactions x join mine m on m.id = x.event_id
            where x.kind = 'view' and x.created_at > a and x.created_at <= b and discovery_private.contributes(x.user_id)),
    acted as (  -- people-event pairs that went from a view to a save or an RSVP
      select v.user_id, v.event_id from viewed v
      where exists (select 1 from public.saved_events s where s.user_id = v.user_id and s.event_id = v.event_id)
         or exists (select 1 from public.rsvps r where r.user_id = v.user_id and r.event_id = v.event_id and r.status <> 'cancelled')),
    sv as (select s.user_id from public.saved_events s join mine m on m.id = s.event_id
            where s.created_at > a and s.created_at <= b and discovery_private.contributes(s.user_id))
    select jsonb_build_object(
      'rsvps', (select count(*) from rs),
      'places', (select coalesce(sum(guests), 0) from rs),
      'going_to_paid_or_donation', discovery_private.suppress((select count(*) from interest)),
      'viewers', discovery_private.suppress((select count(distinct user_id) from viewed)),
      'savers', discovery_private.suppress((select count(distinct user_id) from sv)),
      'engagement_rate_pct', case when (select count(distinct user_id) from viewed) >= discovery_private.k()
            and (select count(distinct user_id) from acted) >= discovery_private.k()
          then round(100.0 * (select count(*) from acted) / nullif((select count(*) from viewed), 0), 1) end,
      'followers_at_end', discovery_private.follower_count(p_organiser_id, b))
    into one;
    periods := periods || jsonb_build_object(case i when 0 then 'current' else 'previous' end, one);
  end loop;
  return periods || jsonb_build_object('days', d, 'min_group', discovery_private.k(),
    'notes', 'rsvps and places are free events only. null means 1 to 4 people. No revenue figure: City Atlas takes no payments.');
end $$;

create function public.organiser_timeseries(p_organiser_id uuid, p_weeks int default 8)
returns table (week_start date, rsvps bigint, places bigint, viewers bigint, savers bigint)
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
#variable_conflict use_column
declare w int := least(greatest(coalesce(p_weeks, 8), 1), 52);
  this_week date := date_trunc('week', discovery_private.local_ts(discovery_private.now_()))::date;
begin
  perform discovery_private.require_organiser(p_organiser_id);
  return query
  select g.wk,
    (select count(*) from public.rsvps r join public.events e on e.id = r.event_id
      where e.organiser_id = p_organiser_id and e.price_type = 'free' and r.status in ('going','attended') and date_trunc('week', discovery_private.local_ts(r.created_at))::date = g.wk),
    (select coalesce(sum(r.guests), 0)::bigint from public.rsvps r join public.events e on e.id = r.event_id
      where e.organiser_id = p_organiser_id and e.price_type = 'free' and r.status in ('going','attended') and date_trunc('week', discovery_private.local_ts(r.created_at))::date = g.wk),
    discovery_private.suppress((select count(distinct i.user_id) from public.interactions i join public.events e on e.id = i.event_id
      where e.organiser_id = p_organiser_id and i.kind = 'view' and discovery_private.contributes(i.user_id) and date_trunc('week', discovery_private.local_ts(i.created_at))::date = g.wk)),
    discovery_private.suppress((select count(distinct s.user_id) from public.saved_events s join public.events e on e.id = s.event_id
      where e.organiser_id = p_organiser_id and discovery_private.contributes(s.user_id) and date_trunc('week', discovery_private.local_ts(s.created_at))::date = g.wk))
  from (select this_week - 7 * s as wk from generate_series(0, w - 1) s) g
  order by g.wk;
end $$;

-- How people found the events they opened: feed, search, map, shared link, community.
create function public.organiser_discovery_sources(p_organiser_id uuid, p_days int default 30)
returns table (source text, people bigint)
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
#variable_conflict use_column
begin
  perform discovery_private.require_organiser(p_organiser_id);
  return query
  select case when i.source like 'feed%' then 'feed' else i.source end, count(distinct i.user_id)
  from public.interactions i join public.events e on e.id = i.event_id
  where e.organiser_id = p_organiser_id and i.kind in ('view','click') and discovery_private.contributes(i.user_id)
    and i.created_at > discovery_private.now_() - make_interval(days => least(greatest(coalesce(p_days, 30), 7), 365))
  group by 1 having count(distinct i.user_id) >= discovery_private.k()
  order by 2 desc, 1;
end $$;

-- Return-attendee rate. Age bands are not offered: City Atlas does not collect age.
create function public.organiser_audience(p_organiser_id uuid, p_days int default 90) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare total bigint; repeat_ bigint; now_ timestamptz := discovery_private.now_();
  d int := least(greatest(coalesce(p_days, 90), 30), 730);
begin
  perform discovery_private.require_organiser(p_organiser_id);
  select count(*), count(*) filter (where c >= 2) into total, repeat_ from (
    select r.user_id, count(*) as c from public.rsvps r join public.events e on e.id = r.event_id
    where e.organiser_id = p_organiser_id and r.status in ('going','attended') and discovery_private.contributes(r.user_id)
      and discovery_private.ends(e.starts_at, e.ends_at) <= now_ and e.starts_at > now_ - make_interval(days => d)
    group by r.user_id) x;
  return jsonb_build_object('days', d,
    'attendees', discovery_private.suppress(total),
    -- both sides of the split must reach k, otherwise the rate would describe a handful of people
    'return_rate_pct', case when repeat_ >= discovery_private.k() and total - repeat_ >= discovery_private.k() then round(100.0 * repeat_ / total, 1) end,
    'followers', discovery_private.follower_count(p_organiser_id, now_),
    'min_group', discovery_private.k());
end $$;

-- ---------------------------------------------------------------------------
-- Row level security and grants: deny by default
-- ---------------------------------------------------------------------------
alter table public.rsvps enable row level security;
alter table public.saved_events enable row level security;
alter table public.interactions enable row level security;
alter table public.feed_impression_daily enable row level security;
alter table public.discovery_neighbourhoods enable row level security;
alter table public.discovery_config enable row level security;
alter table public.event_search enable row level security;
alter table public.filter_clusters enable row level security;
alter table public.filter_tags enable row level security;
revoke all on public.filter_clusters, public.filter_tags from public, anon, authenticated;
grant select on public.filter_clusters, public.filter_tags to anon, authenticated;
grant insert, update, delete on public.filter_clusters, public.filter_tags to authenticated;
create policy clusters_read on public.filter_clusters for select to anon, authenticated using (true);
create policy clusters_admin on public.filter_clusters for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy tags_read on public.filter_tags for select to anon, authenticated using (true);
create policy tags_admin on public.filter_tags for all to authenticated using (public.is_admin()) with check (public.is_admin());

revoke all on public.rsvps, public.saved_events, public.interactions, public.feed_impression_daily,
  public.discovery_neighbourhoods, public.discovery_config, public.event_search from public, anon, authenticated;

grant select on public.rsvps to authenticated;                       -- writes only through the functions above
grant select, delete on public.saved_events to authenticated;
grant insert (event_id, user_id) on public.saved_events to authenticated;  -- created_at cannot be forged
grant select, delete on public.interactions to authenticated;         -- inserts only through log_interaction
grant select on public.feed_impression_daily to authenticated;
grant select on public.discovery_neighbourhoods to anon, authenticated;
grant insert, update, delete on public.discovery_neighbourhoods to authenticated;
grant select, insert, update, delete on public.discovery_config to authenticated;
grant select on public.discovery_config to anon;

create policy rsvps_own_read on public.rsvps for select to authenticated using (user_id = auth.uid());
create policy saved_own_read on public.saved_events for select to authenticated using (user_id = auth.uid());
create policy saved_own_insert on public.saved_events for insert to authenticated
  with check (user_id = auth.uid() and public.is_active_user() and public.can_save_event(event_id));
create policy saved_own_delete on public.saved_events for delete to authenticated using (user_id = auth.uid());
create policy interactions_own_read on public.interactions for select to authenticated using (user_id = auth.uid());
create policy interactions_own_delete on public.interactions for delete to authenticated using (user_id = auth.uid());
create policy impressions_admin_read on public.feed_impression_daily for select to authenticated using (public.is_admin());
create policy hoods_read on public.discovery_neighbourhoods for select to anon, authenticated using (true);
create policy hoods_admin on public.discovery_neighbourhoods for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy config_read on public.discovery_config for select to anon, authenticated using (true);
create policy config_admin on public.discovery_config for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- event_search has no policy: nobody reaches it through the API.

-- Not while a changed ticket link or payment text is waiting for review: that is where fraud would be slipped in.
-- Free events with neither field stay readable to their ticket holders during a review.
create policy events_read_ticket_holder on public.events for select to authenticated
  using (status in ('live','cancelled') and published_at is not null
         and (review_status = 'approved' or (price_type = 'free' and ticket_url is null and btrim(payment_details) = ''))
         and public.holds_event_ticket(id));
create policy event_categories_read_ticket_holder on public.event_categories for select to authenticated
  using (public.holds_event_ticket(event_id));
create policy event_moods_read_ticket_holder on public.event_moods for select to authenticated
  using (public.holds_event_ticket(event_id));
create policy event_audiences_read_ticket_holder on public.event_audiences for select to authenticated
  using (public.holds_event_ticket(event_id));

-- Functions: take away the defaults, then grant exactly what is needed.
revoke all on all functions in schema discovery_private from public, anon, authenticated;
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('can_save_event','holds_event_ticket','rsvp_to_event','cancel_rsvp','check_in_ticket','event_guest_list',
      'log_interaction','record_feed_impressions','clear_my_activity','purge_old_interactions','event_social','parse_search_query','filter_options',
      'search_events','feed_because_you_went','feed_missing_out','feed_others_going','for_you_feed','organiser_event_stats',
      'organiser_overview','organiser_timeseries','organiser_discovery_sources','organiser_audience')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
    -- guests may search, see how busy events are, and get the starter feed
    if f.proname in ('event_social','parse_search_query','filter_options','search_events','feed_because_you_went','feed_missing_out','feed_others_going','for_you_feed') then
      execute format('grant execute on function %s to anon', f.sig);
    end if;
  end loop;
end $$;

reset search_path;
