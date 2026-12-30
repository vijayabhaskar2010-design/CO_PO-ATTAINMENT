/**
 * SRIT NBA 2024 UG Tier-I Program Roll-up & Criterion 8 Formula Engine
 * Pure deterministic calculation engine shared by UI, Live-Formula XLSX Export, and Formula Verification Tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PROGRAM_ENGINE = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const FORMULA_VERSION = 'NBA-2024-UG-T1-v1';

  function round2(val) {
    if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return null;
    return Math.round((Number(val) + Number.EPSILON) * 100) / 100;
  }

  function pctToCoLevel(pct, settings = {}) {
    if (pct === null || pct === undefined || Number.isNaN(Number(pct))) return null;
    const p = Number(pct);
    const l3 = Number(settings.co_level3_min_pct ?? settings.coLevel3MinPct ?? 70);
    const l2 = Number(settings.co_level2_min_pct ?? settings.coLevel2MinPct ?? 60);
    const l1 = Number(settings.co_level1_min_pct ?? settings.coLevel1MinPct ?? 50);
    if (p >= l3) return 3;
    if (p >= l2) return 2;
    if (p >= l1) return 1;
    return 0;
  }

  function computeCoDirect(cieLevel, seeLevel, wCie = 0.3, wSee = 0.7) {
    if (cieLevel === null || cieLevel === undefined) return seeLevel !== null && seeLevel !== undefined ? round2(seeLevel) : null;
    if (seeLevel === null || seeLevel === undefined) return round2(cieLevel);
    return round2(Number(wCie) * Number(cieLevel) + Number(wSee) * Number(seeLevel));
  }

  function computeCoOverall(coDirect, coIndirect, wDirect = 0.8, wIndirect = 0.2) {
    if (coDirect === null || coDirect === undefined) return coIndirect !== null && coIndirect !== undefined ? round2(coIndirect) : null;
    if (coIndirect === null || coIndirect === undefined) return round2(coDirect);
    return round2(Number(wDirect) * Number(coDirect) + Number(wIndirect) * Number(coIndirect));
  }

  /**
   * Course PO_j = sum_i(CO_i * M_ij) / sum_i(M_ij) over COs with M_ij > 0
   */
  function computeCourseOutcomeFromCos(coValuesByCoId, mappingWeightsByCoId) {
    let weightedSum = 0;
    let weightSum = 0;
    const contributions = [];
    Object.keys(mappingWeightsByCoId || {}).forEach((coId) => {
      const m = Number(mappingWeightsByCoId[coId] || 0);
      const coVal = coValuesByCoId[coId];
      if (m > 0 && coVal !== null && coVal !== undefined && !Number.isNaN(Number(coVal))) {
        weightedSum += Number(coVal) * m;
        weightSum += m;
        contributions.push({ coId, coVal: Number(coVal), mapping: m, product: round2(Number(coVal) * m) });
      }
    });
    if (weightSum <= 0) return { value: null, weightSum: 0, weightedSum: 0, contributions };
    return {
      value: round2(weightedSum / weightSum),
      weightSum,
      weightedSum: round2(weightedSum),
      contributions,
    };
  }

  function normalizeOutcomeColumns(program, customCols = []) {
    const basePOs = Array.from({ length: 11 }, (_, i) => `PO${i + 1}`);
    const psos = (program?.psos && Array.isArray(program.psos) && program.psos.length)
      ? program.psos.map((p) => p.id)
      : ['PSO1', 'PSO2'];
    const extras = (customCols || []).map((c) => c.id).filter((id) => !basePOs.includes(id) && !psos.includes(id));
    return [...basePOs, ...psos, ...extras];
  }

  function indexOverrides(overrides = []) {
    const map = {};
    (overrides || []).forEach((ov) => {
      map[`${ov.table_name}:${ov.cell_key}`] = ov;
    });
    return map;
  }

  function indexNotes(notes = []) {
    const map = {};
    (notes || []).forEach((n) => {
      map[`${n.table_name}:${n.cell_key}`] = n.note;
    });
    return map;
  }

  /**
   * Builds complete Criterion 3 Tables 3.8.1, 3.8.2, 3.8.3 from active submissions, surveys, settings, overrides, and custom rows/cols.
   */
  function computeProgramRollup({ program, settings = {}, submissions = [], surveys = [], overrides = [], notes = [], customRows = [], customCols = [] }) {
    const cols = normalizeOutcomeColumns(program, customCols);
    const ovMap = indexOverrides(overrides);
    const noteMap = indexNotes(notes);

    const avgMode = settings.averaging_mode || settings.averagingMode || 'simple';
    const aWeight = Number(settings.direct_weight ?? settings.directWeight ?? 0.8);
    const bWeight = Number(settings.indirect_weight ?? settings.indirectWeight ?? 0.2);
    const poTarget = Number(settings.po_target ?? settings.poTarget ?? 2.0);

    // 1. Table 3.8.1 Direct Attainment (Course rows + Custom rows)
    const courseRows = [];
    const sortedSubs = [...(submissions || [])].sort((a, b) => {
      const semCmp = String(a.semester || '').localeCompare(String(b.semester || ''));
      return semCmp !== 0 ? semCmp : String(a.course_code || '').localeCompare(String(b.course_code || ''));
    });

    for (const sub of sortedSubs) {
      const rowKey = sub.course_id || sub.id;
      const outcomeLookup = {};
      (sub.po_pso_results || []).forEach((r) => {
        outcomeLookup[r.outcome_code] = r;
      });

      const cells = {};
      for (const col of cols) {
        const res = outcomeLookup[col];
        const rawVal = res && res.overall_val !== null && res.overall_val !== undefined ? round2(res.overall_val) : null;
        const ov = ovMap[`3.8.1:${rowKey}:${col}`];
        const effVal = ov ? (ov.new_val === '' || ov.new_val === null ? null : round2(ov.new_val)) : rawVal;
        cells[col] = {
          rowKey,
          col,
          rawVal,
          effectiveVal: effVal,
          overridden: !!ov,
          overrideReason: ov ? ov.reason : '',
          note: noteMap[`3.8.1:${rowKey}:${col}`] || '',
          submissionId: sub.id,
        };
      }

      courseRows.push({
        rowKey,
        isCustom: false,
        semester: sub.semester || '—',
        courseCode: sub.course_code,
        courseTitle: sub.course_title,
        credits: Number(sub.credits || 3),
        facultyName: sub.faculty_name || '',
        version: sub.version || 1,
        submission: sub,
        cells,
      });
    }

    (customRows || []).filter((r) => (r.table_name || '3.8.1') === '3.8.1').forEach((cr) => {
      const rowKey = cr.id;
      const cells = {};
      for (const col of cols) {
        const ov = ovMap[`3.8.1:${rowKey}:${col}`];
        const baseVal = cr.values && cr.values[col] !== undefined && cr.values[col] !== '' ? round2(cr.values[col]) : null;
        const effVal = ov ? (ov.new_val === '' || ov.new_val === null ? null : round2(ov.new_val)) : baseVal;
        cells[col] = {
          rowKey,
          col,
          rawVal: baseVal,
          effectiveVal: effVal,
          overridden: !!ov,
          overrideReason: ov ? ov.reason : '',
          note: noteMap[`3.8.1:${rowKey}:${col}`] || '',
          submissionId: null,
        };
      }
      courseRows.push({
        rowKey,
        isCustom: true,
        semester: cr.semester || 'Extra',
        courseCode: cr.code || 'CUSTOM',
        courseTitle: cr.title || 'Custom Course Row',
        credits: Number(cr.credits || 3),
        facultyName: 'Manual',
        version: 1,
        submission: null,
        cells,
      });
    });

    // Compute Direct Attainment Summary Row (ignoring blank cells, never treating blank as 0)
    const directSummary = {};
    const directBreakdown = {};
    for (const col of cols) {
      let sum = 0;
      let count = 0;
      let weightedSum = 0;
      let creditSum = 0;
      const contributors = [];

      for (const row of courseRows) {
        const val = row.cells[col]?.effectiveVal;
        if (val !== null && val !== undefined && !Number.isNaN(val)) {
          sum += val;
          count += 1;
          weightedSum += val * row.credits;
          creditSum += row.credits;
          contributors.push({
            courseCode: row.courseCode,
            courseTitle: row.courseTitle,
            semester: row.semester,
            credits: row.credits,
            value: val,
            overridden: row.cells[col].overridden,
            submission: row.submission,
          });
        }
      }

      let computedDirect = null;
      if (avgMode === 'credit_weighted' && creditSum > 0) {
        computedDirect = round2(weightedSum / creditSum);
      } else if (count > 0) {
        computedDirect = round2(sum / count);
      }

      const ovSum = ovMap[`3.8.1:direct_row:${col}`];
      const effDirect = ovSum ? (ovSum.new_val === '' || ovSum.new_val === null ? null : round2(ovSum.new_val)) : computedDirect;
      directSummary[col] = {
        rawVal: computedDirect,
        effectiveVal: effDirect,
        overridden: !!ovSum,
        overrideReason: ovSum ? ovSum.reason : '',
        note: noteMap[`3.8.1:direct_row:${col}`] || '',
        nCourses: count,
        creditSum: round2(creditSum),
      };
      directBreakdown[col] = contributors;
    }

    // 2. Table 3.8.2 Indirect Attainment (Surveys)
    const surveyRows = (surveys || []).map((sv) => {
      const rowKey = sv.id;
      const scaleMax = Number(sv.scale_max || 3);
      const cells = {};
      for (const col of cols) {
        const rawScore = sv.scores && sv.scores[col] !== undefined && sv.scores[col] !== '' && sv.scores[col] !== null
          ? round2(scaleMax === 5 ? (Number(sv.scores[col]) / 5) * 3 : Number(sv.scores[col]))
          : null;
        const ov = ovMap[`3.8.2:${rowKey}:${col}`];
        const effVal = ov ? (ov.new_val === '' || ov.new_val === null ? null : round2(ov.new_val)) : rawScore;
        cells[col] = {
          rowKey,
          col,
          rawVal: rawScore,
          effectiveVal: effVal,
          overridden: !!ov,
          overrideReason: ov ? ov.reason : '',
          note: noteMap[`3.8.2:${rowKey}:${col}`] || '',
        };
      }
      return {
        rowKey,
        id: sv.id,
        name: sv.name,
        surveyType: sv.survey_type,
        respondents: Number(sv.respondents || 0),
        scaleMax,
        cells,
      };
    });

    const indirectSummary = {};
    for (const col of cols) {
      let sum = 0;
      let count = 0;
      for (const sr of surveyRows) {
        const val = sr.cells[col]?.effectiveVal;
        if (val !== null && val !== undefined && !Number.isNaN(val)) {
          sum += val;
          count += 1;
        }
      }
      const computedIndirect = count > 0 ? round2(sum / count) : null;
      const ovInd = ovMap[`3.8.2:indirect_row:${col}`];
      const effIndirect = ovInd ? (ovInd.new_val === '' || ovInd.new_val === null ? null : round2(ovInd.new_val)) : computedIndirect;
      indirectSummary[col] = {
        rawVal: computedIndirect,
        effectiveVal: effIndirect,
        overridden: !!ovInd,
        overrideReason: ovInd ? ovInd.reason : '',
        note: noteMap[`3.8.2:indirect_row:${col}`] || '',
        nSurveys: count,
      };
    }

    // 3. Table 3.8.3 Overall Attainment, Target, Gap = Target - Overall, Status
    const overallTable = {};
    const flaggedOutcomes = [];
    for (const col of cols) {
      const d = directSummary[col].effectiveVal;
      const ind = indirectSummary[col].effectiveVal;
      let computedOverall = null;
      if (d !== null && ind !== null) {
        computedOverall = round2(aWeight * d + bWeight * ind);
      } else if (d !== null) {
        computedOverall = round2(d);
      } else if (ind !== null) {
        computedOverall = round2(ind);
      }

      const ovOverall = ovMap[`3.8.3:overall_row:${col}`];
      const effOverall = ovOverall ? (ovOverall.new_val === '' || ovOverall.new_val === null ? null : round2(ovOverall.new_val)) : computedOverall;

      const ovTarget = ovMap[`3.8.3:target_row:${col}`];
      const effTarget = ovTarget && ovTarget.new_val !== '' && ovTarget.new_val !== null ? round2(ovTarget.new_val) : round2(poTarget);

      const gap = effOverall !== null && effTarget !== null ? round2(effTarget - effOverall) : null;
      const status = effOverall === null ? 'Unmapped' : (gap > 0 ? 'Not met' : 'Met');

      if (gap !== null && gap > 0) {
        flaggedOutcomes.push({ outcomeCode: col, direct: d, indirect: ind, overall: effOverall, target: effTarget, gap });
      }

      overallTable[col] = {
        outcomeCode: col,
        direct: d,
        indirect: ind,
        rawOverall: computedOverall,
        overall: effOverall,
        overridden: !!ovOverall,
        overrideReason: ovOverall ? ovOverall.reason : '',
        note: noteMap[`3.8.3:overall_row:${col}`] || '',
        target: effTarget,
        gap,
        status,
      };
    }

    return {
      formulaVersion: FORMULA_VERSION,
      averagingMode: avgMode,
      directWeight: aWeight,
      indirectWeight: bWeight,
      poTarget,
      columns: cols,
      courseRows,
      directSummary,
      directBreakdown,
      surveyRows,
      indirectSummary,
      overallTable,
      flaggedOutcomes,
    };
  }

  /**
   * Criterion 8.4 API Calculator:
   * API = (mean CGPA of successful students on a 10-point scale) * (successful students / students appeared)
   */
  function computeAcademicPerformanceIndex({ meanCgpa, isPercentage = false, successfulStudents, appearedStudents }) {
    const appeared = Number(appearedStudents);
    const successful = Number(successfulStudents);
    const rawMean = Number(meanCgpa);
    if (!appeared || appeared <= 0 || Number.isNaN(rawMean) || Number.isNaN(successful)) return null;
    const tenPointMean = isPercentage ? (rawMean / 10) : rawMean;
    const clampedPassRatio = Math.max(0, Math.min(1, successful / appeared));
    return round2(tenPointMean * clampedPassRatio);
  }

  return {
    FORMULA_VERSION,
    round2,
    pctToCoLevel,
    computeCoDirect,
    computeCoOverall,
    computeCourseOutcomeFromCos,
    normalizeOutcomeColumns,
    computeProgramRollup,
    computeAcademicPerformanceIndex,
  };
});
