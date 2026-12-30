# SRIT NBA 2024 Attainment Studio — Role User Guide

## 1. Faculty
1. **Sign Up / Verify**: Register using your `@srit.ac.in` email. Open the verification link/token sent to your email, and wait for Admin approval.
2. **Prepare Course Attainment (Course Studio Tabs 1–5)**:
   - Configure course metadata, COs, WK–PO mappings, CIE/CAA/SEE marks, and Indirect Survey (CES).
   - Inspect attainment results and charts on **Tab 5 (CO & PO Attainment)**.
3. **Submit to Program Database**:
   - On Tab 5, click **Submit to Program Database**.
   - Select **Batch**, **Program**, **Semester**, verify Course Code/Title, tick the consent checkbox, and click **Submit**.
   - Only overall CO/PO/PSO metrics and settings snapshots are stored (never student names, roll numbers, or raw marks).
   - Resubmitting creates a new version (`v2`, `v3`, ...) while preserving history unless the batch is locked by HOD/Admin.
4. **Track Status**: Open **Batch Status & Submissions** to view your submission versions and batch lock status.

---

## 2. HOD / NBA Coordinator
1. **Review Batch Status & Send Reminders**:
   - Open **Batch Status & Submissions** to see every course in your department (`Submitted` / `Pending` / `Locked`).
   - Add curriculum courses, create new batches, click **Send Reminder** for pending courses, or **Lock Batch** when submissions are finalized.
2. **Configure Batch Rules**:
   - Open **Batch Settings & Rules** to set `CIE:SEE` weights (e.g., `0.3 : 0.7`), `Direct:Indirect` weights (`0.8 : 0.2`), CO level % cutoffs (`70/60/50`), PO targets, and `Simple` vs `Credit-Weighted` averaging.
3. **Compile Criterion 3 (Tables 3.8.1, 3.8.2, 3.8.3)**:
   - Open **Program Attainment (Crit. 3: 3.8.1–3.8.3)**.
   - Click any cell to view contributing courses/COs (**Drill-Down**) or enter an override with a mandatory reason (highlighted and logged).
   - Enter or CSV-import **Graduate Exit**, **Alumni**, and **Employer** surveys in Table 3.8.2.
   - Export to **Excel (`.xlsx` with live formulas)**, **DOCX**, or **Print / PDF**.
4. **Compile Criterion 8 (Continuous Improvement)**:
   - Open **Criterion 8 — Continuous Improvement**.
   - Review auto-populated **8.1.1** (COs below target) and **8.1.2** (POs flagged `Gap > 0` in Table 3.8.3), update **8.2 Academic Audits**, **8.3.1 Faculty Metrics**, and **8.4.1 API Calculator**, edit the rich-text narratives, and export to `.xlsx`, `.docx`, or PDF.

---

## 3. Admin
1. **First Login**: Sign in as `vijayabhaskarm.cse@srit.ac.in` using `ADMIN_SEED_PASSWORD` and complete the mandatory password change.
2. **User Management**:
   - Open **User Management & Audit Log**.
   - Review new sign-ups, set **Role** (`Faculty`, `HOD/Coordinator`, `Admin`), assign **Department / Program**, toggle **Approved** / **Active**, and click **Save** (takes effect immediately upon saving and writes to the Audit Log).
3. **Global Oversight**:
   - Switch across all departments/programs in any module, unlock locked batches (**Batch Status** -> **Unlock Batch**), delete erroneous submissions if needed, and inspect the **Audit Log**.
