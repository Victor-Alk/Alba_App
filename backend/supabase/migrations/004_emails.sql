-- City Atlas: automatic emails (welcome, organiser application received, team alert, decision).
-- Apply after 001_core_accounts.sql and 002_organisers.sql. Run once. See backend/docs/emails.md.
--
-- How it works: database triggers only put a row in a queue (private.email_outbox). The Edge Function
-- supabase/functions/send-emails claims rows, sends them through an email provider and records the result.
-- A problem with email must never block sign-up, applying or an admin decision, so every trigger swallows errors.
--
-- Email addresses are NOT copied into the queue. They are read from auth.users at the moment of sending,
-- and rows disappear when the account is deleted.

create table private.email_outbox (
  id              bigint generated always as identity primary key,
  kind            text not null check (kind in ('welcome', 'organiser_received', 'organiser_team',
                                                'organiser_approved', 'organiser_rejected')),
  user_id         uuid not null references public.profiles (id) on delete cascade,   -- the recipient
  organiser_id    uuid references public.organisers (id) on delete cascade,
  payload         jsonb not null default '{}'::jsonb,  -- fixed at queue time, so a retry sends the same content
  dedupe_key      text not null unique check (char_length(dedupe_key) <= 200),
  status          text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts        int not null default 0,
  next_attempt_at timestamptz not null default now(),
  claimed_at      timestamptz,
  provider_id     text,
  last_error      text,
  created_at      timestamptz not null default now(),
  sent_at         timestamptz
);
create index email_outbox_due_idx on private.email_outbox (next_attempt_at) where status in ('pending', 'sending');
alter table private.email_outbox enable row level security;
revoke all on private.email_outbox from public, anon, authenticated;

create function private.queue_email(p_kind text, p_user uuid, p_dedupe text,
                                    p_payload jsonb default '{}'::jsonb, p_organiser uuid default null)
returns void language sql security definer set search_path = '' as $$
  insert into private.email_outbox (kind, user_id, organiser_id, payload, dedupe_key)
  select p_kind, p.id, p_organiser, p_payload, p_dedupe from public.profiles p where p.id = p_user
  on conflict (dedupe_key) do nothing
$$;
revoke all on function private.queue_email(text, uuid, text, jsonb, uuid) from public, anon, authenticated;

-- 1. Welcome. Queued once, when the email address is confirmed (not merely typed in), so that sign-up cannot be
--    used to send mail to a stranger. The trigger name sorts after 001's on_auth_user_created, so the profile exists.
create function private.queue_welcome_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    if new.email is not null and new.email_confirmed_at is not null
       and (tg_op = 'INSERT' or old.email_confirmed_at is null) then
      perform private.queue_email('welcome', new.id, 'welcome:' || new.id,
        jsonb_build_object('name', (select p.display_name from public.profiles p where p.id = new.id)));
    end if;
  exception when others then
    raise warning 'welcome email not queued: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function private.queue_welcome_email() from public, anon, authenticated;

create trigger on_auth_user_welcome_email
  after insert or update of email_confirmed_at on auth.users
  for each row execute function private.queue_welcome_email();

-- 2. Organiser application sent or sent again: confirm to the applicant and alert every active admin.
--    The applicant's statement is not emailed; the team reads it in the admin screen.
create function private.queue_application_emails() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o public.organisers%rowtype;
  stamp text;
  admin_row record;
  data jsonb;
begin
  begin
    if tg_op = 'UPDATE' and new.submitted_at is not distinct from old.submitted_at then
      return null;
    end if;
    select * into o from public.organisers where id = new.organiser_id;
    stamp := extract(epoch from new.submitted_at)::text;
    data := jsonb_build_object(
      'organiser_name', o.name, 'organiser_kind', o.kind,
      'name', (select p.display_name from public.profiles p where p.id = o.owner_id));
    perform private.queue_email('organiser_received', o.owner_id,
      'org-received:' || o.id || ':' || stamp, data, o.id);
    for admin_row in
      select a.user_id from public.admins a join public.profiles p on p.id = a.user_id
       where p.status = 'active' and a.user_id <> o.owner_id
    loop
      perform private.queue_email('organiser_team', admin_row.user_id,
        'org-team:' || o.id || ':' || stamp || ':' || admin_row.user_id, data - 'name', o.id);
    end loop;
  exception when others then
    raise warning 'application emails not queued: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function private.queue_application_emails() from public, anon, authenticated;

create trigger organiser_applications_emails
  after insert or update of submitted_at on public.organiser_applications
  for each row execute function private.queue_application_emails();

-- 3. Decision. admin_set_organiser_status changes organisers.status first and then writes the reason and
--    decided_at here, so this trigger sees both. Suspension and reinstatement send no email from this file.
create function private.queue_decision_email() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o public.organisers%rowtype;
  data jsonb;
