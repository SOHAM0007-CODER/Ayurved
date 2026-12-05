# Swasthyam Ayurvedic Hospital

A responsive Ayurvedic hospital website and Patient, Doctor, and Admin demo in forest green, terracotta, and warm ivory. Independent stock photos are placeholders.

## Run and deploy

Node.js 20+; no dependencies or build step.

```sh
npm start
npm run check
npm test
```

Open http://127.0.0.1:4173. Vercel: Root Directory `./`, Framework Other, empty Build Command, Output Directory `dist`. Static hosts must serve `.mjs` as JavaScript.

## Three role previews

Use the visible Preview as switch. Navigation follows the selected role. All original website links remain in Patient navigation, with no duplicate booking link. Only Admin-added links may enter More when they overflow; default desktop links stay visible, and mobile uses a hamburger.

- Patient: symptom search has been removed. Automatic photo slides, a doctor-first main hero with portrait, introduction and pausable achievements marquee, followed by the wellness slideshow, Ayurveda education, existing treatments/editorial sections, gallery, sample Google-style review cards, sample Pune address/map. No invented qualifications or achievements; Admin can add approved details later.
- Booking: current-week Monday–Sunday slots in India time, in-clinic only (sample ₹500, pay at clinic). Video consultation is shown as *coming soon* and rejected by validation until online advance payment exists. Mobile input normalises spaces/country code and validates a 10-digit Indian number. Unicode patient names, **optional** age (0–120) and gender (blank by default), first visit/follow-up, email, city, a free-text description of the problem (no disease/symptom dropdown), duration, medical history/current medicines, allergies, and consent. Email is required for email OTP or video. SMS/WhatsApp/email selectors are demonstrations, not connected providers. Demo OTP is displayed and expires after five minutes; five failed attempts require a new code. Printable designer receipt shows payment and delivery states accurately. No real charge or video room exists.
- Patient login: **My appointments** (menu, footer-style quick help or FAQ) takes the booking phone number plus a demo OTP and lists that number's appointments with receipt/print and typed-keyword cancel.
- Quick help: a small, closable, non-LLM FAQ launcher jumps to page sections from pre-written questions. It is patient-view only and can be switched off under Site controls.
- Doctor: search patient **name and/or phone number**; "bhavesh 98" matches the name AND a phone containing 98, and every term is a substring (LIKE-style) match. Includes partial numbers and formatted +91 numbers. **Book follow-up in 7/15/30/60 days** opens the staff booking desk pre-filled for that patient on the target date (staff may book up to 120 days ahead; patients stay on the current week); follow-ups queue a reminder preview due two days before the visit. Multiple family members may share a phone. Patient IDs are hidden from the UI; internal keys remain to preserve visits and prescriptions. Multiple visit tickets show the richer intake. Doctor can register an appointment without patient OTP after reviewing details/consent; a notification preview is queued. Appointment cancellations also queue previews. Doctor leave blocks new slots, previews existing affected visits and queues leave notices without silently cancelling visits. Removing leave requires a keyword and enters the Admin deletion log.
- Letterpad: type, draw, erase ink, or use Ruler on the same sheet. Explicitly save to a selected patient; their Prescriptions button opens all saved versions with Print. Unsaved drafts reset when reopened. Saved sheets snapshot phone and doctor details. Old patient-linked notes migrate to saved sheets. Drawing updates incrementally.
- Site photos: Doctor/Admin can upload JPEG/PNG/WebP up to 20 MB. An object-URL preview decodes asynchronously on selection. A dedicated module worker resizes to a maximum 1280 px edge and encodes WebP at 0.75 quality, reducing dimensions further if needed to stay within 300,000 bytes. Browsers without Worker/OffscreenCanvas support use a main-thread compatibility path. Progress and IndexedDB blob storage remain browser-local; gallery images load lazily and doctor portraits can be selected.
- Doctor and Admin now have the same permissions. Admin: all Doctor tools plus every section/navigation/card visibility control (including the new introduction and education), content cards/navigation/review samples, editable doctor profile/achievements, hospital/address details and the deletion log (each entry shows a *retain until* date: 4 years for OPD visits, 7 years otherwise; early permanent deletion warns, and the log can be exported). **Exports & logs** offers CSV/JSON datasets, purpose, required per-export opt-in, and a separate clinical-fields opt-in. Default exports exclude clinical fields. CSV cells neutralise spreadsheet formula prefixes. The activity trail records export scope/count/consent/purpose and other operations. The Google reviews area is a horizontal slider with arrows; Admin can store the clinic's Google reviews link in hospital details. **Review replies** saves drafts against sample reviews; Publish to Google is disabled until integration is connected.

