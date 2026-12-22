# Swasthyam Ayurved — Backend, Database & Cost Preparation Notes

> **Status:** Planning / Pre-Implementation (as of 15 December 2026)<br>
> **Current Codebase State:** Pure static front-end prototype (`dist/` served by `server.mjs`) using `localStorage` (`swasthyam-demo-v2`) and `IndexedDB` (`swasthyam-photos`). No backend or database service is wired yet.<br>
> **Client Budget Ceiling:** Strictly **under ₹30,000** for Year 1 (all-inclusive).

---

## 1. Why the Original Quotation Crossed ₹30,000

The earlier draft in `clinic-quotation.html` (~₹40,000+ before tax / ~₹45,000–₹49,500 incl. 18% GST) exceeded the client's ₹30,000 budget primarily due to two recurring costs:

1. **Supabase Pro ($25/month):** Costs **₹27,000–₹31,860/year** (at ₹90/USD, before/after 18% GST & card FX markup) before adding a domain, DLT, SMS, or WhatsApp.
2. **MSG91 WhatsApp Platform Wrapper (₹500/month):** Adds **₹5,900/year** (incl. GST for 10 paid months) on top of Meta's per-message charges.

Replacing those two removes **~₹33,000/year** while keeping full PostgreSQL concurrency, `ILIKE` search, multi-channel OTP (WhatsApp + SMS + Email), media storage, and automated backups.

---

## 2. Recommended Under-₹30k Stack (Option 1 — Production-Grade)

**Baseline Assumptions:** 1 doctor, **500 bookings/month**, ~1.5 SMS OTPs + 2 WhatsApp confirmations/reminders per booking, ~1,000–1,500 emails/month, USD/INR ≈ **₹90**, and **₹0 development/maintenance fee**.

| Layer | Service | Why |
| :--- | :--- | :--- |
| **Static Frontend & DNS** | **Cloudflare Pages + DNS** | Free static hosting, global CDN, SSL, unlimited bandwidth. |
| **Backend API & Cron** | **Cloudflare Workers** | Handles booking API, slot checks, OTP dispatch, and scheduled 2-day follow-up reminders. |
| **PostgreSQL Database** | **Neon Postgres** (Free → Launch pay-as-you-go) | Real Postgres supporting unique partial indexes (slot lock), trigram `ILIKE` search, and 4–7 year retention logs. |
| **Media & Daily Backups** | **Cloudflare R2** | Stores doctor/clinic photos and daily encrypted `pg_dump` backups (10 GB/mo free, ₹0 egress). |
| **WhatsApp** | **Meta WhatsApp Cloud API (Direct)** | Eliminates the ₹500/mo BSP platform fee; pays Meta's INR rates directly. |
| **SMS OTP** | **MSG91** (Prepaid packs) + **TRAI DLT** | Mandatory DLT compliance + reliable Indian offline SMS fallback. |
| **Transactional Email** | **MSG91 Email (Free)** or **Zoho ZeptoMail** | Custom SMTP for OTP fallback, international/UK patients, receipts, reminders, and leave alerts. |
| **Monitoring** | **Sentry + UptimeRobot** | Free tiers for error alerting and uptime checks. |

### A. Upfront / One-Time Setup Costs
| Item | Base Cost | With 18% GST | Notes |
| :--- | ---: | ---: | :--- |
| **TRAI DLT Registration** *(mandatory for Indian SMS)* | ₹5,000 | **₹5,900** | One-time telecom operator Entity + Header (`SWAYUR`) + template registration. Allow 3–7 business days lead time. |
| **Custom Domain** (`.in` / `.com`, 1 year) | ~₹1,000 | **~₹1,200** | Paid yearly to registrar. Cloudflare DNS is ₹0. |
| **First SMS Credit Pack** (5,000 OTPs via MSG91) | ₹1,250 | **₹1,475** | Using WhatsApp/Email OTP as default and SMS as offline fallback (~200–300 SMS/mo), 1 pack lasts **1.5–2 years**. |
| **Total Upfront** | **~₹7,250** | **~₹8,575** | |

