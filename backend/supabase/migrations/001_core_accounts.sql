-- City Atlas: core accounts, roles, notifications, reports, moderation and audit.
-- Apply first, before 002_organisers.sql and 003_discovery.sql. Run once, in the Supabase SQL editor or CLI.
-- Needs Supabase: schemas auth (auth.users, auth.uid()) and storage (buckets, objects).
--
-- FIRST ADMIN (manual, never from the app). After the person has signed up normally, copy their user id from
-- Dashboard > Authentication > Users, then run in the SQL editor:
--     insert into public.admins (user_id) values ('<USER_UUID>');
-- Remove an admin:
--     delete from public.admins where user_id = '<USER_UUID>';
-- The app has no function, policy or grant that writes to public.admins. Both statements are written to the audit log.
-- Turn on multi-factor sign-in for every admin account (see backend/docs/accounts_and_dashboards.md).
--
-- HELPERS FOR OTHER MIGRATIONS
--     public.is_admin()                 true for an active user listed in public.admins
--     public.is_active_user()           true for a signed-in, not suspended user. Put it in every write policy.
--     private.require_active_user()     raises unless is_active_user(); call it first in write functions
--     private.log_audit(action, entity_type, entity_id, details)
--     private.notify_user(user_id, kind, title, body, link)
--     private.record_moderation(target_type, target_id, action, reason, report_id, internal_note)
-- The private functions can only be called from SECURITY DEFINER functions owned by the migration role.
--
-- GRANTS. Supabase grants every privilege on new public tables and functions to anon and authenticated by
-- default. Each object below therefore revokes first and then grants only what is needed.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------------------------------------------

create table public.profiles (
  id              uuid primary key references auth.users (id) on delete cascade,
  display_name    text not null
                  check (display_name = btrim(display_name) and char_length(display_name) between 2 and 40),
  city            text not null default 'Nairobi' check (char_length(city) between 1 and 60),
  bio             text not null default '' check (char_length(bio) <= 240),
  -- Object path inside the private "avatars" bucket, not a web address. This stops a member pointing their
  -- avatar at an outside server that would record who views it. The client asks Storage for a signed URL.
  avatar_url      text check (
                    avatar_url is null
                    or avatar_url ~ ('^' || id::text || '/[A-Za-z0-9_-]{1,64}\.(jpg|jpeg|png|webp)$')),
  -- Attendance and profile are private by default. The member must switch this on.
  profile_visible boolean not null default false,
  status          text not null default 'active' check (status in ('active', 'suspended')),
  created_at      timestamptz not null default now()
);
create index profiles_status_created_idx on public.profiles (status, created_at desc);

-- CATEGORIES and ZONES mirror web_app/js/data.js; change both together. Moods grow as admins approve suggestions
-- (002 mood_library), so they are checked by the trigger member_preferences_check_moods, not a fixed list.
-- Audience labels (for example family or faith related ones) are deliberately NOT stored as member preferences:
-- they could reveal sensitive personal data.
create table public.member_preferences (
  user_id             uuid primary key references public.profiles (id) on delete cascade,
  moods               text[] not null default '{}'
                      check (cardinality(moods) <= 30 and array_position(moods, null) is null),
  categories          text[] not null default '{}'
                      check (cardinality(categories) <= 12 and categories <@ array[
                        'Live Music','Nightlife','Outdoors','Food & Drink','Arts & Culture','Wellness',
                        'Workshops','Networking','Markets','Theatre','Film & Talks','Sport']::text[]),
  zones               text[] not null default '{}'
                      check (cardinality(zones) <= 6 and zones <@ array[
                        'westlands','uptown','south-langata','thika-road','eastlands','greater-nairobi']::text[]),
  free_only           boolean not null default false,
  open_to_new         boolean not null default true,
  -- May the member's own choices and activity order their feed and pick events for them?
  personalised_feed   boolean not null default true,
  -- Opt IN: may events promoted by organisers be targeted at this member?
  targeted_promotions boolean not null default false,
  -- Opt OUT: may this member's activity be counted in grouped figures (minimum group of 5)?
  include_in_aggregates boolean not null default true,
  notify_in_app        boolean not null default true,
  notify_rsvp_emails   boolean not null default true,
  notify_event_updates boolean not null default true,
  notify_digest        boolean not null default false,
  updated_at          timestamptz not null default now()
);

create table public.admins (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  granted_at timestamptz not null default now()
);

create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null default 'system' check (kind in ('system','moderation','organiser','event','report')),
  title      text not null check (char_length(title) between 1 and 120),
  body       text not null default '' check (char_length(body) <= 500),
  -- In-app routes only, so a notification can never send someone to another site.
  link       text check (link is null or (link like '#/%' and char_length(link) <= 200)),
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_created_idx on public.notifications (user_id, created_at desc);
create index notifications_unread_idx on public.notifications (user_id) where read_at is null;

