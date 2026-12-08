# 02: Database (Supabase Postgres)

The dashboard's backend is one Supabase Postgres database in the `public` schema: 29 tables, no views, about 45 SQL functions, 4 triggers and 9 `pg_cron` jobs. Most of the data (about 99% of the rows) is a read-only copy of HubSpot and Aircall that server code refreshes every 15 minutes. The rest is a small amount of app state: logins and their sections, settings stored as JSON, the team roster, manual deal marks, chat history, logs, the CS checklist, call-coaching output and ticket suggestions. The Supabase-specific parts a new platform must replace are: **Supabase Auth** (`auth.users`, email and password logins, JWT claims read by `auth.uid()` and `auth.jwt()`), **row level security** policies keyed on those claims, **PostgREST** (the app reaches the database only through `supabase-js`, so the 1,000-row cap and `rpc()` calls shape the code), **`pg_cron` plus `pg_net`** (the scheduler POSTs to the app's Vercel routes) and **Vault** (holds the app URL and the cron secret). Storage, Realtime and Edge Functions are not used. This document describes the end state after all 30 migrations and `supabase/functions.sql`, as of 3 December 2026.

## Contents

1. [Overview and Supabase features used](#1-overview-and-supabase-features-used)
2. [Tables by domain](#2-tables-by-domain)
   - [2.1 Logins and access](#21-logins-and-access)
   - [2.2 HubSpot copy](#22-hubspot-copy)
   - [2.3 Aircall copy](#23-aircall-copy)
   - [2.4 Settings, team and manual deal marks](#24-settings-team-and-manual-deal-marks)
   - [2.5 Sync bookkeeping, logs and usage](#25-sync-bookkeeping-logs-and-usage)
   - [2.6 Chat](#26-chat)
   - [2.7 Customer Success checklist](#27-customer-success-checklist)
   - [2.8 Call coaching](#28-call-coaching)
   - [2.9 Ticket suggestions](#29-ticket-suggestions)
3. [app_settings keys and JSON shapes](#3-app_settings-keys-and-json-shapes)
4. [Views, functions and triggers](#4-views-functions-and-triggers)
5. [Row level security](#5-row-level-security)
6. [Scheduled jobs](#6-scheduled-jobs)
7. [Auth](#7-auth)
8. [Data volumes](#8-data-volumes)
9. [Porting notes](#9-porting-notes)
10. [Migration history (what changed later)](#10-migration-history-what-changed-later)

---

## 1. Overview and Supabase features used

### Files and how they are applied

- `supabase/migrations/*.sql` (30 files): run once each, in filename order, by pasting into the Supabase SQL editor. There is no migration runner or tracking table; nobody records which ones were applied.
- `supabase/functions.sql`: the current definition of every function. It is idempotent (`create or replace`, plus two `drop function if exists` for changed signatures) and is re-run whenever a function changes. On a new project the order is: migrations up to `20261016100000_usage.sql`, then `functions.sql`, then the remaining migrations. Several later migrations check for, or depend on, functions that only `functions.sql` creates (`is_member`, `has_section`, `has_any_section`, `set_reconnect_name`).
- Function bodies inside migrations are history. Where a migration and `functions.sql` disagree, `functions.sql` is the live version.

### Schemas

| Schema | Use |
|---|---|
| `public` | Every app table and function. |
| `auth` | Supabase Auth. The app references `auth.users` (foreign keys and two triggers) and calls `auth.uid()` and `auth.jwt()`. |
| `cron` | `pg_cron`: `cron.job`, `cron.job_run_details`, read by `debug_scheduler()`. |
| `net` | `pg_net`: `net.http_post()`, and `net._http_response` read by `debug_scheduler()`. |
| `vault` | Supabase Vault: `vault.decrypted_secrets` read by the four `trigger_*` functions. |
| `extensions` | Where `pg_net` is installed. |

### Extensions

| Extension | Installed by | Used for |
|---|---|---|
| `pg_cron` (in `pg_catalog`) | `20261016020000_sync_schedule.sql` | 9 scheduled jobs (section 6). |
| `pg_net` (in `extensions`) | same | HTTP POST from the database to the app. |
| `supabase_vault` | preinstalled by Supabase | Two secrets: `app_url`, `cron_secret`. |
| `pgcrypto` / `uuid-ossp` | not needed | `gen_random_uuid()` (used by `chat_conversations.id`) is core Postgres 13+. |

Core features also relied on: `pg_advisory_xact_lock` and `hashtext` (in `refresh_call_matches`), temp tables with `on commit drop`, `jsonb_populate_recordset` and `jsonb_to_recordset`, `materialized` CTEs, `distinct on`, composite-type rows (`public.hubspot_activities` used as a row type), regex functions, `pg_database_size` and `pg_total_relation_size`.

### Supabase-specific features: used or not, and what replaces them

| Feature | Used? | Where | What a non-Supabase target must provide |
|---|---|---|---|
| `auth.users` | Yes | FKs from `profiles.id` (cascade), `sync_runs.triggered_by`, `app_settings.updated_by`, `team_members.updated_by`, `deal_overrides.set_by`, `deal_reconnects.reconnected_by`, `chat_conversations.user_id` (cascade), `cs_checklist_done.done_by`, `ticket_suggestions.decided_by`. Two triggers on `auth.users` create and update `profiles`. | A users table with a UUID primary key and `email`; point the FKs at it. Move the two triggers there, or create the profile in app code when a user is created. |
| `auth.uid()` | Yes | Policies, `is_admin`, `is_member`, `has_section`, `has_any_section`, `can_override_deal`, `save_settings`, `log_browser_error`, `set_reconnect_name`; column defaults on `chat_conversations.user_id` and `deal_reconnects.reconnected_by`. | A per-request way to know the user in SQL, for example `current_setting('app.user_id', true)::uuid` set with `SET LOCAL` in each transaction, or drop RLS and pass the user id as a function argument. |
| `auth.jwt()` | Yes | `can_view_logs()` and `log_browser_error()` read `auth.jwt() ->> 'email'`. | Same as above, for the email. |
| JWT `user_metadata.must_change_password` | Yes | Read by the proxy (`src/proxy.ts`) and `src/lib/auth.ts` from the session claims. | A flag on the user record or in your session token. |
| Roles `anon`, `authenticated`, `service_role` | Yes | Grants and policies target `authenticated`; `cs_customer_emails` and `email_reaches_deal` are granted to `service_role` only. The server uses the secret key (`SUPABASE_SECRET_KEY`, acts as `service_role`, bypasses RLS) for syncs, jobs and the shared cache. | Two DB roles at minimum: an app role that bypasses RLS (or owns the tables) and, if RLS is kept, a per-user role. |
| Row level security | Yes | Every table has RLS on (section 5). | Postgres RLS works anywhere, but only if the app connects as a non-owner role and sets the user identity per transaction. Otherwise move every check into application code. |
| Security definer functions | Yes | 18 functions (section 4). | Plain Postgres; keep `set search_path = ''`. They must be owned by a role that can read the tables past RLS. |
| PostgREST (`/rest/v1`, `.from()`, `.rpc()`) | Yes, exclusively | All database access is via `supabase-js`. | A data-access layer (SQL client or ORM). Every `.rpc("name", args)` becomes `select * from name(...)`. |
| `pg_cron` | Yes | 9 jobs. | Any scheduler: Vercel Cron (needs a paid plan for 15-minute jobs; the reason pg_cron is used), GitHub Actions, a worker, or `pg_cron` on plain Postgres. |
| `pg_net` | Yes | `net.http_post` in the four `trigger_*` functions; `net._http_response` read by `debug_scheduler`. | Unneeded if the scheduler calls the routes directly. |
| Vault | Yes | `app_url`, `cron_secret`. | Scheduler config or environment secrets. `cron_secret` must equal the app's `CRON_SECRET` env var. |
| Storage | No | | |
| Realtime | No | | |
| Edge Functions | No | No `supabase/functions` folder. | |
| Database webhooks | No | (Aircall's webhook calls a Next.js route, not the database.) | |
| Supabase Auth email (invites, magic links, password reset email) | No | Logins are created by admins with a starting password; no email is sent. | |

---

## 2. Tables by domain

Conventions used below:

- "Sync" means server code using the secret key (bypasses RLS): `src/lib/sync/hubspot-sync.ts`, `src/lib/sync/aircall-sync.ts`, `src/app/api/webhooks/aircall/route.ts`.
- "Server" means server actions or routes that use the secret key after checking the caller themselves.
- "User" means writes through the caller's own session (RLS applies).
- `timestamptz` everywhere for instants; `date` for calendar days with no time (usually Pacific days).
- All HubSpot and Aircall ids are `bigint` (HubSpot's own ids), except stage and pipeline ids, which are `text`.

### 2.1 Logins and access

#### `profiles`

One row per dashboard login. Created by the `on_auth_user_created` trigger, then updated by admins through server actions (secret key).

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `id` | uuid | PK, FK `auth.users(id)` on delete cascade | The login. |
| `email` | text | not null, unique | Lower-cased login email. Kept in step by the `on_auth_user_email_changed` trigger. Also the join key to HubSpot owners and Aircall users. |
| `full_name` | text | null | |
| `display_name` | text | null | Short name shown in the UI (first name by default). |
| `role` | text | not null, default `'member'`, check in (`admin`, `member`) | Admins see every section and can change Settings and logins. |
| `sections` | text[] | not null, default `'{}'`, check `sections <@ array['sales','delivery','customers','company']` | Sections a member sees. Ignored for admins. UI labels: `sales` = GTM, `delivery` = Onboarding, `customers` = Customer Success, `company` = Home (admins only). |
| `created_at` | timestamptz | not null, default now() | |
| `updated_at` | timestamptz | not null, default now() | Set by app code on update (no trigger). |

- Writers: trigger on insert; server (`src/app/(dashboard)/settings/actions.ts`: `addPerson`, `setSections`, `setRole`) with the secret key. `insert`, `update`, `delete` are revoked from `authenticated`.
- Role: who is logged in, their role and sections. `requireProfile()` in `src/lib/auth.ts` reads it with the user's session every request.
- Admin bootstrap: `bootstrap_admin_emails()` hard-codes three emails that become `admin` on first login creation.

### 2.2 HubSpot copy

All written only by the sync (secret key) and, in three places, by server code that creates a record in HubSpot and copies it in at once (`src/lib/customers/start.ts`, `src/lib/delivery/start.ts`, `src/lib/customers/ticket-create.ts`). Readable by any login with at least one section. Deletions in HubSpot become `archived = true`; rows are never hard-deleted except stage rows that vanish from HubSpot, link rows replaced per page, and stage history replaced per deal.

#### `hubspot_owners`

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `id` | bigint | PK | HubSpot owner id. |
| `email` | text | null | Matched case-insensitively to `profiles.email`, `team_members.email` and Aircall `user_email`. |
| `first_name`, `last_name` | text | null | |
| `user_id` | bigint | null | HubSpot user id (used for `closed_by_id`). |
| `active` | boolean | not null, default true | |
| `synced_at` | timestamptz | not null, default now() | |

#### `hubspot_stages`

Deal pipeline stages for every deal pipeline (Sales `default`, Onboarding `2643252954`, CS `2660655830`).

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `id` | text | PK | Stage id (for example `qualifiedtobuy` = Demo Held, `closedwon`). |
| `pipeline_id` | text | not null | |
| `label` | text | not null | |
| `display_order` | int | not null | |
| `hubspot_probability` | numeric | null | |
| `is_closed` | boolean | not null, default false | Used by `refresh_call_matches` and `activity_deal` to tell open from closed deals. |
| `synced_at` | timestamptz | not null, default now() | |

Stages no longer in HubSpot are deleted by the sync.

#### `hubspot_deals`

Deals from all three pipelines. Columns were added by eight later migrations (noted).

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `id` | bigint | PK | |
| `name` | text | null | |
| `pipeline_id` | text | null | Indexed. Sales screens filter `default`; Delivery `2643252954`; Customers `2660655830`. |
| `stage_id` | text | null | Indexed. |
| `amount` | numeric | null | Monthly fee as entered in HubSpot (MRR). |
| `currency` | text | null | |
| `owner_id` | bigint | null | Indexed. HubSpot owner. |
| `created_at` | timestamptz | null | HubSpot create date (not a row timestamp). |
| `close_date` | timestamptz | null | |
| `next_step` | text | null | |
| `next_step_date` | date | null | |
| `next_activity_at`, `next_meeting_at`, `last_contacted_at` | timestamptz | null | HubSpot computed fields. |
| `closed_lost_reason` | text | null | |
| `hs_modified_at` | timestamptz | null | |
| `archived` | boolean | not null, default false | Deleted or merged in HubSpot. |
| `synced_at` | timestamptz | not null, default now() | |
| `resurface_after_days` | int | null | Added `20261021000000_reconnect`. |
| `delivery_owner_id` | bigint | null | Added `20261028000000_delivery`. |
| `start_date`, `target_date`, `completed_date` | date | null | Added `20261028000000_delivery`. |
| `health`, `latest_update`, `links` | text | null | Added `20261028000000_delivery`. |
| `cs_live_since` | date | null | Added `20261029010000_customers`. |
| `cs_review_status`, `cs_testimonial_status`, `cs_upsell_status` | text | null | Same. |
| `cs_review_asked_on`, `cs_testimonial_asked_on`, `cs_upsell_asked_on` | date | null | Same. |
| `deal_type` | text | null | Added `20261029030000_deal_type`. `existingbusiness` = expansion. |
| `closed_by_id` | bigint | null | Added `20261102000000_closed_by`. A HubSpot user id. |
| `dextr_products`, `contract_duration` | text | null | Added `20261102010000_account_details`. |
| `deal_source` | text | null | Added `20261116000000_deal_source`. |

Indexes: `hubspot_deals_owner_idx (owner_id)`, `hubspot_deals_stage_idx (stage_id)`, `hubspot_deals_pipeline_idx (pipeline_id)`.

Referenced by FKs from `hubspot_deal_stage_history`, `deal_overrides`, `cs_checklist_done` (all on delete cascade). The sync never deletes deals, so those cascades do not fire in practice.

#### `hubspot_deal_stage_history`

Every time a deal entered a stage. Replaced per page of deals by `sync_replace_stage_history()`.

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `deal_id` | bigint | not null, FK `hubspot_deals(id)` on delete cascade | |
| `stage_id` | text | not null | |
| `entered_at` | timestamptz | not null | |
| `source_type` | text | null | HubSpot change source. |
| `updated_by_user_id` | bigint | null | |

PK `(deal_id, entered_at, stage_id)`. Used for "entered Demo Held this month", time in stage, the account timeline, and the `lost_at` key of `deal_reconnects`.

#### `hubspot_companies`

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `id` | bigint | PK | |
| `name`, `domain`, `city`, `state`, `phone` | text | null | |
| `owner_id` | bigint | null | |
| `hs_modified_at` | timestamptz | null | |
| `archived` | boolean | not null, default false | |
| `synced_at` | timestamptz | not null, default now() | |
| `pms`, `property_type` | text | null | Added `20261102010000_account_details`. |
| `rooms` | integer | null | Same. |

Indexes: `hubspot_companies_domain_idx (lower(domain))`, `hubspot_companies_phone_key_idx (phone_key(phone))`.

#### `hubspot_contacts`

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `id` | bigint | PK | |
| `first_name`, `last_name`, `email`, `job_title`, `phone`, `company_name` | text | null | |
| `owner_id` | bigint | null | |
| `hs_modified_at` | timestamptz | null | |
| `archived` | boolean | not null, default false | |
| `synced_at` | timestamptz | not null, default now() | |
| `mobile_phone` | text | null | Added `20261016080000_aircall_deal_matching`. |

Indexes: `hubspot_contacts_phone_key_idx (phone_key(phone))`, `hubspot_contacts_mobile_key_idx (phone_key(mobile_phone))`.

#### `hubspot_activities`

Calls, emails, meetings, notes and tasks in one table. The largest table by bytes (email bodies).

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `type` | text | not null, check in (`call`, `email`, `meeting`, `note`, `task`) | |
| `id` | bigint | not null | HubSpot engagement id. |
| `occurred_at` | timestamptz | null | `hs_timestamp`; for meetings the start time; for tasks the due date. |
| `owner_id` | bigint | null | |
| `title` | text | null | Call title, email subject, meeting title, task subject. |
| `body` | text | null | Text body, HTML stripped. |
| `direction` | text | null | Calls: `INBOUND` / `OUTBOUND`. Emails: `EMAIL` (sent) / `INCOMING_EMAIL`. |
| `status` | text | null | Call status, email status, meeting outcome, task status (`COMPLETED` etc). |
| `duration_ms` | bigint | null | Calls; meetings (end minus start). |
| `details` | jsonb | not null, default `'{}'` | Per type, nulls stripped. Call: `disposition` (HubSpot GUID), `from_number`, `to_number`, `source`, `external_id` (Aircall call id), `recording_url`. Email: `from`, `to` (address strings, possibly several). Meeting: `end_at`, `location`, `internal_notes`. Task: `task_type`, `completed_at`. Note: `{}`. |
| `hs_created_at`, `hs_modified_at` | timestamptz | null | |
| `archived` | boolean | not null, default false | |
| `synced_at` | timestamptz | not null, default now() | |
| `duplicate_of` | bigint | null | Added `20261016080000`. Set by `refresh_call_matches()` when HubSpot logged the same call twice; points at the kept call's id. Rows with it set are left out everywhere. |

PK `(type, id)`. Indexes: `hubspot_activities_owner_time_idx (owner_id, occurred_at)`, `hubspot_activities_time_idx (type, occurred_at)`, `hubspot_activities_duplicate_idx (duplicate_of) where duplicate_of is not null`.

Note: the PK is composite but activity ids are unique across types in HubSpot in practice; many functions join on `(type, id)`.

#### `hubspot_associations`

Links between records. Second-largest table by row count.

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `from_type` | text | not null | `deal`, `contact`, `company`, `ticket`, `call`, `email`, `meeting`, `note`, `task`. |
| `from_id` | bigint | not null | |
| `to_type` | text | not null | `deal`, `contact`, `company`. |
| `to_id` | bigint | not null | |

PK `(from_type, from_id, to_type, to_id)`. Indexes: `hubspot_associations_to_idx (to_type, to_id)`, `hubspot_associations_from_to_idx (from_type, to_type, to_id)`. No FKs (polymorphic). Each sync page replaces all links from the synced records with `sync_replace_links()`; merges move links with `sync_absorb_merged()`.

Link directions synced: deal to company, contact, deal; contact to company; ticket to deal, company, contact; each activity type to deal, contact, company.

#### `hubspot_tickets`

Added `20261124000000_tickets`. Customer issues (HubSpot Support Pipeline), linked to the customer's CS deal through `hubspot_associations` (`from_type = 'ticket'`).

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `id` | bigint | PK | |
| `subject`, `content`, `pipeline_id`, `stage_id`, `priority` | text | null | |
| `owner_id` | bigint | null | |
| `created_at`, `closed_at`, `hs_modified_at` | timestamptz | null | |
| `archived` | boolean | not null, default false | |
| `synced_at` | timestamptz | not null, default now() | |

Writers: sync; server when a ticket is created or its status changed from the Customer Success page (`src/lib/customers/ticket-create.ts`, `src/app/(dashboard)/customers/actions.ts`, secret key, after writing to HubSpot).

#### `hubspot_ticket_stages`

| Column | Type | Null / default |
|---|---|---|
| `id` | text | PK |
| `pipeline_id` | text | not null |
| `label` | text | not null |
| `display_order` | int | not null |
| `is_closed` | boolean | not null, default false |
| `synced_at` | timestamptz | not null, default now() |

### 2.3 Aircall copy

Written by the Aircall sync every 15 minutes and by the Aircall webhook (`/api/webhooks/aircall`, upsert of one call per event). Readable by any login with a section.

#### `aircall_users`

| Column | Type | Null / default |
|---|---|---|
| `id` | bigint | PK |
| `email` | text | null (index `aircall_users_email_idx (lower(email))`) |
| `name` | text | null |
| `available` | boolean | null |
| `synced_at` | timestamptz | not null, default now() |

#### `aircall_calls`

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `id` | bigint | PK | Aircall call id. |
| `direction` | text | null | `inbound` / `outbound` (lower case, unlike HubSpot). |
| `status` | text | null | `initial`, `answered`, `done`. |
| `started_at`, `answered_at`, `ended_at` | timestamptz | null | `answered_at` null when nobody picked up. |
| `duration_s` | int | null | Ended minus started, ringing included. |
| `talk_s` | int | null | Ended minus answered. |
| `user_id` | bigint | null | Aircall user. |
| `user_email`, `user_name` | text | null | The rep. `lower(user_email)` is the join key to logins and HubSpot owners. |
| `raw_digits` | text | null | Other party's number. |
| `line_name` | text | null | |
| `missed_call_reason` | text | null | |
| `has_voicemail`, `has_recording` | boolean | not null, default false | |
| `tags` | jsonb | not null, default `'[]'` | Aircall tags array. |
| `comments_count` | int | not null, default 0 | |
| `synced_at` | timestamptz | not null, default now() | |

Indexes: `(user_id, started_at)`, `(lower(user_email), started_at)`, `(direction, started_at)`, `phone_key(raw_digits)`.

#### `aircall_call_matches`

Where each Aircall call belongs. Rebuilt in full (delete all, insert) by `refresh_call_matches()` after every HubSpot and Aircall sync.

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `call_id` | bigint | PK | Aircall call id (no FK). |
| `hubspot_call_id` | bigint | null | The same call in HubSpot, if found. Indexed. |
| `matched_by` | text | null | `aircall_id` or `number_and_time`. |
| `deal_id` | bigint | null | Deal to show the Aircall copy on, only when HubSpot doesn't already have the call on a deal. Indexed. |
| `updated_at` | timestamptz | not null, default now() | |

### 2.4 Settings, team and manual deal marks

#### `app_settings`

One JSON document per key. Section 3 lists the keys and shapes.

| Column | Type | Null / default |
|---|---|---|
| `key` | text | PK |
| `value` | jsonb | not null |
| `updated_by` | uuid | null, FK `auth.users(id)` on delete set null |
| `updated_at` | timestamptz | not null, default now() |

Writers: admins through their own session, either `save_settings()` (forecast, funnel_baselines, rigor) or a direct `update` (`sales_targets`, `src/app/(dashboard)/settings/targets-actions.ts`). Rows are seeded by migrations; there is no insert grant or policy, so the app can never create a new key.

#### `team_members`

Everyone who owns deals in HubSpot, with the role that decides targets and leaderboards.

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `hubspot_owner_id` | bigint | PK | No FK to `hubspot_owners`. |
| `full_name` | text | not null | |
| `display_name` | text | not null | |
| `email` | text | null | Lower-case email; matches Aircall users and logins. |
| `role` | text | not null, check in (`rep`, `enterprise`, `leadership`, `onboarding`, `cs`, `excluded`, `removed`) | Check replaced twice (section 10). |
| `ramp_start_month` | date | null, check null or day = 1 | First month of ramp. Legacy since `sales_targets`; still saved. |
| `email_check` | boolean | not null, default true | Added `20261027000000_email_check`. Whether Home's "emails sent" data check covers this person. |
| `updated_by` | uuid | null, FK `auth.users(id)` on delete set null | |
| `updated_at` | timestamptz | not null, default now() | |

Writers: admins through their own session (`save_settings()` upsert, `setTeamRemoved` insert/update). Seeded with 11 rows in `20261016040000_forecast.sql`.

#### `owner_merges` (an `app_settings` key, not a table)

Added `20261208000000_owner_merges` (applied on the live project through the API, since the SQL editor run didn't take). One person with two HubSpot owners (an old and a new email address): `{"merges": [{"from_owner_id", "to_owner_id", "note"}]}` says records owned by `from_owner_id` are filed under `to_owner_id`. The HubSpot sync swaps the id on every owner column it saves (`owner_id`, `delivery_owner_id`, `closed_by_id`) and saves the old owner with `active = false` (`src/lib/sync/owner-merges.ts`); rows already copied were moved once. HubSpot is not changed. A chain is followed to its end; a loop is ignored. Settings → Team hides a merged-away owner from the Restore list, and "who last changed settings" ignores this key.

One entry today: Alex Woolsey, 168318346 (alexwoolsey@dextr.ai) → 104692773 (alex@dextr.ai).

#### `deal_overrides`

A sales deal marked "Pushed / inactive" by hand.

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `deal_id` | bigint | PK, FK `hubspot_deals(id)` on delete cascade | |
| `status` | text | not null, default `'pushed_inactive'`, check in (`pushed_inactive`) | Only one value. |
| `set_by` | uuid | null, FK `auth.users(id)` on delete set null | Must equal `auth.uid()` (policy). |
| `set_by_name` | text | null | Overwritten by trigger `deal_overrides_set_name` from the profile. |
| `set_at` | timestamptz | not null, default now() | Overwritten by the trigger. |
| `note` | text | null | Not written by the app. |

Writers: the deal's owner or an admin through their own session (`src/app/(dashboard)/(gtm)/deals/actions.ts`). Insert to set, delete to clear.

#### `deal_reconnects`

Added `20261021000000_reconnect`. A Closed Lost deal marked "reconnected"; one mark per loss.

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `deal_id` | bigint | not null | No FK. |
| `lost_at` | timestamptz | not null | When the deal last entered Closed Lost (from stage history). |
| `reconnected_by` | uuid | default `auth.uid()`, FK `auth.users(id)` on delete set null | Forced to `auth.uid()` by trigger. |
| `reconnected_by_name` | text | null | Set by trigger from the profile. |
| `reconnected_at` | timestamptz | not null, default now() | Forced to now() by trigger. |

PK `(deal_id, lost_at)`. Writers: deal owner or admin through their own session. Insert only; no update or delete.

### 2.5 Sync bookkeeping, logs and usage

#### `sync_state`

Incremental sync cursors. Server only (no policies, all privileges revoked from `anon` and `authenticated`).

| Column | Type | Null / default |
|---|---|---|
| `source` | text | PK part (`hubspot`, `aircall`) |
| `object` | text | PK part (`company`, `contact`, `deal`, `ticket`, `call`, …) |
| `cursor_at` | timestamptz | null; null means "re-read everything" |
| `updated_at` | timestamptz | not null, default now() |

Operators clear rows (or set `cursor_at = null`) to force a full re-read after adding a synced property; `20261016080000` did that with a `delete`.

#### `sync_runs`

One row per sync attempt.

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `id` | bigserial | PK | |
| `source` | text | not null | `hubspot`, `aircall`. |
| `trigger` | text | not null, check in (`cron`, `manual`, `refresh`) | `refresh` is the Refresh button. |
| `triggered_by` | uuid | null, FK `auth.users(id)` on delete set null | |
| `status` | text | not null, default `'running'`, check in (`running`, `success`, `partial`, `failed`) | |
| `started_at` | timestamptz | not null, default now() | |
| `finished_at` | timestamptz | null | |
| `counts` | jsonb | not null, default `'{}'` | Object of name to number (for example `owners`, `stages`, `ticket_stages`, records per object). |
| `error` | text | null | |

Indexes: `sync_runs_source_started_idx (source, started_at desc)`, and **`sync_runs_one_running_idx` unique `(source) where status = 'running'`**, which is the lock that stops two syncs of one source running together (see `begin_sync_run`). No cleanup job: grows by about 190 rows a day.

#### `app_logs`

Errors and warnings from the server, syncs and browsers, for the Logs page.

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `id` | bigserial | PK | |
| `at` | timestamptz | not null, default now() | Index `app_logs_at_idx (at desc)`. |
| `level` | text | not null, check in (`error`, `warn`, `info`) | |
| `source` | text | not null | `server`, `browser`, `sync:hubspot`, `sync:aircall`, `sync:matching`, `coaching`, … |
| `message` | text | not null | |
| `path` | text | null | |
| `digest` | text | null | Next.js error digest. |
| `user_email` | text | null | |
| `detail` | jsonb | not null, default `'{}'` | |

Extra index (from `20261019000000_review`): `app_logs_browser_user_idx (user_email, at desc) where source = 'browser'`, for the rate limit in `log_browser_error`.

Writers: server with the secret key (`src/lib/logs.ts`), and browsers through `log_browser_error()` (security definer, rate limited). Kept 30 days.

#### `usage_snapshots`

Daily database size, for the usage meter.

| Column | Type | Null / default |
|---|---|---|
| `day` | date | PK (Pacific date) |
| `db_bytes` | bigint | not null |
| `taken_at` | timestamptz | not null, default now() |

Written only by `take_usage_snapshot()` (cron). Supabase-plan specific (500 MB free-plan limit is hard-coded in `debug_usage` and `db_usage_share`).

### 2.6 Chat

Added `20261019020000_chat`. The assistant panel's history; private to each user (admins included).

#### `chat_conversations`

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `id` | uuid | PK, default `gen_random_uuid()` | |
| `user_id` | uuid | not null, **default `auth.uid()`**, FK `auth.users(id)` on delete cascade | The app inserts without `user_id` and relies on this default. |
| `title` | text | not null, check length 1 to 120 | |
| `created_at` | timestamptz | not null, default now() | |
| `updated_at` | timestamptz | not null, default now() | Bumped by the app after each assistant reply; drives the 90-day cleanup. |

Index `chat_conversations_user_idx (user_id, updated_at desc)`.

#### `chat_messages`

| Column | Type | Null / default |
|---|---|---|
| `id` | bigint | identity (generated always), PK |
| `conversation_id` | uuid | not null, FK `chat_conversations(id)` on delete cascade |
| `role` | text | not null, check in (`user`, `assistant`) |
| `content` | text | not null, check length 1 to 20000 |
| `created_at` | timestamptz | not null, default now() |

Indexes: `(conversation_id, id)`, `(created_at)`. Writers: the user through their own session (`src/app/api/chat/route.ts`, `src/app/api/chat/chats/*`).

### 2.7 Customer Success checklist

Added `20261102020000_cs_checklist`.

#### `cs_checklist_tasks`

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `id` | bigint | identity (generated always), PK | |
| `label` | text | not null, check `length(btrim(label))` 1 to 200 | |
| `position` | integer | not null, default 0 | Order. |
| `created_at` | timestamptz | not null, default now() | |
| `created_by_name` | text | null | Written by the app (not a trigger). |
| `archived_at` | timestamptz | null | "Removing" a task archives it; no deletes. |

#### `cs_checklist_done`

A task ticked for a CS deal in one quarter.

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `deal_id` | bigint | not null, FK `hubspot_deals(id)` on delete cascade | |
| `task_id` | bigint | not null, FK `cs_checklist_tasks(id)` on delete cascade | |
| `quarter_start` | date | not null | Start of the deal's quarter; quarters run from the Pacific date the CS deal was created, computed in app code (`src/lib/customers/checklist.ts`). |
| `done_by` | uuid | null, FK `auth.users(id)` on delete set null | Must equal `auth.uid()` (policy). |
| `done_by_name` | text | null | Written by the app. |
| `done_at` | timestamptz | not null, default now() | |

PK `(deal_id, task_id, quarter_start)`. Writers for both tables: users with the `customers` section, through their own session (`src/app/(dashboard)/customers/actions.ts`).

### 2.8 Call coaching

Added `20261105000000_coaching`. Written only by the job (`src/lib/coaching/run.ts`, secret key).

#### `coaching_runs`

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `day` | date | PK | Pacific day. Insert-on-PK is the lock that claims a day (see porting notes). |
| `status` | text | not null, check in (`preparing`, `submitted`, `done`, `failed`) | |
| `batch_id` | text | null | Anthropic Message Batch id. |
| `started_at` | timestamptz | not null, default now() | |
| `submitted_at`, `finished_at` | timestamptz | null | |
| `error` | text | null | |
| `counts` | jsonb | not null, default `'{}'` | `reps`, `calls`, missing transcripts, `usage`, `failed`, … |

#### `coaching_feedback`

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `day` | date | PK part | |
| `rep_email` | text | PK part | Aircall user email = login email (lower case). |
| `rep_name` | text | null | |
| `calls` | jsonb | not null, default `'[]'` | Calls reviewed: ref, Aircall id, time, talk time, talk share, deal. |
| `feedback` | jsonb | null | `Feedback` in `src/lib/coaching/prompt.ts`: `{ summary, patterns: [{title, what_happened, why_it_matters, try_instead, examples: [{call, quote}]}], went_well: {title, detail, examples}, focus, previous_focus, accuracy_flags: [{call, quote, issue}] }`. |
| `error` | text | null | Set instead of feedback when Claude failed. |
| `model` | text | null | |
| `usage` | jsonb | null | Token usage. |
| `created_at` | timestamptz | not null, default now() | |

Index `coaching_feedback_rep_idx (rep_email, day desc)`. Upserted with `onConflict: "day,rep_email"`. Kept 365 days.

### 2.9 Ticket suggestions

Added `20261124010000_ticket_suggestions`. One row per customer email handled by the suggestion job or by a person creating a ticket from an email. Written only by server code with the secret key (`src/lib/customers/suggest.ts`, `src/lib/customers/ticket-create.ts`, dismiss in `src/app/(dashboard)/customers/actions.ts`).

| Column | Type | Null / default | Meaning |
|---|---|---|---|
| `id` | bigint | identity (generated always), PK | |
| `email_id` | bigint | not null, **unique** | HubSpot email (`hubspot_activities` type `email`). Unique key = "each email handled once". |
| `deal_id` | bigint | null | The CS deal; null only when `status = 'unmatched'` (table check). |
| `thread_key` | text | not null | Subject without Re:/Fwd:. |
| `status` | text | not null, check in (`checking`, `pending`, `creating`, `created`, `dismissed`, `not_ticket`, `follow_up`, `failed`, `unmatched`) | State machine (porting notes). |
| `parent_id` | bigint | null, FK `ticket_suggestions(id)` on delete set null | For `follow_up` rows: the open suggestion in the same thread. |
| `email_from`, `email_subject` | text | null | |
| `email_at` | timestamptz | null | |
| `email_text` | text | null | Email text without quoted history; nulled after 90 days for `created`. |
| `subject`, `description` | text | null | Claude's draft ticket. |
| `priority` | text | null, check in (`LOW`, `MEDIUM`, `HIGH`, `URGENT`) | |
| `reason` | text | null | |
| `attempts` | int | not null, default 0 | Retries for `failed`. |
| `error` | text | null | |
| `ticket_id` | bigint | null | HubSpot ticket once created. |
| `created_at` | timestamptz | not null, default now() | |
| `checked_at`, `claimed_at`, `decided_at` | timestamptz | null | |
| `decided_by` | uuid | null, FK `auth.users(id)` on delete set null | |
| `decided_by_name` | text | null | |

Table check: `deal_id is not null or status = 'unmatched'`. Indexes: `(status, deal_id)`, `(deal_id, thread_key, email_at)`, `(created_at)`, `(parent_id) where status = 'follow_up'`.

---

## 3. app_settings keys and JSON shapes

Four keys exist live. Readers merge the stored value over code defaults, so a missing field falls back to the default. Settings are read through the shared server cache with the secret key (`cachedSetting()` in `src/lib/data/cached.ts`) and through the user's session when saving.

### `forecast`

TypeScript: `ForecastSettings` in `src/lib/forecast/engine.ts`; loaded by `loadSettings()` in `src/lib/forecast/load.ts`.

```jsonc
{
  "stages": {
    "qualified_opp":  { "probability": 0.10 },
    "demo_scheduled": { "probability": 0.20 },
    "demo_held":      { "probability": 0.40, "typicalDays": 30 },
    "negotiations":   { "probability": 0.60, "typicalDays": 12 },
    "contract_sent":  { "probability": 0.90, "typicalDays": 10 }
  },
  "timing": {                         // multiplier per timing status (0..1)
    "on_pace": 1.0, "first_week_next_month": 0.5, "later_next_month": 0.0,
    "past_pace": 0.5, "stalled": 0.25, "pushed_inactive": 0.0,
    "early_qualified_opp": 0.10, "early_demo_scheduled": 0.25
  },
  "missingAmountMonthly": 300,        // monthly fee assumed for a deal with no amount
  "rampTargets": {                    // LEGACY: seeded by the migration and still in the live row, no longer read
    "rep": [36000, ...6 numbers], "enterprise": [180000, ...6 numbers]
  }
}
```

Values shown are the seeds. `rampTargets` was superseded by `sales_targets`; the type no longer has it and `loadSettings` drops it.

### `funnel_baselines`

TypeScript: `FunnelBaselines` in `src/lib/settings.ts` (defaults `DEFAULT_FUNNEL`); loaded by `src/lib/settings-load.ts`.

```json
{
  "attempted_to_connected": 0.75,
  "connected_to_qualified": 0.10,
  "qualified_to_demo": 0.40,
  "demo_scheduled_to_held": 0.70,
  "demo_to_close": 0.33
}
```

All rates 0..1. The live row has only the first, second, third and fifth keys; `demo_scheduled_to_held` comes from the code default until Settings is saved.

### `rigor`

TypeScript: `RigorSettings` in `src/lib/settings.ts` (defaults `DEFAULT_RIGOR`).

```json
{
  "touchWarningDays": [3, 7, 10],
  "stuckDays": 7,
  "pastDueDaysAfterDemoHeld": 30
}
```

`touchWarningDays` is a 3-tuple: days since last touch for amber, orange, red.

### `sales_targets`

Added `20261124020000_sales_targets` (seed `{"lines": [], "importedAt": null, "importedBy": null}`). TypeScript: `SalesPlan` / `PlanLine` in `src/lib/targets/plan.ts`; loaded by `loadPlan()`; written whole by `targets-actions.ts`.

```jsonc
{
  "lines": [
    {
      "key": "alexandra woolsey",      // line name lower-cased; stable within one import
      "name": "Alexandra Woolsey",
      "segment": "Enterprise",          // or null
      "ownerIds": [168318346],          // HubSpot owner ids; [] = unhired seat
      "startDate": "2026-10-01",        // or null
      "avgArr": 12000,                  // or null
      "demoToClose": 0.2,               // or null
      "months": { "2026-10": 21125, "2026-11": 25000 },  // "YYYY-MM" -> target new ARR
      "manual": true                    // optional: sellers set by an admin, kept on re-import
    }
  ],
  "importedAt": "2026-11-24T15:59:58.279Z",  // ISO string or null
  "importedBy": "Yatharth"                  // display name or null
}
```

(Example values are illustrative.) The live row has 7 lines.

`save_settings()` only writes `forecast`, `funnel_baselines` and `rigor`; `sales_targets` is updated directly. `lastSettingsChange()` excludes `sales_targets` when showing "last changed".

---

## 4. Views, functions and triggers

**Views:** none. **Materialized views:** none.

All functions are in `public`, have `set search_path = ''` and fully qualify every name. "Definer" = `security definer`; otherwise invoker (RLS applies as the caller). "Grant" shows who may execute after the migrations' `revoke`/`grant` (Supabase's default privileges also grant `service_role` execute on everything; `revoke ... from public` removes the PostgreSQL default). Callers were found by grepping `src` for `.rpc(` and `cachedRpc*(`.

### 4.1 Access helpers (used in policies)

| Function | Returns | Definer | Grant | What it does |
|---|---|---|---|---|
| `bootstrap_admin_emails()` | text[] | no (immutable) | none | The three hard-coded admin emails. Used by `handle_new_user`. |
| `is_admin()` | boolean | yes | authenticated | Caller's profile has `role = 'admin'`. |
| `is_member()` | boolean | yes | authenticated | Caller has a profile row. RPC from `src/app/api/auth/no-profile/route.ts` (user session). Created in `functions.sql` only. |
| `has_section(p_section text)` | boolean | yes | authenticated | Caller is admin, or `p_section = any(sections)`. `functions.sql` only. |
| `has_any_section()` | boolean | yes | authenticated | Caller is admin, or has at least one section. `functions.sql` only. |
| `can_override_deal(p_deal_id bigint)` | boolean | yes | authenticated | `is_admin()` or the caller's profile email equals (case-insensitive) the email of the deal's HubSpot owner. Mirrored in TS in `src/app/(dashboard)/(gtm)/deals/page.tsx`. |
| `can_view_logs()` | boolean | no | default (authenticated) | `lower(auth.jwt()->>'email') = any(array['yatharth@dextr.ai'])`. Hard-coded list; the app has no copy of it and asks this function (`canViewLogs` in `src/lib/logs.ts`). RPC from `src/lib/logs.ts` (user session). With the secret key it returns false (no JWT email). |

### 4.2 Triggers and trigger functions

| Trigger | Table | When | Function | Definer | Effect |
|---|---|---|---|---|---|
| `on_auth_user_created` | `auth.users` | after insert, each row | `handle_new_user()` | yes | Inserts `profiles (id, lower(email), role)`; role `admin` if email in `bootstrap_admin_emails()`. `on conflict (id) do nothing`. New profiles get `sections = '{}'`. |
| `on_auth_user_email_changed` | `auth.users` | after update of `email`, when changed | `handle_user_email_change()` | yes | Updates `profiles.email` and `updated_at`. |
| `deal_overrides_set_name` | `deal_overrides` | before insert or update | `set_override_name()` | no | Sets `set_by_name` from the profile of `new.set_by` (display_name, else full_name, else email) and `set_at = now()`. |
| `deal_reconnects_set_name` | `deal_reconnects` | before insert | `set_reconnect_name()` | no | Forces `reconnected_by = auth.uid()`, sets `reconnected_by_name` from that profile and `reconnected_at = now()`. With no JWT (secret key) it would write null. |

No `updated_at` triggers exist; app code sets `updated_at`.

### 4.3 Sync and server-only functions

| Function | Returns | Definer | Grant | What it does | Caller |
|---|---|---|---|---|---|
| `begin_sync_run(p_source text, p_trigger text, p_user uuid)` | bigint (null if busy) | yes | service only | Marks this source's `running` rows older than 10 minutes as `failed`, then inserts a `running` row; `on conflict do nothing` against the partial unique index, so returns null if another run is live. | `src/lib/sync/db.ts` `beginRun` |
| `sync_replace_stage_history(p_deal_ids bigint[], p_rows jsonb)` | void | no | service only | In one statement: delete history for those deals, insert `p_rows` (array of `{deal_id, stage_id, entered_at, source_type, updated_by_user_id}`). | `hubspot-sync.ts` |
| `sync_replace_links(p_from_type text, p_from_ids bigint[], p_rows jsonb)` | void | no | service only | Delete all links from those records, insert `p_rows` (array of `{from_type, from_id, to_type, to_id}`). | `hubspot-sync.ts` |
| `sync_absorb_merged(p_object text, p_survivors jsonb)` | int (links moved) | no | service only | For HubSpot merges: archives absorbed company/contact/deal ids (`p_survivors` = `{"absorbedId": survivorId}`), repoints links aimed at them to the survivor, deletes links from and to the absorbed ids. Raises on unknown object. | `hubspot-sync.ts` |
| `refresh_call_matches()` | int (rows) | no | service only | See 4.5. Takes `pg_advisory_xact_lock(hashtext('refresh_call_matches'))`; marks `hubspot_activities.duplicate_of`; rebuilds `aircall_call_matches`. | `src/lib/sync/db.ts` after each sync |
| `cs_customer_emails(p_pipeline text, p_since timestamptz, p_deal_id bigint = null, p_unchecked_only boolean = false, p_max_attempts int = 3, p_limit int = 500)` | table(id, occurred_at, title, body, sender, direct_deals bigint[], company_deals bigint[], contact_deals bigint[], suggestion_id, attempts) | no | **service_role only** | Emails since a time that reach a deal in the given pipeline (directly, via its company, or via a contact on the deal or company). Unchecked mode: only non-`@dextr.ai` senders not yet handled (or failed fewer than max attempts), oldest first. Deal mode: both directions, newest first. Limit capped at 1000. | `src/lib/customers/suggest.ts` |
| `email_reaches_deal(p_email bigint, p_deal bigint)` | boolean | no | **service_role only** | Same reach rule for one email and deal. | `src/lib/customers/ticket-create.ts` |
| `take_usage_snapshot()` | void | yes | none (cron) | Upsert today's (Pacific) `pg_database_size` into `usage_snapshots`. | cron `usage-snapshot` |
| `trigger_hubspot_sync()` | bigint (pg_net request id) | yes | none (cron) | Reads `app_url` and `cron_secret` from Vault, raises if missing, `net.http_post` to `<app_url>/api/sync/hubspot` with `Authorization: Bearer <cron_secret>`, body `{}`, 15 s timeout. | cron `hubspot-sync` |
| `trigger_aircall_sync()` | bigint | yes | none | Same, `/api/sync/aircall`. | cron `aircall-sync` |
| `trigger_coaching_run()` | bigint | yes | none | Same, `/api/coaching/run`. | cron `coaching-run` |
| `trigger_ticket_suggestions()` | bigint | yes | none | Same, `/api/tickets/suggest`. | cron `ticket-suggestions` |

### 4.4 Read RPCs used by the app

| Function | Returns | Definer | Grant | What it does | Callers |
|---|---|---|---|---|---|
| `deal_activities(p_deal_id bigint, p_limit int = 50)` | setof `hubspot_activities` | no | authenticated | A deal's timeline: activities linked to the deal, its company, its contacts or the company's contacts (non-archived, not `duplicate_of`), plus Aircall-only calls from `deal_aircall_calls` (negative ids). Newest first, limit clamped 1..500. | `src/app/api/deals/[id]/activities/route.ts`, `src/lib/account/page.ts`, `src/lib/activity/account.ts`, `src/lib/customers/page.ts`, `src/lib/delivery/project.ts` (user session passed in) |
| `deal_activity_summary(p_deal_id bigint = null)` | table(deal_id, last_touch_at, last_touch_type, last_touch_id, last_touch_title, last_touch_owner_id, last_touch_direction, last_touch_status, last_touch_duration_ms, last_touch_disposition, demo_at, first_call_or_email_after_demo_at, next_meeting_at, next_task_at, touches_30d int) | no | authenticated | One row per live deal (or one deal): last call/email/meeting that has happened (ties broken by type, id desc), the demo anchor (last meeting within 2 days before the latest entry into stage `qualifiedtobuy`, else the entry time), first call/email after it, next meeting, next open task, touches in 30 days. Includes Aircall-only calls. | `src/lib/activity/account.ts` (one deal, user session); `src/lib/activity/load.ts` and `src/lib/delivery/load.ts` via `cachedRpcAll` (all deals, secret key, paged with `.order("deal_id").range()`) |
| `deal_activity_counts(p_deal_id bigint, p_since timestamptz)` | table(type, disposition, n int) | no | authenticated | Calls by disposition, emails, meetings since a time, including Aircall-only calls. | `src/lib/activity/account.ts` |
| `aircall_call_stats(p_start timestamptz, p_end timestamptz)` | table(user_email, calls bigint, connected bigint, talk_s bigint) | no (explicit invoker) | authenticated | Outbound Aircall calls per lower-cased rep email in a range; connected = answered; talk = answered talk seconds. | `src/lib/home/load.ts`, `src/lib/data-checks.ts` (cached, secret key) |
| `emails_logged_since(p_since timestamptz)` | table(owner_id, emails int) | no | authenticated | Sent emails (`direction = 'EMAIL'`) with at least one non-Dextr recipient, per owner. | `src/lib/data-checks.ts` (cached, secret key), `src/app/(dashboard)/settings/page.tsx` (user session) |
| `email_stats(p_start timestamptz, p_end timestamptz)` | table(owner_id, sent, people, replied, accepted int) | no | authenticated | Per owner: external emails sent, distinct external recipients, distinct people who replied (non-automatic, non-calendar replies from someone emailed in the period or 30 days before), meeting accepts. | `src/lib/home/load.ts` (cached, secret key) |
| `person_activity(p_owner_id bigint, p_user_email text, p_start timestamptz, p_end timestamptz)` | jsonb | no | authenticated | One person's activity for the chat assistant: `{totals, by_day[] (Pacific days), emails_sent[≤40], calls[≤40], replies[≤30], meetings[≤20]}`, each with its deal via `activity_deal`. | `src/lib/chat/tools.ts` (cachedRpcValue, secret key) |
| `save_settings(p_forecast jsonb, p_funnel jsonb, p_rigor jsonb, p_team jsonb)` | void | no (runs as caller) | authenticated | Raises `42501` unless `is_admin()`. Updates each non-null settings key (raises if the row is missing); if `p_team` is not null, upserts `team_members` from the JSON array (`hubspot_owner_id, full_name, display_name, email, role, ramp_start_month, email_check`), keeping existing email when null and existing `email_check` when omitted. One transaction. | `src/app/(dashboard)/settings/actions.ts` (user session) |
| `log_browser_error(p_message text, p_path text, p_digest text, p_detail jsonb)` | boolean | yes | authenticated | Inserts a `browser` error into `app_logs` for the caller's JWT email if they are a member; max 20 a minute per person, same message once per 10 minutes; message cut to 1000 chars, detail replaced if over 4 KB. | `src/app/api/logs/route.ts` (user session) |
| `debug_scheduler()` | jsonb | yes | authenticated (raises unless `can_view_logs`) | `{jobs: cron.job, runs: cron.job_run_details last 24 h (60), calls: net._http_response (40)}`. | Logs page (user session) |
| `debug_usage()` | jsonb | yes | authenticated (raises unless `can_view_logs`) | DB size vs 500 MB, top 12 tables by size, 120 days of snapshots, activity and call growth. | Logs page |
| `db_usage_share()` | numeric or null | yes | authenticated | DB size / 500 MB for log viewers, null for others. | `src/components/top-nav.tsx` |
| `chat_usage(p_since timestamptz)` | table(questions bigint, people bigint) | yes | authenticated (empty unless `can_view_logs`) | Counts of user chat messages and distinct users. | Logs page |

### 4.5 Internal helper functions (not called by the app directly)

| Function | Returns | Notes |
|---|---|---|
| `phone_key(p text)` | text | Immutable. Strips an extension suffix, keeps digits, returns the last 10 if there are at least 10. Used in four expression indexes, so its definition must match exactly on the new platform or the indexes must be rebuilt. |
| `external_emails(p text)` | text[] | Immutable. Distinct lower-cased addresses found in a To/From string, excluding `@dextr.ai`. |
| `email_is_automatic(p_subject)`, `email_is_calendar_response(p_subject)`, `email_is_meeting_accepted(p_subject)` | boolean | Immutable regex checks on the subject. |
| `all_deal_related_records(p_deal_id bigint = null)` | table(deal_id, object_type, object_id) | For each live deal (or one): the deal, its companies, its contacts, and contacts of its companies. Granted to authenticated. Signature changed in `functions.sql` (was no-arg). |
| `deal_related_records(p_deal_id bigint)` | table(object_type, object_id) | One deal's related records; now delegates to the above. |
| `deal_aircall_calls(p_deal_id bigint = null)` | table(deal_id, call hubspot_activities) | Aircall-only calls on a deal shaped as `hubspot_activities` rows: `id = -aircall_id`, owner from team/owner email, `status = 'COMPLETED'`, `details` with `source: 'aircall'`, `aircall_id`, hard-coded HubSpot disposition GUIDs (`f240bbac-87c9-4f6e-bf70-924b57d47db7` Connected, `73a0d17f-1163-4015-bdd5-ec830791da20` No answer), number, `recording_url: 'aircall'`. Depends on the exact column order of `hubspot_activities` (it builds a `row(...)` cast to that type): adding or reordering a column in `hubspot_activities` breaks it. |
| `activity_deal(p_type text, p_id bigint)` | jsonb `{id, name}` | The deal an activity belongs to: directly linked, else a deal of its contact/company; open first, newest first. |

`refresh_call_matches()` logic, in order: (1) among non-archived HubSpot calls with a phone key, partition by owner, direction, exact timestamp and phone key; keep the one with an `external_id` (else lowest id); set `duplicate_of` on the rest, writing only changed rows. (2) Build temp tables of Aircall calls and kept HubSpot calls. (3) Pair by Aircall id stored in HubSpot `external_id`. (4) Otherwise pair by same phone key, HubSpot time within 2 minutes before start to 2 minutes after end, same rep when the rep's email maps to an owner; resolve one-to-one by repeatedly taking mutual-closest pairs. (5) `delete from aircall_call_matches where true` and insert: every Aircall call that paired or whose number belongs to a deal's contact/company phone; `deal_id` only when HubSpot does not already have the paired call on a deal; shared numbers go to the open deal (by `hubspot_stages.is_closed`) most recently worked, then newest. Changed in `functions.sql`: "open" used to be `stage_id not in ('closedwon','closedlost')`.

---

## 5. Row level security

### How access actually works

There are two paths to the data, and porting must keep both safe:

1. **User session** (`src/lib/supabase/server.ts`, publishable key + session cookie, Postgres role `authenticated`). RLS applies. Used for: reading the caller's profile, all user writes (settings, team, overrides, reconnects, checklist, chat), per-deal timelines, Logs page RPCs.
2. **Secret key** (`src/lib/supabase/admin.ts`, role `service_role`, bypasses RLS). Used by syncs, jobs, webhooks, admin login management, ticket creation and dismissal, and **the shared 15-minute cache** (`src/lib/data/cached.ts`), which reads most of the HubSpot/Aircall tables, `team_members`, `deal_overrides`, `deal_reconnects`, `cs_checklist_*` and `app_settings` for every user. For that path the only check is in TypeScript: `requireMember()` (has a profile) plus per-page `requireSection()`. So RLS is a second line of defence for most screens, not the only one.

All tables have RLS enabled. `anon` has every privilege revoked on every table. No policy anywhere targets `anon` or `public`. Policies are all permissive, so when two apply to a command they are OR'd.

### Helper functions used in policies

- `is_member()`: a profile row exists for `auth.uid()`.
- `is_admin()`: that profile has `role = 'admin'`.
- `has_section(s)`: admin, or `s` in `profiles.sections`.
- `has_any_section()`: admin, or `sections` is not empty.
- `can_override_deal(deal_id)`: admin, or caller's profile email = the deal owner's HubSpot email.
- `can_view_logs()`: JWT email in a hard-coded list (one address).

All except `can_view_logs` are `security definer` so they can read `profiles` and `hubspot_*` regardless of the caller's RLS. All read `auth.uid()` per call; policies wrap `auth.uid()` as `(select auth.uid())` so it is evaluated once per statement.

### Policies per table (end state)

"Read" = SELECT, "add" = INSERT, "change" = UPDATE, "remove" = DELETE. "Grants" are the table privileges `authenticated` holds as set by the migrations; Supabase's default privileges may have granted more (all) on tables where the migration only added grants without revoking, but RLS still blocks any command with no policy.

| Table | Policy name | Command | Who (plain words) | Expression |
|---|---|---|---|---|
| `profiles` | Logged-in users can read all profiles | SELECT | Any login with a profile can read every profile. | `using (is_member())` |
| `profiles` | (none) | INSERT/UPDATE/DELETE | Nobody through the API (privileges revoked). Server and trigger only. | |
| `hubspot_owners`, `hubspot_stages`, `hubspot_deals`, `hubspot_deal_stage_history`, `hubspot_companies`, `hubspot_contacts`, `hubspot_activities`, `hubspot_associations`, `sync_runs`, `aircall_users`, `aircall_calls`, `aircall_call_matches` | Logins with a section can read | SELECT | Any login that sees at least one section (admins always). | `using (has_any_section())` |
| same 12 tables | (none) | writes | Nobody through the API (insert/update/delete/truncate revoked). Sync only. | |
| `hubspot_tickets`, `hubspot_ticket_stages` | Logins with a section can read | SELECT | Same as above. | `using (has_any_section())` |
| `team_members` | Logins with a section can read | SELECT | Any login with a section (timelines name who made each call). | `using (has_any_section())` |
| `team_members` | Admins can change the team | ALL (select, insert, update, delete) | Admins only. | `using (is_admin()) with check (is_admin())` |
| `app_settings` | Sales can read | SELECT | Logins with the `sales` section (admins always). | `using (has_section('sales'))` |
| `app_settings` | Admins can change settings | UPDATE | Admins only. No INSERT or DELETE policy or grant. | `using (is_admin()) with check (is_admin())` |
| `deal_overrides` | Sales can read | SELECT | `sales` section. | `using (has_section('sales'))` |
| `deal_overrides` | Owner or admin can set overrides | INSERT | Deal owner or admin, and only in their own name. | `with check (can_override_deal(deal_id) and set_by = auth.uid())` |
| `deal_overrides` | Owner or admin can clear overrides | DELETE | Deal owner or admin. | `using (can_override_deal(deal_id))` |
| `deal_overrides` | (none) | UPDATE | Nobody (no grant, no policy). | |
| `deal_reconnects` | Sales can read | SELECT | `sales` section. | `using (has_section('sales'))` |
| `deal_reconnects` | Owner or admin marks reconnected | INSERT | Member who owns the deal, or admin, in their own name (the trigger also forces it). | `with check (is_member() and can_override_deal(deal_id) and reconnected_by = auth.uid())` |
| `deal_reconnects` | (none) | UPDATE/DELETE | Nobody. | |
| `sync_state` | (none) | all | Nobody through the API: RLS on, no policies, all privileges revoked. Server only. | |
| `app_logs` | Log viewers can read | SELECT | JWT email in the log-viewer list. | `using (can_view_logs())` |
| `app_logs` | (none) | writes | Revoked. Server (secret key) and `log_browser_error()` (definer) only. | |
| `usage_snapshots` | Log viewers can read | SELECT | Log viewers. | `using (can_view_logs())` |
| `chat_conversations` | Own chats | ALL | The owner only, while they have a profile. Admins cannot read others' chats. | `using (user_id = auth.uid() and is_member()) with check (same)` |
| `chat_messages` | Messages in own chats | ALL | Messages whose conversation belongs to the caller, while they have a profile. | `using (exists (conversation with user_id = auth.uid()) and is_member()) with check (same)` |
| `cs_checklist_tasks` | Customer Success can read | SELECT | `customers` section. | `using (has_section('customers'))` |
| `cs_checklist_tasks` | Customer Success can add | INSERT | `customers` section. | `with check (has_section('customers'))` |
| `cs_checklist_tasks` | Customer Success can change | UPDATE | `customers` section (archive, rename, reorder). | `using (...) with check (has_section('customers'))` |
| `cs_checklist_tasks` | (none) | DELETE | Nobody. | |
| `cs_checklist_done` | Customer Success can read | SELECT | `customers` section. | `using (has_section('customers'))` |
| `cs_checklist_done` | Customer Success can tick | INSERT | `customers` section, in their own name. | `with check (has_section('customers') and done_by = auth.uid())` |
| `cs_checklist_done` | Customer Success can untick | DELETE | `customers` section (anyone's tick). | `using (has_section('customers'))` |
| `coaching_feedback` | Reps read their own, admins all | SELECT | `sales` section, and either admin or the row's `rep_email` equals the caller's profile email. | `using (has_section('sales') and (is_admin() or rep_email = (select lower(email) from profiles where id = auth.uid())))` |
| `coaching_feedback` | (none) | writes | Revoked. Job only. | |
| `coaching_runs` | Admins can read | SELECT | Admins only. | `using (is_admin())` |
| `coaching_runs` | (none) | writes | Revoked. Job only. | |
| `ticket_suggestions` | Customer Success can read | SELECT | `customers` section. | `using (has_section('customers'))` |
| `ticket_suggestions` | (none) | writes | Revoked. Server only (it checks the section in TS first). | |

Sequences: `sync_runs_id_seq` revoked from `anon` and `authenticated`.

### What to watch when porting RLS

- Policy names and expressions were rewritten twice by loops over `pg_policies` (section 10). On a fresh database, the end state above is what you get; on an existing one, verify with `select * from pg_policies where schemaname = 'public'`.
- `profiles` reads use `is_member()`, which itself reads `profiles` as definer; replacing it with a plain policy on `profiles` that reads `profiles` would recurse.
- If RLS is dropped, every user-session write path listed in section 2 must get the equivalent check in code: admin for settings/team, owner-or-admin for overrides and reconnects, `customers` section for the checklist, owner-only for chat, and the forced `set_by`/`done_by`/`reconnected_by` = current user.

---

## 6. Scheduled jobs

All schedules are `pg_cron` expressions evaluated in **UTC** (Supabase's `cron.timezone` default). Pacific is UTC-8 (PST) or UTC-7 (PDT), so daily jobs shift by an hour across DST.

| Job name | Schedule (UTC) | Runs | Added in |
|---|---|---|---|
| `hubspot-sync` | `*/15 * * * *` (:00, :15, :30, :45) | `select public.trigger_hubspot_sync()` → POST `<app_url>/api/sync/hubspot` | `20261016020000_sync_schedule` |
| `aircall-sync` | `2-59/15 * * * *` (:02, :17, :32, :47) | `trigger_aircall_sync()` → POST `/api/sync/aircall` | `20261016030000_aircall_sync` |
| `ticket-suggestions` | `6-59/15 * * * *` (:06, :21, :36, :51) | `trigger_ticket_suggestions()` → POST `/api/tickets/suggest` | `20261124010000_ticket_suggestions` |
| `coaching-run` | `9-59/15 * * * *` (:09, :24, :39, :54) | `trigger_coaching_run()` → POST `/api/coaching/run`. The app decides whether a day is due (weekdays from 6 PM Pacific) and collects finished batches; most runs do nothing. | `20261105000000_coaching` |
| `usage-snapshot` | `7 8 * * *` (08:07) | `select public.take_usage_snapshot()` | `20261016100000_usage` |
| `app-logs-cleanup` | `17 11 * * *` (11:17) | `delete from public.app_logs where at < now() - interval '30 days'` | `20261016090000_app_logs` |
| `chat-cleanup` | `27 11 * * *` (11:27) | `delete from public.chat_conversations where updated_at < now() - interval '90 days'` (messages cascade) | `20261019020000_chat` |
| `coaching-cleanup` | `37 11 * * *` (11:37) | Delete `coaching_feedback` and `coaching_runs` with `day < (now() at time zone 'America/Los_Angeles')::date - 365` | `20261105000000_coaching` |
| `ticket-suggestions-cleanup` | `47 11 * * *` (11:47) | Delete `ticket_suggestions` in `not_ticket`, `follow_up`, `dismissed`, `failed`, `unmatched` older than 90 days (by `created_at`); set `email_text = null` on `created` rows older than 90 days | `20261124010000_ticket_suggestions` |

How the HTTP jobs work:

- `app_url` and `cron_secret` live in Supabase Vault, created by hand before the schedule migration: `vault.create_secret('<value>', 'cron_secret')` and `vault.create_secret('<deployed app URL>', 'app_url')`. The functions read them from `vault.decrypted_secrets`, raise a clear error if either is missing, and send `Authorization: Bearer <cron_secret>`, `Content-Type: application/json`, body `{}`, 15-second timeout.
- The app compares the bearer token with its `CRON_SECRET` env var in constant time (`hasCronSecret` in `src/lib/sync/route-handler.ts`). The sync routes answer `202` straight away and run the work in Next.js `after()`. A request without the secret is treated as a logged-in user's Refresh button.
- `pg_net` is fire-and-forget: replies land in `net._http_response` (kept a few hours by pg_net). `debug_scheduler()` shows them on the Logs page.
- There is no Vercel cron (`vercel.json` doesn't exist); the comment in the migration says Vercel's free plan only allows daily cron.
- Not cleaned up by any job: `sync_runs`, `usage_snapshots`, `cron.job_run_details`, `aircall_*`, `hubspot_*`.

Whether the live project's `cron.job` matches this list could not be checked read-only from here (`debug_scheduler()` requires a log viewer's JWT).

---

## 7. Auth

- **Provider:** Supabase Auth, email + password only. Packages `@supabase/supabase-js` and `@supabase/ssr`; the session lives in cookies refreshed by `src/proxy.ts` (`auth.getClaims()` on every request; not logged in sends you to `/login`).
- **Creating logins:** only admins, on Settings → Logins (`addPerson` in `src/app/(dashboard)/settings/actions.ts`), with the secret key: `auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { must_change_password: true } })`. No email is sent; the admin shares the starting password. Public sign-up is meant to be off; `is_member()` is the safeguard if it were turned on (a login without a profile reads nothing).
- **Profile row:** created by the `on_auth_user_created` trigger, then the action sets `role`, `sections`, `full_name` and `display_name` with the secret key.
- **First-login password change:** `user_metadata.must_change_password = true` is read from the JWT claims by the proxy and `src/lib/auth.ts`; the user is forced to `/change-password`. `changePassword` verifies the current password with a throwaway client (`signInWithPassword`), then `auth.updateUser({ password, data: { must_change_password: false } })` and `auth.refreshSession()` to get a token without the flag.
- **Admin reset:** `auth.admin.getUserById` then `auth.admin.updateUserById(id, { password, user_metadata: {..., must_change_password: true} })`.
- **Delete login:** `auth.admin.deleteUser(id)`. Cascades delete `profiles` and `chat_conversations` (and messages); `set null` on every other `auth.users` FK.
- **Roles:** `profiles.role` = `admin` or `member`. Admins: every section, Settings, logins, Home. Members: sections ticked by an admin (`sales`, `delivery`, `customers`; `company` is admin-only in the app). Bootstrap admins by hard-coded email in `bootstrap_admin_emails()`.
- **Login removed mid-session:** `requireProfile()` finds no profile, redirects to `/api/auth/no-profile`, which calls `is_member()` and signs out.
- **Log viewers:** a separate hard-coded email list in `can_view_logs()`, the only copy (`src/lib/logs.ts` calls it).
- **Where `auth.users` is referenced:** the FKs listed in section 1, the two triggers, the backfill in `20261016000000_profiles.sql`.
- **Env vars:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (browser and user session), `SUPABASE_SECRET_KEY` (server only), `CRON_SECRET` (must match Vault `cron_secret`).
- **Supabase dashboard config** (not in the repo): Site URL and redirect URLs set to the Vercel URL (SETUP.md step 3), sign-ups disabled, password policy (the app maps `weak_password` errors).

Porting Auth means: a user store with UUID ids (keep the existing ids so every FK and `chat_conversations.user_id` survives; Supabase stores bcrypt hashes in `auth.users.encrypted_password`, which most auth libraries can import), a session cookie readable in Next.js middleware, a `must_change_password` flag, admin create/reset/delete APIs, and a way to expose the user id and email to SQL if RLS is kept.

---

## 8. Data volumes

Exact counts from PostgREST (`Prefer: count=exact`) on 3 December 2026, read-only with the secret key.

| Table | Rows | Table | Rows |
|---|---:|---|---:|
| `hubspot_associations` | 96,664 | `team_members` | 14 |
| `hubspot_activities` | 32,523 | `sync_state` | 10 |
| `hubspot_contacts` | 10,328 | `hubspot_tickets` | 6 |
| `sync_runs` | 10,071 | `aircall_users` | 5 |
| `aircall_calls` | 8,857 | `ticket_suggestions` | 5 |
| `aircall_call_matches` | 6,041 | `app_settings` | 4 |
| `hubspot_companies` | 3,577 | `hubspot_ticket_stages` | 4 |
| `hubspot_deal_stage_history` | 539 | `cs_checklist_tasks` | 4 |
| `hubspot_deals` | 333 | `chat_messages` | 4 |
| `app_logs` | 126 | `profiles` | 3 |
| `usage_snapshots` | 47 | `chat_conversations` | 1 |
| `coaching_feedback` | 22 | `deal_overrides` | 0 |
| `coaching_runs` | 21 | `deal_reconnects` | 0 |
| `hubspot_stages` | 19 | `cs_checklist_done` | 0 |
| `hubspot_owners` | 17 | | |

About 169,000 rows in total. The database was built to stay under Supabase's 500 MB free-plan limit; `debug_usage()` (Logs page) reports bytes per table. Byte sizes were not measured here (it needs a log viewer's session). Everything except the `hubspot_*` and `aircall_*` tables is small enough to copy by hand; the synced tables can also be rebuilt from HubSpot and Aircall by clearing `sync_state` and letting the sync re-read everything, although `aircall_calls` would only refill as far back as the Aircall sync reads.

---

## 9. Porting notes

**Apply order and deploy coupling**
- Migrations and `functions.sql` are run by hand in the SQL editor; there is no `schema_migrations` table. For a new platform, generate one baseline schema from the live database (`pg_dump --schema-only` of `public`) rather than replaying 30 files, then diff against this document.
- Many migrations say "run this before deploying the code that syncs it": the sync upserts every mapped column, so a missing column fails the whole sync. Any column the app writes must exist before the code ships.
- After adding a synced property, the sync only picks it up for records that changed, unless `sync_state.cursor_at` is cleared for that object.

**PostgREST 1,000-row cap**
- Supabase returns at most 1,000 rows per request. The code works around it in three ways, which a plain SQL client doesn't need but which change results if left in place incorrectly:
  - `readAll()` in `src/lib/read-all.ts` pages with `.range()` ordered by a unique key.
  - `cachedRpcAll()` pages a set-returning function with `.order(col).range()` (PostgREST applies `ORDER BY` / `LIMIT` / `OFFSET` around the function call). `deal_activity_summary()` is read this way.
  - Aggregations were moved into SQL functions so only small results cross the wire (`aircall_call_stats`, `email_stats`, `emails_logged_since`, `person_activity`, `deal_activity_counts`). `cs_customer_emails` caps its own `p_limit` at 1000 for the same reason.
- `cachedHubSpotCallOwners` asks for `.limit(5000)`, which PostgREST silently caps at 1,000.

**Locks and claim-before-act patterns**
- `sync_runs_one_running_idx` (unique on `source` where `status = 'running'`) is a mutex: `begin_sync_run` inserts with `on conflict do nothing` and returns null when busy, after timing out runs older than 10 minutes. Keep the partial unique index.
- `coaching_runs.day` PK: the job claims a day by inserting; a `23505` unique violation means "already there", then it conditionally updates only `failed` (or `done` when forced) rows. The code checks the Postgres error code `23505`, so any data layer must surface it.
- `ticket_suggestions.email_id` unique: rows are created with `upsert(..., { onConflict: "email_id", ignoreDuplicates: true })` (`INSERT ... ON CONFLICT DO NOTHING RETURNING id`); no returned id means someone else got there first.
- Status transitions are compare-and-set updates: `update ... where id = ? and status = 'pending'` (and `attempts = ?` for retries), with `.select()` to learn whether a row changed. Statuses: `checking` (Claude reading) → `pending` / `not_ticket` / `follow_up` / `failed` / `unmatched`; `pending` → `creating` → `created` or back to `pending`; `pending` → `dismissed`. Stale `checking` rows become `failed`; stuck `creating` rows are settled by searching HubSpot (`settleStuck`).
- `refresh_call_matches` serialises itself with `pg_advisory_xact_lock`, uses temp tables (`on commit drop`, so it needs a real transaction, not a pooled statement-mode connection), and rebuilds the whole match table each run.
- Coaching runs stuck `preparing` for over 10 minutes are marked failed (Vercel functions stop after 5 minutes).

**Idempotent upserts**
- The sync writes in chunks of 500 with `upsert(rows, { onConflict })`: `id` for most tables, `type,id` for activities, `source,object` for cursors, `day,rep_email` for coaching feedback, `from_type,from_id,to_type,to_id` (with `ignoreDuplicates`) for links, `deal_id,entered_at,stage_id` for stage history. These map to `INSERT ... ON CONFLICT (...) DO UPDATE SET <all supplied columns>` (or `DO NOTHING`). PostgREST only updates the columns present in the payload, which matters for partial rows.
- Link and stage-history replacement must stay atomic (`sync_replace_links`, `sync_replace_stage_history` run delete + insert in one statement/transaction) so screens never see a deal with no links.

**Time handling**
- Everything is stored as `timestamptz` (UTC instants). "Days" are Pacific: `usage_snapshots.day`, `coaching_runs.day`, `cs_checklist_done.quarter_start`, `person_activity.by_day`, and the coaching cleanup all use `America/Los_Angeles`. App code does Pacific math in `src/lib/time/pacific.ts` and passes UTC instants as RPC arguments (`p_start`, `p_end`, `p_since`).
- `hubspot_deals.next_step_date`, `start_date`, `target_date`, `completed_date`, `cs_*_asked_on`, `cs_live_since`, `team_members.ramp_start_month` are `date` with no time zone.
- Cron schedules are UTC. If the new scheduler uses local time, adjust.
- `now()` inside functions is the transaction start; several functions compare activity times with `now()` to tell past from future.

**JSON usage**
- `app_settings.value` holds whole documents (section 3); readers merge over defaults, so missing keys are tolerated, extra keys ignored.
- `hubspot_activities.details` is read with `->>` in SQL (`disposition`, `from_number`, `to_number`, `external_id`, `from`, `to`); a JSON column type with operator support (Postgres `jsonb`) is assumed.
- `save_settings` and the sync functions take JSON arrays and expand them with `jsonb_to_recordset` / `jsonb_populate_recordset`.
- `deal_aircall_calls` constructs a `hubspot_activities` composite row positionally; keep column order identical or rewrite it with named fields.

**Security and identity**
- The shared cache reads with the secret key for everyone, then filters by section in TypeScript. If the new platform drops RLS, nothing changes for those screens; if it keeps RLS, the cache still needs a privileged role.
- The functions that rely on `auth.uid()`/`auth.jwt()` return false/null/empty when called with the service role (no JWT): `can_view_logs`, `is_member`, `has_section`, `set_reconnect_name`. Calling them from a privileged server connection silently denies or nulls.
- Hard-coded identities: three admin emails in `bootstrap_admin_emails()`, one log-viewer email in `can_view_logs()`, HubSpot pipeline ids (`default`, `2643252954`, `2660655830`), stage id `qualifiedtobuy`, two HubSpot call-disposition GUIDs, the 500 MB plan limit, the domain `@dextr.ai` in email filters.
- `can_override_deal` matches login email to HubSpot owner email; changing either breaks ownership.
- Secret values (`SUPABASE_SECRET_KEY`, `CRON_SECRET`, Vault secrets) must be re-created on the new platform; none are in the repo.

**Things that look odd but are intended**
- `hubspot_activities` PK is `(type, id)`; Aircall-only calls appear with negative ids in RPC results only (never stored).
- `deal_overrides.status` allows only `pushed_inactive`.
- `team_members.ramp_start_month` and `forecast.rampTargets` are legacy since `sales_targets` replaced ramp tables.
- `hubspot_activities.duplicate_of` is written by `refresh_call_matches`, not by the sync, so the sync's upsert must not overwrite it (it doesn't send that column).
- `sync_runs` grows without cleanup (10,071 rows); consider a retention job.

---

## 10. Migration history (what changed later)

| Object | First defined | Later change |
|---|---|---|
| `profiles.sections` | — | Added `20261029000000_sections` with check; existing rows set to `{sales, delivery}`. |
| Read policies on all "logged-in can read" tables | `using (true)` in each table's migration | `20261019000000_review`: every SELECT policy with `qual = 'true'` for `authenticated` rewritten to `is_member()`. Then `20261029020000_section_policies`: all SELECT policies on 13 shared tables dropped and replaced with "Logins with a section can read" (`has_any_section()`); on `app_settings`, `deal_overrides`, `deal_reconnects` replaced with "Sales can read" (`has_section('sales')`). `profiles` kept the `is_member()` version. |
| `team_members.role` check | `rep, enterprise, leadership, excluded` | `20261029040000_team_roles` adds `onboarding`, `cs`; `20261029050000_team_removed` adds `removed`. Both drop any check whose definition mentions `role` and add `team_members_role_check`. |
| `team_members.email_check` | — | Added `20261027000000_email_check`. |
| `hubspot_deals` columns | 18 columns | +1 reconnect, +7 delivery, +7 customers, +1 deal_type, +1 closed_by, +2 account details, +1 deal_source. |
| `hubspot_companies` | — | +`pms`, `property_type`, `rooms`. |
| `hubspot_contacts.mobile_phone`, `hubspot_activities.duplicate_of` | — | Added `20261016080000`; same migration deleted `sync_state` rows for contact and company to force a re-read. |
| `deal_activity_summary` | `20261016050000` (no-arg, later `(bigint)`) | Redefined in `20261016060000`, `20261016080000` (adds Aircall calls, excludes duplicates), and `functions.sql` (uses `all_deal_related_records(p_deal_id)`). |
| `deal_activities`, `deal_activity_counts` | `20261016050000` / `060000` | Redefined in `080000` (Aircall-only calls, duplicates excluded); final in `functions.sql`. |
| `all_deal_related_records` | `()` in `080000` | `functions.sql` drops it and creates `(p_deal_id bigint default null)`. `deal_related_records` now delegates to it. |
| `refresh_aircall_call_matches()` | (earlier, unreleased) | Dropped in `080000`; replaced by `refresh_call_matches()`. Its open-deal test changed in `functions.sql` to use `hubspot_stages.is_closed`. |
| `emails_logged_since` | `050000`: all emails per owner | `functions.sql`: only sent emails with an external recipient. |
| `save_settings` | `060000`: always writes all three keys and the team | `functions.sql`: null arguments skip that part; handles `email_check`. |
| `email_stats` | — | `functions.sql` drops any old `(timestamptz, timestamptz)` version and recreates it with `accepted`. |
| Functions only in `functions.sql` | — | `is_member`, `has_section`, `has_any_section`, `set_reconnect_name`, `sync_replace_stage_history`, `sync_replace_links`, `sync_absorb_merged`, `log_browser_error`, `chat_usage`, `email_stats`, `external_emails`, `email_is_automatic`, `email_is_calendar_response`, `email_is_meeting_accepted`, `activity_deal`, `person_activity`. |
| `app_settings` seed | `forecast`, `funnel_baselines`, `rigor` in `040000` | `sales_targets` seeded in `20261124020000`. All seeds use `on conflict do nothing`. |
| cron jobs `app-logs-cleanup`, `usage-snapshot`, `chat-cleanup` | | Unschedule-if-exists before scheduling, so re-running is safe. The other six `cron.schedule` calls rely on "same name replaces the job". |
