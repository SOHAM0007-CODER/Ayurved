# Neon clinic backend

## Trial target

- Project: Swasthyam Ayurved Trial
- Neon project ID: delicate-salad-72832286
- Organization: Kalix (Free plan)
- Region: Singapore (aws-ap-southeast-1), PostgreSQL 17
- Branch: main (br-autumn-credit-bifox6op)
- Database: swasthyam
- [Open the Neon project](https://console.neon.tech/app/projects/delicate-salad-72832286)

All five ordered migrations in neon/migrations have been applied. Migration 005_updated_frontend.sql integrates the teammate's latest frontend: editable availability, longer consultations and rescheduling. It preserves earlier appointments and patient records, assigning older appointments a 30-minute duration. The previous Supabase clinic project remains paused and its data was not imported.

## Run locally

Use Node.js 22+ and run these commands from the repository.

~~~powershell
npm ci
npm start
~~~

The local .env.local file is already configured and ignored by Git. For a new checkout, configure CLINIC_DATABASE_URL with the restricted clinic_app pooled PostgreSQL connection string. Set CLINIC_NEON_AUTH_URL to the branch Auth URL below and CLINIC_ORIGIN to http://127.0.0.1:4173.

~~~text
https://ep-winter-tree-biwey2ku.neonauth.c-5.ap-southeast-1.aws.neon.tech/swasthyam/auth
~~~

Open http://127.0.0.1:4173. The startup script builds the browser Auth SDK bundle and starts the local server. The database connection string stays in the Node process. A new trial database requires Neon managed Better Auth before applying the clinic migrations, followed by the restricted login role and permissions in neon/runtime-role.sql.

## Authentication and access

The official Neon Auth SDK implements the existing Google and email/password sign-in controls. Browser requests go through the local /api/clinic/auth proxy, which uses Neon's server SDK to establish first-party authentication cookies. Google shared trial credentials and local origins are enabled. Production Google sign-in will require clinic-owned OAuth credentials.

The Node API verifies the branch-issued JWT signature, expiry, issuer, audience and authenticated role. The database verifies that the submitted session identifier belongs to the JWT subject and is still active. Roles come from the database and not browser metadata. The runtime role cannot directly access patient or Auth tables. The JWT and session identifier are independently checked against the authenticated account.

- Patient: new Google users receive patient access by default. Patients can see and cancel their own appointments.
- Doctor: the approved main Google account is enrolled when it first signs in with a verified Google identity. Staff enrollment requires a Google-created account without a pre-existing password identity.
- Admin: website management, exports, audit and restoration require a separate operator-approved enrollment.

The updated account interface supports patient self-registration by email/password as well as Google sign-in. The clinic-approved main Google account has claimed its Doctor enrollment. Staff activation uses verified Google identities. Admin enrollment still requires operator approval.

## Database tables

In the Neon project open Tables, select branch main, database swasthyam, and schema clinic_private. Open Auth to inspect accounts.

| Website feature | Tables | Authorized access |
| --- | --- | --- |
| Booking, availability and cancellation | appointments, slots, patients, patient_access | Patient (own), Doctor, Admin |
| Add, remove, edit or reschedule slots | slots, appointments | Doctor, Admin |
| Search, notes and visit completion | patients, appointments | Doctor, Admin |
| Letterpad and prescription history | prescriptions | Doctor, Admin |
| Leave and blocked slots | leaves, appointments | Doctor, Admin |
| Appointment and follow-up notification previews | notifications | Doctor, Admin |
| Clinic profile, cards, navigation and visibility | site_settings | Public read, Admin edit |
| Clinic and doctor images | photos | Public read, Admin edit |
| Review cards and reply drafts | review_cards, review_drafts | Public cards, Admin edit |
| Soft deletion and restoration | deletion_log, site_archives | Admin |
| Export and activity trail | audit_log | Admin |
| Staff permissions | staff, staff_enrollments | Operator-managed enrollment |
| Authentication | neon_auth.user, neon_auth.session, neon_auth.account | Neon Auth |

The booking transaction lock, range exclusion constraint and unique booking request identifier protect slot allocation against overlapping reservations and retried requests. The initial slot schedule covers the next 366 days. A 45-minute consultation reserves two 30-minute slots, and a 75-minute consultation reserves three. Staff can modify the schedule.

## API

GET /api/clinic/status returns configuration status and the local Auth proxy URL. POST /api/clinic/rpc accepts action, data and expected_user. It requires application/json and the specific configured Origin. Protected calls must include an Authorization Bearer JWT and X-Clinic-Session UUID. The server calls the clinic_private.dispatch function using parameterized SQL. Public content, approved photos and week-scoped availability support anonymous requests. The snapshot operation returns role-scoped data for the updated frontend. Staff manage schedules using slot_add, slot_edit, slot_remove and slot_week.

## Connection verification

- All 27 frontend and duration unit tests and repository syntax checks passed.
- Live pooled Neon connection authenticated as clinic_app. Direct patient-table reads, Auth schema access and direct staff enrollment execution were denied.
- The local API returned HTTP 200 for public site data and live week-scoped slots. Anonymous snapshot requests contained no patient records or bookings.
- Unauthenticated private operations and forged tokens returned HTTP 401. Foreign Origin returned HTTP 403.
- The updated browser frontend recovered the existing Google patient session and displayed the previously stored appointment. The next-week calendar and 90-minute selection worked using live Neon availability.
- Rolled-back database checks passed for 45-minute reservation, retry idempotency, overlapping-slot rejection, cancellation, returning patient reuse, adding/editing/removing slots, and rescheduling a 75-minute appointment with a notification preview. Existing data was preserved.
- Full browser workflows for email/password registration, staff and Admin workflows, multi-account isolation and concurrent/load testing are pending.

Notification previews are stored. Real SMS, WhatsApp and email delivery, payment processing, video consultation rooms and Google Business Profile publishing need additional provider integration. Clinical permanent purge remains disabled. Use fictional records until production privacy, security, recovery and capacity requirements are verified.

[Neon plans](https://neon.com/docs/introduction/plans) | [Neon Auth](https://neon.com/auth) | [Connection pooling](https://neon.com/docs/connect/connection-pooling)
