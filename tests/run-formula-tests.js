const PE = require('../program-engine.js');

function assertEqual(name, actual, expected) {
  if (actual !== expected) {
    throw new Error(`FAIL [${name}]: expected ${expected}, got ${actual}`);
  }
  console.log(`PASS [${name}]: ${actual}`);
}

const settings = { coLevel3MinPct: 70, coLevel2MinPct: 60, coLevel1MinPct: 50 };
assertEqual('CO1 CIE Level', PE.pctToCoLevel(72, settings), 3);
assertEqual('CO1 SEE Level', PE.pctToCoLevel(64, settings), 2);
assertEqual('CO2 CIE Level', PE.pctToCoLevel(55, settings), 1);
assertEqual('CO2 SEE Level', PE.pctToCoLevel(45, settings), 0);

const co1Dir = PE.computeCoDirect(3, 2, 0.3, 0.7);
assertEqual('CO1 Direct', co1Dir, 2.30);
const co1Ovr = PE.computeCoOverall(co1Dir, 2.50, 0.8, 0.2);
assertEqual('CO1 Overall', co1Ovr, 2.34);

const co2Dir = PE.computeCoDirect(1, 0, 0.3, 0.7);
assertEqual('CO2 Direct', co2Dir, 0.30);
const co2Ovr = PE.computeCoOverall(co2Dir, 2.00, 0.8, 0.2);
assertEqual('CO2 Overall', co2Ovr, 0.64);

const coVals = { CO1: co1Ovr, CO2: co2Ovr };
assertEqual('Course1 PO1', PE.computeCourseOutcomeFromCos(coVals, { CO1: 3, CO2: 2 }).value, 1.66);
assertEqual('Course1 PO2', PE.computeCourseOutcomeFromCos(coVals, { CO1: 2, CO2: 0 }).value, 2.34);
assertEqual('Course1 PO3 unmapped', PE.computeCourseOutcomeFromCos(coVals, { CO1: 0, CO2: 0 }).value, null);

const program = { psos: [{ id: 'PSO1' }] };
const submissions = [
  { id: 's1', course_id: 'c1', semester: 'V', course_code: '23EEE501', course_title: 'C1', credits: 3, po_pso_results: [{ outcome_code: 'PO1', overall_val: 1.66 }, { outcome_code: 'PO2', overall_val: 2.34 }] },
  { id: 's2', course_id: 'c2', semester: 'V', course_code: '23EEE502', course_title: 'C2', credits: 4, po_pso_results: [{ outcome_code: 'PO1', overall_val: 2.26 }, { outcome_code: 'PO3', overall_val: 1.80 }] },
];
const surveys = [
  { id: 'sv1', name: 'Graduate Exit Survey', survey_type: 'graduate_exit', respondents: 100, scale_max: 3, scores: { PO1: 2.40, PO2: 2.60, PO3: 2.10 } },
  { id: 'sv2', name: 'Alumni Survey', survey_type: 'alumni', respondents: 40, scale_max: 3, scores: { PO1: 2.20, PO2: 2.20 } },
];

const simple = PE.computeProgramRollup({ program, settings: { direct_weight: 0.8, indirect_weight: 0.2, po_target: 2.0, averaging_mode: 'simple' }, submissions, surveys });
assertEqual('3.8.1 Simple PO1', simple.directSummary.PO1.effectiveVal, 1.96);
assertEqual('3.8.1 Simple PO2 blank excluded', simple.directSummary.PO2.effectiveVal, 2.34);
assertEqual('3.8.3 Overall PO1', simple.overallTable.PO1.overall, 2.03);
assertEqual('3.8.3 Gap PO3', simple.overallTable.PO3.gap, 0.14);
assertEqual('3.8.3 Status PO3', simple.overallTable.PO3.status, 'Not met');

const cw = PE.computeProgramRollup({ program, settings: { direct_weight: 0.8, indirect_weight: 0.2, po_target: 2.0, averaging_mode: 'credit_weighted' }, submissions, surveys });
assertEqual('3.8.1 Credit-weighted PO1', cw.directSummary.PO1.effectiveVal, 2.00);
assertEqual('8.4 API', PE.computeAcademicPerformanceIndex({ meanCgpa: 7.80, successfulStudents: 142, appearedStudents: 150 }), 7.38);

console.log('ALL 16 FORMULA TESTS PASSED!');
