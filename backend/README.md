# Supabase clinic backend

## Trial target and current state

- Project: Swasthyam Ayurved
- Project ref: `hjjowhpulwmuvxevbqzt`
- Region: Mumbai (`ap-south-1`)
- Project API URL: `https://hjjowhpulwmuvxevbqzt.supabase.co`
- [Table Editor](https://supabase.com/dashboard/project/hjjowhpulwmuvxevbqzt/editor) — select the `clinic_private` schema.
- [API keys](https://supabase.com/dashboard/project/hjjowhpulwmuvxevbqzt/settings/api)
- The six migrations in `supabase/migrations/` have already been applied to this project, with matching remote migration versions. Do not reapply them manually.
- No patient accounts or appointments were seeded by the backend installation. The table editor now shows records made by the user's trial. Initial public content consists of site settings, 11 navigation links and three clearly labelled sample reviews.
- The existing website layout, style sheets and public assets remain unchanged. When the backend is configured, `dist/demo.js` uses the same forms and workspaces with the API adapter in `dist/clinic-client.mjs`. When the backend is explicitly unconfigured, the standalone browser-local demo remains available. Trial data stays in memory in connected mode and is cleared on sign-out or session change; sample demo records are never transferred to Supabase.

## Run locally

Node.js 20+ and its native Fetch API are sufficient. No npm dependencies or install commands are needed. A future Supabase CLI installation, if desired for managing local databases, should come from the [official CLI instructions](https://supabase.com/docs/guides/local-development/cli/getting-started). Docker and a local PostgreSQL instance are optional for future local database testing.

In a PowerShell terminal in this repository, set the project URL and paste the existing **publishable** project key from the dashboard. Do not use a secret or service-role key. These variables are process-scoped; do not commit credentials or create a credential file.

~~~powershell
$env:CLINIC_SUPABASE_URL = 'https://hjjowhpulwmuvxevbqzt.supabase.co'
$env:CLINIC_SUPABASE_PUBLISHABLE_KEY = Read-Host 'Existing Supabase publishable key'
npm start
~~~

The local server listens on `http://127.0.0.1:4173`. To override the port, set `PORT` before starting. If using localhost instead of 127.0.0.1, set `CLINIC_ORIGIN` to the exact browser origin, including port. Close the terminal or remove both environment variables when finished. Without both variables, the normal demo site remains usable and clinic API calls return 503.

## Google sign-in

The connected clinic login dialog also offers **Continue with Google**. This starts a server-managed Supabase OAuth authorization-code flow with PKCE. The server retains a short-lived, single-use verifier associated with an HttpOnly cookie. The callback exchanges the authorization code and creates the same opaque clinic session used by password login. Only the database-assigned role is accepted. A new Google account has patient access unless the trusted clinic operator explicitly assigns it a staff role.

The user enabled the Google provider in the dedicated trial Supabase project. The local API subsequently returned HTTP 200 and a Supabase authorization URL. No Google Client ID or secret is stored in this repository. A mock-only check verified the PKCE exchange, creation of the opaque session cookie and rejection of a replayed callback. Formal end-to-end authentication testing is still pending.

1. In the approved [Google Auth Platform](https://console.cloud.google.com/auth/clients) project, configure the consent screen for the clinic trial and choose a **Web application** OAuth client. Allow approved fictional/test accounts only during testing.
2. Set the Authorized JavaScript origin to `http://127.0.0.1:4173` (use the exact origin that is configured on the local server). Set the Authorized redirect URI to `https://hjjowhpulwmuvxevbqzt.supabase.co/auth/v1/callback`.
3. In the clinic [Supabase Google provider settings](https://supabase.com/dashboard/project/hjjowhpulwmuvxevbqzt/auth/providers), enable Google and enter the approved OAuth Client ID and Client Secret there. Keep the secret in Supabase.
4. In the clinic [Supabase URL configuration](https://supabase.com/dashboard/project/hjjowhpulwmuvxevbqzt/auth/url-configuration), set the trial Site URL to `http://127.0.0.1:4173` and add the exact redirect URL `http://127.0.0.1:4173/api/clinic/google/callback`. If the local origin or port changes, update this allowlist and Google origin accordingly.
5. Test with the authorized trial accounts after enabling the provider. The server checks whether the provider is enabled before initiating OAuth. Supabase's Auth service handles the Google consent and callback; the application neither requests access to other Google services nor stores Google provider tokens.

Official references: [Google sign-in setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-google), [PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow), [Redirect URL configuration](https://supabase.com/docs/guides/auth/redirect-urls).

## API contract

`GET /api/clinic/status` reports whether configuration is present. It does not perform a database health check.

For every POST, send `Content-Type: application/json` and the configured local Origin. Requests from the browser must be same-origin. The login endpoint uses Supabase Auth email/password sign-in for existing accounts. Passwords and Supabase access tokens are never returned to the browser. Opaque sessions are held in Node memory, represented by a same-origin HttpOnly SameSite=Strict cookie, expire within 30 minutes (or before the upstream token expires), and are cleared on restart. Logout revokes the upstream session where available. HTTPS, secure cookie settings, pooled/shared session storage, configurable retry limits and production operational review are needed before external hosting.

- `POST /api/clinic/login` — `{email,password}`, returns authenticated user ID and effective role.
- `POST /api/clinic/google/start` — optional `{next:"booking"|"appointments"}`; returns the authorized Supabase login URL after creating a temporary PKCE attempt.
- `GET /api/clinic/google/callback` — OAuth redirect endpoint; requires the matching unexpired attempt cookie and code, and redirects to the local website without exposing credentials or tokens.
- `POST /api/clinic/logout` — `{}`, clears session.
- `POST /api/clinic/rpc` — `{action,data}`, returns JSON. The Postgres function is `public.clinic_request(p_action,p_data)`; its invoker wrapper calls the checked private dispatcher. Browser-facing roles have no direct table access.

Public calls can be checked without accounts:

~~~powershell
Invoke-RestMethod 'http://127.0.0.1:4173/api/clinic/status'
$headers = @{ Origin = 'http://127.0.0.1:4173' }
Invoke-RestMethod 'http://127.0.0.1:4173/api/clinic/rpc' -Method Post -Headers $headers -ContentType 'application/json' -Body '{"action":"availability","data":{}}'
~~~

## Operations and authorization

All dates and times are ISO local clinic dates and IST slot times. UUIDs are used for IDs. Send dates/times as `YYYY-MM-DD` and `HH:mm`.

| Action | Access | Data / behavior |
|---|---|---|
| public_site | Anyone | Public settings, gallery metadata; no clinical records |
| photo | Anyone | `id` — returns base64 WebP for an active approved public photo |
| availability | Anyone | Optional `start,end`; returns only slot/date/availability. Patient current week, staff 120 days. |
| me | Signed in | Verified user ID and database-assigned role |
| book | Signed in | `request_id,date,time,mode,visit_type,channel,symptoms,consent`; existing `patient_id` or `name,phone,email,age,gender,city`; optional `duration,history,allergies`. Use the same UUID and exact payload for safe retries. |
| my_patients, my_appointments | Signed in | Account-specific patients and appointments; phone numbers never determine ownership |
| cancel | Owner or staff | `id,confirmation:"delete"` |
| search_patients | Staff | `query,offset`; up to 100 rows |
| patient_record | Staff | `id`; visits and saved prescriptions |
| staff_appointments | Staff | Optional `offset`; up to 100 rows |
| set_visit_notes | Staff | `id,notes,medicines` |
| complete_visit | Staff | `id` |
| save_prescription | Staff | `request_id,patient_id,visit_id,text,strokes`; immutable snapshot of patient/clinic names |
| add_leave | Staff | `start,end,reason,confirmation:"delete"`; blocks new slots and creates notification previews |
| remove_leave | Staff | `id,confirmation:"delete"` |
| leaves, notifications | Staff | Leave and notification data for staff; messages are previews only |
| archive_patient | Admin | `id,confirmation:"delete"`; confirmed visits must be resolved first |
| deletion_log, audit | Admin | Retention log or recent activity |
| restore | Admin | `id` is the deletion log entry ID; restoration rechecks appointment/leave availability |
| export | Admin | `dataset,purpose,consent:true,clinical`; JSON rows and server-recorded export audit. Datasets: patients, appointments, logs, deletion-log. |
| save_site | Admin | Public settings only: `hospital,doctor_name,credentials,address_title,address,hours,reviews_url,achievements,award_photos,visibility,cards,navigation,expected_updated_at` |
| set_visibility | Admin | `key,visible` for atomic updates to a visibility toggle |
| add_review | Admin | `name,text`; creates an illustrative public review card |
| archive_site | Admin | `kind,id,confirmation:"delete"`; archives a website section, card, navigation link, review or photo. The existing restore operation restores archived content. |
| save_review, review_drafts | Admin | `review_id,reply` for draft; no Google publishing |
| add_photo, remove_photo | Admin | Approved public website media only. Add: `title,target,data` (base64 WebP <=300 KB). Remove: `id,confirmation:"delete"`. |

## Where to inspect data in Supabase

Open the [Table Editor](https://supabase.com/dashboard/project/hjjowhpulwmuvxevbqzt/editor) and select the `clinic_private` schema. Use the authorized Supabase project dashboard; the application deliberately prevents direct reads of these tables through public browser roles.

| Website area | Database table |
|---|---|
| Patient bookings and appointment desk | `appointments` |
| Patient records and account ownership | `patients`, `patient_access` |
| Doctor and Admin access | `staff` (Auth accounts themselves are under Authentication → Users) |
| Approved first-sign-in staff enrollments | `staff_enrollments` |
| Doctor leave | `leaves` |
| Saved letterpads and prescriptions | `prescriptions` |
| Confirmation and follow-up preview queue | `notifications` |
| Clinical deletion and restoration | `deletion_log` |
| Server-side activity history | `audit_log` |
| Website/profile/address/navigation/content/visibility | `site_settings` |
| Clinic and doctor gallery | `photos` |
| Illustrative review cards and reply drafts | `review_cards`, `review_drafts` |
| Archived website items | `site_archives` |

Staff records live in the private schema and staff authorization is rechecked on each protected operation. Doctor and admin are database roles assigned by a trusted project operator. A trusted operator may assign an existing verified account directly, or create a one-time `staff_enrollments` entry for an approved Google email. It is claimed only after a live signed-in user has a matching verified Google identity; the entry's role is determined by the operator. Ordinary accounts remain patients. Role changes cannot be requested through the public API. Private tables have RLS enabled and deny direct access; the dispatcher checks verified session, role, ownership and input. Staff-created patients have no automatic linked account; linking an account to a record requires explicit operator-approved association.

## Required setup for the next testing phase

1. Confirm you have access to the dedicated clinic project in Supabase. Its schema and narrow API permissions have been applied.
2. Create fictional test users through Supabase Auth only when authorized. Configure the future phone verification method separately. Assign existing fictional doctor/admin Auth user UUIDs to `clinic_private.staff` with the matching role and active status through a trusted administrator, or approve an exact verified Google email using the one-time staff enrollment table. A Doctor enrollment has been prepared for the user-authorized main account. It is pending its first verified Google sign-in; the existing dummy account remains Patient. No employee passwords or OTP providers have been configured.
3. Use fictional data only. Test logins, patient access, booking concurrency, retry behavior, leave/cancellation races, deletion/restore, export controls, audit, and throughput before using anything with a client.
4. Open [the local website](http://127.0.0.1:4173/) after starting the configured server. The toolbar shows **Supabase trial** and **Sign in**. Use separate browser profiles or independent private browsing sessions for different accounts; tabs in the same profile share its session cookie. Connected bookings use a real Supabase account and server-side appointment availability/confirmation, with no demo OTP. Account-specific appointments, cancellation, staff patient search and visit records, letterpad, leaves, preview notifications, admin archives, exports, content controls and public photo uploads use the clinic API. Address heading, Google reviews link, selected award photos, sample review cards and content restoration are also backed by Supabase. The admin reply editor saves drafts. No permanent clinical archive deletion is enabled.
5. Approve separate implementation/configuration for OTP delivery, SMS/WhatsApp/email dispatch, scheduler, payments, video, Google OAuth, external object storage and operational backups. The current public WebP media table is a lightweight trial implementation; migrate photo binaries to Supabase Storage for production. No delivery, payout, media upload, or third-party integration is enabled by this work.
6. Before sharing with clients, review clinical privacy, data retention, test data isolation, staff permissions, backups, monitoring, abuse controls, session persistence and hosting. The wired frontend has not yet been tested with authenticated trial accounts.

## Preliminary verification (2026-12-22)

These are connectivity checks only, performed without patient data and without creating Auth accounts. Full testing and the test report will follow separately after approval.

| Check | Observed outcome |
|---|---|
| Migration status | Four migrations applied in dedicated project |
| Table inspection | 12 private tables, all RLS enabled; patient/appointment/staff tables empty |
| Server module syntax | Passed |
| Local API status with transient publishable key | HTTP 200, configured |
| Public settings through local API to Supabase | HTTP 200, Swasthyam |
| Availability through local API to Supabase | HTTP 200, 13 slots |
| Unauthenticated staff search through local API | HTTP 401 |
| Cross-origin request through local API | HTTP 403 |
| Direct patient-table SELECT privileges | false for anon and authenticated |
| Narrow RPC execution privileges | true for anon and authenticated; dispatcher enforces authorization |
| Database advisor | Informational default-deny RLS notices for private tables; prescription visit foreign-key index added after the performance advisor reported it. Unused indexes are expected on empty tables. |

Full authorization, authenticated workflows and multi-user/load tests are pending fictional test accounts and the user's specified testing plan. No Git commit or push was made.

### Content update

The fifth migration adds two private tables (`review_cards` and `site_archives`), extends public site settings, and adds archive/restore and atomic visibility operations. Supabase reported RLS enabled on all 14 clinic tables. A read-only API check returned three illustrative reviews and 11 navigation links. The configured local server returned the Google button's official multicolor logo as `image/png`, and unauthenticated attempts to invoke an admin operation returned HTTP 401. The table editor showed one existing appointment created during the user's trial; its contents were not inspected. Full authenticated testing remains pending.

The Google logo used by the local button is the official asset linked in the [Google Identity branding guidelines](https://developers.google.com/identity/branding-guidelines).

References: [Supabase API security](https://supabase.com/docs/guides/api/securing-your-api), [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Auth sessions](https://supabase.com/docs/guides/auth/sessions), [Storage access](https://supabase.com/docs/guides/storage/security/access-control).