begin
  begin
    if new.decided_at is null or new.decided_at is not distinct from old.decided_at then
      return null;
    end if;
    select * into o from public.organisers where id = new.organiser_id;
    data := jsonb_build_object(
      'organiser_name', o.name,
      'name', (select p.display_name from public.profiles p where p.id = o.owner_id));
    if o.status = 'approved' then
      -- One approval email per organiser, ever: reinstating after a suspension does not repeat it.
      perform private.queue_email('organiser_approved', o.owner_id, 'org-approved:' || o.id, data, o.id);
    elsif o.status = 'rejected' then
      perform private.queue_email('organiser_rejected', o.owner_id,
        'org-rejected:' || o.id || ':' || extract(epoch from new.submitted_at)::text,
        data || jsonb_build_object('reason', new.decision_reason), o.id);
    end if;
  exception when others then
    raise warning 'decision email not queued: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function private.queue_decision_email() from public, anon, authenticated;

create trigger organiser_applications_decision_email
  after update of decided_at on public.organiser_applications
  for each row execute function private.queue_decision_email();

-- 4. The sender's two functions. Only the server (service_role) may call them: they expose email addresses.
create function public.claim_pending_emails(p_limit int default 20)
returns table (id bigint, kind text, to_email text, payload jsonb, dedupe_key text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  -- A claim that never reported back is retried after 10 minutes, up to the attempt limit.
  update private.email_outbox o set status = 'failed', last_error = 'Sender stopped without reporting'
   where o.status = 'sending' and o.claimed_at < now() - interval '10 minutes' and o.attempts >= 5;

  -- Do not send mail that is out of date.
  update private.email_outbox o set status = 'skipped', last_error = x.why
    from (
      select e.id,
        case
          when e.created_at < now() - interval '7 days' then 'Older than 7 days'
          when u.email is null or u.email_confirmed_at is null then 'No confirmed email address'
          when p.status <> 'active' then 'Account is not active'
          when e.kind = 'organiser_team'
               and not exists (select 1 from public.admins a where a.user_id = e.user_id) then 'No longer an admin'
          when e.kind in ('organiser_received', 'organiser_team') and g.status <> 'pending' then 'Already decided'
          when e.kind = 'organiser_approved' and g.status <> 'approved' then 'Status changed'
          when e.kind = 'organiser_rejected' and g.status <> 'rejected' then 'Status changed'
        end as why
      from private.email_outbox e
      join public.profiles p on p.id = e.user_id
      left join auth.users u on u.id = e.user_id
      left join public.organisers g on g.id = e.organiser_id
      where e.status = 'pending'
    ) x
   where o.id = x.id and x.why is not null;

  return query
  with due as (
    select e.id from private.email_outbox e
     where (e.status = 'pending' and e.next_attempt_at <= now())
        or (e.status = 'sending' and e.claimed_at < now() - interval '10 minutes')
     order by e.id
     limit least(greatest(coalesce(p_limit, 20), 1), 50)
     for update skip locked
  ), claimed as (
    update private.email_outbox o set status = 'sending', claimed_at = now(), attempts = o.attempts + 1
      from due where o.id = due.id
    returning o.id, o.kind, o.user_id, o.payload, o.dedupe_key
  )
  select c.id, c.kind, u.email::text, c.payload, c.dedupe_key
    from claimed c join auth.users u on u.id = c.user_id
   order by c.id;
end $$;

-- p_outcome: 'sent'; 'retry' (backs off 1, 5, 25, 125 minutes, then fails); 'defer' (provider quota or rate
-- limit: try again in an hour without using up an attempt); 'failed' (will never succeed).
create function public.record_email_result(p_id bigint, p_outcome text,
                                           p_provider_id text default null, p_error text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_outcome is null or p_outcome not in ('sent', 'retry', 'defer', 'failed') then
    raise exception 'Unknown outcome' using errcode = '22023';
  end if;
  update private.email_outbox o set
    status = case when p_outcome = 'sent' then 'sent'
                  when p_outcome = 'failed' or (p_outcome = 'retry' and o.attempts >= 5) then 'failed'
                  else 'pending' end,
    attempts = case when p_outcome = 'defer' then greatest(o.attempts - 1, 0) else o.attempts end,
    next_attempt_at = case when p_outcome = 'defer' then now() + interval '1 hour'
                           else now() + make_interval(mins => power(5, greatest(o.attempts - 1, 0))::int) end,
    sent_at = case when p_outcome = 'sent' then now() end,
    provider_id = p_provider_id,
    last_error = left(p_error, 300),
    payload = case when p_outcome = 'sent' then '{}'::jsonb else o.payload end  -- keep nothing we no longer need
  where o.id = p_id and o.status = 'sending';
end $$;

revoke all on function public.claim_pending_emails(int) from public, anon, authenticated;
revoke all on function public.record_email_result(bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.claim_pending_emails(int) to service_role;
grant execute on function public.record_email_result(bigint, text, text, text) to service_role;