-- target_id has no foreign key: targets live in several tables, some created by later migrations.
create table public.reports (
  id              uuid primary key default gen_random_uuid(),
  reporter_id     uuid references public.profiles (id) on delete set null,
  target_type     text not null check (target_type in ('profile','organiser','event','media','place')),
  target_id       uuid not null,
  reason          text not null check (reason in (
                    'spam','suspected_scam','harassment','hate','unsafe','sexual_content','impersonation',
                    'wrong_info','intellectual_property','privacy','other')),
  details         text not null default '' check (char_length(details) <= 1000),
  status          text not null default 'open' check (status in ('open','in_review','actioned','dismissed')),
  assigned_to     uuid references public.profiles (id) on delete set null,
  resolution_note text not null default '' check (char_length(resolution_note) <= 1000),
  created_at      timestamptz not null default now(),
  resolved_at     timestamptz,
  resolved_by     uuid references public.profiles (id) on delete set null
);
create index reports_queue_idx on public.reports (status, created_at);
create index reports_target_idx on public.reports (target_type, target_id);
create index reports_reporter_idx on public.reports (reporter_id, created_at desc);
-- The reason is part of the key, so "suspected scam" is never swallowed by an earlier report about something else.
create unique index reports_one_open_per_reporter_idx on public.reports (reporter_id, target_type, target_id, reason)
  where status in ('open','in_review');

-- Append-only. No foreign keys, so rows never change when an account or report is removed.
create table public.moderation_actions (
  id            uuid primary key default gen_random_uuid(),
  admin_id      uuid,
  report_id     uuid,
  target_type   text not null check (target_type in ('profile','organiser','event','media','place','report')),
  target_id     uuid not null,
  action        text not null check (action in (
                  'suspend_user','reinstate_user','warn_user','remove_avatar',
                  'approve_organiser','reject_organiser','suspend_organiser','reinstate_organiser',
                  'trust_organiser','untrust_organiser','approve_event','request_event_changes',
                  'hide_content','restore_content','remove_content','cancel_event',
                  'approve_place_claim','reject_place_claim',
                  'start_review','release_report','reopen_report','action_report','dismiss_report','note')),
  -- reason may be shown to the person affected. Never name or describe a reporter in it.
  reason        text not null default '' check (char_length(reason) <= 500),
  -- internal_note is for admins only and is never included in a member's notifications or export.
  internal_note text not null default '' check (char_length(internal_note) <= 1000),
  created_at    timestamptz not null default now()
);
create index moderation_actions_target_idx on public.moderation_actions (target_type, target_id, created_at desc);
create index moderation_actions_report_idx on public.moderation_actions (report_id);
create index moderation_actions_created_idx on public.moderation_actions (created_at desc);

-- Append-only. actor_id has no foreign key, so the trail survives account deletion (see the privacy section).
create table public.audit_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid,
  actor_role  text not null check (actor_role in ('admin','member','system')),
  action      text not null check (char_length(action) between 1 and 80),
  entity_type text not null check (char_length(entity_type) between 1 and 40),
  entity_id   text check (char_length(entity_id) <= 80),
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index audit_log_created_idx on public.audit_log (created_at desc);
create index audit_log_entity_idx on public.audit_log (entity_type, entity_id);
create index audit_log_actor_idx on public.audit_log (actor_id, created_at desc);

-- Storage objects cannot safely be removed with SQL (that would leave the file behind). Deletions queue the
-- path here for a trusted server job that uses the Storage API.
create table private.storage_cleanup (
  id          bigint generated always as identity primary key,
  bucket_id   text not null,
  object_name text not null,
  queued_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Role helpers
-- ---------------------------------------------------------------------------------------------------------------

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.admins a join public.profiles p on p.id = a.user_id
    where a.user_id = auth.uid() and p.status = 'active');
$$;

create function public.is_active_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active');
$$;

