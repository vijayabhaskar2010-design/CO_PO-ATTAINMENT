/**
 * Calculation Engine for:
 * 1. WK-driven CO-PO Correlation (supports editable POs & WKs)
 * 2. Institutional CIE Sheet Formulas (Term-wise T(30), T(20)=ROUNDUP, CIE(20)=0.8*Max+0.2*Min, CAA(10), CIA(30)=ROUNDUP)
 * 3. Question-wise & Term-wise CO Attainment (AVERAGEIF over mapped questions + configurable CIE/SEE level cutoffs)
 * 4. Indirect Survey (CES), Final CO Attainment, and Weighted PO/PSO Attainment
 */

window.COPO_ENGINE = (() => {
  function round2(val) {
    if (val === null || val === undefined || Number.isNaN(val)) return null;
    return Math.round((val + Number.EPSILON) * 100) / 100;
  }

  function round1(val) {
    if (val === null || val === undefined || Number.isNaN(val)) return null;
    return Math.round((val + Number.EPSILON) * 10) / 10;
  }

  function pctToCieLevel(pct, settings) {
    if (pct === null || pct === undefined || Number.isNaN(pct)) return null;
    if (pct >= Number(settings.cieLevel3MinPct)) return 3;
    if (pct >= Number(settings.cieLevel2MinPct)) return 2;
    if (pct >= Number(settings.cieLevel1MinPct)) return 1;
    return 0;
  }

  function pctToCaaLevel(pct, settings) {
    if (pct === null || pct === undefined || Number.isNaN(pct)) return null;
    const l3 = settings.caaLevel3MinPct ?? settings.cieLevel3MinPct ?? 65;
    const l2 = settings.caaLevel2MinPct ?? settings.cieLevel2MinPct ?? 55;
    const l1 = settings.caaLevel1MinPct ?? settings.cieLevel1MinPct ?? 45;
    if (pct >= Number(l3)) return 3;
    if (pct >= Number(l2)) return 2;
    if (pct >= Number(l1)) return 1;
    return 0;
  }

  function pctToSeeLevel(pct, settings) {
    if (pct === null || pct === undefined || Number.isNaN(pct)) return null;
    if (pct >= Number(settings.seeLevel3MinPct)) return 3;
    if (pct >= Number(settings.seeLevel2MinPct)) return 2;
    if (pct >= Number(settings.seeLevel1MinPct)) return 1;
    return 0;
  }

  function parseMark(raw) {
    if (raw === null || raw === undefined) return { status: 'blank', value: 0 };
    const str = String(raw).trim().toUpperCase();
    if (str === '') return { status: 'blank', value: 0 };
    if (str === 'NA' || str === 'N/A' || str === 'AB' || str === 'A' || str === 'ABSENT' || str === '-') {
      return { status: 'na', value: 0 };
    }
    const num = Number(str);
    if (Number.isNaN(num)) return { status: 'blank', value: 0 };
    return { status: 'numeric', value: Math.max(0, num) };
  }

  /**
   * Computes CO-PO / CO-PSO Correlation Matrix directly from Syllabus & CO AI mapping levels
   * stored in directMap (key "CO1:PO1" -> 0..3) and optional manual cell overrides.
   */
  function computeCoPoCorrelation(cos, pos, settings = {}, overrides = {}, directMap = {}) {
    const matrix = {};
    for (const co of cos || []) {
      for (const po of pos || []) {
        const key = `${co.id}:${po.id}`;
        const rawBase = directMap ? directMap[key] : undefined;
        const calculatedLevel = (rawBase !== undefined && rawBase !== null && rawBase !== '')
          ? Math.max(0, Math.min(3, Math.round(Number(rawBase) || 0)))
          : 0;

        const hasOverride = overrides && Object.prototype.hasOwnProperty.call(overrides, key) && overrides[key] !== null && overrides[key] !== undefined && overrides[key] !== '';
        const effectiveLevel = hasOverride ? Math.max(0, Math.min(3, Number(overrides[key]))) : calculatedLevel;

        matrix[key] = {
          coId: co.id,
          poId: po.id,
          calculatedLevel,
          effectiveLevel,
          isOverridden: hasOverride && effectiveLevel !== calculatedLevel,
        };
      }
    }
    return matrix;
  }

  /**
   * Computes per-student CIE term totals, CIE(20) = 0.8*Max + 0.2*Min, CAA(10), and GRAND TOTAL CIA(30)
   * PLUS Question-wise & Term-wise CIE/CAA CO Attainment matching the institutional Excel template.
   */
  function computeCieAttainment(state) {
    const { cos, cieTerms = [], cieItems = [], students = [], settings } = state;
    const studentTotals = {}; // stu.id -> { byTerm: { termId: { raw, scaled } }, cieExamScore, caaScore, grandTotalCia }

    for (const stu of students) {
      const byTerm = {};
      const examScaledList = [];
      let caaScore = 0;

      for (const term of cieTerms) {
        const termItems = cieItems.filter((it) => it.termId === term.id);
        let raw = 0;
        for (const it of termItems) {
          const p = parseMark(stu.cie ? stu.cie[it.id] : '');
          if (p.status === 'numeric') {
            raw += Math.min(p.value, Number(it.maxMarks) || 0);
          }
        }
        const maxRaw = Number(term.maxRaw) || 30;
        const scaleTo = Number(term.scaleTo) || 20;
        const cappedRaw = Math.min(raw, maxRaw);
        const scaled = maxRaw > 0 ? Math.ceil((cappedRaw * scaleTo) / maxRaw - 1e-9) : 0;
        byTerm[term.id] = { raw: round2(raw), scaled };

        if (term.type === 'exam') {
          examScaledList.push(scaled);
        } else {
          caaScore += scaled;
        }
      }

      let cieExamScore = 0;
      if (examScaledList.length >= 2) {
        const sorted = [...examScaledList].sort((a, b) => b - a);
        const wBest = (Number(settings.cieBestWeight) ?? 80) / 100;
        const wOther = (Number(settings.cieOtherWeight) ?? 20) / 100;
        if (examScaledList.length === 2) {
          cieExamScore = wBest * sorted[0] + wOther * sorted[1];
        } else {
          const restAvg = sorted.slice(1).reduce((a, b) => a + b, 0) / (sorted.length - 1);
          cieExamScore = wBest * sorted[0] + wOther * restAvg;
        }
      } else if (examScaledList.length === 1) {
        cieExamScore = examScaledList[0];
      }

      const grandTotalCia = Math.ceil(cieExamScore + caaScore - 1e-9);
      studentTotals[stu.id] = {
        byTerm,
        cieExamScore: round1(cieExamScore),
        caaScore: round1(caaScore),
        grandTotalCia,
      };
    }

    // Question-wise attainment (uses CAA threshold for CAA terms, CIE threshold for CIE exam terms)
    const termTypeById = Object.fromEntries(cieTerms.map((t) => [t.id, t.type]));
    const ciePassFrac = (Number(settings.ciePassThresholdPct) || 50) / 100;
    const caaPassFrac = (Number(settings.caaPassThresholdPct ?? settings.ciePassThresholdPct) || 50) / 100;
    const questionStats = {};
    for (const item of cieItems) {
      const maxM = Number(item.maxMarks) || 0;
      const isCaa = termTypeById[item.termId] && termTypeById[item.termId] !== 'exam';
      const cutoff = maxM * (isCaa ? caaPassFrac : ciePassFrac);
      let attempted = 0;
      let attained = 0;

      for (const stu of students) {
        const parsed = parseMark(stu.cie ? stu.cie[item.id] : '');
        if (parsed.status === 'numeric') {
          attempted += 1;
          if (parsed.value >= cutoff) attained += 1;
        } else if (settings.absentPolicy === 'zero') {
          attempted += 1;
        }
      }

      const pct = attempted > 0 ? (attained / attempted) * 100 : null;
      questionStats[item.id] = {
        id: item.id,
        termId: item.termId,
        name: item.name,
        coId: item.coId,
        maxMarks: maxM,
        attempted,
        attained,
        pctAttainment: round2(pct),
      };
    }

    // Term-wise CO attainment (AVERAGEIF over questions in each term mapped to CO)
    const termCoStats = {}; // termId -> { coId -> { avgPct, level, questionCount } }
    for (const term of cieTerms) {
      termCoStats[term.id] = {};
      const isCaaTerm = term.type !== 'exam';
      for (const co of cos) {
        const matchingQs = cieItems
          .filter((it) => it.termId === term.id && (it.coId === co.id || it.coId === 'ALL'))
          .map((it) => questionStats[it.id])
          .filter((q) => q && q.pctAttainment !== null);

        if (matchingQs.length === 0) {
          termCoStats[term.id][co.id] = { avgPct: null, level: null, questionCount: 0 };
        } else {
          const avgPct = matchingQs.reduce((a, q) => a + q.pctAttainment, 0) / matchingQs.length;
          termCoStats[term.id][co.id] = {
            avgPct: round2(avgPct),
            level: isCaaTerm ? pctToCaaLevel(avgPct, settings) : pctToCieLevel(avgPct, settings),
            questionCount: matchingQs.length,
          };
        }
      }
    }

    // Combined CIE, Exam-only CIE, and CAA attainment per CO
    const byCo = {};
    const examByCo = {};
    const caaByCo = {};
    const examTerms = cieTerms.filter((t) => t.type === 'exam');
    const caaTerms = cieTerms.filter((t) => t.type !== 'exam');
    const examScaleTotal = examTerms.length ? examTerms[0].scaleTo || 20 : 20;
    const caaScaleTotal = caaTerms.reduce((a, t) => a + (Number(t.scaleTo) || 10), 0);

    for (const co of cos) {
      const mappedTerms = cieTerms
        .map((t) => ({ term: t, stat: termCoStats[t.id]?.[co.id] }))
        .filter((x) => x.stat && x.stat.avgPct !== null);

      const mappedExams = mappedTerms.filter((x) => x.term.type === 'exam');
      const mappedCaas = mappedTerms.filter((x) => x.term.type !== 'exam');

      const examAvg = mappedExams.length ? mappedExams.reduce((a, x) => a + x.stat.avgPct, 0) / mappedExams.length : null;
      const caaAvg = mappedCaas.length ? mappedCaas.reduce((a, x) => a + x.stat.avgPct, 0) / mappedCaas.length : null;

      examByCo[co.id] = {
        coId: co.id,
        pctAchieving: round2(examAvg),
        level: pctToCieLevel(examAvg, settings),
      };
      caaByCo[co.id] = {
        coId: co.id,
        pctAchieving: round2(caaAvg),
        level: pctToCaaLevel(caaAvg, settings),
      };

      if (mappedTerms.length === 0) {
        byCo[co.id] = { coId: co.id, pctAchieving: null, level: null };
        continue;
      }

      let combinedPct = null;
      if (settings.cieCombineMode === 'exam_only') {
        if (examAvg !== null) combinedPct = examAvg;
      } else if (settings.cieCombineMode === 'equal_terms') {
        combinedPct = mappedTerms.reduce((a, x) => a + x.stat.avgPct, 0) / mappedTerms.length;
      } else {
        if (examAvg !== null && caaAvg !== null && (examScaleTotal + caaScaleTotal) > 0) {
          combinedPct = (examAvg * examScaleTotal + caaAvg * caaScaleTotal) / (examScaleTotal + caaScaleTotal);
        } else if (examAvg !== null) {
          combinedPct = examAvg;
        } else if (caaAvg !== null) {
          combinedPct = caaAvg;
        }
      }

      byCo[co.id] = {
        coId: co.id,
        pctAchieving: round2(combinedPct),
        level: pctToCieLevel(combinedPct, settings),
      };
    }

    return {
      studentTotals,
      questionStats,
      termCoStats,
      byCo,
      examByCo,
      caaByCo,
    };
  }

  /**
   * Computes SEE Attainment per CO (Question-wise AVERAGEIF matching SEE sheet, or Overall SEE mode).
   */
  function computeSeeAttainment(state) {
    const { cos, seeItems = [], students = [], settings } = state;
    const byCo = {};
    const questionStats = {};

    if (settings.seeMode === 'co_wise') {
      const passFrac = (Number(settings.seePassThresholdPct) || 50) / 100;
      for (const item of seeItems) {
        const maxM = Number(item.maxMarks) || 0;
        const cutoff = maxM * passFrac;
        let attempted = 0;
        let attained = 0;

        for (const stu of students) {
          const parsed = parseMark(stu.see ? stu.see[item.id] : '');
          if (parsed.status === 'numeric') {
            attempted += 1;
            if (parsed.value >= cutoff) attained += 1;
          } else if (settings.absentPolicy === 'zero') {
            attempted += 1;
          }
        }

        const pct = attempted > 0 ? (attained / attempted) * 100 : null;
        questionStats[item.id] = {
          id: item.id,
          name: item.name,
          coId: item.coId,
          maxMarks: maxM,
          attempted,
          attained,
          pctAttainment: round2(pct),
        };
      }

      for (const co of cos) {
        const matchingQs = seeItems
          .filter((it) => it.coId === co.id || it.coId === 'ALL')
          .map((it) => questionStats[it.id])
          .filter((q) => q && q.pctAttainment !== null);

        if (matchingQs.length === 0) {
          byCo[co.id] = { coId: co.id, questionCount: 0, pctAchieving: null, level: null };
        } else {
          const avgPct = matchingQs.reduce((a, q) => a + q.pctAttainment, 0) / matchingQs.length;
          byCo[co.id] = {
            coId: co.id,
            questionCount: matchingQs.length,
            pctAchieving: round2(avgPct),
            level: pctToSeeLevel(avgPct, settings),
          };
        }
      }

      return { byCo, questionStats };
    }

    // Overall SEE mode
    const maxSee = Number(settings.seeMaxMarks) || 100;
    const passFrac = (Number(settings.seePassThresholdPct) || 50) / 100;
    const cutoff = maxSee * passFrac;
    let evaluated = 0;
    let passed = 0;

    for (const stu of students) {
      const parsed = parseMark(stu.seeTotal);
      if (parsed.status === 'numeric') {
        evaluated += 1;
        if (parsed.value >= cutoff) passed += 1;
      } else if (settings.absentPolicy === 'zero') {
        evaluated += 1;
      }
    }

    const pct = evaluated > 0 ? (passed / evaluated) * 100 : null;
    const level = pctToSeeLevel(pct, settings);
    for (const co of cos) {
      byCo[co.id] = {
        coId: co.id,
        questionCount: 1,
        evaluated,
        passed,
        pctAchieving: round2(pct),
        level,
      };
    }

    return { byCo, questionStats };
  }

  /**
   * Computes Indirect Attainment per CO from Course End Survey (5-point Likert counts).
   */
  function computeIndirectAttainment(state) {
    const { cos, surveyCounts, settings } = state;
    const results = {};
    const scaleMax = Number(settings.surveyScaleMax) || 5;

    for (const co of cos) {
      const counts = (surveyCounts && surveyCounts[co.id]) || { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
      const c5 = Math.max(0, Number(counts[5]) || 0);
      const c4 = Math.max(0, Number(counts[4]) || 0);
      const c3 = Math.max(0, Number(counts[3]) || 0);
      const c2 = Math.max(0, Number(counts[2]) || 0);
      const c1 = Math.max(0, Number(counts[1]) || 0);

      const totalResponses = c5 + c4 + c3 + c2 + c1;
      if (totalResponses === 0) {
        results[co.id] = {
          coId: co.id,
          counts: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
          totalResponses: 0,
          meanRating: null,
          positivePct: null,
          level: null,
        };
        continue;
      }

      const weightedSum = 5 * c5 + 4 * c4 + 3 * c3 + 2 * c2 + 1 * c1;
      const meanRating = weightedSum / totalResponses;
      const positivePct = ((c5 + c4) / totalResponses) * 100;
      const level = settings.indirectCalcMode === 'rubric'
        ? pctToCieLevel(positivePct, settings)
        : (meanRating / scaleMax) * 3;

      results[co.id] = {
        coId: co.id,
        counts: { 5: c5, 4: c4, 3: c3, 2: c2, 1: c1 },
        totalResponses,
        meanRating: round2(meanRating),
        positivePct: round2(positivePct),
        level: round2(level),
      };
    }

    return results;
  }

  function computeCoSummary(state, cieRes, seeRes, indRes) {
    const { cos, course, settings } = state;
    const summary = {};
    const target = Number(course.targetCoLevel) || 2.0;

    const cieW = Number(settings.cieWeight) || 0;
    const caaW = Number(settings.caaWeight) || 0;
    const seeW = Number(settings.seeWeight) || 0;
    const dirW = Number(settings.directWeight) || 0;
    const indW = Number(settings.indirectWeight) || 0;
    const separateCaa = settings.caaModeInDirect === 'separate_direct';

    for (const co of cos) {
      const cieLevel = cieRes.byCo[co.id]?.level ?? null;
      const cieExamLevel = cieRes.examByCo?.[co.id]?.level ?? cieLevel;
      const caaLevel = cieRes.caaByCo?.[co.id]?.level ?? null;
      const seeLevel = seeRes.byCo[co.id]?.level ?? null;
      const indLevel = indRes[co.id]?.level ?? null;

      let directLevel = null;
      if (separateCaa) {
        let num = 0;
        let den = 0;
        if (cieExamLevel !== null && cieW > 0) { num += cieW * cieExamLevel; den += cieW; }
        if (caaLevel !== null && caaW > 0) { num += caaW * caaLevel; den += caaW; }
        if (seeLevel !== null && seeW > 0) { num += seeW * seeLevel; den += seeW; }
        if (den > 0) directLevel = num / den;
      } else {
        if (cieLevel !== null && seeLevel !== null && cieW + seeW > 0) {
          directLevel = (cieW * cieLevel + seeW * seeLevel) / (cieW + seeW);
        } else if (cieLevel !== null) {
          directLevel = cieLevel;
        } else if (seeLevel !== null) {
          directLevel = seeLevel;
        }
      }

      let overallLevel = null;
      if (directLevel !== null && indLevel !== null && dirW + indW > 0) {
        overallLevel = (dirW * directLevel + indW * indLevel) / (dirW + indW);
      } else if (directLevel !== null) {
        overallLevel = directLevel;
      } else if (indLevel !== null) {
        overallLevel = indLevel;
      }

      const roundedOverall = round2(overallLevel);
      const gap = roundedOverall !== null ? round2(roundedOverall - target) : null;
      const attained = roundedOverall !== null ? roundedOverall >= target : null;

      summary[co.id] = {
        coId: co.id,
        ciePct: (separateCaa ? cieRes.examByCo?.[co.id]?.pctAchieving : cieRes.byCo[co.id]?.pctAchieving) ?? null,
        cieLevel: round2(separateCaa ? cieExamLevel : cieLevel),
        cieCombinedLevel: round2(cieLevel),
        cieExamPct: cieRes.examByCo?.[co.id]?.pctAchieving ?? null,
        cieExamLevel: round2(cieExamLevel),
        caaPct: cieRes.caaByCo?.[co.id]?.pctAchieving ?? null,
        caaLevel: round2(caaLevel),
        seePct: seeRes.byCo[co.id]?.pctAchieving ?? null,
        seeLevel: round2(seeLevel),
        directLevel: round2(directLevel),
        indirectLevel: round2(indLevel),
        overallLevel: roundedOverall,
        target,
        gap,
        attained,
      };
    }

    return summary;
  }

  function computeOutcomeAttainmentList(outcomes, matrix, cos, coSummary, targetPo) {
    return outcomes.map((outcome) => {
      let sumMap = 0;
      let mappedCosCount = 0;
      let sumDirectWeighted = 0;
      let sumDirectMap = 0;
      let sumIndirectWeighted = 0;
      let sumIndirectMap = 0;
      let sumOverallWeighted = 0;
      let sumOverallMap = 0;

      for (const co of cos) {
        const cell = matrix[`${co.id}:${outcome.id}`];
        const m = cell ? cell.effectiveLevel : 0;
        if (m > 0) {
          sumMap += m;
          mappedCosCount += 1;
          const coSum = coSummary[co.id];
          if (coSum) {
            if (coSum.directLevel !== null) {
              sumDirectWeighted += coSum.directLevel * m;
              sumDirectMap += m;
            }
            if (coSum.indirectLevel !== null) {
              sumIndirectWeighted += coSum.indirectLevel * m;
              sumIndirectMap += m;
            }
            if (coSum.overallLevel !== null) {
              sumOverallWeighted += coSum.overallLevel * m;
              sumOverallMap += m;
            }
          }
        }
      }

      const mappingAvg = mappedCosCount > 0 ? round2(sumMap / mappedCosCount) : null;
      const directAtt = sumDirectMap > 0 ? round2(sumDirectWeighted / sumDirectMap) : null;
      const indirectAtt = sumIndirectMap > 0 ? round2(sumIndirectWeighted / sumIndirectMap) : null;
      const overallAtt = sumOverallMap > 0 ? round2(sumOverallWeighted / sumOverallMap) : null;
      const gap = overallAtt !== null ? round2(overallAtt - targetPo) : null;
      const attained = overallAtt !== null ? overallAtt >= targetPo : null;

      return {
        id: outcome.id,
        title: outcome.title,
        mappedCosCount,
        sumMapping: sumMap,
        mappingAvg,
        directAttainment: directAtt,
        indirectAttainment: indirectAtt,
        overallAttainment: overallAtt,
        target: targetPo,
        gap,
        attained,
      };
    });
  }

  function computePoAndPsoAttainment(state, coPoMatrix, coPsoMatrix, coSummary, pos, psos) {
    const targetPo = Number(state.course.targetPoLevel) || 2.0;
    const poAttainment = computeOutcomeAttainmentList(pos, coPoMatrix, state.cos, coSummary, targetPo);
    const psoAttainment = computeOutcomeAttainmentList(psos, coPsoMatrix, state.cos, coSummary, targetPo);
    return { poAttainment, psoAttainment };
  }

  function evaluateAll(state) {
    const pos = state.pos || [];
    const psos = state.psos || [];
    const coPoMatrix = computeCoPoCorrelation(state.cos, pos, state.settings, state.coPoOverrides || {}, state.coPoDirectMap || {});
    const coPsoMatrix = computeCoPoCorrelation(state.cos, psos, state.settings, state.coPsoOverrides || {}, state.coPsoDirectMap || {});
    const cie = computeCieAttainment(state);
    const see = computeSeeAttainment(state);
    const indirect = computeIndirectAttainment(state);
    const coSummary = computeCoSummary(state, cie, see, indirect);
    const { poAttainment, psoAttainment } = computePoAndPsoAttainment(state, coPoMatrix, coPsoMatrix, coSummary, pos, psos);

    return {
      coPoMatrix,
      coPsoMatrix,
      cie,
      see,
      indirect,
      coSummary,
      poAttainment,
      psoAttainment,
    };
  }

  return {
    round2,
    pctToCieLevel,
    pctToCaaLevel,
    pctToSeeLevel,
    computeCoPoCorrelation,
    computeCieAttainment,
    computeSeeAttainment,
    computeIndirectAttainment,
    computeCoSummary,
    computePoAndPsoAttainment,
    evaluateAll,
  };
})();
