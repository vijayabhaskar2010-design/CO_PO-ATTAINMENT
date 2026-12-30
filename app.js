/**
 * Main Application Controller for CO–PO Attainment & Syllabus AI Studio
 * Supports institutional CIE (CIE-I, CIE-II, CAA) & SEE Excel formula templates,
 * Syllabus Upload & AI CO–PO/PSO Mapping, Question Paper & CAA Allotment uploads,
 * full term CRUD (PO/PSO/CO/CIE Terms/Questions), 4 SVG visualizations, and complete NBA Reports.
 */

(() => {
  const STORAGE_KEY = 'copo_wk_attainment_state_v2';
  const {
    DEFAULT_POS,
    DEFAULT_SYLLABUS_TEXT,
    BLOOMS_LEVELS,
    DEPARTMENT_LIST = [],
    DEPARTMENT_PRESETS = {},
    normalizeDepartmentName,
    createEmptyState,
    createSampleState,
  } = window.COPO_DATA;
  const ENGINE = window.COPO_ENGINE;
  const XLSX = window.XLSX_LITE;

  let state = loadInitialState();
  let activeTab = 'course';
  let evalResult = ENGINE.evaluateAll(state);
  let openGraphEditors = {};
  let reportVariant = 'complete'; // 'complete' | 'simplified'

  // ---------- Persistence & Utilities ----------

  function defaultChartConfig() {
    return {
      palette: 'srit',
      g1: {
        visible: true,
        title: 'Graph 1: CO Attainment Multi-Parameter Profile',
        type: 'bar',
        height: 255,
        showTarget: true,
        showLabels: false,
        showGrid: true,
        series: ['cieLevel', 'seeLevel', 'directLevel', 'indirectLevel', 'overallLevel'],
        colors: { cieLevel: '#fb923c', seeLevel: '#52525b', directLevel: '#f36f21', indirectLevel: '#a1a1aa', overallLevel: '#111111' },
      },
      g2: {
        visible: true,
        title: 'Graph 2: PO & PSO Attainment vs Mapping Strength',
        type: 'bar',
        height: 255,
        includePso: true,
        showMappingLine: true,
        showTarget: true,
        showLabels: true,
        showGrid: true,
        colors: { attained: '#f36f21', below: '#52525b', mapping: '#111111' },
      },
      g3: {
        visible: true,
        title: 'Graph 3: Term-wise CIE & SEE % Attainment by CO',
        type: 'bar',
        height: 245,
        includeSee: true,
        excludedTermIds: [],
        showCutoff: true,
        showLabels: false,
        showGrid: true,
        seeColor: '#111111',
      },
      g4: {
        visible: true,
        title: 'Graph 4: Outcome Mapping Coverage (Mapped COs & Avg Strength)',
        type: 'bar',
        metric: 'mappedCoCount',
        height: 245,
        showLabels: true,
        showGrid: true,
        barColor: '#f36f21',
      },
    };
  }

  function getChartConfig() {
    const def = defaultChartConfig();
    const cur = state.chartConfig || {};
    return {
      palette: cur.palette || def.palette,
      g1: { ...def.g1, ...(cur.g1 || {}), colors: { ...def.g1.colors, ...(cur.g1?.colors || {}) }, series: Array.isArray(cur.g1?.series) ? cur.g1.series : def.g1.series },
      g2: { ...def.g2, ...(cur.g2 || {}), colors: { ...def.g2.colors, ...(cur.g2?.colors || {}) } },
      g3: { ...def.g3, ...(cur.g3 || {}), excludedTermIds: Array.isArray(cur.g3?.excludedTermIds) ? cur.g3.excludedTermIds : [] },
      g4: { ...def.g4, ...(cur.g4 || {}) },
    };
  }

  function normalizeState(parsed) {
    if (!parsed.course) parsed.course = createEmptyState().course;
    if (typeof normalizeDepartmentName === 'function') {
      const normDept = normalizeDepartmentName(parsed.course.department);
      if (DEPARTMENT_LIST.includes(normDept)) {
        parsed.course.department = normDept;
      } else {
        if (!parsed.course.customDepartment) parsed.course.customDepartment = parsed.course.department || '';
        parsed.course.department = 'Other';
      }
    }
    if (parsed.course.customDepartment === undefined) parsed.course.customDepartment = '';
    if (!parsed.course.batch) parsed.course.batch = '2023-2027';
    if (parsed.course.syllabusText === undefined) {
      parsed.course.syllabusText = parsed.course.courseCode === '23EEE503' ? (DEFAULT_SYLLABUS_TEXT || '') : '';
    }
    if (parsed.course.syllabusFile === undefined) parsed.course.syllabusFile = null;
    if (!Array.isArray(parsed.wks)) parsed.wks = [];
    if (!Array.isArray(parsed.pos)) {
      parsed.pos = JSON.parse(JSON.stringify(DEFAULT_POS));
    } else {
      parsed.pos = parsed.pos.map((po) => {
        const defPo = DEFAULT_POS.find((d) => d.id === po.id);
        return {
          ...po,
          description: po.description || defPo?.description || '',
        };
      });
    }
    if (!Array.isArray(parsed.psos)) parsed.psos = [];
    // Upgrade legacy 2-PSO presets to canonical 3-PSO department presets automatically
    const deptPreset = DEPARTMENT_PRESETS[parsed.course.department];
    if (deptPreset && (parsed.psos.length === 0 || (parsed.psos.length === 2 && !parsed.psos[2]))) {
      parsed.course.program = deptPreset.program;
      parsed.psos = JSON.parse(JSON.stringify(deptPreset.psos));
      parsed.coPsoDirectMap = {};
    }
    parsed.cos = (parsed.cos || []).map((co) => ({
      ...co,
      mappingJustification: (co.mappingJustification !== undefined && co.mappingJustification !== '')
        ? co.mappingJustification
        : (co.wkJustification || ''),
    }));
    if (parsed.settings) {
      if (parsed.settings.cieWeight === 40 && (parsed.settings.caaWeight === 0 || parsed.settings.caaWeight === undefined) && parsed.settings.seeWeight === 60 && (!parsed.settings.caaModeInDirect || parsed.settings.caaModeInDirect === 'inside_cie')) {
        parsed.settings.cieWeight = 20;
        parsed.settings.caaWeight = 10;
        parsed.settings.seeWeight = 70;
        parsed.settings.caaModeInDirect = 'separate_direct';
      }
      if (parsed.settings.caaWeight === undefined) parsed.settings.caaWeight = 10;
      if (!parsed.settings.caaModeInDirect) parsed.settings.caaModeInDirect = 'separate_direct';
      if (parsed.settings.caaPassThresholdPct === undefined) parsed.settings.caaPassThresholdPct = parsed.settings.ciePassThresholdPct ?? 50;
      if (parsed.settings.caaLevel3MinPct === undefined) parsed.settings.caaLevel3MinPct = parsed.settings.cieLevel3MinPct ?? 65;
      if (parsed.settings.caaLevel2MinPct === undefined) parsed.settings.caaLevel2MinPct = parsed.settings.cieLevel2MinPct ?? 55;
      if (parsed.settings.caaLevel1MinPct === undefined) parsed.settings.caaLevel1MinPct = parsed.settings.cieLevel1MinPct ?? 45;
      parsed.settings.correlationMode = 'syllabus_ai';
    }
    if (!parsed.coPsoDirectMap || typeof parsed.coPsoDirectMap !== 'object') parsed.coPsoDirectMap = {};
    const hasExistingMap = (parsed.coPoDirectMap && Object.keys(parsed.coPoDirectMap).length > 0) ||
      (parsed.coPsoDirectMap && Object.keys(parsed.coPsoDirectMap).length > 0);
    if (parsed.coMappingDone === undefined) parsed.coMappingDone = hasExistingMap;

    if (parsed.coMappingDone && (!parsed.coPoDirectMap || Object.keys(parsed.coPoDirectMap).length === 0 || !parsed.coPsoDirectMap || Object.keys(parsed.coPsoDirectMap).length === 0)) {
      const mapper = window.AI_WK_MAPPER;
      if (mapper && typeof mapper.mapCosToOutcomesFromSyllabusOffline === 'function') {
        const res = mapper.mapCosToOutcomesFromSyllabusOffline({
          course: parsed.course,
          syllabusText: parsed.course.syllabusText || '',
          cos: parsed.cos,
          pos: parsed.pos,
          psos: parsed.psos,
        });
        if (!parsed.coPoDirectMap || Object.keys(parsed.coPoDirectMap).length === 0) parsed.coPoDirectMap = res.poMap || {};
        if (!parsed.coPsoDirectMap || Object.keys(parsed.coPsoDirectMap).length === 0) parsed.coPsoDirectMap = res.psoMap || {};
      }
    }
    if (!parsed.coMappingDone) {
      parsed.coPoDirectMap = {};
      parsed.coPsoDirectMap = {};
    }
    if (!parsed.coPoOverrides || typeof parsed.coPoOverrides !== 'object') parsed.coPoOverrides = {};
    if (!parsed.coPsoOverrides || typeof parsed.coPsoOverrides !== 'object') parsed.coPsoOverrides = {};
    if (!parsed.poRemarks) parsed.poRemarks = {};
    if (!parsed.coRemarksManual) {
      parsed.coRemarksManual = {};
      (parsed.cos || []).forEach((co) => {
        if (co.remarks && String(co.remarks).trim()) parsed.coRemarksManual[co.id] = true;
      });
    }
    if (!parsed.poRemarksManual) {
      parsed.poRemarksManual = {};
      Object.keys(parsed.poRemarks || {}).forEach((k) => {
        if (parsed.poRemarks[k] && String(parsed.poRemarks[k]).trim()) parsed.poRemarksManual[k] = true;
      });
    }
    if (!Array.isArray(parsed.cieTerms)) parsed.cieTerms = window.COPO_DATA.createDefaultCieTerms();
    if (!parsed.evidence) parsed.evidence = { cie1Qp: null, cie2Qp: null, caaAllotment: null };
    if (!parsed.reportConfig) parsed.reportConfig = { hodName: 'Head of Department', nbaCoordName: 'NBA Coordinator', reportDate: new Date().toISOString().slice(0, 10), conclusion: '' };
    if (!parsed.chartConfig) {
      parsed.chartConfig = defaultChartConfig();
    } else if (parsed.chartConfig.g4) {
      if (String(parsed.chartConfig.g4.title || '').includes('(WK)')) {
        parsed.chartConfig.g4.title = defaultChartConfig().g4.title;
      }
      if (['coCount', 'poLinkCount', 'psoLinkCount', 'allCount'].includes(parsed.chartConfig.g4.metric)) {
        parsed.chartConfig.g4.metric = 'mappedCoCount';
      }
    }
    return parsed;
  }

  function loadInitialState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.cos) && parsed.settings && parsed.course && Array.isArray(parsed.cieTerms)) {
          return normalizeState(parsed);
        }
      }
    } catch (e) {
      console.warn('Could not read saved state:', e);
    }
    return createSampleState();
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('Could not save state (storage quota may be exceeded by large attachments):', e);
    }
  }

  function ensureAiRemarksSynced({ forceCo = false, forcePo = false } = {}) {
    const mapper = window.AI_WK_MAPPER;
    if (!mapper) return;
    state.coRemarksManual = state.coRemarksManual || {};
    state.poRemarksManual = state.poRemarksManual || {};
    state.poRemarks = state.poRemarks || {};

    if (typeof mapper.generateCoRemarksOffline === 'function') {
      const aiCo = mapper.generateCoRemarksOffline(state.cos, evalResult, state.course?.syllabusText || '');
      state.cos.forEach((co) => {
        if (forceCo) delete state.coRemarksManual[co.id];
        if (!state.coRemarksManual[co.id]) {
          co.remarks = aiCo[co.id] || '';
        }
      });
    }
    if (typeof mapper.generatePoRemarksOffline === 'function') {
      const allOut = [...(evalResult.poAttainment || []), ...(evalResult.psoAttainment || [])];
      const aiPo = mapper.generatePoRemarksOffline(allOut, state.cos, evalResult);
      allOut.forEach((p) => {
        if (forcePo) delete state.poRemarksManual[p.id];
        if (!state.poRemarksManual[p.id]) {
          state.poRemarks[p.id] = aiPo[p.id] || '';
        }
      });
    }
  }

  function recomputeAndSave() {
    evalResult = ENGINE.evaluateAll(state);
    ensureAiRemarksSynced();
    saveState();
    renderKpiStrip();
  }

  function getPos() {
    return state.pos || [];
  }

  function getEffectiveDepartment() {
    const c = state.course || {};
    if (c.department === 'Other') {
      return (c.customDepartment || '').trim() || 'Other';
    }
    return c.department || '';
  }

  function autoMapSyllabusWithAi({ mapPos = true, mapPsos = true, overwriteJustifications = true, showNotice = false } = {}) {
    const mapper = window.AI_WK_MAPPER;
    if (!mapper || typeof mapper.mapCosToOutcomesFromSyllabusOffline !== 'function') return;
    const validCos = (state.cos || []).filter((c) => String(c.statement || '').trim().length > 0);
    if (validCos.length === 0) {
      showToast('Please enter at least one Course Outcome statement before running AI mapping.');
      return false;
    }
    const res = mapper.mapCosToOutcomesFromSyllabusOffline({
      course: state.course,
      syllabusText: state.course?.syllabusText || '',
      cos: state.cos || [],
      pos: getPos(),
      psos: state.psos || [],
    });
    if (mapPos) {
      state.coPoDirectMap = res.poMap || {};
      state.coPoOverrides = {};
    }
    if (mapPsos) {
      state.coPsoDirectMap = res.psoMap || {};
      state.coPsoOverrides = {};
    }
    state.coMappingDone = true;
    if (overwriteJustifications && res.justifications) {
      (state.cos || []).forEach((co) => {
        if (res.justifications[co.id]) co.mappingJustification = res.justifications[co.id];
      });
    }
    recomputeAndSave();
    if (showNotice) {
      showToast(`AI mapped entered COs → ${mapPos && mapPsos ? 'POs & Active PSOs' : mapPsos ? 'PSOs' : 'POs'} directly from Syllabus & COs.`);
    }
    return true;
  }

  function autoMapPsosWithAi(showNotice = false) {
    autoMapSyllabusWithAi({ mapPos: false, mapPsos: true, overwriteJustifications: false, showNotice });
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

  function fmt(val, digits = 2) {
    if (val === null || val === undefined || Number.isNaN(val)) return '—';
    return Number(val).toFixed(digits);
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      el.hidden = true;
    }, 3000);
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
    document.getElementById('modalFooter').innerHTML = footerHtml;
    backdrop.hidden = false;
    if (typeof onMount === 'function') onMount();
  }

  function closeModal() {
    document.getElementById('modalBackdrop').hidden = true;
  }

  // ---------- KPI Strip ----------

  function renderKpiStrip() {
    const cos = state.cos;
    const pos = getPos();
    const coVals = cos.map((c) => evalResult.coSummary[c.id]?.overallLevel).filter((v) => v !== null && v !== undefined);
    const avgCo = coVals.length ? coVals.reduce((a, b) => a + b, 0) / coVals.length : null;
    const coAttainedCount = cos.filter((c) => evalResult.coSummary[c.id]?.attained === true).length;

    const mappedPos = evalResult.poAttainment.filter((p) => p.overallAttainment !== null);
    const avgPo = mappedPos.length ? mappedPos.reduce((a, p) => a + p.overallAttainment, 0) / mappedPos.length : null;
    const poAttainedCount = mappedPos.filter((p) => p.attained === true).length;
    const totalMappedPairs = Object.values(evalResult.coPoMatrix).filter((c) => c.effectiveLevel > 0).length;

    document.getElementById('kpiStrip').innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Active Course</div>
        <div class="kpi-value" style="font-size:17px">${esc(state.course.courseCode || '—')}</div>
        <div class="kpi-sub">${esc(state.course.courseTitle || 'Untitled Course')}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Syllabus &rarr; CO–PO Links</div>
        <div class="kpi-value">${totalMappedPairs} <span style="font-size:13px;font-weight:600;color:var(--text-muted)">/ ${cos.length * pos.length}</span></div>
        <div class="kpi-sub">${cos.length} COs &middot; ${pos.length} POs &middot; ${(state.psos || []).length} PSOs</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Students Evaluated</div>
        <div class="kpi-value">${state.students.length}</div>
        <div class="kpi-sub">${state.cieTerms.map((t) => esc(t.name)).join(' + ')} &middot; SEE (${state.settings.seeMode === 'co_wise' ? 'Q-wise' : 'Overall'})</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Avg CO Attainment</div>
        <div class="kpi-value">${fmt(avgCo)} <span style="font-size:13px;font-weight:600;color:var(--text-muted)">/ 3.00</span></div>
        <div class="kpi-sub">${coAttainedCount} of ${cos.length} COs &ge; target (${fmt(state.course.targetCoLevel)})</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Avg PO Attainment</div>
        <div class="kpi-value">${fmt(avgPo)} <span style="font-size:13px;font-weight:600;color:var(--text-muted)">/ 3.00</span></div>
        <div class="kpi-sub">${poAttainedCount} of ${mappedPos.length} mapped POs &ge; target (${fmt(state.course.targetPoLevel)})</div>
      </div>
    `;
  }

  // ---------- Tab Routing ----------

  function switchTab(tabId) {
    activeTab = tabId;
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabId);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tabId}`);
    });
    renderActiveTab();
  }

  function canManageAdminFrameworks() {
    if (window.SRIT_PORTAL && typeof window.SRIT_PORTAL.isAdmin === 'function') {
      return Boolean(window.SRIT_PORTAL.isAdmin());
    }
    return false;
  }

  function renderActiveTab() {
    recomputeAndSave();
    if (activeTab === 'course') renderCourseTab();
    else if (activeTab === 'mapping') renderMappingTab();
    else if (activeTab === 'direct') renderDirectTab();
    else if (activeTab === 'indirect') renderIndirectTab();
    else if (activeTab === 'attainment') renderAttainmentTab();
    else if (activeTab === 'report') renderReportTab();
  }

  // ---------- TAB 1: Course, Rubrics & Master Terms (PO/PSO CRUD) ----------

  function renderCourseTab() {
    const c = state.course;
    const s = state.settings;
    const rc = state.reportConfig || {};
    const pos = getPos();
    const isAdminRole = canManageAdminFrameworks();
    const lockAttr = isAdminRole ? '' : 'disabled title="Frozen: Only Admin can modify"';
    const lockBadge = isAdminRole
      ? '<span class="badge badge-success" style="margin-left:6px">Admin Editable</span>'
      : '<span class="badge badge-warn" style="margin-left:6px">Frozen (Admin Only)</span>';
    const panel = document.getElementById('tab-course');

    panel.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Course Metadata, Targets &amp; Signatories</h2>
            <p class="card-subtitle">Edit any course field, target level, or report signatory (Faculty, NBA Coordinator, HOD)</p>
          </div>
        </div>
        <div class="form-grid">
          <div class="field"><label>Institution / School</label><input data-course="institution" value="${esc(c.institution)}" /></div>
          <div class="field">
            <label>Department</label>
            <select id="selDepartment">
              ${DEPARTMENT_LIST.map((d) => `<option value="${esc(d)}" ${c.department === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}
            </select>
          </div>
          ${c.department === 'Other' ? `<div class="field"><label style="color:#c2410c">Specify Custom Department (Other)</label><input id="inpCustomDepartment" data-course="customDepartment" placeholder="e.g. Robotics & Automation Engineering" value="${esc(c.customDepartment || '')}" /></div>` : ''}
          <div class="field"><label>Program</label><input data-course="program" value="${esc(c.program)}" /></div>
          <div class="field"><label>Batch</label><input data-course="batch" placeholder="e.g. 2023-2027" value="${esc(c.batch || '')}" /></div>
          <div class="field"><label>Academic Year</label><input data-course="academicYear" value="${esc(c.academicYear)}" /></div>
          <div class="field"><label>Semester</label><input data-course="semester" value="${esc(c.semester)}" /></div>
          <div class="field"><label>Course Code</label><input data-course="courseCode" value="${esc(c.courseCode)}" /></div>
          <div class="field"><label>Course Title</label><input data-course="courseTitle" value="${esc(c.courseTitle)}" /></div>
          <div class="field"><label>Course Type</label><input data-course="courseType" value="${esc(c.courseType)}" /></div>
          <div class="field"><label>Credits</label><input type="number" step="1" min="0" data-course="credits" value="${esc(c.credits)}" /></div>
          <div class="field"><label>Faculty / Course Coordinator</label><input data-course="facultyName" value="${esc(c.facultyName)}" /></div>
          <div class="field"><label>NBA / OBE Coordinator</label><input data-rep="nbaCoordName" value="${esc(rc.nbaCoordName || '')}" /></div>
          <div class="field"><label>Head of Department (HOD)</label><input data-rep="hodName" value="${esc(rc.hodName || '')}" /></div>
          <div class="field"><label>Target CO Attainment (0–3)</label><input type="number" step="0.1" min="0" max="3" data-course="targetCoLevel" value="${esc(c.targetCoLevel)}" /></div>
          <div class="field"><label>Target PO Attainment (0–3)</label><input type="number" step="0.1" min="0" max="3" data-course="targetPoLevel" value="${esc(c.targetPoLevel)}" /></div>
          <div class="field"><label>Report Date</label><input type="date" data-rep="reportDate" value="${esc(rc.reportDate || '')}" /></div>
        </div>
      </div>

      <div class="card ${isAdminRole ? '' : 'frozen-admin-section'}">
        <div class="card-header">
          <div>
            <h3>CIE, CAA, SEE &amp; Direct/Indirect Rubrics ${lockBadge}</h3>
            <p class="card-subtitle">${isAdminRole ? 'Configure weightages &amp; attainment cutoffs independently for <strong>CIE</strong>, <strong>CAA</strong> (Continuous Academic Assessment), and <strong>SEE</strong>' : 'Read-only for HOD &amp; Faculty &mdash; only <strong>Admin</strong> can modify institution-wide rubrics and cutoffs.'}</p>
          </div>
        </div>
        <div class="form-grid">
          <div class="field"><label>CIE Weight in Direct (%)</label><input type="number" min="0" max="100" data-setting="cieWeight" value="${s.cieWeight}" ${lockAttr} /></div>
          <div class="field">
            <label>CAA Role in Direct Attainment</label>
            <select data-setting="caaModeInDirect" ${lockAttr}>
              <option value="inside_cie" ${s.caaModeInDirect !== 'separate_direct' ? 'selected' : ''}>Combined Inside CIE Internal (20:10 Scale)</option>
              <option value="separate_direct" ${s.caaModeInDirect === 'separate_direct' ? 'selected' : ''}>Separate CAA Weight in Direct Formula</option>
            </select>
          </div>
          <div class="field">
            <label>CAA Weight in Direct (%)</label>
            <input type="number" min="0" max="100" data-setting="caaWeight" value="${s.caaWeight ?? 0}" ${lockAttr} ${isAdminRole && s.caaModeInDirect !== 'separate_direct' ? 'title="Switch CAA Role to Separate CAA Weight to include standalone CAA% directly"' : ''} />
          </div>
          <div class="field"><label>SEE Weight in Direct (%)</label><input type="number" min="0" max="100" data-setting="seeWeight" value="${s.seeWeight}" ${lockAttr} /></div>
          <div class="field"><label>Direct Weight in Final CO (%)</label><input type="number" min="0" max="100" data-setting="directWeight" value="${s.directWeight}" ${lockAttr} /></div>
          <div class="field"><label>Indirect (CES) Weight (%)</label><input type="number" min="0" max="100" data-setting="indirectWeight" value="${s.indirectWeight}" ${lockAttr} /></div>

          <div class="field"><label>CIE Question Pass Mark (%)</label><input type="number" min="0" max="100" data-setting="ciePassThresholdPct" value="${s.ciePassThresholdPct}" ${lockAttr} /></div>
          <div class="field"><label>CIE Level 3 Min (%)</label><input type="number" min="0" max="100" data-setting="cieLevel3MinPct" value="${s.cieLevel3MinPct}" ${lockAttr} /></div>
          <div class="field"><label>CIE Level 2 Min (%)</label><input type="number" min="0" max="100" data-setting="cieLevel2MinPct" value="${s.cieLevel2MinPct}" ${lockAttr} /></div>
          <div class="field"><label>CIE Level 1 Min (%)</label><input type="number" min="0" max="100" data-setting="cieLevel1MinPct" value="${s.cieLevel1MinPct}" ${lockAttr} /></div>

          <div class="field"><label style="color:#c2410c">CAA Pass Mark (%)</label><input type="number" min="0" max="100" data-setting="caaPassThresholdPct" value="${s.caaPassThresholdPct ?? 50}" ${lockAttr} /></div>
          <div class="field"><label style="color:#c2410c">CAA Level 3 Min (%)</label><input type="number" min="0" max="100" data-setting="caaLevel3MinPct" value="${s.caaLevel3MinPct ?? 65}" ${lockAttr} /></div>
          <div class="field"><label style="color:#c2410c">CAA Level 2 Min (%)</label><input type="number" min="0" max="100" data-setting="caaLevel2MinPct" value="${s.caaLevel2MinPct ?? 55}" ${lockAttr} /></div>
          <div class="field"><label style="color:#c2410c">CAA Level 1 Min (%)</label><input type="number" min="0" max="100" data-setting="caaLevel1MinPct" value="${s.caaLevel1MinPct ?? 45}" ${lockAttr} /></div>

          <div class="field"><label>SEE Question Pass Mark (%)</label><input type="number" min="0" max="100" data-setting="seePassThresholdPct" value="${s.seePassThresholdPct}" ${lockAttr} /></div>
          <div class="field"><label>SEE Level 3 Min (%)</label><input type="number" min="0" max="100" data-setting="seeLevel3MinPct" value="${s.seeLevel3MinPct}" ${lockAttr} /></div>
          <div class="field"><label>SEE Level 2 Min (%)</label><input type="number" min="0" max="100" data-setting="seeLevel2MinPct" value="${s.seeLevel2MinPct}" ${lockAttr} /></div>
          <div class="field"><label>SEE Level 1 Min (%)</label><input type="number" min="0" max="100" data-setting="seeLevel1MinPct" value="${s.seeLevel1MinPct}" ${lockAttr} /></div>

          <div class="field"><label>CIE Best Exam Weight (%)</label><input type="number" min="0" max="100" data-setting="cieBestWeight" value="${s.cieBestWeight}" ${lockAttr} /></div>
          <div class="field"><label>CIE Other Exam Weight (%)</label><input type="number" min="0" max="100" data-setting="cieOtherWeight" value="${s.cieOtherWeight}" ${lockAttr} /></div>
          <div class="field">
            <label>CIE CO Combine Mode</label>
            <select data-setting="cieCombineMode" ${lockAttr}>
              <option value="weighted" ${s.cieCombineMode === 'weighted' ? 'selected' : ''}>Weighted (CIE Exam 20 : CAA 10)</option>
              <option value="equal_terms" ${s.cieCombineMode === 'equal_terms' ? 'selected' : ''}>Equal Avg of CIE Terms</option>
              <option value="exam_only" ${s.cieCombineMode === 'exam_only' ? 'selected' : ''}>CIE Exams Only (Exclude CAA)</option>
            </select>
          </div>
          <div class="field">
            <label>NA / Absent Policy</label>
            <select data-setting="absentPolicy" ${lockAttr}>
              <option value="exclude" ${s.absentPolicy === 'exclude' ? 'selected' : ''}>Exclude NA/Blank (Excel COUNT)</option>
              <option value="zero" ${s.absentPolicy === 'zero' ? 'selected' : ''}>Count NA/Blank as 0</option>
            </select>
          </div>
        </div>
      </div>

      <div class="card" style="padding:20px 22px;border-left:4px solid var(--primary)">
        <div class="card-header" style="margin-bottom:14px">
          <div>
            <h3>Program Specific Outcomes (PSOs) &mdash; ${esc(getEffectiveDepartment())} <span class="badge badge-primary" style="margin-left:6px">${state.psos.length} PSOs Loaded</span></h3>
            <p class="card-subtitle">Complete detailed PSO statements automatically loaded for the selected department. Exclusive CO&ndash;PSO AI mapping is performed in <strong>Tab 2</strong> right after entering your Course Outcomes (COs).</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm btn-outline" id="btnGoToMappingTab">Next: Enter COs &amp; Map in Tab 2 &rarr;</button>
            <button class="btn btn-sm btn-primary" id="btnAddPso">+ Add PSO</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th style="width:95px">PSO ID</th>
                <th style="min-width:520px">Detailed Program Specific Outcome (PSO) Statement</th>
                <th style="width:200px">CO&ndash;PSO Mapping Status</th>
                <th style="width:65px"></th>
              </tr>
            </thead>
            <tbody>
              ${state.psos.map((pso, idx) => {
                const mappedCos = state.coMappingDone
                  ? state.cos.map((co) => ({ id: co.id, m: evalResult.coPsoMatrix?.[`${co.id}:${pso.id}`]?.effectiveLevel || 0 })).filter((x) => x.m > 0)
                  : [];
                return `
                  <tr>
                    <td style="vertical-align:top;padding-top:12px"><input class="cell-input mono" style="font-weight:700" data-pso-id="${idx}" value="${esc(pso.id)}" /></td>
                    <td>
                      <textarea class="cell-input" rows="3" style="width:100%;min-width:460px;line-height:1.5;font-size:13.5px;padding:10px 12px;resize:vertical" data-pso-title="${idx}" placeholder="Enter detailed PSO statement...">${esc(pso.title)}</textarea>
                    </td>
                    <td id="psoMappedCell_${idx}" style="vertical-align:top;padding-top:12px">
                      ${!state.coMappingDone
                        ? '<span class="badge badge-warn">Pending CO Entry &amp; AI Mapping in Tab 2</span>'
                        : (mappedCos.length
                          ? mappedCos.map((x) => `<span class="badge badge-primary">${esc(x.id)}(${x.m})</span>`).join(' ')
                          : '<span class="badge badge-neutral">No CO Overlap</span>')}
                    </td>
                    <td class="text-center" style="vertical-align:top;padding-top:12px"><button class="btn btn-sm btn-danger-outline" data-del-pso="${idx}">Del</button></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card ${isAdminRole ? '' : 'frozen-admin-section'}">
        <div class="card-header">
          <div>
            <h3>Manage Program Outcomes (POs) ${lockBadge}</h3>
            <p class="card-subtitle">${isAdminRole ? 'Add, modify, or delete Program Outcomes (PO1–PO11). AI maps your Course Syllabus &amp; COs directly to these POs.' : 'Frozen for HOD &amp; Faculty &mdash; only <strong>Admin</strong> can modify Program Outcomes.'}</p>
          </div>
          <div style="display:flex;gap:6px">
            <button class="btn btn-sm btn-outline" id="btnRestorePos" ${lockAttr}>Reset 11 POs</button>
            <button class="btn btn-sm btn-primary" id="btnAddPo" ${lockAttr}>+ Add PO</button>
          </div>
        </div>
        <div class="table-wrap" style="max-height:420px;overflow:auto">
          <table>
            <thead><tr><th style="width:78px">PO</th><th style="width:230px">Title</th><th style="min-width:260px">Description / Accreditation Scope</th><th style="width:170px">Mapped COs</th><th style="width:55px"></th></tr></thead>
            <tbody>
              ${pos.map((po, pIdx) => {
                const mappedCos = state.cos
                  .map((co) => ({ id: co.id, m: evalResult.coPoMatrix?.[`${co.id}:${po.id}`]?.effectiveLevel || 0 }))
                  .filter((x) => x.m > 0);
                return `
                  <tr>
                    <td><input class="cell-input mono" data-po-id="${pIdx}" value="${esc(po.id)}" ${lockAttr} /></td>
                    <td><input class="cell-input" data-po-title="${pIdx}" value="${esc(po.title)}" ${lockAttr} /></td>
                    <td><input class="cell-input" data-po-desc="${pIdx}" value="${esc(po.description || '')}" placeholder="PO criterion keywords / scope..." ${lockAttr} /></td>
                    <td>${mappedCos.length ? mappedCos.map((x) => `<span class="badge badge-neutral">${esc(x.id)}(${x.m})</span>`).join(' ') : '—'}</td>
                    <td class="text-center"><button class="btn btn-sm btn-danger-outline" data-del-po="${pIdx}" ${lockAttr}>Del</button></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    const refreshPsoMappedInDom = () => {
      state.psos.forEach((pso, idx) => {
        const host = document.getElementById(`psoMappedCell_${idx}`);
        if (!host) return;
        const mappedCos = state.cos
          .map((co) => ({ id: co.id, m: evalResult.coPsoMatrix?.[`${co.id}:${pso.id}`]?.effectiveLevel || 0 }))
          .filter((x) => x.m > 0);
        host.innerHTML = mappedCos.length ? mappedCos.map((x) => `<span class="badge badge-primary">${esc(x.id)}(${x.m})</span>`).join(' ') : '<span class="badge badge-neutral">Unmapped</span>';
      });
    };

    const selDept = document.getElementById('selDepartment');
    if (selDept) {
      selDept.addEventListener('change', (e) => {
        const dept = e.target.value;
        state.course.department = dept;
        state.coPoDirectMap = {};
        state.coPsoDirectMap = {};
        state.coPoOverrides = {};
        state.coPsoOverrides = {};
        state.coMappingDone = false;
        if (dept === 'Other') {
          if (!state.course.customDepartment) {
            state.course.program = 'B.Tech in Specialized Engineering';
          }
          recomputeAndSave();
          showToast('Switched to Other department. Enter PSO details & COs, then run AI mapping in Tab 2.');
        } else if (DEPARTMENT_PRESETS[dept]) {
          state.course.program = DEPARTMENT_PRESETS[dept].program;
          state.psos = JSON.parse(JSON.stringify(DEPARTMENT_PRESETS[dept].psos));
          recomputeAndSave();
          showToast(`Loaded ${dept} (${state.psos.length} detailed PSOs). Next, enter COs in Tab 2 to run AI CO–PO & CO–PSO mapping.`);
        } else {
          recomputeAndSave();
        }
        renderCourseTab();
      });
    }

    // Bindings
    panel.querySelectorAll('[data-course]').forEach((el) => {
      el.addEventListener('input', (e) => {
        const key = e.target.dataset.course;
        state.course[key] = e.target.type === 'number' ? Number(e.target.value) : e.target.value;
        if (key === 'customDepartment' && state.course.department === 'Other') {
          if (state.course.customDepartment.trim()) {
            state.course.program = `B.Tech in ${state.course.customDepartment.trim()}`;
          }
          saveState();
          return;
        }
        recomputeAndSave();
      });
    });

    const btnGoTab2 = document.getElementById('btnGoToMappingTab');
    if (btnGoTab2) {
      btnGoTab2.addEventListener('click', () => switchTab('mapping'));
    }

    panel.querySelectorAll('[data-rep]').forEach((el) => {
      el.addEventListener('input', (e) => {
        state.reportConfig = state.reportConfig || {};
        state.reportConfig[e.target.dataset.rep] = e.target.value;
        saveState();
      });
    });

    panel.querySelectorAll('[data-setting]').forEach((el) => {
      el.addEventListener('change', (e) => {
        if (!canManageAdminFrameworks()) return showToast('Frozen: Only Admin can modify Rubrics.');
        const key = e.target.dataset.setting;
        state.settings[key] = e.target.type === 'number' ? Number(e.target.value) : e.target.value;
        recomputeAndSave();
        if (key === 'caaModeInDirect') renderCourseTab();
      });
    });

    // PSO CRUD
    document.getElementById('btnAddPso').addEventListener('click', () => {
      let maxNum = 0;
      state.psos.forEach((p) => { const m = /^PSO(\d+)$/i.exec(p.id); if (m) maxNum = Math.max(maxNum, Number(m[1])); });
      state.psos.push({ id: `PSO${maxNum + 1}`, title: `Program Specific Outcome ${maxNum + 1}` });
      if (state.coMappingDone) autoMapPsosWithAi(false);
      else recomputeAndSave();
      renderCourseTab();
    });
    panel.querySelectorAll('[data-pso-id]').forEach((el) => {
      el.addEventListener('change', (e) => {
        const idx = Number(e.target.dataset.psoId);
        const oldId = state.psos[idx].id;
        const newId = e.target.value.trim() || oldId;
        state.psos[idx].id = newId;
        if (oldId !== newId) {
          state.coPsoOverrides = state.coPsoOverrides || {};
          state.coPsoDirectMap = state.coPsoDirectMap || {};
          state.cos.forEach((co) => {
            if (state.coPsoOverrides[`${co.id}:${oldId}`] !== undefined) {
              state.coPsoOverrides[`${co.id}:${newId}`] = state.coPsoOverrides[`${co.id}:${oldId}`];
              delete state.coPsoOverrides[`${co.id}:${oldId}`];
            }
            if (state.coPsoDirectMap[`${co.id}:${oldId}`] !== undefined) {
              state.coPsoDirectMap[`${co.id}:${newId}`] = state.coPsoDirectMap[`${co.id}:${oldId}`];
              delete state.coPsoDirectMap[`${co.id}:${oldId}`];
            }
          });
        }
        recomputeAndSave();
        renderCourseTab();
      });
    });
    panel.querySelectorAll('[data-pso-title]').forEach((el) => {
      el.addEventListener('input', (e) => {
        state.psos[Number(e.target.dataset.psoTitle)].title = e.target.value;
        if (state.coMappingDone && state.course.department === 'Other') {
          autoMapPsosWithAi(false);
          refreshPsoMappedInDom();
          return;
        }
        recomputeAndSave();
      });
    });
    panel.querySelectorAll('[data-del-pso]').forEach((el) => {
      el.addEventListener('click', (e) => { state.psos.splice(Number(e.target.dataset.delPso), 1); recomputeAndSave(); renderCourseTab(); });
    });

    // PO CRUD
    document.getElementById('btnAddPo').addEventListener('click', () => {
      if (!canManageAdminFrameworks()) return showToast('Frozen: Only Admin can modify Program Outcomes.');
      let maxNum = 0;
      state.pos.forEach((p) => { const m = /^PO(\d+)$/i.exec(p.id); if (m) maxNum = Math.max(maxNum, Number(m[1])); });
      state.pos.push({ id: `PO${maxNum + 1}`, title: `Program Outcome ${maxNum + 1}`, description: '' });
      recomputeAndSave();
      renderCourseTab();
    });
    document.getElementById('btnRestorePos').addEventListener('click', () => {
      if (!canManageAdminFrameworks()) return showToast('Frozen: Only Admin can modify Program Outcomes.');
      state.pos = JSON.parse(JSON.stringify(DEFAULT_POS));
      recomputeAndSave();
      renderCourseTab();
      showToast('Restored canonical 11 POs.');
    });
    panel.querySelectorAll('[data-po-id]').forEach((el) => {
      el.addEventListener('change', (e) => {
        if (!canManageAdminFrameworks()) return showToast('Frozen: Only Admin can modify Program Outcomes.');
        const idx = Number(e.target.dataset.poId);
        const oldId = state.pos[idx].id;
        const newId = e.target.value.trim() || oldId;
        state.pos[idx].id = newId;
        if (oldId !== newId) {
          state.coPoDirectMap = state.coPoDirectMap || {};
          state.cos.forEach((co) => {
            if (state.coPoOverrides[`${co.id}:${oldId}`] !== undefined) {
              state.coPoOverrides[`${co.id}:${newId}`] = state.coPoOverrides[`${co.id}:${oldId}`];
              delete state.coPoOverrides[`${co.id}:${oldId}`];
            }
            if (state.coPoDirectMap[`${co.id}:${oldId}`] !== undefined) {
              state.coPoDirectMap[`${co.id}:${newId}`] = state.coPoDirectMap[`${co.id}:${oldId}`];
              delete state.coPoDirectMap[`${co.id}:${oldId}`];
            }
          });
        }
        recomputeAndSave();
        renderCourseTab();
      });
    });
    panel.querySelectorAll('[data-po-title]').forEach((el) => {
      el.addEventListener('input', (e) => { if (!canManageAdminFrameworks()) return; state.pos[Number(e.target.dataset.poTitle)].title = e.target.value; recomputeAndSave(); });
    });
    panel.querySelectorAll('[data-po-desc]').forEach((el) => {
      el.addEventListener('input', (e) => { if (!canManageAdminFrameworks()) return; state.pos[Number(e.target.dataset.poDesc)].description = e.target.value; saveState(); });
    });
    panel.querySelectorAll('[data-del-po]').forEach((el) => {
      el.addEventListener('click', (e) => { if (!canManageAdminFrameworks()) return showToast('Frozen: Only Admin can modify Program Outcomes.'); state.pos.splice(Number(e.target.dataset.delPo), 1); recomputeAndSave(); renderCourseTab(); });
    });
  }

  // ---------- TAB 2: Syllabus Upload, CO Entry & Exclusive CO-PO/PSO Mapping ----------

  function renderMappingTab() {
    const panel = document.getElementById('tab-mapping');
    const pos = getPos();
    const matrix = evalResult.coPoMatrix || {};
    const psoMatrix = evalResult.coPsoMatrix || {};
    const overrideCount = Object.keys(state.coPoOverrides || {}).length + Object.keys(state.coPsoOverrides || {}).length;
    const isMapped = Boolean(state.coMappingDone);
    const syllabusText = state.course?.syllabusText || '';
    const syllabusFile = state.course?.syllabusFile || null;
    const units = (window.AI_WK_MAPPER && typeof window.AI_WK_MAPPER.parseSyllabusUnits === 'function')
      ? window.AI_WK_MAPPER.parseSyllabusUnits(syllabusText)
      : [];

    const poColStats = pos.map((po) => {
      const vals = state.cos.map((co) => matrix[`${co.id}:${po.id}`]?.effectiveLevel || 0).filter((v) => v > 0);
      return { id: po.id, avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null };
    });
    const psoColStats = state.psos.map((pso) => {
      const vals = state.cos.map((co) => psoMatrix[`${co.id}:${pso.id}`]?.effectiveLevel || 0).filter((v) => v > 0);
      return { id: pso.id, avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null };
    });

    panel.innerHTML = `
      <div class="callout">
        <strong>CO-First Syllabus &amp; Exclusive PSO Mapping Workflow:</strong>
        1) Upload or paste the <strong>Course Syllabus</strong> &rarr;
        2) Enter/verify your <strong>Course Outcomes (CO1–CO6)</strong> &rarr;
        3) Click <strong>&#10024; Map Entered COs &rarr; POs &amp; Active PSOs (AI)</strong> to generate both the <strong>CO–PO Matrix</strong> and the <strong>Exclusive CO–PSO Matrix</strong> &rarr;
        4) Adjust CO–PO / CO–PSO levels or Attainment Targets if needed.
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2>Step 2A: Course Syllabus Input (Upload or Paste Units &amp; Topics)</h2>
            <p class="card-subtitle">
              Uploaded file: <strong>${syllabusFile ? `${esc(syllabusFile.name)} (${Math.round((syllabusFile.size || 0) / 1024) || 1} KB)` : 'Using pasted / sample syllabus text'}</strong> &middot; Detected ${units.length} Unit(s)
            </p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <label class="btn btn-sm btn-outline" style="cursor:pointer">&#128194; Upload Syllabus (.docx/.txt/.pdf)<input type="file" id="inpSyllabusFile" accept=".txt,.md,.csv,.tsv,.docx,.pdf" style="display:none" /></label>
            <button class="btn btn-sm btn-danger-outline" id="btnClearSyllabus">Clear Syllabus</button>
          </div>
        </div>
        <div style="margin-bottom:8px;padding:7px 10px;background:#fff7ed;border:1px solid #fed7aa;border-radius:6px;font-size:12px;color:#9a3412">
          <strong>Flexible Syllabus Scope:</strong> Any CO may reference the complete syllabus or specific matching units (no compulsory <code>CO# &rarr; Unit</code> rule). Entering the <strong>same CO statement &amp; BTL</strong> always yields the exact same mapped units, PO/PSO levels, and justification.
        </div>
        <div class="field" style="margin-bottom:8px">
          <label>Course Syllabus Text (Editable — saved automatically; click AI Map below after entering COs)</label>
          <textarea id="txtSyllabusInput" rows="6" style="line-height:1.45;font-size:12.5px" placeholder="Paste Unit-wise syllabus topics, textbook scope, lab experiments, and standards here...">${esc(syllabusText)}</textarea>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:5px">
          ${units.length ? units.map((u) => `<span class="badge badge-neutral" title="${esc(u.body.slice(0, 140))}">${esc(u.heading.slice(0, 52))}</span>`).join('') : '<span class="badge badge-neutral">Tip: Include UNIT-I / UNIT-II headings for automatic CO2–CO6 unit alignment</span>'}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2>Step 2B: Enter Course Outcomes (COs) &amp; Bloom's Levels</h2>
            <p class="card-subtitle">Enter all Course Outcomes first; CO–PO &amp; Exclusive CO–PSO mapping runs only after COs are entered and you trigger AI Mapping below</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm btn-primary" id="btnAddCo">+ Add CO</button>
            <button class="btn btn-sm btn-ai" id="btnRunDirectAiMap">&#10024; Map Entered COs &rarr; POs &amp; Active PSOs (Offline AI)</button>
            <button class="btn btn-sm btn-outline" id="btnAiMapWks">&#10024; AI Studio (Gemini / OpenAI / Ollama)</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th style="width:82px">CO ID</th>
                <th style="min-width:300px">Course Outcome Statement</th>
                <th style="width:145px">Bloom's Level</th>
                <th style="min-width:220px">Mapped POs &amp; PSOs</th>
                <th style="width:60px"></th>
              </tr>
            </thead>
            <tbody>
              ${state.cos.map((co, idx) => {
                const mappedPo = isMapped
                  ? pos.map((p) => ({ id: p.id, lvl: matrix[`${co.id}:${p.id}`]?.effectiveLevel || 0 })).filter((x) => x.lvl > 0)
                  : [];
                const mappedPso = isMapped
                  ? state.psos.map((p) => ({ id: p.id, lvl: psoMatrix[`${co.id}:${p.id}`]?.effectiveLevel || 0 })).filter((x) => x.lvl > 0)
                  : [];
                return `
                  <tr>
                    <td><input class="cell-input mono" style="font-weight:700" data-co-id="${idx}" value="${esc(co.id)}" /></td>
                    <td><input class="cell-input" data-co-stmt="${idx}" value="${esc(co.statement)}" placeholder="Enter Course Outcome statement..." /></td>
                    <td>
                      <select class="cell-select" data-co-bloom="${idx}">
                        ${BLOOMS_LEVELS.map((bl) => `<option value="${bl.id}" ${co.bloom === bl.id ? 'selected' : ''}>${bl.label}</option>`).join('')}
                      </select>
                    </td>
                    <td>
                      <div style="display:flex;flex-wrap:wrap;gap:4px">
                        ${!isMapped
                          ? '<span class="badge badge-warn">Awaiting AI Map</span>'
                          : `
                            ${mappedPo.map((x) => `<span class="badge badge-neutral">${esc(x.id)}(${x.lvl})</span>`).join('')}
                            ${mappedPso.map((x) => `<span class="badge badge-primary">${esc(x.id)}(${x.lvl})</span>`).join('')}
                            ${(!mappedPo.length && !mappedPso.length) ? '<span class="badge badge-neutral">Unmapped</span>' : ''}
                          `}
                      </div>
                    </td>
                    <td class="text-center">${state.cos.length > 1 ? `<button class="btn btn-sm btn-danger-outline" data-del-co="${idx}">Del</button>` : ''}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      ${!isMapped ? `
        <div class="card" style="border-left:4px solid #f59e0b;background:#fffbeb">
          <div class="card-header" style="margin-bottom:0">
            <div>
              <h3 style="margin:0 0 4px">Mapping Pending CO Entry</h3>
              <p class="card-subtitle" style="margin:0">CO&ndash;PO Mapping and Exclusive CO&ndash;PSO Mapping are generated <strong>only after COs are entered</strong>. Finish entering your CO statements above, then click <strong>&#10024; Map Entered COs &rarr; POs &amp; Active PSOs (Offline AI)</strong> or <strong>AI Studio</strong>.</p>
            </div>
            <button class="btn btn-ai" id="btnPendingRunAi">&#10024; Generate CO&ndash;PO &amp; Exclusive CO&ndash;PSO Mapping Now</button>
          </div>
        </div>
      ` : `
        <div class="card">
          <div class="card-header">
            <div>
              <h2>Step 2C: Justification of Syllabus &amp; CO&ndash;PO/PSO Mapping</h2>
              <p class="card-subtitle">Documents how Syllabus units and CO statements establish each CO&ndash;PO &amp; CO&ndash;PSO correlation; printed directly in NBA Reports</p>
            </div>
            <button class="btn btn-sm btn-outline" id="btnAutoWkJust">Auto-Fill Justifications from Syllabus &amp; Matrix</button>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style="width:70px">CO</th>
                  <th style="width:230px">Mapped POs &amp; PSOs</th>
                  <th>Detailed Justification (Grounded in Syllabus &amp; CO Statement)</th>
                </tr>
              </thead>
              <tbody>
                ${state.cos.map((co, idx) => {
                  const poList = pos.map((p) => ({ id: p.id, lvl: matrix[`${co.id}:${p.id}`]?.effectiveLevel || 0 })).filter((x) => x.lvl > 0);
                  const psoList = state.psos.map((p) => ({ id: p.id, lvl: psoMatrix[`${co.id}:${p.id}`]?.effectiveLevel || 0 })).filter((x) => x.lvl > 0);
                  return `
                    <tr>
                      <td class="mono"><strong>${esc(co.id)}</strong><br><span style="font-size:11px;color:var(--text-muted)">${esc(co.bloom)}</span></td>
                      <td>
                        <div style="display:flex;flex-wrap:wrap;gap:4px">
                          ${poList.map((x) => `<span class="badge badge-neutral">${esc(x.id)} (${x.lvl})</span>`).join('')}
                          ${psoList.map((x) => `<span class="badge badge-primary">${esc(x.id)} (${x.lvl})</span>`).join('')}
                          ${(!poList.length && !psoList.length) ? '<span class="badge badge-neutral">None</span>' : ''}
                        </div>
                      </td>
                      <td>
                        <textarea class="cell-input" rows="3" style="line-height:1.4" data-co-wkjust="${idx}" placeholder="Explain syllabus units, topics, and tools supporting PO/PSO links for ${esc(co.id)}...">${esc(co.mappingJustification || '')}</textarea>
                      </td>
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
              <h2>Step 2D: AI-Generated CO&ndash;PO &amp; CO&ndash;PSO Correlation Matrix (Active Department)</h2>
              <p class="card-subtitle">AI assigns initial CO&ndash;PO &amp; CO&ndash;PSO levels (<code>1 = Low, 2 = Moderate, 3 = Strong</code>). <strong>Modify any cell below</strong> to change correlation levels &mdash; all downstream Direct, Indirect, Final PO/PSO Attainment levels, Remarks, Charts &amp; Reports update automatically.</p>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              ${overrideCount > 0 ? `<button class="btn btn-sm btn-outline" id="btnResetOverrides">Reset ${overrideCount} Override(s) to AI</button>` : ''}
              <button class="btn btn-sm btn-ai" id="btnRecomputeMatrix">&#10024; Re-Run Offline Syllabus AI</button>
              <button class="btn btn-sm btn-primary" id="btnStep2GoAttainment">Next: View Final Attainment (Tab 5) &rarr;</button>
            </div>
          </div>

          <div class="inline-controls">
            <div class="field">
              <label>CO Attainment Target Level (0–3)</label>
              <input type="number" step="0.1" min="0" max="3" data-tab2-course="targetCoLevel" value="${state.course.targetCoLevel}" />
            </div>
            <div class="field">
              <label>PO / PSO Attainment Target Level (0–3)</label>
              <input type="number" step="0.1" min="0" max="3" data-tab2-course="targetPoLevel" value="${state.course.targetPoLevel}" />
            </div>
          </div>

          <h3 style="margin:6px 0 8px;font-size:14px">CO&ndash;PO Correlation &amp; Next-Level Attainment (${pos.length} POs)</h3>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>CO</th>
                  ${pos.map((po) => `<th class="text-center" title="${esc(po.title)}">${esc(po.id)}</th>`).join('')}
                </tr>
              </thead>
              <tbody>
                ${state.cos.map((co) => `
                  <tr>
                    <td class="mono"><strong>${esc(co.id)}</strong></td>
                    ${pos.map((po) => {
                      const key = `${co.id}:${po.id}`;
                      const cell = matrix[key] || { effectiveLevel: 0, calculatedLevel: 0, isOverridden: false };
                      const lvl = cell.effectiveLevel;
                      const ovr = cell.isOverridden;
                      return `
                        <td class="text-center" title="${esc(co.id)} → ${esc(po.id)}: AI=${cell.calculatedLevel}, Active=${lvl}">
                          <select class="corr-select corr-${lvl} ${ovr ? 'corr-ovr' : ''}" data-sel-copo="${key}">
                            <option value="auto" ${!ovr ? 'selected' : ''}>${cell.calculatedLevel === 0 ? '-' : cell.calculatedLevel} (AI)</option>
                            <option value="0" ${ovr && lvl === 0 ? 'selected' : ''}>- (0)</option>
                            <option value="1" ${ovr && lvl === 1 ? 'selected' : ''}>1 (Low)</option>
                            <option value="2" ${ovr && lvl === 2 ? 'selected' : ''}>2 (Mod)</option>
                            <option value="3" ${ovr && lvl === 3 ? 'selected' : ''}>3 (High)</option>
                          </select>
                        </td>
                      `;
                    }).join('')}
                  </tr>
                `).join('')}
              </tbody>
              <tfoot>
                <tr>
                  <td>Mapping Avg (M)</td>
                  ${poColStats.map((st) => `<td class="text-center mono"><strong>${st.avg !== null ? st.avg.toFixed(2) : '-'}</strong></td>`).join('')}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <div class="card" style="border-left:4px solid #c2410c">
          <div class="card-header">
            <div>
              <h2>Exclusive CO&ndash;PSO Mapping Matrix (${esc(getEffectiveDepartment())})</h2>
              <p class="card-subtitle">Dedicated CO&ndash;PSO mapping table exclusively for the active department's PSOs. Direct, Indirect &amp; Final PO/PSO Attainment rows are shown in <strong>Tab 5 (CO &amp; PO Attainment)</strong>.</p>
            </div>
          </div>

          <div style="margin-bottom:12px;padding:10px 12px;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;font-size:12.5px;line-height:1.5">
            ${state.psos.length
              ? state.psos.map((pso) => `<div><strong>${esc(pso.id)}:</strong> ${esc(pso.title)}</div>`).join('')
              : '<div>No PSOs defined for this department. Add PSOs in Tab 1.</div>'}
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style="width:140px">CO</th>
                  ${state.psos.map((pso) => `<th class="text-center" style="background:#c2410c" title="${esc(pso.title)}">${esc(pso.id)}</th>`).join('')}
                </tr>
              </thead>
              <tbody>
                ${state.cos.map((co) => `
                  <tr>
                    <td class="mono"><strong>${esc(co.id)}</strong></td>
                    ${state.psos.map((pso) => {
                      const key = `${co.id}:${pso.id}`;
                      const cell = psoMatrix[key] || { effectiveLevel: 0, calculatedLevel: 0, isOverridden: false };
                      const lvl = cell.effectiveLevel;
                      const ovr = cell.isOverridden;
                      return `
                        <td class="text-center" style="background:#fff7ed" title="${esc(co.id)} → ${esc(pso.id)}: AI=${cell.calculatedLevel}, Active=${lvl}">
                          <select class="corr-select corr-${lvl} ${ovr ? 'corr-ovr' : ''}" data-sel-copso="${key}">
                            <option value="auto" ${!ovr ? 'selected' : ''}>${cell.calculatedLevel === 0 ? '-' : cell.calculatedLevel} (AI)</option>
                            <option value="0" ${ovr && lvl === 0 ? 'selected' : ''}>- (0)</option>
                            <option value="1" ${ovr && lvl === 1 ? 'selected' : ''}>1 (Low)</option>
                            <option value="2" ${ovr && lvl === 2 ? 'selected' : ''}>2 (Mod)</option>
                            <option value="3" ${ovr && lvl === 3 ? 'selected' : ''}>3 (High)</option>
                          </select>
                        </td>
                      `;
                    }).join('')}
                  </tr>
                `).join('')}
              </tbody>
              <tfoot>
                <tr>
                  <td>Mapping Avg (M)</td>
                  ${psoColStats.map((st) => `<td class="text-center mono"><strong>${st.avg !== null ? st.avg.toFixed(2) : '-'}</strong></td>`).join('')}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      `}
    `;

    document.getElementById('btnAiMapWks').addEventListener('click', openAiMappingModal);
    document.getElementById('btnRunDirectAiMap').addEventListener('click', () => {
      if (autoMapSyllabusWithAi({ mapPos: true, mapPsos: true, overwriteJustifications: true, showNotice: true })) {
        renderMappingTab();
      }
    });
    const pendingAiBtn = document.getElementById('btnPendingRunAi');
    if (pendingAiBtn) {
      pendingAiBtn.addEventListener('click', () => {
        if (autoMapSyllabusWithAi({ mapPos: true, mapPsos: true, overwriteJustifications: true, showNotice: true })) {
          renderMappingTab();
        }
      });
    }
    const recomputeBtn = document.getElementById('btnRecomputeMatrix');
    if (recomputeBtn) {
      recomputeBtn.addEventListener('click', () => {
        if (autoMapSyllabusWithAi({ mapPos: true, mapPsos: true, overwriteJustifications: true, showNotice: true })) {
          renderMappingTab();
        }
      });
    }

    document.getElementById('inpSyllabusFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const extracted = await XLSX.extractTextFromSyllabusFile(file);
        state.course.syllabusText = extracted;
        state.course.syllabusFile = { name: file.name, size: file.size || 0, type: file.type || '' };
        saveState();
        renderMappingTab();
        showToast(`Loaded "${file.name}". Review Syllabus & COs, then click Map Entered COs to run AI mapping.`);
      } catch (err) {
        showToast(err.message || 'Could not read syllabus file.');
      }
      e.target.value = '';
    });

    document.getElementById('txtSyllabusInput').addEventListener('input', (e) => {
      state.course.syllabusText = e.target.value;
      saveState();
    });

    document.getElementById('btnClearSyllabus').addEventListener('click', () => {
      state.course.syllabusText = '';
      state.course.syllabusFile = null;
      saveState();
      renderMappingTab();
      showToast('Cleared syllabus text.');
    });

    document.getElementById('btnAddCo').addEventListener('click', () => {
      let maxNum = 0;
      state.cos.forEach((c) => { const m = /^CO(\d+)$/i.exec(c.id); if (m) maxNum = Math.max(maxNum, Number(m[1])); });
      const nextNum = maxNum + 1;
      const newId = `CO${nextNum}`;
      state.cos.push({ id: newId, statement: '', bloom: 'L3', mappingJustification: '', remarks: '' });
      state.surveyCounts[newId] = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
      recomputeAndSave();
      renderMappingTab();
    });

    panel.querySelectorAll('[data-co-id]').forEach((el) => {
      el.addEventListener('change', (e) => {
        const idx = Number(e.target.dataset.coId);
        const oldId = state.cos[idx].id;
        const newId = e.target.value.trim() || oldId;
        if (oldId === newId) return;
        state.cos[idx].id = newId;
        state.cieItems.forEach((it) => { if (it.coId === oldId) it.coId = newId; });
        state.seeItems.forEach((it) => { if (it.coId === oldId) it.coId = newId; });
        if (state.surveyCounts[oldId]) { state.surveyCounts[newId] = state.surveyCounts[oldId]; delete state.surveyCounts[oldId]; }
        pos.forEach((po) => {
          if (state.coPoDirectMap?.[`${oldId}:${po.id}`] !== undefined) {
            state.coPoDirectMap[`${newId}:${po.id}`] = state.coPoDirectMap[`${oldId}:${po.id}`];
            delete state.coPoDirectMap[`${oldId}:${po.id}`];
          }
          if (state.coPoOverrides?.[`${oldId}:${po.id}`] !== undefined) {
            state.coPoOverrides[`${newId}:${po.id}`] = state.coPoOverrides[`${oldId}:${po.id}`];
            delete state.coPoOverrides[`${oldId}:${po.id}`];
          }
        });
        state.psos.forEach((pso) => {
          if (state.coPsoDirectMap?.[`${oldId}:${pso.id}`] !== undefined) {
            state.coPsoDirectMap[`${newId}:${pso.id}`] = state.coPsoDirectMap[`${oldId}:${pso.id}`];
            delete state.coPsoDirectMap[`${oldId}:${pso.id}`];
          }
          if (state.coPsoOverrides?.[`${oldId}:${pso.id}`] !== undefined) {
            state.coPsoOverrides[`${newId}:${pso.id}`] = state.coPsoOverrides[`${oldId}:${pso.id}`];
            delete state.coPsoOverrides[`${oldId}:${pso.id}`];
          }
        });
        recomputeAndSave();
        renderMappingTab();
      });
    });

    panel.querySelectorAll('[data-co-stmt]').forEach((el) => {
      el.addEventListener('input', (e) => { state.cos[Number(e.target.dataset.coStmt)].statement = e.target.value; recomputeAndSave(); });
    });

    panel.querySelectorAll('[data-co-wkjust]').forEach((el) => {
      el.addEventListener('input', (e) => { state.cos[Number(e.target.dataset.coWkjust)].mappingJustification = e.target.value; saveState(); });
    });

    const autoJustBtn = document.getElementById('btnAutoWkJust');
    if (autoJustBtn) {
      autoJustBtn.addEventListener('click', () => {
        const mapper = window.AI_WK_MAPPER;
        const aiRes = (mapper && typeof mapper.mapCosToOutcomesFromSyllabusOffline === 'function')
          ? mapper.mapCosToOutcomesFromSyllabusOffline({ course: state.course, syllabusText: state.course?.syllabusText || '', cos: state.cos, pos, psos: state.psos })
          : null;
        state.cos.forEach((co) => {
          const mappedPos = pos.map((p) => ({ id: p.id, lvl: matrix[`${co.id}:${p.id}`]?.effectiveLevel || 0 })).filter((x) => x.lvl > 0).map((x) => `${x.id}(${x.lvl})`);
          const mappedPsos = state.psos.map((p) => ({ id: p.id, lvl: psoMatrix[`${co.id}:${p.id}`]?.effectiveLevel || 0 })).filter((x) => x.lvl > 0).map((x) => `${x.id}(${x.lvl})`);
          const detail = aiRes?.coDetails?.find((d) => d.coId === co.id);
          const unitLabel = detail?.syllabusUnit || 'Course Syllabus';
          if (!mappedPos.length && !mappedPsos.length) {
            co.mappingJustification = `${unitLabel}: No PO/PSO levels mapped yet for ${co.id}.`;
          } else {
            co.mappingJustification = `Syllabus Source: ${unitLabel}. For "${co.statement}" (Bloom's ${co.bloom || 'L3'}), curriculum coverage & assessments establish correlation with ${[...mappedPos, ...mappedPsos].join(', ')}.`;
          }
        });
        saveState();
        renderMappingTab();
        showToast('Auto-generated Syllabus-grounded CO–PO/PSO justifications.');
      });
    }

    panel.querySelectorAll('[data-co-bloom]').forEach((el) => {
      el.addEventListener('change', (e) => {
        state.cos[Number(e.target.dataset.coBloom)].bloom = e.target.value;
        recomputeAndSave();
      });
    });

    panel.querySelectorAll('[data-del-co]').forEach((el) => {
      el.addEventListener('click', (e) => { state.cos.splice(Number(e.target.dataset.delCo), 1); recomputeAndSave(); renderMappingTab(); });
    });

    const goAttBtn = document.getElementById('btnStep2GoAttainment');
    if (goAttBtn) {
      goAttBtn.addEventListener('click', () => switchTab('attainment'));
    }

    panel.querySelectorAll('[data-tab2-course]').forEach((el) => {
      el.addEventListener('change', (e) => {
        state.course[e.target.dataset.tab2Course] = Number(e.target.value) || 2.0;
        if (state.reportConfig) delete state.reportConfig.poSuggestions;
        recomputeAndSave();
        renderMappingTab();
        showToast(`Updated ${e.target.dataset.tab2Course === 'targetCoLevel' ? 'CO' : 'PO/PSO'} Target & recalculated attainment.`);
      });
    });

    panel.querySelectorAll('[data-sel-copo]').forEach((el) => {
      el.addEventListener('change', (e) => {
        const key = e.target.dataset.selCopo;
        state.coPoOverrides = state.coPoOverrides || {};
        if (e.target.value === 'auto') delete state.coPoOverrides[key];
        else state.coPoOverrides[key] = Number(e.target.value);
        if (state.reportConfig) delete state.reportConfig.poSuggestions;
        recomputeAndSave();
        renderMappingTab();
        const poId = key.split(':')[1];
        showToast(`Updated ${key} → ${e.target.value === 'auto' ? 'AI default' : 'Level ' + e.target.value}. ${poId} updated in CO & PO Attainment tab.`);
      });
    });

    panel.querySelectorAll('[data-sel-copso]').forEach((el) => {
      el.addEventListener('change', (e) => {
        const key = e.target.dataset.selCopso;
        state.coPsoOverrides = state.coPsoOverrides || {};
        if (e.target.value === 'auto') delete state.coPsoOverrides[key];
        else state.coPsoOverrides[key] = Number(e.target.value);
        if (state.reportConfig) delete state.reportConfig.poSuggestions;
        recomputeAndSave();
        renderMappingTab();
        const psoId = key.split(':')[1];
        showToast(`Updated ${key} → ${e.target.value === 'auto' ? 'AI default' : 'Level ' + e.target.value}. ${psoId} updated in CO & PO Attainment tab.`);
      });
    });

    const resetOvrBtn = document.getElementById('btnResetOverrides');
    if (resetOvrBtn) {
      resetOvrBtn.addEventListener('click', () => {
        state.coPoOverrides = {};
        state.coPsoOverrides = {};
        if (state.reportConfig) delete state.reportConfig.poSuggestions;
        recomputeAndSave();
        renderMappingTab();
        showToast('CO–PO & Exclusive CO–PSO matrices reset to AI-computed values & next-level attainment updated.');
      });
    }
  }

  function openAiMappingModal() {
    let lastAiResult = null;
    const pos = getPos();
    const savedCfg = (() => { try { return JSON.parse(sessionStorage.getItem('copo_ai_cfg') || '{}'); } catch { return {}; } })();

    openModal({
      title: '✨ AI Syllabus & CO → PO / PSO Mapping Assistant',
      bodyHtml: `
        <p style="margin-top:0">Automatically map your uploaded/pasted <strong>Course Syllabus</strong> and <strong>Course Outcomes</strong> directly to <strong>POs &amp; PSOs</strong> (levels 1–3) with justifications.</p>
        <div class="form-grid" style="margin-bottom:12px">
          <div class="field">
            <label>AI Provider</label>
            <select id="selAiProvider">
              <option value="offline" ${(!savedCfg.provider || savedCfg.provider === 'offline') ? 'selected' : ''}>Built-in Offline Syllabus AI (No Key Needed)</option>
              <option value="gemini" ${savedCfg.provider === 'gemini' ? 'selected' : ''}>Google Gemini API</option>
              <option value="openai" ${savedCfg.provider === 'openai' ? 'selected' : ''}>OpenAI / Compatible API</option>
              <option value="ollama" ${savedCfg.provider === 'ollama' ? 'selected' : ''}>Local Ollama (localhost:11434)</option>
            </select>
          </div>
          <div class="field" id="grpAiModel" style="display:none"><label>Model Name</label><input id="inpAiModel" value="${esc(savedCfg.model || '')}" /></div>
          <div class="field" id="grpAiBaseUrl" style="display:none"><label>API Base URL</label><input id="inpAiBaseUrl" value="${esc(savedCfg.baseUrl || '')}" /></div>
          <div class="field" id="grpAiKey" style="display:none"><label>API Key (Session Memory Only)</label><input type="password" id="inpAiKey" value="${esc(savedCfg.apiKey || '')}" /></div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:12px">
          <button class="btn btn-ai" id="btnRunAiMap">Generate Syllabus CO &rarr; PO / PSO Matrix</button>
          <span id="aiStatusText" style="font-size:12.5px;color:var(--text-muted)"></span>
        </div>
        <div id="aiPreviewContainer"></div>
      `,
      footerHtml: `
        <button class="btn btn-outline" id="btnAiCancel">Close</button>
        <button class="btn btn-primary" id="btnAiApplyAll" disabled>Apply Syllabus AI Matrix &amp; Justifications</button>
      `,
      onMount: () => {
        const selProv = document.getElementById('selAiProvider');
        const grpModel = document.getElementById('grpAiModel');
        const grpBase = document.getElementById('grpAiBaseUrl');
        const grpKey = document.getElementById('grpAiKey');
        const inpModel = document.getElementById('inpAiModel');
        const inpBase = document.getElementById('inpAiBaseUrl');
        const inpKey = document.getElementById('inpAiKey');
        const statusEl = document.getElementById('aiStatusText');
        const previewEl = document.getElementById('aiPreviewContainer');
        const btnApply = document.getElementById('btnAiApplyAll');

        function sync() {
          const p = selProv.value;
          grpModel.style.display = p === 'offline' ? 'none' : 'flex';
          grpBase.style.display = (p === 'openai' || p === 'ollama') ? 'flex' : 'none';
          grpKey.style.display = (p === 'gemini' || p === 'openai') ? 'flex' : 'none';
          if (p === 'gemini' && !inpModel.value) inpModel.value = 'gemini-2.5-flash';
          if (p === 'openai') { if (!inpModel.value || inpModel.value.startsWith('gemini')) inpModel.value = 'gpt-4o-mini'; if (!inpBase.value) inpBase.value = 'https://api.openai.com/v1'; }
          if (p === 'ollama') { if (!inpModel.value || inpModel.value.startsWith('gemini') || inpModel.value.startsWith('gpt')) inpModel.value = 'llama3.1'; if (!inpBase.value || inpBase.value.includes('openai')) inpBase.value = 'http://localhost:11434'; }
        }
        selProv.addEventListener('change', sync);
        sync();
        document.getElementById('btnAiCancel').addEventListener('click', closeModal);

        document.getElementById('btnRunAiMap').addEventListener('click', async () => {
          const cfg = {
            provider: selProv.value,
            model: inpModel.value.trim(),
            baseUrl: inpBase.value.trim(),
            apiKey: inpKey.value.trim(),
            course: state.course,
            syllabusText: state.course?.syllabusText || '',
            cos: state.cos,
            pos,
            psos: state.psos,
          };
          try { sessionStorage.setItem('copo_ai_cfg', JSON.stringify({ provider: cfg.provider, model: cfg.model, baseUrl: cfg.baseUrl, apiKey: cfg.apiKey })); } catch {}
          statusEl.textContent = 'Analyzing syllabus & CO statements...';
          btnApply.disabled = true;
          try {
            lastAiResult = await window.AI_WK_MAPPER.runAiSyllabusCoPoMapping(cfg);
            statusEl.textContent = `Completed via ${lastAiResult.provider}`;
            previewEl.innerHTML = `<div class="table-wrap"><table><thead><tr><th>CO</th><th>Mapped POs</th><th>Mapped PSOs</th><th>Confidence</th><th>Syllabus Rationale</th></tr></thead><tbody>
              ${(state.cos || []).map((co) => {
                const detail = lastAiResult.coDetails?.find((d) => d.coId === co.id) || {};
                const poBadges = pos.map((p) => ({ id: p.id, lvl: lastAiResult.poMap?.[`${co.id}:${p.id}`] || 0 })).filter((x) => x.lvl > 0);
                const psoBadges = state.psos.map((p) => ({ id: p.id, lvl: lastAiResult.psoMap?.[`${co.id}:${p.id}`] || 0 })).filter((x) => x.lvl > 0);
                return `<tr>
                  <td class="mono"><strong>${esc(co.id)}</strong></td>
                  <td>${poBadges.map((x) => `<span class="badge badge-neutral">${esc(x.id)}(${x.lvl})</span>`).join(' ') || '—'}</td>
                  <td>${psoBadges.map((x) => `<span class="badge badge-primary">${esc(x.id)}(${x.lvl})</span>`).join(' ') || '—'}</td>
                  <td><span class="badge ${detail.confidence === 'High' ? 'badge-success' : 'badge-warn'}">${esc(detail.confidence || 'Medium')}</span></td>
                  <td style="font-size:12px;white-space:pre-line;line-height:1.4">${esc(lastAiResult.justifications?.[co.id] || detail.justification || '')}</td>
                </tr>`;
              }).join('')}
            </tbody></table></div>`;
            btnApply.disabled = false;
          } catch (err) {
            statusEl.textContent = '';
            previewEl.innerHTML = `<div class="callout callout-warn">${esc(err.message)}</div>`;
          }
        });

        btnApply.addEventListener('click', () => {
          if (!lastAiResult) return;
          state.coPoDirectMap = { ...(lastAiResult.poMap || {}) };
          state.coPsoDirectMap = { ...(lastAiResult.psoMap || {}) };
          state.coPoOverrides = {};
          state.coPsoOverrides = {};
          state.coMappingDone = true;
          state.cos.forEach((co) => {
            const just = lastAiResult.justifications?.[co.id];
            if (just) co.mappingJustification = just;
          });
          closeModal();
          recomputeAndSave();
          renderMappingTab();
          showToast(`Applied Syllabus & CO AI matrix from ${lastAiResult.provider}.`);
        });
      },
    });
  }

  // ---------- TAB 3: CIE, SEE & Evidence Uploads ----------

  function renderEvidenceBoxHtml(key, title, subtitle, accept) {
    const ev = state.evidence?.[key];
    return `
      <div class="template-box">
        <h4>${title}</h4>
        <p style="margin:0 0 8px;font-size:12px;color:var(--text-muted)">${subtitle}</p>
        ${ev ? `
          <div style="font-size:12px;background:#fff;border:1px solid var(--border);border-radius:6px;padding:7px 9px;margin-bottom:8px">
            <strong>${esc(ev.name)}</strong> <span style="color:var(--text-muted)">(${Math.round((ev.size || 0) / 1024)} KB &middot; ${esc(ev.uploadedAt)})</span>
          </div>
          <div class="template-actions">
            <button class="btn btn-sm btn-outline" data-view-ev="${key}">Preview / View</button>
            <label class="btn btn-sm btn-primary" style="cursor:pointer">Replace<input type="file" data-up-ev="${key}" accept="${accept}" hidden /></label>
            <button class="btn btn-sm btn-danger-outline" data-del-ev="${key}">Remove</button>
          </div>
        ` : `
          <div class="template-actions">
            <label class="btn btn-sm btn-accent" style="cursor:pointer">
              Upload File (${accept})
              <input type="file" data-up-ev="${key}" accept="${accept}" hidden />
            </label>
          </div>
        `}
      </div>
    `;
  }

  function renderDirectTab() {
    const panel = document.getElementById('tab-direct');
    const { cie, see } = evalResult;
    const isCoWiseSee = state.settings.seeMode === 'co_wise';
    const examTerms = state.cieTerms.filter((t) => t.type === 'exam');
    const caaTerms = state.cieTerms.filter((t) => t.type !== 'exam');

    panel.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>1. Upload CIE-I, CIE-II Question Papers &amp; CAA Student Allotment</h2>
            <p class="card-subtitle">Attach question papers (PDF/DOCX/TXT/Image) and CAA student allotment sheets (Excel/CSV/PDF) for NBA audit evidence &amp; preview</p>
          </div>
        </div>
        <div class="grid-3">
          ${renderEvidenceBoxHtml('cie1Qp', 'CIE-I Question Paper', 'Upload CIE-I Question Paper (PDF, DOCX, TXT, Image)', '.pdf,.docx,.doc,.txt,.png,.jpg,.jpeg')}
          ${renderEvidenceBoxHtml('cie2Qp', 'CIE-II Question Paper', 'Upload CIE-II Question Paper (PDF, DOCX, TXT, Image)', '.pdf,.docx,.doc,.txt,.png,.jpg,.jpeg')}
          ${renderEvidenceBoxHtml('caaAllotment', 'CAA Allotment to Students', 'Upload CAA topics/allotment sheet (XLSX, CSV, PDF, DOCX)', '.xlsx,.xls,.csv,.tsv,.pdf,.docx,.txt')}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2>2. Institutional Excel Templates (With Live Formulas) &amp; File Upload</h2>
            <p class="card-subtitle">Download <code>.xlsx</code> templates pre-built with <code>SUM</code>, <code>ROUNDUP</code>, <code>MAX/MIN</code>, <code>COUNT</code>, <code>COUNTIF</code>, <code>AVERAGEIF</code> &amp; Level formulas, or upload your existing CIE / SEE sheets</p>
          </div>
        </div>
        <div class="grid-2">
          <div class="template-box">
            <h4>CIE Excel Formula Template (${state.cieTerms.map((t) => esc(t.name)).join(' + ')} &rarr; CIA)</h4>
            <div class="template-cols">Sr. No. | Roll Number | Student Name | ${state.cieTerms.map((t) => `${esc(t.name)} Qs + T(${t.maxRaw}) + T(${t.scaleTo})`).join(' | ')} | CIE(20) | CAA(10) | GRAND TOTAL CIA(30)</div>
            <div class="template-actions">
              <button class="btn btn-sm btn-primary" id="btnDlCieXlsx">Download CIE Template (.xlsx w/ Formulas)</button>
              <button class="btn btn-sm btn-outline" id="btnDlCieCsv">Download CIE (.csv)</button>
              <label class="btn btn-sm btn-accent" style="cursor:pointer">
                Upload CIE Sheet (.xlsx / .csv)
                <input type="file" id="inpUploadCie" accept=".xlsx,.xls,.csv,.tsv,.txt" hidden />
              </label>
            </div>
          </div>

          <div class="template-box">
            <h4>SEE Excel Formula Template (${isCoWiseSee ? `${state.seeItems.length} Questions` : 'Overall Total'})</h4>
            <div class="template-cols">Sr. No. | Roll Number | Student Name | ${isCoWiseSee ? state.seeItems.slice(0, 12).map((i) => esc(i.name)).join(' | ') + (state.seeItems.length > 12 ? ` | ... (+${state.seeItems.length - 12})` : '') : `SEE Total (${state.settings.seeMaxMarks})`}</div>
            <div class="template-actions">
              <button class="btn btn-sm btn-primary" id="btnDlSeeXlsx">Download SEE Template (.xlsx w/ Formulas)</button>
              <button class="btn btn-sm btn-outline" id="btnDlSeeCsv">Download SEE (.csv)</button>
              <label class="btn btn-sm btn-accent" style="cursor:pointer">
                Upload SEE Sheet (.xlsx / .csv)
                <input type="file" id="inpUploadSee" accept=".xlsx,.xls,.csv,.tsv,.txt" hidden />
              </label>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3>3. Manage Assessment Terms (Add / Modify / Delete Any CIE Term)</h3>
            <p class="card-subtitle">Configure terms such as <code>CIE-I</code>, <code>CIE-II</code>, <code>CAA</code>, or add extra terms (e.g. <code>Quiz</code>, <code>Lab</code>)</p>
          </div>
          <button class="btn btn-sm btn-primary" id="btnAddCieTerm">+ Add CIE Term</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Term Name</th><th>Type</th><th class="text-center">Raw Max (e.g. 30)</th><th class="text-center">Scaled To (e.g. 20)</th><th style="width:65px"></th></tr></thead>
            <tbody>
              ${state.cieTerms.map((t, idx) => `
                <tr>
                  <td><input class="cell-input" data-term-name="${idx}" value="${esc(t.name)}" /></td>
                  <td>
                    <select class="cell-select" data-term-type="${idx}">
                      <option value="exam" ${t.type === 'exam' ? 'selected' : ''}>Exam (80/20 Best+Other)</option>
                      <option value="caa" ${t.type !== 'exam' ? 'selected' : ''}>CAA / Assignment (Additive)</option>
                    </select>
                  </td>
                  <td class="text-center"><input type="number" min="1" class="cell-input cell-input-num" data-term-raw="${idx}" value="${t.maxRaw}" /></td>
                  <td class="text-center"><input type="number" min="1" class="cell-input cell-input-num" data-term-scale="${idx}" value="${t.scaleTo}" /></td>
                  <td class="text-center">${state.cieTerms.length > 1 ? `<button class="btn btn-sm btn-danger-outline" data-del-term="${idx}">Del</button>` : ''}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h3>CIE Questions &amp; CO Mapping</h3>
              <p class="card-subtitle">Add, edit, or delete any question across CIE-I, CIE-II, CAA, etc.</p>
            </div>
            <button class="btn btn-sm btn-primary" id="btnAddCieItem">+ Add CIE Q</button>
          </div>
          <div class="table-wrap" style="max-height:360px;overflow:auto">
            <table>
              <thead><tr><th>Term</th><th>Question</th><th>Mapped CO</th><th style="width:76px">Max</th><th style="width:55px"></th></tr></thead>
              <tbody>
                ${state.cieItems.map((item, idx) => `
                  <tr>
                    <td>
                      <select class="cell-select" data-cie-term="${idx}">
                        ${state.cieTerms.map((t) => `<option value="${esc(t.id)}" ${item.termId === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
                      </select>
                    </td>
                    <td><input class="cell-input" data-cie-name="${idx}" value="${esc(item.name)}" /></td>
                    <td>
                      <select class="cell-select" data-cie-co="${idx}">
                        <option value="ALL" ${item.coId === 'ALL' ? 'selected' : ''}>ALL COs</option>
                        ${state.cos.map((co) => `<option value="${esc(co.id)}" ${item.coId === co.id ? 'selected' : ''}>${esc(co.id)}</option>`).join('')}
                      </select>
                    </td>
                    <td><input type="number" min="1" class="cell-input cell-input-num" data-cie-max="${idx}" value="${item.maxMarks}" /></td>
                    <td class="text-center"><button class="btn btn-sm btn-danger-outline" data-del-cie="${idx}">Del</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3>SEE Questions &amp; CO Mapping</h3>
              <p class="card-subtitle">Question-wise SEE sheet (<code>1a..11B</code>) or Overall SEE Total</p>
            </div>
            ${isCoWiseSee ? `<button class="btn btn-sm btn-primary" id="btnAddSeeItem">+ Add SEE Q</button>` : ''}
          </div>
          <div class="form-grid" style="margin-bottom:10px">
            <div class="field">
              <label>SEE Mode</label>
              <select id="selSeeMode">
                <option value="co_wise" ${isCoWiseSee ? 'selected' : ''}>Question-wise SEE Sheet (1a..11B)</option>
                <option value="overall" ${!isCoWiseSee ? 'selected' : ''}>Overall SEE Total Marks</option>
              </select>
            </div>
            ${!isCoWiseSee ? `<div class="field"><label>Max SEE Marks</label><input type="number" min="1" id="inpSeeMaxMarks" value="${state.settings.seeMaxMarks}" /></div>` : ''}
          </div>
          ${isCoWiseSee ? `
            <div class="table-wrap" style="max-height:300px;overflow:auto">
              <table>
                <thead><tr><th>Question</th><th>Mapped CO</th><th style="width:76px">Max</th><th style="width:55px"></th></tr></thead>
                <tbody>
                  ${state.seeItems.map((item, idx) => `
                    <tr>
                      <td><input class="cell-input" data-see-name="${idx}" value="${esc(item.name)}" /></td>
                      <td>
                        <select class="cell-select" data-see-co="${idx}">
                          <option value="ALL" ${item.coId === 'ALL' ? 'selected' : ''}>ALL COs</option>
                          ${state.cos.map((co) => `<option value="${esc(co.id)}" ${item.coId === co.id ? 'selected' : ''}>${esc(co.id)}</option>`).join('')}
                        </select>
                      </td>
                      <td><input type="number" min="1" class="cell-input cell-input-num" data-see-max="${idx}" value="${item.maxMarks}" /></td>
                      <td class="text-center"><button class="btn btn-sm btn-danger-outline" data-del-see="${idx}">Del</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : `<div class="callout" style="margin-bottom:0">Using single Overall SEE Total out of ${state.settings.seeMaxMarks}.</div>`}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2>4. Student Marks Register (Live Calculated CIE-I, CIE-II, CAA, CIA &amp; SEE)</h2>
            <p class="card-subtitle">Enter numeric marks or <code>NA</code> for unattempted choice questions. Calculated columns update automatically.</p>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px">
            <button class="btn btn-sm btn-primary" id="btnAddStudent">+ Add Student</button>
            <button class="btn btn-sm btn-outline" id="btnPasteMarks">Paste Excel / CSV</button>
            <button class="btn btn-sm btn-outline" id="btnExportMarksCsv">Export All CSV</button>
            <button class="btn btn-sm btn-danger-outline" id="btnClearStudents">Clear Students</button>
          </div>
        </div>

        <div class="table-wrap" style="max-height:500px;overflow:auto">
          <table>
            <thead>
              <tr>
                <th class="sticky-col-1">Roll Number</th>
                <th class="sticky-col-2">Student Name</th>
                ${state.cieTerms.map((term) => {
                  const qs = state.cieItems.filter((it) => it.termId === term.id);
                  return qs.map((it) => `<th class="text-center">${esc(term.name)}<br>${esc(it.name)} <span>(${it.coId})</span></th>`).join('')
                    + `<th class="text-center" style="background:#27272a">${esc(term.name)}<br>T(${term.maxRaw})</th>`
                    + `<th class="text-center" style="background:#3f3f46">${esc(term.name)}<br>T(${term.scaleTo})</th>`;
                }).join('')}
                <th class="text-center" style="background:#c2410c">CIE(${examTerms[0]?.scaleTo || 20})</th>
                <th class="text-center" style="background:#c2410c">CAA(${caaTerms.reduce((a, t) => a + (Number(t.scaleTo) || 10), 0)})</th>
                <th class="text-center" style="background:#f36f21">CIA Total</th>
                ${isCoWiseSee
                  ? state.seeItems.map((it) => `<th class="text-center" style="background:#111111">SEE ${esc(it.name)}<br><span>${it.coId}(${it.maxMarks})</span></th>`).join('')
                  : `<th class="text-center" style="background:#111111">SEE Total(${state.settings.seeMaxMarks})</th>`
                }
                <th style="width:50px"></th>
              </tr>
            </thead>
            <tbody>
              <tr style="background:#f4f4f5;font-weight:700">
                <td class="sticky-col-1"></td>
                <td class="sticky-col-2">Max Marks</td>
                ${state.cieTerms.map((term) => {
                  const qs = state.cieItems.filter((it) => it.termId === term.id);
                  return qs.map((it) => `<td class="text-center mono">${esc(it.maxMarks)}</td>`).join('')
                    + `<td class="text-center mono" style="background:#e4e4e7">${esc(term.maxRaw)}</td>`
                    + `<td class="text-center mono" style="background:#e4e4e7">${esc(term.scaleTo)}</td>`;
                }).join('')}
                <td class="text-center mono" style="background:#fed7aa">${examTerms[0]?.scaleTo || 20}</td>
                <td class="text-center mono" style="background:#fed7aa">${caaTerms.reduce((a, t) => a + (Number(t.scaleTo) || 10), 0)}</td>
                <td class="text-center mono" style="background:#fed7aa">${(Number(examTerms[0]?.scaleTo) || 20) + caaTerms.reduce((a, t) => a + (Number(t.scaleTo) || 10), 0)}</td>
                ${isCoWiseSee
                  ? state.seeItems.map((it) => `<td class="text-center mono">${esc(it.maxMarks)}</td>`).join('')
                  : `<td class="text-center mono">${state.settings.seeMaxMarks}</td>`
                }
                <td></td>
              </tr>
              ${state.students.length === 0 ? `
                <tr><td colspan="20" class="text-center" style="padding:24px;color:var(--text-muted)">No students loaded. Upload CIE / SEE Excel sheets or click <strong>+ Add Student</strong>.</td></tr>
              ` : state.students.map((stu, sIdx) => {
                const st = cie.studentTotals[stu.id] || { byTerm: {}, cieExamScore: 0, caaScore: 0, grandTotalCia: 0 };
                return `
                  <tr>
                    <td class="sticky-col-1"><input class="cell-input mono" data-stu-usn="${sIdx}" value="${esc(stu.usn)}" /></td>
                    <td class="sticky-col-2"><input class="cell-input" data-stu-name="${sIdx}" value="${esc(stu.name)}" /></td>
                    ${state.cieTerms.map((term) => {
                      const qs = state.cieItems.filter((it) => it.termId === term.id);
                      const bt = st.byTerm[term.id] || { raw: 0, scaled: 0 };
                      return qs.map((it) => `<td class="text-center"><input class="cell-input cell-input-num" data-stu-cie="${sIdx}:${it.id}" value="${esc(stu.cie?.[it.id] ?? '')}" /></td>`).join('')
                        + `<td class="text-center mono" id="st-raw-${sIdx}-${esc(term.id)}" style="background:#fafafa"><strong>${bt.raw}</strong></td>`
                        + `<td class="text-center mono" id="st-scl-${sIdx}-${esc(term.id)}" style="background:#fff7ed"><strong>${bt.scaled}</strong></td>`;
                    }).join('')}
                    <td class="text-center mono" id="st-cie-${sIdx}" style="background:#fff7ed"><strong>${st.cieExamScore}</strong></td>
                    <td class="text-center mono" id="st-caa-${sIdx}" style="background:#fff7ed"><strong>${st.caaScore}</strong></td>
                    <td class="text-center mono" id="st-cia-${sIdx}" style="background:#ffedd5;color:#111111"><strong>${st.grandTotalCia}</strong></td>
                    ${isCoWiseSee
                      ? state.seeItems.map((it) => `<td class="text-center"><input class="cell-input cell-input-num" data-stu-see="${sIdx}:${it.id}" value="${esc(stu.see?.[it.id] ?? '')}" /></td>`).join('')
                      : `<td class="text-center"><input class="cell-input cell-input-num" data-stu-seetotal="${sIdx}" value="${esc(stu.seeTotal ?? '')}" /></td>`
                    }
                    <td class="text-center"><button class="btn btn-sm btn-danger-outline" data-del-stu="${sIdx}">&times;</button></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
            <tfoot>
              <tr>
                <td class="sticky-col-1"></td>
                <td class="sticky-col-2"><strong># Students Attempted</strong></td>
                ${state.cieTerms.map((term) => {
                  const qs = state.cieItems.filter((it) => it.termId === term.id);
                  return qs.map((it) => `<td class="text-center mono" id="q-att-${esc(it.id)}">${cie.questionStats?.[it.id]?.attempted ?? 0}</td>`).join('') + '<td></td><td></td>';
                }).join('')}
                <td></td><td></td><td></td>
                ${isCoWiseSee
                  ? state.seeItems.map((it) => `<td class="text-center mono" id="sq-att-${esc(it.id)}">${see.questionStats?.[it.id]?.attempted ?? 0}</td>`).join('')
                  : `<td></td>`
                }
                <td></td>
              </tr>
              <tr style="background:#fff7ed">
                <td class="sticky-col-1" style="background:#fff7ed"></td>
                <td class="sticky-col-2" style="background:#fff7ed;color:#c2410c"><strong>Course Outcomes Mapping</strong></td>
                ${state.cieTerms.map((term) => {
                  const qs = state.cieItems.filter((it) => it.termId === term.id);
                  return qs.map((it) => `
                    <td class="text-center" style="background:#fff7ed">
                      <select class="cell-select mono" style="min-width:68px;font-weight:700;border-color:#fb923c" data-tpl-cie-co="${esc(it.id)}">
                        ${state.cos.map((co) => `<option value="${esc(co.id)}" ${it.coId === co.id ? 'selected' : ''}>${esc(co.id)}</option>`).join('')}
                        <option value="ALL" ${it.coId === 'ALL' ? 'selected' : ''}>ALL</option>
                      </select>
                    </td>
                  `).join('') + '<td></td><td></td>';
                }).join('')}
                <td></td><td></td><td></td>
                ${isCoWiseSee
                  ? state.seeItems.map((it) => `
                    <td class="text-center" style="background:#fff7ed">
                      <select class="cell-select mono" style="min-width:68px;font-weight:700;border-color:#fb923c" data-tpl-see-co="${esc(it.id)}">
                        ${state.cos.map((co) => `<option value="${esc(co.id)}" ${it.coId === co.id ? 'selected' : ''}>${esc(co.id)}</option>`).join('')}
                        <option value="ALL" ${it.coId === 'ALL' ? 'selected' : ''}>ALL</option>
                      </select>
                    </td>
                  `).join('')
                  : `<td class="text-center mono" style="background:#fff7ed">ALL</td>`
                }
                <td></td>
              </tr>
              <tr>
                <td class="sticky-col-1"></td>
                <td class="sticky-col-2"><strong># Students Attained</strong></td>
                ${state.cieTerms.map((term) => {
                  const qs = state.cieItems.filter((it) => it.termId === term.id);
                  return qs.map((it) => `<td class="text-center mono" id="q-pass-${esc(it.id)}">${cie.questionStats?.[it.id]?.attained ?? 0}</td>`).join('') + '<td></td><td></td>';
                }).join('')}
                <td></td><td></td><td></td>
                ${isCoWiseSee
                  ? state.seeItems.map((it) => `<td class="text-center mono" id="sq-pass-${esc(it.id)}">${see.questionStats?.[it.id]?.attained ?? 0}</td>`).join('')
                  : `<td></td>`
                }
                <td></td>
              </tr>
              <tr>
                <td class="sticky-col-1"></td>
                <td class="sticky-col-2"><strong>% Attainment</strong></td>
                ${state.cieTerms.map((term) => {
                  const qs = state.cieItems.filter((it) => it.termId === term.id);
                  return qs.map((it) => {
                    const p = cie.questionStats?.[it.id]?.pctAttainment;
                    return `<td class="text-center mono" id="q-pct-${esc(it.id)}"><strong>${p !== null && p !== undefined ? p.toFixed(1) + '%' : '—'}</strong></td>`;
                  }).join('') + '<td></td><td></td>';
                }).join('')}
                <td></td><td></td><td></td>
                ${isCoWiseSee
                  ? state.seeItems.map((it) => {
                    const p = see.questionStats?.[it.id]?.pctAttainment;
                    return `<td class="text-center mono" id="sq-pct-${esc(it.id)}"><strong>${p !== null && p !== undefined ? p.toFixed(1) + '%' : '—'}</strong></td>`;
                  }).join('')
                  : `<td></td>`
                }
                <td></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div class="card ${canManageAdminFrameworks() ? '' : 'frozen-admin-section'}">
        <div class="card-header">
          <div>
            <h3>5. Vary Threshold Values &amp; Level Cutoffs ${canManageAdminFrameworks() ? '<span class="badge badge-success" style="margin-left:6px">Admin Editable</span>' : '<span class="badge badge-warn" style="margin-left:6px">Frozen (Admin Only)</span>'}</h3>
            <p class="card-subtitle">${canManageAdminFrameworks() ? 'Modify question pass thresholds, CIE/SEE level cutoffs, and Direct/Indirect weights' : 'Frozen for HOD &amp; Faculty &mdash; only <strong>Admin</strong> can modify CIE/SEE/Direct/Indirect rubric thresholds.'}</p>
          </div>
        </div>
        <div class="inline-controls" style="margin-bottom:0">
          <div class="field"><label>CIE Question Pass %</label><input type="number" min="0" max="100" data-dir-setting="ciePassThresholdPct" value="${state.settings.ciePassThresholdPct}" ${canManageAdminFrameworks() ? '' : 'disabled'} /></div>
          <div class="field"><label>SEE Question Pass %</label><input type="number" min="0" max="100" data-dir-setting="seePassThresholdPct" value="${state.settings.seePassThresholdPct}" ${canManageAdminFrameworks() ? '' : 'disabled'} /></div>
          <div class="field"><label>CIE Level 3 Min %</label><input type="number" min="0" max="100" data-dir-setting="cieLevel3MinPct" value="${state.settings.cieLevel3MinPct}" ${canManageAdminFrameworks() ? '' : 'disabled'} /></div>
          <div class="field"><label>CIE Level 2 Min %</label><input type="number" min="0" max="100" data-dir-setting="cieLevel2MinPct" value="${state.settings.cieLevel2MinPct}" ${canManageAdminFrameworks() ? '' : 'disabled'} /></div>
          <div class="field"><label>CIE Level 1 Min %</label><input type="number" min="0" max="100" data-dir-setting="cieLevel1MinPct" value="${state.settings.cieLevel1MinPct}" ${canManageAdminFrameworks() ? '' : 'disabled'} /></div>
          <div class="field"><label>SEE Level 3 Min %</label><input type="number" min="0" max="100" data-dir-setting="seeLevel3MinPct" value="${state.settings.seeLevel3MinPct}" ${canManageAdminFrameworks() ? '' : 'disabled'} /></div>
          <div class="field"><label>SEE Level 2 Min %</label><input type="number" min="0" max="100" data-dir-setting="seeLevel2MinPct" value="${state.settings.seeLevel2MinPct}" ${canManageAdminFrameworks() ? '' : 'disabled'} /></div>
          <div class="field"><label>SEE Level 1 Min %</label><input type="number" min="0" max="100" data-dir-setting="seeLevel1MinPct" value="${state.settings.seeLevel1MinPct}" ${canManageAdminFrameworks() ? '' : 'disabled'} /></div>
          <div class="field"><label>CIE Weight (%)</label><input type="number" min="0" max="100" data-dir-setting="cieWeight" value="${state.settings.cieWeight}" ${canManageAdminFrameworks() ? '' : 'disabled'} /></div>
          <div class="field"><label>SEE Weight (%)</label><input type="number" min="0" max="100" data-dir-setting="seeWeight" value="${state.settings.seeWeight}" ${canManageAdminFrameworks() ? '' : 'disabled'} /></div>
          <div class="field"><label>Direct Weight (%)</label><input type="number" min="0" max="100" data-dir-setting="directWeight" value="${state.settings.directWeight}" ${canManageAdminFrameworks() ? '' : 'disabled'} /></div>
          <div class="field"><label>Indirect Weight (%)</label><input type="number" min="0" max="100" data-dir-setting="indirectWeight" value="${state.settings.indirectWeight}" ${canManageAdminFrameworks() ? '' : 'disabled'} /></div>
        </div>
      </div>

      <div id="directSummaryCards">${renderDirectBreakdownHtml(cie, see)}</div>
    `;

    // Bind Evidence Uploads
    panel.querySelectorAll('[data-up-ev]').forEach((el) => {
      el.addEventListener('change', (e) => {
        const key = e.target.dataset.upEv;
        const file = e.target.files[0];
        if (file) handleEvidenceUpload(key, file);
        e.target.value = '';
      });
    });
    panel.querySelectorAll('[data-view-ev]').forEach((el) => {
      el.addEventListener('click', (e) => openEvidencePreviewModal(e.target.dataset.viewEv));
    });
    panel.querySelectorAll('[data-del-ev]').forEach((el) => {
      el.addEventListener('click', (e) => {
        state.evidence[e.target.dataset.delEv] = null;
        saveState();
        renderDirectTab();
        showToast('Attachment removed.');
      });
    });

    // Bind Term CRUD
    document.getElementById('btnAddCieTerm').addEventListener('click', () => {
      const idx = state.cieTerms.length + 1;
      const id = `TERM_${Date.now()}`;
      state.cieTerms.push({ id, name: `CIE-${idx}`, type: 'exam', maxRaw: 30, scaleTo: 20 });
      recomputeAndSave();
      renderDirectTab();
    });
    panel.querySelectorAll('[data-term-name]').forEach((el) => {
      el.addEventListener('change', (e) => { state.cieTerms[Number(e.target.dataset.termName)].name = e.target.value; recomputeAndSave(); renderDirectTab(); });
    });
    panel.querySelectorAll('[data-term-type]').forEach((el) => {
      el.addEventListener('change', (e) => { state.cieTerms[Number(e.target.dataset.termType)].type = e.target.value; recomputeAndSave(); renderDirectTab(); });
    });
    panel.querySelectorAll('[data-term-raw]').forEach((el) => {
      el.addEventListener('change', (e) => { state.cieTerms[Number(e.target.dataset.termRaw)].maxRaw = Number(e.target.value) || 30; recomputeAndSave(); renderDirectTab(); });
    });
    panel.querySelectorAll('[data-term-scale]').forEach((el) => {
      el.addEventListener('change', (e) => { state.cieTerms[Number(e.target.dataset.termScale)].scaleTo = Number(e.target.value) || 20; recomputeAndSave(); renderDirectTab(); });
    });
    panel.querySelectorAll('[data-del-term]').forEach((el) => {
      el.addEventListener('click', (e) => {
        const idx = Number(e.target.dataset.delTerm);
        const termId = state.cieTerms[idx].id;
        state.cieTerms.splice(idx, 1);
        state.cieItems = state.cieItems.filter((it) => it.termId !== termId);
        recomputeAndSave();
        renderDirectTab();
      });
    });

    // Bind CIE Questions
    document.getElementById('btnAddCieItem').addEventListener('click', () => {
      const n = state.cieItems.length + 1;
      state.cieItems.push({ id: `CIE_${Date.now()}_${n}`, termId: state.cieTerms[0]?.id || 'CIE-I', name: `Q${n}`, coId: state.cos[0]?.id || 'CO1', maxMarks: 8 });
      recomputeAndSave();
      renderDirectTab();
    });
    panel.querySelectorAll('[data-cie-term]').forEach((el) => {
      el.addEventListener('change', (e) => { state.cieItems[Number(e.target.dataset.cieTerm)].termId = e.target.value; recomputeAndSave(); renderDirectTab(); });
    });
    panel.querySelectorAll('[data-cie-name]').forEach((el) => {
      el.addEventListener('change', (e) => { state.cieItems[Number(e.target.dataset.cieName)].name = e.target.value; recomputeAndSave(); renderDirectTab(); });
    });
    panel.querySelectorAll('[data-cie-co]').forEach((el) => {
      el.addEventListener('change', (e) => { state.cieItems[Number(e.target.dataset.cieCo)].coId = e.target.value; recomputeAndSave(); renderDirectTab(); });
    });
    panel.querySelectorAll('[data-cie-max]').forEach((el) => {
      el.addEventListener('change', (e) => { state.cieItems[Number(e.target.dataset.cieMax)].maxMarks = Number(e.target.value) || 1; recomputeAndSave(); renderDirectTab(); });
    });
    panel.querySelectorAll('[data-del-cie]').forEach((el) => {
      el.addEventListener('click', (e) => { state.cieItems.splice(Number(e.target.dataset.delCie), 1); recomputeAndSave(); renderDirectTab(); });
    });

    // Bind SEE
    document.getElementById('selSeeMode').addEventListener('change', (e) => { state.settings.seeMode = e.target.value; recomputeAndSave(); renderDirectTab(); });
    const inpSeeMax = document.getElementById('inpSeeMaxMarks');
    if (inpSeeMax) inpSeeMax.addEventListener('change', (e) => { state.settings.seeMaxMarks = Number(e.target.value) || 100; recomputeAndSave(); renderDirectTab(); });
    const btnAddSee = document.getElementById('btnAddSeeItem');
    if (btnAddSee) {
      btnAddSee.addEventListener('click', () => {
        const n = state.seeItems.length + 1;
        state.seeItems.push({ id: `SEE_${Date.now()}_${n}`, name: `Q${n}`, coId: state.cos[0]?.id || 'CO1', maxMarks: 10 });
        recomputeAndSave();
        renderDirectTab();
      });
    }
    panel.querySelectorAll('[data-see-name]').forEach((el) => {
      el.addEventListener('change', (e) => { state.seeItems[Number(e.target.dataset.seeName)].name = e.target.value; recomputeAndSave(); renderDirectTab(); });
    });
    panel.querySelectorAll('[data-see-co]').forEach((el) => {
      el.addEventListener('change', (e) => { state.seeItems[Number(e.target.dataset.seeCo)].coId = e.target.value; recomputeAndSave(); renderDirectTab(); });
    });
    panel.querySelectorAll('[data-see-max]').forEach((el) => {
      el.addEventListener('change', (e) => { state.seeItems[Number(e.target.dataset.seeMax)].maxMarks = Number(e.target.value) || 1; recomputeAndSave(); renderDirectTab(); });
    });
    panel.querySelectorAll('[data-del-see]').forEach((el) => {
      el.addEventListener('click', (e) => { state.seeItems.splice(Number(e.target.dataset.delSee), 1); recomputeAndSave(); renderDirectTab(); });
    });

    // Live Threshold Controls
    function refreshDirectSummariesOnly() {
      recomputeAndSave();
      document.getElementById('directSummaryCards').innerHTML = renderDirectBreakdownHtml(evalResult.cie, evalResult.see);
      (state.cieItems || []).forEach((it) => {
        const qs = evalResult.cie?.questionStats?.[it.id];
        const elA = document.getElementById(`q-att-${it.id}`);
        const elP = document.getElementById(`q-pass-${it.id}`);
        const elPct = document.getElementById(`q-pct-${it.id}`);
        if (elA && qs) elA.textContent = qs.attempted ?? 0;
        if (elP && qs) elP.textContent = qs.attained ?? 0;
        if (elPct && qs) elPct.innerHTML = `<strong>${qs.pctAttainment !== null && qs.pctAttainment !== undefined ? qs.pctAttainment.toFixed(1) + '%' : '—'}</strong>`;
      });
      (state.seeItems || []).forEach((it) => {
        const qs = evalResult.see?.questionStats?.[it.id];
        const elA = document.getElementById(`sq-att-${it.id}`);
        const elP = document.getElementById(`sq-pass-${it.id}`);
        const elPct = document.getElementById(`sq-pct-${it.id}`);
        if (elA && qs) elA.textContent = qs.attempted ?? 0;
        if (elP && qs) elP.textContent = qs.attained ?? 0;
        if (elPct && qs) elPct.innerHTML = `<strong>${qs.pctAttainment !== null && qs.pctAttainment !== undefined ? qs.pctAttainment.toFixed(1) + '%' : '—'}</strong>`;
      });
    }
    panel.querySelectorAll('[data-tpl-cie-co]').forEach((el) => {
      el.addEventListener('change', (e) => {
        const itemId = e.target.dataset.tplCieCo;
        const item = state.cieItems.find((x) => x.id === itemId);
        if (item) {
          item.coId = e.target.value;
          recomputeAndSave();
          renderDirectTab();
          showToast(`Updated ${item.name} Course Outcomes Mapping to ${item.coId}.`);
        }
      });
    });
    panel.querySelectorAll('[data-tpl-see-co]').forEach((el) => {
      el.addEventListener('change', (e) => {
        const itemId = e.target.dataset.tplSeeCo;
        const item = state.seeItems.find((x) => x.id === itemId);
        if (item) {
          item.coId = e.target.value;
          recomputeAndSave();
          renderDirectTab();
          showToast(`Updated SEE ${item.name} Course Outcomes Mapping to ${item.coId}.`);
        }
      });
    });
    panel.querySelectorAll('[data-dir-setting]').forEach((el) => {
      el.addEventListener('input', (e) => {
        if (!canManageAdminFrameworks()) return showToast('Frozen: Only Admin can modify CIE/SEE/Direct/Indirect rubric thresholds.');
        state.settings[e.target.dataset.dirSetting] = Number(e.target.value);
        refreshDirectSummariesOnly();
      });
    });

    // Student Marks Edits
    panel.querySelectorAll('[data-stu-usn]').forEach((el) => {
      el.addEventListener('input', (e) => { state.students[Number(e.target.dataset.stuUsn)].usn = e.target.value; saveState(); });
    });
    panel.querySelectorAll('[data-stu-name]').forEach((el) => {
      el.addEventListener('input', (e) => { state.students[Number(e.target.dataset.stuName)].name = e.target.value; saveState(); });
    });
    panel.querySelectorAll('[data-stu-cie]').forEach((el) => {
      el.addEventListener('input', (e) => {
        const [sIdxStr, itemId] = e.target.dataset.stuCie.split(':');
        const sIdx = Number(sIdxStr);
        const stu = state.students[sIdx];
        stu.cie = stu.cie || {};
        stu.cie[itemId] = e.target.value;
        refreshDirectSummariesOnly();
        const st = evalResult.cie.studentTotals[stu.id];
        if (st) {
          state.cieTerms.forEach((t) => {
            const rEl = document.getElementById(`st-raw-${sIdx}-${t.id}`);
            const sEl = document.getElementById(`st-scl-${sIdx}-${t.id}`);
            if (rEl) rEl.innerHTML = `<strong>${st.byTerm[t.id]?.raw ?? 0}</strong>`;
            if (sEl) sEl.innerHTML = `<strong>${st.byTerm[t.id]?.scaled ?? 0}</strong>`;
          });
          const cieEl = document.getElementById(`st-cie-${sIdx}`);
          const caaEl = document.getElementById(`st-caa-${sIdx}`);
          const ciaEl = document.getElementById(`st-cia-${sIdx}`);
          if (cieEl) cieEl.innerHTML = `<strong>${st.cieExamScore}</strong>`;
          if (caaEl) caaEl.innerHTML = `<strong>${st.caaScore}</strong>`;
          if (ciaEl) ciaEl.innerHTML = `<strong>${st.grandTotalCia}</strong>`;
        }
      });
    });
    panel.querySelectorAll('[data-stu-see]').forEach((el) => {
      el.addEventListener('input', (e) => {
        const [sIdxStr, itemId] = e.target.dataset.stuSee.split(':');
        const stu = state.students[Number(sIdxStr)];
        stu.see = stu.see || {};
        stu.see[itemId] = e.target.value;
        refreshDirectSummariesOnly();
      });
    });
    panel.querySelectorAll('[data-stu-seetotal]').forEach((el) => {
      el.addEventListener('input', (e) => { state.students[Number(e.target.dataset.stuSeetotal)].seeTotal = e.target.value; refreshDirectSummariesOnly(); });
    });
    panel.querySelectorAll('[data-del-stu]').forEach((el) => {
      el.addEventListener('click', (e) => { state.students.splice(Number(e.target.dataset.delStu), 1); recomputeAndSave(); renderDirectTab(); });
    });

    // Toolbar & Templates
    document.getElementById('btnDlCieXlsx').addEventListener('click', () => downloadCieFormulaWorkbook());
    document.getElementById('btnDlCieCsv').addEventListener('click', () => downloadCsvTemplate('cie'));
    document.getElementById('btnDlSeeXlsx').addEventListener('click', () => downloadSeeFormulaWorkbook());
    document.getElementById('btnDlSeeCsv').addEventListener('click', () => downloadCsvTemplate('see'));

    document.getElementById('inpUploadCie').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const rows = await XLSX.parseSpreadsheetFile(file);
        importInstitutionalCieRows(rows);
      } catch (err) {
        showToast(`CIE upload error: ${err.message}`);
      }
      e.target.value = '';
    });

    document.getElementById('inpUploadSee').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const rows = await XLSX.parseSpreadsheetFile(file);
        importInstitutionalSeeRows(rows);
      } catch (err) {
        showToast(`SEE upload error: ${err.message}`);
      }
      e.target.value = '';
    });

    document.getElementById('btnAddStudent').addEventListener('click', () => {
      const idx = state.students.length + 1;
      state.students.push({ id: `STU_${Date.now()}`, usn: `ROLL${String(idx).padStart(3, '0')}`, name: `Student ${idx}`, cie: {}, seeTotal: '', see: {} });
      recomputeAndSave();
      renderDirectTab();
    });
    document.getElementById('btnClearStudents').addEventListener('click', () => {
      state.students = [];
      recomputeAndSave();
      renderDirectTab();
      showToast('Student marks cleared.');
    });
    document.getElementById('btnExportMarksCsv').addEventListener('click', exportMarksCsv);
    document.getElementById('btnPasteMarks').addEventListener('click', openPasteMarksModal);
  }

  function renderDirectBreakdownHtml(cie, see) {
    return `
      <div class="card">
        <div class="card-header">
          <div>
            <h3>CIE Term-wise &amp; Combined CO Attainment</h3>
            <p class="card-subtitle">Question threshold: &ge; ${state.settings.ciePassThresholdPct}% &middot; Level cutoffs: ${state.settings.cieLevel1MinPct}% (1), ${state.settings.cieLevel2MinPct}% (2), ${state.settings.cieLevel3MinPct}% (3)</p>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>CO</th>
                ${state.cieTerms.map((t) => `<th class="text-center">${esc(t.name)} %</th><th class="text-center">${esc(t.name)} Lvl</th>`).join('')}
                <th class="text-center">Combined CIE %</th>
                <th class="text-center">CIE Level</th>
              </tr>
            </thead>
            <tbody>
              ${state.cos.map((co) => {
                const c = cie.byCo[co.id];
                return `
                  <tr>
                    <td class="mono"><strong>${esc(co.id)}</strong></td>
                    ${state.cieTerms.map((t) => {
                      const ts = cie.termCoStats[t.id]?.[co.id];
                      return `<td class="text-center mono">${ts?.avgPct !== null && ts?.avgPct !== undefined ? `${ts.avgPct.toFixed(2)}%` : '—'}</td>`
                        + `<td class="text-center"><span class="badge ${ts?.level !== null && ts?.level !== undefined ? `corr-${ts.level}` : 'badge-neutral'}">${ts?.level ?? '—'}</span></td>`;
                    }).join('')}
                    <td class="text-center mono"><strong>${c?.pctAchieving !== null && c?.pctAchieving !== undefined ? `${c.pctAchieving.toFixed(2)}%` : '—'}</strong></td>
                    <td class="text-center"><span class="badge ${c?.level !== null && c?.level !== undefined ? `corr-${c.level}` : 'badge-neutral'}">${c?.level ?? '—'}</span></td>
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
            <h3>SEE CO Attainment Summary</h3>
            <p class="card-subtitle">Question threshold: &ge; ${state.settings.seePassThresholdPct}% &middot; Level cutoffs: ${state.settings.seeLevel1MinPct}% (1), ${state.settings.seeLevel2MinPct}% (2), ${state.settings.seeLevel3MinPct}% (3)</p>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>CO</th><th class="text-center"># Mapped Qs</th><th class="text-center">SEE Attainment %</th><th class="text-center">SEE Attainment Level</th></tr></thead>
            <tbody>
              ${state.cos.map((co) => {
                const s = see.byCo[co.id];
                return `
                  <tr>
                    <td class="mono"><strong>${esc(co.id)}</strong></td>
                    <td class="text-center mono">${s?.questionCount ?? 0}</td>
                    <td class="text-center mono"><strong>${s?.pctAchieving !== null && s?.pctAchieving !== undefined ? `${s.pctAchieving.toFixed(2)}%` : '—'}</strong></td>
                    <td class="text-center"><span class="badge ${s?.level !== null && s?.level !== undefined ? `corr-${s.level}` : 'badge-neutral'}">${s?.level ?? '—'}</span></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ---------- Evidence Upload Handlers ----------

  async function handleEvidenceUpload(key, file) {
    const ext = file.name.split('.').pop().toLowerCase();
    const record = {
      name: file.name,
      size: file.size,
      type: file.type || ext,
      uploadedAt: new Date().toLocaleString(),
      dataUrl: null,
      textPreview: null,
      parsedRows: null,
    };

    try {
      if (['xlsx', 'xls', 'csv', 'tsv'].includes(ext)) {
        record.parsedRows = await XLSX.parseSpreadsheetFile(file);
      } else if (ext === 'txt') {
        record.textPreview = (await file.text()).slice(0, 20000);
      } else if (ext === 'docx') {
        record.textPreview = await extractDocxText(file);
      }

      if (file.size <= 2.5 * 1024 * 1024) {
        record.dataUrl = await new Promise((res) => {
          const r = new FileReader();
          r.onload = () => res(r.result);
          r.readAsDataURL(file);
        });
      }
      state.evidence[key] = record;
      saveState();
      renderDirectTab();
      showToast(`Uploaded ${file.name}`);
    } catch (err) {
      showToast(`Could not process ${file.name}: ${err.message}`);
    }
  }

  async function extractDocxText(file) {
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      // Lightweight check for word/document.xml using DecompressionStream if stored/deflated
      const str = new TextDecoder().decode(buf);
      if (str.includes('<w:t')) {
        const matches = str.match(/<w:t[^>]*>([^<]+)<\/w:t>/g) || [];
        return matches.map((m) => m.replace(/<[^>]+>/g, '')).join(' ');
      }
      return 'DOCX file attached (download to view full formatting in Word).';
    } catch {
      return 'DOCX file attached.';
    }
  }

  function openEvidencePreviewModal(key) {
    const ev = state.evidence?.[key];
    if (!ev) return;
    let bodyHtml = `<p><strong>File:</strong> ${esc(ev.name)} (${Math.round((ev.size || 0) / 1024)} KB)</p>`;
    if (ev.parsedRows && ev.parsedRows.length > 0) {
      const previewRows = ev.parsedRows.slice(0, 60);
      bodyHtml += `<div class="table-wrap" style="max-height:380px;overflow:auto"><table><tbody>
        ${previewRows.map((r, i) => `<tr>${r.map((c) => i === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>`;
    } else if (ev.textPreview) {
      bodyHtml += `<pre style="white-space:pre-wrap;background:#f8fafc;padding:12px;border:1px solid var(--border);border-radius:8px;max-height:380px;overflow:auto">${esc(ev.textPreview)}</pre>`;
    } else if (ev.dataUrl && ev.type.startsWith('image/')) {
      bodyHtml += `<img src="${ev.dataUrl}" alt="${esc(ev.name)}" style="max-width:100%;border:1px solid var(--border);border-radius:8px" />`;
    } else if (ev.dataUrl && ev.type === 'application/pdf') {
      bodyHtml += `<iframe src="${ev.dataUrl}" style="width:100%;height:420px;border:1px solid var(--border);border-radius:8px"></iframe>`;
    } else {
      bodyHtml += `<div class="callout">Preview not available in browser for this file type. Click Download below to open locally.</div>`;
    }

    openModal({
      title: `Evidence Preview — ${ev.name}`,
      bodyHtml,
      footerHtml: `
        ${ev.dataUrl ? `<a class="btn btn-primary" href="${ev.dataUrl}" download="${esc(ev.name)}">Download File</a>` : ''}
        <button class="btn btn-outline" id="btnCloseEvModal">Close</button>
      `,
      onMount: () => document.getElementById('btnCloseEvModal').addEventListener('click', closeModal),
    });
  }

  // ---------- Excel Formula Template Generators (CIE & SEE) ----------

  function buildCieFormulaRows() {
    const terms = state.cieTerms;
    const items = state.cieItems;
    const stuCount = Math.max(state.students.length, 5);
    const dataStartRow = 5; // 1-indexed Excel row where Student 1 starts
    const dataEndRow = dataStartRow + stuCount - 1;
    const passFrac = (Number(state.settings.ciePassThresholdPct) || 50) / 100;

    // Row 1: Sheet Title
    const row1 = [{ v: 'Course Outcome Attainment - CIE', s: 1 }];
    // Row 2: Course Info + Term Banners
    const row2 = [{ v: state.course.courseTitle, s: 3 }, '', { v: state.course.courseCode, s: 3 }];
    // Row 3: Column Headers
    const row3 = [{ v: 'Sr. No.', s: 1 }, { v: 'Roll Number', s: 1 }, { v: 'Student Name', s: 1 }];
    // Row 4: Max Marks Row
    const row4 = ['', '', { v: 'Max Marks', s: 1 }];

    const termColRanges = {}; // termId -> { qCols, rawCol, scaleCol }
    let colIdx = 3;

    for (const term of terms) {
      const tItems = items.filter((it) => it.termId === term.id);
      const qCols = [];
      row2.push({ v: term.name, s: 1 });
      tItems.forEach((it, idx) => {
        if (idx > 0) row2.push('');
        row3.push({ v: it.name, s: 1 });
        row4.push({ v: Number(it.maxMarks) || 0, s: 1 });
        qCols.push({ colIdx, item: it });
        colIdx += 1;
      });
      // T(maxRaw) & T(scaleTo)
      if (tItems.length > 0) {
        row2.push('', '');
      } else {
        row2.push('');
      }
      const rawCol = colIdx; colIdx += 1;
      const scaleCol = colIdx; colIdx += 1;
      row3.push({ v: `T(${term.maxRaw})`, s: 1 }, { v: `T (${term.scaleTo})`, s: 1 });
      row4.push('', '');
      termColRanges[term.id] = { qCols, rawCol, scaleCol, term };
    }

    const cieSummaryCol = colIdx; colIdx += 1;
    const caaSummaryCol = colIdx; colIdx += 1;
    const grandTotalCol = colIdx; colIdx += 1;
    row2.push('', '', { v: 'GRAND TOTAL CIA(30)', s: 1 });
    row3.push({ v: 'CIE(20)', s: 1 }, { v: 'CAA(10)', s: 1 }, { v: 'GRAND TOTAL CIA(30)', s: 1 });
    row4.push('', '', '');

    const rows = [row1, row2, row3, row4];

    // Student Data Rows with Live Excel Formulas
    for (let i = 0; i < stuCount; i++) {
      const rNum = dataStartRow + i;
      const stu = state.students[i] || { usn: `ROLL${String(i + 1).padStart(3, '0')}`, name: `Student ${i + 1}`, cie: {} };
      const r = [i + 1, stu.usn || '', stu.name || ''];

      const examScaleRefs = [];
      const caaScaleRefs = [];

      for (const term of terms) {
        const tc = termColRanges[term.id];
        tc.qCols.forEach(({ item }) => {
          const val = stu.cie?.[item.id];
          r.push(val !== undefined && val !== '' ? val : '');
        });
        if (tc.qCols.length > 0) {
          const firstL = XLSX.idxToColLetters(tc.qCols[0].colIdx);
          const lastL = XLSX.idxToColLetters(tc.qCols[tc.qCols.length - 1].colIdx);
          r.push({ f: `SUM(${firstL}${rNum}:${lastL}${rNum})`, s: 2 });
        } else {
          r.push(0);
        }
        const rawL = XLSX.idxToColLetters(tc.rawCol);
        r.push({ f: `ROUNDUP(${rawL}${rNum}*${term.scaleTo}/${term.maxRaw},0)`, s: 2 });

        const scaleL = XLSX.idxToColLetters(tc.scaleCol);
        if (term.type === 'exam') examScaleRefs.push(`${scaleL}${rNum}`);
        else caaScaleRefs.push(`${scaleL}${rNum}`);
      }

      // CIE(20) = 0.8*MAX + 0.2*MIN
      const wB = (Number(state.settings.cieBestWeight) ?? 80) / 100;
      const wO = (Number(state.settings.cieOtherWeight) ?? 20) / 100;
      if (examScaleRefs.length >= 2) {
        r.push({ f: `${wB}*MAX(${examScaleRefs.join(',')})+${wO}*MIN(${examScaleRefs.join(',')})`, s: 2 });
      } else if (examScaleRefs.length === 1) {
        r.push({ f: examScaleRefs[0], s: 2 });
      } else {
        r.push(0);
      }

      // CAA(10)
      if (caaScaleRefs.length > 0) {
        r.push({ f: `SUM(${caaScaleRefs.join(',')})`, s: 2 });
      } else {
        r.push(0);
      }

      // GRAND TOTAL CIA(30) = ROUNDUP(CIE + CAA, 0)
      const cieL = XLSX.idxToColLetters(cieSummaryCol);
      const caaL = XLSX.idxToColLetters(caaSummaryCol);
      r.push({ f: `ROUNDUP(${cieL}${rNum}+${caaL}${rNum},0)`, s: 2 });

      rows.push(r);
    }

    // Bottom Summary Rows (Attempted, Mapping, Attained, % Attainment)
    const attemptedRowIdx = dataEndRow + 1;
    const mappingRowIdx = dataEndRow + 2;
    const attainedRowIdx = dataEndRow + 3;
    const pctRowIdx = dataEndRow + 4;

    const rAtt = [{ v: '# Students Attempted', s: 3 }, '', ''];
    const rMap = [{ v: 'Course Outcomes Mapping', s: 3 }, '', ''];
    const rPass = [{ v: '# Students Attained', s: 3 }, '', ''];
    const rPct = [{ v: '% Attainment', s: 3 }, '', ''];

    const dvSqrefs = [];
    for (const term of terms) {
      const tc = termColRanges[term.id];
      if (tc.qCols.length > 0) {
        const firstL = XLSX.idxToColLetters(tc.qCols[0].colIdx);
        const lastL = XLSX.idxToColLetters(tc.qCols[tc.qCols.length - 1].colIdx);
        dvSqrefs.push(firstL === lastL ? `${firstL}${mappingRowIdx}` : `${firstL}${mappingRowIdx}:${lastL}${mappingRowIdx}`);
      }
      tc.qCols.forEach(({ colIdx: c, item }) => {
        const L = XLSX.idxToColLetters(c);
        rAtt.push({ f: `COUNT(${L}${dataStartRow}:${L}${dataEndRow})`, s: 2 });
        rMap.push({ v: item.coId, s: 3 });
        rPass.push({ f: `COUNTIF(${L}${dataStartRow}:${L}${dataEndRow},">="&(${L}4*${passFrac}))`, s: 2 });
        rPct.push({ f: `IF(${L}${attemptedRowIdx}=0,0,${L}${attainedRowIdx}/${L}${attemptedRowIdx}*100)`, s: 2 });
      });
      rAtt.push('', '');
      rMap.push('', '');
      rPass.push('', '');
      rPct.push('', '');
    }
    rAtt.push('', '', ''); rMap.push('', '', ''); rPass.push('', '', ''); rPct.push('', '', '');
    rows.push(rAtt, rMap, rPass, rPct);

    // Bottom Calculation of Course Outcome Attainment Table per Term
    rows.push([{ v: 'Calculation of Course Outcome Attainment', s: 1 }]);
    const termHdr = [{ v: 'Course Outcomes', s: 1 }, '', ''];
    const subHdr = ['', '', ''];
    terms.forEach((t) => {
      termHdr.push({ v: t.name, s: 1 }, '', '', '');
      subHdr.push({ v: 'Attainment %', s: 1 }, '', { v: 'Attainment Level', s: 1 }, '');
    });
    rows.push(termHdr, subHdr);

    const l3 = Number(state.settings.cieLevel3MinPct) || 65;
    const l2 = Number(state.settings.cieLevel2MinPct) || 55;
    const l1 = Number(state.settings.cieLevel1MinPct) || 45;

    state.cos.forEach((co) => {
      const coRow = [{ v: co.id, s: 3 }, '', ''];
      let outCol = 3;
      terms.forEach((t) => {
        const tc = termColRanges[t.id];
        if (tc.qCols.length > 0) {
          const fL = XLSX.idxToColLetters(tc.qCols[0].colIdx);
          const lL = XLSX.idxToColLetters(tc.qCols[tc.qCols.length - 1].colIdx);
          const pctCellL = XLSX.idxToColLetters(outCol);
          const curRowNum = rows.length + 1;
          if (t.type !== 'exam') {
            coRow.push({ f: `IFERROR(IF(COUNTIF(${fL}${mappingRowIdx}:${lL}${mappingRowIdx},"${co.id}")>0,AVERAGEIF(${fL}${mappingRowIdx}:${lL}${mappingRowIdx},"${co.id}",${fL}${pctRowIdx}:${lL}${pctRowIdx}),AVERAGEIF(${fL}${mappingRowIdx}:${lL}${mappingRowIdx},"ALL",${fL}${pctRowIdx}:${lL}${pctRowIdx})),"")`, s: 2 });
          } else {
            coRow.push({ f: `IFERROR(IF(COUNTIF(${fL}${mappingRowIdx}:${lL}${mappingRowIdx},"${co.id}")>0,AVERAGEIF(${fL}${mappingRowIdx}:${lL}${mappingRowIdx},"${co.id}",${fL}${pctRowIdx}:${lL}${pctRowIdx}),IF(COUNTIF(${fL}${mappingRowIdx}:${lL}${mappingRowIdx},"ALL")>0,AVERAGEIF(${fL}${mappingRowIdx}:${lL}${mappingRowIdx},"ALL",${fL}${pctRowIdx}:${lL}${pctRowIdx}),"")),"")`, s: 2 });
          }
          coRow.push('');
          coRow.push({ f: `IF(${pctCellL}${curRowNum}="","",IF(${pctCellL}${curRowNum}>=${l3},3,IF(${pctCellL}${curRowNum}>=${l2},2,IF(${pctCellL}${curRowNum}>=${l1},1,0))))`, s: 2 });
          coRow.push('');
        } else {
          coRow.push('', '', '', '');
        }
        outCol += 4;
      });
      rows.push(coRow);
    });

    buildCieFormulaRows._lastDataValidations = dvSqrefs.length
      ? [{ sqref: dvSqrefs.join(' '), list: [...state.cos.map((c) => c.id), 'ALL'] }]
      : [];
    return rows;
  }

  function buildSeeFormulaRows() {
    const isCoWise = state.settings.seeMode === 'co_wise';
    const items = isCoWise ? state.seeItems : [{ id: 'SEE_TOT', name: `SEE Total(${state.settings.seeMaxMarks})`, coId: 'ALL', maxMarks: state.settings.seeMaxMarks }];
    const stuCount = Math.max(state.students.length, 5);
    const dataStartRow = 5;
    const dataEndRow = dataStartRow + stuCount - 1;
    const passFrac = (Number(state.settings.seePassThresholdPct) || 50) / 100;

    const row1 = [{ v: 'Course Outcome Attainment - SEE', s: 1 }];
    const row2 = [{ v: state.course.courseTitle, s: 3 }, '', { v: state.course.courseCode, s: 3 }];
    const row3 = [{ v: 'Sr. No.', s: 1 }, { v: 'Roll Number', s: 1 }, { v: 'Student Name', s: 1 }, ...items.map((it) => ({ v: it.name, s: 1 }))];
    const row4 = ['', '', { v: 'Maximum Marks', s: 1 }, ...items.map((it) => ({ v: Number(it.maxMarks) || 0, s: 1 }))];
    const rows = [row1, row2, row3, row4];

    for (let i = 0; i < stuCount; i++) {
      const stu = state.students[i] || { usn: `ROLL${String(i + 1).padStart(3, '0')}`, name: `Student ${i + 1}`, see: {}, seeTotal: '' };
      const r = [i + 1, stu.usn || '', stu.name || ''];
      if (isCoWise) {
        items.forEach((it) => r.push(stu.see?.[it.id] ?? ''));
      } else {
        r.push(stu.seeTotal ?? '');
      }
      rows.push(r);
    }

    const mappingRowIdx = dataEndRow + 1;
    const attemptedRowIdx = dataEndRow + 2;
    const attainedRowIdx = dataEndRow + 3;
    const pctRowIdx = dataEndRow + 4;

    const rMap = [{ v: 'Course Outcomes Mapping', s: 3 }, '', ''];
    const rAtt = [{ v: '# Students Attempted', s: 3 }, '', ''];
    const rPass = [{ v: '# Students Attained', s: 3 }, '', ''];
    const rPct = [{ v: '% Attainment', s: 3 }, '', ''];

    items.forEach((it, idx) => {
      const L = XLSX.idxToColLetters(3 + idx);
      rMap.push({ v: it.coId, s: 3 });
      rAtt.push({ f: `COUNT(${L}${dataStartRow}:${L}${dataEndRow})`, s: 2 });
      rPass.push({ f: `COUNTIF(${L}${dataStartRow}:${L}${dataEndRow},">="&(${L}4*${passFrac}))`, s: 2 });
      rPct.push({ f: `IF(${L}${attemptedRowIdx}=0,0,${L}${attainedRowIdx}/${L}${attemptedRowIdx}*100)`, s: 2 });
    });
    rows.push(rMap, rAtt, rPass, rPct);

    rows.push([{ v: 'Calculation of Course Attainment', s: 1 }]);
    rows.push([{ v: 'Course Outcomes', s: 1 }, '', '', { v: 'Attainment %', s: 1 }, '', '', '', { v: 'Attainment Level', s: 1 }]);

    const l3 = Number(state.settings.seeLevel3MinPct) || 55;
    const l2 = Number(state.settings.seeLevel2MinPct) || 45;
    const l1 = Number(state.settings.seeLevel1MinPct) || 40;
    const fL = XLSX.idxToColLetters(3);
    const lL = XLSX.idxToColLetters(3 + items.length - 1);

    state.cos.forEach((co) => {
      const curRowNum = rows.length + 1;
      const avgFormula = isCoWise
        ? `IFERROR(AVERAGEIF($${fL}$${mappingRowIdx}:$${lL}$${mappingRowIdx},"${co.id}",$${fL}$${pctRowIdx}:$${lL}$${pctRowIdx}),"")`
        : `IFERROR(AVERAGE($${fL}$${pctRowIdx}:$${lL}$${pctRowIdx}),"")`;
      rows.push([
        { v: co.id, s: 3 }, '', '',
        { f: avgFormula, s: 2 }, '', '', '',
        { f: `IF(D${curRowNum}="","",IF(D${curRowNum}>=${l3},3,IF(D${curRowNum}>=${l2},2,IF(D${curRowNum}>=${l1},1,0))))`, s: 2 },
      ]);
    });

    buildSeeFormulaRows._lastDataValidations = items.length > 0
      ? [{ sqref: fL === lL ? `${fL}${mappingRowIdx}` : `${fL}${mappingRowIdx}:${lL}${mappingRowIdx}`, list: [...state.cos.map((c) => c.id), 'ALL'] }]
      : [];
    return rows;
  }

  function downloadCieFormulaWorkbook() {
    const rows = buildCieFormulaRows();
    const blob = XLSX.buildXlsxBlob([{ name: 'CIE_Attainment', rows, headerRowsCount: 3, dataValidations: buildCieFormulaRows._lastDataValidations || [] }]);
    const code = (state.course.courseCode || 'Course').replace(/[^a-z0-9_-]/gi, '_');
    downloadFile(`${code}_CIE_Template_With_Formulas.xlsx`, blob);
    showToast('Downloaded CIE Excel Template (.xlsx) with editable Course Outcomes Mapping dropdowns & live formulas.');
  }

  function downloadSeeFormulaWorkbook() {
    const rows = buildSeeFormulaRows();
    const blob = XLSX.buildXlsxBlob([{ name: 'SEE_Attainment', rows, headerRowsCount: 3, dataValidations: buildSeeFormulaRows._lastDataValidations || [] }]);
    const code = (state.course.courseCode || 'Course').replace(/[^a-z0-9_-]/gi, '_');
    downloadFile(`${code}_SEE_Template_With_Formulas.xlsx`, blob);
    showToast('Downloaded SEE Excel Template (.xlsx) with editable Course Outcomes Mapping dropdowns & live formulas.');
  }

  function downloadCsvTemplate(kind) {
    const rows = (kind === 'cie' ? buildCieFormulaRows() : buildSeeFormulaRows()).map((r) =>
      r.map((cell) => {
        if (typeof cell === 'object' && cell !== null) return cell.f ? `=${cell.f}` : (cell.v ?? '');
        return cell;
      })
    );
    const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const code = (state.course.courseCode || 'Course').replace(/[^a-z0-9_-]/gi, '_');
    downloadFile(`${code}_${kind.toUpperCase()}_Template.csv`, csv, 'text/csv;charset=utf-8');
    showToast(`Downloaded ${kind.toUpperCase()} CSV template.`);
  }

  // ---------- Smart Institutional CIE & SEE Sheet Importer ----------

  function findHeaderRowIndex(rows) {
    return rows.findIndex((r) => r.some((c) => /roll\s*no|roll\s*number|usn/i.test(c)) && r.some((c) => /name/i.test(c)));
  }

  function importInstitutionalCieRows(rows) {
    if (!rows || rows.length === 0) return showToast('Empty CIE file.');
    const hdrIdx = findHeaderRowIndex(rows);
    if (hdrIdx < 0) return showToast('Could not find "Roll Number" and "Student Name" header row.');

    const headerRow = rows[hdrIdx];
    const bannerRow = hdrIdx > 0 ? rows[hdrIdx - 1] : [];
    const maxMarksRow = rows[hdrIdx + 1] || [];
    const rollCol = headerRow.findIndex((c) => /roll|usn/i.test(c));
    const nameCol = headerRow.findIndex((c) => /name/i.test(c));

    // Find Course Outcomes Mapping row if present (cols 0..2)
    const coMapRow = rows.find((r, i) => i > hdrIdx && r.slice(0, 3).some((cell) => /course\s*outcomes\s*mapping/i.test(cell || ''))) || [];

    // Identify Question columns (exclude Sr. No., Roll, Name, T(30), T (20), T (10), CIE(20), CAA(10), GRAND TOTAL)
    const isSummaryCol = (h) => /^(t\s*\(\d+\)|cie\s*\(\d+\)|caa\s*\(\d+\)|grand\s*total|sr\.?\s*no)/i.test(h.trim());

    // Track current term from bannerRow
    const detectedCols = [];
    let currentTermName = state.cieTerms[0]?.name || 'CIE-I';
    for (let c = 0; c < headerRow.length; c++) {
      if (c === rollCol || c === nameCol) continue;
      const bVal = String(bannerRow[c] || '').trim();
      if (bVal && !/grand\s*total/i.test(bVal) && !bVal.includes(state.course.courseCode)) {
        currentTermName = bVal;
      }
      const hVal = String(headerRow[c] || '').trim();
      if (!hVal || isSummaryCol(hVal)) continue;

      const maxM = Number(maxMarksRow[c]);
      const coId = String(coMapRow[c] || '').trim() || (currentTermName.toUpperCase().includes('CAA') ? 'ALL' : state.cos[0]?.id || 'CO1');

      // Find or match term
      let termObj = state.cieTerms.find((t) => t.name.toUpperCase() === currentTermName.toUpperCase());
      if (!termObj) {
        const isCaa = /caa|assign/i.test(currentTermName);
        termObj = { id: currentTermName, name: currentTermName, type: isCaa ? 'caa' : 'exam', maxRaw: isCaa ? 10 : 30, scaleTo: isCaa ? 10 : 20 };
        state.cieTerms.push(termObj);
      }

      // Match existing CIE item by termId + name (or name prefix)
      let item = state.cieItems.find((it) => it.termId === termObj.id && it.name.toLowerCase() === hVal.toLowerCase());
      if (!item) {
        item = {
          id: `${termObj.id}_${hVal.replace(/[^a-z0-9]/gi, '')}_${c}`,
          termId: termObj.id,
          name: hVal,
          coId,
          maxMarks: !Number.isNaN(maxM) && maxM > 0 ? maxM : 8,
        };
        state.cieItems.push(item);
      } else {
        if (!Number.isNaN(maxM) && maxM > 0) item.maxMarks = maxM;
        if (coMapRow[c]) item.coId = coId;
      }
      detectedCols.push({ colIdx: c, itemId: item.id });
    }

    // Parse student rows until summary/empty block
    const startDataIdx = maxMarksRow.some((v, idx) => idx >= 3 && !Number.isNaN(Number(v)) && String(v).trim() !== '') ? hdrIdx + 2 : hdrIdx + 1;
    const existingMap = new Map(state.students.map((s) => [String(s.usn || '').trim().toUpperCase(), s]));
    let added = 0; let updated = 0;

    for (let r = startDataIdx; r < rows.length; r++) {
      const row = rows[r];
      const firstCell = String(row[0] || '').trim();
      if (/^#\s*students|course\s*outcomes|calculation/i.test(firstCell)) break;
      const roll = String(row[rollCol] || '').trim();
      const name = String(row[nameCol] || '').trim();
      if (!roll && !name) continue;

      const key = roll.toUpperCase();
      let stu = existingMap.get(key);
      if (!stu) {
        stu = { id: `STU_${Date.now()}_${r}`, usn: roll, name, cie: {}, seeTotal: '', see: {} };
        state.students.push(stu);
        existingMap.set(key, stu);
        added += 1;
      } else {
        if (name) stu.name = name;
        updated += 1;
      }

      stu.cie = stu.cie || {};
      detectedCols.forEach(({ colIdx, itemId }) => {
        if (row[colIdx] !== undefined && row[colIdx] !== '') stu.cie[itemId] = row[colIdx];
      });
    }

    recomputeAndSave();
    renderDirectTab();
    showToast(`CIE Sheet imported (${detectedCols.length} questions): ${updated} updated, ${added} added.`);
  }

  function importInstitutionalSeeRows(rows) {
    if (!rows || rows.length === 0) return showToast('Empty SEE file.');
    const hdrIdx = findHeaderRowIndex(rows);
    if (hdrIdx < 0) return showToast('Could not find "Roll Number" and "Student Name" header row.');

    const headerRow = rows[hdrIdx];
    const maxMarksRow = rows[hdrIdx + 1] || [];
    const rollCol = headerRow.findIndex((c) => /roll|usn/i.test(c));
    const nameCol = headerRow.findIndex((c) => /name/i.test(c));
    const coMapRow = rows.find((r, i) => i > hdrIdx && r.slice(0, 3).some((cell) => /course\s*outcomes\s*mapping/i.test(cell || ''))) || [];

    const qCols = [];
    for (let c = 0; c < headerRow.length; c++) {
      if (c === rollCol || c === nameCol) continue;
      const hVal = String(headerRow[c] || '').trim();
      if (!hVal || /^sr\.?\s*no/i.test(hVal)) continue;
      qCols.push({ colIdx: c, name: hVal, maxMarks: Number(maxMarksRow[c]), coId: String(coMapRow[c] || '').trim() });
    }

    if (qCols.length === 1 && /see\s*total/i.test(qCols[0].name)) {
      state.settings.seeMode = 'overall';
      if (!Number.isNaN(qCols[0].maxMarks) && qCols[0].maxMarks > 0) state.settings.seeMaxMarks = qCols[0].maxMarks;
    } else if (qCols.length > 0) {
      state.settings.seeMode = 'co_wise';
      state.seeItems = qCols.map((qc, idx) => ({
        id: `SEE_${qc.name.replace(/[^a-z0-9]/gi, '')}_${idx}`,
        name: qc.name,
        coId: qc.coId || state.cos[0]?.id || 'CO1',
        maxMarks: !Number.isNaN(qc.maxMarks) && qc.maxMarks > 0 ? qc.maxMarks : 10,
      }));
    }

    const hasMaxRow = /maximum\s*marks/i.test(String(maxMarksRow[nameCol] || '')) || maxMarksRow.some((v, idx) => idx >= 3 && !Number.isNaN(Number(v)) && String(v).trim() !== '');
    const startDataIdx = hasMaxRow ? hdrIdx + 2 : hdrIdx + 1;
    const existingMap = new Map(state.students.map((s) => [String(s.usn || '').trim().toUpperCase(), s]));
    let added = 0; let updated = 0;

    for (let r = startDataIdx; r < rows.length; r++) {
      const row = rows[r];
      const firstCell = String(row[0] || '').trim();
      if (/^#\s*students|course\s*outcomes|calculation/i.test(firstCell)) break;
      const roll = String(row[rollCol] || '').trim();
      const name = String(row[nameCol] || '').trim();
      if (!roll && !name) continue;

      const key = roll.toUpperCase();
      let stu = existingMap.get(key);
      if (!stu) {
        stu = { id: `STU_${Date.now()}_${r}`, usn: roll, name, cie: {}, seeTotal: '', see: {} };
        state.students.push(stu);
        existingMap.set(key, stu);
        added += 1;
      } else {
        if (name) stu.name = name;
        updated += 1;
      }

      if (state.settings.seeMode === 'overall' && qCols[0]) {
        stu.seeTotal = row[qCols[0].colIdx] ?? '';
      } else {
        stu.see = stu.see || {};
        qCols.forEach((qc, idx) => {
          const item = state.seeItems[idx];
          if (item && row[qc.colIdx] !== undefined && row[qc.colIdx] !== '') {
            stu.see[item.id] = row[qc.colIdx];
          }
        });
      }
    }

    recomputeAndSave();
    renderDirectTab();
    showToast(`SEE Sheet imported (${qCols.length} question(s)): ${updated} updated, ${added} added.`);
  }

  function exportMarksCsv() {
    const isCoWise = state.settings.seeMode === 'co_wise';
    const headers = ['Roll Number', 'Student Name', ...state.cieItems.map((i) => `${i.termId}_${i.name}`), ...(isCoWise ? state.seeItems.map((i) => `SEE_${i.name}`) : ['SEE_Total'])];
    const rows = [headers, ...state.students.map((s) => [s.usn, s.name, ...state.cieItems.map((i) => s.cie?.[i.id] ?? ''), ...(isCoWise ? state.seeItems.map((i) => s.see?.[i.id] ?? '') : [s.seeTotal ?? ''])])];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    downloadFile(`${state.course.courseCode || 'course'}_all_marks.csv`, csv, 'text/csv;charset=utf-8');
    showToast('Exported all student marks as CSV.');
  }

  function openPasteMarksModal() {
    openModal({
      title: 'Paste CIE or SEE Sheet from Excel / CSV',
      bodyHtml: `
        <div class="field" style="margin-bottom:10px">
          <label>Target Sheet Type</label>
          <select id="selPasteKind">
            <option value="cie">CIE Sheet (Roll Number, Name, CIE-I / CIE-II / CAA columns)</option>
            <option value="see">SEE Sheet (Roll Number, Name, SEE Question columns)</option>
          </select>
        </div>
        <div class="field">
          <label>Paste Excel / CSV Data (including Header &amp; Mapping rows if available)</label>
          <textarea id="txtPasteMarks" rows="10" placeholder="Paste directly from Excel or CSV..."></textarea>
        </div>
      `,
      footerHtml: `<button class="btn btn-outline" id="btnCancelPaste">Cancel</button><button class="btn btn-primary" id="btnConfirmPaste">Import Pasted Data</button>`,
      onMount: () => {
        document.getElementById('btnCancelPaste').addEventListener('click', closeModal);
        document.getElementById('btnConfirmPaste').addEventListener('click', () => {
          const kind = document.getElementById('selPasteKind').value;
          const rows = XLSX.parseDelimitedText(document.getElementById('txtPasteMarks').value);
          closeModal();
          if (kind === 'cie') importInstitutionalCieRows(rows);
          else importInstitutionalSeeRows(rows);
        });
      },
    });
  }

  // ---------- TAB 4: Indirect Survey (CES) ----------

  function renderIndirectTab() {
    const panel = document.getElementById('tab-indirect');
    const ind = evalResult.indirect;

    panel.innerHTML = `
      <div class="callout">
        <strong>Course End Survey (CES) — Indirect Assessment:</strong> Enter 5-point Likert response counts per CO or paste individual student ratings to auto-tally.
      </div>
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Course End Survey Response Tally Matrix</h2>
            <p class="card-subtitle">Indirect Level = (Weighted Mean / 5) &times; 3</p>
          </div>
          <div style="display:flex;gap:8px">
            <button class="btn btn-sm btn-outline" id="btnPasteSurvey">Paste Individual Responses</button>
            <button class="btn btn-sm btn-danger-outline" id="btnClearSurvey">Clear Counts</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>CO</th><th style="min-width:220px">Course Outcome</th>
                <th class="text-center">5 (Strongly Agree)</th><th class="text-center">4 (Agree)</th>
                <th class="text-center">3 (Neutral)</th><th class="text-center">2 (Disagree)</th>
                <th class="text-center">1 (Strongly Disagree)</th><th class="text-center">Total (N)</th>
                <th class="text-center">Mean (/5)</th><th class="text-center">% &ge; 4</th><th class="text-center">Indirect Level</th>
              </tr>
            </thead>
            <tbody>
              ${state.cos.map((co) => {
                const r = ind[co.id] || { counts: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }, totalResponses: 0, meanRating: null, positivePct: null, level: null };
                return `
                  <tr>
                    <td class="mono"><strong>${esc(co.id)}</strong></td>
                    <td style="font-size:12.5px">${esc(co.statement)}</td>
                    ${[5, 4, 3, 2, 1].map((rt) => `<td class="text-center"><input type="number" min="0" class="cell-input cell-input-num" data-ces="${co.id}:${rt}" value="${r.counts[rt]}" /></td>`).join('')}
                    <td class="text-center mono" id="ces-tot-${co.id}">${r.totalResponses}</td>
                    <td class="text-center mono" id="ces-mean-${co.id}">${fmt(r.meanRating)}</td>
                    <td class="text-center mono" id="ces-pos-${co.id}">${r.positivePct !== null ? `${r.positivePct.toFixed(1)}%` : '—'}</td>
                    <td class="text-center" id="ces-lvl-${co.id}"><span class="badge badge-primary">${fmt(r.level)}</span></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    panel.querySelectorAll('[data-ces]').forEach((el) => {
      el.addEventListener('input', (e) => {
        const [coId, rt] = e.target.dataset.ces.split(':');
        state.surveyCounts[coId] = state.surveyCounts[coId] || { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
        state.surveyCounts[coId][rt] = Math.max(0, Number(e.target.value) || 0);
        recomputeAndSave();
        const r = evalResult.indirect[coId];
        document.getElementById(`ces-tot-${coId}`).textContent = r.totalResponses;
        document.getElementById(`ces-mean-${coId}`).textContent = fmt(r.meanRating);
        document.getElementById(`ces-pos-${coId}`).textContent = r.positivePct !== null ? `${r.positivePct.toFixed(1)}%` : '—';
        document.getElementById(`ces-lvl-${coId}`).innerHTML = `<span class="badge badge-primary">${fmt(r.level)}</span>`;
      });
    });

    document.getElementById('btnClearSurvey').addEventListener('click', () => {
      state.cos.forEach((co) => { state.surveyCounts[co.id] = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }; });
      recomputeAndSave();
      renderIndirectTab();
    });

    document.getElementById('btnPasteSurvey').addEventListener('click', () => {
      openModal({
        title: 'Paste Individual Survey Ratings (1–5)',
        bodyHtml: `<p>Columns: ${state.cos.map((c) => esc(c.id)).join(', ')}</p><textarea id="txtPasteSurvey" rows="8" style="width:100%"></textarea>`,
        footerHtml: `<button class="btn btn-outline" id="btnCS">Cancel</button><button class="btn btn-primary" id="btnTS">Tally Responses</button>`,
        onMount: () => {
          document.getElementById('btnCS').addEventListener('click', closeModal);
          document.getElementById('btnTS').addEventListener('click', () => {
            const rows = XLSX.parseDelimitedText(document.getElementById('txtPasteSurvey').value);
            const data = rows[0]?.some((c) => /co\d/i.test(c)) ? rows.slice(1) : rows;
            const tallies = {};
            state.cos.forEach((co) => { tallies[co.id] = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }; });
            data.forEach((row) => state.cos.forEach((co, idx) => { const v = Math.round(Number(row[idx])); if (v >= 1 && v <= 5) tallies[co.id][v] += 1; }));
            state.surveyCounts = tallies;
            closeModal();
            recomputeAndSave();
            renderIndirectTab();
            showToast(`Tallied ${data.length} responses.`);
          });
        },
      });
    });
  }

  // ---------- 4 Customizable Visualization Graphs (SVG) ----------

  function buildCoMultiChartSvg() {
    const cos = state.cos;
    if (!cos.length) return '<p>No COs.</p>';
    const cfg = getChartConfig().g1;
    const allSeries = [
      { key: 'cieLevel', label: 'CIE Combined', defaultColor: '#fb923c' },
      { key: 'seeLevel', label: 'SEE', defaultColor: '#52525b' },
      { key: 'directLevel', label: 'Direct CO', defaultColor: '#f36f21' },
      { key: 'indirectLevel', label: 'Indirect (CES)', defaultColor: '#a1a1aa' },
      { key: 'overallLevel', label: 'Overall CO', defaultColor: '#111111' },
    ];
    const activeSeries = allSeries
      .filter((s) => cfg.series.includes(s.key))
      .map((s) => ({ ...s, color: cfg.colors?.[s.key] || s.defaultColor }));
    if (!activeSeries.length) return '<p class="text-muted">Select at least one parameter series in Graph Editor.</p>';

    const legend = `<div class="chart-legend">${activeSeries.map((s) => `<span class="legend-item"><span class="legend-swatch" style="background:${s.color}"></span>${s.label}</span>`).join('')}</div>`;

    if (cfg.type === 'horizontal') {
      const w = 620;
      const h = Math.max(cfg.height || 255, cos.length * 46 + 52);
      const pad = { top: 18, right: 32, bottom: 34, left: 54 };
      const plotW = w - pad.left - pad.right;
      const plotH = h - pad.top - pad.bottom;
      const xScale = (val) => pad.left + (Math.min(3, Math.max(0, val || 0)) / 3) * plotW;
      const groupH = plotH / cos.length;
      const barH = Math.min(11, Math.max(4, (groupH - 12) / activeSeries.length));
      const targetX = xScale(state.course.targetCoLevel);

      let svg = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px;height:auto">`;
      if (cfg.showGrid) {
        [0, 1, 2, 3].forEach((t) => {
          const x = xScale(t);
          svg += `<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${h - pad.bottom}" stroke="#e4e4e7" /><text x="${x}" y="${h - 14}" text-anchor="middle" font-size="10.5" fill="#52525b">${t}</text>`;
        });
      }
      cos.forEach((co, idx) => {
        const r = evalResult.coSummary[co.id] || {};
        const gy = pad.top + idx * groupH + (groupH - activeSeries.length * (barH + 2)) / 2;
        activeSeries.forEach((ser, sIdx) => {
          const val = r[ser.key];
          if (val !== null && val !== undefined) {
            const xEnd = xScale(val);
            const y = gy + sIdx * (barH + 2);
            svg += `<rect x="${pad.left}" y="${y}" width="${Math.max(0, xEnd - pad.left)}" height="${barH}" rx="2" fill="${ser.color}"><title>${co.id} ${ser.label}: ${val.toFixed(2)}</title></rect>`;
            if (cfg.showLabels && activeSeries.length <= 3) {
              svg += `<text x="${xEnd + 4}" y="${y + barH - 1}" font-size="9" font-weight="700" fill="#111111">${val.toFixed(2)}</text>`;
            }
          }
        });
        svg += `<text x="${pad.left - 8}" y="${pad.top + idx * groupH + groupH / 2 + 4}" text-anchor="end" font-size="11.5" font-weight="700" fill="#111111">${esc(co.id)}</text>`;
      });
      if (cfg.showTarget) {
        svg += `<line x1="${targetX}" y1="${pad.top}" x2="${targetX}" y2="${h - pad.bottom}" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="5,4" />`;
        svg += `<text x="${targetX + 4}" y="${pad.top + 10}" font-size="10" font-weight="700" fill="#dc2626">Target ${fmt(state.course.targetCoLevel)}</text>`;
      }
      return svg + '</svg>' + legend;
    }

    const w = Math.max(540, cos.length * 100 + 80);
    const h = Number(cfg.height) || 255;
    const pad = { top: 22, right: 20, bottom: 42, left: 40 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;
    const yScale = (val) => pad.top + plotH - (Math.min(3, Math.max(0, val || 0)) / 3) * plotH;
    const groupW = plotW / cos.length;
    const targetY = yScale(state.course.targetCoLevel);

    let svg = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px;height:auto">`;
    if (cfg.showGrid) {
      [0, 1, 2, 3].forEach((t) => {
        const y = yScale(t);
        svg += `<line x1="${pad.left}" y1="${y}" x2="${w - pad.right}" y2="${y}" stroke="#e4e4e7" /><text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#52525b">${t}</text>`;
      });
    }

    if (cfg.type === 'line') {
      activeSeries.forEach((ser) => {
        const pts = [];
        cos.forEach((co, idx) => {
          const val = evalResult.coSummary[co.id]?.[ser.key];
          if (val !== null && val !== undefined) {
            pts.push({ x: pad.left + idx * groupW + groupW / 2, y: yScale(val), val, coId: co.id });
          }
        });
        if (pts.length > 1) {
          svg += `<polyline fill="none" stroke="${ser.color}" stroke-width="2.4" points="${pts.map((p) => `${p.x},${p.y}`).join(' ')}" />`;
        }
        pts.forEach((p) => {
          svg += `<circle cx="${p.x}" cy="${p.y}" r="4" fill="${ser.color}" stroke="#ffffff" stroke-width="1"><title>${p.coId} ${ser.label}: ${p.val.toFixed(2)}</title></circle>`;
          if (cfg.showLabels) {
            svg += `<text x="${p.x}" y="${p.y - 7}" text-anchor="middle" font-size="9" font-weight="700" fill="${ser.color}">${p.val.toFixed(2)}</text>`;
          }
        });
      });
      cos.forEach((co, idx) => {
        svg += `<text x="${pad.left + idx * groupW + groupW / 2}" y="${h - 18}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#111111">${esc(co.id)}</text>`;
      });
    } else {
      const barW = Math.min(16, Math.max(5, (groupW - 18) / activeSeries.length));
      cos.forEach((co, idx) => {
        const r = evalResult.coSummary[co.id] || {};
        const gx = pad.left + idx * groupW + (groupW - activeSeries.length * (barW + 2)) / 2;
        activeSeries.forEach((ser, sIdx) => {
          const val = r[ser.key];
          if (val !== null && val !== undefined) {
            const y = yScale(val);
            const bx = gx + sIdx * (barW + 2);
            svg += `<rect x="${bx}" y="${y}" width="${barW}" height="${pad.top + plotH - y}" rx="2" fill="${ser.color}"><title>${co.id} ${ser.label}: ${val.toFixed(2)}</title></rect>`;
            if (cfg.showLabels && (activeSeries.length <= 2 || ser.key === 'overallLevel')) {
              svg += `<text x="${bx + barW / 2}" y="${y - 4}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#111111">${val.toFixed(2)}</text>`;
            }
          }
        });
        svg += `<text x="${pad.left + idx * groupW + groupW / 2}" y="${h - 18}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#111111">${esc(co.id)}</text>`;
      });
    }

    if (cfg.showTarget) {
      svg += `<line x1="${pad.left}" y1="${targetY}" x2="${w - pad.right}" y2="${targetY}" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="5,4" />`;
      svg += `<text x="${w - pad.right}" y="${targetY - 5}" text-anchor="end" font-size="10.5" font-weight="700" fill="#dc2626">Target ${fmt(state.course.targetCoLevel)}</text>`;
    }
    return svg + '</svg>' + legend;
  }

  function buildPoChartSvg() {
    const cfg = getChartConfig().g2;
    const items = cfg.includePso ? [...evalResult.poAttainment, ...evalResult.psoAttainment] : [...evalResult.poAttainment];
    if (!items.length) return '<p>No PO/PSO items.</p>';
    const cAtt = cfg.colors?.attained || '#f36f21';
    const cLow = cfg.colors?.below || '#52525b';
    const cMap = cfg.colors?.mapping || '#111111';

    const legend = `<div class="chart-legend">
      <span class="legend-item"><span class="legend-swatch" style="background:${cAtt}"></span>Attained (&ge; ${fmt(state.course.targetPoLevel)})</span>
      <span class="legend-item"><span class="legend-swatch" style="background:${cLow}"></span>Below Target</span>
      ${cfg.showMappingLine ? `<span class="legend-item"><span class="legend-swatch" style="background:${cMap}"></span>Avg Mapping Strength (0–3)</span>` : ''}
    </div>`;

    if (cfg.type === 'horizontal') {
      const w = 620;
      const h = Math.max(cfg.height || 255, items.length * 24 + 54);
      const pad = { top: 18, right: 34, bottom: 32, left: 56 };
      const plotW = w - pad.left - pad.right;
      const plotH = h - pad.top - pad.bottom;
      const xScale = (val) => pad.left + (Math.min(3, Math.max(0, val || 0)) / 3) * plotW;
      const slotH = plotH / Math.max(1, items.length);
      const barH = Math.min(16, slotH * 0.65);
      const targetX = xScale(state.course.targetPoLevel);

      let svg = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px;height:auto">`;
      if (cfg.showGrid) {
        [0, 1, 2, 3].forEach((t) => {
          const x = xScale(t);
          svg += `<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${h - pad.bottom}" stroke="#e4e4e7" /><text x="${x}" y="${h - 12}" text-anchor="middle" font-size="10.5" fill="#52525b">${t}</text>`;
        });
      }
      const mapPts = [];
      items.forEach((p, idx) => {
        const cy = pad.top + idx * slotH + slotH / 2;
        if (p.overallAttainment !== null) {
          const xEnd = xScale(p.overallAttainment);
          svg += `<rect x="${pad.left}" y="${cy - barH / 2}" width="${Math.max(0, xEnd - pad.left)}" height="${barH}" rx="3" fill="${p.attained ? cAtt : cLow}"><title>${p.id}: ${p.overallAttainment.toFixed(2)}</title></rect>`;
          if (cfg.showLabels) svg += `<text x="${xEnd + 5}" y="${cy + 3.5}" font-size="9.5" font-weight="700" fill="#111111">${p.overallAttainment.toFixed(2)}</text>`;
        }
        if (cfg.showMappingLine && p.mappingAvg !== null) mapPts.push({ x: xScale(p.mappingAvg), cy, val: p.mappingAvg });
        svg += `<text x="${pad.left - 8}" y="${cy + 4}" text-anchor="end" font-size="10.5" font-weight="700" fill="#111111">${esc(p.id)}</text>`;
      });
      if (cfg.showMappingLine && mapPts.length > 1) {
        svg += `<polyline fill="none" stroke="${cMap}" stroke-width="2" points="${mapPts.map((pt) => `${pt.x},${pt.cy}`).join(' ')}" />`;
        mapPts.forEach((pt) => { svg += `<circle cx="${pt.x}" cy="${pt.cy}" r="3.5" fill="${cMap}"><title>Avg Correlation: ${pt.val.toFixed(2)}</title></circle>`; });
      }
      if (cfg.showTarget) svg += `<line x1="${targetX}" y1="${pad.top}" x2="${targetX}" y2="${h - pad.bottom}" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="5,4" />`;
      return svg + '</svg>' + legend;
    }

    const w = Math.max(580, items.length * 44 + 70);
    const h = Number(cfg.height) || 255;
    const pad = { top: 22, right: 20, bottom: 42, left: 40 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;
    const yScale = (val) => pad.top + plotH - (Math.min(3, Math.max(0, val || 0)) / 3) * plotH;
    const slotW = plotW / Math.max(1, items.length);
    const barW = Math.min(24, slotW * 0.58);
    const targetY = yScale(state.course.targetPoLevel);

    let svg = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px;height:auto">`;
    if (cfg.showGrid) {
      [0, 1, 2, 3].forEach((t) => {
        const y = yScale(t);
        svg += `<line x1="${pad.left}" y1="${y}" x2="${w - pad.right}" y2="${y}" stroke="#e4e4e7" /><text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#52525b">${t}</text>`;
      });
    }

    const linePts = [];
    const attPts = [];
    items.forEach((p, idx) => {
      const cx = pad.left + idx * slotW + slotW / 2;
      if (p.overallAttainment !== null) {
        const y = yScale(p.overallAttainment);
        const fill = p.attained ? cAtt : cLow;
        attPts.push({ cx, y, fill, p });
        if (cfg.type !== 'line') {
          svg += `<rect x="${cx - barW / 2}" y="${y}" width="${barW}" height="${pad.top + plotH - y}" rx="3" fill="${fill}"><title>${p.id}: ${p.overallAttainment.toFixed(2)}</title></rect>`;
        }
        if (cfg.showLabels) {
          svg += `<text x="${cx}" y="${y - 5}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#111111">${p.overallAttainment.toFixed(2)}</text>`;
        }
      }
      if (cfg.showMappingLine && p.mappingAvg !== null) {
        linePts.push({ cx, y: yScale(p.mappingAvg), val: p.mappingAvg });
      }
      svg += `<text x="${cx}" y="${h - 18}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#111111">${esc(p.id)}</text>`;
    });

    if (cfg.type === 'line' && attPts.length) {
      if (attPts.length > 1) svg += `<polyline fill="none" stroke="${cAtt}" stroke-width="2.5" points="${attPts.map((pt) => `${pt.cx},${pt.y}`).join(' ')}" />`;
      attPts.forEach((pt) => { svg += `<circle cx="${pt.cx}" cy="${pt.y}" r="4.5" fill="${pt.fill}" stroke="#ffffff" stroke-width="1"><title>${pt.p.id}: ${pt.p.overallAttainment.toFixed(2)}</title></circle>`; });
    }

    if (cfg.showMappingLine && linePts.length > 1) {
      svg += `<polyline fill="none" stroke="${cMap}" stroke-width="2" ${cfg.type === 'line' ? 'stroke-dasharray="4,3"' : ''} points="${linePts.map((pt) => `${pt.cx},${pt.y}`).join(' ')}" />`;
      linePts.forEach((pt) => {
        svg += `<circle cx="${pt.cx}" cy="${pt.y}" r="3.5" fill="${cMap}"><title>Avg CO-PO Correlation: ${pt.val.toFixed(2)}</title></circle>`;
      });
    }

    if (cfg.showTarget) svg += `<line x1="${pad.left}" y1="${targetY}" x2="${w - pad.right}" y2="${targetY}" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="5,4" />`;
    return svg + '</svg>' + legend;
  }

  function buildCieSeePctChartSvg() {
    const cfg = getChartConfig().g3;
    const cos = state.cos;
    if (!cos.length) return '<p>No COs.</p>';
    const bars = [
      ...state.cieTerms
        .filter((t) => !cfg.excludedTermIds.includes(t.id))
        .map((t, i) => ({
          label: t.name,
          color: ['#f36f21', '#fb923c', '#52525b', '#a1a1aa'][i % 4],
          getVal: (coId) => evalResult.cie.termCoStats[t.id]?.[coId]?.avgPct ?? null,
        })),
      ...(cfg.includeSee ? [{
        label: 'SEE %',
        color: cfg.seeColor || '#111111',
        getVal: (coId) => evalResult.see.byCo[coId]?.pctAchieving ?? null,
      }] : []),
    ];
    if (!bars.length) return '<p class="text-muted">Select at least one CIE/SEE term in Graph Editor.</p>';

    const legend = `<div class="chart-legend">${bars.map((b) => `<span class="legend-item"><span class="legend-swatch" style="background:${b.color}"></span>${esc(b.label)}</span>`).join('')}</div>`;

    if (cfg.type === 'horizontal') {
      const w = 600;
      const h = Math.max(cfg.height || 245, cos.length * 42 + 52);
      const pad = { top: 18, right: 36, bottom: 34, left: 54 };
      const plotW = w - pad.left - pad.right;
      const plotH = h - pad.top - pad.bottom;
      const xScale = (pct) => pad.left + (Math.min(100, Math.max(0, pct || 0)) / 100) * plotW;
      const groupH = plotH / Math.max(1, cos.length);
      const barH = Math.min(11, Math.max(4, (groupH - 12) / bars.length));

      let svg = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px;height:auto">`;
      if (cfg.showGrid) {
        [0, 25, 50, 75, 100].forEach((t) => {
          const x = xScale(t);
          svg += `<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${h - pad.bottom}" stroke="#e4e4e7" /><text x="${x}" y="${h - 14}" text-anchor="middle" font-size="10.5" fill="#52525b">${t}%</text>`;
        });
      }
      cos.forEach((co, idx) => {
        const gy = pad.top + idx * groupH + (groupH - bars.length * (barH + 2)) / 2;
        bars.forEach((b, bIdx) => {
          const v = b.getVal(co.id);
          if (v !== null) {
            const xEnd = xScale(v);
            const y = gy + bIdx * (barH + 2);
            svg += `<rect x="${pad.left}" y="${y}" width="${Math.max(0, xEnd - pad.left)}" height="${barH}" rx="2" fill="${b.color}"><title>${co.id} ${b.label}: ${v.toFixed(1)}%</title></rect>`;
            if (cfg.showLabels && bars.length <= 2) svg += `<text x="${xEnd + 4}" y="${y + barH - 1}" font-size="9" font-weight="700" fill="#111111">${v.toFixed(0)}%</text>`;
          }
        });
        svg += `<text x="${pad.left - 8}" y="${pad.top + idx * groupH + groupH / 2 + 4}" text-anchor="end" font-size="11.5" font-weight="700" fill="#111111">${esc(co.id)}</text>`;
      });
      if (cfg.showCutoff) {
        const cutX = xScale(state.settings.cieLevel1MinPct);
        svg += `<line x1="${cutX}" y1="${pad.top}" x2="${cutX}" y2="${h - pad.bottom}" stroke="#f36f21" stroke-width="1.4" stroke-dasharray="4,3" />`;
      }
      return svg + '</svg>' + legend;
    }

    const w = Math.max(540, cos.length * 90 + 70);
    const h = Number(cfg.height) || 245;
    const pad = { top: 20, right: 20, bottom: 42, left: 44 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;
    const yScale = (pct) => pad.top + plotH - (Math.min(100, Math.max(0, pct || 0)) / 100) * plotH;
    const groupW = plotW / Math.max(1, cos.length);
    const barW = Math.min(15, Math.max(5, (groupW - 14) / bars.length));

    let svg = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px;height:auto">`;
    if (cfg.showGrid) {
      [0, 25, 50, 75, 100].forEach((t) => {
        const y = yScale(t);
        svg += `<line x1="${pad.left}" y1="${y}" x2="${w - pad.right}" y2="${y}" stroke="#e4e4e7" /><text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#52525b">${t}%</text>`;
      });
    }

    if (cfg.type === 'line') {
      bars.forEach((b) => {
        const pts = [];
        cos.forEach((co, idx) => {
          const v = b.getVal(co.id);
          if (v !== null) pts.push({ x: pad.left + idx * groupW + groupW / 2, y: yScale(v), v, coId: co.id });
        });
        if (pts.length > 1) svg += `<polyline fill="none" stroke="${b.color}" stroke-width="2.3" points="${pts.map((p) => `${p.x},${p.y}`).join(' ')}" />`;
        pts.forEach((p) => {
          svg += `<circle cx="${p.x}" cy="${p.y}" r="4" fill="${b.color}" stroke="#ffffff" stroke-width="1"><title>${p.coId} ${b.label}: ${p.v.toFixed(1)}%</title></circle>`;
          if (cfg.showLabels) svg += `<text x="${p.x}" y="${p.y - 6}" text-anchor="middle" font-size="8.5" font-weight="700" fill="${b.color}">${p.v.toFixed(0)}%</text>`;
        });
      });
      cos.forEach((co, idx) => { svg += `<text x="${pad.left + idx * groupW + groupW / 2}" y="${h - 18}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#111111">${esc(co.id)}</text>`; });
    } else {
      cos.forEach((co, idx) => {
        const gx = pad.left + idx * groupW + (groupW - bars.length * (barW + 2)) / 2;
        bars.forEach((b, bIdx) => {
          const v = b.getVal(co.id);
          if (v !== null) {
            const y = yScale(v);
            const bx = gx + bIdx * (barW + 2);
            svg += `<rect x="${bx}" y="${y}" width="${barW}" height="${pad.top + plotH - y}" rx="2" fill="${b.color}"><title>${co.id} ${b.label}: ${v.toFixed(1)}%</title></rect>`;
            if (cfg.showLabels && bars.length <= 3) svg += `<text x="${bx + barW / 2}" y="${y - 4}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#111111">${v.toFixed(0)}%</text>`;
          }
        });
        svg += `<text x="${pad.left + idx * groupW + groupW / 2}" y="${h - 18}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#111111">${esc(co.id)}</text>`;
      });
    }

    if (cfg.showCutoff) {
      const cieCutY = yScale(state.settings.cieLevel1MinPct);
      svg += `<line x1="${pad.left}" y1="${cieCutY}" x2="${w - pad.right}" y2="${cieCutY}" stroke="#f36f21" stroke-width="1.4" stroke-dasharray="4,3" />`;
    }
    return svg + '</svg>' + legend;
  }

  function buildOutcomeMappingCoverageSvg() {
    const cfg = getChartConfig().g4;
    const pos = getPos();
    const outcomes = [...pos, ...(state.psos || [])];
    if (!outcomes.length) return '<p>No POs/PSOs defined.</p>';
    const coPoMatrix = evalResult.coPoMatrix || {};
    const coPsoMatrix = evalResult.coPsoMatrix || {};

    const getMetricValue = (outcome) => {
      const isPso = /^PSO/i.test(outcome.id);
      const mat = isPso ? coPsoMatrix : coPoMatrix;
      const levels = state.cos.map((co) => mat[`${co.id}:${outcome.id}`]?.effectiveLevel || 0).filter((v) => v > 0);
      if (cfg.metric === 'avgStrength') {
        return levels.length ? Number((levels.reduce((a, b) => a + b, 0) / levels.length).toFixed(2)) : 0;
      }
      if (cfg.metric === 'sumWeight') {
        return levels.reduce((a, b) => a + b, 0);
      }
      return levels.length;
    };

    const metricLabels = {
      mappedCoCount: 'Number of Mapped COs per PO & PSO (from Syllabus & COs)',
      avgStrength: 'Average CO Correlation Strength (0–3 Scale) per PO & PSO',
      sumWeight: 'Total CO Mapping Weight Sum per PO & PSO',
    };
    const items = outcomes.map((o) => ({ o, val: getMetricValue(o) }));
    const maxVal = cfg.metric === 'avgStrength' ? 3 : Math.max(1, ...items.map((c) => c.val));
    const fillCol = cfg.barColor || '#f36f21';
    const legend = `<div class="chart-legend"><span class="legend-item"><span class="legend-swatch" style="background:${fillCol}"></span>${metricLabels[cfg.metric] || metricLabels.mappedCoCount}</span></div>`;

    if (cfg.type === 'horizontal') {
      const w = 560;
      const h = Math.max(cfg.height || 245, outcomes.length * 24 + 48);
      const pad = { top: 16, right: 36, bottom: 32, left: 56 };
      const plotW = w - pad.left - pad.right;
      const plotH = h - pad.top - pad.bottom;
      const xScale = (val) => pad.left + (val / maxVal) * plotW;
      const slotH = plotH / outcomes.length;
      const barH = Math.min(16, slotH * 0.65);

      let svg = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px;height:auto">`;
      if (cfg.showGrid) {
        const steps = cfg.metric === 'avgStrength' ? [0, 1, 2, 3] : Array.from({ length: Math.min(6, maxVal) + 1 }, (_, i) => Math.round((i * maxVal) / Math.min(6, maxVal)));
        Array.from(new Set(steps)).forEach((t) => {
          const x = xScale(t);
          svg += `<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${h - pad.bottom}" stroke="#e4e4e7" /><text x="${x}" y="${h - 12}" text-anchor="middle" font-size="10.5" fill="#52525b">${t}</text>`;
        });
      }
      items.forEach(({ o, val }, idx) => {
        const cy = pad.top + idx * slotH + slotH / 2;
        const xEnd = xScale(val);
        svg += `<rect x="${pad.left}" y="${cy - barH / 2}" width="${Math.max(0, xEnd - pad.left)}" height="${barH}" rx="3" fill="${val > 0 ? fillCol : '#d4d4d8'}"><title>${o.id} (${o.title}): ${val}</title></rect>`;
        if (cfg.showLabels && val > 0) svg += `<text x="${xEnd + 5}" y="${cy + 3.5}" font-size="10" font-weight="700" fill="#111111">${val}</text>`;
        svg += `<text x="${pad.left - 8}" y="${cy + 4}" text-anchor="end" font-size="10.5" font-weight="700" fill="#111111">${esc(o.id)}</text>`;
      });
      return svg + '</svg>' + legend;
    }

    const w = Math.max(540, outcomes.length * 46 + 70);
    const h = Number(cfg.height) || 245;
    const pad = { top: 20, right: 20, bottom: 42, left: 40 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;
    const yScale = (val) => pad.top + plotH - (val / maxVal) * plotH;
    const slotW = plotW / Math.max(1, outcomes.length);
    const barW = Math.min(26, slotW * 0.56);

    let svg = `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:${w}px;height:auto">`;
    if (cfg.showGrid) {
      const steps = cfg.metric === 'avgStrength' ? [0, 1, 2, 3] : Array.from({ length: Math.min(6, maxVal) + 1 }, (_, i) => Math.round((i * maxVal) / Math.min(6, maxVal)));
      Array.from(new Set(steps)).forEach((t) => {
        const y = yScale(t);
        svg += `<line x1="${pad.left}" y1="${y}" x2="${w - pad.right}" y2="${y}" stroke="#e4e4e7" /><text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#52525b">${t}</text>`;
      });
    }

    if (cfg.type === 'line') {
      const pts = items.map(({ o, val }, idx) => ({ cx: pad.left + idx * slotW + slotW / 2, y: yScale(val), val, o }));
      if (pts.length > 1) svg += `<polyline fill="none" stroke="${fillCol}" stroke-width="2.5" points="${pts.map((p) => `${p.cx},${p.y}`).join(' ')}" />`;
      pts.forEach((p) => {
        svg += `<circle cx="${p.cx}" cy="${p.y}" r="4.5" fill="${fillCol}" stroke="#ffffff" stroke-width="1"><title>${p.o.id} (${p.o.title}): ${p.val}</title></circle>`;
        if (cfg.showLabels && p.val > 0) svg += `<text x="${p.cx}" y="${p.y - 7}" text-anchor="middle" font-size="10" font-weight="700" fill="#111111">${p.val}</text>`;
        svg += `<text x="${p.cx}" y="${h - 18}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#111111">${esc(p.o.id)}</text>`;
      });
    } else {
      items.forEach(({ o, val }, idx) => {
        const cx = pad.left + idx * slotW + slotW / 2;
        const y = yScale(val);
        svg += `<rect x="${cx - barW / 2}" y="${y}" width="${barW}" height="${pad.top + plotH - y}" rx="3" fill="${val > 0 ? fillCol : '#d4d4d8'}"><title>${o.id} (${o.title}): ${val}</title></rect>`;
        if (cfg.showLabels && val > 0) svg += `<text x="${cx}" y="${y - 4}" text-anchor="middle" font-size="10" font-weight="700" fill="#111111">${val}</text>`;
        svg += `<text x="${cx}" y="${h - 18}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#111111">${esc(o.id)}</text>`;
      });
    }
    return svg + '</svg>' + legend;
  }

  function renderChartSvgByKey(gKey) {
    if (gKey === 'g1') return buildCoMultiChartSvg();
    if (gKey === 'g2') return buildPoChartSvg();
    if (gKey === 'g3') return buildCieSeePctChartSvg();
    return buildOutcomeMappingCoverageSvg();
  }

  function downloadChartSvg(gKey) {
    const html = renderChartSvgByKey(gKey);
    const m = html.match(/<svg[\s\S]*<\/svg>/i);
    if (!m) { showToast('Nothing to export for this graph.'); return; }
    const title = (getChartConfig()[gKey]?.title || gKey).replace(/[^a-z0-9_-]+/gi, '_');
    const code = (state.course.courseCode || 'Course').replace(/[^a-z0-9_-]/gi, '_');
    downloadFile(`${code}_${title}.svg`, `<?xml version="1.0" encoding="UTF-8"?>\n${m[0]}`, 'image/svg+xml');
    showToast(`Exported ${getChartConfig()[gKey]?.title || gKey} (.svg).`);
  }

  function renderGraphEditorHtml(gKey) {
    const cfg = getChartConfig()[gKey];
    let specificHtml = '';
    if (gKey === 'g1') {
      const seriesMeta = [
        { key: 'cieLevel', label: 'CIE Combined' },
        { key: 'seeLevel', label: 'SEE' },
        { key: 'directLevel', label: 'Direct CO' },
        { key: 'indirectLevel', label: 'Indirect (CES)' },
        { key: 'overallLevel', label: 'Overall CO' },
      ];
      specificHtml = `
        <div class="graph-editor-checks">
          <label class="graph-check-label"><input type="checkbox" data-gc-bool="${gKey}.showTarget" ${cfg.showTarget ? 'checked' : ''} /> Target Line</label>
          ${seriesMeta.map((s) => `
            <label class="graph-check-label">
              <input type="checkbox" data-gc-g1ser="${s.key}" ${cfg.series.includes(s.key) ? 'checked' : ''} /> ${s.label}
              <input type="color" data-gc-g1col="${s.key}" value="${cfg.colors[s.key] || '#f36f21'}" title="Color for ${s.label}" />
            </label>
          `).join('')}
        </div>`;
    } else if (gKey === 'g2') {
      specificHtml = `
        <div class="graph-editor-checks">
          <label class="graph-check-label"><input type="checkbox" data-gc-bool="${gKey}.includePso" ${cfg.includePso ? 'checked' : ''} /> Include PSOs</label>
          <label class="graph-check-label"><input type="checkbox" data-gc-bool="${gKey}.showMappingLine" ${cfg.showMappingLine ? 'checked' : ''} /> Avg Correlation Line</label>
          <label class="graph-check-label"><input type="checkbox" data-gc-bool="${gKey}.showTarget" ${cfg.showTarget ? 'checked' : ''} /> Target Line</label>
          <label class="graph-check-label">Attained <input type="color" data-gc-g2col="attained" value="${cfg.colors.attained}" /></label>
          <label class="graph-check-label">Gap <input type="color" data-gc-g2col="below" value="${cfg.colors.below}" /></label>
          <label class="graph-check-label">Corr Line <input type="color" data-gc-g2col="mapping" value="${cfg.colors.mapping}" /></label>
        </div>`;
    } else if (gKey === 'g3') {
      specificHtml = `
        <div class="graph-editor-checks">
          ${state.cieTerms.map((t) => `<label class="graph-check-label"><input type="checkbox" data-gc-g3term="${esc(t.id)}" ${!cfg.excludedTermIds.includes(t.id) ? 'checked' : ''} /> ${esc(t.name)}</label>`).join('')}
          <label class="graph-check-label"><input type="checkbox" data-gc-bool="${gKey}.includeSee" ${cfg.includeSee ? 'checked' : ''} /> SEE % <input type="color" data-gc-val="${gKey}.seeColor" value="${cfg.seeColor || '#111111'}" /></label>
          <label class="graph-check-label"><input type="checkbox" data-gc-bool="${gKey}.showCutoff" ${cfg.showCutoff ? 'checked' : ''} /> L1 Cutoff Line</label>
        </div>`;
    } else {
      specificHtml = `
        <div class="graph-editor-checks">
          <label class="graph-check-label">Metric:
            <select data-gc-val="${gKey}.metric" style="padding:3px 6px;border-radius:6px;border:1px solid #d4d4d8">
              <option value="mappedCoCount" ${cfg.metric === 'mappedCoCount' ? 'selected' : ''}>Mapped COs Count per PO/PSO</option>
              <option value="avgStrength" ${cfg.metric === 'avgStrength' ? 'selected' : ''}>Avg CO Correlation (0–3) per PO/PSO</option>
              <option value="sumWeight" ${cfg.metric === 'sumWeight' ? 'selected' : ''}>Total CO Mapping Weight Sum per PO/PSO</option>
            </select>
          </label>
          <label class="graph-check-label">Bar / Line Color <input type="color" data-gc-val="${gKey}.barColor" value="${cfg.barColor || '#f36f21'}" /></label>
        </div>`;
    }

    return `
      <div class="graph-editor no-print">
        <div class="graph-editor-grid">
          <div class="field" style="grid-column:span 2"><label>Graph Title</label><input data-gc-val="${gKey}.title" value="${esc(cfg.title)}" /></div>
          <div class="field">
            <label>Chart Type</label>
            <select data-gc-val="${gKey}.type">
              <option value="bar" ${cfg.type === 'bar' ? 'selected' : ''}>Vertical Bar Chart</option>
              <option value="horizontal" ${cfg.type === 'horizontal' ? 'selected' : ''}>Horizontal Bar Chart</option>
              <option value="line" ${cfg.type === 'line' ? 'selected' : ''}>Line / Trend Profile</option>
            </select>
          </div>
          <div class="field"><label>Height (px)</label><input type="number" min="180" max="460" step="10" data-gc-num="${gKey}.height" value="${cfg.height}" /></div>
        </div>
        <div class="graph-editor-checks">
          <label class="graph-check-label"><input type="checkbox" data-gc-bool="${gKey}.visible" ${cfg.visible !== false ? 'checked' : ''} /> Show in Report</label>
          <label class="graph-check-label"><input type="checkbox" data-gc-bool="${gKey}.showLabels" ${cfg.showLabels ? 'checked' : ''} /> Data Labels</label>
          <label class="graph-check-label"><input type="checkbox" data-gc-bool="${gKey}.showGrid" ${cfg.showGrid ? 'checked' : ''} /> Grid Lines</label>
        </div>
        ${specificHtml}
      </div>
    `;
  }

  function wireGraphEditors(scope, onAfterUpdate) {
    const syncAndNotify = (gKey) => {
      saveState();
      if (typeof onAfterUpdate === 'function') onAfterUpdate(gKey);
    };

    scope.querySelectorAll('[data-gc-val]').forEach((el) => {
      const ev = el.tagName === 'SELECT' || el.type === 'color' ? 'change' : 'input';
      el.addEventListener(ev, (e) => {
        state.chartConfig = getChartConfig();
        const [gKey, prop] = e.target.dataset.gcVal.split('.');
        state.chartConfig[gKey][prop] = e.target.value;
        syncAndNotify(gKey);
      });
    });

    scope.querySelectorAll('[data-gc-num]').forEach((el) => {
      el.addEventListener('change', (e) => {
        state.chartConfig = getChartConfig();
        const [gKey, prop] = e.target.dataset.gcNum.split('.');
        state.chartConfig[gKey][prop] = Math.max(180, Math.min(460, Number(e.target.value) || 255));
        syncAndNotify(gKey);
      });
    });

    scope.querySelectorAll('[data-gc-bool]').forEach((el) => {
      el.addEventListener('change', (e) => {
        state.chartConfig = getChartConfig();
        const [gKey, prop] = e.target.dataset.gcBool.split('.');
        state.chartConfig[gKey][prop] = e.target.checked;
        syncAndNotify(gKey);
      });
    });

    scope.querySelectorAll('[data-gc-g1ser]').forEach((el) => {
      el.addEventListener('change', (e) => {
        state.chartConfig = getChartConfig();
        const key = e.target.dataset.gcG1ser;
        const set = new Set(state.chartConfig.g1.series);
        if (e.target.checked) set.add(key); else set.delete(key);
        state.chartConfig.g1.series = ['cieLevel', 'seeLevel', 'directLevel', 'indirectLevel', 'overallLevel'].filter((k) => set.has(k));
        syncAndNotify('g1');
      });
    });

    scope.querySelectorAll('[data-gc-g1col]').forEach((el) => {
      el.addEventListener('change', (e) => {
        state.chartConfig = getChartConfig();
        state.chartConfig.g1.colors[e.target.dataset.gcG1col] = e.target.value;
        syncAndNotify('g1');
      });
    });

    scope.querySelectorAll('[data-gc-g2col]').forEach((el) => {
      el.addEventListener('change', (e) => {
        state.chartConfig = getChartConfig();
        state.chartConfig.g2.colors[e.target.dataset.gcG2col] = e.target.value;
        syncAndNotify('g2');
      });
    });

    scope.querySelectorAll('[data-gc-g3term]').forEach((el) => {
      el.addEventListener('change', (e) => {
        state.chartConfig = getChartConfig();
        const tid = e.target.dataset.gcG3term;
        const excl = new Set(state.chartConfig.g3.excludedTermIds || []);
        if (e.target.checked) excl.delete(tid); else excl.add(tid);
        state.chartConfig.g3.excludedTermIds = Array.from(excl);
        syncAndNotify('g3');
      });
    });
  }

  function openGraphCustomizerModal(onAfterChange) {
    const bodyHtml = ['g1', 'g2', 'g3', 'g4']
      .map((gKey) => `<div style="margin-bottom:12px"><div style="font-weight:700;margin-bottom:4px;color:#111111">${esc(getChartConfig()[gKey].title)}</div>${renderGraphEditorHtml(gKey)}</div>`)
      .join('');
    openModal({
      title: 'Customize Report & Attainment Graphs',
      bodyHtml,
      footerHtml: `<button class="btn btn-sm btn-outline" id="btnModResetGraphs">Reset All to Default</button><button class="btn btn-sm btn-primary" id="btnModDoneGraphs">Done</button>`,
      onMount: () => {
        const body = document.getElementById('modalBody');
        wireGraphEditors(body, () => { if (typeof onAfterChange === 'function') onAfterChange(); });
        document.getElementById('btnModResetGraphs').addEventListener('click', () => {
          state.chartConfig = defaultChartConfig();
          saveState();
          closeModal();
          if (typeof onAfterChange === 'function') onAfterChange();
          showToast('Reset all graph settings to SRIT defaults.');
        });
        document.getElementById('btnModDoneGraphs').addEventListener('click', closeModal);
      },
    });
  }

  function buildExclusiveCoPoAttainmentTableHtml() {
    const pos = getPos();
    const { coSummary, poAttainment, psoAttainment, coPoMatrix, coPsoMatrix = {} } = evalResult;
    const allOutcomes = [...poAttainment, ...psoAttainment];

    return `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>CO</th>
              <th class="text-center">Direct CO</th>
              <th class="text-center">Indirect CO</th>
              <th class="text-center">Overall CO</th>
              <th class="text-center">CO Status</th>
              ${pos.map((p) => `<th class="text-center">${esc(p.id)}</th>`).join('')}
              ${state.psos.map((p) => `<th class="text-center" style="background:#c2410c">${esc(p.id)}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${state.cos.map((co) => {
              const sum = coSummary[co.id] || {};
              const coAtt = sum.overallLevel;
              return `
                <tr>
                  <td class="mono"><strong>${esc(co.id)}</strong></td>
                  <td class="text-center mono">${fmt(sum.directLevel)}</td>
                  <td class="text-center mono">${fmt(sum.indirectLevel)}</td>
                  <td class="text-center mono"><strong>${fmt(coAtt)}</strong></td>
                  <td class="text-center" style="font-size:11px;color:${sum.attained === null ? '#71717a' : sum.attained ? 'var(--success)' : 'var(--danger)'}"><strong>${sum.attained === null ? '—' : sum.attained ? 'Attained' : 'Gap'}</strong></td>
                  ${pos.map((po) => {
                    const m = coPoMatrix[`${co.id}:${po.id}`]?.effectiveLevel || 0;
                    if (m === 0) return '<td class="text-center" style="color:#a1a1aa">-</td>';
                    const val = coAtt !== null && coAtt !== undefined ? ((coAtt * m) / 3).toFixed(2) : '—';
                    return `<td class="text-center mono" title="CO ${fmt(coAtt)} &times; M=${m} / 3 = ${val}"><strong>${val}</strong><br><span style="font-size:10px;color:var(--text-muted)">(M=${m})</span></td>`;
                  }).join('')}
                  ${state.psos.map((pso) => {
                    const m = coPsoMatrix[`${co.id}:${pso.id}`]?.effectiveLevel || 0;
                    if (m === 0) return '<td class="text-center" style="color:#a1a1aa;background:#fff7ed">-</td>';
                    const val = coAtt !== null && coAtt !== undefined ? ((coAtt * m) / 3).toFixed(2) : '—';
                    return `<td class="text-center mono" style="background:#fff7ed" title="CO ${fmt(coAtt)} &times; M=${m} / 3 = ${val}"><strong>${val}</strong><br><span style="font-size:10px;color:#9a3412">(M=${m})</span></td>`;
                  }).join('')}
                </tr>
              `;
            }).join('')}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="5">Mapping Avg (M)</td>
              ${allOutcomes.map((p) => `<td class="text-center mono">${fmt(p.mappingAvg)}</td>`).join('')}
            </tr>
            <tr>
              <td colspan="5">Direct PO / PSO Attainment</td>
              ${allOutcomes.map((p) => `<td class="text-center mono">${fmt(p.directAttainment)}</td>`).join('')}
            </tr>
            <tr>
              <td colspan="5">Indirect PO / PSO Attainment</td>
              ${allOutcomes.map((p) => `<td class="text-center mono">${fmt(p.indirectAttainment)}</td>`).join('')}
            </tr>
            <tr style="background:#ffedd5">
              <td colspan="5" style="background:#ffedd5;color:#111111"><strong>Final PO / PSO Attainment</strong></td>
              ${allOutcomes.map((p) => `<td class="text-center mono" style="background:#ffedd5;color:#111111"><strong>${fmt(p.overallAttainment)}</strong></td>`).join('')}
            </tr>
            <tr>
              <td colspan="5">PO / PSO Status (Target ${fmt(state.course.targetPoLevel)})</td>
              ${allOutcomes.map((p) => {
                if (p.overallAttainment === null) return '<td class="text-center" style="color:#a1a1aa">—</td>';
                return `<td class="text-center" style="color:${p.attained ? 'var(--success)' : 'var(--danger)'};font-size:11px"><strong>${p.attained ? 'Attained' : 'Gap'}</strong></td>`;
              }).join('')}
            </tr>
          </tfoot>
        </table>
      </div>
    `;
  }

  // ---------- TAB 5: CO & PO Attainment + 4 Charts ----------

  function renderAttainmentTab() {
    const panel = document.getElementById('tab-attainment');
    const s = state.settings;
    const pos = getPos();
    const { coSummary, poAttainment, psoAttainment, coPoMatrix } = evalResult;

    panel.innerHTML = `
      <div class="card" style="border-left:4px solid var(--primary)">
        <div class="card-header">
          <div>
            <h2>Consolidated Final CO, PO &amp; PSO Attainment Table</h2>
            <p class="card-subtitle">All-in-one table showing CO Direct / Indirect / Overall Attainment + Weighted CO contributions <code>(Overall CO × M) / 3</code> + Final PO1–PO11 &amp; PSO Attainment.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm btn-primary" id="btnSubmitProgramDb" title="Submit overall CO/PO/PSO attainment to SRIT Program Database with consent">&#128228; Submit to Program Database</button>
          </div>
        </div>
        ${buildExclusiveCoPoAttainmentTableHtml()}
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2>Course Outcomes (CO) Detailed Breakdown &amp; AI Action Plan</h2>
            <p class="card-subtitle">Direct = (${s.cieWeight}% CIE${s.caaModeInDirect === 'separate_direct' ? ` + ${s.caaWeight ?? 0}% CAA` : ' (Exam+CAA)'} + ${s.seeWeight}% SEE) &middot; Overall CO = (${s.directWeight}% Direct + ${s.indirectWeight}% Indirect) &middot; <strong>Remarks</strong> are AI-generated from preceding fields and fully editable.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm btn-ai" id="btnAiCoRemarks">&#10024; AI Generate CO Remarks</button>
            <button class="btn btn-sm btn-outline" id="btnAiRemarksStudio">AI Remarks Studio (LLM / Offline)</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>CO</th>
                ${state.cieTerms.map((t) => `<th class="text-center">${esc(t.name)}</th>`).join('')}
                <th class="text-center">CIE Lvl</th>
                <th class="text-center">CAA Lvl</th>
                <th class="text-center">SEE Lvl</th>
                <th class="text-center">Direct CO</th>
                <th class="text-center">Indirect (CES)</th>
                <th class="text-center">Overall CO</th>
                <th class="text-center">Target</th>
                <th class="text-center">Gap</th>
                <th class="text-center">Status</th>
                <th style="min-width:250px">Action Plan / Remarks (AI &amp; Editable)</th>
              </tr>
            </thead>
            <tbody>
              ${state.cos.map((co, idx) => {
                const r = coSummary[co.id];
                const badge = r.attained === null ? '<span class="badge badge-neutral">No Data</span>' : r.attained ? '<span class="badge badge-success">Attained</span>' : '<span class="badge badge-danger">Not Attained</span>';
                return `
                  <tr>
                    <td class="mono"><strong>${esc(co.id)}</strong></td>
                    ${state.cieTerms.map((t) => `<td class="text-center mono cell-auto">${evalResult.cie.termCoStats[t.id]?.[co.id]?.level ?? '—'}</td>`).join('')}
                    <td class="text-center mono cell-auto">${fmt(r.cieLevel)}</td>
                    <td class="text-center mono cell-auto">${fmt(r.caaLevel)}</td>
                    <td class="text-center mono cell-auto">${fmt(r.seeLevel)}</td>
                    <td class="text-center mono cell-auto"><strong>${fmt(r.directLevel)}</strong></td>
                    <td class="text-center mono cell-auto">${fmt(r.indirectLevel)}</td>
                    <td class="text-center mono cell-auto"><strong>${fmt(r.overallLevel)}</strong></td>
                    <td class="text-center mono">${fmt(r.target)}</td>
                    <td class="text-center mono cell-auto" style="color:${r.gap >= 0 ? 'var(--success)' : 'var(--danger)'}">${r.gap !== null ? (r.gap >= 0 ? '+' : '') + r.gap.toFixed(2) : '—'}</td>
                    <td class="text-center cell-auto">${badge}</td>
                    <td><textarea class="cell-input cell-manual" rows="2" style="min-width:240px;resize:vertical;line-height:1.35" data-co-rem="${idx}" placeholder="Action plan / AI remark...">${esc(co.remarks || '')}</textarea></td>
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
            <h2>PO &amp; PSO Attainment Summary (Standard NBA Formula)</h2>
            <p class="card-subtitle"><code>PO_j = &Sigma;(CO_i Attainment &times; Mapping_ij) / &Sigma;(Mapping_ij)</code> &middot; <strong>Remarks</strong> auto-generated from outcome gap &amp; Syllabus/CO mappings (editable).</p>
          </div>
          <button class="btn btn-sm btn-ai" id="btnAiPoRemarks">&#10024; AI Generate PO / PSO Remarks</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Outcome</th><th>Title</th><th>Mapped COs</th>
                <th class="text-center">Avg Corr.</th><th class="text-center">Direct</th><th class="text-center">Indirect</th>
                <th class="text-center">Overall</th><th class="text-center">Target</th><th class="text-center">Gap</th><th class="text-center">Status</th><th style="min-width:250px">Remarks (AI &amp; Editable)</th>
              </tr>
            </thead>
            <tbody>
              ${[...poAttainment, ...psoAttainment].map((p) => {
                const badge = p.overallAttainment === null ? '<span class="badge badge-neutral">Unmapped</span>' : p.attained ? '<span class="badge badge-success">Attained</span>' : '<span class="badge badge-danger">Not Attained</span>';
                const isPso = /^PSO/i.test(p.id);
                const mat = isPso ? (evalResult.coPsoMatrix || {}) : (coPoMatrix || {});
                const mappedCos = state.cos
                  .map((co) => ({ id: co.id, m: mat[`${co.id}:${p.id}`]?.effectiveLevel || 0 }))
                  .filter((x) => x.m > 0);
                return `
                  <tr>
                    <td class="mono"><strong>${esc(p.id)}</strong></td>
                    <td>${esc(p.title)}</td>
                    <td>${mappedCos.length ? mappedCos.map((x) => `<span class="badge ${isPso ? 'badge-primary' : 'badge-neutral'}">${esc(x.id)}(${x.m})</span>`).join(' ') : '<span class="badge badge-neutral">None</span>'}</td>
                    <td class="text-center mono cell-auto">${fmt(p.mappingAvg)}</td>
                    <td class="text-center mono cell-auto">${fmt(p.directAttainment)}</td>
                    <td class="text-center mono cell-auto">${fmt(p.indirectAttainment)}</td>
                    <td class="text-center mono cell-auto"><strong>${fmt(p.overallAttainment)}</strong></td>
                    <td class="text-center mono">${fmt(p.target)}</td>
                    <td class="text-center mono cell-auto" style="color:${p.gap >= 0 ? 'var(--success)' : 'var(--danger)'}">${p.gap !== null ? (p.gap >= 0 ? '+' : '') + p.gap.toFixed(2) : '—'}</td>
                    <td class="text-center cell-auto">${badge}</td>
                    <td><textarea class="cell-input cell-manual" rows="2" style="min-width:240px;resize:vertical;line-height:1.35" data-po-rem="${esc(p.id)}" placeholder="Action / AI remarks...">${esc(state.poRemarks?.[p.id] || '')}</textarea></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      ${(() => {
        const gCfg = getChartConfig();
        const renderCard = (gKey) => {
          const c = gCfg[gKey];
          const hiddenNote = c.visible === false ? '<span class="badge badge-neutral" style="margin-left:6px">Hidden in Report</span>' : '';
          return `
            <div class="card" id="chartCard_${gKey}" style="${c.visible === false ? 'opacity:0.7' : ''}">
              <div class="card-header">
                <div><h3 id="chartTitle_${gKey}">${esc(c.title)}${hiddenNote}</h3></div>
                <div style="display:flex;gap:6px">
                  <button class="btn btn-sm ${openGraphEditors[gKey] ? 'btn-primary' : 'btn-outline'}" data-toggle-ge="${gKey}">${openGraphEditors[gKey] ? 'Done Editing' : 'Edit Graph'}</button>
                  <button class="btn btn-sm btn-outline" data-export-svg="${gKey}" title="Download standalone SVG chart">SVG</button>
                </div>
              </div>
              <div id="chartEditorHost_${gKey}">${openGraphEditors[gKey] ? renderGraphEditorHtml(gKey) : ''}</div>
              <div class="chart-box" id="chartHost_${gKey}">${renderChartSvgByKey(gKey)}</div>
            </div>
          `;
        };
        return `
          <div class="card" style="padding:12px 16px;margin-bottom:14px">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
              <div>
                <h3 style="margin:0;font-size:15px">Attainment Visualization Graphs (Editable)</h3>
                <p class="card-sub" style="margin:2px 0 0">Click <strong>Edit Graph</strong> on any chart below to change its title, chart type (Bar / Horizontal / Line), series parameters, colors, target lines, labels, height, or Report visibility.</p>
              </div>
              <div style="display:flex;gap:8px">
                <button class="btn btn-sm btn-outline" id="btnTab5OpenGraphStudio">Edit All Graphs</button>
                <button class="btn btn-sm btn-outline" id="btnTab5ResetGraphs">Reset Graphs</button>
              </div>
            </div>
          </div>
          <div class="grid-2">${renderCard('g1')}${renderCard('g2')}</div>
          <div class="grid-2">${renderCard('g3')}${renderCard('g4')}</div>
        `;
      })()}
    `;

    const refreshLiveChart = (gKey) => {
      const cfg = getChartConfig()[gKey];
      const titleEl = document.getElementById(`chartTitle_${gKey}`);
      const hostEl = document.getElementById(`chartHost_${gKey}`);
      const cardEl = document.getElementById(`chartCard_${gKey}`);
      if (titleEl) {
        titleEl.innerHTML = `${esc(cfg.title)}${cfg.visible === false ? '<span class="badge badge-neutral" style="margin-left:6px">Hidden in Report</span>' : ''}`;
      }
      if (cardEl) cardEl.style.opacity = cfg.visible === false ? '0.7' : '1';
      if (hostEl) hostEl.innerHTML = renderChartSvgByKey(gKey);
    };

    wireGraphEditors(panel, refreshLiveChart);

    panel.querySelectorAll('[data-toggle-ge]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const gKey = e.currentTarget.dataset.toggleGe;
        openGraphEditors[gKey] = !openGraphEditors[gKey];
        const editorHost = document.getElementById(`chartEditorHost_${gKey}`);
        e.currentTarget.textContent = openGraphEditors[gKey] ? 'Done Editing' : 'Edit Graph';
        e.currentTarget.className = `btn btn-sm ${openGraphEditors[gKey] ? 'btn-primary' : 'btn-outline'}`;
        if (editorHost) {
          editorHost.innerHTML = openGraphEditors[gKey] ? renderGraphEditorHtml(gKey) : '';
          if (openGraphEditors[gKey]) wireGraphEditors(editorHost, refreshLiveChart);
        }
      });
    });

    panel.querySelectorAll('[data-export-svg]').forEach((btn) => {
      btn.addEventListener('click', (e) => downloadChartSvg(e.currentTarget.dataset.exportSvg));
    });

    document.getElementById('btnTab5OpenGraphStudio').addEventListener('click', () => {
      openGraphCustomizerModal(() => renderAttainmentTab());
    });
    document.getElementById('btnTab5ResetGraphs').addEventListener('click', () => {
      state.chartConfig = defaultChartConfig();
      saveState();
      renderAttainmentTab();
      showToast('Reset all graph settings to SRIT defaults.');
    });

    document.getElementById('btnAiCoRemarks').addEventListener('click', () => {
      ensureAiRemarksSynced({ forceCo: true });
      saveState();
      renderAttainmentTab();
      showToast('AI CO remarks regenerated from attainment data.');
    });

    const btnSubmitProg = document.getElementById('btnSubmitProgramDb');
    if (btnSubmitProg) {
      btnSubmitProg.addEventListener('click', () => {
        if (window.SRIT_PORTAL && typeof window.SRIT_PORTAL.openSubmitCourseModal === 'function') {
          window.SRIT_PORTAL.openSubmitCourseModal();
        } else {
          showToast('Please sign in to submit results to the Program Database.');
        }
      });
    }

    document.getElementById('btnAiPoRemarks').addEventListener('click', () => {
      ensureAiRemarksSynced({ forcePo: true });
      saveState();
      renderAttainmentTab();
      showToast('AI generated editable PO & PSO Remarks from attainment fields.');
    });

    document.getElementById('btnAiRemarksStudio').addEventListener('click', () => {
      const savedCfg = (() => { try { return JSON.parse(sessionStorage.getItem('copo_ai_cfg') || '{}'); } catch { return {}; } })();
      openModal({
        title: 'AI Remarks Generator (Grounded in Attainment Fields)',
        bodyHtml: `
          <p style="margin-top:0">Generate editable CO and PO/PSO Remarks from preceding attainment numbers using Built-in Offline AI or an LLM API.</p>
          <div class="form-grid" style="margin-bottom:12px">
            <div class="field">
              <label>AI Provider</label>
              <select id="selRemAiProvider">
                <option value="offline" ${(!savedCfg.provider || savedCfg.provider === 'offline') ? 'selected' : ''}>Built-in Offline Semantic AI (Instant)</option>
                <option value="gemini" ${savedCfg.provider === 'gemini' ? 'selected' : ''}>Google Gemini API</option>
                <option value="openai" ${savedCfg.provider === 'openai' ? 'selected' : ''}>OpenAI / Compatible API</option>
                <option value="ollama" ${savedCfg.provider === 'ollama' ? 'selected' : ''}>Local Ollama (localhost:11434)</option>
              </select>
            </div>
            <div class="field" id="grpRemAiModel" style="display:none"><label>Model Name</label><input id="inpRemAiModel" value="${esc(savedCfg.model || '')}" /></div>
            <div class="field" id="grpRemAiBaseUrl" style="display:none"><label>API Base URL</label><input id="inpRemAiBaseUrl" value="${esc(savedCfg.baseUrl || '')}" /></div>
            <div class="field" id="grpRemAiKey" style="display:none"><label>API Key (Session Only)</label><input type="password" id="inpRemAiKey" value="${esc(savedCfg.apiKey || '')}" /></div>
          </div>
          <div id="aiRemStatus" style="font-size:12.5px;color:var(--text-muted)"></div>
        `,
        footerHtml: `<button class="btn btn-outline" id="btnRemCancel">Cancel</button><button class="btn btn-ai" id="btnRemRun">Generate &amp; Fill Remarks</button>`,
        onMount: () => {
          const sel = document.getElementById('selRemAiProvider');
          const syncFields = () => {
            const p = sel.value;
            document.getElementById('grpRemAiModel').style.display = p === 'offline' ? 'none' : '';
            document.getElementById('grpRemAiBaseUrl').style.display = (p === 'openai' || p === 'ollama') ? '' : 'none';
            document.getElementById('grpRemAiKey').style.display = (p === 'gemini' || p === 'openai') ? '' : 'none';
          };
          sel.addEventListener('change', syncFields);
          syncFields();
          document.getElementById('btnRemCancel').addEventListener('click', closeModal);
          document.getElementById('btnRemRun').addEventListener('click', async () => {
            const statusEl = document.getElementById('aiRemStatus');
            const cfg = {
              provider: sel.value,
              model: document.getElementById('inpRemAiModel').value.trim(),
              baseUrl: document.getElementById('inpRemAiBaseUrl').value.trim(),
              apiKey: document.getElementById('inpRemAiKey').value.trim(),
            };
            try { sessionStorage.setItem('copo_ai_cfg', JSON.stringify(cfg)); } catch {}
            statusEl.textContent = 'Generating remarks from CO & PO attainment tables...';
            try {
              const allOutcomes = [...evalResult.poAttainment, ...evalResult.psoAttainment];
              const res = await window.AI_WK_MAPPER.runAiRemarksGeneration({
                ...cfg,
                course: state.course,
                cos: state.cos,
                outcomes: allOutcomes,
                evalResult,
              });
              state.coRemarksManual = {};
              state.poRemarksManual = {};
              state.cos.forEach((co) => {
                if (res.coRemarks[co.id] !== undefined) {
                  co.remarks = res.coRemarks[co.id];
                  state.coRemarksManual[co.id] = true;
                }
              });
              state.poRemarks = state.poRemarks || {};
              allOutcomes.forEach((p) => {
                if (res.poRemarks[p.id] !== undefined) {
                  state.poRemarks[p.id] = res.poRemarks[p.id];
                  state.poRemarksManual[p.id] = true;
                }
              });
              saveState();
              closeModal();
              renderAttainmentTab();
              showToast(`Populated editable CO & PO remarks via ${res.provider}.`);
            } catch (err) {
              statusEl.style.color = 'var(--danger)';
              statusEl.textContent = err.message;
            }
          });
        },
      });
    });

    panel.querySelectorAll('[data-co-rem]').forEach((el) => {
      el.addEventListener('input', (e) => {
        const co = state.cos[Number(e.target.dataset.coRem)];
        co.remarks = e.target.value;
        state.coRemarksManual = state.coRemarksManual || {};
        state.coRemarksManual[co.id] = true;
        saveState();
      });
    });
    panel.querySelectorAll('[data-po-rem]').forEach((el) => {
      el.addEventListener('input', (e) => {
        const key = e.target.dataset.poRem;
        state.poRemarks = state.poRemarks || {};
        state.poRemarks[key] = e.target.value;
        state.poRemarksManual = state.poRemarksManual || {};
        state.poRemarksManual[key] = true;
        saveState();
      });
    });
  }

  // ---------- TAB 6: Downloadable Complete NBA Report ----------

  function buildCourseAiPayload() {
    const c = state.course;
    const { coSummary, coPoMatrix = {}, coPsoMatrix = {}, poAttainment = [], psoAttainment = [] } = evalResult;
    const allOut = [...poAttainment, ...psoAttainment].filter((p) => p.overallAttainment !== null);
    return {
      scope: 'course',
      contextLabel: `${c.courseCode} (${c.courseTitle})`,
      target: Number(c.targetPoLevel || 2),
      outcomes: allOut.map((p) => {
        const isPso = p.id.toUpperCase().startsWith('PSO');
        const mat = isPso ? coPsoMatrix : coPoMatrix;
        const weakCos = (state.cos || [])
          .filter((co) => (mat[`${co.id}:${p.id}`]?.effectiveLevel || 0) > 0 && coSummary[co.id]?.attained === false)
          .map((co) => `${co.id} (${fmt(coSummary[co.id]?.overallLevel)})`);
        return {
          code: p.id,
          title: p.title,
          direct: p.directAttainment,
          indirect: p.indirectAttainment,
          overall: p.overallAttainment,
          target: p.target,
          gap: p.gap !== null ? Number((p.target - p.overallAttainment).toFixed(2)) : 0,
          contributors: weakCos.join(', '),
        };
      }),
    };
  }

  function getCoursePoPsoSuggestions() {
    const saved = state.reportConfig?.poSuggestions;
    if (Array.isArray(saved) && saved.length) return saved;
    const mapper = window.AI_WK_MAPPER;
    if (!mapper) return [];
    const generated = mapper.generatePoPsoInsightsOffline(buildCourseAiPayload());
    return generated.suggestions || [];
  }

  function generateAutoConclusion() {
    const c = state.course;
    const { coSummary, poAttainment } = evalResult;
    const attainedCos = state.cos.filter((co) => coSummary[co.id]?.attained).map((co) => `${co.id} (${fmt(coSummary[co.id].overallLevel)})`);
    const unattainedCos = state.cos.filter((co) => coSummary[co.id]?.attained === false).map((co) => `${co.id} (${fmt(coSummary[co.id].overallLevel)})`);
    const mappedPos = poAttainment.filter((p) => p.overallAttainment !== null);
    const attainedPos = mappedPos.filter((p) => p.attained).map((p) => p.id);
    const gapPos = mappedPos.filter((p) => !p.attained).map((p) => `${p.id} (${fmt(p.overallAttainment)})`);

    const lines = [
      `Course ${c.courseCode} (${c.courseTitle}) was evaluated across ${state.students.length} students using CIE (${state.cieTerms.map((t) => t.name).join(', ')}), SEE, and Indirect Course End Survey.`,
      attainedCos.length ? `Course Outcomes attaining or exceeding target (${fmt(c.targetCoLevel)}): ${attainedCos.join(', ')}.` : `No Course Outcomes met the target level (${fmt(c.targetCoLevel)}).`,
      unattainedCos.length ? `Course Outcomes requiring remedial academic intervention / tutorial reinforcement: ${unattainedCos.join(', ')}.` : `All Course Outcomes successfully achieved the set target.`,
      mappedPos.length ? `Out of ${mappedPos.length} Syllabus/CO-mapped Program Outcomes, ${attainedPos.length} PO(s) met the target (${fmt(c.targetPoLevel)})${gapPos.length ? `, while ${gapPos.join(', ')} showed negative gaps to be addressed through targeted assignments, lab practice, and industry case studies.` : '.'}` : '',
    ];
    return lines.filter(Boolean).join(' ');
  }

  function getMappedOutcomesString(coId, pos, coPoMatrix, coPsoMatrix) {
    const pList = (pos || []).map((po) => ({ id: po.id, m: coPoMatrix[`${coId}:${po.id}`]?.effectiveLevel || 0 })).filter((x) => x.m > 0).map((x) => `${x.id}(${x.m})`);
    const sList = (state.psos || []).map((pso) => ({ id: pso.id, m: coPsoMatrix[`${coId}:${pso.id}`]?.effectiveLevel || 0 })).filter((x) => x.m > 0).map((x) => `${x.id}(${x.m})`);
    return [...pList, ...sList].join(', ') || '—';
  }

  function getMappedCosForOutcomeString(outcomeId, coPoMatrix, coPsoMatrix) {
    const isPso = /^PSO/i.test(outcomeId);
    const mat = isPso ? coPsoMatrix : coPoMatrix;
    return (state.cos || [])
      .map((co) => ({ id: co.id, m: mat[`${co.id}:${outcomeId}`]?.effectiveLevel || 0 }))
      .filter((x) => x.m > 0)
      .map((x) => `${x.id}(${x.m})`)
      .join(', ') || '—';
  }

  function buildStandardReportHtml() {
    const c = state.course;
    const s = state.settings;
    const rc = state.reportConfig || {};
    const pos = getPos();
    const { coPoMatrix, coPsoMatrix = {}, cie, see, indirect, coSummary, poAttainment, psoAttainment } = evalResult;
    const conclusionText = (rc.conclusion && rc.conclusion.trim()) ? rc.conclusion : generateAutoConclusion();

    return `
      <div class="report-sheet" id="nbaReportSheet">
        <div class="report-header">
          <h2>${esc(c.institution)}</h2>
          <p>${esc(getEffectiveDepartment())} &middot; ${esc(c.program)} &middot; Batch ${esc(c.batch || '—')}</p>
          <p style="font-weight:700;color:#f36f21;margin-top:6px">COURSE OUTCOMES (CO) &amp; PROGRAM OUTCOMES (PO) ATTAINMENT REPORT (STANDARD NBA FORMAT)</p>
        </div>

        <div class="report-section report-section-tight">
          <h3>1. Course Information &amp; Attainment Rubrics</h3>
          <table>
            <tbody>
              <tr><th>Course Code &amp; Title</th><td>${esc(c.courseCode)} — ${esc(c.courseTitle)}</td><th>Batch / AY / Sem</th><td>${esc(c.batch || '—')} / ${esc(c.academicYear)} / Sem ${esc(c.semester)}</td></tr>
              <tr><th>Department &amp; Faculty</th><td>${esc(getEffectiveDepartment())} &mdash; ${esc(c.facultyName)}</td><th>Credits / Type</th><td>${esc(c.credits)} (${esc(c.courseType)})</td></tr>
              <tr><th>Weightage Formula</th><td>Direct = ${s.cieWeight}% CIE${s.caaModeInDirect === 'separate_direct' ? ` + ${s.caaWeight ?? 0}% CAA` : ' (Exam+CAA)'} + ${s.seeWeight}% SEE &nbsp;|&nbsp; Overall = ${s.directWeight}% Direct + ${s.indirectWeight}% Indirect</td><th>Targets &amp; Date</th><td>CO Target: ${fmt(c.targetCoLevel)} &nbsp;|&nbsp; PO Target: ${fmt(c.targetPoLevel)} &nbsp;|&nbsp; Date: ${esc(rc.reportDate || '')}</td></tr>
              <tr><th>CIE, CAA &amp; SEE Level Cutoffs</th><td colspan="3">CIE Pass &ge;${s.ciePassThresholdPct}% (L1 &ge;${s.cieLevel1MinPct}%, L2 &ge;${s.cieLevel2MinPct}%, L3 &ge;${s.cieLevel3MinPct}%) &nbsp;|&nbsp; CAA Pass &ge;${s.caaPassThresholdPct ?? 50}% (L1 &ge;${s.caaLevel1MinPct ?? 45}%, L2 &ge;${s.caaLevel2MinPct ?? 55}%, L3 &ge;${s.caaLevel3MinPct ?? 65}%) &nbsp;|&nbsp; SEE Pass &ge;${s.seePassThresholdPct}% (L1 &ge;${s.seeLevel1MinPct}%, L2 &ge;${s.seeLevel2MinPct}%, L3 &ge;${s.seeLevel3MinPct}%)</td></tr>
            </tbody>
          </table>
        </div>

        <div class="report-section">
          <h3>2. Course Outcomes (COs), Bloom's Levels &amp; Syllabus–PO/PSO Justification</h3>
          <table>
            <thead><tr><th style="width:55px">CO</th><th style="width:24%">Course Outcome Statement</th><th class="text-center" style="width:58px">Bloom's</th><th style="width:140px">Mapped POs &amp; PSOs</th><th>Justification (Grounded in Syllabus &amp; CO Statement)</th></tr></thead>
            <tbody>
              ${state.cos.map((co) => `<tr><td class="mono"><strong>${esc(co.id)}</strong></td><td>${esc(co.statement)}</td><td class="text-center mono">${esc(co.bloom)}</td><td class="mono" style="font-size:10.5px">${esc(getMappedOutcomesString(co.id, pos, coPoMatrix, coPsoMatrix))}</td><td style="white-space:pre-line;line-height:1.4;font-size:11.5px">${esc(co.mappingJustification || '—')}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>

        <div class="report-section">
          <h3>3. CO–PO &amp; CO–PSO Correlation Matrix (Derived from Syllabus &amp; COs)</h3>
          <table>
            <thead><tr><th>CO</th>${pos.map((po) => `<th class="text-center">${esc(po.id)}</th>`).join('')}${state.psos.map((p) => `<th class="text-center" style="background:#c2410c">${esc(p.id)}</th>`).join('')}</tr></thead>
            <tbody>
              ${state.cos.map((co) => `<tr><td class="mono"><strong>${esc(co.id)}</strong></td>
                ${pos.map((po) => { const lvl = coPoMatrix[`${co.id}:${po.id}`]?.effectiveLevel || 0; return `<td class="text-center mono">${lvl === 0 ? '-' : `<strong>${lvl}</strong>`}</td>`; }).join('')}
                ${state.psos.map((pso) => { const lvl = coPsoMatrix[`${co.id}:${pso.id}`]?.effectiveLevel || 0; return `<td class="text-center mono" style="background:#fff7ed">${lvl === 0 ? '-' : `<strong>${lvl}</strong>`}</td>`; }).join('')}
              </tr>`).join('')}
            </tbody>
            <tfoot>
              <tr><td>Average</td>
                ${pos.map((po) => { const v = state.cos.map((co) => coPoMatrix[`${co.id}:${po.id}`]?.effectiveLevel || 0).filter((x) => x > 0); return `<td class="text-center mono">${v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : '-'}</td>`; }).join('')}
                ${state.psos.map((pso) => { const v = state.cos.map((co) => coPsoMatrix[`${co.id}:${pso.id}`]?.effectiveLevel || 0).filter((x) => x > 0); return `<td class="text-center mono">${v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : '-'}</td>`; }).join('')}
              </tr>
            </tfoot>
          </table>
        </div>

        <div class="report-section">
          <h3>4. CIE Term-wise (${state.cieTerms.map((t) => esc(t.name)).join(', ')}) &amp; SEE Question-wise CO Attainment</h3>
          <table>
            <thead>
              <tr>
                <th>CO</th>
                ${state.cieTerms.map((t) => `<th class="text-center">${esc(t.name)} %</th><th class="text-center">${esc(t.name)} Lvl</th>`).join('')}
                <th class="text-center">CIE Comb. %</th><th class="text-center">CIE Lvl</th>
                <th class="text-center">SEE %</th><th class="text-center">SEE Lvl</th>
              </tr>
            </thead>
            <tbody>
              ${state.cos.map((co) => {
                const c = cie.byCo[co.id]; const se = see.byCo[co.id];
                return `<tr>
                  <td class="mono"><strong>${esc(co.id)}</strong></td>
                  ${state.cieTerms.map((t) => { const ts = cie.termCoStats[t.id]?.[co.id]; return `<td class="text-center mono">${ts?.avgPct !== null && ts?.avgPct !== undefined ? `${ts.avgPct.toFixed(2)}%` : '—'}</td><td class="text-center mono">${ts?.level ?? '—'}</td>`; }).join('')}
                  <td class="text-center mono">${c?.pctAchieving !== null && c?.pctAchieving !== undefined ? `${c.pctAchieving.toFixed(2)}%` : '—'}</td>
                  <td class="text-center mono"><strong>${c?.level ?? '—'}</strong></td>
                  <td class="text-center mono">${se?.pctAchieving !== null && se?.pctAchieving !== undefined ? `${se.pctAchieving.toFixed(2)}%` : '—'}</td>
                  <td class="text-center mono"><strong>${se?.level ?? '—'}</strong></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>

        <div class="report-section">
          <h3>5. Final CO Attainment Summary (Direct + Indirect Survey)</h3>
          <table>
            <thead>
              <tr><th>CO</th><th class="text-center">CIE Lvl</th><th class="text-center">CAA Lvl</th><th class="text-center">SEE Lvl</th><th class="text-center">Direct CO</th><th class="text-center">CES Mean (/5)</th><th class="text-center">Indirect Lvl</th><th class="text-center">Overall CO</th><th class="text-center">Target</th><th class="text-center">Gap</th><th class="text-center">Status</th><th>Remarks</th></tr>
            </thead>
            <tbody>
              ${state.cos.map((co) => {
                const sum = coSummary[co.id]; const idr = indirect[co.id];
                return `<tr>
                  <td class="mono"><strong>${esc(co.id)}</strong></td>
                  <td class="text-center mono">${fmt(sum.cieLevel)}</td><td class="text-center mono">${fmt(sum.caaLevel)}</td><td class="text-center mono">${fmt(sum.seeLevel)}</td>
                  <td class="text-center mono"><strong>${fmt(sum.directLevel)}</strong></td><td class="text-center mono">${fmt(idr?.meanRating)}</td>
                  <td class="text-center mono">${fmt(sum.indirectLevel)}</td><td class="text-center mono"><strong>${fmt(sum.overallLevel)}</strong></td>
                  <td class="text-center mono">${fmt(sum.target)}</td>
                  <td class="text-center mono">${sum.gap !== null ? (sum.gap >= 0 ? '+' : '') + sum.gap.toFixed(2) : '—'}</td>
                  <td class="text-center">${sum.attained === null ? '—' : sum.attained ? 'Attained' : 'Not Attained'}</td>
                  <td>${esc(co.remarks || '—')}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>

        <div class="report-section">
          <h3>6. Final PO &amp; PSO Attainment Summary</h3>
          <table>
            <thead><tr><th>Outcome</th><th>Description</th><th>Mapped COs</th><th class="text-center">Avg Corr.</th><th class="text-center">Direct</th><th class="text-center">Indirect</th><th class="text-center">Overall</th><th class="text-center">Target</th><th class="text-center">Gap</th><th class="text-center">Status</th><th>Action Taken</th></tr></thead>
            <tbody>
              ${[...poAttainment, ...psoAttainment].map((p) => `<tr>
                <td class="mono"><strong>${esc(p.id)}</strong></td><td>${esc(p.title)}</td><td class="mono" style="font-size:10.5px">${esc(getMappedCosForOutcomeString(p.id, coPoMatrix, coPsoMatrix))}</td>
                <td class="text-center mono">${fmt(p.mappingAvg)}</td><td class="text-center mono">${fmt(p.directAttainment)}</td><td class="text-center mono">${fmt(p.indirectAttainment)}</td>
                <td class="text-center mono"><strong>${fmt(p.overallAttainment)}</strong></td><td class="text-center mono">${fmt(p.target)}</td>
                <td class="text-center mono">${p.gap !== null ? (p.gap >= 0 ? '+' : '') + p.gap.toFixed(2) : '—'}</td>
                <td class="text-center">${p.overallAttainment === null ? 'Unmapped' : p.attained ? 'Attained' : 'Not Attained'}</td>
                <td>${esc(state.poRemarks?.[p.id] || '—')}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>

        <div class="report-section">
          <h3>7. Consolidated Final CO, PO &amp; PSO Attainment Table</h3>
          <p style="margin:0 0 6px;font-size:11.5px;color:#3f3f46">Combines Direct/Indirect/Overall CO Attainment &amp; Status with weighted CO–PO/PSO contributions <code>(Overall CO × M) / 3</code> and bottom summary rows (Mapping Average, Direct, Indirect, Final PO/PSO Attainment, and Target Status).</p>
          ${buildExclusiveCoPoAttainmentTableHtml()}
        </div>

        <div class="report-section">
          <h3>8. Multi-Parameter Attainment Visualization Graphs</h3>
          ${(() => {
            const gCfg = getChartConfig();
            const cards = ['g1', 'g2', 'g3', 'g4']
              .filter((k) => gCfg[k].visible !== false)
              .map((k) => `<div class="template-box"><h4>${esc(gCfg[k].title)}</h4>${renderChartSvgByKey(k)}</div>`);
            if (!cards.length) return '<p style="font-size:12px;color:#52525b">All graphs are hidden in Graph Settings. Click Customize Graphs to enable them.</p>';
            return `<div class="grid-2" style="gap:14px">${cards.join('')}</div>`;
          })()}
        </div>

        <div class="report-section">
          <h3>9. Assessment Evidence Attached &amp; Conclusion</h3>
          <p style="margin:0 0 8px;font-size:12.5px">
            <strong>Attached Evidence:</strong>
            CIE-I QP: <em>${esc(state.evidence?.cie1Qp?.name || 'Not Uploaded')}</em> &nbsp;|&nbsp;
            CIE-II QP: <em>${esc(state.evidence?.cie2Qp?.name || 'Not Uploaded')}</em> &nbsp;|&nbsp;
            CAA Student Allotment: <em>${esc(state.evidence?.caaAllotment?.name || 'Not Uploaded')}</em>
          </p>
          <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;font-size:13px">${esc(conclusionText)}</div>
          ${(() => {
            const sugs = getCoursePoPsoSuggestions().filter((s) => s.status === 'Not met' || s.priority.startsWith('Monitor'));
            if (!sugs.length) return '';
            return `
              <h4 style="margin:12px 0 6px;font-size:13px">AI-Recommended PO &amp; PSO Improvement Suggestions</h4>
              <table>
                <thead><tr><th>Outcome</th><th class="text-center">Overall</th><th class="text-center">Target</th><th>Priority</th><th>Recommended Action</th></tr></thead>
                <tbody>
                  ${sugs.map((sg) => `
                    <tr>
                      <td class="mono"><strong>${esc(sg.code)}</strong></td>
                      <td class="text-center mono">${fmt(sg.overall)}</td>
                      <td class="text-center mono">${fmt(sg.target)}</td>
                      <td>${esc(sg.priority)}</td>
                      <td>${esc(sg.suggestion)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            `;
          })()}
        </div>

        <div class="sig-grid">
          <div class="sig-box">Signature of Faculty / Course Coordinator<br><span style="font-weight:400">${esc(c.facultyName)}</span></div>
          <div class="sig-box">Signature of NBA / OBE Coordinator<br><span style="font-weight:400">${esc(rc.nbaCoordName || '')}</span></div>
          <div class="sig-box">Signature of Head of Department (HOD)<br><span style="font-weight:400">${esc(rc.hodName || '')}</span></div>
        </div>
      </div>
    `;
  }

  function buildSimplifiedReportHtml() {
    const c = state.course;
    const s = state.settings;
    const rc = state.reportConfig || {};
    const pos = getPos();
    const { coPoMatrix, coPsoMatrix = {}, indirect, coSummary } = evalResult;
    const conclusionText = (rc.conclusion && rc.conclusion.trim()) ? rc.conclusion : generateAutoConclusion();
    const gCfg = getChartConfig();
    const compactText = (str, maxLen = 115) => {
      const clean = String(str || '').replace(/\s+/g, ' ').trim();
      return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : (clean || '—');
    };

    return `
      <div class="report-sheet report-simplified" id="nbaReportSheet">
        <div class="simp-page-1">
          <div class="report-header">
            <h2>${esc(c.institution)}</h2>
            <p>${esc(getEffectiveDepartment())} &middot; ${esc(c.program)} &middot; Batch ${esc(c.batch || '—')}</p>
            <p style="font-weight:700;color:#f36f21;margin-top:4px">SIMPLIFIED 2-PAGE CO–PO &amp; PSO ATTAINMENT SUMMARY REPORT</p>
          </div>

          <div class="report-section report-section-tight">
            <h3>1. Course Information &amp; Attainment Rubrics</h3>
            <table>
              <tbody>
                <tr><th>Course</th><td>${esc(c.courseCode)} — ${esc(c.courseTitle)} (${esc(c.credits)} Cr, ${esc(c.courseType)})</td><th>Batch / AY / Sem</th><td>${esc(c.batch || '—')} / ${esc(c.academicYear)} / Sem ${esc(c.semester)}</td></tr>
                <tr><th>Department / Faculty</th><td>${esc(getEffectiveDepartment())} &mdash; ${esc(c.facultyName)}</td><th>Targets &amp; Date</th><td>CO &ge; ${fmt(c.targetCoLevel)} &nbsp;|&nbsp; PO &ge; ${fmt(c.targetPoLevel)} &nbsp;|&nbsp; ${esc(rc.reportDate || '')}</td></tr>
                <tr><th>Rubric Formula</th><td colspan="3">Direct = ${s.cieWeight}% CIE${s.caaModeInDirect === 'separate_direct' ? ` + ${s.caaWeight ?? 0}% CAA` : ' (Exam+CAA)'} + ${s.seeWeight}% SEE &nbsp;|&nbsp; Overall CO = ${s.directWeight}% Direct + ${s.indirectWeight}% Indirect &nbsp;|&nbsp; Pass: CIE/CAA &ge;${s.ciePassThresholdPct}%/${s.caaPassThresholdPct ?? 50}%, SEE &ge;${s.seePassThresholdPct}%</td></tr>
              </tbody>
            </table>
          </div>

          <div class="report-section">
            <h3>2. Course Outcomes, Bloom's &amp; Syllabus–PO/PSO Justification Summary</h3>
            <table>
              <thead><tr><th style="width:48px">CO</th><th style="width:30%">Statement</th><th class="text-center" style="width:45px">Bloom</th><th style="width:110px">Mapped PO/PSO</th><th>Concise Syllabus &amp; CO Justification</th></tr></thead>
              <tbody>
                ${state.cos.map((co) => `<tr>
                  <td class="mono"><strong>${esc(co.id)}</strong></td>
                  <td>${esc(compactText(co.statement, 95))}</td>
                  <td class="text-center mono">${esc(co.bloom)}</td>
                  <td class="mono" style="font-size:9px">${esc(getMappedOutcomesString(co.id, pos, coPoMatrix, coPsoMatrix))}</td>
                  <td>${esc(compactText(co.mappingJustification, 130))}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>

          <div class="report-section">
            <h3>3. CO–PO &amp; CO–PSO Correlation Matrix (Syllabus &amp; CO AI)</h3>
            <table>
              <thead><tr><th>CO</th>${pos.map((po) => `<th class="text-center">${esc(po.id)}</th>`).join('')}${state.psos.map((p) => `<th class="text-center" style="background:#c2410c">${esc(p.id)}</th>`).join('')}</tr></thead>
              <tbody>
                ${state.cos.map((co) => `<tr><td class="mono"><strong>${esc(co.id)}</strong></td>
                  ${pos.map((po) => { const lvl = coPoMatrix[`${co.id}:${po.id}`]?.effectiveLevel || 0; return `<td class="text-center mono">${lvl === 0 ? '-' : `<strong>${lvl}</strong>`}</td>`; }).join('')}
                  ${state.psos.map((pso) => { const lvl = coPsoMatrix[`${co.id}:${pso.id}`]?.effectiveLevel || 0; return `<td class="text-center mono" style="background:#fff7ed">${lvl === 0 ? '-' : `<strong>${lvl}</strong>`}</td>`; }).join('')}
                </tr>`).join('')}
              </tbody>
              <tfoot>
                <tr><td><strong>Avg</strong></td>
                  ${pos.map((po) => { const v = state.cos.map((co) => coPoMatrix[`${co.id}:${po.id}`]?.effectiveLevel || 0).filter((x) => x > 0); return `<td class="text-center mono"><strong>${v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : '-'}</strong></td>`; }).join('')}
                  ${state.psos.map((pso) => { const v = state.cos.map((co) => coPsoMatrix[`${co.id}:${pso.id}`]?.effectiveLevel || 0).filter((x) => x > 0); return `<td class="text-center mono"><strong>${v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : '-'}</strong></td>`; }).join('')}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <div class="simp-page-2">
          <div class="report-section">
            <h3>4. Final CO Attainment Summary (Direct + Indirect Survey)</h3>
            <table>
              <thead><tr><th>CO</th><th class="text-center">CIE Lvl</th><th class="text-center">CAA Lvl</th><th class="text-center">SEE Lvl</th><th class="text-center">Direct</th><th class="text-center">CES Mean</th><th class="text-center">Indirect</th><th class="text-center">Overall CO</th><th class="text-center">Target</th><th class="text-center">Status</th></tr></thead>
              <tbody>
                ${state.cos.map((co) => {
                  const sum = coSummary[co.id]; const idr = indirect[co.id];
                  return `<tr>
                    <td class="mono"><strong>${esc(co.id)}</strong></td>
                    <td class="text-center mono">${fmt(sum.cieLevel)}</td><td class="text-center mono">${fmt(sum.caaLevel)}</td><td class="text-center mono">${fmt(sum.seeLevel)}</td>
                    <td class="text-center mono"><strong>${fmt(sum.directLevel)}</strong></td><td class="text-center mono">${fmt(idr?.meanRating)}</td>
                    <td class="text-center mono">${fmt(sum.indirectLevel)}</td><td class="text-center mono"><strong>${fmt(sum.overallLevel)}</strong></td>
                    <td class="text-center mono">${fmt(sum.target)}</td>
                    <td class="text-center">${sum.attained === null ? '—' : sum.attained ? 'Attained' : 'Gap'}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>

          <div class="report-section">
            <h3>5. Consolidated Final CO, PO &amp; PSO Attainment Table</h3>
            ${buildExclusiveCoPoAttainmentTableHtml()}
          </div>

          <div class="report-section">
            <h3>6. Attainment Overview Charts</h3>
            <div class="grid-2" style="gap:10px">
              ${gCfg.g1.visible !== false ? `<div class="template-box" style="padding:6px"><h4 style="margin:0 0 4px;font-size:11px">${esc(gCfg.g1.title)}</h4>${renderChartSvgByKey('g1')}</div>` : ''}
              ${gCfg.g2.visible !== false ? `<div class="template-box" style="padding:6px"><h4 style="margin:0 0 4px;font-size:11px">${esc(gCfg.g2.title)}</h4>${renderChartSvgByKey('g2')}</div>` : ''}
            </div>
          </div>

          <div class="report-section">
            <h3>7. Conclusion</h3>
            <div style="background:#f8fafc;border:1px solid #111111;border-radius:6px;padding:6px 9px;font-size:10.5px">${esc(conclusionText)}</div>
          </div>

          <div class="sig-grid">
            <div class="sig-box">Signature of Faculty / Course Coordinator<br><span style="font-weight:400">${esc(c.facultyName)}</span></div>
            <div class="sig-box">Signature of NBA / OBE Coordinator<br><span style="font-weight:400">${esc(rc.nbaCoordName || '')}</span></div>
            <div class="sig-box">Signature of Head of Department (HOD)<br><span style="font-weight:400">${esc(rc.hodName || '')}</span></div>
          </div>
        </div>
      </div>
    `;
  }

  function getActiveReportHtml() {
    return reportVariant === 'simplified' ? buildSimplifiedReportHtml() : buildStandardReportHtml();
  }

  function renderReportTab() {
    const panel = document.getElementById('tab-report');
    const rc = state.reportConfig || {};
    panel.innerHTML = `
      <div class="card no-print">
        <div class="card-header">
          <div>
            <h2>Download &amp; Customize NBA Report (DOCX, PDF, Simplified 2-Page &amp; Excel)</h2>
            <p class="card-subtitle">Preview or download either the <strong>Complete NBA Report</strong> or the <strong>Simplified 2-Page Report</strong> in genuine <code>.docx</code>, <code>PDF</code>, <code>.html</code>, or <code>.xlsx</code> (without logo, full table gridlines)</p>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">
            <button class="btn btn-sm ${reportVariant === 'complete' ? 'btn-primary' : 'btn-outline'}" id="btnVarComplete">Complete Report View</button>
            <button class="btn btn-sm ${reportVariant === 'simplified' ? 'btn-primary' : 'btn-outline'}" id="btnVarSimplified">Simplified 2-Page View</button>
            <button class="btn btn-sm btn-outline" id="btnRepEditGraphs">Customize Graphs</button>
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--border)">
          <button class="btn btn-sm btn-primary" id="btnRepDocxFull">Download Complete (.docx)</button>
          <button class="btn btn-sm btn-primary" id="btnRepPdfFull">Download Complete (PDF)</button>
          <button class="btn btn-sm btn-accent" id="btnRepDocxSimp">Download Simplified 2-Page (.docx)</button>
          <button class="btn btn-sm btn-accent" id="btnRepPdfSimp">Download Simplified 2-Page (PDF)</button>
          <button class="btn btn-sm btn-outline" id="btnRepExcelXlsx">Full Excel Workbook (.xlsx)</button>
          <button class="btn btn-sm btn-outline" id="btnRepHtml">Download HTML (.html)</button>
        </div>
        <div class="form-grid" style="margin-bottom:10px">
          <div class="field"><label>Faculty Name (Signature)</label><input data-rep-live="facultyName" value="${esc(state.course.facultyName)}" /></div>
          <div class="field"><label>NBA Coordinator (Signature)</label><input data-rep-cfg="nbaCoordName" value="${esc(rc.nbaCoordName || '')}" /></div>
          <div class="field"><label>Head of Department — HOD (Signature)</label><input data-rep-cfg="hodName" value="${esc(rc.hodName || '')}" /></div>
          <div class="field"><label>Report Date</label><input type="date" data-rep-cfg="reportDate" value="${esc(rc.reportDate || '')}" /></div>
        </div>
        <div class="field">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
            <label>Report Conclusion &amp; Action Plan</label>
            <button class="btn btn-sm btn-outline" id="btnAutoConc">Auto-Generate Conclusion</button>
          </div>
          <textarea id="txtReportConclusion" rows="3" placeholder="Leave blank to use auto-generated conclusion or type custom remarks...">${esc(rc.conclusion || '')}</textarea>
        </div>
      </div>
      <div id="reportSheetHost">${getActiveReportHtml()}</div>
      <div class="card no-print" style="margin-top:16px;border-left:4px solid var(--primary);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div>
          <h3 style="margin:0 0 4px">Ready to Submit Final CO &amp; PO Attainment?</h3>
          <p class="card-subtitle" style="margin:0">Push only the verified overall CO, PO1–PO11, and PSO attainment summary for this batch to the SRIT Program Database (with consent; zero student marks/PII).</p>
        </div>
        <button class="btn btn-primary" id="btnPushFinalAttainmentEnd">&#128228; Push Final CO–PO Attainment to Program Database</button>
      </div>
    `;

    function refreshReportBody() {
      document.getElementById('reportSheetHost').innerHTML = getActiveReportHtml();
      const bFull = document.getElementById('btnVarComplete');
      const bSimp = document.getElementById('btnVarSimplified');
      if (bFull) bFull.className = `btn btn-sm ${reportVariant === 'complete' ? 'btn-primary' : 'btn-outline'}`;
      if (bSimp) bSimp.className = `btn btn-sm ${reportVariant === 'simplified' ? 'btn-primary' : 'btn-outline'}`;
    }

    document.getElementById('btnVarComplete').addEventListener('click', () => { reportVariant = 'complete'; refreshReportBody(); });
    document.getElementById('btnVarSimplified').addEventListener('click', () => { reportVariant = 'simplified'; refreshReportBody(); });

    panel.querySelectorAll('[data-rep-live]').forEach((el) => {
      el.addEventListener('input', (e) => { state.course[e.target.dataset.repLive] = e.target.value; saveState(); refreshReportBody(); });
    });
    panel.querySelectorAll('[data-rep-cfg]').forEach((el) => {
      el.addEventListener('input', (e) => { state.reportConfig = state.reportConfig || {}; state.reportConfig[e.target.dataset.repCfg] = e.target.value; saveState(); refreshReportBody(); });
    });
    document.getElementById('txtReportConclusion').addEventListener('input', (e) => {
      state.reportConfig = state.reportConfig || {};
      state.reportConfig.conclusion = e.target.value;
      saveState();
      refreshReportBody();
    });
    document.getElementById('btnAutoConc').addEventListener('click', () => {
      const text = generateAutoConclusion();
      state.reportConfig = state.reportConfig || {};
      state.reportConfig.conclusion = text;
      document.getElementById('txtReportConclusion').value = text;
      saveState();
      refreshReportBody();
    });

    document.getElementById('btnRepEditGraphs').addEventListener('click', () => {
      openGraphCustomizerModal(() => refreshReportBody());
    });
    document.getElementById('btnRepDocxFull').addEventListener('click', () => exportDocxReport('complete'));
    document.getElementById('btnRepDocxSimp').addEventListener('click', () => exportDocxReport('simplified'));
    document.getElementById('btnRepPdfFull').addEventListener('click', () => {
      reportVariant = 'complete';
      refreshReportBody();
      setTimeout(() => window.print(), 100);
    });
    document.getElementById('btnRepPdfSimp').addEventListener('click', () => {
      reportVariant = 'simplified';
      refreshReportBody();
      setTimeout(() => window.print(), 100);
    });
    document.getElementById('btnRepExcelXlsx').addEventListener('click', exportCompleteXlsxWorkbook);
    document.getElementById('btnRepHtml').addEventListener('click', exportHtmlReport);
    document.getElementById('btnPushFinalAttainmentEnd')?.addEventListener('click', () => {
      if (window.SRIT_PORTAL && typeof window.SRIT_PORTAL.openSubmitCourseModal === 'function') {
        window.SRIT_PORTAL.openSubmitCourseModal();
      } else {
        showToast('Please sign in to push attainment results to the Program Database.');
      }
    });
  }

  // ---------- Full Multi-Sheet Excel / Word / HTML Downloads ----------

  function exportCompleteXlsxWorkbook() {
    recomputeAndSave();
    const pos = getPos();
    const { coPoMatrix, coPsoMatrix = {}, cie, see, indirect, coSummary, poAttainment, psoAttainment } = evalResult;

    const sheetCourse = [
      ['Course Code', state.course.courseCode, 'Course Title', state.course.courseTitle],
      ['Department', getEffectiveDepartment(), 'Program', state.course.program],
      ['Batch', state.course.batch || '', 'Academic Year', state.course.academicYear, 'Semester', state.course.semester],
      ['Faculty', state.course.facultyName, 'HOD', state.reportConfig?.hodName || ''],
      ['Syllabus File', state.course.syllabusFile?.name || 'Custom / Sample Text', 'Syllabus Units', String((window.AI_WK_MAPPER?.parseSyllabusUnits?.(state.course.syllabusText) || []).length)],
      [],
      ['CO', 'Statement', 'Bloom', 'Mapped POs & PSOs', 'Justification (Syllabus & CO)'],
      ...state.cos.map((co) => [co.id, co.statement, co.bloom, getMappedOutcomesString(co.id, pos, coPoMatrix, coPsoMatrix), co.mappingJustification || '']),
    ];

    const sheetMapping = [
      ['CO', ...pos.map((p) => p.id), ...state.psos.map((p) => p.id)],
      ...state.cos.map((co) => [
        co.id,
        ...pos.map((po) => coPoMatrix[`${co.id}:${po.id}`]?.effectiveLevel || 0),
        ...state.psos.map((pso) => coPsoMatrix[`${co.id}:${pso.id}`]?.effectiveLevel || 0),
      ]),
    ];

    const sheetCoAtt = [
      ['CO', ...state.cieTerms.map((t) => `${t.name} %`), ...state.cieTerms.map((t) => `${t.name} Lvl`), 'CIE Lvl', 'CAA Lvl', 'SEE %', 'SEE Lvl', 'Direct CO', 'CES Mean (/5)', 'Indirect Level', 'Overall CO', 'Target', 'Gap', 'Status', 'Remarks'],
      ...state.cos.map((co) => {
        const sum = coSummary[co.id]; const idr = indirect[co.id];
        return [
          co.id,
          ...state.cieTerms.map((t) => cie.termCoStats[t.id]?.[co.id]?.avgPct ?? ''),
          ...state.cieTerms.map((t) => cie.termCoStats[t.id]?.[co.id]?.level ?? ''),
          sum.cieLevel ?? '', sum.caaLevel ?? '', sum.seePct ?? '', sum.seeLevel ?? '', sum.directLevel ?? '',
          idr?.meanRating ?? '', sum.indirectLevel ?? '', sum.overallLevel ?? '',
          sum.target, sum.gap ?? '', sum.attained === null ? '' : sum.attained ? 'Attained' : 'Not Attained', co.remarks || '',
        ];
      }),
    ];

    const sheetPoAtt = [
      ['Outcome', 'Title', 'Mapped COs', 'Avg Mapping', 'Direct', 'Indirect', 'Overall', 'Target', 'Gap', 'Status', 'Remarks'],
      ...[...poAttainment, ...psoAttainment].map((p) => [
        p.id, p.title, getMappedCosForOutcomeString(p.id, coPoMatrix, coPsoMatrix),
        p.mappingAvg ?? '', p.directAttainment ?? '', p.indirectAttainment ?? '',
        p.overallAttainment ?? '', p.target, p.gap ?? '',
        p.overallAttainment === null ? 'Unmapped' : p.attained ? 'Attained' : 'Not Attained',
        state.poRemarks?.[p.id] || '',
      ]),
    ];

    const sheetCoPoFinal = [
      ['CO', 'Direct CO', 'Indirect CO', 'Overall CO', 'CO Status', ...pos.map((p) => p.id), ...state.psos.map((p) => p.id)],
      ...state.cos.map((co) => {
        const sum = coSummary[co.id] || {};
        const coAtt = sum.overallLevel;
        return [
          co.id,
          sum.directLevel ?? '',
          sum.indirectLevel ?? '',
          coAtt ?? '',
          sum.attained === null ? '' : sum.attained ? 'Attained' : 'Gap',
          ...pos.map((po) => {
            const m = coPoMatrix[`${co.id}:${po.id}`]?.effectiveLevel || 0;
            return (m === 0 || coAtt === null || coAtt === undefined) ? '-' : Number(((coAtt * m) / 3).toFixed(2));
          }),
          ...state.psos.map((pso) => {
            const m = coPsoMatrix[`${co.id}:${pso.id}`]?.effectiveLevel || 0;
            return (m === 0 || coAtt === null || coAtt === undefined) ? '-' : Number(((coAtt * m) / 3).toFixed(2));
          }),
        ];
      }),
      ['Mapping Avg (M)', '', '', '', '', ...poAttainment.map((p) => p.mappingAvg ?? '-'), ...psoAttainment.map((p) => p.mappingAvg ?? '-')],
      ['Direct PO / PSO Attainment', '', '', '', '', ...poAttainment.map((p) => p.directAttainment ?? '-'), ...psoAttainment.map((p) => p.directAttainment ?? '-')],
      ['Indirect PO / PSO Attainment', '', '', '', '', ...poAttainment.map((p) => p.indirectAttainment ?? '-'), ...psoAttainment.map((p) => p.indirectAttainment ?? '-')],
      ['Final PO / PSO Attainment', '', '', '', '', ...poAttainment.map((p) => p.overallAttainment ?? '-'), ...psoAttainment.map((p) => p.overallAttainment ?? '-')],
      ['Target Status', '', '', '', '', ...poAttainment.map((p) => p.overallAttainment === null ? 'Unmapped' : p.attained ? 'Attained' : 'Not Attained'), ...psoAttainment.map((p) => p.overallAttainment === null ? 'Unmapped' : p.attained ? 'Attained' : 'Not Attained')],
    ];

    const sheetConclusion = [
      ['Conclusion & Action Plan', (state.reportConfig?.conclusion || '').trim() || generateAutoConclusion()],
      ['CIE-I QP Uploaded', state.evidence?.cie1Qp?.name || 'Not Uploaded'],
      ['CIE-II QP Uploaded', state.evidence?.cie2Qp?.name || 'Not Uploaded'],
      ['CAA Allotment Uploaded', state.evidence?.caaAllotment?.name || 'Not Uploaded'],
      [],
      ['Faculty Signature', state.course.facultyName, 'NBA Coordinator', state.reportConfig?.nbaCoordName || '', 'HOD Signature', state.reportConfig?.hodName || ''],
    ];

    const cieRows = buildCieFormulaRows();
    const cieDvs = buildCieFormulaRows._lastDataValidations || [];
    const seeRows = buildSeeFormulaRows();
    const seeDvs = buildSeeFormulaRows._lastDataValidations || [];

    const blob = XLSX.buildXlsxBlob([
      { name: '1_Course_COs', rows: sheetCourse, headerRowsCount: 1 },
      { name: '2_CO_PO_Mapping', rows: sheetMapping, headerRowsCount: 1 },
      { name: '3_CIE_Formulas', rows: cieRows, headerRowsCount: 3, dataValidations: cieDvs },
      { name: '4_SEE_Formulas', rows: seeRows, headerRowsCount: 3, dataValidations: seeDvs },
      { name: '5_CO_Attainment', rows: sheetCoAtt, headerRowsCount: 1 },
      { name: '6_PO_PSO_Attainment', rows: sheetPoAtt, headerRowsCount: 1 },
      { name: '7_CO_PO_Final_Matrix', rows: sheetCoPoFinal, headerRowsCount: 1 },
      { name: '8_Conclusion_Sign', rows: sheetConclusion, headerRowsCount: 1 },
    ]);

    const code = (state.course.courseCode || 'Course').replace(/[^a-z0-9_-]/gi, '_');
    downloadFile(`${code}_Complete_NBA_Attainment_Workbook.xlsx`, blob);
    showToast('Downloaded complete 8-sheet Excel workbook (.xlsx).');
  }

  function buildStandaloneReportDocument(variant = reportVariant) {
    const body = variant === 'simplified' ? buildSimplifiedReportHtml() : buildStandardReportHtml();
    return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>SRIT NBA CO-PO Attainment Report - ${esc(state.course.courseCode)}</title>
      <style>
        @page { size: A4 portrait; margin: 10mm; }
        body { font-family: Calibri, 'Segoe UI', Arial, sans-serif; color: #111111; margin: 18px; font-size: 11px; background: #ffffff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .report-header { text-align: center; border-bottom: 3px solid #f36f21; padding-bottom: 6px; margin-bottom: 10px; }
        .report-header h2 { margin: 0; font-size: 17px; color: #111111; }
        .report-header p { margin: 3px 0 0; font-size: 12px; color: #52525b; }
        .report-section { margin-bottom: 12px; }
        .report-section-tight { margin-bottom: 6px !important; }
        .report-section h3 { background: #fff7ed; border-left: 4px solid #f36f21; color: #111111; padding: 4px 8px; font-size: 13px; margin: 0 0 6px; break-after: avoid; page-break-after: avoid; }
        table { width: 100%; border-collapse: collapse; font-size: 10.5px; margin-bottom: 6px; border: 1.5px solid #111111; }
        th, td { border: 1px solid #111111; padding: 4px 6px; }
        tr { break-inside: avoid; page-break-inside: avoid; }
        th { background: #111111; color: #ffffff; font-weight: 700; text-align: left; }
        .report-simplified table { font-size: 9.5px; }
        .report-simplified th, .report-simplified td { padding: 3px 5px; }
        .report-simplified .report-section { margin-bottom: 6px; }
        .report-simplified .template-box svg { max-height: 120px; width: auto; max-width: 100%; display: block; margin: 0 auto; }
        .report-simplified .chart-legend { font-size: 9px; gap: 6px; margin-top: 3px; }
        .simp-page-2 { page-break-before: always; break-before: page; }
        .text-center { text-align: center; }
        .mono { font-family: Consolas, monospace; }
        .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .template-box { border: 1px solid #111111; border-top: 3px solid #111111; border-radius: 6px; padding: 8px; }
        .template-box h4 { margin: 0 0 5px; font-size: 11.5px; color: #111111; }
        .chart-legend { display: flex; flex-wrap: wrap; gap: 10px; font-size: 10px; margin-top: 5px; }
        .legend-item { display: inline-flex; align-items: center; gap: 4px; }
        .legend-swatch { display: inline-block; width: 10px; height: 10px; }
        .sig-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; margin-top: 28px; break-inside: avoid; page-break-inside: avoid; }
        .sig-box { border-top: 2px solid #111111; padding-top: 6px; text-align: center; font-weight: 700; font-size: 11px; color: #111111; }
      </style></head><body>${body}</body></html>`;
  }

  function exportDocxReport(variant = reportVariant) {
    recomputeAndSave();
    const c = state.course;
    const s = state.settings;
    const rc = state.reportConfig || {};
    const pos = getPos();
    const { coPoMatrix, coPsoMatrix = {}, cie, see, indirect, coSummary, poAttainment, psoAttainment } = evalResult;
    const allOutcomes = [...poAttainment, ...psoAttainment];
    const conclusionText = (rc.conclusion && rc.conclusion.trim()) ? rc.conclusion : generateAutoConclusion();
    const compact = variant === 'simplified';
    const compactText = (str, maxLen = 115) => {
      const clean = String(str || '').replace(/\s+/g, ' ').trim();
      return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : (clean || '—');
    };

    const rubricSection = {
      heading: '1. Course Information & Attainment Rubrics',
      tightAfter: true,
      table: {
        rows: [
          [{ text: 'Course Code & Title', bold: true, bg: '111111', color: 'FFFFFF' }, `${c.courseCode} — ${c.courseTitle}`, { text: 'Batch / AY / Sem', bold: true, bg: '111111', color: 'FFFFFF' }, `${c.batch || '—'} / ${c.academicYear} / Sem ${c.semester}`],
          [{ text: 'Department & Faculty', bold: true, bg: '111111', color: 'FFFFFF' }, `${getEffectiveDepartment()} — ${c.facultyName}`, { text: 'Credits / Type', bold: true, bg: '111111', color: 'FFFFFF' }, `${c.credits} (${c.courseType})`],
          [{ text: 'Weightage Formula', bold: true, bg: '111111', color: 'FFFFFF' }, `Direct = ${s.cieWeight}% CIE${s.caaModeInDirect === 'separate_direct' ? ` + ${s.caaWeight ?? 0}% CAA` : ' (Exam+CAA)'} + ${s.seeWeight}% SEE | Overall = ${s.directWeight}% Direct + ${s.indirectWeight}% Indirect`, { text: 'Targets & Date', bold: true, bg: '111111', color: 'FFFFFF' }, `CO: ${fmt(c.targetCoLevel)} | PO: ${fmt(c.targetPoLevel)} | Date: ${rc.reportDate || ''}`],
          [{ text: 'CIE, CAA & SEE Cutoffs', bold: true, bg: '111111', color: 'FFFFFF' }, { text: `CIE Pass >=${s.ciePassThresholdPct}% (L1>=${s.cieLevel1MinPct}%, L2>=${s.cieLevel2MinPct}%, L3>=${s.cieLevel3MinPct}%) | CAA Pass >=${s.caaPassThresholdPct ?? 50}% (L1>=${s.caaLevel1MinPct ?? 45}%, L2>=${s.caaLevel2MinPct ?? 55}%, L3>=${s.caaLevel3MinPct ?? 65}%) | SEE Pass >=${s.seePassThresholdPct}% (L1>=${s.seeLevel1MinPct}%, L2>=${s.seeLevel2MinPct}%, L3>=${s.seeLevel3MinPct}%)`, colSpan: 3 }],
        ],
      },
    };

    const coSection = {
      heading: compact ? '2. Course Outcomes, Bloom’s & Syllabus–PO/PSO Summary' : '2. Course Outcomes (COs), Bloom’s Levels & Syllabus–PO/PSO Justification',
      spaceBefore: 40,
      table: {
        headers: compact
          ? ['CO', 'Statement', { text: 'Bloom', align: 'center' }, 'Mapped PO/PSO', 'Concise Justification']
          : ['CO', 'Course Outcome Statement', { text: 'Bloom', align: 'center' }, 'Mapped POs & PSOs', 'Justification (Syllabus & CO Statement)'],
        rows: state.cos.map((co) => [
          { text: co.id, bold: true },
          compact ? compactText(co.statement, 85) : co.statement,
          { text: co.bloom, align: 'center' },
          getMappedOutcomesString(co.id, pos, coPoMatrix, coPsoMatrix),
          compact ? compactText(co.mappingJustification, 115) : (co.mappingJustification || '—'),
        ]),
      },
    };

    const corrSection = {
      heading: '3. CO–PO & CO–PSO Correlation Matrix (Derived from Syllabus & COs)',
      table: {
        headers: ['CO', ...pos.map((p) => ({ text: p.id, align: 'center' })), ...state.psos.map((p) => ({ text: p.id, align: 'center', bg: 'C2410C' }))],
        rows: state.cos.map((co) => [
          { text: co.id, bold: true },
          ...pos.map((po) => { const lvl = coPoMatrix[`${co.id}:${po.id}`]?.effectiveLevel || 0; return { text: lvl === 0 ? '-' : String(lvl), align: 'center', bold: lvl > 0 }; }),
          ...state.psos.map((pso) => { const lvl = coPsoMatrix[`${co.id}:${pso.id}`]?.effectiveLevel || 0; return { text: lvl === 0 ? '-' : String(lvl), align: 'center', bold: lvl > 0, bg: 'FFF7ED' }; }),
        ]),
        footers: [[
          'Avg',
          ...pos.map((po) => { const v = state.cos.map((co) => coPoMatrix[`${co.id}:${po.id}`]?.effectiveLevel || 0).filter((x) => x > 0); return { text: v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : '-', align: 'center' }; }),
          ...state.psos.map((pso) => { const v = state.cos.map((co) => coPsoMatrix[`${co.id}:${pso.id}`]?.effectiveLevel || 0).filter((x) => x > 0); return { text: v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) : '-', align: 'center' }; }),
        ]],
      },
    };

    const coSummarySection = {
      heading: compact ? '4. Final CO Attainment Summary (Direct + Indirect)' : '5. Final CO Attainment Summary (Direct + Indirect Survey)',
      pageBreakBefore: compact,
      table: {
        headers: ['CO', { text: 'CIE Lvl', align: 'center' }, { text: 'CAA Lvl', align: 'center' }, { text: 'SEE Lvl', align: 'center' }, { text: 'Direct CO', align: 'center' }, { text: 'CES Mean', align: 'center' }, { text: 'Indirect', align: 'center' }, { text: 'Overall CO', align: 'center' }, { text: 'Target', align: 'center' }, { text: 'Status', align: 'center' }],
        rows: state.cos.map((co) => {
          const sum = coSummary[co.id]; const idr = indirect[co.id];
          return [
            { text: co.id, bold: true },
            { text: fmt(sum.cieLevel), align: 'center' }, { text: fmt(sum.caaLevel), align: 'center' }, { text: fmt(sum.seeLevel), align: 'center' },
            { text: fmt(sum.directLevel), align: 'center', bold: true }, { text: fmt(idr?.meanRating), align: 'center' },
            { text: fmt(sum.indirectLevel), align: 'center' }, { text: fmt(sum.overallLevel), align: 'center', bold: true },
            { text: fmt(sum.target), align: 'center' }, { text: sum.attained === null ? '—' : sum.attained ? 'Attained' : 'Gap', align: 'center' },
          ];
        }),
      },
    };

    const exclusiveSection = {
      heading: compact ? '5. Consolidated Final CO, PO & PSO Attainment Table' : '7. Consolidated Final CO, PO & PSO Attainment Table',
      table: {
        headers: ['CO', { text: 'Dir CO', align: 'center' }, { text: 'Ind CO', align: 'center' }, { text: 'Overall CO', align: 'center' }, { text: 'Status', align: 'center' }, ...pos.map((p) => ({ text: p.id, align: 'center' })), ...state.psos.map((p) => ({ text: p.id, align: 'center', bg: 'C2410C' }))],
        rows: state.cos.map((co) => {
          const sum = coSummary[co.id] || {};
          const coAtt = sum.overallLevel;
          return [
            { text: co.id, bold: true },
            { text: fmt(sum.directLevel), align: 'center' },
            { text: fmt(sum.indirectLevel), align: 'center' },
            { text: fmt(coAtt), align: 'center', bold: true },
            { text: sum.attained === null ? '—' : sum.attained ? 'Attained' : 'Gap', align: 'center' },
            ...pos.map((po) => {
              const m = coPoMatrix[`${co.id}:${po.id}`]?.effectiveLevel || 0;
              return m === 0 ? { text: '-', align: 'center' } : { text: `${coAtt !== null && coAtt !== undefined ? ((coAtt * m) / 3).toFixed(2) : '—'}\n(M=${m})`, align: 'center' };
            }),
            ...state.psos.map((pso) => {
              const m = coPsoMatrix[`${co.id}:${pso.id}`]?.effectiveLevel || 0;
              return m === 0 ? { text: '-', align: 'center', bg: 'FFF7ED' } : { text: `${coAtt !== null && coAtt !== undefined ? ((coAtt * m) / 3).toFixed(2) : '—'}\n(M=${m})`, align: 'center', bg: 'FFF7ED' };
            }),
          ];
        }),
        footers: [
          ['Mapping Avg (M)', '', '', '', '', ...allOutcomes.map((p) => ({ text: fmt(p.mappingAvg), align: 'center' }))],
          ['Direct Attainment', '', '', '', '', ...allOutcomes.map((p) => ({ text: fmt(p.directAttainment), align: 'center' }))],
          ['Indirect Attainment', '', '', '', '', ...allOutcomes.map((p) => ({ text: fmt(p.indirectAttainment), align: 'center' }))],
          [{ text: 'Final PO / PSO Attainment', bg: 'FFEDD5' }, { text: '', bg: 'FFEDD5' }, { text: '', bg: 'FFEDD5' }, { text: '', bg: 'FFEDD5' }, { text: '', bg: 'FFEDD5' }, ...allOutcomes.map((p) => ({ text: fmt(p.overallAttainment), align: 'center', bold: true, bg: 'FFEDD5' }))],
          [`Status (Target ${fmt(c.targetPoLevel)})`, '', '', '', '', ...allOutcomes.map((p) => ({ text: p.overallAttainment === null ? '—' : p.attained ? 'Attained' : 'Gap', align: 'center' }))],
        ],
      },
    };

    const termSection = {
      heading: `4. CIE Term-wise (${state.cieTerms.map((t) => t.name).join(', ')}) & SEE CO Attainment`,
      table: {
        headers: ['CO', ...state.cieTerms.flatMap((t) => [{ text: `${t.name} %`, align: 'center' }, { text: `${t.name} Lvl`, align: 'center' }]), { text: 'CIE Comb %', align: 'center' }, { text: 'CIE Lvl', align: 'center' }, { text: 'SEE %', align: 'center' }, { text: 'SEE Lvl', align: 'center' }],
        rows: state.cos.map((co) => {
          const cObj = cie.byCo[co.id]; const se = see.byCo[co.id];
          return [
            { text: co.id, bold: true },
            ...state.cieTerms.flatMap((t) => { const ts = cie.termCoStats[t.id]?.[co.id]; return [{ text: ts?.avgPct !== null && ts?.avgPct !== undefined ? `${ts.avgPct.toFixed(1)}%` : '—', align: 'center' }, { text: ts?.level ?? '—', align: 'center' }]; }),
            { text: cObj?.pctAchieving !== null && cObj?.pctAchieving !== undefined ? `${cObj.pctAchieving.toFixed(1)}%` : '—', align: 'center' },
            { text: cObj?.level ?? '—', align: 'center', bold: true },
            { text: se?.pctAchieving !== null && se?.pctAchieving !== undefined ? `${se.pctAchieving.toFixed(1)}%` : '—', align: 'center' },
            { text: se?.level ?? '—', align: 'center', bold: true },
          ];
        }),
      },
    };

    const poSummarySection = {
      heading: '6. Final PO & PSO Attainment Summary',
      table: {
        headers: ['Outcome', 'Description', 'Mapped COs', { text: 'Avg Corr.', align: 'center' }, { text: 'Direct', align: 'center' }, { text: 'Indirect', align: 'center' }, { text: 'Overall', align: 'center' }, { text: 'Target', align: 'center' }, { text: 'Gap', align: 'center' }, { text: 'Status', align: 'center' }],
        rows: allOutcomes.map((p) => [
          { text: p.id, bold: true },
          p.title,
          getMappedCosForOutcomeString(p.id, coPoMatrix, coPsoMatrix),
          { text: fmt(p.mappingAvg), align: 'center' }, { text: fmt(p.directAttainment), align: 'center' }, { text: fmt(p.indirectAttainment), align: 'center' },
          { text: fmt(p.overallAttainment), align: 'center', bold: true }, { text: fmt(p.target), align: 'center' },
          { text: p.gap !== null ? `${p.gap >= 0 ? '+' : ''}${p.gap.toFixed(2)}` : '—', align: 'center' },
          { text: p.overallAttainment === null ? 'Unmapped' : p.attained ? 'Attained' : 'Not Attained', align: 'center' },
        ]),
      },
    };

    const conclusionSection = {
      heading: compact ? '6. Conclusion & Action Plan' : '8. Assessment Evidence Attached & Conclusion',
      paragraphs: compact ? [] : [
        `Attached Evidence — CIE-I QP: ${state.evidence?.cie1Qp?.name || 'Not Uploaded'} | CIE-II QP: ${state.evidence?.cie2Qp?.name || 'Not Uploaded'} | CAA Student Allotment: ${state.evidence?.caaAllotment?.name || 'Not Uploaded'}`,
      ],
      boxText: conclusionText,
    };

    const sections = compact
      ? [rubricSection, coSection, corrSection, coSummarySection, exclusiveSection, conclusionSection]
      : [rubricSection, coSection, corrSection, termSection, coSummarySection, poSummarySection, exclusiveSection, conclusionSection];

    const blob = XLSX.buildDocxBlob({
      title: c.institution,
      subtitle: `${getEffectiveDepartment()} · ${c.program} · Batch ${c.batch || '—'}`,
      tagline: compact
        ? 'SIMPLIFIED 2-PAGE CO–PO & PSO ATTAINMENT SUMMARY REPORT'
        : 'COURSE OUTCOMES (CO) & PROGRAM OUTCOMES (PO) ATTAINMENT REPORT (STANDARD NBA FORMAT)',
      compact,
      sections,
      signatures: [
        `Signature of Faculty / Course Coordinator\n${c.facultyName || ''}`,
        `Signature of NBA / OBE Coordinator\n${rc.nbaCoordName || ''}`,
        `Signature of Head of Department (HOD)\n${rc.hodName || ''}`,
      ],
    });

    const code = (c.courseCode || 'Course').replace(/[^a-z0-9_-]/gi, '_');
    const suffix = compact ? 'Simplified_2Page_Report.docx' : 'Complete_NBA_Report.docx';
    downloadFile(`${code}_${suffix}`, blob);
    showToast(`Downloaded Word file (${code}_${suffix}).`);
  }

  function exportHtmlReport() {
    recomputeAndSave();
    const code = (state.course.courseCode || 'Course').replace(/[^a-z0-9_-]/gi, '_');
    downloadFile(`${code}_NBA_Attainment_Report.html`, buildStandaloneReportDocument(reportVariant), 'text/html;charset=utf-8');
    showToast('Downloaded standalone HTML report.');
  }

  // ---------- Global Wiring ----------

  function init() {
    document.querySelectorAll('.tab-btn').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
    document.getElementById('btnCloseModal').addEventListener('click', closeModal);
    document.getElementById('modalBackdrop').addEventListener('click', (e) => { if (e.target.id === 'modalBackdrop') closeModal(); });

    document.getElementById('btnLoadSample').addEventListener('click', () => {
      state = createSampleState();
      recomputeAndSave();
      renderActiveTab();
      showToast('Loaded Power Systems-II (23EEE503) sample dataset.');
    });

    document.getElementById('btnResetBlank').addEventListener('click', () => {
      state = createEmptyState();
      recomputeAndSave();
      renderActiveTab();
      showToast('Reset to blank course template.');
    });

    document.getElementById('btnExportJson').addEventListener('click', () => {
      const filename = `${(state.course.courseCode || 'course').replace(/[^a-z0-9_-]/gi, '_')}_copo_project.json`;
      downloadFile(filename, JSON.stringify(state, null, 2), 'application/json;charset=utf-8');
      showToast('Project saved as JSON.');
    });

    document.getElementById('inputImportJson').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (!parsed || !Array.isArray(parsed.cos) || !parsed.settings || !parsed.course) throw new Error('Invalid');
          state = normalizeState(parsed);
          recomputeAndSave();
          renderActiveTab();
          showToast('Project loaded from JSON.');
        } catch {
          showToast('Invalid JSON file format.');
        }
        e.target.value = '';
      };
      reader.readAsText(file);
    });

    document.getElementById('btnExportExcel').addEventListener('click', exportCompleteXlsxWorkbook);
    document.getElementById('btnPrintReport').addEventListener('click', () => {
      switchTab('report');
      setTimeout(() => window.print(), 120);
    });

    window.COPO_STUDIO_API = {
      getState: () => JSON.parse(JSON.stringify(state)),
      getEvalResult: () => JSON.parse(JSON.stringify(evalResult)),
      getCleanSubmissionData: () => {
        recomputeAndSave();
        const c = state.course || {};
        const s = state.settings || {};
        const pos = getPos();
        const psos = state.psos || [];
        const coResults = (state.cos || []).map((co) => {
          const r = evalResult.coSummary[co.id] || {};
          return {
            co_code: co.id,
            statement: co.statement || '',
            bloom: co.bloom || '',
            cie_level: r.cieLevel ?? null,
            see_level: r.seeLevel ?? null,
            direct_level: r.directLevel ?? null,
            indirect_level: r.indirectLevel ?? null,
            overall_level: r.overallLevel ?? null,
            target: r.target ?? Number(c.targetCoLevel || 2),
            gap: r.gap !== null && r.gap !== undefined ? Number(((r.target ?? 2) - r.overallLevel).toFixed(2)) : null,
            attained: r.attained ?? null,
          };
        });
        const poPsoResults = [
          ...(evalResult.poAttainment || []).map((p) => ({
            outcome_code: p.id,
            outcome_type: 'PO',
            mapping_avg: p.mappingAvg ?? null,
            direct_val: p.directAttainment ?? null,
            indirect_val: p.indirectAttainment ?? null,
            overall_val: p.overallAttainment ?? null,
          })),
          ...(evalResult.psoAttainment || []).map((p) => ({
            outcome_code: p.id,
            outcome_type: 'PSO',
            mapping_avg: p.mappingAvg ?? null,
            direct_val: p.directAttainment ?? null,
            indirect_val: p.indirectAttainment ?? null,
            overall_val: p.overallAttainment ?? null,
          })),
        ];
        const mappingMatrix = {};
        (state.cos || []).forEach((co) => {
          mappingMatrix[co.id] = {};
          pos.forEach((po) => {
            mappingMatrix[co.id][po.id] = evalResult.coPoMatrix[`${co.id}:${po.id}`]?.effectiveLevel || 0;
          });
          psos.forEach((pso) => {
            mappingMatrix[co.id][pso.id] = evalResult.coPsoMatrix[`${co.id}:${pso.id}`]?.effectiveLevel || 0;
          });
        });
        return {
          courseCode: c.courseCode || '',
          courseTitle: c.courseTitle || '',
          semester: c.semester || '',
          credits: Number(c.credits || 3),
          batchLabel: c.batch || '',
          department: getEffectiveDepartment(),
          coResults,
          poPsoResults,
          settingsSnapshot: {
            cieWeight: s.cieWeight,
            caaWeight: s.caaWeight,
            seeWeight: s.seeWeight,
            directWeight: s.directWeight,
            indirectWeight: s.indirectWeight,
            ciePassThresholdPct: s.ciePassThresholdPct,
            seePassThresholdPct: s.seePassThresholdPct,
            cieLevel3MinPct: s.cieLevel3MinPct,
            cieLevel2MinPct: s.cieLevel2MinPct,
            cieLevel1MinPct: s.cieLevel1MinPct,
            seeLevel3MinPct: s.seeLevel3MinPct,
            seeLevel2MinPct: s.seeLevel2MinPct,
            seeLevel1MinPct: s.seeLevel1MinPct,
            targetCoLevel: c.targetCoLevel,
            targetPoLevel: c.targetPoLevel,
            mappingMatrix,
          },
        };
      },
      openTab: (tabId) => switchTab(tabId),
      refreshActiveTab: () => renderActiveTab(),
    };

    renderKpiStrip();
    renderActiveTab();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