-- The only way one member reads another's profile: one id at a time, only if that member opted in.
-- There is no way to list all members. Returns no row otherwise.
create function public.public_profile(p_id uuid)
returns table (id uuid, display_name text, city text, bio text, avatar_url text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.display_name, p.city, p.bio, p.avatar_url
  from public.profiles p
  where p.id = p_id and auth.uid() is not null and p.profile_visible and p.status = 'active';
$$;

-- Used by the Storage read policy: only the CURRENT avatar of a visible, active profile is shared.
create function public.is_shared_avatar(p_object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.profiles p
    where p.avatar_url = p_object_name and p.profile_visible and p.status = 'active');
$$;

create function private.require_active_user() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_active_user() then
    raise exception 'You need to be signed in with an active account.' using errcode = '42501';
  end if;
  return auth.uid();
end $$;

create function private.require_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only.' using errcode = '42501';
  end if;
  return auth.uid();
end $$;

create function private.log_audit(p_action text, p_entity_type text, p_entity_id text default null,
                                  p_details jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, details)
  values (
    auth.uid(),
    case when auth.uid() is null then 'system' when public.is_admin() then 'admin' else 'member' end,
    p_action, p_entity_type, p_entity_id, coalesce(p_details, '{}'::jsonb));
end $$;

create function private.notify_user(p_user_id uuid, p_kind text, p_title text, p_body text default '',
                                    p_link text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Safety, moderation and organiser-status notices always arrive. Event notices respect the member's switch.
  if p_kind = 'event' and exists (
       select 1 from public.member_preferences m where m.user_id = p_user_id and not m.notify_in_app) then
    return;
  end if;
  insert into public.notifications (user_id, kind, title, body, link)
  select p.id, p_kind, left(p_title, 120), left(coalesce(p_body, ''), 500), p_link
  from public.profiles p where p.id = p_user_id;
end $$;

create function private.record_moderation(p_target_type text, p_target_id uuid, p_action text,
                                          p_reason text default '', p_report_id uuid default null,
                                          p_internal_note text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_id uuid;
begin
  if p_report_id is not null and not exists (select 1 from public.reports r where r.id = p_report_id) then
    raise exception 'Report not found.' using errcode = 'P0002';
  end if;
  insert into public.moderation_actions (admin_id, report_id, target_type, target_id, action, reason, internal_note)
  values (v_admin, p_report_id, p_target_type, p_target_id, p_action,
          btrim(coalesce(p_reason, '')), btrim(coalesce(p_internal_note, '')))
  returning id into v_id;
  perform private.log_audit('moderation.' || p_action, p_target_type, p_target_id::text,
                            jsonb_build_object('moderation_action_id', v_id, 'report_id', p_report_id));
  return v_id;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Triggers
-- ---------------------------------------------------------------------------------------------------------------

-- Profile and preferences on sign-up. Sign-up metadata is written by the user, so only a display name is read
-- from it. Role, status and visibility always take the column defaults. It must never fail, or sign-up fails.
create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_name text;
begin
  v_name := nullif(btrim(v_meta ->> 'display_name'), '');
  if v_name is null then
    -- Social sign-in sends a full name. Keep only the first word (collect the minimum).
    v_name := split_part(btrim(coalesce(v_meta ->> 'given_name', v_meta ->> 'full_name', v_meta ->> 'name', '')), ' ', 1);
  end if;
  v_name := btrim(left(btrim(regexp_replace(coalesce(v_name, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), 40));
  if char_length(v_name) < 2 or position('@' in v_name) > 0 then
    v_name := 'New member';  -- never derive a name from an email address
  end if;
  insert into public.profiles (id, display_name) values (new.id, v_name) on conflict (id) do nothing;
  insert into public.member_preferences (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Second lock behind the column grants. SECURITY INVOKER on purpose: current_user is the real caller, so
-- direct API writes are blocked while the admin functions (running as their owner) are allowed.
create function private.guard_profile_columns() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('anon', 'authenticated') and (
       new.id is distinct from old.id
       or new.status is distinct from old.status
       or new.created_at is distinct from old.created_at) then
    raise exception 'That field cannot be changed.' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger profiles_guard_columns
  before update on public.profiles
  for each row execute function private.guard_profile_columns();

create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- A newly chosen mood must be in 002's mood_library (retired entries still count, so old choices keep saving).
-- Before 002 is applied, the starting MOODS list in web_app/js/data.js is used.
create function private.check_preference_moods() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_new text[] := new.moods;
  v_bad boolean;
begin
  if tg_op = 'UPDATE' then
    select coalesce(array_agg(m), '{}') into v_new from unnest(new.moods) m where not m = any (old.moods);
  end if;
  if to_regclass('public.mood_library') is not null then
    execute 'select exists (select 1 from unnest($1) m
                            where not exists (select 1 from public.mood_library l where l.name = m))'
      into v_bad using v_new;
  else
    v_bad := not v_new <@ array['Intimate','Vibrant','Relaxed','Energetic','Cozy','Lively','Sophisticated','Casual',
      'Eclectic','Chill','Social','Date night','Late night','Slow Sunday','Hidden gem']::text[];
  end if;
  if v_bad then
    raise exception 'That mood is not one of the options.' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger member_preferences_check_moods
  before insert or update of moods on public.member_preferences
  for each row execute function private.check_preference_moods();

create trigger member_preferences_touch
  before update on public.member_preferences
  for each row execute function private.touch_updated_at();

-- Blocks edits to the two history tables, even by accident from a server role. The retention job is the one
-- exception. A database owner can still disable triggers, so this is not proof against a hostile owner.
create function private.block_history_changes() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('cityatlas.retention_purge', true), '') = 'on' then
    return old;
  end if;
  raise exception '% is append-only.', tg_table_name using errcode = '42501';
end $$;

create trigger audit_log_append_only before update or delete on public.audit_log
  for each row execute function private.block_history_changes();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function private.block_history_changes();
create trigger moderation_actions_append_only before update or delete on public.moderation_actions
  for each row execute function private.block_history_changes();
create trigger moderation_actions_no_truncate before truncate on public.moderation_actions
  for each statement execute function private.block_history_changes();

-- Records manual admin grants and removals, including those typed in the SQL editor.
create function private.audit_admin_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.log_audit('admin.granted', 'profile', new.user_id::text);
    return new;
  elsif tg_op = 'DELETE' then
    perform private.log_audit('admin.removed', 'profile', old.user_id::text);
    return old;
  end if;
  perform private.log_audit('admin.changed', 'profile', new.user_id::text,
                            jsonb_build_object('previous_user_id', old.user_id));
  return new;
end $$;

create trigger admins_audit after insert or update or delete on public.admins
  for each row execute function private.audit_admin_change();

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Reporting and moderation functions
-- ---------------------------------------------------------------------------------------------------------------

-- The only way to file a report. At most 10 per member in 24 hours. A repeat of an open report with the same
-- reason returns its id. "suspected_scam" on an event covers its ticket_url and payment_details.
create function public.submit_report(p_target_type text, p_target_id uuid, p_reason text, p_details text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_active_user();
  v_table text;
  v_found boolean;
  v_id uuid;
begin
  v_table := case p_target_type
    when 'profile' then 'profiles' when 'organiser' then 'organisers' when 'event' then 'events'
    when 'media' then 'media' when 'place' then 'places' end;
  if v_table is null or p_target_id is null then
    raise exception 'Choose what you are reporting.' using errcode = '22023';
  end if;
  if p_target_type = 'profile' and p_target_id = v_uid then
    raise exception 'You cannot report yourself.' using errcode = '22023';
  end if;
  -- Tables from later migrations are checked once they exist. Until then such reports are refused.
  if to_regclass('public.' || v_table) is null then
    raise exception 'That kind of item cannot be reported yet.' using errcode = 'P0002';
  end if;
  execute format('select exists (select 1 from public.%I t where t.id::text = $1)', v_table)
    into v_found using p_target_id::text;
  if not v_found then
    raise exception 'We could not find that item.' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtext('submit_report:' || v_uid::text));
  select r.id into v_id from public.reports r
   where r.reporter_id = v_uid and r.target_type = p_target_type and r.target_id = p_target_id
     and r.reason = p_reason and r.status in ('open', 'in_review');
  if v_id is not null then
    return v_id;
  end if;
  if (select count(*) from public.reports r
      where r.reporter_id = v_uid and r.created_at > now() - interval '24 hours') >= 10 then
    raise exception 'You have sent a lot of reports today. Please try again tomorrow.' using errcode = '54000';
  end if;
  insert into public.reports (reporter_id, target_type, target_id, reason, details)
  values (v_uid, p_target_type, p_target_id, p_reason, btrim(coalesce(p_details, '')))
  returning id into v_id;
  return v_id;
end $$;

-- A reporter sees their own reports without the admin-only columns.
create function public.my_reports()
returns table (id uuid, target_type text, target_id uuid, reason text, details text, status text,
               created_at timestamptz, resolved_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.id, r.target_type, r.target_id, r.reason, r.details, r.status, r.created_at, r.resolved_at
  from public.reports r
  where auth.uid() is not null and r.reporter_id = auth.uid()
  order by r.created_at desc;
$$;

-- Moves a report through: open -> in_review -> actioned or dismissed. A closed report can be reopened.
create function public.admin_update_report(p_report_id uuid, p_status text, p_note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_report public.reports%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
  v_action text;
begin
  select * into v_report from public.reports r where r.id = p_report_id for update;
  if not found then
    raise exception 'Report not found.' using errcode = 'P0002';
  end if;
  if v_report.target_type = 'profile' and v_report.target_id = v_admin then
    raise exception 'Another admin must handle a report about you.' using errcode = '42501';
  end if;

  v_action := case
    when v_report.status = 'open' and p_status = 'in_review' then 'start_review'
    when v_report.status = 'in_review' and p_status = 'open' then 'release_report'
    when v_report.status in ('open','in_review') and p_status = 'actioned' then 'action_report'
    when v_report.status in ('open','in_review') and p_status = 'dismissed' then 'dismiss_report'
    when v_report.status in ('actioned','dismissed') and p_status = 'in_review' then 'reopen_report'
  end;
  if v_action is null then
    raise exception 'A % report cannot be moved to %.', v_report.status, p_status using errcode = '22023';
  end if;
  if p_status in ('actioned', 'dismissed') and char_length(v_note) < 5 then
    raise exception 'Add a note of at least 5 characters.' using errcode = '22023';
  end if;

  update public.reports r set
    status          = p_status,
    assigned_to     = case when p_status = 'open' then null else v_admin end,
    resolution_note = case when p_status in ('actioned','dismissed') then v_note else '' end,
    resolved_at     = case when p_status in ('actioned','dismissed') then now() end,
    resolved_by     = case when p_status in ('actioned','dismissed') then v_admin end
  where r.id = p_report_id;

  perform private.record_moderation('report', p_report_id, v_action, '', p_report_id, v_note);

  if p_status in ('actioned', 'dismissed') and v_report.reporter_id is not null then
    perform private.notify_user(v_report.reporter_id, 'report', 'We reviewed your report',
      'Thank you for telling us. Our team has finished looking at it.', '#/account');
  end if;
end $$;

create function public.admin_set_user_status(p_user_id uuid, p_status text, p_reason text default '',
                                             p_report_id uuid default null, p_internal_note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_current text;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if p_status is null or p_status not in ('active', 'suspended') then
    raise exception 'Unknown status.' using errcode = '22023';
  end if;
  if p_user_id = v_admin then
    raise exception 'You cannot change your own status.' using errcode = '42501';
  end if;
  select p.status into v_current from public.profiles p where p.id = p_user_id for update;
  if not found then
    raise exception 'Member not found.' using errcode = 'P0002';
  end if;
  if v_current = p_status then
    raise exception 'The account is already %.', p_status using errcode = '22023';
  end if;
  if p_status = 'suspended' then
    if exists (select 1 from public.admins a where a.user_id = p_user_id) then
      raise exception 'Remove the admin role in the SQL editor before suspending this account.' using errcode = '42501';
    end if;
    if char_length(v_reason) < 5 then
      raise exception 'Add a reason of at least 5 characters.' using errcode = '22023';
    end if;
  end if;

  update public.profiles p set status = p_status where p.id = p_user_id;
  perform private.record_moderation('profile', p_user_id,
    case when p_status = 'suspended' then 'suspend_user' else 'reinstate_user' end,
    v_reason, p_report_id, p_internal_note);
  perform private.notify_user(p_user_id, 'moderation',
    case when p_status = 'suspended' then 'Your account is suspended' else 'Your account is active again' end,
    case when p_status = 'suspended' then 'Reason: ' || v_reason
         else 'You can use City Atlas as before.' end,
    '#/account');
end $$;

create function public.admin_warn_user(p_user_id uuid, p_reason text, p_report_id uuid default null,
                                       p_internal_note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if p_user_id = v_admin then
    raise exception 'You cannot warn yourself.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'Member not found.' using errcode = 'P0002';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'Add a reason of at least 5 characters.' using errcode = '22023';
  end if;
  perform private.record_moderation('profile', p_user_id, 'warn_user', v_reason, p_report_id, p_internal_note);
  perform private.notify_user(p_user_id, 'moderation', 'A note from the City Atlas team', v_reason, '#/account');
end $$;

create function public.admin_remove_avatar(p_user_id uuid, p_reason text, p_report_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := private.require_admin();
  v_path text;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if char_length(v_reason) < 5 then
    raise exception 'Add a reason of at least 5 characters.' using errcode = '22023';
  end if;
  select p.avatar_url into v_path from public.profiles p where p.id = p_user_id for update;
  if v_path is null then
    raise exception 'There is no picture to remove.' using errcode = 'P0002';
  end if;
  update public.profiles p set avatar_url = null where p.id = p_user_id;
  insert into private.storage_cleanup (bucket_id, object_name) values ('avatars', v_path);
  perform private.record_moderation('profile', p_user_id, 'remove_avatar', v_reason, p_report_id, '');
  perform private.notify_user(p_user_id, 'moderation', 'Your profile picture was removed',
    'Reason: ' || v_reason, '#/account');
end $$;

-- A free-standing note for other admins. It changes nothing and is never shown to members. Changes to organiser,
-- event, media and place rows belong to the admin_* functions in 002_organisers.sql, which log themselves
-- through private.record_moderation, so the history cannot claim a change that did not happen.
create function public.admin_add_note(p_target_type text, p_target_id uuid, p_internal_note text,
                                      p_report_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if char_length(btrim(coalesce(p_internal_note, ''))) < 5 then
    raise exception 'Add a note of at least 5 characters.' using errcode = '22023';
  end if;
  return private.record_moderation(p_target_type, p_target_id, 'note', '', p_report_id, p_internal_note);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Admin dashboard reads
-- ---------------------------------------------------------------------------------------------------------------

create function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_out jsonb;
  v_pending bigint;
  v_events bigint;
  v_moods bigint;
begin
  perform private.require_admin();
  select jsonb_build_object(
    'members_total',      (select count(*) from public.profiles),
    'members_suspended',  (select count(*) from public.profiles p where p.status = 'suspended'),
    'members_new_7d',     (select count(*) from public.profiles p where p.created_at > now() - interval '7 days'),
    'reports_open',       (select count(*) from public.reports r where r.status = 'open'),
    'reports_in_review',  (select count(*) from public.reports r where r.status = 'in_review'),
    'scam_reports_open',  (select count(*) from public.reports r
                           where r.reason = 'suspected_scam' and r.status in ('open','in_review')),
    'oldest_open_report_at', (select min(r.created_at) from public.reports r where r.status in ('open','in_review')),
    'moderation_actions_7d', (select count(*) from public.moderation_actions m
                              where m.created_at > now() - interval '7 days')
  ) into v_out;
  -- These three are null until 002_organisers.sql has been applied.
  if to_regclass('public.organisers') is not null then
    execute 'select count(*) from public.organisers where status = ''pending''' into v_pending;
    execute 'select count(*) from public.events where status = ''live'' and review_status = ''pending_review'''
      into v_events;
    execute 'select count(*) from public.mood_suggestions where status = ''pending''' into v_moods;
  end if;
  return v_out || jsonb_build_object('organisers_pending', v_pending, 'events_pending_review', v_events,
                                     'mood_suggestions_pending', v_moods);
end $$;

-- No email or phone: admins do not need them for moderation. At most 100 rows a call.
create function public.admin_list_members(p_search text default '', p_status text default null,
                                          p_limit integer default 50, p_offset integer default 0)
returns table (id uuid, display_name text, city text, status text, created_at timestamptz, is_admin boolean,
               open_reports bigint, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform private.require_admin();
  return query
    select p.id, p.display_name, p.city, p.status, p.created_at,
           exists (select 1 from public.admins a where a.user_id = p.id),
           (select count(*) from public.reports r
             where r.target_type = 'profile' and r.target_id = p.id and r.status in ('open','in_review')),
           count(*) over ()
    from public.profiles p
    where (coalesce(btrim(p_search), '') = '' or position(lower(btrim(p_search)) in lower(p.display_name)) > 0)
      and (p_status is null or p.status = p_status)
    order by p.created_at desc, p.id
    limit least(greatest(coalesce(p_limit, 50), 1), 100)
    offset greatest(coalesce(p_offset, 0), 0);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Data export, account deletion and retention
-- ---------------------------------------------------------------------------------------------------------------

-- A copy of the signed-in member's own data. Works while suspended. Leaves out admin-only notes and reports
-- that other people filed about the member.
create function public.export_my_data() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_out jsonb;
  v_rows jsonb;
  v_pair text[];
  v_table text;
begin
  if v_uid is null or not exists (select 1 from public.profiles p where p.id = v_uid) then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'exported_at', now(),
    'account', (select jsonb_build_object('id', u.id, 'email', u.email, 'phone', u.phone,
                       'created_at', u.created_at, 'last_sign_in_at', u.last_sign_in_at)
                from auth.users u where u.id = v_uid),
    'profile', (select to_jsonb(p) from public.profiles p where p.id = v_uid),
    'preferences', (select to_jsonb(m) from public.member_preferences m where m.user_id = v_uid),
    'is_admin', exists (select 1 from public.admins a where a.user_id = v_uid),
    'notifications', coalesce((select jsonb_agg(to_jsonb(n) order by n.created_at)
                       from public.notifications n where n.user_id = v_uid), '[]'::jsonb),
    'reports_i_filed', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at)
                       from public.my_reports() r), '[]'::jsonb),
    'moderation_about_me', coalesce((select jsonb_agg(jsonb_build_object(
                       'action', m.action, 'reason', m.reason, 'created_at', m.created_at) order by m.created_at)
                       from public.moderation_actions m
                       where m.target_type = 'profile' and m.target_id = v_uid), '[]'::jsonb),
    'my_activity_log', coalesce((select jsonb_agg(jsonb_build_object(
                       'action', a.action, 'entity_type', a.entity_type, 'created_at', a.created_at) order by a.id)
                       from public.audit_log a where a.actor_id = v_uid), '[]'::jsonb)
  ) into v_out;

  -- Rows in later migrations' tables. An explicit list: a column such as "reviewed_by" would pull in other
  -- people's records. A pair is skipped if the table or column does not exist.
  foreach v_pair slice 1 in array array[
    ['organisers','owner_id'], ['organiser_members','user_id'], ['place_claims','claimant_id'],
    ['place_claims','user_id'], ['follows','user_id'], ['follows','follower_id'],
    ['mood_suggestions','suggested_by'], ['event_waitlist','user_id'], ['rsvps','user_id'], ['saved_events','user_id'], ['interactions','user_id']]
  loop
    if exists (select 1 from information_schema.columns c
               where c.table_schema = 'public' and c.table_name = v_pair[1] and c.column_name = v_pair[2]) then
      execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t where t.%I = $1',
                     v_pair[1], v_pair[2])
        into v_rows using v_uid;
      -- A table can appear twice in the list (two possible column names), so append.
      v_out := v_out || jsonb_build_object(v_pair[1], coalesce(v_out -> v_pair[1], '[]'::jsonb) || v_rows);
    end if;
  end loop;

  -- What the member submitted or published as an organiser they OWN (002). Team members get only their
  -- membership row: the organiser's content belongs to the owner's export.
  foreach v_table in array array['organiser_applications', 'events', 'media'] loop
    if to_regclass('public.organisers') is not null and exists (
         select 1 from information_schema.columns c
         where c.table_schema = 'public' and c.table_name = v_table and c.column_name = 'organiser_id') then
      execute format(
        'select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t
          where t.organiser_id in (select o.id from public.organisers o where o.owner_id = $1)', v_table)
        into v_rows using v_uid;
      v_out := v_out || jsonb_build_object('my_' || v_table, v_rows);
    end if;
  end loop;
  -- Review notes sent to the member about their own events.
  if to_regclass('public.event_reviews') is not null then
    execute 'select coalesce(jsonb_agg(to_jsonb(v)), ''[]''::jsonb) from public.event_reviews v
               join public.events e on e.id = v.event_id
               join public.organisers o on o.id = e.organiser_id where o.owner_id = $1'
      into v_rows using v_uid;
    v_out := v_out || jsonb_build_object('my_event_reviews', v_rows);
  end if;
  return v_out;
end $$;

-- Permanent. The client must ask the member to confirm, remove their avatar with the Storage API, then call
-- delete_my_account('DELETE'). Works while suspended. Rows referencing profiles with ON DELETE CASCADE go too.
create function public.delete_my_account(p_confirm text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not exists (select 1 from public.profiles p where p.id = v_uid) then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if p_confirm is distinct from 'DELETE' then
    raise exception 'Deletion was not confirmed.' using errcode = '22023';
  end if;
  if exists (select 1 from public.admins a where a.user_id = v_uid) then
    raise exception 'Admins must have the admin role removed before deleting their account.' using errcode = '42501';
  end if;

  insert into private.storage_cleanup (bucket_id, object_name)
  select o.bucket_id, o.name from storage.objects o
   where o.bucket_id = 'avatars' and starts_with(o.name, v_uid::text || '/');

  -- Closed reports they filed lose their free text. Open ones keep it until an admin closes them.
  update public.reports r set details = ''
   where r.reporter_id = v_uid and r.status in ('actioned', 'dismissed');
  update public.reports r
     set status = 'dismissed', resolution_note = 'The reported account was deleted.', resolved_at = now()
   where r.target_type = 'profile' and r.target_id = v_uid and r.status in ('open', 'in_review');

  perform private.log_audit('account.deleted', 'profile', v_uid::text);
  delete from auth.users u where u.id = v_uid;
end $$;

-- Retention periods are PROPOSALS awaiting legal review. Nothing is scheduled by this migration.
create function private.purge_expired_records() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_notes bigint; v_reports bigint; v_actions bigint; v_audit bigint;
begin
  delete from public.notifications n
   where (n.read_at is not null and n.created_at < now() - interval '90 days')
      or n.created_at < now() - interval '12 months';
  get diagnostics v_notes = row_count;
  delete from public.reports r
   where r.status in ('actioned','dismissed') and r.resolved_at < now() - interval '24 months';
  get diagnostics v_reports = row_count;
  perform set_config('cityatlas.retention_purge', 'on', true);
  delete from public.moderation_actions m where m.created_at < now() - interval '24 months';
  get diagnostics v_actions = row_count;
  delete from public.audit_log a where a.created_at < now() - interval '24 months';
  get diagnostics v_audit = row_count;
  perform set_config('cityatlas.retention_purge', 'off', true);
  perform private.log_audit('retention.purge', 'system', null, jsonb_build_object(
    'notifications', v_notes, 'reports', v_reports, 'moderation_actions', v_actions, 'audit_log', v_audit));
  return jsonb_build_object(
    'notifications', v_notes, 'reports', v_reports, 'moderation_actions', v_actions, 'audit_log', v_audit);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- 7. Row Level Security and table grants (deny by default)
-- ---------------------------------------------------------------------------------------------------------------

alter table public.profiles           enable row level security;
alter table public.member_preferences enable row level security;
alter table public.admins             enable row level security;
alter table public.notifications      enable row level security;
alter table public.reports            enable row level security;
alter table public.moderation_actions enable row level security;
alter table public.audit_log          enable row level security;
alter table private.storage_cleanup   enable row level security;

revoke all on table public.profiles, public.member_preferences, public.admins, public.notifications,
  public.reports, public.moderation_actions, public.audit_log from public, anon, authenticated;
revoke all on table private.storage_cleanup from public, anon, authenticated;
revoke all on all sequences in schema private from public, anon, authenticated;
revoke all on sequence public.audit_log_id_seq from public, anon, authenticated;

-- profiles: own row, or any row for an admin. Created by the sign-up trigger; removed by delete_my_account().
grant select on public.profiles to authenticated;
grant update (display_name, city, bio, avatar_url, profile_visible) on public.profiles to authenticated;
create policy profiles_select_own_or_admin on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid()) and (select public.is_active_user()))
  with check (id = (select auth.uid()) and (select public.is_active_user()));

-- member_preferences: own row only. Admins have no access. Clients should UPDATE (the row already exists).
grant select, insert on public.member_preferences to authenticated;
grant update (moods, categories, zones, free_only, open_to_new, personalised_feed, targeted_promotions,
              include_in_aggregates, notify_in_app, notify_rsvp_emails, notify_event_updates, notify_digest)
  on public.member_preferences to authenticated;
create policy member_preferences_select_own on public.member_preferences for select to authenticated
  using (user_id = (select auth.uid()));
create policy member_preferences_insert_own on public.member_preferences for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_active_user()));
create policy member_preferences_update_own on public.member_preferences for update to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active_user()))
  with check (user_id = (select auth.uid()) and (select public.is_active_user()));

-- admins: admins may read the list. No write policy and no write grant exist.
grant select on public.admins to authenticated;
create policy admins_select_admin on public.admins for select to authenticated
  using ((select public.is_admin()));

-- notifications: read own; mark read or delete own. Only server functions create them.
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
create policy notifications_select_own on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy notifications_update_own on public.notifications for update to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active_user()))
  with check (user_id = (select auth.uid()));