### B. Monthly & Year-1 Running Costs
| Component | Service | Monthly (incl. GST) | Year-1 Total (incl. GST) | Notes |
| :--- | :--- | ---: | ---: | :--- |
| **Static Site** | **Cloudflare Pages** | **₹0** | **₹0** | Unlimited bandwidth & SSL. |
| **Backend API & Cron** | **Cloudflare Workers** | **₹0** | **₹0** | Free tier = 100,000 req/day. *(Even Workers Paid $5/mo is only ~₹6,372/yr.)* |
| **PostgreSQL Database** | **Neon Postgres** (Free → Launch) | **₹0 – ₹375** | **₹0 – ₹4,500** | Free: 1 GB storage + 100 CU-hrs/mo. Launch: no fixed base fee; scales to zero overnight (~₹250–₹400/mo for active clinic hours). |
| **Photos & Daily Backups** | **Cloudflare R2** | **₹0** | **₹0** | 10 GB/mo free, ₹0 egress. |
| **WhatsApp (Direct)** | **Meta WhatsApp Cloud API** | **~₹136** | **~₹1,632** | ₹0 platform fee; ~1,000 utility/auth msgs/mo @ ₹0.115 + 18% GST. First 1,000 service replies/mo are free. |
| **Transactional Emails** | **MSG91 Email Free** *(or **ZeptoMail**)* | **₹0 – ₹46** | **₹0 – ₹550** | See Section 4 below. |
| **Monitoring** | **Sentry + UptimeRobot** | **₹0** | **₹0** | Free tiers. |
| **Total Year 1 (Upfront + Running)** | | | **₹10,207 – ₹15,257** | **Strictly below ₹30,000/yr** (even with Workers Paid it remains ~₹21,600). |
| **Total Year 2+ (No one-time DLT)** | | | **~₹3,000 – ₹8,000 / yr** | Domain + WhatsApp + Neon usage (+ SMS refill every ~1.5–2 yrs). |

---

## 3. Alternative: Keeping Supabase Under ₹30,000 (Option 2)

Because **Supabase Pro** alone costs **₹27,000–₹31,860/year**, staying under ₹30,000 with Supabase requires using the **Supabase Free Tier (₹0/month)**:

* **Total Year 1:** **~₹10,207** (Domain ₹1,200 + DLT ₹5,900 + 1 SMS Pack ₹1,475 + Meta WhatsApp Direct ₹1,632 + Cloudflare Pages/R2 ₹0).
* **Required Mitigations & Trade-offs:**
  1. **500 MB DB / 1 GB Storage Cap:** Store all doctor/gallery images in **Cloudflare R2 (10 GB free)** instead of Supabase Storage so Postgres only holds text records (~10–20 MB/year for 6,000 bookings).
  2. **7-Day Inactivity Pause:** Supabase Free pauses if there is zero traffic for 7 days. Schedule a free daily UptimeRobot/Worker health ping to keep it active.
  3. **No Built-in Backups on Free:** Run a free nightly GitHub Action / Worker job exporting `pg_dump` into **Cloudflare R2**.
  4. **Upgrade Path:** Upgrading to Supabase Pro later adds ₹27,000–₹31,860/year.

*(Ultra-lean option: Skipping SMS OTP / DLT at launch and using **WhatsApp OTP + Email OTP only** saves ₹7,375 in Year 1, reducing Year 1 to **~₹2,832 – ₹7,900** — only recommended if the doctor agrees to temporarily defer offline SMS fallback.)*

---

## 4. Transactional Emails ("Mails") — Detailed Plan

### Clinic Email Workflows
1. **Patient Email OTP:** Free fallback when SMS/WhatsApp fails, and **primary verification** for out-of-town / UK video consultation patients (where Indian DLT SMS does not deliver).
2. **Booking Confirmations & Printable Receipts.**
3. **Automated 2-Day Follow-Up Reminders:** Dispatched ahead of 7 / 15 / 30 / 60-day follow-up visits.
4. **Doctor Leave / Reschedule Alerts:** Notifies affected patients when dates are blocked.
5. **Staff / Admin Notifications & Audit/Export Alerts.**

