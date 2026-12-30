# SRIT — CO–PO Attainment & WK Correlation Studio (Multi-User NBA 2024 UG Tier-I System)

Extended full-stack, multi-user, program-level, batch-wise NBA attainment platform for **Srinivasa Ramanujan Institute of Technology (SRIT — `@srit.ac.in`)**, strictly preserving every single-course feature and UI design of the original **CO–PO Attainment & WK Correlation Studio** while adding **NBA 2024 UG Tier-I SAR Criterion 3 (Tables 3.8.1, 3.8.2, 3.8.3)** and **Criterion 8 (Continuous Improvement)**.

---

## Features Added & Preserved

### Preserved Single-Course Studio (Tabs 1–6)
- All existing Course Metadata, Rubrics, Department Presets (`Other` + AI PSO→WK), COs & WK–PO Mapping (`AI Map COs → WKs`), CIE/CAA/SEE question-wise uploads, Indirect CES Survey, 4 editable SVG charts, Save/Import JSON, 8-sheet `.xlsx` export, `.docx` (Complete & 2-Page), and Print/PDF exports.
- **New on Tab 5 (`CO & PO Attainment`)**: **Submit to Program Database** button with mandatory consent checkbox. Never stores student names, roll numbers, or raw marks—only overall CO, PO1–PO11, PSO results, settings snapshot, and consent audit metadata.

### New Multi-User & Program-Level Modules
1. **Authentication & Domain Security (`@srit.ac.in` Only)**:
   - Email + password sign-up and login restricted strictly to `@srit.ac.in` on UI, server API, and Postgres `CHECK` constraint.
   - Email verification required before first login.
   - Forgot password with 15-minute single-use OTP/link, generic non-enumerating response, and rate limiting.
   - Salted PBKDF2-HMAC-SHA256 (local server) / bcryptjs (Next.js) password hashing.
   - Seeded Admin (`vijayabhaskarm.cse@srit.ac.in`) initialized from `ADMIN_SEED_PASSWORD` env var with forced password change on first login.
2. **Role Hierarchy (`Admin > HOD/Coordinator > Faculty`)**:
   - Server & RLS enforced permissions.
   - **Batch Status Board** (`Submitted` / `Pending` / `Locked`, HOD reminders, batch lock/unlock, version history).
3. **Program Attainment (Criterion 3 — Tables 3.8.1, 3.8.2, 3.8.3)**:
   - Simple vs. credit-weighted averaging (blank cells excluded, never zero).
   - Inline editing with mandatory override reason + audit log, cell notes, add/remove rows & columns, cell drill-down, survey entry + CSV import.
   - Exports to **Excel (`.xlsx` with live Excel formulas)**, **DOCX**, and **Print/PDF**.
4. **Criterion 8 — Continuous Improvement (`8.1.1`, `8.1.2`, `8.2`, `8.3.1`, `8.4.1`)**:
   - Auto-lists COs below target (`8.1.1`) and PO/PSOs flagged (`Gap > 0`) in Table 3.8.3 (`8.1.2`).
   - Editable tables, rich-text auto-drafted narratives, built-in **API Calculator** (`8.4.1`), and `.xlsx` / `.docx` / PDF exports.
5. **Formulas Panel & Tooltips**:
   - Interactive **Formulas** drawer and `?` tooltips next to computed cells.

---

## Quick Start (Local Zero-Dependency Server on Windows)

No external Node.js or Python installation is required to run locally:

1. Copy `.env.example` to `.env` and set your secrets (at minimum `ADMIN_SEED_PASSWORD` and `SESSION_SECRET`; optionally `SMTP_*` or `ALLOW_DEV_OUTBOX=true` for local email testing):
   ```powershell
   Copy-Item .env.example .env
   ```
2. Compile (if modified) and run the local server:
   ```powershell
   C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /target:exe /out:server\srit-nba-server.exe /reference:System.Web.Extensions.dll server\Program.cs
   .\server\srit-nba-server.exe
   ```
3. Open `http://localhost:3847` in Chrome or Edge.
4. Run formula verification tests by opening `http://localhost:3847/tests/formula-tests.html`.

---

## Deploying to Vercel + Supabase (Postgres with RLS)

1. **Create a Supabase Project**:
   - Run [supabase/migrations/001_schema_rls.sql](file:///C:/Users/admin/.gemini/antigravity/scratch/co-po-attainment-app/supabase/migrations/001_schema_rls.sql) in the Supabase SQL Editor to create all tables, `@srit.ac.in` constraints, and Row-Level Security (RLS) policies.
2. **Configure Environment Variables** in Vercel / `.env`:
   - `ADMIN_SEED_PASSWORD` — Initial password for `vijayabhaskarm.cse@srit.ac.in` (forced change on first login)
   - `SESSION_SECRET` — 32+ char random secret
   - `NEXT_PUBLIC_SUPABASE_URL` — Supabase project URL
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase anon public key
   - `SUPABASE_SERVICE_ROLE_KEY` — Supabase service role key (server-side only)
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` — Institutional SMTP settings for verification, 15-min password reset, and HOD reminders
3. **Deploy on Vercel**:
   - Run `npm install` and `npm test:formulas` (`node tests/run-formula-tests.js`), then `vercel deploy` using the included `vercel.json` and `package.json`.

---

## Files Added / Changed

- **Added**:
  - `server/Program.cs` & `server/srit-nba-server.exe` — Auth, RBAC, rate-limiting, email/outbox, batch/submission/program/Criterion 8 APIs & static server
  - `program-engine.js` — Pure calculation engine for Criterion 3 (`3.8.1`–`3.8.3`) and Criterion 8.4 API
  - `portal.js` — Multi-user Auth UI, Tab 5 Consent Submission modal, Batch Status Board, Program Attainment tables & live-formula `.xlsx`/`.docx` exports, Criterion 8 module, Settings, User Management & Audit Log
  - `supabase/migrations/001_schema_rls.sql` — Full Postgres schema + RLS policies
  - `tests/formula-tests.html` & `tests/run-formula-tests.js` — Hand-calculated NBA formula verification tests
  - `.env.example`, `vercel.json`, `package.json`, `next.config.mjs`, `src/lib/supabase.ts`, `USER_GUIDE.md`
- **Modified**:
  - `index.html` — Added User Strip, Module Navigation, Auth Gate, Formulas Drawer, and script hooks while preserving Tabs 1–6
  - `styles.css` — Added portal, auth, override highlight, rich-text editor, and module print rules
  - `app.js` — Added **Submit to Program Database** button on Tab 5 and PII-free `window.COPO_STUDIO_API`