create policy notifications_delete_own on public.notifications for delete to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active_user()));

-- reports, moderation_actions, audit_log: admins read; every write goes through a function.
grant select on public.reports, public.moderation_actions, public.audit_log to authenticated;
create policy reports_select_admin on public.reports for select to authenticated
  using ((select public.is_admin()));
create policy moderation_actions_select_admin on public.moderation_actions for select to authenticated
  using ((select public.is_admin()));
create policy audit_log_select_admin on public.audit_log for select to authenticated
  using ((select public.is_admin()));

-- ---------------------------------------------------------------------------------------------------------------
-- 8. Function grants
-- ---------------------------------------------------------------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated;

revoke all on function
  public.is_admin(), public.is_active_user(), public.public_profile(uuid), public.is_shared_avatar(text),
  public.submit_report(text, uuid, text, text), public.my_reports(),
  public.admin_update_report(uuid, text, text),
  public.admin_set_user_status(uuid, text, text, uuid, text),
  public.admin_warn_user(uuid, text, uuid, text),
  public.admin_remove_avatar(uuid, text, uuid),
  public.admin_add_note(text, uuid, text, uuid),
  public.admin_overview(), public.admin_list_members(text, text, integer, integer),
  public.export_my_data(), public.delete_my_account(text)
from public, anon, authenticated;

