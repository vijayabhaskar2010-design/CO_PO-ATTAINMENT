/**
 * SRIT NBA 2024 Multi-User Portal Controller
 * Integrates Auth, RBAC, Submission with Consent, Batch Status Board,
 * Program Attainment (Criterion 3: Tables 3.8.1 - 3.8.3), Criterion 8 (8.1.1 - 8.4.1),
 * Batch Settings, Formulas Drawer, User Management, and Audit Log.
 */
(() => {
  const PE = window.PROGRAM_ENGINE;
  const XLSX = window.XLSX_LITE;

  let currentUser = null;
  let passwordRequired = true;
  let roleAccounts = [];
  let contextData = { programs: [], batches: [], batchSettings: [], courses: [] };
  let activeModule = 'studio'; // 'studio' | 'status' | 'program' | 'criterion8' | 'settings' | 'admin'
  let authMode = 'login'; // 'login' | 'signup' | 'verify' | 'forgot' | 'reset'
  let selectedProgramId = '';
  let selectedBatchId = '';
  let programDataCache = null;
  let rollupCache = null;
  const programInsightsCache = {};
  const programReportMetaCache = {};
  let criterion8Cache = null;
  let mySubmissionsCache = [];
  let devOutboxAvailable = false;
  let useLocalFallback = window.location.protocol === 'file:' || /\.github\.io$/i.test(window.location.hostname || '');

  // ---------- Helpers ----------

  function getPermLevel(u = currentUser) {
    if (!u) return 'Faculty';
    return u.permission_level || (u.role === 'Admin' || u.role === 'HOD/Coordinator' || u.role === 'Faculty' ? u.role : 'Faculty');
  }

  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmt2(v) {
    if (v === null || v === undefined || v === '' || Number.isNaN(Number(v))) return '—';
    return Number(v).toFixed(2);
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => { el.hidden = true; }, 3200);
  }

  function downloadFile(filename, content, mimeType) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function openModal({ title, bodyHtml, footerHtml, onMount }) {
    const backdrop = document.getElementById('modalBackdrop');
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = bodyHtml;
    document.getElementById('modalFooter').innerHTML = footerHtml || '';
    backdrop.hidden = false;
    if (typeof onMount === 'function') onMount();
  }

  function closeModal() {
    document.getElementById('modalBackdrop').hidden = true;
  }

  // ---------- In-Browser Fallback Store (when opened via file:// without server) ----------

  const LOCAL_DB_KEY = 'srit_nba_local_db_v3';

  function localSha256Hex(str) {
    const bytes = new TextEncoder().encode(str);
    const totalWords = (((bytes.length + 8) >> 6) + 1) << 4;
    const words = new Array(totalWords).fill(0);
    for (let i = 0; i < bytes.length; i++) words[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
    words[bytes.length >> 2] |= 0x80 << (24 - (bytes.length % 4) * 8);
    words[totalWords - 1] = bytes.length * 8;
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const rotr = (n, x) => (x >>> n) | (x << (32 - n));
    for (let i = 0; i < words.length; i += 16) {
      const w = new Array(64).fill(0);
      for (let j = 0; j < 16; j++) w[j] = words[i + j] | 0;
      for (let t = 16; t < 64; t++) {
        const s0 = rotr(7, w[t - 15]) ^ rotr(18, w[t - 15]) ^ (w[t - 15] >>> 3);
        const s1 = rotr(17, w[t - 2]) ^ rotr(19, w[t - 2]) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let t = 0; t < 64; t++) {
        const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[t] + w[t]) | 0;
        const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      H = [a + H[0], b + H[1], c + H[2], d + H[3], e + H[4], f + H[5], g + H[6], h + H[7]].map((x) => x | 0);
    }
    return H.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }

  function hashLocalPassword(pwd) {
    return localSha256Hex(`srit-nba-v1:${pwd || ''}`);
  }

  function getLocalDb() {
    try {
      const raw = localStorage.getItem(LOCAL_DB_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    const depts = [
      ['CIV', 'Civil Engineering'],
      ['EEE', 'Electrical & Electronics Engineering'],
      ['MECH', 'Mechanical Engineering'],
      ['ECE', 'Electronics & Communication Engineering'],
      ['CSE', 'Computer Science & Engineering'],
      ['CSM', 'Computer Science & Engineering (AI & ML)'],
      ['CSD', 'Computer Science & Engineering (CSD)'],
    ];
    const presets = window.COPO_DATA?.DEPARTMENT_PRESETS || {};
    const programs = depts.map(([code, dept]) => ({
      id: `prog-btech-${code.toLowerCase()}`,
      code: `BTECH-${code}`,
      name: `B.Tech in ${dept}`,
      department: dept,
      degree: 'B.Tech',
      psos: presets[dept]?.psos
        ? JSON.parse(JSON.stringify(presets[dept].psos))
        : [
            { id: 'PSO1', title: `Domain Analysis & Modeling in ${dept}` },
            { id: 'PSO2', title: `Sustainable & Ethical Engineering Design in ${dept}` },
          ],
    }));
    const batches = [];
    const batch_settings = [];
    const courses = [];
    const surveys = [];
    programs.forEach((p) => {
      ['2022-26', '2023-27', '2024-28'].forEach((lbl, idx) => {
        const bid = `${p.id}-${lbl}`;
        batches.push({ id: bid, program_id: p.id, label: lbl, cay: '2025-26', locked: false });
        batch_settings.push({
          batch_id: bid, cie_weight: 0.3, see_weight: 0.7, direct_weight: 0.8, indirect_weight: 0.2,
          co_level3_min_pct: 70, co_level2_min_pct: 60, co_level1_min_pct: 50, co_target: 2.0, po_target: 2.0, averaging_mode: 'simple',
        });
        if (idx < 2) {
          const pfx = p.code.replace('BTECH-', '23');
          courses.push(
            { id: `${bid}-${pfx}301`, program_id: p.id, batch_id: bid, semester: 'III', code: `${pfx}301`, title: 'Core Engineering Fundamentals', credits: 3, faculty_id: null, faculty_email: null },
            { id: `${bid}-${pfx}402`, program_id: p.id, batch_id: bid, semester: 'IV', code: `${pfx}402`, title: 'Systems Modeling & Analysis', credits: 3, faculty_id: null, faculty_email: null },
            { id: `${bid}-${pfx}503`, program_id: p.id, batch_id: bid, semester: 'V', code: p.code === 'BTECH-EEE' ? '23EEE503' : `${pfx}503`, title: p.code === 'BTECH-EEE' ? 'Power Systems-II' : 'Applied Engineering Design', credits: 3, faculty_id: null, faculty_email: null },
            { id: `${bid}-${pfx}604`, program_id: p.id, batch_id: bid, semester: 'VI', code: `${pfx}604`, title: 'Design & Modern Engineering Tools Lab', credits: 2, faculty_id: null, faculty_email: null },
          );
          const sCols = ['PO1', 'PO2', 'PO3', 'PO4', 'PO5', 'PO6', 'PO7', 'PO8', 'PO9', 'PO10', 'PO11', 'PSO1', 'PSO2'];
          const sMat = [
            [2.55, 2.42, 2.38, 2.15, 2.60, 2.25, 1.88, 2.40, 2.48, 1.92, 2.35, 2.44, 2.30],
            [2.48, 2.36, 2.30, 2.10, 2.52, 2.18, 1.85, 2.35, 2.40, 1.88, 2.28, 2.38, 2.25],
            [2.40, 2.30, 2.24, 2.05, 2.46, 2.12, 1.80, 2.28, 2.32, 1.82, 2.20, 2.32, 2.18],
          ];
          const mkScores = (rIdx) => Object.fromEntries(sCols.map((c, ci) => [c, sMat[rIdx][ci]]));
          surveys.push(
            { id: `${bid}-srv-1`, batch_id: bid, program_id: p.id, name: 'Graduate Exit Survey', survey_type: 'graduate_exit', respondents: 124, scale_max: 3, scores: mkScores(0) },
            { id: `${bid}-srv-2`, batch_id: bid, program_id: p.id, name: 'Alumni Survey', survey_type: 'alumni', respondents: 46, scale_max: 3, scores: mkScores(1) },
            { id: `${bid}-srv-3`, batch_id: bid, program_id: p.id, name: 'Employer Survey', survey_type: 'employer', respondents: 18, scale_max: 3, scores: mkScores(2) },
          );
        }
      });
    });
    const roles = [
      { id: 'role-faculty', name: 'Faculty', permission_level: 'Faculty', description: 'Course Studio inputs & own submissions (Default role)', is_system: true },
      { id: 'role-hod', name: 'HOD/Coordinator', permission_level: 'HOD/Coordinator', description: 'Department courses, Criterion 3 & 8, Lock batch', is_system: true },
      { id: 'role-admin', name: 'Admin', permission_level: 'Admin', description: 'Full access, Rubrics & PO/PSO frameworks, User & Role management', is_system: true },
    ];
    const users = [
      { id: 'usr-admin-seed', email: 'vijayabhaskarm.cse@srit.ac.in', password_hash: '0686743a3f4be5dfe6d4c3d890a1b5a910743e221c32ec4300503d075e151c32', name: 'Dr. Vijayabhaskar M (Admin)', role: 'Admin', permission_level: 'Admin', department: 'Computer Science & Engineering', program_id: 'prog-btech-cse', approved: true, active: true, email_verified: true, must_change_password: false },
    ];
    const db = {
      programs, batches, batch_settings, courses, surveys, roles, users,
      activeEmail: '',
      otpTokens: [], outbox: [],
      course_submissions: [], overrides: [], cell_notes: [], program_custom_rows: [], program_custom_cols: [], criterion8_items: [], audit_log: [],
    };
    seedLocalSampleSubmissions(db, 'prog-btech-eee', 'prog-btech-eee-2022-26', null, 'Sample Faculty (Batch 2022-26)');
    seedLocalSampleSubmissions(db, 'prog-btech-cse', 'prog-btech-cse-2022-26', null, 'Sample Faculty (Batch 2022-26)');
    localStorage.setItem(LOCAL_DB_KEY, JSON.stringify(db));
    return db;
  }

  function seedLocalSampleSubmissions(db, progId, batchId, facEmail, facName) {
    const sCols = ['PO1', 'PO2', 'PO3', 'PO4', 'PO5', 'PO6', 'PO7', 'PO8', 'PO9', 'PO10', 'PO11', 'PSO1', 'PSO2'];
    const poSample = [
      [2.45, 2.30, 2.15, 0, 2.20, 2.10, 1.75, 2.15, 2.25, 1.80, 2.10, 2.35, 2.18],
      [2.32, 2.24, 2.10, 2.08, 2.40, 0, 0, 2.20, 2.15, 1.72, 2.05, 2.28, 2.12],
      [2.28, 2.18, 2.05, 1.98, 2.35, 2.05, 1.82, 2.25, 2.30, 1.85, 2.12, 2.30, 2.15],
      [2.50, 2.35, 2.22, 2.12, 2.55, 2.15, 1.88, 2.32, 2.42, 1.90, 2.24, 2.40, 2.26],
    ];
    const bCourses = db.courses.filter((c) => c.batch_id === batchId);
    bCourses.forEach((c, i) => {
      if (db.course_submissions.some((s) => s.batch_id === batchId && s.course_id === c.id && s.is_active)) return;
      c.faculty_email = facEmail;
      const vals = poSample[i % poSample.length];
      db.course_submissions.push({
        id: `sub-sample-${c.id}`, batch_id: batchId, program_id: progId, course_id: c.id, semester: c.semester,
        course_code: c.code, course_title: c.title, credits: c.credits, version: 1, is_active: true,
        consent_given: true, consent_timestamp: new Date().toISOString(), created_by: 'usr-fac-sample',
        faculty_name: facName, faculty_email: facEmail, submitted_at: new Date().toISOString(), formula_version: 'NBA-2024-UG-T1-v1',
        settings_snapshot: { cieWeight: 30, seeWeight: 70, directWeight: 80, indirectWeight: 20, mappingMatrix: {} },
        co_results: [
          { co_code: 'CO1', overall_level: 2.33, target: 2.0, gap: -0.33, attained: true },
          { co_code: 'CO2', overall_level: 2.06, target: 2.0, gap: -0.06, attained: true },
          { co_code: 'CO3', overall_level: 1.48, target: 2.0, gap: 0.52, attained: false },
          { co_code: 'CO4', overall_level: 2.03, target: 2.0, gap: -0.03, attained: true },
        ],
        po_pso_results: sCols.map((col, k) => vals[k] > 0 ? ({ outcome_code: col, outcome_type: col.startsWith('PSO') ? 'PSO' : 'PO', mapping_avg: 2.25, direct_val: vals[k], indirect_val: 2.3, overall_val: vals[k] }) : null).filter(Boolean),
      });
    });
  }

  function saveLocalDb(db) {
    localStorage.setItem(LOCAL_DB_KEY, JSON.stringify(db));
  }

  function localApiDispatch(url, options = {}) {
    const db = getLocalDb();
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};
    const [path, qs] = url.split('?');
    const query = new URLSearchParams(qs || '');
    const user = db.users.find((u) => u.email === db.activeEmail) || null;
    const isValidEmail = (e) => /^[^@\s]+@srit\.ac\.in$/i.test((e || '').trim());
    const throwHttp = (status, error) => { const err = new Error(error); err.status = status; throw err; };
    const logEv = (action, entityType, entityId, details = {}) => {
      db.audit_log.push({ id: `aud-${Date.now()}`, actor_email: user?.email || '', actor_role: user?.role || '', action, entity_type: entityType, entity_id: entityId, details, created_at: new Date().toISOString() });
    };

    if (path === '/api/dev/outbox') {
      return { emails: db.outbox || [] };
    }
    if (path === '/api/auth/me') {
      return { authenticated: !!user, passwordRequired: true, devOutboxEnabled: true, user, roleAccounts: [] };
    }
    if (path === '/api/auth/login') {
      const em = (body.email || '').trim().toLowerCase();
      if (!isValidEmail(em)) throwHttp(400, 'Only @srit.ac.in email addresses are permitted.');
      const target = db.users.find((u) => u.email === em);
      if (!target || !target.password_hash || hashLocalPassword(body.password) !== target.password_hash) {
        throwHttp(401, 'Invalid User ID or password.');
      }
      if (!target.active) throwHttp(403, 'Account is deactivated. Contact Admin.');
      if (!target.approved) throwHttp(403, 'Account pending Admin approval.');
      db.activeEmail = target.email;
      saveLocalDb(db);
      return { ok: true, user: target };
    }
    if (path === '/api/auth/forgot-password') {
      const em = (body.email || '').trim().toLowerCase();
      if (!isValidEmail(em)) throwHttp(400, 'Only @srit.ac.in email addresses are permitted.');
      const target = db.users.find((u) => u.email === em && u.active);
      if (target) {
        const otp = String(Math.floor(100000 + Math.random() * 900000));
        db.otpTokens = db.otpTokens || [];
        db.otpTokens.push({ email: em, otpHash: localSha256Hex(otp), exp: Date.now() + 15 * 60000, used: false });
        db.outbox = db.outbox || [];
        db.outbox.push({ to: em, subject: 'SRIT NBA Studio — Password Reset (15 mins)', body: `Single-use OTP: ${otp}`, sent_at: new Date().toISOString() });
        saveLocalDb(db);
      }
      return { ok: true, message: 'If an @srit.ac.in account exists for that User ID, a single-use 6-digit OTP valid for 15 minutes has been sent (check Dev Email Outbox in local mode).' };
    }
    if (path === '/api/auth/reset-password') {
      const em = (body.email || '').trim().toLowerCase();
      const otp = (body.otp || '').trim();
      const np = body.newPassword || '';
      if (!isValidEmail(em)) throwHttp(400, 'Only @srit.ac.in email addresses are permitted.');
      if (np.length < 8) throwHttp(400, 'Password must be at least 8 characters.');
      const tok = (db.otpTokens || []).find((t) => t.email === em && !t.used && t.exp > Date.now() && t.otpHash === localSha256Hex(otp));
      if (!tok) throwHttp(400, 'Invalid, used, or expired OTP.');
      tok.used = true;
      const target = db.users.find((u) => u.email === em);
      if (target) target.password_hash = hashLocalPassword(np);
      saveLocalDb(db);
      return { ok: true, message: 'Password reset successfully. Please sign in.' };
    }
    if (path === '/api/auth/change-password' && user) {
      if ((body.newPassword || '').length < 8) throwHttp(400, 'New password must be at least 8 characters.');
      if (user.password_hash && hashLocalPassword(body.currentPassword) !== user.password_hash) throwHttp(401, 'Current password is incorrect.');
      user.password_hash = hashLocalPassword(body.newPassword);
      user.must_change_password = false;
      saveLocalDb(db);
      return { ok: true, user };
    }
    if (path === '/api/auth/signup') {
      const em = (body.email || '').trim().toLowerCase();
      if (!isValidEmail(em)) throwHttp(400, 'Only @srit.ac.in email addresses are permitted.');
      if ((body.password || '').length < 8) throwHttp(400, 'Password must be at least 8 characters.');
      if (db.users.some((u) => u.email === em)) throwHttp(409, 'Email already exists.');
      const prog = db.programs.find((p) => p.department === body.department);
      db.users.push({ id: `usr-${Date.now()}`, email: em, password_hash: hashLocalPassword(body.password), name: body.name, role: 'Faculty', permission_level: 'Faculty', department: body.department, program_id: prog?.id || null, approved: false, active: true, email_verified: true, must_change_password: false });
      saveLocalDb(db);
      return { ok: true, message: 'Account created with default role Faculty (awaiting Admin approval).' };
    }
    if (path === '/api/auth/logout') { db.activeEmail = ''; saveLocalDb(db); return { ok: true }; }
    if (!user) throwHttp(401, 'Authentication required');

    const role = getPermLevel(user);
    const isAdmin = role === 'Admin';
    const isHod = role === 'HOD/Coordinator';
    const checkProg = (pid) => { if (!isAdmin && pid !== user.program_id) throwHttp(403, 'Access denied to other department.'); };

    if (path === '/api/context') {
      const programs = db.programs.filter((p) => isAdmin || p.id === user.program_id);
      const batches = db.batches.filter((b) => isAdmin || b.program_id === user.program_id);
      const batchSettings = db.batch_settings.filter((bs) => batches.some((b) => b.id === bs.batch_id));
      const courses = db.courses.filter((c) => isAdmin || c.program_id === user.program_id);
      return { user, programs, batches, batchSettings, courses };
    }
    if (path === '/api/submissions' && method === 'GET') {
      const bid = query.get('batchId');
      const submissions = db.course_submissions.filter((s) => (!bid || s.batch_id === bid) && (isAdmin || (isHod && s.program_id === user.program_id) || s.created_by === user.id));
      return { submissions };
    }
    if (path === '/api/submissions' && method === 'POST') {
      if (!body.consentGiven) throwHttp(400, 'Consent is required.');
      if (body.students || body.rollNumbers || body.usn) throwHttp(400, 'Student PII rejected.');
      checkProg(body.programId);
      const batch = db.batches.find((b) => b.id === body.batchId);
      if (!batch) throwHttp(404, 'Batch not found');
      if (batch.locked) throwHttp(423, 'Batch is locked.');
      let course = db.courses.find((c) => c.batch_id === body.batchId && c.code.toUpperCase() === (body.courseCode || '').toUpperCase());
      if (!course) {
        course = { id: `${body.batchId}-${body.courseCode}`, program_id: body.programId, batch_id: body.batchId, semester: body.semester, code: body.courseCode.toUpperCase(), title: body.courseTitle, credits: Number(body.credits || 3), faculty_id: user.id, faculty_email: user.email };
        db.courses.push(course);
      }
      let maxV = 0;
      db.course_submissions.forEach((s) => { if (s.batch_id === body.batchId && s.course_id === course.id) { maxV = Math.max(maxV, s.version); s.is_active = false; } });
      const sub = {
        id: `sub-${Date.now()}`, batch_id: body.batchId, program_id: body.programId, course_id: course.id, semester: body.semester,
        course_code: course.code, course_title: body.courseTitle, credits: Number(body.credits || 3), version: maxV + 1, is_active: true,
        consent_given: true, consent_timestamp: new Date().toISOString(), created_by: user.id, faculty_name: user.name, faculty_email: user.email,
        submitted_at: new Date().toISOString(), formula_version: body.formulaVersion || 'NBA-2024-UG-T1-v1',
        settings_snapshot: body.settingsSnapshot || {}, co_results: body.coResults || [], po_pso_results: body.poPsoResults || [],
      };
      db.course_submissions.push(sub);
      logEv('COURSE_SUBMITTED', 'course_submission', sub.id, { course_code: sub.course_code, version: sub.version });
      saveLocalDb(db);
      return { ok: true, submission: sub };
    }
    if (path.startsWith('/api/batches/') && path.endsWith('/status')) {
      const bid = path.slice('/api/batches/'.length, -'/status'.length);
      const batch = db.batches.find((b) => b.id === bid);
      if (!batch) throwHttp(404, 'Batch not found');
      checkProg(batch.program_id);
      const courses = db.courses.filter((c) => c.batch_id === bid).map((c) => {
        const sub = db.course_submissions.find((s) => s.batch_id === bid && s.course_id === c.id && s.is_active);
        return { courseId: c.id, semester: c.semester, code: c.code, title: c.title, credits: c.credits, facultyName: sub?.faculty_name || c.faculty_email || 'Unassigned', facultyEmail: sub?.faculty_email || c.faculty_email, status: batch.locked ? (sub ? 'Locked (Submitted)' : 'Locked (Pending)') : (sub ? 'Submitted' : 'Pending'), version: sub?.version || 0, submittedAt: sub?.submitted_at || null };
      });
      return { batch, courses };
    }
    if (path.startsWith('/api/batches/') && (path.endsWith('/lock') || path.endsWith('/unlock'))) {
      const isUnlock = path.endsWith('/unlock');
      if (isUnlock && !isAdmin) throwHttp(403, 'Only Admin can unlock');
      if (!isUnlock && !isAdmin && !isHod) throwHttp(403, 'Forbidden');
      const bid = path.slice('/api/batches/'.length, isUnlock ? -'/unlock'.length : -'/lock'.length);
      const batch = db.batches.find((b) => b.id === bid);
      checkProg(batch.program_id);
      batch.locked = !isUnlock;
      saveLocalDb(db);
      return { ok: true, batch };
    }
    if (path === '/api/batches' && method === 'POST') {
      if (!isAdmin && !isHod) throwHttp(403, 'Forbidden');
      checkProg(body.programId);
      const bid = `${body.programId}-${body.label}`;
      const nb = { id: bid, program_id: body.programId, label: body.label, cay: body.cay || '2025-26', locked: false };
      db.batches.push(nb);
      const bs = { batch_id: bid, cie_weight: 0.3, see_weight: 0.7, direct_weight: 0.8, indirect_weight: 0.2, co_level3_min_pct: 70, co_level2_min_pct: 60, co_level1_min_pct: 50, co_target: 2.0, po_target: 2.0, averaging_mode: 'simple' };
      db.batch_settings.push(bs);
      saveLocalDb(db);
      return { ok: true, batch: nb, batchSettings: bs };
    }
    if (path === '/api/courses' && method === 'POST') {
      if (!isAdmin && !isHod) throwHttp(403, 'Forbidden');
      const batch = db.batches.find((b) => b.id === body.batchId);
      checkProg(batch.program_id);
      const nc = { id: `${body.batchId}-${body.code}`, program_id: batch.program_id, batch_id: body.batchId, semester: body.semester || 'V', code: body.code.toUpperCase(), title: body.title, credits: Number(body.credits || 3), faculty_email: body.facultyEmail || null };
      db.courses.push(nc);
      saveLocalDb(db);
      return { ok: true, course: nc };
    }
    if (path === '/api/program-attainment') {
      if (!isAdmin && !isHod) throwHttp(403, 'Forbidden');
      const bid = query.get('batchId');
      const batch = db.batches.find((b) => b.id === bid);
      checkProg(batch.program_id);
      return {
        program: db.programs.find((p) => p.id === batch.program_id),
        batch,
        settings: db.batch_settings.find((s) => s.batch_id === bid),
        submissions: db.course_submissions.filter((s) => s.batch_id === bid && s.is_active),
        surveys: db.surveys.filter((sv) => sv.batch_id === bid),
        overrides: db.overrides.filter((o) => o.batch_id === bid),
        notes: db.cell_notes.filter((n) => n.batch_id === bid),
        customRows: db.program_custom_rows.filter((r) => r.batch_id === bid),
        customCols: db.program_custom_cols.filter((c) => c.batch_id === bid),
      };
    }
    if (path === '/api/batch-settings' && method === 'PUT') {
      if (!isAdmin && !isHod) throwHttp(403, 'Forbidden');
      if (Math.abs((body.cieWeight + body.seeWeight) - 1) > 0.01) throwHttp(400, 'CIE + SEE weights must sum to 1');
      if (Math.abs((body.directWeight + body.indirectWeight) - 1) > 0.01) throwHttp(400, 'Direct + Indirect weights must sum to 1');
      const bs = db.batch_settings.find((s) => s.batch_id === body.batchId);
      Object.assign(bs, { cie_weight: body.cieWeight, see_weight: body.seeWeight, direct_weight: body.directWeight, indirect_weight: body.indirectWeight, co_level3_min_pct: body.coLevel3MinPct, co_level2_min_pct: body.coLevel2MinPct, co_level1_min_pct: body.coLevel1MinPct, co_target: body.coTarget, po_target: body.poTarget, averaging_mode: body.averagingMode });
      saveLocalDb(db);
      return { ok: true, settings: bs };
    }
    if (path === '/api/overrides' && method === 'POST') {
      if (!body.reason) throwHttp(400, 'Reason required');
      db.overrides = db.overrides.filter((o) => !(o.batch_id === body.batchId && o.table_name === body.tableName && o.cell_key === body.cellKey));
      db.overrides.push({ id: `ov-${Date.now()}`, batch_id: body.batchId, table_name: body.tableName, cell_key: body.cellKey, old_val: body.oldVal, new_val: body.newVal, reason: body.reason, user_email: user.email });
      logEv('CELL_OVERRIDDEN', body.tableName, body.cellKey, body);
      saveLocalDb(db);
      return { ok: true };
    }
    if (path === '/api/overrides/reset' && method === 'POST') {
      db.overrides = db.overrides.filter((o) => !(o.batch_id === body.batchId && (!body.tableName || o.table_name === body.tableName) && (!body.cellKey || o.cell_key === body.cellKey)));
      saveLocalDb(db);
      return { ok: true };
    }
    if (path === '/api/cell-notes' && method === 'PUT') {
      db.cell_notes = db.cell_notes.filter((n) => !(n.batch_id === body.batchId && n.table_name === body.tableName && n.cell_key === body.cellKey));
      if (body.note) db.cell_notes.push({ batch_id: body.batchId, table_name: body.tableName, cell_key: body.cellKey, note: body.note });
      saveLocalDb(db);
      return { ok: true };
    }
    if (path === '/api/program-structure' && method === 'POST') {
      if (body.action === 'add_row') db.program_custom_rows.push({ id: `crow-${Date.now()}`, batch_id: body.batchId, table_name: '3.8.1', semester: body.semester, code: body.code, title: body.title, credits: body.credits, values: {} });
      if (body.action === 'remove_row') db.program_custom_rows = db.program_custom_rows.filter((r) => r.id !== body.rowId);
      if (body.action === 'add_col') db.program_custom_cols.push({ id: body.colId.toUpperCase(), batch_id: body.batchId, title: body.title });
      saveLocalDb(db);
      return { ok: true };
    }
    if (path === '/api/surveys' && method === 'POST') {
      const batch = db.batches.find((b) => b.id === body.batchId);
      let sv = body.id ? db.surveys.find((s) => s.id === body.id) : null;
      if (!sv) { sv = { id: `srv-${Date.now()}`, batch_id: body.batchId, program_id: batch.program_id }; db.surveys.push(sv); }
      Object.assign(sv, { name: body.name, survey_type: body.surveyType, respondents: body.respondents, scale_max: body.scaleMax, scores: body.scores || {} });
      saveLocalDb(db);
      return { ok: true, survey: sv };
    }
    if (path.startsWith('/api/surveys/') && method === 'DELETE') {
      const id = path.slice('/api/surveys/'.length);
      db.surveys = db.surveys.filter((s) => s.id !== id);
      saveLocalDb(db);
      return { ok: true };
    }
    if (path === '/api/criterion8' && method === 'GET') {
      return { criterion8: db.criterion8_items.find((c) => c.batch_id === query.get('batchId')) || null };
    }
    if (path === '/api/criterion8' && method === 'PUT') {
      let item = db.criterion8_items.find((c) => c.batch_id === body.batchId);
      if (!item) { item = { batch_id: body.batchId }; db.criterion8_items.push(item); }
      item.data = body.data;
      saveLocalDb(db);
      return { ok: true, criterion8: item };
    }
    if (path === '/api/seed-sample' && method === 'POST') {
      const batch = db.batches.find((b) => b.id === body.batchId);
      if (batch) {
        seedLocalSampleSubmissions(db, batch.program_id, batch.id, user.email, user.name);
        saveLocalDb(db);
      }
      return { ok: true };
    }
    if (path === '/api/admin/users' && method === 'GET') {
      if (!isAdmin) throwHttp(403, 'Admin only');
      return { users: db.users, programs: db.programs, roles: db.roles || [] };
    }
    if (path === '/api/admin/users' && method === 'POST') {
      if (!isAdmin) throwHttp(403, 'Admin only');
      if (!isValidEmail(body.email)) throwHttp(400, 'Only @srit.ac.in emails allowed.');
      if ((body.password || '').length < 8) throwHttp(400, 'Password must be at least 8 characters.');
      const rObj = (db.roles || []).find((r) => r.name === body.role);
      const prog = db.programs.find((p) => p.id === body.programId);
      const nu = {
        id: `usr-${Date.now()}`, email: body.email.trim().toLowerCase(), password_hash: hashLocalPassword(body.password), name: body.name,
        role: body.role || 'Faculty', permission_level: rObj?.permission_level || 'Faculty',
        program_id: prog?.id || null, department: prog?.department || body.department || 'All Departments',
        approved: true, active: true, email_verified: true, must_change_password: Boolean(body.mustChangePassword),
      };
      db.users.push(nu);
      logEv('ADMIN_USER_CREATED', 'user', nu.id, { email: nu.email, role: nu.role });
      saveLocalDb(db);
      return { ok: true, user: nu };
    }
    if (path.startsWith('/api/admin/users/') && path.endsWith('/password') && method === 'POST') {
      if (!isAdmin) throwHttp(403, 'Admin only');
      const uid = path.slice('/api/admin/users/'.length, -'/password'.length);
      const t = db.users.find((u) => u.id === uid);
      if (t) t.password_hash = hashLocalPassword(body.newPassword);
      logEv('ADMIN_USER_PASSWORD_UPDATED', 'user', uid, {});
      saveLocalDb(db);
      return { ok: true };
    }
    if (path.startsWith('/api/admin/users/') && method === 'PATCH') {
      if (!isAdmin) throwHttp(403, 'Admin only');
      const uid = path.slice('/api/admin/users/'.length);
      const t = db.users.find((u) => u.id === uid);
      const prog = db.programs.find((p) => p.id === body.programId);
      const rObj = (db.roles || []).find((r) => r.name === body.role);
      Object.assign(t, { role: body.role, permission_level: rObj?.permission_level || body.role, program_id: body.programId, department: prog?.department || t.department, approved: body.approved, active: body.active });
      logEv('USER_ROLE_UPDATED', 'user', uid, body);
      saveLocalDb(db);
      return { ok: true, user: t };
    }
    if (path === '/api/admin/roles' && method === 'POST') {
      if (!isAdmin) throwHttp(403, 'Admin only');
      db.roles = db.roles || [];
      const nr = { id: `role-${Date.now()}`, name: body.name, permission_level: body.permissionLevel || 'Faculty', description: body.description || '', is_system: false };
      db.roles.push(nr);
      logEv('ROLE_CREATED', 'role', nr.id, nr);
      saveLocalDb(db);
      return { ok: true, role: nr };
    }
    if (path === '/api/admin/roles/password' && method === 'POST') {
      if (!isAdmin) throwHttp(403, 'Admin only');
      const targets = db.users.filter((u) => u.role === body.role);
      targets.forEach((u) => { u.password_hash = hashLocalPassword(body.newPassword); });
      logEv('ADMIN_ROLE_PASSWORD_UPDATED', 'role', body.role, { updated_users: targets.length });
      saveLocalDb(db);
      return { ok: true, updatedCount: targets.length };
    }
    if (path === '/api/admin/audit-log') {
      if (!isAdmin) throwHttp(403, 'Admin only');
      return { logs: [...db.audit_log].reverse() };
    }
    return { ok: true };
  }

  async function apiFetch(url, options = {}) {
    if (useLocalFallback) {
      return localApiDispatch(url, options);
    }
    const opts = {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    };
    let res;
    try {
      res = await fetch(url, opts);
    } catch (networkErr) {
      // Seamless fallback if static file opened without backend server running
      useLocalFallback = true;
      return localApiDispatch(url, options);
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    let data = {};
    let parsedJson = false;
    try {
      data = await res.json();
      parsedJson = true;
    } catch {
      data = {};
    }
    if (String(url).startsWith('/api/') && !parsedJson && !ct.includes('application/json') && (res.status === 404 || res.status === 405 || res.status === 501 || res.ok)) {
      // Seamless fallback on static web hosts (GitHub Pages, Netlify static, etc.) without a backend server
      useLocalFallback = true;
      return localApiDispatch(url, options);
    }
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      err.code = data.code || '';
      throw err;
    }
    return data;
  }

  function formulaTooltipHtml(text) {
    return `<span class="formula-help" title="${esc(text)}">?</span>`;
  }

  // ---------- Formulas Drawer ----------

  function renderFormulasContent() {
    return `
      <div class="formula-box-card">
        <strong>1. CO Direct Attainment</strong><br>
        <code>CO_direct = w_cie &times; CIE_CO + w_see &times; SEE_CO</code> (defaults: <code>0.3</code> &amp; <code>0.7</code>; configurable per batch).<br>
        <span style="color:var(--text-muted);font-size:12px">Each part is CO level 0–3 from % of students &ge; pass threshold: Level 3 (&ge;70%), Level 2 (&ge;60%), Level 1 (&ge;50%), else 0.</span>
      </div>
      <div class="formula-box-card">
        <strong>2. CO Overall Attainment</strong><br>
        <code>CO_overall = w_d &times; CO_direct + w_i &times; CO_indirect</code> (defaults: <code>0.8</code> &amp; <code>0.2</code>). <code>CO_indirect</code> comes from the Course End Survey.
      </div>
      <div class="formula-box-card">
        <strong>3. Course PO<sub>j</sub> / PSO<sub>k</sub> Attainment</strong><br>
        <code>Course PO_j = &Sigma;_i(CO_i &times; M_ij) / &Sigma;_i(M_ij)</code>, summed over COs with <code>M_ij &gt; 0</code> (0–3 mapping scale). Same formula applies to PSOs.
      </div>
      <div class="formula-box-card">
        <strong>4. Program Direct PO<sub>j</sub> (Table 3.8.1)</strong><br>
        Simple average: <code>Program Direct PO_j = (1 / n_j) &times; &Sigma;_c(PO_cj)</code> over the <code>n_j</code> courses addressing <code>PO_j</code> (blank cells excluded, never treated as 0).<br>
        Credit-weighted option: <code>&Sigma;_c(credits_c &times; PO_cj) / &Sigma;_c(credits_c)</code>.
      </div>
      <div class="formula-box-card">
        <strong>5. Program Indirect PO<sub>j</sub> (Table 3.8.2)</strong><br>
        <code>Program Indirect PO_j = Mean of survey scores mapped to PO_j</code> (1–3 scale across Graduate Exit, Alumni, Employer, and custom surveys).
      </div>
      <div class="formula-box-card">
        <strong>6. Overall PO<sub>j</sub> &amp; Gap (Table 3.8.3)</strong><br>
        <code>Overall PO_j = a &times; Direct_j + b &times; Indirect_j</code> (defaults: <code>0.8</code> &amp; <code>0.2</code>, configurable per batch).<br>
        <code>Gap_j = Target_j &minus; Overall_j</code>. PO/PSO is flagged <strong>Not met</strong> when <code>Gap_j &gt; 0</code>; <strong>Met</strong> when <code>Gap_j &le; 0</code>. All values rounded to 2 decimals.
      </div>
      <div class="formula-box-card">
        <strong>7. Criterion 8.4 Academic Performance Index (API)</strong><br>
        <code>API = (Mean CGPA of successful students on a 10-point scale) &times; (Successful students / Students appeared)</code> (max 10.0).
      </div>
    `;
  }

  function wireFormulasDrawer() {
    const btn = document.getElementById('btnOpenFormulas');
    const closeBtn = document.getElementById('btnCloseFormulas');
    const drawer = document.getElementById('formulasDrawer');
    const body = document.getElementById('formulasDrawerBody');
    if (body) body.innerHTML = renderFormulasContent();
    if (btn && drawer) {
      btn.addEventListener('click', () => { drawer.hidden = false; });
    }
    if (closeBtn && drawer) {
      closeBtn.addEventListener('click', () => { drawer.hidden = true; });
    }
    if (drawer) {
      drawer.addEventListener('click', (e) => { if (e.target === drawer) drawer.hidden = true; });
    }
  }

  // ---------- Auth & Gate Views ----------

  async function checkDevOutboxAvailability() {
    try {
      await apiFetch('/api/dev/outbox');
      devOutboxAvailable = true;
    } catch {
      devOutboxAvailable = false;
    }
  }

  function renderAuthGate(msg = '', isError = false) {
    document.getElementById('portalUserStrip').hidden = true;
    document.getElementById('moduleNav').hidden = true;
    const legendEl = document.getElementById('colorLegendBar');
    if (legendEl) legendEl.hidden = true;
    document.getElementById('courseStudioWorkspace').hidden = true;
    document.getElementById('portalModuleHost').hidden = true;

    const host = document.getElementById('authGateHost');
    host.hidden = false;

    if (currentUser && currentUser.must_change_password) {
      host.innerHTML = `
        <div class="card auth-shell">
          <div class="card-header">
            <div>
              <h2>Mandatory Password Change (First Login)</h2>
              <p class="card-subtitle">Signed in as <strong>${esc(currentUser.email)}</strong> (${esc(currentUser.role)}). You must set a new password before continuing.</p>
            </div>
          </div>
          ${msg ? `<div class="${isError ? 'auth-error' : 'auth-info'}">${esc(msg)}</div>` : ''}
          <form id="formForcePwd" style="display:flex;flex-direction:column;gap:12px">
            <div class="field"><label>Current Temporary Password</label><input type="password" id="fpCurrent" required /></div>
            <div class="field"><label>New Password (min 8 characters)</label><input type="password" id="fpNew" minlength="8" required /></div>
            <div class="field"><label>Confirm New Password</label><input type="password" id="fpConfirm" minlength="8" required /></div>
            <div style="display:flex;gap:8px;justify-content:flex-end">
              <button type="button" class="btn btn-outline" id="btnForceLogout">Sign Out</button>
              <button type="submit" class="btn btn-primary">Update Password &amp; Continue</button>
            </div>
          </form>
        </div>
      `;
      document.getElementById('btnForceLogout').addEventListener('click', logout);
      document.getElementById('formForcePwd').addEventListener('submit', async (e) => {
        e.preventDefault();
        const cur = document.getElementById('fpCurrent').value;
        const np = document.getElementById('fpNew').value;
        const cp = document.getElementById('fpConfirm').value;
        if (np !== cp) return renderAuthGate('New passwords do not match.', true);
        try {
          const data = await apiFetch('/api/auth/change-password', {
            method: 'POST',
            body: JSON.stringify({ currentPassword: cur, newPassword: np }),
          });
          currentUser = data.user;
          showToast('Password updated successfully.');
          await bootAuthenticatedSession();
        } catch (err) {
          renderAuthGate(err.message, true);
        }
      });
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const verifyTokParam = params.get('verify_token') || '';
    const resetEmailParam = params.get('reset_email') || '';
    const resetOtpParam = params.get('otp') || '';
    if (verifyTokParam && authMode === 'login') authMode = 'verify';
    if (resetOtpParam && authMode === 'login') authMode = 'reset';

    const tabsHtml = `
      <div class="auth-tabs">
        <button class="btn btn-sm ${authMode === 'login' ? 'btn-primary' : 'btn-outline'}" data-am="login">Sign In</button>
        <button class="btn btn-sm ${authMode === 'signup' ? 'btn-primary' : 'btn-outline'}" data-am="signup">Sign Up (@srit.ac.in)</button>
        <button class="btn btn-sm ${authMode === 'verify' ? 'btn-primary' : 'btn-outline'}" data-am="verify">Verify Email</button>
        <button class="btn btn-sm ${authMode === 'forgot' ? 'btn-primary' : 'btn-outline'}" data-am="forgot">Forgot Password</button>
        <button class="btn btn-sm ${authMode === 'reset' ? 'btn-primary' : 'btn-outline'}" data-am="reset">Enter OTP</button>
      </div>
    `;

    let formHtml = '';
    if (authMode === 'login') {
      const quickRoleButtons = (!passwordRequired && roleAccounts.length)
        ? `
          <div class="formula-box-card" style="margin-bottom:12px">
            <strong>Passwordless Initial Mode Active</strong> — Enter any role directly without a password:
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">
              ${roleAccounts.map((ra) => `
                <button type="button" class="btn btn-sm btn-outline" data-quick-email="${esc(ra.email)}">
                  ${esc(ra.role)} (${esc(ra.email.split('@')[0])})
                </button>
              `).join('')}
            </div>
          </div>
        `
        : '';
      formHtml = `
        ${quickRoleButtons}
        <form id="formLogin" style="display:flex;flex-direction:column;gap:12px">
          <div class="field">
            <label for="loginEmail">User ID (SRIT Email @srit.ac.in)</label>
            <input type="email" id="loginEmail" class="cell-manual" value="${esc(resetEmailParam || 'vijayabhaskarm.cse@srit.ac.in')}" placeholder="vijayabhaskarm.cse@srit.ac.in" autocomplete="username" required />
          </div>
          <div class="field">
            <label for="loginPassword">${passwordRequired ? 'Password' : 'Password (Optional — Passwordless Initial Mode)'}</label>
            <div style="display:flex;gap:6px;align-items:center">
              <input type="password" id="loginPassword" class="cell-manual" style="flex:1" placeholder="${passwordRequired ? 'Enter your password' : 'Leave blank in initial passwordless mode'}" autocomplete="current-password" ${passwordRequired ? 'required' : ''} />
              <button type="button" class="btn btn-sm btn-outline" id="btnToggleLoginPwd">Show</button>
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <button type="button" class="btn btn-sm btn-outline" id="btnInlineForgot">Forgot Password?</button>
            <button type="submit" class="btn btn-primary" style="min-width:140px">Sign In</button>
          </div>
          <p class="card-subtitle" style="margin:2px 0 0;font-size:12px">
            Default Admin User ID: <span class="mono"><strong>vijayabhaskarm.cse@srit.ac.in</strong></span> &middot; All other user IDs, passwords &amp; roles are decided and created by Admin.
          </p>
        </form>
      `;
    } else if (authMode === 'signup') {
      const depts = (window.COPO_DATA?.DEPARTMENT_LIST || []).filter((d) => d !== 'Other');
      formHtml = `
        <form id="formSignup" style="display:flex;flex-direction:column;gap:12px">
          <div class="field"><label>Full Name</label><input type="text" id="suName" placeholder="Dr. / Prof. Full Name" required /></div>
          <div class="field"><label>SRIT Email (Only @srit.ac.in allowed)</label><input type="email" id="suEmail" placeholder="faculty.dept@srit.ac.in" required /></div>
          <div class="field">
            <label>Department</label>
            <select id="suDept">
              ${depts.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>${passwordRequired ? 'Password (min 8 chars)' : 'Password (Optional initially)'}</label><input type="password" id="suPassword" ${passwordRequired ? 'minlength="8" required' : ''} /></div>
          <p class="card-subtitle">Default role: <strong>Faculty</strong>. Email verification and Admin approval are required before first login.</p>
          <button type="submit" class="btn btn-primary">Create Faculty Account</button>
        </form>
      `;
    } else if (authMode === 'verify') {
      formHtml = `
        <form id="formVerify" style="display:flex;flex-direction:column;gap:12px">
          <div class="field"><label>Email Verification Token</label><input type="text" id="vfToken" value="${esc(verifyTokParam)}" placeholder="Paste verification token from your @srit.ac.in email" required /></div>
          <button type="submit" class="btn btn-primary">Verify Email</button>
        </form>
      `;
    } else if (authMode === 'forgot') {
      formHtml = `
        <form id="formForgot" style="display:flex;flex-direction:column;gap:12px">
          <div class="field"><label>SRIT Email (@srit.ac.in)</label><input type="email" id="fgEmail" placeholder="name@srit.ac.in" required /></div>
          <p class="card-subtitle">A single-use reset OTP &amp; link valid for <strong>15 minutes</strong> will be emailed if the account exists.</p>
          <button type="submit" class="btn btn-primary">Send 15-Min Reset OTP / Link</button>
        </form>
      `;
    } else if (authMode === 'reset') {
      formHtml = `
        <form id="formReset" style="display:flex;flex-direction:column;gap:12px">
          <div class="field"><label>SRIT Email</label><input type="email" id="rsEmail" value="${esc(resetEmailParam)}" placeholder="name@srit.ac.in" required /></div>
          <div class="field"><label>6-Digit OTP (valid 15 mins, single-use)</label><input type="text" id="rsOtp" value="${esc(resetOtpParam)}" placeholder="123456" required /></div>
          <div class="field"><label>New Password (min 8 chars)</label><input type="password" id="rsPassword" minlength="8" required /></div>
          <button type="submit" class="btn btn-primary">Reset Password</button>
        </form>
      `;
    }

    host.innerHTML = `
      <div class="card auth-shell">
        <div class="card-header">
          <div>
            <h2>SRIT NBA 2024 Attainment Portal</h2>
            <p class="card-subtitle">Authorized @srit.ac.in Faculty, HOD/Coordinator &amp; Admin Access</p>
          </div>
          ${devOutboxAvailable ? '<button class="btn btn-sm btn-outline" id="btnViewDevOutbox">Dev Email Outbox</button>' : ''}
        </div>
        ${tabsHtml}
        ${msg ? `<div class="${isError ? 'auth-error' : 'auth-info'}">${esc(msg)}</div>` : ''}
        ${formHtml}
      </div>
    `;

    host.querySelectorAll('[data-am]').forEach((b) => {
      b.addEventListener('click', () => {
        authMode = b.dataset.am;
        renderAuthGate();
      });
    });

    const outboxBtn = document.getElementById('btnViewDevOutbox');
    if (outboxBtn) outboxBtn.addEventListener('click', openDevOutboxModal);

    if (authMode === 'login') {
      const btnTogPwd = document.getElementById('btnToggleLoginPwd');
      if (btnTogPwd) {
        btnTogPwd.addEventListener('click', () => {
          const inp = document.getElementById('loginPassword');
          if (!inp) return;
          const isPwd = inp.type === 'password';
          inp.type = isPwd ? 'text' : 'password';
          btnTogPwd.textContent = isPwd ? 'Hide' : 'Show';
        });
      }
      const btnForgotInline = document.getElementById('btnInlineForgot');
      if (btnForgotInline) {
        btnForgotInline.addEventListener('click', () => {
          const enteredId = document.getElementById('loginEmail')?.value?.trim() || '';
          authMode = 'forgot';
          renderAuthGate();
          const fg = document.getElementById('fgEmail');
          if (fg && enteredId) fg.value = enteredId;
        });
      }
      host.querySelectorAll('[data-quick-email]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            const data = await apiFetch('/api/auth/switch-role', {
              method: 'POST',
              body: JSON.stringify({ email: btn.dataset.quickEmail }),
            });
            currentUser = data.user;
            selectedProgramId = '';
            selectedBatchId = '';
            await bootAuthenticatedSession();
          } catch (err) {
            renderAuthGate(err.message, true);
          }
        });
      });
      document.getElementById('formLogin').addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('loginEmail').value.trim();
        const password = document.getElementById('loginPassword').value;
        try {
          const data = await apiFetch('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ email, password }),
          });
          currentUser = data.user;
          if (currentUser.must_change_password) {
            renderAuthGate('Temporary seed password detected. Please change your password to continue.', false);
          } else {
            await bootAuthenticatedSession();
          }
        } catch (err) {
          renderAuthGate(err.message, true);
        }
      });
    } else if (authMode === 'signup') {
      document.getElementById('formSignup').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const data = await apiFetch('/api/auth/signup', {
            method: 'POST',
            body: JSON.stringify({
              name: document.getElementById('suName').value.trim(),
              email: document.getElementById('suEmail').value.trim(),
              department: document.getElementById('suDept').value,
              password: document.getElementById('suPassword').value,
            }),
          });
          authMode = 'verify';
          renderAuthGate(data.message, false);
        } catch (err) {
          renderAuthGate(err.message, true);
        }
      });
    } else if (authMode === 'verify') {
      document.getElementById('formVerify').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const data = await apiFetch('/api/auth/verify-email', {
            method: 'POST',
            body: JSON.stringify({ token: document.getElementById('vfToken').value.trim() }),
          });
          authMode = 'login';
          window.history.replaceState({}, '', '/');
          renderAuthGate(data.message, false);
        } catch (err) {
          renderAuthGate(err.message, true);
        }
      });
    } else if (authMode === 'forgot') {
      document.getElementById('formForgot').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const data = await apiFetch('/api/auth/forgot-password', {
            method: 'POST',
            body: JSON.stringify({ email: document.getElementById('fgEmail').value.trim() }),
          });
          authMode = 'reset';
          renderAuthGate(data.message, false);
        } catch (err) {
          renderAuthGate(err.message, true);
        }
      });
    } else if (authMode === 'reset') {
      document.getElementById('formReset').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const data = await apiFetch('/api/auth/reset-password', {
            method: 'POST',
            body: JSON.stringify({
              email: document.getElementById('rsEmail').value.trim(),
              otp: document.getElementById('rsOtp').value.trim(),
              newPassword: document.getElementById('rsPassword').value,
            }),
          });
          authMode = 'login';
          window.history.replaceState({}, '', '/');
          renderAuthGate(data.message, false);
        } catch (err) {
          renderAuthGate(err.message, true);
        }
      });
    }
  }

  async function openDevOutboxModal() {
    try {
      const data = await apiFetch('/api/dev/outbox');
      const emails = (data.emails || []).slice().reverse();
      openModal({
        title: 'Local Dev Email Outbox (Testing Only)',
        bodyHtml: emails.length === 0
          ? '<p class="card-subtitle">No emails dispatched yet.</p>'
          : emails.map((em) => `
              <div class="formula-box-card" style="margin-bottom:8px">
                <div><strong>To:</strong> ${esc(em.to)} &middot; <span style="color:var(--text-muted)">${esc(em.sent_at)}</span></div>
                <div><strong>Subject:</strong> ${esc(em.subject)}</div>
                <pre style="white-space:pre-wrap;font-size:12px;margin:6px 0 0">${esc(em.body)}</pre>
              </div>
            `).join(''),
        footerHtml: '<button class="btn btn-primary" onclick="document.getElementById(\'modalBackdrop\').hidden=true">Close</button>',
      });
    } catch (err) {
      showToast(err.message);
    }
  }

  async function logout() {
    try { await apiFetch('/api/auth/logout', { method: 'POST' }); } catch {}
    currentUser = null;
    selectedProgramId = '';
    selectedBatchId = '';
    activeModule = 'studio';
    renderAuthGate('Signed out safely.', false);
  }

  async function bootAuthenticatedSession() {
    try {
      contextData = await apiFetch('/api/context');
      currentUser = contextData.user;
    } catch (err) {
      if (err.code === 'MUST_CHANGE_PASSWORD') {
        renderAuthGate('Please change your temporary password on first login.', false);
        return;
      }
      renderAuthGate(err.message, true);
      return;
    }

    if ((!selectedProgramId || !contextData.programs.some((p) => p.id === selectedProgramId)) && contextData.programs.length) {
      selectedProgramId = currentUser.program_id || contextData.programs[0].id;
    }
    const matchingBatches = contextData.batches.filter((b) => b.program_id === selectedProgramId);
    if ((!selectedBatchId || !matchingBatches.some((b) => b.id === selectedBatchId)) && matchingBatches.length) {
      selectedBatchId = matchingBatches[0].id;
    }

    document.getElementById('authGateHost').hidden = true;
    renderUserStrip();
    renderModuleNav();
    renderColorLegendBar();
    switchModule(activeModule);
    if (window.COPO_STUDIO_API && typeof window.COPO_STUDIO_API.refreshActiveTab === 'function') {
      window.COPO_STUDIO_API.refreshActiveTab();
    }
  }

  function renderColorLegendBar() {
    const bar = document.getElementById('colorLegendBar');
    if (!bar) return;
    bar.hidden = false;
    const perm = getPermLevel();
    const isHodOrAdmin = currentUser && (perm === 'Admin' || perm === 'HOD/Coordinator');
    bar.innerHTML = `
      <div class="legend-badges">
        <span style="font-weight:800;color:#111111;text-transform:uppercase;font-size:11px;letter-spacing:0.04em">Field Color Guide:</span>
        <span class="legend-item-pill"><span class="swatch-manual"></span> Manual Entry (To Be Entered by Faculty / HOD)</span>
        <span class="legend-item-pill"><span class="swatch-auto"></span> Automatic (System Calculated / Auto-Populated)</span>
        <span class="legend-item-pill"><span class="swatch-override"></span> Manual Override (Reason Logged)</span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        ${isHodOrAdmin ? '<button class="btn btn-sm btn-outline" id="btnLoadBatchSample">Fill Sample Data for Active Batch</button>' : ''}
        <button class="btn btn-sm btn-primary" id="btnOpenWalkthrough">View Sample Process Guide</button>
      </div>
    `;
    document.getElementById('btnOpenWalkthrough')?.addEventListener('click', () => switchModule('guide'));
    document.getElementById('btnLoadBatchSample')?.addEventListener('click', async () => {
      try {
        await apiFetch('/api/seed-sample', { method: 'POST', body: JSON.stringify({ batchId: selectedBatchId }) });
        contextData = await apiFetch('/api/context');
        showToast('Loaded full sample course submissions & surveys for active batch.');
        switchModule(activeModule === 'studio' ? 'program' : activeModule);
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  function renderUserStrip() {
    const el = document.getElementById('portalUserStrip');
    el.hidden = false;
    const perm = getPermLevel();
    const roleClass = perm === 'Admin' ? 'role-admin' : perm === 'HOD/Coordinator' ? 'role-hod' : 'role-faculty';
    const switcherHtml = (!passwordRequired && roleAccounts.length)
      ? `
        <div style="display:flex;align-items:center;gap:6px">
          <span style="font-size:12px;font-weight:700;color:var(--text-muted)">Switch Role:</span>
          <select id="selQuickRoleSwitch" style="padding:4px 8px;border-radius:6px;border:1px solid var(--border-strong);font-size:12px;font-weight:600">
            ${roleAccounts.map((ra) => `<option value="${esc(ra.email)}" ${ra.email === currentUser.email ? 'selected' : ''}>${esc(ra.role)} — ${esc(ra.department)}</option>`).join('')}
          </select>
        </div>
      `
      : '';
    el.innerHTML = `
      <div class="user-pill-row">
        <strong>${esc(currentUser.name)}</strong>
        <span class="mono" style="font-size:12px;color:var(--text-muted)">${esc(currentUser.email)}</span>
        <span class="role-badge ${roleClass}">${esc(currentUser.role)}</span>
        <span class="badge badge-primary">${esc(currentUser.department || 'All Departments')}</span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        ${switcherHtml}
        ${devOutboxAvailable ? '<button class="btn btn-sm btn-outline" id="btnStripOutbox">Email Outbox</button>' : ''}
        <button class="btn btn-sm btn-outline" id="btnChangeMyPwd">${passwordRequired ? 'Change Password' : 'Set Password'}</button>
        <button class="btn btn-sm btn-danger-outline" id="btnSignOut">Sign Out</button>
      </div>
    `;
    const sw = document.getElementById('selQuickRoleSwitch');
    if (sw) {
      sw.addEventListener('change', async () => {
        try {
          const data = await apiFetch('/api/auth/switch-role', {
            method: 'POST',
            body: JSON.stringify({ email: sw.value }),
          });
          currentUser = data.user;
          selectedProgramId = '';
          selectedBatchId = '';
          await bootAuthenticatedSession();
          showToast(`Switched role to ${currentUser.role} (${currentUser.department})`);
        } catch (err) {
          showToast(err.message);
        }
      });
    }
    document.getElementById('btnSignOut').addEventListener('click', logout);
    document.getElementById('btnChangeMyPwd').addEventListener('click', openChangePasswordModal);
    const ob = document.getElementById('btnStripOutbox');
    if (ob) ob.addEventListener('click', openDevOutboxModal);
  }

  function openChangePasswordModal() {
    openModal({
      title: 'Change Password',
      bodyHtml: `
        <form id="formChgPwdModal" style="display:flex;flex-direction:column;gap:10px">
          <div class="field"><label>Current Password</label><input type="password" id="cpCur" required /></div>
          <div class="field"><label>New Password (min 8 chars)</label><input type="password" id="cpNew" minlength="8" required /></div>
          <div class="field"><label>Confirm New Password</label><input type="password" id="cpConf" minlength="8" required /></div>
        </form>
      `,
      footerHtml: `
        <button class="btn btn-outline" id="cpCancel">Cancel</button>
        <button class="btn btn-primary" id="cpSave">Update Password</button>
      `,
      onMount: () => {
        document.getElementById('cpCancel').addEventListener('click', closeModal);
        document.getElementById('cpSave').addEventListener('click', async () => {
          const cur = document.getElementById('cpCur').value;
          const np = document.getElementById('cpNew').value;
          const cp = document.getElementById('cpConf').value;
          if (np !== cp) return showToast('Passwords do not match.');
          try {
            await apiFetch('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: cur, newPassword: np }) });
            closeModal();
            showToast('Password updated.');
          } catch (err) {
            showToast(err.message);
          }
        });
      },
    });
  }

  function renderModuleNav() {
    const nav = document.getElementById('moduleNav');
    nav.hidden = false;
    const role = getPermLevel();
    const isHodOrAdmin = role === 'Admin' || role === 'HOD/Coordinator';
    const isAdmin = role === 'Admin';

    const items = [
      { id: 'guide', label: 'Process Guide (Sample Walkthrough)' },
      { id: 'studio', label: 'Course Studio (Tabs 1–6)' },
      { id: 'status', label: 'Batch Status & Submissions' },
    ];
    if (isHodOrAdmin) {
      items.push({ id: 'program', label: 'Program Attainment (Crit. 3: 3.8.1–3.8.3)' });
      items.push({ id: 'criterion8', label: 'Criterion 8 — Continuous Improvement' });
      items.push({ id: 'settings', label: 'Batch Settings & Rules' });
    }
    if (isAdmin) {
      items.push({ id: 'admin', label: 'User Management & Audit Log' });
    }

    if (!items.some((x) => x.id === activeModule)) activeModule = 'studio';

    nav.innerHTML = items.map((it) => `
      <button class="module-btn ${activeModule === it.id ? 'active' : ''}" data-mod="${it.id}">${esc(it.label)}</button>
    `).join('');

    nav.querySelectorAll('[data-mod]').forEach((btn) => {
      btn.addEventListener('click', () => switchModule(btn.dataset.mod));
    });
  }

  async function switchModule(modId) {
    activeModule = modId;
    renderModuleNav();
    const studioEl = document.getElementById('courseStudioWorkspace');
    const hostEl = document.getElementById('portalModuleHost');

    if (modId === 'studio') {
      studioEl.hidden = false;
      hostEl.hidden = true;
      return;
    }

    studioEl.hidden = true;
    hostEl.hidden = false;
    hostEl.innerHTML = '<div class="card"><p class="card-subtitle">Loading module data...</p></div>';

    try {
      if (modId === 'guide') renderProcessGuideModule();
      else if (modId === 'status') await renderBatchStatusModule();
      else if (modId === 'program') await renderProgramAttainmentModule();
      else if (modId === 'criterion8') await renderCriterion8Module();
      else if (modId === 'settings') await renderBatchSettingsModule();
      else if (modId === 'admin') await renderAdminModule();
    } catch (err) {
      hostEl.innerHTML = `<div class="card"><div class="auth-error">${esc(err.message)}</div></div>`;
    }
  }

  function buildProgramBatchSelectorHtml() {
    const progs = contextData.programs || [];
    const batches = (contextData.batches || []).filter((b) => b.program_id === selectedProgramId);
    return `
      <div class="form-grid" style="align-items:end">
        <div class="field">
          <label>Department / Program</label>
          <select id="selPortalProgram" ${getPermLevel() !== 'Admin' ? 'disabled' : ''}>
            ${progs.map((p) => `<option value="${esc(p.id)}" ${p.id === selectedProgramId ? 'selected' : ''}>${esc(p.department)} — ${esc(p.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label>Academic Batch</label>
          <select id="selPortalBatch">
            ${batches.map((b) => `<option value="${esc(b.id)}" ${b.id === selectedBatchId ? 'selected' : ''}>${esc(b.label)} (${b.locked ? 'Locked' : 'Open'})</option>`).join('')}
          </select>
        </div>
      </div>
    `;
  }

  function wireProgramBatchSelectors(onChange) {
    const selProg = document.getElementById('selPortalProgram');
    const selBatch = document.getElementById('selPortalBatch');
    if (selProg) {
      selProg.addEventListener('change', () => {
        selectedProgramId = selProg.value;
        const bs = contextData.batches.filter((b) => b.program_id === selectedProgramId);
        selectedBatchId = bs.length ? bs[0].id : '';
        onChange();
      });
    }
    if (selBatch) {
      selBatch.addEventListener('change', () => {
        selectedBatchId = selBatch.value;
        onChange();
      });
    }
  }

  // ---------- 3. Submit Course Result With Consent (Tab 5 Button) ----------

  function openSubmitCourseModal() {
    if (!currentUser) return showToast('Sign in required.');
    if (!window.COPO_STUDIO_API) return showToast('Course Studio API not ready.');

    const clean = window.COPO_STUDIO_API.getCleanSubmissionData();
    const progs = contextData.programs || [];
    const defaultProgId = currentUser.program_id || progs[0]?.id || '';
    const batchesForProg = (contextData.batches || []).filter((b) => b.program_id === defaultProgId);

    openModal({
      title: 'Submit Course Result to Program Database (With Consent)',
      bodyHtml: `
        <div class="formula-box-card" style="font-size:12.5px">
          <strong>Privacy Guarantee:</strong> Only aggregated overall CO, PO1–PO11, and PSO attainments plus the settings snapshot are submitted.
          <strong>Student names, roll numbers, and raw marks are NEVER sent or stored.</strong>
        </div>
        <div class="form-grid" style="margin-bottom:12px">
          <div class="field">
            <label>Program</label>
            <select id="subProgId" ${getPermLevel() !== 'Admin' ? 'disabled' : ''}>
              ${progs.map((p) => `<option value="${esc(p.id)}" ${p.id === defaultProgId ? 'selected' : ''}>${esc(p.department)} (${esc(p.code)})</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Batch</label>
            <select id="subBatchId">
              ${batchesForProg.map((b) => `<option value="${esc(b.id)}" ${b.label === clean.batchLabel ? 'selected' : ''}>${esc(b.label)} ${b.locked ? '[LOCKED]' : ''}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Semester</label><input id="subSem" value="${esc(clean.semester)}" /></div>
          <div class="field"><label>Course Code</label><input id="subCode" value="${esc(clean.courseCode)}" /></div>
          <div class="field"><label>Course Title</label><input id="subTitle" value="${esc(clean.courseTitle)}" /></div>
          <div class="field"><label>Credits</label><input type="number" step="0.5" min="0" id="subCredits" value="${esc(clean.credits)}" /></div>
        </div>
        <div class="card" style="padding:10px;background:#fafafa;margin-bottom:12px">
          <strong>Overall CO Preview:</strong>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">
            ${clean.coResults.map((c) => `<span class="badge badge-neutral">${esc(c.co_code)}: ${fmt2(c.overall_level)}</span>`).join('')}
          </div>
        </div>
        <label style="display:flex;align-items:flex-start;gap:8px;font-weight:600;font-size:13px;cursor:pointer;background:#fff7ed;padding:10px;border-radius:8px;border:1px solid #fdba74">
          <input type="checkbox" id="chkSubmitConsent" style="margin-top:3px" />
          <span>I consent to storing the overall attainment results of this course for this batch in the program database.</span>
        </label>
      `,
      footerHtml: `
        <button class="btn btn-outline" id="btnSubCancel">Cancel</button>
        <button class="btn btn-primary" id="btnSubConfirm" disabled>Submit to Program Database</button>
      `,
      onMount: () => {
        const chk = document.getElementById('chkSubmitConsent');
        const btn = document.getElementById('btnSubConfirm');
        const progSel = document.getElementById('subProgId');
        const batchSel = document.getElementById('subBatchId');

        progSel.addEventListener('change', () => {
          const list = contextData.batches.filter((b) => b.program_id === progSel.value);
          batchSel.innerHTML = list.map((b) => `<option value="${esc(b.id)}">${esc(b.label)} ${b.locked ? '[LOCKED]' : ''}</option>`).join('');
        });

        chk.addEventListener('change', () => { btn.disabled = !chk.checked; });
        document.getElementById('btnSubCancel').addEventListener('click', closeModal);
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            const payload = {
              batchId: batchSel.value,
              programId: progSel.value,
              semester: document.getElementById('subSem').value.trim(),
              courseCode: document.getElementById('subCode').value.trim(),
              courseTitle: document.getElementById('subTitle').value.trim(),
              credits: Number(document.getElementById('subCredits').value || 3),
              consentGiven: chk.checked,
              formulaVersion: PE.FORMULA_VERSION,
              coResults: clean.coResults,
              poPsoResults: clean.poPsoResults,
              settingsSnapshot: clean.settingsSnapshot,
            };
            const res = await apiFetch('/api/submissions', { method: 'POST', body: JSON.stringify(payload) });
            closeModal();
            showToast(`Submitted ${payload.courseCode} (Version v${res.submission.version}) to Program Database!`);
            contextData = await apiFetch('/api/context');
          } catch (err) {
            showToast(err.message);
            btn.disabled = !chk.checked;
          }
        });
      },
    });
  }

  // ---------- 4. Batch Status Board & Submission History ----------

  async function renderBatchStatusModule() {
    const host = document.getElementById('portalModuleHost');
    const perm = getPermLevel();
    const isHodOrAdmin = perm === 'Admin' || perm === 'HOD/Coordinator';
    const isAdmin = perm === 'Admin';

    const statusData = selectedBatchId ? await apiFetch(`/api/batches/${encodeURIComponent(selectedBatchId)}/status`) : { batch: null, courses: [] };
    const subData = await apiFetch(`/api/submissions?batchId=${encodeURIComponent(selectedBatchId || '')}`);
    mySubmissionsCache = subData.submissions || [];

    const batch = statusData.batch;
    const isLocked = batch && batch.locked;

    host.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Batch Course Submission Status Board</h2>
            <p class="card-subtitle">Track Submitted / Pending / Locked status per course, send HOD reminders, and inspect version history</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${isHodOrAdmin ? '<button class="btn btn-sm btn-outline" id="btnNewBatch">+ New Batch</button>' : ''}
            ${isHodOrAdmin && batch ? '<button class="btn btn-sm btn-outline" id="btnAddCurrCourse">+ Add Course</button>' : ''}
            ${isHodOrAdmin && batch && !isLocked ? '<button class="btn btn-sm btn-accent" id="btnLockBatch">Lock Batch</button>' : ''}
            ${isAdmin && batch && isLocked ? '<button class="btn btn-sm btn-primary" id="btnUnlockBatch">Unlock Batch (Admin)</button>' : ''}
          </div>
        </div>
        ${buildProgramBatchSelectorHtml()}
        ${batch ? `<div style="margin-top:10px">Batch Status: <span class="status-pill ${isLocked ? 'status-locked' : 'status-met'}">${isLocked ? 'LOCKED (Read-only)' : 'OPEN for Submissions'}</span></div>` : ''}
      </div>

      <div class="card">
        <div class="card-header"><h3>Curriculum Courses Status (${statusData.courses.length} Courses)</h3></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Sem</th><th>Course Code</th><th>Course Title</th><th class="text-center">Credits</th>
                <th>Faculty Responsible</th><th class="text-center">Status</th><th class="text-center">Version</th><th>Last Submitted</th>
                ${isHodOrAdmin ? '<th class="text-center">HOD Action</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${statusData.courses.map((c) => {
                const pillCls = c.status.includes('Locked') ? 'status-locked' : c.status === 'Submitted' ? 'status-met' : 'status-pending';
                return `
                  <tr>
                    <td class="text-center">${esc(c.semester)}</td>
                    <td class="mono"><strong>${esc(c.code)}</strong></td>
                    <td>${esc(c.title)}</td>
                    <td class="text-center mono">${esc(c.credits)}</td>
                    <td>${esc(c.facultyName || 'Unassigned')}${c.facultyEmail ? `<div style="font-size:11px;color:var(--text-muted)">${esc(c.facultyEmail)}</div>` : ''}</td>
                    <td class="text-center"><span class="status-pill ${pillCls}">${esc(c.status)}</span></td>
                    <td class="text-center mono">${c.version ? 'v' + c.version : '—'}</td>
                    <td style="font-size:12px">${c.submittedAt ? esc(c.submittedAt.slice(0, 19).replace('T', ' ')) : '—'}</td>
                    ${isHodOrAdmin ? `<td class="text-center">${c.status.includes('Pending') ? `<button class="btn btn-sm btn-outline" data-remind-code="${esc(c.code)}" data-remind-email="${esc(c.facultyEmail || '')}">Send Reminder</button>` : '—'}</td>` : ''}
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3>Submission Version History</h3>
            <p class="card-subtitle">All versions retained for auditability (one active record per batch &amp; course)</p>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Course</th><th>Sem</th><th class="text-center">Version</th><th class="text-center">Active</th>
                <th>Submitted By</th><th>Consent Timestamp</th><th>Formula Version</th>
                ${isAdmin ? '<th class="text-center">Admin</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${mySubmissionsCache.length === 0 ? '<tr><td colspan="8" class="text-center">No submissions in this batch yet.</td></tr>' : mySubmissionsCache.slice().reverse().map((s) => `
                <tr>
                  <td><strong>${esc(s.course_code)}</strong> — ${esc(s.course_title)}</td>
                  <td>${esc(s.semester)}</td>
                  <td class="text-center mono">v${esc(s.version)}</td>
                  <td class="text-center">${s.is_active ? '<span class="badge badge-success">Active</span>' : '<span class="badge badge-neutral">History</span>'}</td>
                  <td>${esc(s.faculty_name)} (${esc(s.faculty_email)})</td>
                  <td style="font-size:12px">${esc((s.consent_timestamp || '').slice(0, 19).replace('T', ' '))}</td>
                  <td class="mono" style="font-size:12px">${esc(s.formula_version)}</td>
                  ${isAdmin ? `<td class="text-center"><button class="btn btn-sm btn-danger-outline" data-del-sub="${esc(s.id)}">Delete</button></td>` : ''}
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    wireProgramBatchSelectors(() => switchModule('status'));

    host.querySelectorAll('[data-remind-code]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const r = await apiFetch(`/api/batches/${encodeURIComponent(selectedBatchId)}/remind`, {
            method: 'POST',
            body: JSON.stringify({ courseCode: btn.dataset.remindCode, facultyEmail: btn.dataset.remindEmail }),
          });
          showToast(`Reminder logged/sent to ${r.recipient} for ${btn.dataset.remindCode}`);
        } catch (err) { showToast(err.message); }
      });
    });

    const lockBtn = document.getElementById('btnLockBatch');
    if (lockBtn) lockBtn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/batches/${encodeURIComponent(selectedBatchId)}/lock`, { method: 'POST', body: '{}' });
        contextData = await apiFetch('/api/context');
        showToast('Batch locked.');
        switchModule('status');
      } catch (err) { showToast(err.message); }
    });

    const unlockBtn = document.getElementById('btnUnlockBatch');
    if (unlockBtn) unlockBtn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/batches/${encodeURIComponent(selectedBatchId)}/unlock`, { method: 'POST', body: '{}' });
        contextData = await apiFetch('/api/context');
        showToast('Batch unlocked by Admin.');
        switchModule('status');
      } catch (err) { showToast(err.message); }
    });

    const newBatchBtn = document.getElementById('btnNewBatch');
    if (newBatchBtn) newBatchBtn.addEventListener('click', () => {
      openModal({
        title: 'Create New Batch',
        bodyHtml: `
          <div class="form-grid">
            <div class="field"><label>Batch Label (e.g., 2025-29)</label><input id="nbLabel" placeholder="2025-29" /></div>
            <div class="field"><label>Current Academic Year (CAY)</label><input id="nbCay" value="2025-26" /></div>
          </div>
        `,
        footerHtml: '<button class="btn btn-outline" id="nbCancel">Cancel</button><button class="btn btn-primary" id="nbSave">Create Batch</button>',
        onMount: () => {
          document.getElementById('nbCancel').addEventListener('click', closeModal);
          document.getElementById('nbSave').addEventListener('click', async () => {
            try {
              const res = await apiFetch('/api/batches', {
                method: 'POST',
                body: JSON.stringify({ programId: selectedProgramId, label: document.getElementById('nbLabel').value.trim(), cay: document.getElementById('nbCay').value.trim() }),
              });
              contextData = await apiFetch('/api/context');
              selectedBatchId = res.batch.id;
              closeModal();
              switchModule('status');
            } catch (err) { showToast(err.message); }
          });
        },
      });
    });

    const addCourseBtn = document.getElementById('btnAddCurrCourse');
    if (addCourseBtn) addCourseBtn.addEventListener('click', () => {
      openModal({
        title: 'Add Course to Batch Curriculum',
        bodyHtml: `
          <div class="form-grid">
            <div class="field"><label>Semester</label><input id="ncSem" value="V" /></div>
            <div class="field"><label>Course Code</label><input id="ncCode" placeholder="23CSE501" /></div>
            <div class="field"><label>Course Title</label><input id="ncTitle" placeholder="Course Name" /></div>
            <div class="field"><label>Credits</label><input type="number" step="0.5" id="ncCredits" value="3" /></div>
            <div class="field"><label>Faculty Email (@srit.ac.in, optional)</label><input id="ncFac" placeholder="faculty@srit.ac.in" /></div>
          </div>
        `,
        footerHtml: '<button class="btn btn-outline" id="ncCancel">Cancel</button><button class="btn btn-primary" id="ncSave">Add Course</button>',
        onMount: () => {
          document.getElementById('ncCancel').addEventListener('click', closeModal);
          document.getElementById('ncSave').addEventListener('click', async () => {
            try {
              await apiFetch('/api/courses', {
                method: 'POST',
                body: JSON.stringify({
                  batchId: selectedBatchId,
                  semester: document.getElementById('ncSem').value.trim(),
                  code: document.getElementById('ncCode').value.trim(),
                  title: document.getElementById('ncTitle').value.trim(),
                  credits: Number(document.getElementById('ncCredits').value || 3),
                  facultyEmail: document.getElementById('ncFac').value.trim(),
                }),
              });
              closeModal();
              switchModule('status');
            } catch (err) { showToast(err.message); }
          });
        },
      });
    });

    host.querySelectorAll('[data-del-sub]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this submission record permanently?')) return;
        try {
          await apiFetch(`/api/submissions/${encodeURIComponent(btn.dataset.delSub)}`, { method: 'DELETE' });
          switchModule('status');
        } catch (err) { showToast(err.message); }
      });
    });
  }

  // ---------- 5. Program Attainment (Criterion 3 Tables 3.8.1 - 3.8.3) ----------

  async function renderProgramAttainmentModule() {
    const host = document.getElementById('portalModuleHost');
    if (!selectedBatchId) {
      host.innerHTML = '<div class="card"><p>No batch selected.</p></div>';
      return;
    }
    programDataCache = await apiFetch(`/api/program-attainment?batchId=${encodeURIComponent(selectedBatchId)}&programId=${encodeURIComponent(selectedProgramId)}`);
    rollupCache = PE.computeProgramRollup(programDataCache);

    const r = rollupCache;
    const cols = r.columns;

    host.innerHTML = `
      <div class="card no-print">
        <div class="card-header">
          <div>
            <h2>Program Attainment — NBA 2024 UG Tier-I SAR Criterion 3</h2>
            <p class="card-subtitle">Tables 3.8.1, 3.8.2 &amp; 3.8.3 &middot; Click any cell to inspect drill-down or override (requires reason, logged to Audit Log). Overridden cells are highlighted.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm btn-outline" id="btnProgRecalc">Recalculate from Submissions</button>
            <button class="btn btn-sm btn-outline" id="btnProgResetAll">Reset Overrides</button>
            <button class="btn btn-sm btn-primary" id="btnProgExportXlsx">Export Excel (.xlsx w/ Formulas)</button>
            <button class="btn btn-sm btn-secondary" id="btnProgExportDocx">Export DOCX</button>
            <button class="btn btn-sm btn-accent" id="btnProgPrint">Print / PDF</button>
          </div>
        </div>
        ${buildProgramBatchSelectorHtml()}
      </div>

      <!-- Table 3.8.1 Direct Attainment -->
      <div class="card">
        <div class="card-header">
          <div>
            <h3>Table 3.8.1: Direct PO &amp; PSO Attainment ${formulaTooltipHtml('Program Direct PO_j = (1/n_j)*sum(PO_cj) over courses addressing PO_j (or credit-weighted). Blank cells are excluded.')}</h3>
            <p class="card-subtitle">Averaging Mode: <strong>${r.averagingMode === 'credit_weighted' ? 'Credit-Weighted' : 'Simple Average'}</strong> &middot; ${r.courseRows.length} course row(s)</p>
          </div>
          <div class="no-print" style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn btn-sm btn-outline" id="btnAddCustomRow">+ Add Row</button>
            <button class="btn btn-sm btn-outline" id="btnAddCustomCol">+ Add Column</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Sem</th><th>Course Code</th><th>Course Title</th><th class="text-center">Cr</th>
                ${cols.map((c) => `<th class="text-center">${esc(c)}</th>`).join('')}
                <th class="text-center no-print">Row</th>
              </tr>
            </thead>
            <tbody>
              ${r.courseRows.length === 0 ? `<tr><td colspan="${cols.length + 5}" class="text-center">No submitted courses for this batch yet. Submit a course from Tab 5 or add a row.</td></tr>` : r.courseRows.map((row) => `
                <tr>
                  <td class="text-center">${esc(row.semester)}</td>
                  <td class="mono"><strong>${esc(row.courseCode)}</strong></td>
                  <td>${esc(row.courseTitle)}</td>
                  <td class="text-center mono">${esc(row.credits)}</td>
                  ${cols.map((col) => {
                    const cell = row.cells[col];
                    const cls = ['text-center', 'mono', 'clickable-cell', cell.overridden ? 'cell-overridden' : 'cell-auto'].join(' ');
                    return `<td class="${cls}" data-cell-table="3.8.1" data-cell-row="${esc(row.rowKey)}" data-cell-col="${esc(col)}" title="${cell.overridden ? 'Overridden: ' + esc(cell.overrideReason) : 'Automatic from course submission — click to drill-down or override'}">${fmt2(cell.effectiveVal)}${cell.note ? '<span class="cell-note-dot" title="' + esc(cell.note) + '"></span>' : ''}</td>`;
                  }).join('')}
                  <td class="text-center no-print">${row.isCustom ? `<button class="btn btn-sm btn-danger-outline" data-del-crow="${esc(row.rowKey)}">&times;</button>` : `v${row.version}`}</td>
                </tr>
              `).join('')}
              <tr style="background:#eff6ff;font-weight:700">
                <td colspan="4"><strong>Direct Attainment</strong> <span class="badge-auto">Auto</span> ${formulaTooltipHtml('Mean of non-blank course cells in each column')}</td>
                ${cols.map((col) => {
                  const ds = r.directSummary[col];
                  const cls = ['text-center', 'mono', 'clickable-cell', ds.overridden ? 'cell-overridden' : 'cell-auto'].join(' ');
                  return `<td class="${cls}" data-cell-table="3.8.1" data-cell-row="direct_row" data-cell-col="${esc(col)}">${fmt2(ds.effectiveVal)}${ds.note ? '<span class="cell-note-dot"></span>' : ''}</td>`;
                }).join('')}
                <td class="no-print"></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Table 3.8.2 Indirect Attainment (Surveys) -->
      <div class="card">
        <div class="card-header">
          <div>
            <h3>Table 3.8.2: Indirect PO &amp; PSO Attainment (Surveys) ${formulaTooltipHtml('Program Indirect PO_j = mean of survey scores mapped to PO_j (1–3 scale)')}</h3>
            <p class="card-subtitle">Graduate Exit Survey, Alumni Survey, Employer Survey &amp; custom surveys (1–3 normalized scale)</p>
          </div>
          <div class="no-print" style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn btn-sm btn-outline" id="btnAddSurvey">+ Add / Edit Survey</button>
            <label class="btn btn-sm btn-outline file-btn">Import Survey CSV<input type="file" id="inpSurveyCsv" accept=".csv,.tsv" hidden /></label>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Survey Name</th><th>Type</th><th class="text-center">Respondents</th>
                ${cols.map((c) => `<th class="text-center">${esc(c)}</th>`).join('')}
                <th class="text-center no-print">Action</th>
              </tr>
            </thead>
            <tbody>
              ${r.surveyRows.map((sv) => `
                <tr>
                  <td><strong>${esc(sv.name)}</strong></td>
                  <td>${esc(sv.surveyType)}</td>
                  <td class="text-center mono">${esc(sv.respondents)}</td>
                  ${cols.map((col) => {
                    const cell = sv.cells[col];
                    const cls = ['text-center', 'mono', 'clickable-cell', cell.overridden ? 'cell-overridden' : 'cell-manual'].join(' ');
                    return `<td class="${cls}" data-cell-table="3.8.2" data-cell-row="${esc(sv.rowKey)}" data-cell-col="${esc(col)}" title="Manual survey score — click to edit">${fmt2(cell.effectiveVal)}${cell.note ? '<span class="cell-note-dot"></span>' : ''}</td>`;
                  }).join('')}
                  <td class="text-center no-print">
                    <button class="btn btn-sm btn-outline" data-edit-srv="${esc(sv.id)}">Edit</button>
                    <button class="btn btn-sm btn-danger-outline" data-del-srv="${esc(sv.id)}">&times;</button>
                  </td>
                </tr>
              `).join('')}
              <tr style="background:#eff6ff;font-weight:700">
                <td colspan="3"><strong>Indirect Attainment</strong> <span class="badge-auto">Auto</span></td>
                ${cols.map((col) => {
                  const ind = r.indirectSummary[col];
                  const cls = ['text-center', 'mono', 'clickable-cell', ind.overridden ? 'cell-overridden' : 'cell-auto'].join(' ');
                  return `<td class="${cls}" data-cell-table="3.8.2" data-cell-row="indirect_row" data-cell-col="${esc(col)}">${fmt2(ind.effectiveVal)}</td>`;
                }).join('')}
                <td class="no-print"></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Table 3.8.3 Overall Attainment -->
      <div class="card">
        <div class="card-header">
          <div>
            <h3>Table 3.8.3: Overall PO &amp; PSO Attainment Summary ${formulaTooltipHtml(`Overall = ${r.directWeight} * Direct + ${r.indirectWeight} * Indirect; Gap = Target - Overall (Flag if Gap > 0)`)}</h3>
            <p class="card-subtitle">Formula: <code>Overall = ${r.directWeight} &times; Direct + ${r.indirectWeight} &times; Indirect</code> &middot; <code>Gap = Target &minus; Overall</code> (Flagged <strong>Not met</strong> when Gap &gt; 0)</p>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Metric</th>
                ${cols.map((c) => `<th class="text-center">${esc(c)}</th>`).join('')}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Direct Attainment</strong> <span class="badge-auto">Auto</span></td>
                ${cols.map((c) => `<td class="text-center mono cell-auto">${fmt2(r.overallTable[c].direct)}</td>`).join('')}
              </tr>
              <tr>
                <td><strong>Indirect Attainment</strong> <span class="badge-auto">Auto</span></td>
                ${cols.map((c) => `<td class="text-center mono cell-auto">${fmt2(r.overallTable[c].indirect)}</td>`).join('')}
              </tr>
              <tr style="background:#eff6ff;font-weight:700">
                <td><strong>Overall Attainment</strong> <span class="badge-auto">Auto</span></td>
                ${cols.map((c) => {
                  const cell = r.overallTable[c];
                  return `<td class="text-center mono clickable-cell ${cell.overridden ? 'cell-overridden' : 'cell-auto'}" data-cell-table="3.8.3" data-cell-row="overall_row" data-cell-col="${esc(c)}">${fmt2(cell.overall)}</td>`;
                }).join('')}
              </tr>
              <tr>
                <td><strong>Target</strong> <span class="badge-manual">Setting</span></td>
                ${cols.map((c) => `<td class="text-center mono clickable-cell cell-manual" data-cell-table="3.8.3" data-cell-row="target_row" data-cell-col="${esc(c)}">${fmt2(r.overallTable[c].target)}</td>`).join('')}
              </tr>
              <tr>
                <td><strong>Gap (Target &minus; Overall)</strong> <span class="badge-auto">Auto</span></td>
                ${cols.map((c) => {
                  const g = r.overallTable[c].gap;
                  const color = g === null ? '' : (g > 0 ? 'color:var(--danger);font-weight:700' : 'color:var(--success);font-weight:700');
                  return `<td class="text-center mono cell-auto" style="${color}">${g === null ? '—' : g.toFixed(2)}</td>`;
                }).join('')}
              </tr>
              <tr>
                <td><strong>Status</strong> <span class="badge-auto">Auto</span></td>
                ${cols.map((c) => {
                  const st = r.overallTable[c].status;
                  const cls = st === 'Met' ? 'status-met' : st === 'Not met' ? 'status-not-met' : 'status-pending';
                  return `<td class="text-center cell-auto"><span class="status-pill ${cls}">${esc(st)}</span></td>`;
                }).join('')}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- AI Conclusion & Actionable Suggestions for PO / PSO Attainment -->
      ${(() => {
        const ins = getProgramInsights(programDataCache, r);
        const savedCfg = (() => { try { return JSON.parse(sessionStorage.getItem('copo_ai_cfg') || '{}'); } catch { return {}; } })();
        return `
          <div class="card" id="progAiInsightsCard">
            <div class="card-header">
              <div>
                <h3>AI Conclusion &amp; Suggestions for PO &amp; PSO Attainment</h3>
                <p class="card-subtitle">Synthesized from Tables 3.8.1–3.8.3 using <strong id="lblProgAiProvider">${esc(ins.provider)}</strong>. Both Conclusion and Outcome Suggestions are editable and export to Excel/DOCX.</p>
              </div>
              <div class="no-print" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
                <select id="selProgAiProvider" style="padding:5px 8px;border-radius:6px;border:1px solid var(--border-strong);font-size:12px">
                  <option value="offline" ${(!savedCfg.provider || savedCfg.provider === 'offline') ? 'selected' : ''}>Offline Semantic AI (Instant)</option>
                  <option value="gemini" ${savedCfg.provider === 'gemini' ? 'selected' : ''}>Google Gemini API</option>
                  <option value="openai" ${savedCfg.provider === 'openai' ? 'selected' : ''}>OpenAI / Compatible</option>
                  <option value="ollama" ${savedCfg.provider === 'ollama' ? 'selected' : ''}>Local Ollama</option>
                </select>
                <button class="btn btn-sm btn-ai" id="btnRunProgAiInsights">&#10024; AI Generate Conclusion &amp; Suggestions</button>
                <button class="btn btn-sm btn-outline" id="btnPushInsightsToC8">Push to Criterion 8 (8.1.2)</button>
              </div>
            </div>
            <div id="progAiLlmCreds" class="form-grid no-print" style="margin-bottom:10px;display:${savedCfg.provider && savedCfg.provider !== 'offline' ? '' : 'none'}">
              <div class="field"><label>Model Name</label><input id="inpProgAiModel" class="cell-manual" value="${esc(savedCfg.model || '')}" placeholder="gemini-2.5-flash / gpt-4o-mini / llama3.1" /></div>
              <div class="field" id="grpProgAiBaseUrl" style="display:${savedCfg.provider === 'openai' || savedCfg.provider === 'ollama' ? '' : 'none'}"><label>Base URL</label><input id="inpProgAiBaseUrl" class="cell-manual" value="${esc(savedCfg.baseUrl || '')}" /></div>
              <div class="field" id="grpProgAiKey" style="display:${savedCfg.provider === 'gemini' || savedCfg.provider === 'openai' ? '' : 'none'}"><label>API Key (Session Only)</label><input type="password" id="inpProgAiKey" class="cell-manual" value="${esc(savedCfg.apiKey || '')}" /></div>
            </div>
            <div class="field" style="margin-bottom:12px">
              <label>Program Attainment Executive Conclusion <span class="badge-manual">AI Draft / Editable</span></label>
              <textarea id="txtProgAiConclusion" class="cell-manual" rows="3">${esc(ins.conclusion)}</textarea>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Outcome</th><th class="text-center">Overall</th><th class="text-center">Target</th><th class="text-center">Gap</th>
                    <th>Status / Priority</th><th>Weak Contributing Courses</th><th style="min-width:340px">AI Actionable Suggestion (Editable)</th>
                  </tr>
                </thead>
                <tbody>
                  ${ins.suggestions.map((sg, idx) => `
                    <tr>
                      <td class="mono"><strong>${esc(sg.code)}</strong></td>
                      <td class="text-center mono cell-auto">${fmt2(sg.overall)}</td>
                      <td class="text-center mono">${fmt2(sg.target)}</td>
                      <td class="text-center mono cell-auto" style="color:${sg.gap > 0 ? 'var(--danger)' : 'var(--success)'};font-weight:700">${sg.gap > 0 ? '+' + sg.gap.toFixed(2) : sg.gap.toFixed(2)}</td>
                      <td><span class="status-pill ${sg.status === 'Met' ? 'status-met' : 'status-not-met'}">${esc(sg.priority)}</span></td>
                      <td style="font-size:12px">${esc(sg.contributors)}</td>
                      <td><input class="cell-input cell-manual" data-prog-sug-idx="${idx}" value="${esc(sg.suggestion)}" /></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        `;
      })()}
      <!-- Criterion 3 Editable Formal Report Sheet (with College Name & Signatures) -->
      ${renderCrit3ReportCardHtml(programDataCache, r)}
    `;

    wireProgramAiInsightsEvents(programDataCache, r);
    wireCrit3ReportEvents(programDataCache, r);

    wireProgramBatchSelectors(() => switchModule('program'));

    // Cell click: drill-down + inline override + note + reset
    host.querySelectorAll('[data-cell-table]').forEach((td) => {
      td.addEventListener('click', () => {
        openCellDrilldownAndEditModal(td.dataset.cellTable, td.dataset.cellRow, td.dataset.cellCol);
      });
    });

    document.getElementById('btnProgRecalc').addEventListener('click', () => switchModule('program'));
    document.getElementById('btnProgResetAll').addEventListener('click', async () => {
      if (!confirm('Reset ALL cell overrides in Tables 3.8.1–3.8.3 back to computed values?')) return;
      await apiFetch('/api/overrides/reset', { method: 'POST', body: JSON.stringify({ batchId: selectedBatchId }) });
      switchModule('program');
    });

    document.getElementById('btnAddCustomRow').addEventListener('click', () => {
      openModal({
        title: 'Add Custom Row to Table 3.8.1',
        bodyHtml: `
          <div class="form-grid">
            <div class="field"><label>Semester</label><input id="crSem" value="VIII" /></div>
            <div class="field"><label>Course Code</label><input id="crCode" placeholder="23PRJ801" /></div>
            <div class="field"><label>Course Title</label><input id="crTitle" placeholder="Project / Seminar" /></div>
            <div class="field"><label>Credits</label><input type="number" id="crCr" value="4" /></div>
          </div>
        `,
        footerHtml: '<button class="btn btn-outline" id="crCan">Cancel</button><button class="btn btn-primary" id="crSave">Add Row</button>',
        onMount: () => {
          document.getElementById('crCan').addEventListener('click', closeModal);
          document.getElementById('crSave').addEventListener('click', async () => {
            await apiFetch('/api/program-structure', {
              method: 'POST',
              body: JSON.stringify({
                batchId: selectedBatchId, action: 'add_row', tableName: '3.8.1',
                semester: document.getElementById('crSem').value, code: document.getElementById('crCode').value,
                title: document.getElementById('crTitle').value, credits: Number(document.getElementById('crCr').value || 3),
              }),
            });
            closeModal();
            switchModule('program');
          });
        },
      });
    });

    document.getElementById('btnAddCustomCol').addEventListener('click', () => {
      const colId = prompt('Enter new outcome column ID (e.g., PSO3):');
      if (!colId) return;
      apiFetch('/api/program-structure', {
        method: 'POST',
        body: JSON.stringify({ batchId: selectedBatchId, action: 'add_col', colId: colId.trim(), title: colId.trim() }),
      }).then(() => switchModule('program'));
    });

    host.querySelectorAll('[data-del-crow]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        apiFetch('/api/program-structure', {
          method: 'POST',
          body: JSON.stringify({ batchId: selectedBatchId, action: 'remove_row', rowId: b.dataset.delCrow }),
        }).then(() => switchModule('program'));
      });
    });

    document.getElementById('btnAddSurvey').addEventListener('click', () => openSurveyEditorModal(null));
    host.querySelectorAll('[data-edit-srv]').forEach((b) => {
      b.addEventListener('click', () => {
        const sv = (programDataCache.surveys || []).find((x) => x.id === b.dataset.editSrv);
        openSurveyEditorModal(sv);
      });
    });
    host.querySelectorAll('[data-del-srv]').forEach((b) => {
      b.addEventListener('click', async () => {
        if (!confirm('Delete this survey?')) return;
        await apiFetch(`/api/surveys/${encodeURIComponent(b.dataset.delSrv)}`, { method: 'DELETE' });
        switchModule('program');
      });
    });

    document.getElementById('inpSurveyCsv').addEventListener('change', handleSurveyCsvImport);
    document.getElementById('btnProgExportXlsx').addEventListener('click', exportProgramAttainmentXlsx);
    document.getElementById('btnProgExportDocx').addEventListener('click', exportProgramAttainmentDocx);
    document.getElementById('btnProgPrint').addEventListener('click', () => window.print());
  }

  function openCellDrilldownAndEditModal(tableName, rowKey, col) {
    const r = rollupCache;
    let currentCell = null;
    let drillHtml = '';

    if (tableName === '3.8.1' && rowKey === 'direct_row') {
      currentCell = r.directSummary[col];
      const contributors = r.directBreakdown[col] || [];
      drillHtml = `
        <div class="formula-box-card">
          <strong>Drill-Down for ${esc(col)} Direct Attainment (${r.averagingMode === 'credit_weighted' ? 'Credit-Weighted' : 'Simple Average'}):</strong><br>
          ${contributors.length === 0 ? 'No courses address this outcome.' : contributors.map((c) => `
            <div>&bull; <strong>${esc(c.courseCode)}</strong> (${esc(c.courseTitle)}, Cr=${c.credits}): <strong>${fmt2(c.value)}</strong></div>
          `).join('')}
        </div>
      `;
    } else if (tableName === '3.8.1') {
      const row = r.courseRows.find((x) => x.rowKey === rowKey);
      currentCell = row?.cells[col];
      const sub = row?.submission;
      if (sub) {
        const matrix = sub.settings_snapshot?.mappingMatrix || {};
        const coRes = sub.co_results || [];
        const contrib = coRes.map((co) => {
          const m = Number(matrix[co.co_code]?.[col] || 0);
          return m > 0 ? `<div>&bull; ${esc(co.co_code)} (Overall=${fmt2(co.overall_level)}) &times; M=${m}</div>` : '';
        }).filter(Boolean).join('');
        drillHtml = `
          <div class="formula-box-card">
            <strong>Course Drill-Down: ${esc(row.courseCode)} &rarr; ${esc(col)}</strong><br>
            <code>PO_j = &Sigma;(CO_i &times; M_ij) / &Sigma;(M_ij)</code><br>
            ${contrib || 'No COs mapped to this outcome (blank cell).'}
          </div>
        `;
      }
    } else if (tableName === '3.8.2' && rowKey === 'indirect_row') {
      currentCell = r.indirectSummary[col];
    } else if (tableName === '3.8.2') {
      const sv = r.surveyRows.find((x) => x.rowKey === rowKey);
      currentCell = sv?.cells[col];
    } else if (tableName === '3.8.3') {
      const o = r.overallTable[col];
      currentCell = {
        rawVal: rowKey === 'target_row' ? r.poTarget : o.rawOverall,
        effectiveVal: rowKey === 'target_row' ? o.target : o.overall,
        overridden: o.overridden,
        overrideReason: o.overrideReason,
        note: o.note,
      };
      drillHtml = `
        <div class="formula-box-card">
          <strong>Overall ${esc(col)} Computation:</strong><br>
          Direct = <strong>${fmt2(o.direct)}</strong>, Indirect = <strong>${fmt2(o.indirect)}</strong><br>
          <code>Overall = ${r.directWeight} &times; Direct + ${r.indirectWeight} &times; Indirect = ${fmt2(o.rawOverall)}</code>
        </div>
      `;
    }

    const cellKey = `${rowKey}:${col}`;
    const effVal = currentCell?.effectiveVal ?? '';
    openModal({
      title: `Table ${tableName} — Cell ${col} (${rowKey})`,
      bodyHtml: `
        ${drillHtml}
        <div class="form-grid">
          <div class="field"><label>Computed / Base Value</label><input value="${currentCell?.rawVal ?? 'Blank'}" disabled /></div>
          <div class="field"><label>New Value (leave blank to clear)</label><input type="number" step="0.01" min="0" max="3" id="ovNewVal" value="${effVal !== null ? effVal : ''}" /></div>
        </div>
        <div class="field" style="margin-top:10px">
          <label>Reason for Override (Required to save override; logged to Audit Log)</label>
          <input id="ovReason" value="${esc(currentCell?.overrideReason || '')}" placeholder="e.g., Verified against revised departmental moderation sheet" />
        </div>
        <div class="field" style="margin-top:10px">
          <label>Cell Note (Optional)</label>
          <input id="ovNote" value="${esc(currentCell?.note || '')}" placeholder="Reviewer note..." />
        </div>
      `,
      footerHtml: `
        ${currentCell?.overridden ? '<button class="btn btn-danger-outline" id="ovReset">Reset Cell</button>' : ''}
        <button class="btn btn-outline" id="ovSaveNote">Save Note Only</button>
        <button class="btn btn-primary" id="ovSave">Save Override</button>
      `,
      onMount: () => {
        document.getElementById('ovSave').addEventListener('click', async () => {
          const reason = document.getElementById('ovReason').value.trim();
          if (!reason) return showToast('Reason is mandatory when overriding a cell.');
          try {
            await apiFetch('/api/overrides', {
              method: 'POST',
              body: JSON.stringify({
                batchId: selectedBatchId, tableName, cellKey,
                oldVal: currentCell?.rawVal ?? '',
                newVal: document.getElementById('ovNewVal').value,
                reason,
              }),
            });
            const note = document.getElementById('ovNote').value.trim();
            if (note) {
              await apiFetch('/api/cell-notes', { method: 'PUT', body: JSON.stringify({ batchId: selectedBatchId, tableName, cellKey, note }) });
            }
            closeModal();
            switchModule('program');
            showToast('Cell override saved & logged.');
          } catch (err) { showToast(err.message); }
        });

        document.getElementById('ovSaveNote').addEventListener('click', async () => {
          await apiFetch('/api/cell-notes', {
            method: 'PUT',
            body: JSON.stringify({ batchId: selectedBatchId, tableName, cellKey, note: document.getElementById('ovNote').value.trim() }),
          });
          closeModal();
          switchModule('program');
        });

        const rstBtn = document.getElementById('ovReset');
        if (rstBtn) {
          rstBtn.addEventListener('click', async () => {
            await apiFetch('/api/overrides/reset', { method: 'POST', body: JSON.stringify({ batchId: selectedBatchId, tableName, cellKey }) });
            closeModal();
            switchModule('program');
          });
        }
      },
    });
  }

  function openSurveyEditorModal(existing) {
    const cols = rollupCache.columns;
    const sv = existing || { id: '', name: '', survey_type: 'other', respondents: 50, scale_max: 3, scores: {} };
    openModal({
      title: existing ? `Edit Survey: ${sv.name}` : 'Add Indirect Program Survey (1–3 Scale)',
      bodyHtml: `
        <div class="form-grid" style="margin-bottom:10px">
          <div class="field"><label>Survey Name</label><input id="svName" value="${esc(sv.name)}" placeholder="e.g., Graduate Exit Survey" /></div>
          <div class="field">
            <label>Survey Type</label>
            <select id="svType">
              <option value="graduate_exit" ${sv.survey_type === 'graduate_exit' ? 'selected' : ''}>Graduate Exit Survey</option>
              <option value="alumni" ${sv.survey_type === 'alumni' ? 'selected' : ''}>Alumni Survey</option>
              <option value="employer" ${sv.survey_type === 'employer' ? 'selected' : ''}>Employer Survey</option>
              <option value="other" ${sv.survey_type === 'other' ? 'selected' : ''}>Other Survey</option>
            </select>
          </div>
          <div class="field"><label>Number of Respondents</label><input type="number" min="0" id="svResp" value="${esc(sv.respondents)}" /></div>
          <div class="field">
            <label>Input Scale</label>
            <select id="svScale">
              <option value="3" ${Number(sv.scale_max) !== 5 ? 'selected' : ''}>1–3 Scale (NBA Direct)</option>
              <option value="5" ${Number(sv.scale_max) === 5 ? 'selected' : ''}>1–5 Scale (Auto-normalized to 3)</option>
            </select>
          </div>
        </div>
        <div class="form-grid">
          ${cols.map((c) => `
            <div class="field"><label>${esc(c)} Score</label><input type="number" step="0.01" min="0" max="5" data-sv-col="${esc(c)}" value="${esc(sv.scores?.[c] ?? '')}" /></div>
          `).join('')}
        </div>
      `,
      footerHtml: '<button class="btn btn-outline" id="svCan">Cancel</button><button class="btn btn-primary" id="svSave">Save Survey</button>',
      onMount: () => {
        document.getElementById('svCan').addEventListener('click', closeModal);
        document.getElementById('svSave').addEventListener('click', async () => {
          const scores = {};
          document.querySelectorAll('[data-sv-col]').forEach((inp) => {
            if (inp.value !== '') scores[inp.dataset.svCol] = Number(inp.value);
          });
          try {
            await apiFetch('/api/surveys', {
              method: 'POST',
              body: JSON.stringify({
                id: sv.id, batchId: selectedBatchId,
                name: document.getElementById('svName').value.trim(),
                surveyType: document.getElementById('svType').value,
                respondents: Number(document.getElementById('svResp').value || 0),
                scaleMax: Number(document.getElementById('svScale').value || 3),
                scores,
              }),
            });
            closeModal();
            switchModule('program');
          } catch (err) { showToast(err.message); }
        });
      },
    });
  }

  function handleSurveyCsvImport(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const rows = XLSX.parseDelimitedText(reader.result);
      if (rows.length < 2) return showToast('CSV requires header + at least 1 survey row.');
      const headers = rows[0].map((h) => String(h || '').trim());
      for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        const name = String(row[0] || '').trim();
        if (!name) continue;
        const surveyType = String(row[1] || 'other').trim().toLowerCase();
        const respondents = Number(row[2] || 0);
        const scores = {};
        for (let c = 3; c < headers.length; c++) {
          const colId = headers[c].toUpperCase();
          if (row[c] !== undefined && String(row[c]).trim() !== '') {
            scores[colId] = Number(row[c]);
          }
        }
        await apiFetch('/api/surveys', {
          method: 'POST',
          body: JSON.stringify({ batchId: selectedBatchId, name, surveyType, respondents, scaleMax: 3, scores }),
        });
      }
      e.target.value = '';
      showToast('Imported surveys from CSV.');
      switchModule('program');
    };
    reader.readAsText(file);
  }

  function buildProgramInsightsPayload(progData, r) {
    const cols = r.columns || [];
    const batchLabel = progData.batch?.label || '';
    const deptName = progData.program?.department || progData.program?.name || '';
    const outcomes = cols.map((c) => {
      const ov = r.overallTable[c] || {};
      const tg = Number(ov.target ?? r.poTarget ?? 2);
      const contribs = (r.directBreakdown?.[c] || [])
        .filter((x) => x.value !== null && x.value < tg)
        .sort((a, b) => a.value - b.value)
        .slice(0, 3)
        .map((x) => `${x.courseCode} (${Number(x.value).toFixed(2)})`)
        .join(', ');
      return {
        code: c,
        title: c.startsWith('PSO') ? (progData.program?.psos?.find((p) => p.id === c)?.title || c) : c,
        direct: ov.direct,
        indirect: ov.indirect,
        overall: ov.overall,
        target: tg,
        gap: ov.gap,
        contributors: contribs,
      };
    });
    return {
      scope: 'program',
      contextLabel: `${deptName} (Batch ${batchLabel})`,
      target: Number(r.poTarget || 2),
      outcomes,
    };
  }

  function getProgramInsights(progData, r) {
    if (programInsightsCache[selectedBatchId]) return programInsightsCache[selectedBatchId];
    const mapper = window.AI_WK_MAPPER;
    const payload = buildProgramInsightsPayload(progData, r);
    const ins = mapper ? mapper.generatePoPsoInsightsOffline(payload) : { provider: 'Offline', conclusion: '', suggestions: [] };
    programInsightsCache[selectedBatchId] = ins;
    return ins;
  }

  function wireProgramAiInsightsEvents(progData, r) {
    const sel = document.getElementById('selProgAiProvider');
    const creds = document.getElementById('progAiLlmCreds');
    const baseWrap = document.getElementById('grpProgAiBaseUrl');
    const keyWrap = document.getElementById('grpProgAiKey');
    if (sel) {
      sel.addEventListener('change', () => {
        const p = sel.value;
        if (creds) creds.style.display = p === 'offline' ? 'none' : '';
        if (baseWrap) baseWrap.style.display = (p === 'openai' || p === 'ollama') ? '' : 'none';
        if (keyWrap) keyWrap.style.display = (p === 'gemini' || p === 'openai') ? '' : 'none';
      });
    }

    document.getElementById('txtProgAiConclusion')?.addEventListener('input', (e) => {
      const ins = getProgramInsights(progData, r);
      ins.conclusion = e.target.value;
    });

    document.querySelectorAll('[data-prog-sug-idx]').forEach((inp) => {
      inp.addEventListener('input', (e) => {
        const ins = getProgramInsights(programDataCache, r);
        const idx = Number(e.target.dataset.progSugIdx);
        if (ins.suggestions[idx]) ins.suggestions[idx].suggestion = e.target.value;
      });
    });

    document.getElementById('btnRunProgAiInsights')?.addEventListener('click', async () => {
      const mapper = window.AI_WK_MAPPER;
      if (!mapper) return showToast('AI module unavailable.');
      const provider = sel ? sel.value : 'offline';
      const cfg = {
        provider,
        model: document.getElementById('inpProgAiModel')?.value?.trim() || '',
        baseUrl: document.getElementById('inpProgAiBaseUrl')?.value?.trim() || '',
        apiKey: document.getElementById('inpProgAiKey')?.value?.trim() || '',
      };
      sessionStorage.setItem('copo_ai_cfg', JSON.stringify(cfg));
      try {
        showToast('Generating AI PO/PSO conclusion & suggestions...');
        const res = await mapper.runAiPoPsoInsights({ ...cfg, ...buildProgramInsightsPayload(progData, r) });
        programInsightsCache[selectedBatchId] = res;
        switchModule('program');
        showToast(`AI Conclusion & PO/PSO Suggestions updated via ${res.provider}.`);
      } catch (err) {
        showToast(err.message);
      }
    });

    document.getElementById('btnPushInsightsToC8')?.addEventListener('click', async () => {
      try {
        const ins = getProgramInsights(programDataCache, r);
        const c8Res = await apiFetch(`/api/criterion8?batchId=${encodeURIComponent(selectedBatchId)}`);
        const data = c8Res.criterion8?.data || buildDefaultCriterion8Data(progData, r);
        const sugByCode = new Map((ins.suggestions || []).map((s) => [s.code, s.suggestion]));
        (data.s812Rows || []).forEach((row) => {
          if (sugByCode.has(row.outcome)) row.action = sugByCode.get(row.outcome);
        });
        data.s812Narrative = ins.conclusion;
        await apiFetch('/api/criterion8', {
          method: 'PUT',
          body: JSON.stringify({ batchId: selectedBatchId, data }),
        });
        criterion8Cache = data;
        showToast('Pushed AI Conclusion & Flagged PO/PSO Suggestions into Criterion 8 (8.1.2).');
      } catch (err) {
        showToast(err.message);
      }
    });
  }

  // ---------- Editable Criterion 3 Report (College Name + Tables 3.8.1–3.8.3 + AI Conclusion + Signatures) ----------

  function getCrit3ReportMeta(progData, r) {
    const bid = selectedBatchId || 'default';
    if (!programReportMetaCache[bid]) {
      const deptName = progData?.program?.department || '';
      const progName = progData?.program?.name || '';
      const batchLabel = progData?.batch?.label || '';
      const cay = progData?.batch?.cay || '2025-26';
      const ins = getProgramInsights(progData, r);
      const flaggedSugs = (ins.suggestions || []).filter((s) => s.status === 'Not met' || s.priority.startsWith('Monitor'));
      const sugBullets = flaggedSugs.length
        ? `\n\nRecommended Action Plan for Priority Outcomes:\n${flaggedSugs.map((s) => `• ${s.code} (Overall ${fmt2(s.overall)} vs Target ${fmt2(s.target)}): ${s.suggestion}`).join('\n')}`
        : '';
      programReportMetaCache[bid] = {
        collegeName: 'SRINIVASA RAMANUJAN INSTITUTE OF TECHNOLOGY (AUTONOMOUS)',
        reportTitle: 'NBA 2024 UG TIER-I SAR — CRITERION 3 (PROGRAM PO & PSO ATTAINMENT REPORT)',
        subtitle: `${deptName} · ${progName}`,
        batchCay: `Batch ${batchLabel} · CAY ${cay}`,
        reportDate: new Date().toISOString().slice(0, 10),
        sig1Role: 'Program / NBA Coordinator',
        sig1Name: currentUser?.name || '',
        sig2Role: 'Head of Department (HOD)',
        sig2Name: '',
        sig3Role: 'Principal / Dean Academics',
        sig3Name: '',
        narrative: `${ins.conclusion || ''}${sugBullets}`.trim(),
      };
    }
    return programReportMetaCache[bid];
  }

  function buildCrit3ReportSheetInnerHtml(progData, r) {
    const m = getCrit3ReportMeta(progData, r);
    const cols = r.columns || [];
    const ins = getProgramInsights(progData, r);

    return `
      <div class="report-header">
        <h2 id="c3PrevInst">${esc(m.collegeName)}</h2>
        <p id="c3PrevSub">${esc(m.subtitle)} &middot; <span id="c3PrevAy">${esc(m.batchCay)}</span></p>
        <p id="c3PrevTitle" style="font-weight:700;color:#f36f21;margin-top:6px">${esc(m.reportTitle)}</p>
      </div>

      <div class="report-section report-section-tight">
        <h3>1. Program &amp; Criterion 3 Attainment Rubric Parameters</h3>
        <table>
          <tbody>
            <tr>
              <th>Institution</th><td id="c3CellInst">${esc(m.collegeName)}</td>
              <th>Department &amp; Program</th><td id="c3CellSub">${esc(m.subtitle)}</td>
            </tr>
            <tr>
              <th>Batch / CAY</th><td id="c3CellAy">${esc(m.batchCay)}</td>
              <th>Report Date</th><td id="c3CellDate">${esc(m.reportDate)}</td>
            </tr>
            <tr>
              <th>Overall Formula</th><td><code>Overall = ${r.directWeight} &times; Direct + ${r.indirectWeight} &times; Indirect</code></td>
              <th>Target &amp; Averaging</th><td>Target PO/PSO &ge; ${fmt2(r.poTarget)} &nbsp;|&nbsp; Mode: ${r.averagingMode === 'credit_weighted' ? 'Credit-Weighted' : 'Simple Average'}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="report-section">
        <h3>2. Table 3.8.1: Direct Attainment of POs and PSOs (Course-Wise Summary)</h3>
        <table>
          <thead>
            <tr>
              <th>Sem</th><th>Course Code</th><th>Course Title</th><th class="text-center">Cr</th>
              ${cols.map((c) => `<th class="text-center">${esc(c)}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${r.courseRows.map((row) => `
              <tr>
                <td class="text-center">${esc(row.semester)}</td>
                <td class="mono"><strong>${esc(row.courseCode)}</strong></td>
                <td>${esc(row.courseTitle)}</td>
                <td class="text-center mono">${esc(row.credits)}</td>
                ${cols.map((c) => `<td class="text-center mono">${row.cells[c].effectiveVal === null ? '—' : fmt2(row.cells[c].effectiveVal)}</td>`).join('')}
              </tr>
            `).join('')}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="4"><strong>Direct Attainment</strong></td>
              ${cols.map((c) => `<td class="text-center mono"><strong>${fmt2(r.directSummary[c].effectiveVal)}</strong></td>`).join('')}
            </tr>
          </tfoot>
        </table>
      </div>

      <div class="report-section">
        <h3>3. Table 3.8.2: Indirect Attainment of POs and PSOs (Stakeholder Surveys)</h3>
        <table>
          <thead>
            <tr>
              <th>Survey Name</th><th>Type</th><th class="text-center">Respondents</th>
              ${cols.map((c) => `<th class="text-center">${esc(c)}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${r.surveyRows.map((sv) => `
              <tr>
                <td><strong>${esc(sv.name)}</strong></td>
                <td>${esc(sv.surveyType)}</td>
                <td class="text-center mono">${esc(sv.respondents)}</td>
                ${cols.map((c) => `<td class="text-center mono">${fmt2(sv.cells[c].effectiveVal)}</td>`).join('')}
              </tr>
            `).join('')}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="3"><strong>Indirect Attainment</strong></td>
              ${cols.map((c) => `<td class="text-center mono"><strong>${fmt2(r.indirectSummary[c].effectiveVal)}</strong></td>`).join('')}
            </tr>
          </tfoot>
        </table>
      </div>

      <div class="report-section">
        <h3>4. Table 3.8.3: Overall PO &amp; PSO Attainment Summary, Gap &amp; Status</h3>
        <table>
          <thead>
            <tr>
              <th>Metric</th>
              ${cols.map((c) => `<th class="text-center">${esc(c)}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            <tr><td>Direct Attainment</td>${cols.map((c) => `<td class="text-center mono">${fmt2(r.overallTable[c].direct)}</td>`).join('')}</tr>
            <tr><td>Indirect Attainment</td>${cols.map((c) => `<td class="text-center mono">${fmt2(r.overallTable[c].indirect)}</td>`).join('')}</tr>
            <tr style="background:#fff7ed;font-weight:700"><td>Overall Attainment</td>${cols.map((c) => `<td class="text-center mono"><strong>${fmt2(r.overallTable[c].overall)}</strong></td>`).join('')}</tr>
            <tr><td>Target Level</td>${cols.map((c) => `<td class="text-center mono">${fmt2(r.overallTable[c].target)}</td>`).join('')}</tr>
            <tr><td>Gap (Target &minus; Overall)</td>${cols.map((c) => { const g = r.overallTable[c].gap; return `<td class="text-center mono" style="color:${g > 0 ? '#b91c1c' : '#15803d'};font-weight:700">${g === null ? '—' : g.toFixed(2)}</td>`; }).join('')}</tr>
            <tr><td>Target Status</td>${cols.map((c) => { const st = r.overallTable[c].status; return `<td class="text-center" style="font-weight:700;color:${st === 'Not met' ? '#b91c1c' : '#15803d'}">${esc(st)}</td>`; }).join('')}</tr>
          </tbody>
        </table>
      </div>

      <div class="report-section">
        <h3>5. Criterion 3 Conclusion &amp; Actionable Recommendations (Inline Editable)</h3>
        <div id="c3ReportNarrativeEdit" contenteditable="true" style="background:#fefce8;border:1px solid #ca8a04;border-radius:8px;padding:10px 12px;font-size:12.5px;white-space:pre-line;line-height:1.5;min-height:90px">${esc(m.narrative)}</div>
        ${(ins.suggestions && ins.suggestions.length) ? `
          <table style="margin-top:10px">
            <thead><tr><th>Outcome</th><th class="text-center">Overall</th><th class="text-center">Gap</th><th>Priority</th><th>Recommended Action</th></tr></thead>
            <tbody>
              ${ins.suggestions.filter((s) => s.status === 'Not met' || s.priority.startsWith('Monitor')).map((sg) => `
                <tr>
                  <td class="mono"><strong>${esc(sg.code)}</strong></td>
                  <td class="text-center mono">${fmt2(sg.overall)}</td>
                  <td class="text-center mono">${sg.gap > 0 ? '+' + sg.gap.toFixed(2) : sg.gap.toFixed(2)}</td>
                  <td>${esc(sg.priority)}</td>
                  <td>${esc(sg.suggestion)}</td>
                </tr>
              `).join('') || '<tr><td colspan="5" class="text-center">All POs &amp; PSOs attained above benchmark.</td></tr>'}
            </tbody>
          </table>
        ` : ''}
      </div>

      <div class="sig-grid">
        <div class="sig-box"><span id="c3PrevSig1Role">${esc(m.sig1Role)}</span><br><span id="c3PrevSig1Name" style="font-weight:400">${esc(m.sig1Name)}</span></div>
        <div class="sig-box"><span id="c3PrevSig2Role">${esc(m.sig2Role)}</span><br><span id="c3PrevSig2Name" style="font-weight:400">${esc(m.sig2Name)}</span></div>
        <div class="sig-box"><span id="c3PrevSig3Role">${esc(m.sig3Role)}</span><br><span id="c3PrevSig3Name" style="font-weight:400">${esc(m.sig3Name)}</span></div>
      </div>
    `;
  }

  function renderCrit3ReportCardHtml(progData, r) {
    const m = getCrit3ReportMeta(progData, r);
    return `
      <div class="card" id="crit3ReportCard">
        <div class="card-header no-print">
          <div>
            <h2>Editable Criterion 3 Formal Attainment Report (College Header &amp; Signatures)</h2>
            <p class="card-subtitle">Edit the institution header, academic year, signatories, and conclusion inline below before downloading DOCX, HTML, or Print/PDF.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm btn-outline" id="btnSyncCrit3Report">Sync Latest Data &amp; AI Conclusion</button>
            <button class="btn btn-sm btn-secondary" id="btnCrit3RepDocx">Download Criterion 3 Report (.docx)</button>
            <button class="btn btn-sm btn-outline" id="btnCrit3RepHtml">Download HTML</button>
            <button class="btn btn-sm btn-accent" id="btnCrit3RepPrint">Print / PDF</button>
          </div>
        </div>

        <div class="form-grid no-print" style="margin-bottom:14px;padding:12px;background:#fafafa;border:1px solid var(--border);border-radius:8px">
          <div class="field" style="grid-column:span 2"><label>College / Institution Name</label><input id="c3RepInst" class="cell-manual" value="${esc(m.collegeName)}" /></div>
          <div class="field" style="grid-column:span 2"><label>Report Banner Title</label><input id="c3RepTitle" class="cell-manual" value="${esc(m.reportTitle)}" /></div>
          <div class="field"><label>Department &amp; Program</label><input id="c3RepProg" class="cell-manual" value="${esc(m.subtitle)}" /></div>
          <div class="field"><label>Batch / Academic Year (CAY)</label><input id="c3RepAy" class="cell-manual" value="${esc(m.batchCay)}" /></div>
          <div class="field"><label>Report Date</label><input type="date" id="c3RepDate" class="cell-manual" value="${esc(m.reportDate)}" /></div>
          <div class="field"><label>Signatory 1 Designation</label><input id="c3Sig1Role" class="cell-manual" value="${esc(m.sig1Role)}" /></div>
          <div class="field"><label>Signatory 1 Name</label><input id="c3Sig1Name" class="cell-manual" value="${esc(m.sig1Name)}" placeholder="Coordinator Name" /></div>
          <div class="field"><label>Signatory 2 Designation</label><input id="c3Sig2Role" class="cell-manual" value="${esc(m.sig2Role)}" /></div>
          <div class="field"><label>Signatory 2 Name</label><input id="c3Sig2Name" class="cell-manual" value="${esc(m.sig2Name)}" placeholder="HOD Name" /></div>
          <div class="field"><label>Signatory 3 Designation</label><input id="c3Sig3Role" class="cell-manual" value="${esc(m.sig3Role)}" /></div>
          <div class="field"><label>Signatory 3 Name</label><input id="c3Sig3Name" class="cell-manual" value="${esc(m.sig3Name)}" placeholder="Principal / Dean Name" /></div>
        </div>

        <div class="report-sheet" id="crit3ReportSheet">
          ${buildCrit3ReportSheetInnerHtml(progData, r)}
        </div>
      </div>
    `;
  }

  function wireCrit3ReportEvents(progData, r) {
    const m = getCrit3ReportMeta(progData, r);
    const bindField = (inputId, prop, domIds = []) => {
      const el = document.getElementById(inputId);
      if (!el) return;
      el.addEventListener('input', () => {
        m[prop] = el.value;
        domIds.forEach((did) => {
          const target = document.getElementById(did);
          if (target) target.textContent = el.value;
        });
      });
    };

    bindField('c3RepInst', 'collegeName', ['c3PrevInst', 'c3CellInst']);
    bindField('c3RepTitle', 'reportTitle', ['c3PrevTitle']);
    bindField('c3RepProg', 'subtitle', ['c3CellSub']);
    bindField('c3RepAy', 'batchCay', ['c3PrevAy', 'c3CellAy']);
    bindField('c3RepDate', 'reportDate', ['c3CellDate']);
    bindField('c3Sig1Role', 'sig1Role', ['c3PrevSig1Role']);
    bindField('c3Sig1Name', 'sig1Name', ['c3PrevSig1Name']);
    bindField('c3Sig2Role', 'sig2Role', ['c3PrevSig2Role']);
    bindField('c3Sig2Name', 'sig2Name', ['c3PrevSig2Name']);
    bindField('c3Sig3Role', 'sig3Role', ['c3PrevSig3Role']);
    bindField('c3Sig3Name', 'sig3Name', ['c3PrevSig3Name']);

    document.getElementById('c3RepProg')?.addEventListener('input', () => {
      const sub = document.getElementById('c3PrevSub');
      if (sub) sub.innerHTML = `${esc(m.subtitle)} &middot; <span id="c3PrevAy">${esc(m.batchCay)}</span>`;
    });

    const narEl = document.getElementById('c3ReportNarrativeEdit');
    if (narEl) {
      narEl.addEventListener('input', () => { m.narrative = narEl.innerText; });
    }

    document.getElementById('btnSyncCrit3Report')?.addEventListener('click', () => {
      const ins = getProgramInsights(progData, r);
      const flaggedSugs = (ins.suggestions || []).filter((s) => s.status === 'Not met' || s.priority.startsWith('Monitor'));
      const sugBullets = flaggedSugs.length
        ? `\n\nRecommended Action Plan for Priority Outcomes:\n${flaggedSugs.map((s) => `• ${s.code} (Overall ${fmt2(s.overall)} vs Target ${fmt2(s.target)}): ${s.suggestion}`).join('\n')}`
        : '';
      m.narrative = `${ins.conclusion || ''}${sugBullets}`.trim();
      const sheet = document.getElementById('crit3ReportSheet');
      if (sheet) {
        sheet.innerHTML = buildCrit3ReportSheetInnerHtml(progData, r);
        const newNar = document.getElementById('c3ReportNarrativeEdit');
        if (newNar) newNar.addEventListener('input', () => { m.narrative = newNar.innerText; });
      }
      showToast('Criterion 3 Report synced with latest tables & AI conclusion.');
    });

    document.getElementById('btnCrit3RepDocx')?.addEventListener('click', exportProgramAttainmentDocx);

    document.getElementById('btnCrit3RepHtml')?.addEventListener('click', () => {
      const sheet = document.getElementById('crit3ReportSheet');
      if (!sheet) return;
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>Criterion 3 Report - ${esc(m.batchCay)}</title><style>body{font-family:Segoe UI,Arial,sans-serif;padding:24px;color:#111}table{width:100%;border-collapse:collapse;margin:10px 0;font-size:12px}th,td{border:1px solid #222;padding:5px 7px}th{background:#111;color:#fff}.report-header{text-align:center;border-bottom:2px solid #f36f21;padding-bottom:10px;margin-bottom:14px}.sig-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px;margin-top:42px;text-align:center}.sig-box{border-top:1px solid #111;padding-top:6px;font-weight:600;font-size:12px}</style></head><body>${sheet.innerHTML}</body></html>`;
      const batchLabel = progData.batch?.label || 'batch';
      downloadFile(`SRIT_${batchLabel}_Criterion3_Report.html`, html, 'text/html');
      showToast('Downloaded standalone Criterion 3 HTML Report.');
    });

    document.getElementById('btnCrit3RepPrint')?.addEventListener('click', () => {
      document.body.classList.add('print-crit3-only');
      const cleanup = () => {
        document.body.classList.remove('print-crit3-only');
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup);
      setTimeout(() => window.print(), 80);
    });
  }

  // ---------- Program Attainment Live-Formula Excel & DOCX Exports ----------

  function exportProgramAttainmentXlsx() {
    const r = rollupCache;
    const cols = r.columns;
    const batchLabel = programDataCache.batch?.label || '';
    const deptName = programDataCache.program?.department || '';

    // Sheet 1: Table 3.8.1 with LIVE Excel formulas
    const t1HeaderRow = ['Semester', 'Course Code', 'Course Title', 'Credits', ...cols];
    const t1StartDataRow = 4; // Row 1 title, Row 2 blank, Row 3 header, Row 4+ courses
    const t1CourseRows = r.courseRows.map((row) => [
      row.semester, row.courseCode, row.courseTitle, row.credits,
      ...cols.map((col) => row.cells[col].effectiveVal === null ? '' : row.cells[col].effectiveVal),
    ]);
    const t1EndDataRow = Math.max(t1StartDataRow, t1StartDataRow + t1CourseRows.length - 1);
    const t1SummaryRowNum = t1EndDataRow + 1;
    const t1SummaryRow = [
      'Direct Attainment', '', '', '',
      ...cols.map((col, idx) => {
        const colL = XLSX.idxToColLetters(4 + idx);
        const range = `${colL}${t1StartDataRow}:${colL}${t1EndDataRow}`;
        const f = r.averagingMode === 'credit_weighted'
          ? `IF(SUMIF(${range},">0",$D$${t1StartDataRow}:$D$${t1EndDataRow})=0,"",ROUND(SUMPRODUCT(${range},$D$${t1StartDataRow}:$D$${t1EndDataRow})/SUMIF(${range},">0",$D$${t1StartDataRow}:$D$${t1EndDataRow}),2))`
          : `IF(COUNT(${range})=0,"",ROUND(AVERAGE(${range}),2))`;
        return { f, v: r.directSummary[col].effectiveVal ?? '', s: 2 };
      }),
    ];

    const sheet381 = [
      [`SRIT — Table 3.8.1 Direct Attainment (${deptName}, Batch ${batchLabel})`],
      [],
      t1HeaderRow,
      ...t1CourseRows,
      t1SummaryRow,
    ];

    // Sheet 2: Table 3.8.2 with LIVE Excel formulas
    const t2HeaderRow = ['Survey Name', 'Type', 'Respondents', ...cols];
    const t2StartDataRow = 4;
    const t2Rows = r.surveyRows.map((sv) => [
      sv.name, sv.surveyType, sv.respondents,
      ...cols.map((col) => sv.cells[col].effectiveVal === null ? '' : sv.cells[col].effectiveVal),
    ]);
    const t2EndDataRow = Math.max(t2StartDataRow, t2StartDataRow + t2Rows.length - 1);
    const t2SummaryRowNum = t2EndDataRow + 1;
    const t2SummaryRow = [
      'Indirect Attainment', '', '',
      ...cols.map((col, idx) => {
        const colL = XLSX.idxToColLetters(3 + idx);
        const range = `${colL}${t2StartDataRow}:${colL}${t2EndDataRow}`;
        return { f: `IF(COUNT(${range})=0,"",ROUND(AVERAGE(${range}),2))`, v: r.indirectSummary[col].effectiveVal ?? '', s: 2 };
      }),
    ];

    const sheet382 = [
      [`SRIT — Table 3.8.2 Indirect Attainment (${deptName}, Batch ${batchLabel})`],
      [],
      t2HeaderRow,
      ...t2Rows,
      t2SummaryRow,
    ];

    // Sheet 3: Table 3.8.3 with LIVE cross-sheet formulas
    const sheet383 = [
      [`SRIT — Table 3.8.3 Overall PO & PSO Attainment (${deptName}, Batch ${batchLabel})`],
      ['Direct Weight (a)', r.directWeight, 'Indirect Weight (b)', r.indirectWeight, 'Target', r.poTarget],
      ['Metric', ...cols],
      [
        'Direct Attainment',
        ...cols.map((col, idx) => {
          const cL1 = XLSX.idxToColLetters(4 + idx);
          return { f: `'3_8_1_Direct'!${cL1}${t1SummaryRowNum}`, v: r.overallTable[col].direct ?? '' };
        }),
      ],
      [
        'Indirect Attainment',
        ...cols.map((col, idx) => {
          const cL2 = XLSX.idxToColLetters(3 + idx);
          return { f: `'3_8_2_Indirect'!${cL2}${t2SummaryRowNum}`, v: r.overallTable[col].indirect ?? '' };
        }),
      ],
      [
        'Overall Attainment',
        ...cols.map((col, idx) => {
          const cL = XLSX.idxToColLetters(1 + idx);
          return {
            f: `IF(AND(${cL}4="",${cL}5=""),"",IF(${cL}5="",${cL}4,IF(${cL}4="",${cL}5,ROUND($B$2*${cL}4+$D$2*${cL}5,2))))`,
            v: r.overallTable[col].overall ?? '', s: 2,
          };
        }),
      ],
      ['Target', ...cols.map((col) => r.overallTable[col].target)],
      [
        'Gap (Target - Overall)',
        ...cols.map((col, idx) => {
          const cL = XLSX.idxToColLetters(1 + idx);
          return { f: `IF(${cL}6="","",ROUND(${cL}7-${cL}6,2))`, v: r.overallTable[col].gap ?? '' };
        }),
      ],
      [
        'Status',
        ...cols.map((col, idx) => {
          const cL = XLSX.idxToColLetters(1 + idx);
          return { f: `IF(${cL}8="","Unmapped",IF(${cL}8>0,"Not met","Met"))`, v: r.overallTable[col].status };
        }),
      ],
    ];

    const ins = getProgramInsights(programDataCache, r);
    const sheetAi = [
      [`SRIT — AI Conclusion & PO/PSO Improvement Suggestions (${deptName}, Batch ${batchLabel})`],
      ['Executive Conclusion', ins.conclusion || ''],
      [],
      ['Outcome', 'Overall', 'Target', 'Gap', 'Priority', 'Weak Contributing Courses', 'AI Suggestion'],
      ...(ins.suggestions || []).map((sg) => [sg.code, sg.overall, sg.target, sg.gap, sg.priority, sg.contributors, sg.suggestion]),
    ];

    const blob = XLSX.buildXlsxBlob([
      { name: '3_8_1_Direct', rows: sheet381, headerRowsCount: 3 },
      { name: '3_8_2_Indirect', rows: sheet382, headerRowsCount: 3 },
      { name: '3_8_3_Overall', rows: sheet383, headerRowsCount: 3 },
      { name: 'AI_Conclusion_Suggestions', rows: sheetAi, headerRowsCount: 4 },
    ]);
    downloadFile(`SRIT_${batchLabel}_Criterion3_Tables_3_8_1_to_3_8_3.xlsx`, blob);
    showToast('Exported Criterion 3 Workbook (.xlsx) with live Excel formulas.');
  }

  function exportProgramAttainmentDocx() {
    const r = rollupCache;
    const cols = r.columns;
    const batchLabel = programDataCache.batch?.label || '';
    const m = getCrit3ReportMeta(programDataCache, r);
    const ins = getProgramInsights(programDataCache, r);
    const sigLine = (roleLabel, nameVal) => nameVal ? `${roleLabel} (${nameVal})` : roleLabel;

    const blob = XLSX.buildDocxBlob({
      title: m.collegeName || 'SRINIVASA RAMANUJAN INSTITUTE OF TECHNOLOGY (AUTONOMOUS)',
      subtitle: `${m.subtitle} · ${m.batchCay} · Date: ${m.reportDate}`,
      tagline: m.reportTitle || 'NBA 2024 UG TIER-I SAR — CRITERION 3 (TABLES 3.8.1, 3.8.2 & 3.8.3)',
      sections: [
        {
          heading: 'Table 3.8.1: Direct Attainment of POs and PSOs',
          table: {
            headers: ['Sem', 'Course', 'Cr', ...cols.map((c) => ({ text: c, align: 'center' }))],
            rows: r.courseRows.map((row) => [
              row.semester, row.courseCode, String(row.credits),
              ...cols.map((c) => ({ text: fmt2(row.cells[c].effectiveVal), align: 'center' })),
            ]),
            footers: [[{ text: 'Direct Attainment', colSpan: 3 }, ...cols.map((c) => ({ text: fmt2(r.directSummary[c].effectiveVal), align: 'center', bold: true }))]],
          },
        },
        {
          heading: 'Table 3.8.2: Indirect Attainment of POs and PSOs (Surveys)',
          table: {
            headers: ['Survey', 'Respondents', ...cols.map((c) => ({ text: c, align: 'center' }))],
            rows: r.surveyRows.map((sv) => [
              sv.name, String(sv.respondents),
              ...cols.map((c) => ({ text: fmt2(sv.cells[c].effectiveVal), align: 'center' })),
            ]),
            footers: [[{ text: 'Indirect Attainment', colSpan: 2 }, ...cols.map((c) => ({ text: fmt2(r.indirectSummary[c].effectiveVal), align: 'center', bold: true }))]],
          },
        },
        {
          heading: `Table 3.8.3: Overall PO & PSO Attainment (a=${r.directWeight}, b=${r.indirectWeight})`,
          table: {
            headers: ['Metric', ...cols.map((c) => ({ text: c, align: 'center' }))],
            rows: [
              ['Direct Attainment', ...cols.map((c) => ({ text: fmt2(r.overallTable[c].direct), align: 'center' }))],
              ['Indirect Attainment', ...cols.map((c) => ({ text: fmt2(r.overallTable[c].indirect), align: 'center' }))],
              [{ text: 'Overall Attainment', bold: true, bg: 'FFEDD5' }, ...cols.map((c) => ({ text: fmt2(r.overallTable[c].overall), align: 'center', bold: true, bg: 'FFEDD5' }))],
              ['Target', ...cols.map((c) => ({ text: fmt2(r.overallTable[c].target), align: 'center' }))],
              ['Gap (Target - Overall)', ...cols.map((c) => ({ text: fmt2(r.overallTable[c].gap), align: 'center' }))],
              ['Status', ...cols.map((c) => ({ text: r.overallTable[c].status, align: 'center' }))],
            ],
          },
        },
        {
          heading: 'Criterion 3 Conclusion & Outcome-Specific Actionable Suggestions',
          paragraphs: [m.narrative || ins.conclusion || ''],
          table: {
            headers: ['Outcome', { text: 'Overall', align: 'center' }, { text: 'Gap', align: 'center' }, 'Priority', 'Recommended Action'],
            rows: (ins.suggestions || []).map((sg) => [
              sg.code,
              { text: fmt2(sg.overall), align: 'center' },
              { text: fmt2(sg.gap), align: 'center' },
              sg.priority,
              sg.suggestion,
            ]),
          },
        },
      ],
      signatures: [
        sigLine(m.sig1Role, m.sig1Name),
        sigLine(m.sig2Role, m.sig2Name),
        sigLine(m.sig3Role, m.sig3Name),
      ],
    });
    downloadFile(`SRIT_${batchLabel}_Criterion3_Tables.docx`, blob);
    showToast('Exported Criterion 3 Tables (.docx).');
  }

  // ---------- 6. Criterion 8 — Continuous Improvement ----------

  function buildDefaultCriterion8Data(progData, rollup) {
    const subs = progData.submissions || [];
    const batchLabel = progData.batch?.label || '';
    const auto811 = [];
    subs.forEach((s) => {
      (s.co_results || []).forEach((co) => {
        if (co.overall_level !== null && Number(co.overall_level) < Number(co.target || 2)) {
          auto811.push({
            courseCode: s.course_code,
            batch: batchLabel,
            co: co.co_code,
            attained: co.overall_level,
            target: co.target || 2,
            reason: 'Assessment performance below threshold in problem-solving / application items.',
            action: 'Conduct remedial tutorial sessions and add worked case studies.',
            faculty: s.faculty_name || '',
            date: new Date().toISOString().slice(0, 10),
            evidence: '',
            reassessment: '',
          });
        }
      });
    });

    const auto812 = (rollup.flaggedOutcomes || []).map((f) => ({
      outcome: f.outcomeCode,
      gap: f.gap,
      action: `Curriculum gap-bridging module / industry workshop targeted at ${f.outcomeCode}.`,
      date: new Date().toISOString().slice(0, 10),
      evidence: '',
      beforeVal: f.overall,
      afterVal: '',
    }));

    return {
      s811Rows: auto811,
      s811Narrative: auto811.length
        ? `Identified ${auto811.length} Course Outcome(s) below target in Batch ${batchLabel}. Corrective tutorials, revised lab rubrics, and bridge assessments were implemented.`
        : `All submitted Course Outcomes in Batch ${batchLabel} met or exceeded target levels. Continuous enrichment activities were sustained.`,
      s812Rows: auto812,
      s812Narrative: auto812.length
        ? `${auto812.length} PO/PSO outcome(s) showed positive gap (Target > Overall) in Table 3.8.3 (${auto812.map((x) => x.outcome).join(', ')}). Targeted value-added courses and mini-projects were deployed.`
        : `All mapped POs and PSOs in Table 3.8.3 achieved target attainment for Batch ${batchLabel}.`,
      s82Rows: [
        { date: new Date().toISOString().slice(0, 10), committee: 'Internal Academic Audit Cell (IQAC)', findings: 'CO-PO mapping documentation verified; rubric standardization suggested for lab courses.', actionTaken: 'Standardized rubrics deployed across all labs.', status: 'Closed' },
      ],
      s82Narrative: 'Periodic internal and external academic audits are conducted each semester to verify course files, CO-PO mapping rigor, and attainment calculations.',
      s831Rows: [
        { metric: 'Faculty with Ph.D.', caym1: 12, caym2: 10, caym3: 8 },
        { metric: 'Publications in peer-reviewed journals', caym1: 38, caym2: 31, caym3: 24 },
        { metric: 'Publications in conferences', caym1: 26, caym2: 22, caym3: 18 },
      ],
      s831Narrative: 'Faculty qualifications and peer-reviewed research contributions demonstrated steady year-on-year growth across CAYm3 to CAYm1.',
      s841Rows: [
        { yearLevel: 'First Year (I B.Tech)', caym1: 7.45, caym2: 7.20, caym3: 6.95 },
        { yearLevel: 'Second Year (II B.Tech)', caym1: 7.62, caym2: 7.38, caym3: 7.10 },
        { yearLevel: 'Third Year (III B.Tech)', caym1: 7.85, caym2: 7.55, caym3: 7.28 },
      ],
      s841Narrative: 'Academic Performance Index (API) across 1st, 2nd, and 3rd years reflects continuous improvement through mentoring and early intervention.',
    };
  }

  function renderRichTextBox(id, htmlContent) {
    return `
      <div style="margin-top:10px">
        <div class="rich-toolbar no-print">
          <button type="button" class="btn btn-sm btn-outline" data-rt-cmd="bold" data-rt-target="${id}"><b>B</b></button>
          <button type="button" class="btn btn-sm btn-outline" data-rt-cmd="italic" data-rt-target="${id}"><i>I</i></button>
          <button type="button" class="btn btn-sm btn-outline" data-rt-cmd="insertUnorderedList" data-rt-target="${id}">&bull; List</button>
        </div>
        <div id="${id}" class="rich-editor" contenteditable="true">${htmlContent || ''}</div>
      </div>
    `;
  }

  async function renderCriterion8Module() {
    const host = document.getElementById('portalModuleHost');
    if (!selectedBatchId) { host.innerHTML = '<div class="card"><p>No batch selected.</p></div>'; return; }

    const [progData, c8Res] = await Promise.all([
      apiFetch(`/api/program-attainment?batchId=${encodeURIComponent(selectedBatchId)}&programId=${encodeURIComponent(selectedProgramId)}`),
      apiFetch(`/api/criterion8?batchId=${encodeURIComponent(selectedBatchId)}`),
    ]);
    programDataCache = progData;
    rollupCache = PE.computeProgramRollup(progData);
    criterion8Cache = c8Res.criterion8?.data || buildDefaultCriterion8Data(progData, rollupCache);

    const d = criterion8Cache;
    host.innerHTML = `
      <div class="card no-print">
        <div class="card-header">
          <div>
            <h2>Criterion 8 — Continuous Improvement (NBA 2024 UG Tier-I SAR)</h2>
            <p class="card-subtitle">Auto-populated from Criterion 3 gaps &amp; submissions. All tables and rich-text narratives are editable.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm btn-outline" id="btnC8Sync">Refresh Auto-Gaps from Crit. 3</button>
            <button class="btn btn-sm btn-primary" id="btnC8Save">Save Criterion 8</button>
            <button class="btn btn-sm btn-outline" id="btnC8Xlsx">Export Excel (.xlsx)</button>
            <button class="btn btn-sm btn-secondary" id="btnC8Docx">Export DOCX</button>
            <button class="btn btn-sm btn-accent" id="btnC8Print">Print / PDF</button>
          </div>
        </div>
        ${buildProgramBatchSelectorHtml()}
      </div>

      <!-- 8.1.1 Actions based on CO attainment -->
      <div class="card">
        <div class="card-header">
          <div><h3>8.1.1 Actions Based on CO Attainment (20 Marks)</h3><p class="card-subtitle">COs below target across courses in this batch</p></div>
          <button class="btn btn-sm btn-outline no-print" id="btnAdd811">+ Add Row</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Course</th><th>Batch</th><th>CO</th><th>Attained</th><th>Target</th><th>Reason</th><th>Action Taken</th><th>Faculty</th><th>Date</th><th>Evidence</th><th>Next Offering Result</th><th class="no-print"></th></tr></thead>
            <tbody>
              ${d.s811Rows.map((r, i) => `
                <tr>
                  <td><input class="cell-input cell-auto" data-c8="s811Rows.${i}.courseCode" value="${esc(r.courseCode)}" /></td>
                  <td><input class="cell-input cell-auto" data-c8="s811Rows.${i}.batch" value="${esc(r.batch)}" /></td>
                  <td><input class="cell-input cell-auto" data-c8="s811Rows.${i}.co" value="${esc(r.co)}" style="width:55px" /></td>
                  <td><input class="cell-input cell-auto" data-c8="s811Rows.${i}.attained" value="${esc(r.attained)}" style="width:60px" /></td>
                  <td><input class="cell-input cell-auto" data-c8="s811Rows.${i}.target" value="${esc(r.target)}" style="width:60px" /></td>
                  <td><input class="cell-input cell-manual" data-c8="s811Rows.${i}.reason" value="${esc(r.reason)}" /></td>
                  <td><input class="cell-input cell-manual" data-c8="s811Rows.${i}.action" value="${esc(r.action)}" /></td>
                  <td><input class="cell-input cell-manual" data-c8="s811Rows.${i}.faculty" value="${esc(r.faculty)}" /></td>
                  <td><input type="date" class="cell-input cell-manual" data-c8="s811Rows.${i}.date" value="${esc(r.date)}" /></td>
                  <td><input class="cell-input cell-manual" data-c8="s811Rows.${i}.evidence" value="${esc(r.evidence)}" placeholder="URL / Ref" /></td>
                  <td><input class="cell-input cell-manual" data-c8="s811Rows.${i}.reassessment" value="${esc(r.reassessment)}" placeholder="Next CO val" /></td>
                  <td class="no-print"><button class="btn btn-sm btn-danger-outline" data-del-c8="s811Rows:${i}">&times;</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ${renderRichTextBox('rt811', d.s811Narrative)}
      </div>

      <!-- 8.1.2 Actions based on PO/PSO attainment -->
      <div class="card">
        <div class="card-header">
          <div><h3>8.1.2 Actions Based on PO/PSO Attainment (20 Marks)</h3><p class="card-subtitle">PO/PSOs flagged (Gap &gt; 0) in Table 3.8.3</p></div>
          <button class="btn btn-sm btn-outline no-print" id="btnAdd812">+ Add Row</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>PO / PSO</th><th>Gap</th><th>Action (Gap Bridging / Bridge Course / Activity)</th><th>Date</th><th>Evidence</th><th>Next Batch Before</th><th>Next Batch After</th><th class="no-print"></th></tr></thead>
            <tbody>
              ${d.s812Rows.map((r, i) => `
                <tr>
                  <td><input class="cell-input cell-auto" data-c8="s812Rows.${i}.outcome" value="${esc(r.outcome)}" style="width:70px" /></td>
                  <td><input class="cell-input cell-auto" data-c8="s812Rows.${i}.gap" value="${esc(r.gap)}" style="width:65px" /></td>
                  <td><input class="cell-input cell-manual" data-c8="s812Rows.${i}.action" value="${esc(r.action)}" /></td>
                  <td><input type="date" class="cell-input cell-manual" data-c8="s812Rows.${i}.date" value="${esc(r.date)}" /></td>
                  <td><input class="cell-input cell-manual" data-c8="s812Rows.${i}.evidence" value="${esc(r.evidence)}" placeholder="URL / Ref" /></td>
                  <td><input class="cell-input cell-auto" data-c8="s812Rows.${i}.beforeVal" value="${esc(r.beforeVal)}" style="width:70px" /></td>
                  <td><input class="cell-input cell-manual" data-c8="s812Rows.${i}.afterVal" value="${esc(r.afterVal)}" style="width:70px" /></td>
                  <td class="no-print"><button class="btn btn-sm btn-danger-outline" data-del-c8="s812Rows:${i}">&times;</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ${renderRichTextBox('rt812', d.s812Narrative)}
      </div>

      <!-- 8.2 Academic Audit -->
      <div class="card">
        <div class="card-header">
          <div><h3>8.2 Academic Audit (15 Marks)</h3></div>
          <button class="btn btn-sm btn-outline no-print" id="btnAdd82">+ Add Audit Entry</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Audit Date</th><th>Committee</th><th>Findings</th><th>Action Taken</th><th>Status</th><th class="no-print"></th></tr></thead>
            <tbody>
              ${d.s82Rows.map((r, i) => `
                <tr>
                  <td><input type="date" class="cell-input" data-c8="s82Rows.${i}.date" value="${esc(r.date)}" /></td>
                  <td><input class="cell-input" data-c8="s82Rows.${i}.committee" value="${esc(r.committee)}" /></td>
                  <td><input class="cell-input" data-c8="s82Rows.${i}.findings" value="${esc(r.findings)}" /></td>
                  <td><input class="cell-input" data-c8="s82Rows.${i}.actionTaken" value="${esc(r.actionTaken)}" /></td>
                  <td><input class="cell-input" data-c8="s82Rows.${i}.status" value="${esc(r.status)}" style="width:90px" /></td>
                  <td class="no-print"><button class="btn btn-sm btn-danger-outline" data-del-c8="s82Rows:${i}">&times;</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ${renderRichTextBox('rt82', d.s82Narrative)}
      </div>

      <!-- 8.3 Table 8.3.1 -->
      <div class="card">
        <div class="card-header"><div><h3>8.3 Improvement in Faculty Qualification &amp; Contribution — Table 8.3.1 (15 Marks)</h3></div></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Parameter</th><th class="text-center">CAYm1</th><th class="text-center">CAYm2</th><th class="text-center">CAYm3</th></tr></thead>
            <tbody>
              ${d.s831Rows.map((r, i) => `
                <tr>
                  <td><input class="cell-input" data-c8="s831Rows.${i}.metric" value="${esc(r.metric)}" /></td>
                  <td><input type="number" class="cell-input text-center" data-c8="s831Rows.${i}.caym1" value="${esc(r.caym1)}" /></td>
                  <td><input type="number" class="cell-input text-center" data-c8="s831Rows.${i}.caym2" value="${esc(r.caym2)}" /></td>
                  <td><input type="number" class="cell-input text-center" data-c8="s831Rows.${i}.caym3" value="${esc(r.caym3)}" /></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ${renderRichTextBox('rt831', d.s831Narrative)}
      </div>

      <!-- 8.4 Table 8.4.1 + API Calculator -->
      <div class="card">
        <div class="card-header">
          <div>
            <h3>8.4 Improvement in Academic Performance — Table 8.4.1 (10 Marks)</h3>
            <p class="card-subtitle"><code>API = (Mean CGPA on 10-point scale) &times; (Successful students / Students appeared)</code></p>
          </div>
          <button class="btn btn-sm btn-primary no-print" id="btnOpenApiCalc">API Calculator</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Academic Year Level</th><th class="text-center">CAYm1 API</th><th class="text-center">CAYm2 API</th><th class="text-center">CAYm3 API</th></tr></thead>
            <tbody>
              ${d.s841Rows.map((r, i) => `
                <tr>
                  <td><input class="cell-input" data-c8="s841Rows.${i}.yearLevel" value="${esc(r.yearLevel)}" /></td>
                  <td><input type="number" step="0.01" class="cell-input text-center" data-c8="s841Rows.${i}.caym1" value="${esc(r.caym1)}" /></td>
                  <td><input type="number" step="0.01" class="cell-input text-center" data-c8="s841Rows.${i}.caym2" value="${esc(r.caym2)}" /></td>
                  <td><input type="number" step="0.01" class="cell-input text-center" data-c8="s841Rows.${i}.caym3" value="${esc(r.caym3)}" /></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ${renderRichTextBox('rt841', d.s841Narrative)}
      </div>
    `;

    wireProgramBatchSelectors(() => switchModule('criterion8'));

    // Bind input edits to criterion8Cache
    host.querySelectorAll('[data-c8]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const [arrKey, idxStr, field] = inp.dataset.c8.split('.');
        criterion8Cache[arrKey][Number(idxStr)][field] = inp.value;
      });
    });

    host.querySelectorAll('[data-rt-cmd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById(btn.dataset.rtTarget)?.focus();
        document.execCommand(btn.dataset.rtCmd, false, null);
      });
    });

    const syncRichTexts = () => {
      criterion8Cache.s811Narrative = document.getElementById('rt811')?.innerHTML || '';
      criterion8Cache.s812Narrative = document.getElementById('rt812')?.innerHTML || '';
      criterion8Cache.s82Narrative = document.getElementById('rt82')?.innerHTML || '';
      criterion8Cache.s831Narrative = document.getElementById('rt831')?.innerHTML || '';
      criterion8Cache.s841Narrative = document.getElementById('rt841')?.innerHTML || '';
    };

    const saveC8 = async () => {
      syncRichTexts();
      await apiFetch('/api/criterion8', { method: 'PUT', body: JSON.stringify({ batchId: selectedBatchId, data: criterion8Cache }) });
      showToast('Criterion 8 saved.');
    };

    document.getElementById('btnC8Save').addEventListener('click', saveC8);
    document.getElementById('btnC8Sync').addEventListener('click', () => {
      const fresh = buildDefaultCriterion8Data(programDataCache, rollupCache);
      criterion8Cache.s811Rows = fresh.s811Rows;
      criterion8Cache.s812Rows = fresh.s812Rows;
      apiFetch('/api/criterion8', { method: 'PUT', body: JSON.stringify({ batchId: selectedBatchId, data: criterion8Cache }) }).then(() => switchModule('criterion8'));
    });

    document.getElementById('btnAdd811').addEventListener('click', () => {
      criterion8Cache.s811Rows.push({ courseCode: '', batch: programDataCache.batch?.label || '', co: 'CO1', attained: '', target: 2, reason: '', action: '', faculty: '', date: '', evidence: '', reassessment: '' });
      renderCriterion8ModuleFromCache();
    });
    document.getElementById('btnAdd812').addEventListener('click', () => {
      criterion8Cache.s812Rows.push({ outcome: 'PO1', gap: '', action: '', date: '', evidence: '', beforeVal: '', afterVal: '' });
      renderCriterion8ModuleFromCache();
    });
    document.getElementById('btnAdd82').addEventListener('click', () => {
      criterion8Cache.s82Rows.push({ date: new Date().toISOString().slice(0, 10), committee: '', findings: '', actionTaken: '', status: 'Open' });
      renderCriterion8ModuleFromCache();
    });
    host.querySelectorAll('[data-del-c8]').forEach((b) => {
      b.addEventListener('click', () => {
        const [arrKey, idxStr] = b.dataset.delC8.split(':');
        criterion8Cache[arrKey].splice(Number(idxStr), 1);
        saveC8().then(() => switchModule('criterion8'));
      });
    });

    document.getElementById('btnOpenApiCalc').addEventListener('click', () => {
      openModal({
        title: 'Criterion 8.4 API Calculator',
        bodyHtml: `
          <div class="formula-box-card"><code>API = Mean CGPA (10-pt scale) &times; (Successful / Appeared)</code></div>
          <div class="form-grid">
            <div class="field"><label>Mean CGPA (or %)</label><input type="number" step="0.01" id="apiMean" value="7.80" /></div>
            <div class="field"><label>Scale</label><select id="apiIsPct"><option value="0">10-point CGPA</option><option value="1">Percentage (% / 10)</option></select></div>
            <div class="field"><label>Successful Students</label><input type="number" id="apiSucc" value="142" /></div>
            <div class="field"><label>Students Appeared</label><input type="number" id="apiApp" value="150" /></div>
            <div class="field"><label>Apply to Row</label><select id="apiRowIdx">${criterion8Cache.s841Rows.map((x, idx) => `<option value="${idx}">${esc(x.yearLevel)}</option>`).join('')}</select></div>
            <div class="field"><label>Apply to Column</label><select id="apiColKey"><option value="caym1">CAYm1</option><option value="caym2">CAYm2</option><option value="caym3">CAYm3</option></select></div>
          </div>
          <div style="margin-top:12px;font-size:16px;font-weight:800">Computed API: <span id="apiPreview" style="color:var(--primary)">7.38</span> / 10.00</div>
        `,
        footerHtml: '<button class="btn btn-outline" id="apiCan">Cancel</button><button class="btn btn-primary" id="apiApply">Apply to Table 8.4.1</button>',
        onMount: () => {
          const calc = () => {
            const val = PE.computeAcademicPerformanceIndex({
              meanCgpa: document.getElementById('apiMean').value,
              isPercentage: document.getElementById('apiIsPct').value === '1',
              successfulStudents: document.getElementById('apiSucc').value,
              appearedStudents: document.getElementById('apiApp').value,
            });
            document.getElementById('apiPreview').textContent = fmt2(val);
            return val;
          };
          ['apiMean', 'apiIsPct', 'apiSucc', 'apiApp'].forEach((id) => document.getElementById(id).addEventListener('input', calc));
          calc();
          document.getElementById('apiCan').addEventListener('click', closeModal);
          document.getElementById('apiApply').addEventListener('click', () => {
            const val = calc();
            const rIdx = Number(document.getElementById('apiRowIdx').value);
            const cKey = document.getElementById('apiColKey').value;
            criterion8Cache.s841Rows[rIdx][cKey] = val;
            closeModal();
            saveC8().then(() => switchModule('criterion8'));
          });
        },
      });
    });

    document.getElementById('btnC8Xlsx').addEventListener('click', () => { syncRichTexts(); exportCriterion8Xlsx(); });
    document.getElementById('btnC8Docx').addEventListener('click', () => { syncRichTexts(); exportCriterion8Docx(); });
    document.getElementById('btnC8Print').addEventListener('click', () => window.print());
  }

  function renderCriterion8ModuleFromCache() {
    apiFetch('/api/criterion8', { method: 'PUT', body: JSON.stringify({ batchId: selectedBatchId, data: criterion8Cache }) })
      .then(() => switchModule('criterion8'));
  }

  function exportCriterion8Xlsx() {
    const d = criterion8Cache;
    const batchLabel = programDataCache.batch?.label || '';
    const blob = XLSX.buildXlsxBlob([
      {
        name: '8_1_1_CO_Actions',
        rows: [
          ['Course', 'Batch', 'CO', 'Attained', 'Target', 'Reason', 'Action Taken', 'Faculty', 'Date', 'Evidence', 'Re-assessment'],
          ...d.s811Rows.map((r) => [r.courseCode, r.batch, r.co, r.attained, r.target, r.reason, r.action, r.faculty, r.date, r.evidence, r.reassessment]),
        ],
        headerRowsCount: 1,
      },
      {
        name: '8_1_2_PO_Actions',
        rows: [
          ['Outcome', 'Gap', 'Action', 'Date', 'Evidence', 'Before', 'After'],
          ...d.s812Rows.map((r) => [r.outcome, r.gap, r.action, r.date, r.evidence, r.beforeVal, r.afterVal]),
        ],
        headerRowsCount: 1,
      },
      {
        name: '8_2_Academic_Audit',
        rows: [
          ['Date', 'Committee', 'Findings', 'Action Taken', 'Status'],
          ...d.s82Rows.map((r) => [r.date, r.committee, r.findings, r.actionTaken, r.status]),
        ],
        headerRowsCount: 1,
      },
      {
        name: '8_3_1_Faculty_Contrib',
        rows: [
          ['Parameter', 'CAYm1', 'CAYm2', 'CAYm3'],
          ...d.s831Rows.map((r) => [r.metric, Number(r.caym1 || 0), Number(r.caym2 || 0), Number(r.caym3 || 0)]),
        ],
        headerRowsCount: 1,
      },
      {
        name: '8_4_1_Academic_Perf',
        rows: [
          ['Year Level', 'CAYm1 API', 'CAYm2 API', 'CAYm3 API', '3-Yr Avg API'],
          ...d.s841Rows.map((r, idx) => [
            r.yearLevel, Number(r.caym1 || 0), Number(r.caym2 || 0), Number(r.caym3 || 0),
            { f: `ROUND(AVERAGE(B${idx + 2}:D${idx + 2}),2)`, v: '' },
          ]),
        ],
        headerRowsCount: 1,
      },
    ]);
    downloadFile(`SRIT_${batchLabel}_Criterion8_Continuous_Improvement.xlsx`, blob);
    showToast('Exported Criterion 8 Workbook (.xlsx).');
  }

  function exportCriterion8Docx() {
    const d = criterion8Cache;
    const stripHtml = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const batchLabel = programDataCache.batch?.label || '';
    const deptName = programDataCache.program?.department || '';

    const blob = XLSX.buildDocxBlob({
      title: 'SRINIVASA RAMANUJAN INSTITUTE OF TECHNOLOGY (AUTONOMOUS)',
      subtitle: `${deptName} · Batch ${batchLabel}`,
      tagline: 'NBA 2024 UG TIER-I SAR — CRITERION 8: CONTINUOUS IMPROVEMENT',
      sections: [
        {
          heading: '8.1.1 Actions Based on CO Attainment (20 Marks)',
          paragraphs: [stripHtml(d.s811Narrative)],
          table: {
            headers: ['Course', 'Batch', 'CO', 'Attained', 'Target', 'Reason', 'Action Taken', 'Next Result'],
            rows: d.s811Rows.map((r) => [r.courseCode, r.batch, r.co, String(r.attained), String(r.target), r.reason, r.action, r.reassessment || '—']),
          },
        },
        {
          heading: '8.1.2 Actions Based on PO/PSO Attainment (20 Marks)',
          paragraphs: [stripHtml(d.s812Narrative)],
          table: {
            headers: ['PO/PSO', 'Gap', 'Action Taken', 'Date', 'Before', 'After'],
            rows: d.s812Rows.map((r) => [r.outcome, String(r.gap), r.action, r.date, String(r.beforeVal), String(r.afterVal || '—')]),
          },
        },
        {
          heading: '8.2 Academic Audit (15 Marks)',
          paragraphs: [stripHtml(d.s82Narrative)],
          table: {
            headers: ['Date', 'Committee', 'Findings', 'Action Taken', 'Status'],
            rows: d.s82Rows.map((r) => [r.date, r.committee, r.findings, r.actionTaken, r.status]),
          },
        },
        {
          heading: '8.3 Improvement in Faculty Qualification / Contribution — Table 8.3.1 (15 Marks)',
          paragraphs: [stripHtml(d.s831Narrative)],
          table: {
            headers: ['Parameter', 'CAYm1', 'CAYm2', 'CAYm3'],
            rows: d.s831Rows.map((r) => [r.metric, String(r.caym1), String(r.caym2), String(r.caym3)]),
          },
        },
        {
          heading: '8.4 Improvement in Academic Performance — Table 8.4.1 (10 Marks)',
          paragraphs: [stripHtml(d.s841Narrative)],
          table: {
            headers: ['Academic Year Level', 'CAYm1 API', 'CAYm2 API', 'CAYm3 API'],
            rows: d.s841Rows.map((r) => [r.yearLevel, String(r.caym1), String(r.caym2), String(r.caym3)]),
          },
        },
      ],
      signatures: ['NBA / OBE Coordinator', 'Head of Department (HOD)', 'Principal / Dean Academics'],
    });
    downloadFile(`SRIT_${batchLabel}_Criterion8_SAR.docx`, blob);
    showToast('Exported Criterion 8 Report (.docx).');
  }

  // ---------- 7. Batch Settings Module ----------

  async function renderBatchSettingsModule() {
    const host = document.getElementById('portalModuleHost');
    const progData = await apiFetch(`/api/program-attainment?batchId=${encodeURIComponent(selectedBatchId)}&programId=${encodeURIComponent(selectedProgramId)}`);
    const s = progData.settings || {};

    host.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Batch Attainment Settings &amp; Rules</h2>
            <p class="card-subtitle">Saved per batch. Controls Direct/Indirect weights, PO/PSO targets, CO level thresholds, and averaging mode.</p>
          </div>
          <button class="btn btn-sm btn-primary" id="btnSaveBatchSettings">Save Batch Settings</button>
        </div>
        ${buildProgramBatchSelectorHtml()}
        <div class="form-grid" style="margin-top:14px">
          <div class="field"><label>CIE Weight (0–1, default 0.30)</label><input type="number" step="0.05" min="0" max="1" id="bsCie" value="${esc(s.cie_weight ?? 0.3)}" /></div>
          <div class="field"><label>SEE Weight (0–1, default 0.70)</label><input type="number" step="0.05" min="0" max="1" id="bsSee" value="${esc(s.see_weight ?? 0.7)}" /></div>
          <div class="field"><label>Direct Weight a (0–1, default 0.80)</label><input type="number" step="0.05" min="0" max="1" id="bsDir" value="${esc(s.direct_weight ?? 0.8)}" /></div>
          <div class="field"><label>Indirect Weight b (0–1, default 0.20)</label><input type="number" step="0.05" min="0" max="1" id="bsInd" value="${esc(s.indirect_weight ?? 0.2)}" /></div>
          <div class="field"><label>CO Level 3 Min (%)</label><input type="number" min="0" max="100" id="bsL3" value="${esc(s.co_level3_min_pct ?? 70)}" /></div>
          <div class="field"><label>CO Level 2 Min (%)</label><input type="number" min="0" max="100" id="bsL2" value="${esc(s.co_level2_min_pct ?? 60)}" /></div>
          <div class="field"><label>CO Level 1 Min (%)</label><input type="number" min="0" max="100" id="bsL1" value="${esc(s.co_level1_min_pct ?? 50)}" /></div>
          <div class="field"><label>CO Target (0–3)</label><input type="number" step="0.1" min="0" max="3" id="bsCoTgt" value="${esc(s.co_target ?? 2.0)}" /></div>
          <div class="field"><label>PO / PSO Target (0–3)</label><input type="number" step="0.1" min="0" max="3" id="bsPoTgt" value="${esc(s.po_target ?? 2.0)}" /></div>
          <div class="field">
            <label>Table 3.8.1 Program Averaging Mode</label>
            <select id="bsAvgMode">
              <option value="simple" ${s.averaging_mode !== 'credit_weighted' ? 'selected' : ''}>Simple Average: (1/n) &Sigma; PO_cj</option>
              <option value="credit_weighted" ${s.averaging_mode === 'credit_weighted' ? 'selected' : ''}>Credit-Weighted: &Sigma;(Cr &times; PO_cj) / &Sigma; Cr</option>
            </select>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><h3>NBA 2024 Tier-I Formula Reference</h3></div>
        ${renderFormulasContent()}
      </div>
    `;

    wireProgramBatchSelectors(() => switchModule('settings'));

    document.getElementById('btnSaveBatchSettings').addEventListener('click', async () => {
      try {
        await apiFetch('/api/batch-settings', {
          method: 'PUT',
          body: JSON.stringify({
            batchId: selectedBatchId,
            cieWeight: Number(document.getElementById('bsCie').value),
            seeWeight: Number(document.getElementById('bsSee').value),
            directWeight: Number(document.getElementById('bsDir').value),
            indirectWeight: Number(document.getElementById('bsInd').value),
            coLevel3MinPct: Number(document.getElementById('bsL3').value),
            coLevel2MinPct: Number(document.getElementById('bsL2').value),
            coLevel1MinPct: Number(document.getElementById('bsL1').value),
            coTarget: Number(document.getElementById('bsCoTgt').value),
            poTarget: Number(document.getElementById('bsPoTgt').value),
            averagingMode: document.getElementById('bsAvgMode').value,
          }),
        });
        showToast('Batch settings saved.');
        switchModule('settings');
      } catch (err) { showToast(err.message); }
    });
  }

  // ---------- 8. Admin User Management & Audit Log ----------

  async function renderAdminModule() {
    const host = document.getElementById('portalModuleHost');
    const [uData, aData] = await Promise.all([
      apiFetch('/api/admin/users'),
      apiFetch('/api/admin/audit-log'),
    ]);
    const users = uData.users || [];
    const programs = uData.programs || [];
    const roles = (uData.roles && uData.roles.length) ? uData.roles : [
      { id: 'role-faculty', name: 'Faculty', permission_level: 'Faculty', description: 'Default role', is_system: true },
      { id: 'role-hod', name: 'HOD/Coordinator', permission_level: 'HOD/Coordinator', description: 'Department attainment & Criterion 8', is_system: true },
      { id: 'role-admin', name: 'Admin', permission_level: 'Admin', description: 'Full system admin', is_system: true },
    ];
    const logs = aData.logs || [];

    host.innerHTML = `
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h3>Create New Role</h3>
              <p class="card-subtitle">Define a custom role (mapped to Faculty, HOD/Coordinator, or Admin privileges). Default signup role stays <strong>Faculty</strong>.</p>
            </div>
          </div>
          <form id="formCreateRole" style="display:flex;flex-direction:column;gap:10px">
            <div class="field"><label>New Role Name</label><input type="text" id="newRoleName" class="cell-manual" placeholder="e.g. IQAC Coordinator / NBA Auditor" required /></div>
            <div class="field">
              <label>Base Permission Level</label>
              <select id="newRolePerm" class="cell-manual">
                <option value="Faculty">Faculty (Own Courses &amp; Submissions)</option>
                <option value="HOD/Coordinator">HOD/Coordinator (Dept Program Attainment &amp; Crit. 8)</option>
                <option value="Admin">Admin (Full Access, Rubrics, PO/PSO &amp; User Management)</option>
              </select>
            </div>
            <div class="field"><label>Description</label><input type="text" id="newRoleDesc" class="cell-manual" placeholder="Purpose / responsibilities of this role" /></div>
            <button type="submit" class="btn btn-primary">Create Role</button>
          </form>
          <div class="table-wrap" style="margin-top:12px">
            <table>
              <thead><tr><th>Role</th><th>Permission Level</th><th>Type</th></tr></thead>
              <tbody>
                ${roles.map((r) => `
                  <tr>
                    <td><strong>${esc(r.name)}</strong><br><span style="font-size:11px;color:var(--text-muted)">${esc(r.description || '')}</span></td>
                    <td><span class="badge badge-neutral">${esc(r.permission_level)}</span></td>
                    <td>${r.is_system ? '<span class="badge badge-neutral">Built-in</span>' : '<span class="badge badge-primary">Custom</span>'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3>Change Password by Role (Any Role)</h3>
              <p class="card-subtitle">Set or update the login password for all users assigned to any role (or use per-user <strong>Set Password</strong> below).</p>
            </div>
          </div>
          <form id="formRolePassword" style="display:flex;flex-direction:column;gap:10px">
            <div class="field">
              <label>Select Role</label>
              <select id="rpRoleSelect" class="cell-manual">
                ${roles.map((r) => `<option value="${esc(r.name)}">${esc(r.name)} (${esc(r.permission_level)})</option>`).join('')}
              </select>
            </div>
            <div class="field"><label>New Password (min 8 chars)</label><input type="password" id="rpNewPwd" class="cell-manual" minlength="8" required /></div>
            <div class="field"><label>Confirm Password</label><input type="password" id="rpConfPwd" class="cell-manual" minlength="8" required /></div>
            <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600">
              <input type="checkbox" id="rpMustChange" /> Require users in this role to change password on next login
            </label>
            <button type="submit" class="btn btn-primary">Update Password for Selected Role</button>
          </form>

          <hr style="border:none;border-top:1px solid var(--border);margin:16px 0" />
          <div class="card-header">
            <div>
              <h3>Create User Account Directly</h3>
              <p class="card-subtitle">Pre-approve &amp; assign any @srit.ac.in account immediately with role and initial password.</p>
            </div>
          </div>
          <form id="formCreateAdminUser" class="form-grid">
            <div class="field"><label>Full Name</label><input type="text" id="cuName" class="cell-manual" placeholder="Dr. / Prof. Name" required /></div>
            <div class="field"><label>SRIT Email (@srit.ac.in)</label><input type="email" id="cuEmail" class="cell-manual" placeholder="name@srit.ac.in" required /></div>
            <div class="field">
              <label>Role (Default: Faculty)</label>
              <select id="cuRole" class="cell-manual">
                ${roles.map((r) => `<option value="${esc(r.name)}" ${r.name === 'Faculty' ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Department / Program</label>
              <select id="cuProg" class="cell-manual">
                ${programs.map((p) => `<option value="${esc(p.id)}">${esc(p.department)}</option>`).join('')}
              </select>
            </div>
            <div class="field"><label>Initial Password (min 8 chars)</label><input type="password" id="cuPwd" class="cell-manual" minlength="8" required /></div>
            <div class="field" style="justify-content:flex-end"><button type="submit" class="btn btn-primary">Create User Account</button></div>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2>Admin User Management</h2>
            <p class="card-subtitle">Approve @srit.ac.in users, assign built-in or custom roles, assign departments, activate/deactivate accounts, and set passwords. Role changes take effect only after clicking <strong>Save</strong>.</p>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th><th>SRIT Email</th><th>Verified</th><th>Role</th><th>Department / Program</th>
                <th class="text-center">Approved</th><th class="text-center">Active</th><th class="text-center">Password</th><th class="text-center">Save</th>
              </tr>
            </thead>
            <tbody>
              ${users.map((u) => `
                <tr data-u-row="${esc(u.id)}">
                  <td><strong>${esc(u.name)}</strong></td>
                  <td class="mono" style="font-size:12px">${esc(u.email)}</td>
                  <td class="text-center">${u.email_verified ? '<span class="badge badge-success">Yes</span>' : '<span class="badge badge-warn">No</span>'}</td>
                  <td>
                    <select class="cell-input cell-manual" data-u-role="${esc(u.id)}">
                      ${roles.map((r) => `<option value="${esc(r.name)}" ${u.role === r.name ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}
                    </select>
                  </td>
                  <td>
                    <select class="cell-input cell-manual" data-u-prog="${esc(u.id)}">
                      ${programs.map((p) => `<option value="${esc(p.id)}" ${(u.program_id === p.id || u.department === p.department) ? 'selected' : ''}>${esc(p.department)}</option>`).join('')}
                    </select>
                  </td>
                  <td class="text-center"><input type="checkbox" data-u-app="${esc(u.id)}" ${u.approved ? 'checked' : ''} /></td>
                  <td class="text-center"><input type="checkbox" data-u-act="${esc(u.id)}" ${u.active ? 'checked' : ''} /></td>
                  <td class="text-center"><button class="btn btn-sm btn-outline" data-u-pwd="${esc(u.id)}" data-u-email="${esc(u.email)}">Set Password</button></td>
                  <td class="text-center"><button class="btn btn-sm btn-primary" data-u-save="${esc(u.id)}">Save</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3>Audit Log (Latest ${logs.length} Events)</h3></div>
        <div class="table-wrap" style="max-height:360px;overflow:auto">
          <table>
            <thead><tr><th>Timestamp (UTC)</th><th>Actor</th><th>Role</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead>
            <tbody>
              ${logs.map((l) => `
                <tr>
                  <td class="mono" style="font-size:11.5px">${esc((l.created_at || '').slice(0, 19).replace('T', ' '))}</td>
                  <td class="mono" style="font-size:12px">${esc(l.actor_email || '—')}</td>
                  <td>${esc(l.actor_role || '—')}</td>
                  <td><strong>${esc(l.action)}</strong></td>
                  <td class="mono" style="font-size:12px">${esc(l.entity_type)}:${esc(l.entity_id || '')}</td>
                  <td style="font-size:11.5px;max-width:340px;word-break:break-word">${esc(JSON.stringify(l.details || {}))}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('formCreateRole').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/admin/roles', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('newRoleName').value.trim(),
            permissionLevel: document.getElementById('newRolePerm').value,
            description: document.getElementById('newRoleDesc').value.trim(),
          }),
        });
        showToast('New role created & logged.');
        switchModule('admin');
      } catch (err) { showToast(err.message); }
    });

    document.getElementById('formRolePassword').addEventListener('submit', async (e) => {
      e.preventDefault();
      const np = document.getElementById('rpNewPwd').value;
      const cp = document.getElementById('rpConfPwd').value;
      if (np !== cp) return showToast('Passwords do not match.');
      const roleName = document.getElementById('rpRoleSelect').value;
      try {
        const resp = await apiFetch('/api/admin/roles/password', {
          method: 'POST',
          body: JSON.stringify({
            role: roleName,
            newPassword: np,
            mustChangePassword: document.getElementById('rpMustChange').checked,
          }),
        });
        showToast(`Updated password for ${resp.updatedCount} user(s) in role "${roleName}".`);
        switchModule('admin');
      } catch (err) { showToast(err.message); }
    });

    document.getElementById('formCreateAdminUser').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('cuName').value.trim(),
            email: document.getElementById('cuEmail').value.trim(),
            role: document.getElementById('cuRole').value,
            programId: document.getElementById('cuProg').value,
            password: document.getElementById('cuPwd').value,
          }),
        });
        showToast('User account created & approved.');
        switchModule('admin');
      } catch (err) { showToast(err.message); }
    });

    host.querySelectorAll('[data-u-pwd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.uPwd;
        const email = btn.dataset.uEmail;
        openModal({
          title: `Set Password — ${email}`,
          bodyHtml: `
            <div style="display:flex;flex-direction:column;gap:10px">
              <div class="field"><label>New Password (min 8 chars)</label><input type="password" id="admUpdPwd" class="cell-manual" minlength="8" required /></div>
              <div class="field"><label>Confirm New Password</label><input type="password" id="admUpdConf" class="cell-manual" minlength="8" required /></div>
              <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600">
                <input type="checkbox" id="admUpdForce" /> Require password change on next login
              </label>
            </div>
          `,
          footerHtml: `
            <button class="btn btn-outline" id="admPwdCancel">Cancel</button>
            <button class="btn btn-primary" id="admPwdSave">Update Password</button>
          `,
          onMount: () => {
            document.getElementById('admPwdCancel').addEventListener('click', closeModal);
            document.getElementById('admPwdSave').addEventListener('click', async () => {
              const np = document.getElementById('admUpdPwd').value;
              const cp = document.getElementById('admUpdConf').value;
              if (np.length < 8) return showToast('Password must be at least 8 characters.');
              if (np !== cp) return showToast('Passwords do not match.');
              try {
                await apiFetch(`/api/admin/users/${encodeURIComponent(uid)}/password`, {
                  method: 'POST',
                  body: JSON.stringify({ newPassword: np, mustChangePassword: document.getElementById('admUpdForce').checked }),
                });
                closeModal();
                showToast(`Password updated for ${email}.`);
                switchModule('admin');
              } catch (err) { showToast(err.message); }
            });
          },
        });
      });
    });

    host.querySelectorAll('[data-u-save]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uSave;
        try {
          await apiFetch(`/api/admin/users/${encodeURIComponent(uid)}`, {
            method: 'PATCH',
            body: JSON.stringify({
              role: host.querySelector(`[data-u-role="${uid}"]`).value,
              programId: host.querySelector(`[data-u-prog="${uid}"]`).value,
              approved: host.querySelector(`[data-u-app="${uid}"]`).checked,
              active: host.querySelector(`[data-u-act="${uid}"]`).checked,
            }),
          });
          showToast('User permissions saved & logged.');
          switchModule('admin');
        } catch (err) { showToast(err.message); }
      });
    });
  }

  // ---------- 9. Sample Process Guide & Walkthrough Module ----------

  function renderProcessGuideModule() {
    const host = document.getElementById('portalModuleHost');
    const perm = getPermLevel();
    const isHodOrAdmin = currentUser && (perm === 'Admin' || perm === 'HOD/Coordinator');

    host.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>End-to-End Sample Process Guide (NBA 2024 UG Tier-I SAR)</h2>
            <p class="card-subtitle">Walkthrough using pre-filled sample data (<strong>EEE Batch 2022-26</strong> &amp; <strong>23EEE503 Power Systems-II</strong>) showing exactly what you enter (<span class="badge-manual">Manual Entry</span>) vs. what the system computes (<span class="badge-auto">Automatic</span>).</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm btn-primary" onclick="window.SRIT_PORTAL.switchModule('studio')">Open Course Studio</button>
            ${isHodOrAdmin ? '<button class="btn btn-sm btn-accent" onclick="window.SRIT_PORTAL.switchModule(\'program\')">Open Program Attainment (3.8.1–3.8.3)</button>' : ''}
          </div>
        </div>

        <div class="walkthrough-step">
          <h4>Step 1: Course Setup &amp; Syllabus–PO Mapping (Course Studio Tabs 1 &amp; 2) <span class="badge-manual">Manual + AI Assist</span> <span class="badge-auto">Syllabus AI Correlation</span></h4>
          <div class="walkthrough-grid">
            <div class="walkthrough-box-manual">
              <strong>To Be Entered (Warm Amber):</strong><br>
              &bull; Department (<code>Electrical &amp; Electronics Engineering</code>), Batch (<code>2022-26</code>), Course Code (<code>23EEE503</code>), Title (<code>Power Systems-II</code>), Credits (<code>3</code>), Targets (<code>2.00</code>).<br>
              &bull; CO Statements (<code>CO1–CO6</code>), Bloom's Levels (<code>L3–L5</code>), and optional manual CO–PO overrides.
            </div>
            <div class="walkthrough-box-auto">
              <strong>Automatic (Sky Blue):</strong><br>
              &bull; <strong>Upload / Paste Course Syllabus</strong> &amp; enter Course Outcomes (<code>CO1–CO6</code>).<br>
              &bull; <strong>CO–PO &amp; CO–PSO Correlation Matrix (M = 0–3)</strong> is derived directly from your Syllabus &amp; COs via AI + optional manual refinement.
            </div>
          </div>
        </div>

        <div class="walkthrough-step">
          <h4>Step 2: Student Marks &amp; Indirect Survey Entry (Course Studio Tabs 3 &amp; 4) <span class="badge-manual">Manual / Upload</span> <span class="badge-auto">Auto Level 0–3</span></h4>
          <div class="walkthrough-grid">
            <div class="walkthrough-box-manual">
              <strong>To Be Entered (Warm Amber):</strong><br>
              &bull; Upload/enter <strong>CIE-I, CIE-II, CAA &amp; SEE</strong> student marks (or click <em>Load Sample Data</em> for 15 sample students).<br>
              &bull; Enter 5-point Likert counts in Tab 4 (<strong>Indirect Course End Survey</strong>).
            </div>
            <div class="walkthrough-box-auto">
              <strong>Automatic (Sky Blue):</strong><br>
              &bull; % of students scoring &ge; pass threshold per question &amp; CO.<br>
              &bull; CO Levels (<code>0–3</code>) via batch cutoffs (e.g. <code>&ge;70% &rarr; 3</code>, <code>&ge;60% &rarr; 2</code>, <code>&ge;50% &rarr; 1</code>).<br>
              &bull; Normalized Indirect CES score on <code>0–3</code> scale.
            </div>
          </div>
        </div>

        <div class="walkthrough-step">
          <h4>Step 3: Course CO–PO Attainment &amp; Consent Submission (Course Studio Tab 5) <span class="badge-auto">Auto Computed</span> <span class="badge-manual">Consent &amp; Submit</span></h4>
          <div class="walkthrough-grid">
            <div class="walkthrough-box-auto">
              <strong>Automatic (Sky Blue):</strong><br>
              &bull; <code>CO_direct = 0.3 &times; CIE + 0.7 &times; SEE</code>; <code>CO_overall = 0.8 &times; Direct + 0.2 &times; Indirect</code>.<br>
              &bull; <code>Course PO_j = &Sigma;(CO_i &times; M_ij) / &Sigma;(M_ij)</code> (e.g. <code>23EEE503</code> &rarr; <code>PO1=2.28, PO7=1.82</code>).<br>
              &bull; AI-generated CO/PO Remarks &amp; 4 editable SVG charts.
            </div>
            <div class="walkthrough-box-manual">
              <strong>To Be Entered (Warm Amber):</strong><br>
              &bull; Optional custom edits to CO/PO Action Remarks &amp; Conclusion.<br>
              &bull; Click <strong>Submit to Program Database</strong>, select Batch <code>2022-26</code>, tick consent checkbox, and submit (student PII is never stored).
            </div>
          </div>
        </div>

        <div class="walkthrough-step">
          <h4>Step 4: Batch Status Board &amp; Lock (HOD / Coordinator) <span class="badge-auto">Auto Status</span> <span class="badge-manual">HOD Actions</span></h4>
          <div class="walkthrough-grid">
            <div class="walkthrough-box-auto">
              <strong>Automatic (Sky Blue):</strong><br>
              &bull; Displays all curriculum courses (<code>23EEE301</code>, <code>23EEE402</code>, <code>23EEE503</code>, <code>23EEE604</code>) as <strong>Submitted v1</strong> / <strong>Pending</strong> / <strong>Locked</strong>.
            </div>
            <div class="walkthrough-box-manual">
              <strong>To Be Entered (Warm Amber):</strong><br>
              &bull; HOD can add new courses/batches, click <strong>Send Reminder</strong> for pending courses, or <strong>Lock Batch</strong> to freeze submissions.
            </div>
          </div>
        </div>

        <div class="walkthrough-step">
          <h4>Step 5: Program Roll-Up — Criterion 3 Tables 3.8.1, 3.8.2 &amp; 3.8.3 <span class="badge-auto">Auto Roll-Up</span> <span class="badge-manual">Surveys &amp; Overrides</span></h4>
          <div class="walkthrough-grid">
            <div class="walkthrough-box-auto">
              <strong>Automatic (Sky Blue):</strong><br>
              &bull; <strong>Table 3.8.1</strong> pulls all 4 submitted courses &amp; computes <strong>Direct Attainment</strong> (blank cells excluded). Sample <code>PO1 = 2.39</code>, <code>PO7 = 1.82</code>, <code>PO10 = 1.82</code>.<br>
              &bull; <strong>Table 3.8.2</strong> averages the 3 surveys into <strong>Indirect Attainment</strong>.<br>
              &bull; <strong>Table 3.8.3</strong> computes <code>Overall = 0.8 &times; Direct + 0.2 &times; Indirect</code>, <code>Gap = Target &minus; Overall</code>, and flags <code>PO7</code> &amp; <code>PO10</code> as <strong>Not met</strong>.
            </div>
            <div class="walkthrough-box-manual">
              <strong>To Be Entered (Warm Amber) / Override (Orange):</strong><br>
              &bull; Enter or CSV-import <strong>Graduate Exit, Alumni &amp; Employer Survey</strong> scores (<code>1–3</code> scale) in Table 3.8.2.<br>
              &bull; Click any cell to inspect drill-down or enter a manual override (<strong>Orange</strong>, requires mandatory reason logged to Audit Log).<br>
              &bull; Export live-formula <code>.xlsx</code>, <code>.docx</code>, or Print/PDF.
            </div>
          </div>
        </div>

        <div class="walkthrough-step">
          <h4>Step 6: Criterion 8 — Continuous Improvement (8.1.1 – 8.4.1) <span class="badge-auto">Auto Gaps</span> <span class="badge-manual">Action Plans &amp; API</span></h4>
          <div class="walkthrough-grid">
            <div class="walkthrough-box-auto">
              <strong>Automatic (Sky Blue):</strong><br>
              &bull; <strong>8.1.1</strong> auto-lists every CO below target (e.g., <code>CO3 = 1.48 &lt; 2.00</code> across courses).<br>
              &bull; <strong>8.1.2</strong> auto-lists every flagged outcome from Table 3.8.3 (<code>PO7</code>, <code>PO10</code> with positive gaps).<br>
              &bull; <strong>8.4.1 API Calculator</strong> computes <code>Mean CGPA &times; (Successful / Appeared)</code>.
            </div>
            <div class="walkthrough-box-manual">
              <strong>To Be Entered (Warm Amber):</strong><br>
              &bull; Enter root-cause reasons, bridge actions, dates, evidence links, and next-offering re-assessment values.<br>
              &bull; Edit <strong>8.2 Academic Audit</strong>, <strong>8.3.1 Faculty Ph.D./Publications</strong>, <strong>8.4.1 API</strong>, and rich-text narratives, then export to <code>.xlsx</code> / <code>.docx</code> / PDF.
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // ---------- Init ----------

  async function initPortal() {
    wireFormulasDrawer();
    document.getElementById('btnCloseModal')?.addEventListener('click', closeModal);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeModal();
        const fd = document.getElementById('formulasDrawer');
        if (fd) fd.hidden = true;
      }
    });

    try {
      const me = await apiFetch('/api/auth/me');
      passwordRequired = Boolean(me.passwordRequired);
      devOutboxAvailable = Boolean(me.devOutboxEnabled);
      roleAccounts = Array.isArray(me.roleAccounts) ? me.roleAccounts : [];

      if (me.authenticated && me.user) {
        currentUser = me.user;
        if (currentUser.must_change_password) {
          renderAuthGate('Mandatory password change on first login.', false);
        } else {
          await bootAuthenticatedSession();
        }
      } else if (!passwordRequired && roleAccounts.length > 0) {
        // Passwordless initial access: automatically sign in to initial role without password prompt
        const defaultAcct = roleAccounts.find((r) => r.role === 'Admin') || roleAccounts[0];
        const sw = await apiFetch('/api/auth/switch-role', {
          method: 'POST',
          body: JSON.stringify({ email: defaultAcct.email }),
        });
        currentUser = sw.user;
        await bootAuthenticatedSession();
      } else {
        renderAuthGate();
      }
    } catch {
      renderAuthGate();
    }
  }

  window.SRIT_PORTAL = {
    openSubmitCourseModal,
    switchModule,
    isAdmin: () => getPermLevel() === 'Admin',
    getUserRole: () => (currentUser ? currentUser.role : 'Faculty'),
    getPermissionLevel: () => getPermLevel(),
    getCurrentUser: () => currentUser,
  };

  document.addEventListener('DOMContentLoaded', initPortal);
})();
