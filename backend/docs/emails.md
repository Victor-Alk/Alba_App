# Automatic emails

Written 1 December 2026. **Built and tested locally; no email has been sent yet.** There is no Supabase project or email account.

## What is sent

| When | To | Email |
|---|---|---|
| A new account's email address is confirmed | The member | Welcome |
| Someone applies to be an organiser, or sends a rejected application again | The applicant | "We have your organiser application" |
| Same moment | Every active administrator, except the applicant | "New organiser application to review" |
| An administrator approves | The applicant | Approved (once only; not repeated after a suspension is lifted) |
| An administrator rejects | The applicant | Not approved, with the reason the administrator typed |

- Suspension and reinstatement send no email. The app's in-app notice from `001`/`002` still applies.
- The welcome waits for confirmation so that nobody can use sign-up to send mail to a stranger. An account with no email address gets none.
- The administrator's rejection reason is sent to the applicant, so write it for them to read.
- The applicant's statement is not emailed. The team reads it after signing in.

## The review step itself
Applying and deciding already exist in `002_organisers.sql`: `apply_as_organiser`, `resubmit_organiser_application` and `admin_set_organiser_status` (administrators only; nobody can decide their own application). `004` only adds the emails. Whether the web app's screens call these functions was not checked here.

**The team** means the accounts listed in `public.admins`. Adding an administrator is described at the top of `001_core_accounts.sql`. With no administrator, no team email is sent.

## How it works
1. A database trigger adds a row to `private.email_outbox`. If this fails, sign-up, applying and deciding still succeed, and a database warning is logged.
2. Every minute, the database calls the `send-emails` Edge Function.
3. The function claims waiting rows, sends them through [Resend](https://resend.com/docs/api-reference/emails/send-email), and records the result.

| File | Role |
|---|---|
| [004_emails.sql](../supabase/migrations/004_emails.sql) | Queue, triggers, two server-only functions |
| [index.ts](../supabase/functions/send-emails/index.ts) | Edge Function entry point and settings |
| [sender.mjs](../supabase/functions/send-emails/sender.mjs) | Sending and retries |
| [templates.mjs](../supabase/functions/send-emails/templates.mjs) | All wording: edit here |
| [emails.test.mjs](../tests/emails.test.mjs) | Tests with a fake email provider |

**Failures.** Rate limits, quota errors and a wrong key or domain: wait an hour without using up an attempt. Network and server errors: retry after 1, 5, 25 and 125 minutes, then mark failed. Mail older than 7 days, out-of-date status mail and mail to inactive accounts is skipped. Repeat sends use an [idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys), which Resend keeps for 24 hours; a retry after that could, rarely, send twice.

**Free-plan limit.** On 1 December 2026 [Resend's pricing](https://resend.com/pricing) showed 3,000 emails a month and 100 a day on the free plan. Each application sends one email to the applicant plus one per administrator.

## Setup (for the project owner)
These need your own accounts. Never put a key in the project folder or the website.

1. Create the Supabase project and run migrations `001` to `004` in order.
2. Create a Resend account and verify a domain you own, following Resend's domain instructions. Create an API key.
3. Set the function's secrets in the Supabase dashboard (Edge Functions, then Secrets):

| Secret | Value |
|---|---|
| `RESEND_API_KEY` | The Resend key |
| `EMAIL_FROM` | For example `City Atlas <hello@your-domain>` |
| `EMAIL_REPLY_TO` | Optional address that someone reads |
| `APP_URL` | The app's full `https://` address |
| `CRON_SECRET` | A new random value of at least 32 characters |

4. Deploy the function without Supabase's token check; it checks `CRON_SECRET` itself. With the Supabase CLI, from `backend/`:

```bash
supabase functions deploy send-emails --no-verify-jwt
```

(The [configuration page](https://supabase.com/docs/guides/functions/function-configuration) read here documents the `config.toml` setting `verify_jwt = false` under `[functions.send-emails]`. Confirm the deploy flag against your CLI version.)

5. Schedule it. Following [Supabase's scheduling guide](https://supabase.com/docs/guides/functions/schedule-functions), enable `pg_cron` and `pg_net`, then run this in the SQL editor with your own values:

```sql
select vault.create_secret('https://YOUR-PROJECT.supabase.co', 'project_url');
select vault.create_secret('THE-SAME-VALUE-AS-CRON_SECRET', 'email_cron_secret');

select cron.schedule('send-emails', '* * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/send-emails',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'email_cron_secret')),
    body := '{}'::jsonb
  );
$$);
```

The guide warns that database roles able to log in can see queued request headers. This setup puts only the email secret there, not the database's secret key.

6. **Sign-in emails are separate.** Address confirmation, sign-in links and password resets come from Supabase Auth, not from this function. Set up custom SMTP in Supabase for them (Resend can be used). Keep **Confirm email** turned on.

7. Test with your own address: sign up, confirm, apply as an organiser, and approve from a different administrator account.

## Checking the queue
In the SQL editor:

```sql
select id, kind, status, attempts, last_error, created_at, sent_at
from private.email_outbox order by id desc limit 50;
```

## Tests
Install PGlite outside the project folder, then:

```bash
PGLITE_DIR=/folder/with/pglite node backend/tests/emails.test.mjs
```

On 1 December 2026: 13 of 13 passed. Migrations `001` to `004` also applied in order in PGlite (with its `pg_trgm` extension).

**Not tested:** a real Supabase project, the function running in Deno (its file was only syntax-checked), the schedule, Resend, delivery to inboxes, and how the emails look in mail apps.

## To decide or check
- Sender address, domain and reply address.
- Wording: please read `templates.mjs`. It follows the spec's plain, warm voice.
- Should suspension and reinstatement send emails too?
- **Legal review:** these are service emails with no marketing. The privacy notice should name the email provider, which receives addresses and message content, including transfer outside Kenya. Sent rows keep no message data; deleting an account removes its queue rows. No retention period is set for old queue rows.