**Estimated Volume (at 500 bookings/month):** ~2–3 emails per booking = **~1,000 – 1,500 emails/month**.

### Email Provider Comparison
| Provider | Pricing | Quota / Limits | Fit for This Clinic |
| :--- | :--- | :--- | :--- |
| **MSG91 Email (Free Plan)** | **₹0 / month** | **5,000 emails/month** (hard cap; no overage on free tier) | **Best ₹0 option:** Already onboarding MSG91 for SMS OTP; easily covers ~1,500 emails/mo. |
| **Zoho ZeptoMail** | **₹0 / month fixed**<br>~**₹250 incl. GST** per **10,000 credits** | First 10,000 free (trial); purchased credits expire after **6 months** | **Best paid backup:** India data centers, built strictly for OTP/transactional mail (strong Gmail inbox placement), accepts UPI/NEFT/cards with GST invoice (~₹500/year). |
| **Resend (Free Tier)** | **₹0 / month** | 3,000/month, **max 100/day** | Risky if a doctor leave event triggers >100 reschedule emails in one day; paid plan jumps to $20/mo. |
| **Gmail / Workspace SMTP** | ❌ Do not use for app OTPs | Strict anti-automation throttling | Will get rate-limited or flagged as spam for automated OTPs. |
| **Supabase Default SMTP** | ❌ Testing only | ~2–4 emails/hr limit | Unusable for production; must attach custom SMTP (MSG91 or ZeptoMail). |

> **DNS Requirement (₹0):** Configure **SPF, DKIM, and DMARC** records in Cloudflare DNS (e.g., sending from `noreply@swasthyamayurved.in`) so patient OTPs and receipts do not land in Gmail Spam.

---

## 5. Phase 2 Optional Add-Ons (Video Consultations & Reviews)

| Feature | Service | Cost | Notes |
| :--- | :--- | :--- | :--- |
| **Advance Payments** *(Video slots)* | **Razorpay** | **₹0 setup / ₹0 AMC**<br>**2% + 18% GST on fee** (~2.36% domestic; ~3% + GST international cards) | On a ₹500 consult, fee is ~₹11.80 domestic or ~₹17.70 UK/intl card. Requires verified webhook before confirming slot. |
| **Video Calls** *(10/15/20-min afternoon calendar)* | **100ms** *(or **Daily.co**)* | **10,000 participant-mins/mo free**<br>~$0.004/min/participant after | 10,000 mins covers ~250–330 calls/mo at **₹0/mo**. 100ms has Bengaluru routing; Daily.co supports HIPAA. |
| **Reply to Google Reviews** | **Google Business Profile API** | **₹0** | Free API; requires Google Cloud project + OAuth API access approval (allow 2–4 weeks). |

---

## 6. Critical Architecture & Launch Gaps to Implement

From `README.md` (Section 10), `clinic-quotation.html` (Launch Readiness Audit), and `DOCTOR_MEETING_NOTES/transcript_summ.txt`:

1. **Authentication & RBAC:** Remove client-side preview role switcher (`Patient` / `Doctor` / `Admin`) and on-screen demo OTPs; enforce server-side `HttpOnly; Secure; SameSite=Strict` session cookies and API/DB role checks.
2. **Family Shared Phone Isolation:** Separate internal patient IDs and require explicit delegated authorization so family members sharing one mobile number cannot view or cancel each other's visits/prescriptions without consent.
3. **Atomic Slot Concurrency:** Enforce a PostgreSQL unique partial index on `(date, time) WHERE status <> 'cancelled'` and commit before issuing receipts so two concurrent bookings return *"slot just taken"* without page reload.
4. **4–7 Year Retention & Backups:** Enforce `retain_until` (4 years OPD / 7 years patient & clinical records) on `deletion_log` and tamper-resistant `audit` logs; back up both Postgres and R2/Storage files to separate encrypted storage and test a full restore before launch.
5. **Consent & Legal Text:** Ensure Privacy Policy, booking consent, and telemedicine disclaimers align with India's **DPDP Act** and **Telemedicine Practice Guidelines 2020** (for Phase 2 video consults), and complete Meta Business Manager verification for WhatsApp.
