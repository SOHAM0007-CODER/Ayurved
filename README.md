<img src="./banner.png" alt="Swasthyam Ayurved" width="100%" />

# Swasthyam Ayurvedic Hospital

A doctor-first Ayurvedic hospital website with patient, Doctor and Admin interfaces.

## Repository layout

- `frontend/public/` — HTML, styles, assets and browser JavaScript.
- `server.mjs` — local static frontend preview.
- `tests/` — frontend unit checks.
- `vercel.json` — static Vercel build and output configuration.

## Local development

Use Node.js 24.

```sh
npm ci
npm start
npm run check
npm test
```

Open http://127.0.0.1:4173/.

## Appointment interface

The patient calendar displays half-hour slots and provides a 30–90 minute duration slider with 15-minute increments after a time is selected. Doctor and Admin workspaces include availability management, patient records, prescriptions and site controls.

The frontend expects the clinic API at `/api/state`, `/api/session`, `/api/slots`, `/api/action` and `/api/auth/*`. Account access, bookings, shared availability and staff actions require a connected backend. The frontend is ready for the team's new backend integration.

Until `/api/slots` is available, signed-out visitors can view generated sample times for the selected week and try the existing duration slider. These sample slots cannot be booked. Once the endpoint returns available slots, the frontend uses its response (`{ "slots": [{ "id": "slot-id", "date": "YYYY-MM-DD", "time": "10:30", "end": "11:00" }] }`). Refresh the page after connecting the backend.

## Vercel

Keep the project root at `./`. The static build checks frontend JavaScript and publishes `frontend/public` as specified in `vercel.json`.

## Photo benchmarks

See [photo benchmarks](benchmark-results/README.md).