-- Policies written for anonymous visitors (for example on public event pages) may call these two.
grant execute on function public.is_admin(), public.is_active_user() to anon, authenticated;

grant execute on function
  public.public_profile(uuid), public.is_shared_avatar(text),
  public.submit_report(text, uuid, text, text), public.my_reports(),
  public.admin_update_report(uuid, text, text),
  public.admin_set_user_status(uuid, text, text, uuid, text),
  public.admin_warn_user(uuid, text, uuid, text),
  public.admin_remove_avatar(uuid, text, uuid),
  public.admin_add_note(text, uuid, text, uuid),
  public.admin_overview(), public.admin_list_members(text, text, integer, integer),
  public.export_my_data(), public.delete_my_account(text)
to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 9. Storage: avatars (private bucket, 2 MB, JPEG, PNG or WebP). Files live at <user id>/<name>.<ext>
-- ---------------------------------------------------------------------------------------------------------------
-- Supabase already enables RLS on storage.objects. The client should resize pictures and strip photo metadata
-- (which can hold location) before upload; the database cannot check that.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy avatars_read on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (
    split_part(name, '/', 1) = (select auth.uid())::text
    or (select public.is_admin())
    or public.is_shared_avatar(name)));

create policy avatars_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars'
    and name ~ ('^' || (select auth.uid())::text || '/[A-Za-z0-9_-]{1,64}\.(jpg|jpeg|png|webp)$')
    and (select public.is_active_user()));

create policy avatars_update_own on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and split_part(name, '/', 1) = (select auth.uid())::text
    and (select public.is_active_user()))
  with check (bucket_id = 'avatars'
    and name ~ ('^' || (select auth.uid())::text || '/[A-Za-z0-9_-]{1,64}\.(jpg|jpeg|png|webp)$')
    and (select public.is_active_user()));

create policy avatars_delete_own_or_admin on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (
    (split_part(name, '/', 1) = (select auth.uid())::text and (select public.is_active_user()))
    or (select public.is_admin())));

-- ---------------------------------------------------------------------------------------------------------------
-- 10. Backfill: anyone who signed up before this migration ran
-- ---------------------------------------------------------------------------------------------------------------

insert into public.profiles (id, display_name)
select u.id, 'New member' from auth.users u on conflict (id) do nothing;
insert into public.member_preferences (user_id)
select p.id from public.profiles p on conflict (user_id) do nothing;
