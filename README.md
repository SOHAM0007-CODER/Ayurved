<div align="center">

<img src="./banner.png" alt="Swasthyam Ayurved — Digital Ayurvedic Apothecary & Clinic Platform" width="100%" />

<p><em>Rooted in tradition. Designed for modern care.</em></p>

<p>
  An interactive Ayurvedic hospital website and browser-local clinic management prototype<br />
  crafted in forest green, terracotta, and warm ivory — uniting patient education,<br />
  appointment scheduling, and clinical workflows in a zero-dependency web application.
</p>

<p>
  <img src="https://img.shields.io/badge/HTML5-193D2B?style=for-the-badge&logo=html5&logoColor=F7F3E8" alt="HTML5" />
  <img src="https://img.shields.io/badge/CSS3-35654D?style=for-the-badge&logo=css3&logoColor=F7F3E8" alt="CSS3" />
  <img src="https://img.shields.io/badge/JavaScript-ES_Modules-35654D?style=for-the-badge&labelColor=193D2B&logo=javascript&logoColor=F7F3E8" alt="JavaScript ES Modules" />
  <img src="https://img.shields.io/badge/Node.js-20%2B-63856B?style=for-the-badge&labelColor=193D2B&logo=nodedotjs&logoColor=F7F3E8" alt="Node.js 20+" />
</p>

<p>
  <img src="https://img.shields.io/badge/Storage-IndexedDB-35654D?style=for-the-badge&labelColor=193D2B" alt="IndexedDB" />
  <img src="https://img.shields.io/badge/State-LocalStorage-35654D?style=for-the-badge&labelColor=193D2B" alt="LocalStorage" />
  <img src="https://img.shields.io/badge/Media-Web_Workers-63856B?style=for-the-badge&labelColor=35654D" alt="Web Workers" />
  <img src="https://img.shields.io/badge/Dependencies-Zero-63856B?style=for-the-badge&labelColor=35654D" alt="Zero Dependencies" />
  <img src="https://img.shields.io/badge/Deploy-Vercel-193D2B?style=for-the-badge&labelColor=35654D&logo=vercel&logoColor=F7F3E8" alt="Vercel" />
</p>

<p>
  <a href="#1-overview">Overview</a> &nbsp;·&nbsp;
  <a href="#4-patient-doctor--admin-workspaces">Workspaces</a> &nbsp;·&nbsp;
  <a href="#5-system-architecture">Architecture</a> &nbsp;·&nbsp;
  <a href="#8-getting-started">Getting Started</a> &nbsp;·&nbsp;
  <a href="#9-demo-limitations">Demo Boundaries</a>
</p>

</div>

<p align="center">❦</p>

## 1. Overview

The repository also includes an optional Supabase trial backend. When configured, the local server connects the existing booking and clinic interfaces to authenticated database operations. See [the backend setup and API guide](backend/README.md) for the connection, current scope and pending verification. The browser-local demonstration described below is still available when the backend is unconfigured.

**Swasthyam Ayurved** is a responsive Ayurvedic clinic website and interactive front-end clinic workspace prototype. Designed around an editorial apothecary aesthetic, it pairs a calm, patient-facing hospital showcase with role-based previews for **Patient**, **Doctor**, and **Admin** operations — all running directly in the browser without external npm packages, bundlers, or a backend server.

> [!NOTE]
> **Demonstration Prototype:** Authentication, OTP verification, SMS/WhatsApp/email notices, payments, video rooms, and Google Reviews publishing are browser-local simulations only. All clinical data, bookings, and uploads remain inside your browser and are intended strictly for demonstration with fictional records.

---

## 2. Technology Stack

Built on standard web platform APIs and native Node.js 20+ tooling with zero runtime or build dependencies.

| Layer | Technology | Implementation in Repository |
| :--- | :--- | :--- |
| **Markup & Layout** | HTML5 | Semantic editorial site, accessible dialogs, and role-switched workspace shell in `dist/index.html` |
| **Design System** | CSS3 | Layered public, dashboard, and clinic stylesheets (`dist/styles.css`, `dist/dashboard.css`, `dist/clinic.css`) with local `DM Sans` and `DM Serif Display` typography |
| **Application Logic** | Vanilla JavaScript (`.js`, `.mjs`) | Native ES modules separating pure domain logic (`*-core.mjs`) from DOM controllers (`dist/app.js`, `dist/demo.js`) |
| **Structured State** | `localStorage` | JSON persistence (`swasthyam-demo-v2`) for appointments, patient intake, letterpad prescriptions, leave schedules, notification previews, and logs |
| **Binary Media Storage** | `IndexedDB` | Object store (`swasthyam-photos`) persisting compressed WebP image blobs without bloating `localStorage` |
| **Off-Thread Imaging** | Web Workers & `OffscreenCanvas` | Dedicated module worker (`dist/photo-worker.mjs`) resizing uploads to WebP with a main-thread compatibility fallback |
| **Runtime & Testing** | Node.js 20+ | Lightweight static HTTP server (`server.mjs`), syntax verification (`node --check`), and built-in test runner (`node --test`) |
| **Hosting** | Vercel / Static Hosts | Zero-build static output from `dist/` (requires `.mjs` served as JavaScript) |