Every cancellation, removal, letterpad clear, and permanent-delete requires typing the exact word `delete`. Closing an unfinished booking with the cross, Escape, or backdrop dismisses it directly. Actual appointment cancellation and deletions still require typed confirmation. Normal navigation and closing read-only previews do not remove data.

## Demo boundaries

No passwords, backend, real RBAC, database, SMS, payments, or Google Reviews API are connected. Role restrictions are a front-end preview and cannot protect real medical records. Use fictional information only. OTP is displayed, not sent. Fees are illustrative; receipts are not payment confirmations or valid prescriptions.

Bookings, records, notes/pen strokes, site edits, message previews and logs persist in this browser's localStorage (`swasthyam-demo-v2`). Uploaded photo blobs use IndexedDB (`swasthyam-photos`). They do not sync across devices or update GitHub/deployed source. Fresh browsers start with sample patients. Clear site data to reset the demo. Storage failures show a notice that changes are limited to the tab. Logs are a demo activity trail, not a tamper-resistant server audit.

Review cards are marked as samples, not real Google testimonials. Doctor identity/credentials/portrait and sample address need approved details. The sample map points to Koregaon Park, Pune.

## Source

- `dist/index.html`, `styles.css`, `app.js`: public site and original editorial interactions.
- `dist/demo.js`, `demo-core.mjs`, `dashboard.css`: role workspaces, booking, persistence, content controls, print layouts and calendar/deletion logic.
- `dist/clinic-core.mjs`, `photo-store.mjs`, `clinic.css`: intake validation, phone lookup, availability/leave, appointment/notification previews, exports, image compression/storage and clinic UI.
- `tests/demo-core.test.mjs`: India-week rollover, slot availability, permissions, removal/restoration and escaping.
- `download-assets.py`: original asset sources. Stock photos/fonts are served locally; sample map loads Google Maps.

The ignored `aranya-ayurveda/` directory is the separate Sites publishing checkout. GitHub repository root is the source used for Vercel.

The unused legacy symptom matcher is no longer imported or exposed by the website. Patient lookup, booking and demo actions run locally without network/model requests. The compact Doctor view retains a distinct staff background and Welcome, Doctor heading. Literal zero latency is not promised.

## Phase 2 (backend, not built)

Needed once a server exists; the demo above only previews these behaviours.

- Node API and PostgreSQL: patients, appointments, leaves, followups, notifications, deletion_log (`retain_until`) and audit tables.
- Search: `ILIKE '%q%'` on name and phone with trigram indexes.
- Booking concurrency: unique index on (date, time) where status <> 'cancelled' with insert-or-conflict, so a second user gets an immediate "slot just taken" without refreshing.
- Sessions: server-side sessions, `HttpOnly; Secure; SameSite=Strict` cookies bound to the session and rotated on login, so a copied cookie cannot hijack a session.
- OTP providers: SMS, WhatsApp and email adapters with fallback (WhatsApp alone fails when offline or travelling).
- Reminders: a scheduled job that sends the queued follow-up reminders.
- Google Business Profile OAuth for review replies.
- Video consultations: Razorpay advance payment with verified webhooks, then afternoon video slots of 10/15/20 minutes.

## Connections still needed for production

The user confirmed that no provider accounts or doctor details are available yet. Do not add secret keys to this static client or represent demo actions as sent/paid/published. Production needs authenticated server-side roles, a shared database and durable uploads, clinic-approved cancellation/refund rules and fees, provider credentials/templates/consent handling for OTP and appointment notices, verified payment webhooks, secure video sessions, and approved doctor identity/credentials/photo.

Google replies require the clinic's verified Business Profile, API access and server-side OAuth. The current composer only saves a local draft; see [Google's review API workflow](https://developers.google.com/my-business/content/review-data).

Reference for structure: [Amrut Ayurved](https://www.amrutayurved.com/), without copying its photos or treatment outcome claims. Original educational copy links to [AYUSH fundamental principles](https://ayush.delhi.gov.in/ayush/fundamental-principles) and the [NCCIH evidence overview](https://www.nccih.nih.gov/health/ayurvedic-medicine-in-depth).
