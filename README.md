<img src="./banner.png" alt="Swasthyam Ayurved" width="100%" />

# Swasthyam Ayurvedic Hospital

A doctor-first Ayurvedic hospital website with public appointment availability, authenticated patient accounts, and Doctor/Admin workspaces.

## Repository layout

- `frontend/public/` — HTML, styles, assets and browser JavaScript.
- `backend/` — Node HTTP server, authentication, API request handler, PostgreSQL access and clinic business rules.
- `api/index.mjs` — Vercel serverless entry point. API routes use the same backend locally and online.
- `tests/` — existing unit checks and a PostgreSQL integration test.
- `vercel.json` — Vercel routing and frontend output.

## Local development

Use Node.js 24 and PostgreSQL. Install dependencies with `npm ci`. Copy `.env.example` to `.env.local` and set the connection string and staff allowlists. The server creates the private `swasthyam` schema and initial tables when the API first runs. Use a dedicated database and restricted database role. The local development database starts with no patient records and no times until staff publish availability.

```sh
npm start
npm run check
npm test
```

Open http://127.0.0.1:4173/. On this computer, `.env.local` already points to the dedicated local PostgreSQL database. Dummy staff account credentials are in the ignored `.env.staff` file. The separately configured `.env.test` points to `swasthyam_test` for `npm run test:integration`. The integration test clears only that explicitly named test database and verifies authorization, concurrent booking, rescheduling, cancellation, and leave.

## Authentication and staff access

Patients create accounts using email and a password of at least 12 characters. Staff addresses are assigned exclusively through the server's `DOCTOR_EMAILS` and `ADMIN_EMAILS` environment variables. To activate an account on a fresh installation, choose Sign in > Staff activation and enter the reserved email, a new password and its role's private activation token. Generate separate tokens of at least 24 random characters. After activation, staff sign in normally. Removing an address from its server allowlist revokes privileged access. Changing the configured role does not automatically promote an existing account.

Password hashes use scrypt with individual salts. Sessions are random tokens stored hashed in PostgreSQL and sent through HttpOnly, SameSite cookies (Secure on HTTPS production). The backend checks authentication, staff roles, record ownership, request origin, typed cancellation confirmation and rate limits. Patient records are scoped by authenticated account ID, independent of claimed phone or email. Staff-created appointments are visible to staff and require a verified account-linking workflow before appearing in a patient's personal account. Public responses contain available slot times and public website content only.

## Availability

Doctor/Admin > Availability lets staff navigate weeks, add a 30-minute slot or standard half-hour hours for a week, edit dates/start times, remove free slots and reschedule booked appointments with explicit confirmation. Patients choose a start time and adjust the duration slider from 30 to 90 minutes in 15-minute increments. Longer durations are offered only when every required half-hour slot is consecutive and free. A 45-minute visit reserves two half-hour blocks and a 75-minute visit reserves three, with the actual consultation end time shown on the confirmation. Confirming a booking reserves all required slots within one database transaction. The doctor dashboard shows each occupied block as booked, while patient availability refreshes every three seconds. Rescheduling preserves the appointment duration and releases the original times. Cancellation releases all constituent slots if they are in the future and outside leave. Older longer availability blocks are split into 30-minute slots while existing booked intervals are preserved. Leave blocks new bookings without silently cancelling existing appointments.

The initial backend stores clinic records in a transactionally updated PostgreSQL JSONB document and keeps accounts/sessions separately. This is appropriate for the first single-clinic test; larger scale would benefit from normalized scheduling and clinical tables, pagination, dedicated media storage, and more granular access and audit infrastructure.

## Vercel + Supabase PostgreSQL

The repository root remains `./`; `vercel.json` sets `frontend/public` as output, installs dependencies, and routes `/api/*` to the backend. Configure the following **server-side** environment variables on the Vercel project for the applicable environment:

- `DATABASE_URL`: Supabase PostgreSQL transaction pooler URL (port 6543), with a dedicated restricted role where possible. No browser-accessible prefix. Remote connections enforce TLS certificate verification; set `DATABASE_CA_CERT` to the Supabase CA PEM if needed.
- `DOCTOR_EMAILS`, `ADMIN_EMAILS`: comma-separated approved addresses, initially `doctor@swasthyam.example` and `admin@swasthyam.example` for sample testing.
- `DOCTOR_ACTIVATION_TOKEN`, `ADMIN_ACTIVATION_TOKEN`: independent cryptographically random private tokens. Share only with the intended staff account holder through a private channel.

Use a separate Supabase test project/database for previews, then deploy production after testing. Never commit database credentials, tokens, or staff passwords. `.env.local`, `.env.test`, `.env.staff`, and Vercel local metadata are ignored. The production API fails closed when `DATABASE_URL` is missing. Local credentials must not be reused for online deployment. See [Supabase's Postgres connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres) and [Vercel configuration](https://vercel.com/docs/project-configuration/vercel-json).

## Current testing boundaries

Website photos, doctor details, sample location, consultation fees and reviews remain placeholders. The booking system reserves real database slots for testing. Delivery of notifications, email verification/password recovery, paid video consultation, live payment processing, and Google reply publication still require provider setup. Use fictional patient information for testing until those connections, privacy requirements, backups and access controls have been reviewed for real clinical use. No old browser-local data is silently imported into the database.

## Infrastructure planning

See [backend planning notes](backend_prep.md), [Supabase quotation](clinic-quotation-supabase-proposal.pdf), [alternative quotation](clinic-quotation-min-proposal.pdf), and [photo benchmarks](benchmark-results/README.md). These planning documents describe earlier designs and estimates. The current implementation and setup are documented above.