---

## 3. The Swasthyam Experience

The public Patient experience presents an unhurried, doctor-first introduction to Ayurvedic care:

- **Doctor-First Hero & Achievements** — Opens with the practitioner's portrait placeholder, credentials slot, personal care introduction, and a pausable achievements marquee (avoiding invented qualifications until clinic-approved details are added).
- **Wellness Slideshow & Care Values** — Automatic photo slides, core values strip, and curated imagery served locally from `dist/assets/`.
- **Treatments & Editorial Journal** — Category-filtered offerings (*Panchakarma*, *Abhyanga & oil therapies*, *Yoga & mindful living*, *Ayurvedic consultation*, *Nutrition & lifestyle*, *Shirodhara & relaxation*) alongside mindful living articles and interactive detail dialogs.
- **Ayurveda Education** — Traditional concepts including *Prakriti*, *Vata / Pitta / Kapha* (doshas), *Agni*, and *Ama* framed as educational context rather than automated diagnosis, linking to [AYUSH Fundamental Principles](https://ayush.delhi.gov.in/ayush/fundamental-principles) and the [NCCIH Evidence Overview](https://www.nccih.nih.gov/health/ayurvedic-medicine-in-depth).
- **Quick Help Launcher** — A lightweight, closable, non-LLM FAQ assistant in Patient view that jumps visitors directly to relevant sections from pre-written questions (toggleable via Site Controls).
- **Reviews, Gallery & Location** — Lazy-loaded photo gallery, horizontal sample Google-style review slider, and a sample Koregaon Park, Pune address with an embedded map.

> **Navigation Behaviour:** Patient navigation preserves all default website links without duplicating the booking CTA. Only Admin-added custom links overflow into a **More** menu when desktop space fills; mobile viewports use a responsive drawer.

---

## 4. Patient, Doctor & Admin Workspaces

A persistent top toolbar (**Preview as**) switches between three role views. In the current prototype, **Doctor** and **Admin** share the same underlying action permissions (`can()` in `dist/demo-core.mjs`), while **Admin** surfaces the full administrative workspace heading.

| Capability | Patient | Doctor | Admin |
| :--- | :--- | :--- | :--- |
| **Public Site & Education** | Full editorial site, treatments, Ayurveda education, gallery, sample reviews, and Quick Help FAQ | Returns to Patient view via **Website** navigation link | Returns to Patient view via **Website** navigation link |
| **Appointment Booking** | Current-week Monday–Sunday IST slots; in-clinic (sample ₹500, pay at clinic); demo OTP verification | Staff booking desk up to **120 days** ahead without patient OTP; **7 / 15 / 30 / 60-day** follow-ups | Staff booking desk up to **120 days** ahead without patient OTP; **7 / 15 / 30 / 60-day** follow-ups |
| **My Appointments** | Phone + demo OTP lookup, printable designer receipt, and typed-keyword (`delete`) cancellation | Full **Appointments** desk across all patients with leave-conflict warnings and cancellations | Full **Appointments** desk across all patients with leave-conflict warnings and cancellations |
| **Patient Records & Search** | Restricted — cannot access clinic records | `LIKE`-style search across name and partial/`+91` phone numbers; shared family phones; full intake & visit tickets | `LIKE`-style search across name and partial/`+91` phone numbers; shared family phones; full intake & visit tickets |
| **Digital Letterpad** | Restricted | Type, draw, rule, and erase ink; save immutable versioned prescription snapshots with Print | Type, draw, rule, and erase ink; save immutable versioned prescription snapshots with Print |
| **Doctor Leave & Notices** | Receives leave/confirmation previews only within booking/demo state | Schedule leave ranges, preview affected visits, and review queued SMS/WhatsApp/email previews | Schedule leave ranges, preview affected visits, and review queued SMS/WhatsApp/email previews |
| **Site Photos & Doctor Profile** | Views lazy-loaded gallery and portrait | Upload JPEG/PNG/WebP (up to 20 MB), manage gallery, and edit doctor profile/achievements | Upload JPEG/PNG/WebP (up to 20 MB), manage gallery, and edit doctor profile/achievements |
| **Content Studio & Visibility** | Restricted | Section/card/nav visibility toggles, custom cards & nav links, hospital details, sample review replies | Full **Content Studio** access, visibility controls, hospital identity/address, and sample review replies |
| **Deletion Log & Exports** | Restricted | Restore soft-deleted items, 4–7 year retention tracking, and consent-gated CSV/JSON exports | Restore soft-deleted items, 4–7 year retention tracking, and consent-gated CSV/JSON exports |

---

<p align="center">❦</p>

## 5. System Architecture

The application keeps pure domain rules, image-processing workers, and browser persistence cleanly decoupled from DOM rendering so core workflows remain verifiable with `node --test`.

```mermaid
flowchart LR
    subgraph UI["Presentation & Role Shell"]
        PUB["Public Site\nindex.html · app.js · styles.css"]
        WS["Workspace & Booking UI\ndemo.js · dashboard.css · clinic.css"]
    end

    subgraph CORE["Domain Modules (Pure ES Modules)"]
        DC["demo-core.mjs\nIndia Week · Slots · Permissions · Soft Delete"]
        CC["clinic-core.mjs\nValidation · Search · Leave · Exports · Migration"]
        LC["letterpad-core.mjs\nCanvas Strokes · Eraser · Prescription Snapshots"]
    end

    subgraph MEDIA["Async Photo Pipeline"]
        PS["photo-store.mjs\nQueue & Fallback Router"]
        PW["photo-worker.mjs\nModule Web Worker"]
        PC["photo-compression.mjs\nOffscreenCanvas WebP"]
    end

    subgraph STORE["Browser-Local Persistence"]
        LS[("localStorage\nswasthyam-demo-v2")]
        IDB[("IndexedDB\nswasthyam-photos")]
    end

    PUB --> WS
    WS --> DC
    WS --> CC
    WS --> LC
    WS --> PS
    PS -->|"Worker + OffscreenCanvas"| PW
    PW --> PC
    PS -.->|"Main-Thread Fallback"| PC
    PC -->|"WebP <= 300 KB"| IDB
    DC --> LS
    CC --> LS
    LC --> LS

    classDef forest fill:#193D2B,stroke:#A4B89C,stroke-width:1.5px,color:#F7F3E8
    classDef botanical fill:#35654D,stroke:#A4B89C,stroke-width:1.5px,color:#F7F3E8
    classDef sage fill:#63856B,stroke:#193D2B,stroke-width:1.5px,color:#F7F3E8
    classDef ivory fill:#F7F3E8,stroke:#35654D,stroke-width:1.5px,color:#193D2B

    class PUB,WS forest
    class DC,CC,LC botanical
    class PS,PW,PC sage
    class LS,IDB ivory
```

### Architectural Notes

- **Time Zone Discipline:** Calendar grids (`currentWeek`) and slot checks operate in India Standard Time (`Asia/Kolkata`), spanning Monday–Sunday across month and year boundaries.
- **Data Migration & Legacy Cleanup:** `migrateClinicState()` upgrades existing `localStorage` payloads safely (initialising `leaves`, `notifications`, `audit`, `retainUntil` dates, and navigation ordering). The legacy `dist/symptoms.mjs` matcher is no longer imported or exposed by the site.
- **XSS Hardening:** User-supplied text is escaped via `escapeHTML()` before insertion into template markup.

---

## 6. Core Features

### Patient Booking & Verification Flow

- **Slot & Mode Rules:** Patients book current-week Monday–Sunday slots (`09:00`–`17:00` IST) for **in-clinic consultations** (sample ₹500, pay at clinic). Video consultations are marked *coming soon* and rejected by `validateDetails()` until online advance payment is implemented.
- **Intake Validation:** Mobile input strips whitespace, leading `0`, and `+91` to validate 10-digit Indian numbers (`6–9`). Supports Unicode names (2–80 chars), optional age (`0–120`), optional gender (blank by default), first visit vs. follow-up, optional email (required for email OTP or video), city, free-text problem description (3–1500 chars — no symptom dropdown), duration, medical history/current medicines, allergies, and consent.
- **Demo OTP & Receipts:** Selecting SMS, WhatsApp, or email displays a 6-digit demo OTP directly in the dialog (valid for **5 minutes**; **5 failed attempts** require a fresh code). Completed bookings generate a printable designer receipt showing accurate payment and delivery states.

### Clinical Records, Follow-Ups & Leave

- **Multi-Term Patient Lookup:** Searching `"bhavesh 98"` matches patients whose name includes `bhavesh` **and** whose normalised phone contains `98`. Multiple family members can share one mobile number; internal IDs (`SWA-*`, `VIS-*`) are hidden from the UI while preserving visit histories and prescriptions.
- **Follow-Ups & Notifications:** Staff can book up to 120 days ahead or trigger **7 / 15 / 30 / 60-day** follow-ups pre-filled for the selected patient. Follow-ups automatically queue a reminder preview due **2 days** before the appointment date (when > 2 days away).
- **Doctor Leave:** Blocks new slots across selected dates, flags affected confirmed appointments, and queues `doctor-leave` notification previews without silently cancelling visits.

### Digital Letterpad & Prescriptions

- **Hybrid Sheet:** Doctors can type structured notes, draw freehand, draw straight lines with **Ruler**, and erase ink (`destination-out` compositing) with incremental stroke updates.
- **Immutable Snapshots:** Explicitly saving binds an immutable snapshot (capturing patient phone, doctor name/credentials, hospital, and timestamp) to the patient's **Prescriptions** archive for printing. Unsaved drafts reset when reopened, and legacy notes migrate automatically.

### Asynchronous Photo Pipeline

- **Worker-Backed Compression:** Doctor/Admin photo uploads accept JPEG, PNG, or WebP files up to **20 MB**. Upon selection, an object-URL preview decodes asynchronously while `photo-worker.mjs` resizes images to a maximum **1280 px** edge and encodes **WebP** at **0.75** quality, iteratively reducing dimensions if necessary to stay within **300,000 bytes**.
- **Fallback & Storage:** Browsers lacking `Worker` or `OffscreenCanvas` fall back cleanly to the main-thread canvas path. Blobs are stored in `IndexedDB` (`swasthyam-photos`) and loaded lazily in the gallery or selected as the doctor portrait.

### Governance, Deletion Log & Safe Exports

- **Typed Destructive Confirmation:** Cancelling appointments, removing content/patients/leave, clearing the letterpad, or permanently purging records requires typing the exact word `delete`. Dismissing an unfinished booking with `×`, `Escape`, or the backdrop closes safely without deleting data.
- **Retention-Aware Deletion Log:** Soft-deleted items record actor, IST timestamp, and `retainUntil` dates (**4 years** for OPD appointments; **7 years** for patients and other entries), warning before early permanent deletion and allowing restoration.
- **Consent-Gated Exports:** Exports (`patients`, `appointments`, `logs`, `deletion-log`) in **CSV** or **JSON** require an explicit purpose, per-export confirmation, and a separate opt-in to include clinical fields (excluded by default). CSV output prepends a UTF-8 BOM and neutralises spreadsheet formula prefixes (`=`, `+`, `@`, `-`, `\t`, `\r`).

---

<p align="center">❦</p>

## 7. Project Structure

```text
Ayurved/
├── banner.png                      # Editorial apothecary README banner
├── package.json                    # Project manifest and Node 20+ scripts (zero dependencies)
├── server.mjs                      # Local static HTTP server (127.0.0.1:4173)
├── download-assets.py              # Script documenting original stock photo & Google Font sources
├── dist/                           # Static deployment root
│   ├── index.html                  # Public website + hidden workspace & modal shells
│   ├── styles.css                  # Public editorial stylesheet
│   ├── dashboard.css               # Staff dashboard & print styles
│   ├── clinic.css                  # Booking, intake, letterpad & clinic UI styles
│   ├── app.js                      # Public interactions (treatments, articles, nav menu)
│   ├── demo.js                     # Role switcher, workspace controller & persistence wiring
│   ├── demo-core.mjs               # IST calendar, slot rules, permissions & soft-delete engine
│   ├── clinic-core.mjs             # Validation, search, leave, follow-ups, exports & migration
│   ├── letterpad-core.mjs          # Canvas stroke painting, eraser & prescription snapshots
│   ├── photo-store.mjs             # IndexedDB wrapper & Web Worker orchestrator
│   ├── photo-worker.mjs            # Dedicated module worker for image preparation
│   ├── photo-compression.mjs       # OffscreenCanvas / fallback WebP resizer & validator
│   ├── symptoms.mjs                # Legacy symptom matcher (unreferenced by the site)
│   └── assets/                     # Locally served stock photos, favicon SVG & DM Sans/Serif fonts
└── tests/
    ├── demo-core.test.mjs          # IST week rollover, slots, permissions, delete/restore & escaping
    ├── clinic-core.test.mjs        # Phone search, validation, leave, follow-ups, exports & migration
    ├── search-prescriptions.test.mjs # Legacy symptom matcher & letterpad snapshot/eraser tests
    ├── photo-upload-browser.cjs    # Optional Playwright + Sharp browser verification script
    └── upload-benchmark.cjs        # Optional Playwright + Sharp compression benchmark script
```

---

## 8. Getting Started

### Prerequisites

- **Node.js 20+** (no `npm install` packages required; zero external dependencies)

### Run Locally

```sh
# Start the local HTTP server on http://127.0.0.1:4173
npm start

# Run syntax checks across all dist JS/MJS modules
npm run check

# Run the unit test suite (17 tests)
npm test
```

> [!TIP]
> The server listens on `127.0.0.1:4173` by default (override via the `PORT` environment variable). Clear your browser's site data for `127.0.0.1:4173` at any time to reset `localStorage` and `IndexedDB` back to the initial sample clinic state.

### Deploying to Vercel

Configure Vercel with the repository root as source:

| Setting | Value |
| :--- | :--- |
| **Root Directory** | `./` |
| **Framework Preset** | `Other` |
| **Build Command** | *(Leave empty)* |
| **Output Directory** | `dist` |

> **Static Host Requirement:** Ensure your static host serves `.mjs` files with a JavaScript MIME type (`text/javascript`). Note that `/aranya-ayurveda/` and `DOCTOR_MEETING_NOTES/` are git-ignored local folders; the repository root is the source used for deployment.

---

## 9. Demo Limitations

This repository is a **static front-end demonstration** and must not be used to store or process real patient health information:

- **No Server-Side Security or RBAC:** Role switching (`Patient` / `Doctor` / `Admin`) is a client-side UI preview with no passwords, sessions, or access enforcement.
- **Browser-Local Persistence Only:** Bookings, patient records, letterpad strokes, site edits, queued message previews, and activity trails live solely in `localStorage` (`swasthyam-demo-v2`) and `IndexedDB` (`swasthyam-photos`). Changes do not sync across devices or modify deployed source files. Storage quota errors fall back to in-tab state with a user warning.
- **Simulated Communications & Payments:** OTPs are displayed directly in the modal rather than sent via SMS, WhatsApp, or email. Consultation fees (₹500) are illustrative; generated receipts are not payment confirmations or legally valid prescriptions.
- **Placeholder Content:** Stock photographs, sample Pune clinic address/map (`Koregaon Park, Pune`), doctor placeholder profile, and Google-style review cards are samples awaiting clinic-approved details. *Publish to Google* remains disabled.

---

## 10. Production Roadmap

Moving from browser-local prototype to a production clinical platform requires backend infrastructure and verified third-party integrations (never place secret keys in this static client):

- **Backend API & PostgreSQL Database:** Server-owned tables for `patients`, `appointments`, `leaves`, `followups`, `notifications`, `deletion_log` (enforcing `retain_until`), and tamper-resistant server-side `audit` logs.
- **Indexed Search & Concurrency Control:** PostgreSQL `ILIKE '%q%'` search backed by trigram indexes on patient name and phone, plus a unique partial index on `(date, time) WHERE status <> 'cancelled'` using insert-or-conflict so simultaneous bookings immediately return *"slot just taken"*.
- **Hardened Session Authentication:** Server-side sessions using `HttpOnly; Secure; SameSite=Strict` cookies rotated on login, enforcing genuine Doctor, Admin, and Patient authorisation.
- **OTP & Reminder Providers:** Production SMS, WhatsApp, and email adapters with multi-channel fallback and consent tracking, alongside a scheduled worker to dispatch queued follow-up reminders.
- **Payments & Video Consultations:** Razorpay advance payment integration with verified server webhooks to unlock afternoon video slots (`10 / 15 / 20` minutes) and authenticated video sessions.
- **Durable Media & Google Reviews OAuth:** Cloud object storage for clinic/doctor uploads, approved clinic cancellation/refund rules and doctor credentials, and server-side OAuth for verified Google Business Profile replies (see [Google's Review API workflow](https://developers.google.com/my-business/content/review-data)).

---

<p align="center">
  <sub>Structural layout inspired by <a href="https://www.amrutayurved.com/">Amrut Ayurved</a> (without copying photos or outcome claims). Educational references: <a href="https://ayush.delhi.gov.in/ayush/fundamental-principles">AYUSH Fundamental Principles</a> · <a href="https://www.nccih.nih.gov/health/ayurvedic-medicine-in-depth">NCCIH Ayurvedic Medicine Overview</a>.</sub>
</p>
