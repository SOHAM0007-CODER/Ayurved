# Swasthyam Ayurvedic Hospital

![Swasthyam Ayurved](banner.png)

The clinic combines the updated frontend from the team repository with the authenticated Neon PostgreSQL backend. The patient experience has an account bar, Google sign-in, a weekly appointment calendar, and a 30–90 minute appointment-duration slider. Staff can manage availability, visits, patient records, prescriptions and leave. Admins have website content, review drafts, photos, archive restoration and export controls.

## Local development

Use Node.js 22.14 or newer and npm.

~~~sh
npm ci
npm start
npm run check
npm test
~~~

Open [the local website](http://127.0.0.1:4173/). The current workspace has its Neon connection in the Git-ignored .env.local file. The server builds the Auth SDK bundle on startup.

## Project layout

- frontend/public — HTML, styles, images and browser modules from the team's latest frontend.
- frontend/public/account.mjs — integration layer for the team's account, state, booking and staff actions.
- frontend/public/clinic-client.mjs — Neon Auth and authenticated API client.
- backend/clinic-api.mjs — Node HTTP API and official Neon Auth proxy.
- neon/migrations — database schema and clinic functions, including the latest scheduling migration.
- tests — frontend and clinic-domain tests.

See [the backend guide](backend/README.md) for the exact Neon project, migration history, table guide and setup.

## Cloudflare Workers

The hosting adapter is prepared in `worker.mjs` and `wrangler.jsonc`. It serves the same frontend assets and clinic API using the Neon serverless HTTP driver.

Run `npm run cloudflare:build` to compile and check the Worker without uploading it. The future hosted trial requires a Cloudflare account and the following encrypted Worker secrets. Use the existing restricted Neon trial connection and the exact HTTPS Worker origin.

| Secret | Value |
| --- | --- |
| `CLINIC_DATABASE_URL` | Restricted Neon PostgreSQL connection string |
| `CLINIC_NEON_AUTH_URL` | Neon branch Auth endpoint |
| `CLINIC_ORIGIN` | Exact public HTTPS Worker origin |
| `CLINIC_AUTH_COOKIE_SECRET` | Cryptographically generated signing secret of at least 32 characters |

After signing in to Cloudflare, add the exact hosted origin to the Neon Auth trusted domains. The prepared Worker can then be deployed with Wrangler's `--secrets-file` option using a private Git-ignored environment file. Use the existing trial only for fictional records. Hosting has not been performed as part of the local merge.

## Appointments

Patients can view available half-hour slots up to one year ahead and reserve 30, 45, 60, 75 or 90 minutes. The database verifies availability and reserves the complete half-hour units needed for each booking. Staff can add, edit, remove and reschedule availability, with booked and leave conflicts enforced in PostgreSQL. Previous bookings and patient records remain available.

If launched without the Neon environment variables, the public frontend can show sample availability for preview. Connected mode requires valid authentication for bookings and staff actions.

## Trial boundaries

Use fictional records only. Messages are saved as previews. Real SMS, WhatsApp, email delivery, payments, video consultations and review publishing require separate integrations. Permanent clinical purge is disabled. The combined site currently runs through the local Node server. Hosting a connected version requires a server deployment and production configuration.

See [photo benchmarks](benchmark-results/README.md).
