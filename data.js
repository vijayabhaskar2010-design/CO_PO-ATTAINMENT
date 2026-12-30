/**
 * Canonical Reference Data & Institutional Course Dataset (Power Systems-II / 23EEE503)
 * Syllabus- & CO-driven NBA 11-PO + PSO framework with CIE-I, CIE-II, CAA, SEE & Indirect Survey.
 */

window.COPO_DATA = (() => {
  const DEFAULT_WKS = [];

  const DEFAULT_POS = [
    { id: 'PO1', title: 'Engineering Knowledge', description: 'Apply knowledge of mathematics, natural science, computing, and engineering fundamentals to complex engineering problems.' },
    { id: 'PO2', title: 'Problem Analysis', description: 'Identify, formulate, research literature, and analyze complex engineering problems reaching substantiated conclusions.' },
    { id: 'PO3', title: 'Design/Development of Solutions', description: 'Design solutions for complex engineering problems and system components meeting specified technical, safety, and environmental needs.' },
    { id: 'PO4', title: 'Investigation of Complex Problems', description: 'Conduct investigations of complex problems using research-based knowledge, experiments, analysis, and interpretation of data.' },
    { id: 'PO5', title: 'Modern Tool Usage', description: 'Create, select, and apply appropriate techniques, resources, and modern engineering/IT tools including modeling and simulation.' },
    { id: 'PO6', title: 'The Engineer and the World', description: 'Analyze and evaluate sustainable development impacts on society, environment, health, safety, and legal frameworks.' },
    { id: 'PO7', title: 'Ethics', description: 'Apply ethical principles and commit to professional ethics, responsibilities, and norms of engineering practice.' },
    { id: 'PO8', title: 'Individual and Team Work', description: 'Function effectively as an individual, and as a member or leader in diverse and multidisciplinary teams.' },
    { id: 'PO9', title: 'Communication', description: 'Communicate effectively on complex engineering activities through technical reports, documentation, and presentations.' },
    { id: 'PO10', title: 'Project Management and Finance', description: 'Demonstrate knowledge and understanding of engineering and management principles, cost, scheduling, and project execution.' },
    { id: 'PO11', title: 'Life-Long Learning', description: 'Recognize the need for, and have the preparation and ability for independent and life-long learning in technological change.' },
  ];

  const BLOOMS_LEVELS = [
    { id: 'L1', label: 'L1 - Remember' },
    { id: 'L2', label: 'L2 - Understand' },
    { id: 'L3', label: 'L3 - Apply' },
    { id: 'L4', label: 'L4 - Analyze' },
    { id: 'L5', label: 'L5 - Evaluate' },
    { id: 'L6', label: 'L6 - Create' },
  ];

  const DEPARTMENT_PRESETS = {
    'Civil Engineering': {
      program: 'B.Tech in Civil Engineering',
      psos: [
        { id: 'PSO1', title: 'Design and construct all types of infrastructure components with economic, environmental and sustainable concern using modern tools and software.' },
        { id: 'PSO2', title: 'Design and Plan the transportation systems.' },
        { id: 'PSO3', title: 'Conduct Geological and Hydrological surveys and design appropriate hydraulic structures.' },
      ],
    },
    'Electrical & Electronics Engineering': {
      program: 'B.Tech in Electrical & Electronics Engineering',
      psos: [
        { id: 'PSO1', title: 'Understand the design, operation and control of systems for the generation, transmission, distribution and utilization of electric power.' },
        { id: 'PSO2', title: 'Understand the design, operation and control of machines in industrial drives.' },
        { id: 'PSO3', title: 'Understand the design and operation of electronic systems and microprocessor based control systems.' },
      ],
    },
    'Mechanical Engineering': {
      program: 'B.Tech in Mechanical Engineering',
      psos: [
        { id: 'PSO1', title: 'Understand the laws and applications of Thermal Engineering.' },
        { id: 'PSO2', title: 'Understand the principles, operations and maintenance of Manufacturing Systems.' },
        { id: 'PSO3', title: 'Design Mechanical Components and assemblies using the principles of mechanics.' },
      ],
    },
    'Electronics & Communication Engineering': {
      program: 'B.Tech in Electronics & Communication Engineering',
      psos: [
        { id: 'PSO1', title: 'Design, test and implement VLSI and embedded control systems.' },
        { id: 'PSO2', title: 'Understand the concepts of analog and digital communication systems.' },
        { id: 'PSO3', title: 'Design, simulate and test signal processing applications.' },
      ],
    },
    'Computer Science & Engineering': {
      program: 'B.Tech in Computer Science & Engineering',
      psos: [
        { id: 'PSO1', title: 'Design, implement, and test application software systems for desktop, web, and mobile platforms to meet the specified requirements.' },
        { id: 'PSO2', title: 'Use effectively and efficiently the functionality of systems software for building applications.' },
        { id: 'PSO3', title: 'Understand the organization and architecture of Computer Systems, Embedded Systems, and Networked Systems.' },
      ],
    },
    'Computer Science & Engineering (AI & ML)': {
      program: 'B.Tech in Computer Science & Engineering (AI & ML)',
      psos: [
        { id: 'PSO1', title: 'Apply concepts to design and develop multi-disciplinary computing systems and applications.' },
        { id: 'PSO2', title: 'Develop models in machine learning, deep learning, and big data technologies using AI knowledge and modern tools.' },
        { id: 'PSO3', title: 'Apply knowledge and skills to address real-world engineering challenges in Cloud Computing, Natural Language Processing, IoT, Robotics, and other emerging fields.' },
      ],
    },
    'Computer Science & Engineering (CSD)': {
      program: 'B.Tech in Computer Science & Engineering (CSD)',
      psos: [
        { id: 'PSO1', title: 'Use the concepts and practical knowledge in analysis, design, implement and development of computing systems and applications to multi-disciplinary problems.' },
        { id: 'PSO2', title: 'Design information systems using standard statistical tools and techniques to analyze large data for visualization and interpretation.' },
        { id: 'PSO3', title: 'Expertise in developing relevant Data science models and working with extensive data sets required to meet the industry\'s growing demand for data scientists and engineers.' },
      ],
    },
  };

  const DEPARTMENT_LIST = [
    'Civil Engineering',
    'Electrical & Electronics Engineering',
    'Mechanical Engineering',
    'Electronics & Communication Engineering',
    'Computer Science & Engineering',
    'Computer Science & Engineering (AI & ML)',
    'Computer Science & Engineering (CSD)',
    'Other',
  ];

  function normalizeDepartmentName(rawDept) {
    const clean = String(rawDept || '').replace(/^Department\s+of\s+/i, '').trim();
    if (!clean) return 'Electrical & Electronics Engineering';
    const compact = clean.toLowerCase().replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
    const exactMatch = DEPARTMENT_LIST.find((d) => d.toLowerCase() === compact);
    if (exactMatch) return exactMatch;
    if (compact === 'civ' || compact.includes('civil')) return 'Civil Engineering';
    if (compact === 'eee' || compact.includes('electrical')) return 'Electrical & Electronics Engineering';
    if (compact === 'mech' || compact === 'mechanical' || compact.includes('mechanical')) return 'Mechanical Engineering';
    if (compact === 'ece' || compact.includes('electronics & communication') || compact.includes('electronics and communication')) return 'Electronics & Communication Engineering';
    if (compact === 'csm' || compact === 'aiml' || compact.includes('ai & ml') || compact.includes('ai and ml')) return 'Computer Science & Engineering (AI & ML)';
    if (compact === 'csd' || compact === 'cad' || compact.includes('(cad)') || compact.includes('(csd)') || compact.includes('data science')) return 'Computer Science & Engineering (CSD)';
    if (compact === 'cse' || compact === 'computer science & engineering' || compact === 'computer science and engineering') return 'Computer Science & Engineering';
    if (compact.includes('other')) return 'Other';
    return clean;
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function createDefaultCieTerms() {
    return [
      { id: 'CIE-I', name: 'CIE-I', type: 'exam', maxRaw: 30, scaleTo: 20 },
      { id: 'CIE-II', name: 'CIE-II', type: 'exam', maxRaw: 30, scaleTo: 20 },
      { id: 'CAA', name: 'CAA', type: 'caa', maxRaw: 10, scaleTo: 10 },
    ];
  }

  function createDefaultCieItems() {
    return [
      { id: 'CIE1_Q1a', termId: 'CIE-I', name: 'Q1a(2)', coId: 'CO1', maxMarks: 2 },
      { id: 'CIE1_Q1b', termId: 'CIE-I', name: 'Q1b(2)', coId: 'CO2', maxMarks: 2 },
      { id: 'CIE1_Q1c', termId: 'CIE-I', name: 'Q1c(2)', coId: 'CO3', maxMarks: 2 },
      { id: 'CIE1_Q2',  termId: 'CIE-I', name: 'Q2(8)',  coId: 'CO1', maxMarks: 8 },
      { id: 'CIE1_Q3',  termId: 'CIE-I', name: 'Q3(8)',  coId: 'CO1', maxMarks: 8 },
      { id: 'CIE1_Q4',  termId: 'CIE-I', name: 'Q4(8)',  coId: 'CO2', maxMarks: 8 },
      { id: 'CIE1_Q5',  termId: 'CIE-I', name: 'Q5(8)',  coId: 'CO2', maxMarks: 8 },
      { id: 'CIE1_Q6',  termId: 'CIE-I', name: 'Q6(8)',  coId: 'CO3', maxMarks: 8 },
      { id: 'CIE1_Q7',  termId: 'CIE-I', name: 'Q7(8)',  coId: 'CO3', maxMarks: 8 },

      { id: 'CIE2_Q1a', termId: 'CIE-II', name: 'Q1a(2)', coId: 'CO4', maxMarks: 2 },
      { id: 'CIE2_Q1b', termId: 'CIE-II', name: 'Q1b(2)', coId: 'CO5', maxMarks: 2 },
      { id: 'CIE2_Q1c', termId: 'CIE-II', name: 'Q1c(2)', coId: 'CO6', maxMarks: 2 },
      { id: 'CIE2_Q2',  termId: 'CIE-II', name: 'Q2(8)',  coId: 'CO4', maxMarks: 8 },
      { id: 'CIE2_Q3',  termId: 'CIE-II', name: 'Q3(8)',  coId: 'CO4', maxMarks: 8 },
      { id: 'CIE2_Q4',  termId: 'CIE-II', name: 'Q4(8)',  coId: 'CO5', maxMarks: 8 },
      { id: 'CIE2_Q5',  termId: 'CIE-II', name: 'Q5(8)',  coId: 'CO5', maxMarks: 8 },
      { id: 'CIE2_Q6',  termId: 'CIE-II', name: 'Q6(8)',  coId: 'CO6', maxMarks: 8 },
      { id: 'CIE2_Q7',  termId: 'CIE-II', name: 'Q7(8)',  coId: 'CO6', maxMarks: 8 },

      { id: 'CAA_Q1',   termId: 'CAA',    name: 'Q1',     coId: 'ALL', maxMarks: 10 },
    ];
  }

  function createDefaultSeeItems() {
    return [
      { id: 'SEE_1a', name: '1a', coId: 'CO1', maxMarks: 2 },
      { id: 'SEE_1b', name: '1b', coId: 'CO1', maxMarks: 2 },
      { id: 'SEE_1c', name: '1c', coId: 'CO2', maxMarks: 2 },
      { id: 'SEE_1d', name: '1d', coId: 'CO2', maxMarks: 2 },
      { id: 'SEE_1e', name: '1e', coId: 'CO3', maxMarks: 2 },
      { id: 'SEE_1f', name: '1f', coId: 'CO3', maxMarks: 2 },
      { id: 'SEE_1g', name: '1g', coId: 'CO4', maxMarks: 2 },
      { id: 'SEE_1h', name: '1h', coId: 'CO4', maxMarks: 2 },
      { id: 'SEE_1i', name: '1i', coId: 'CO5', maxMarks: 2 },
      { id: 'SEE_1j', name: '1j', coId: 'CO6', maxMarks: 2 },
      { id: 'SEE_2A', name: '2A', coId: 'CO1', maxMarks: 5 },
      { id: 'SEE_2B', name: '2B', coId: 'CO1', maxMarks: 5 },
      { id: 'SEE_3A', name: '3A', coId: 'CO1', maxMarks: 10 },
      { id: 'SEE_3B', name: '3B', coId: 'CO1', maxMarks: 10 },
      { id: 'SEE_4A', name: '4A', coId: 'CO2', maxMarks: 10 },
      { id: 'SEE_4B', name: '4B', coId: 'CO2', maxMarks: 10 },
      { id: 'SEE_5A', name: '5A', coId: 'CO2', maxMarks: 5 },
      { id: 'SEE_5B', name: '5B', coId: 'CO2', maxMarks: 5 },
      { id: 'SEE_6A', name: '6A', coId: 'CO3', maxMarks: 5 },
      { id: 'SEE_6B', name: '6B', coId: 'CO3', maxMarks: 5 },
      { id: 'SEE_7A', name: '7A', coId: 'CO3', maxMarks: 10 },
      { id: 'SEE_7B', name: '7B', coId: 'CO3', maxMarks: 10 },
      { id: 'SEE_8A', name: '8A', coId: 'CO4', maxMarks: 10 },
      { id: 'SEE_8B', name: '8B', coId: 'CO4', maxMarks: 5 },
      { id: 'SEE_9A', name: '9A', coId: 'CO4', maxMarks: 5 },
      { id: 'SEE_9B', name: '9B', coId: 'CO4', maxMarks: 5 },
      { id: 'SEE_10A', name: '10A', coId: 'CO5', maxMarks: 5 },
      { id: 'SEE_10B', name: '10B', coId: 'CO5', maxMarks: 10 },
      { id: 'SEE_11A', name: '11A', coId: 'CO6', maxMarks: 10 },
      { id: 'SEE_11B', name: '11B', coId: 'CO6', maxMarks: 10 },
    ];
  }

  const DEFAULT_SYLLABUS_TEXT =
    'UNIT-I: Transmission Line Parameters & Modeling\n' +
    'Types of conductors, resistance, skin and proximity effects, inductance and capacitance of single-phase and three-phase lines with symmetrical and unsymmetrical spacing, bundled conductors, transposition. Representation of short, medium (nominal-T and nominal-pi), and long transmission lines, ABCD constants, equivalent circuits.\n\n' +
    'UNIT-II: Line Performance & Travelling Waves\n' +
    'Voltage regulation and transmission efficiency, Ferranti effect, corona loss and disruptive critical voltage, surge impedance loading (SIL), power flow through transmission lines. Travelling waves on open-circuited and short-circuited lines, reflection and refraction coefficients, Bewley lattice diagrams.\n\n' +
    'UNIT-III: Per-Unit Representation & Load Flow Studies\n' +
    'Single-line diagram, per-unit quantities, bus admittance (Y_bus) and bus impedance (Z_bus) matrix formulation. Static load flow equations, classification of buses (Slack, PV, PQ), Gauss-Seidel method, Newton-Raphson method in polar coordinates, Fast Decoupled Load Flow (FDLF), grid simulation using modern tools.\n\n' +
    'UNIT-IV: Symmetrical & Unsymmetrical Fault Analysis\n' +
    'Symmetrical 3-phase short-circuit analysis, sub-transient and transient reactances, current limiting reactors. Fortescue theorem, symmetrical components, positive, negative, and zero sequence networks of generators, transformers, and lines. Single line-to-ground (LG), line-to-line (LL), and double line-to-ground (LLG) faults, circuit breaker MVA rating selection.\n\n' +
    'UNIT-V: Power System Stability & Practical Standards\n' +
    'Steady-state, dynamic, and transient stability concepts, power-angle equation, Swing equation, Equal Area Criterion, critical clearing angle and time, step-by-step numerical solution, factors improving stability. Simulation software validation (ETAP/MATLAB/MiPower), IEEE/CEA grid safety codes, renewable grid integration, collaborative engineering project work & ethical reporting.';

  function createEmptyState() {
    return {
      course: {
        institution: 'Srinivasa Ramanujan Institute of Technology (Autonomous)',
        department: 'Electrical & Electronics Engineering',
        customDepartment: '',
        program: 'B.Tech in Electrical & Electronics Engineering',
        batch: '2023-2027',
        academicYear: '2025-26',
        semester: 'V',
        courseCode: '23EEE503',
        courseTitle: 'Power Systems-II',
        courseType: 'Theory',
        credits: 3,
        facultyName: 'Faculty Coordinator',
        targetCoLevel: 2.0,
        targetPoLevel: 2.0,
        syllabusText: DEFAULT_SYLLABUS_TEXT,
        syllabusFile: null,
      },
      wks: [],
      pos: clone(DEFAULT_POS),
      settings: {
        // Syllabus & CO -> CO-PO/PSO AI Correlation mode
        correlationMode: 'syllabus_ai',
        ratioLowMax: 40,
        ratioMedMax: 70,
        countLowMax: 1,
        countMedMax: 2,

        // Direct & Indirect Weightages (20% CIE + 10% CAA + 70% SEE)
        cieWeight: 20,
        caaWeight: 10,
        seeWeight: 70,
        directWeight: 80,
        indirectWeight: 20,

        // Student Mark Threshold (% of question max marks to count as Attained)
        ciePassThresholdPct: 50,
        caaPassThresholdPct: 50,
        seePassThresholdPct: 50,
        absentPolicy: 'exclude', // 'exclude' ignores NA/blank in # Attempted (matches Excel COUNT), 'zero' counts blank as 0

        // Institutional CIE CO Attainment Level Cutoffs ([45-54]->1, [55-64]->2, [65-100]->3)
        cieLevel3MinPct: 65,
        cieLevel2MinPct: 55,
        cieLevel1MinPct: 45,

        // Institutional CAA CO Attainment Level Cutoffs (separate rubric term in addition to CIE)
        caaLevel3MinPct: 65,
        caaLevel2MinPct: 55,
        caaLevel1MinPct: 45,
        caaModeInDirect: 'separate_direct', // 'separate_direct' (Direct = 20% CIE + 10% CAA + 70% SEE) | 'inside_cie' (Exam : CAA inside CIE)

        // Institutional SEE CO Attainment Level Cutoffs ([40-44]->1, [45-54]->2, [55-100]->3)
        seeLevel3MinPct: 55,
        seeLevel2MinPct: 45,
        seeLevel1MinPct: 40,

        // CIE Term combination (CIE Exam 20 : CAA 10)
        cieBestWeight: 80,
        cieOtherWeight: 20,
        cieCombineMode: 'weighted', // 'weighted' (Exam 20 + CAA 10) | 'equal_terms' | 'exam_only'

        // SEE Mode
        seeMode: 'co_wise', // 'co_wise' (question-wise sheet) | 'overall'
        seeMaxMarks: 100,

        // Indirect Survey
        surveyScaleMax: 5,
        indirectCalcMode: 'normalized',
      },
      cos: [
        {
          id: 'CO1',
          statement: 'Determine transmission line parameters (R, L, C) and model short, medium, and long transmission lines.',
          bloom: 'L3',
          mappingJustification:
            'Syllabus Reference: Complete Syllabus (Units I–V foundational modeling across R/L/C, per-unit representation, and grid parameters). Maps strongly to PO1 (3), PO2 (3), PO5 (2), and PSO1 (3) at Bloom\'s L3.',
          remarks: '',
        },
        {
          id: 'CO2',
          statement: 'Analyze voltage regulation, transmission efficiency, and traveling wave phenomena in power networks.',
          bloom: 'L4',
          mappingJustification:
            'Syllabus Reference: Unit-I (Line Modeling) & Unit-II (Performance, Ferranti effect, surge impedance loading, Bewley lattice diagrams). Maps to PO1 (3), PO2 (3), PO3 (2), PO5 (2), and PSO1 (3) at Bloom\'s L4.',
          remarks: '',
        },
        {
          id: 'CO3',
          statement: 'Formulate bus admittance/impedance matrices and solve load flow equations using Gauss-Seidel and Newton-Raphson methods.',
          bloom: 'L4',
          mappingJustification:
            'Syllabus Reference: Unit-II & Unit-III (Y_bus/Z_bus formulation, Gauss-Seidel, Newton-Raphson, FDLF numerical grid simulation). Maps to PO1 (3), PO2 (3), PO3 (2), PO4 (2), PO5 (3), PSO1 (3), and PSO3 (2).',
          remarks: '',
        },
        {
          id: 'CO4',
          statement: 'Evaluate symmetrical and unsymmetrical faults in interconnected power systems using symmetrical components.',
          bloom: 'L5',
          mappingJustification:
            'Syllabus Reference: Unit-III & Unit-IV (3-phase faults, sequence networks, LG/LL/LLG faults, circuit breaker MVA ratings). Maps to PO1 (3), PO2 (3), PO3 (2), PO4 (3), PO5 (2), PSO1 (3), PSO2 (2), and PSO3 (1).',
          remarks: '',
        },
        {
          id: 'CO5',
          statement: 'Examine steady-state and transient stability of power systems using equal area criterion and swing equation.',
          bloom: 'L5',
          mappingJustification:
            'Syllabus Reference: Unit-IV & Unit-V (Swing equation numerical solution, Equal Area Criterion, grid stability & dynamic security). Maps to PO1 (3), PO2 (3), PO3 (2), PO4 (3), PO5 (2), PO6 (2), PSO1 (3), and PSO2 (2).',
          remarks: '',
        },
        {
          id: 'CO6',
          statement: 'Apply modern simulation tools, safety standards, and ethical teamwork practices for sustainable power system operation.',
          bloom: 'L5',
          mappingJustification:
            'Syllabus Reference: Unit-V (Simulation tools ETAP/MATLAB, IEEE/CEA grid safety codes, microprocessor protection/control, teamwork & ethical reporting). Maps to PO3 (2), PO5 (3), PO6 (3), PO7 (2), PO8 (3), PO9 (3), PO10 (2), PO11 (3), PSO1 (2), PSO2 (2), and PSO3 (3).',
          remarks: '',
        },
      ],
      psos: clone(DEPARTMENT_PRESETS['Electrical & Electronics Engineering'].psos),
      coMappingDone: false,
      coPoDirectMap: {},
      coPsoDirectMap: {},
      coPoOverrides: {},
      coPsoOverrides: {},
      coPsoMap: {},
      cieTerms: createDefaultCieTerms(),
      cieItems: createDefaultCieItems(),
      seeItems: createDefaultSeeItems(),
      students: [],
      surveyCounts: {
        CO1: { 5: 42, 4: 48, 3: 24, 2: 10, 1: 4 },
        CO2: { 5: 38, 4: 46, 3: 28, 2: 12, 1: 4 },
        CO3: { 5: 55, 4: 44, 3: 20, 2: 7,  1: 2 },
        CO4: { 5: 48, 4: 46, 3: 22, 2: 9,  1: 3 },
        CO5: { 5: 36, 4: 45, 3: 30, 2: 12, 1: 5 },
        CO6: { 5: 40, 4: 47, 3: 26, 2: 11, 1: 4 },
      },
      poRemarks: {},
      evidence: {
        cie1Qp: null,
        cie2Qp: null,
        caaAllotment: null,
      },
      reportConfig: {
        hodName: 'Dr. K. Rajendra Prasad',
        nbaCoordName: 'Prof. M. Suresh Babu',
        reportDate: new Date().toISOString().slice(0, 10),
        conclusion: '',
      },
    };
  }

  function createSampleState() {
    const state = createEmptyState();
    state.coMappingDone = true;
    state.coPoDirectMap = {
      'CO1:PO1': 3, 'CO1:PO2': 3, 'CO1:PO5': 2,
      'CO2:PO1': 3, 'CO2:PO2': 3, 'CO2:PO3': 2, 'CO2:PO5': 2,
      'CO3:PO1': 3, 'CO3:PO2': 3, 'CO3:PO3': 2, 'CO3:PO4': 2, 'CO3:PO5': 3,
      'CO4:PO1': 3, 'CO4:PO2': 3, 'CO4:PO3': 2, 'CO4:PO4': 3, 'CO4:PO5': 2,
      'CO5:PO1': 3, 'CO5:PO2': 3, 'CO5:PO3': 2, 'CO5:PO4': 3, 'CO5:PO5': 2, 'CO5:PO6': 2,
      'CO6:PO3': 2, 'CO6:PO5': 3, 'CO6:PO6': 3, 'CO6:PO7': 2, 'CO6:PO8': 3, 'CO6:PO9': 3, 'CO6:PO10': 2, 'CO6:PO11': 3,
    };
    state.coPsoDirectMap = {
      'CO1:PSO1': 3,
      'CO2:PSO1': 3,
      'CO3:PSO1': 3, 'CO3:PSO3': 2,
      'CO4:PSO1': 3, 'CO4:PSO2': 2, 'CO4:PSO3': 1,
      'CO5:PSO1': 3, 'CO5:PSO2': 2,
      'CO6:PSO1': 2, 'CO6:PSO2': 2, 'CO6:PSO3': 3,
    };
    // First 15 students from the Power Systems-II (23EEE503) template for immediate verification
    const rawStudents = [
      ['234G1A0201', 'AISHWARYA P B',
        ['2','0','1','4','NA','4','NA','NA','8'],
        ['1','2','1','NA','4','7','NA','3','NA'], '9',
        ['2','2','2','2','2','2','2','2','0','2','NA','NA','10','10','NA','10','NA','NA','5','5','NA','8','NA','NA','NA','5','5','NA','8','NA']],
      ['234G1A0202', 'AJAY K',
        ['0','NA','0','NA','NA','NA','NA','NA','3'],
        ['1','1','0','6','NA','NA','NA','3','NA'], '6',
        ['0','0','0','0','1','2','1','0','NA','NA','NA','NA','0','3','NA','NA','2','1','3','2','NA','NA','0','2','1','3','2','NA','NA','0']],
      ['234G1A0203', 'AKHILA D',
        ['0','0','0','NA','0','NA','0','NA','2'],
        ['1','1','1','6','NA','NA','5','6','NA'], '9',
        ['1','0','0','0','0','1','1','0','0','0','0','0','2','0','NA','NA','0','0','0','0','NA','2','NA','0','0','0','0','NA','2','NA']],
      ['234G1A0204', 'AMBIKA K',
        ['0','0','1','4','0','2','NA','2','2'],
        ['0','0','1','2','NA','7','NA','7','NA'], '9',
        ['0','0','1','2','0','0','1','0','0','0','3','3','0','6','0','0','3','2','3','3','2','3','0','3','2','3','3','2','3','0']],
      ['234G1A0205', 'ANUSHA T',
        ['NA','NA','NA','0','2','2','NA','NA','2'],
        ['NA','NA','NA','NA','0','5','NA','8','NA'], '8',
        ['NA','0','0','NA','1','2','1','0','0','NA','NA','0','0','8','0','2','2','1','2','2','NA','9','NA','2','1','2','2','NA','9','NA']],
      ['234G1A0206', 'ASHOK C',
        ['0','2','2','2','NA','2','NA','1','NA'],
        ['1','1','1','2','NA','5','NA','NA','2'], '8',
        ['1','0','2','1','1','2','2','1','0','0','2','0','NA','4','NA','NA','2','1','0','3','NA','6','NA','2','1','0','3','NA','6','NA']],
      ['234G1A0207', 'ASHOK KUMAR D',
        ['0','0','1','NA','NA','0','NA','NA','2'],
        ['NA','NA','NA','NA','NA','NA','1','1','NA'], '8',
        ['NA','NA','NA','NA','NA','NA','NA','NA','NA','0','NA','NA','0','NA','0','NA','0','NA','NA','NA','0','NA','NA','0','NA','NA','NA','0','NA','NA']],
      ['234G1A0208', 'ASIMA KOUSAR H',
        ['NA','NA','NA','NA','0','NA','0','NA','3'],
        ['1','NA','1','NA','2','NA','0','NA','NA'], '10',
        ['NA','NA','NA','NA','NA','NA','NA','NA','NA','NA','0','NA','NA','NA','0','1','NA','NA','NA','NA','0','NA','NA','NA','NA','NA','NA','0','NA','NA']],
      ['234G1A0209', 'ASLEEN D',
        ['0','0','0','0','0','0','NA','2','NA'],
        ['2','2','1','8','NA','NA','NA','4','NA'], '10',
        ['1','0','0','0','0','2','1','0','0','0','NA','NA','0','3','NA','NA','2','2','3','1','NA','2','NA','2','2','3','1','NA','2','NA']],
      ['234G1A0210', 'ASMIYA S',
        ['0','0','0','NA','0','NA','NA','2','4'],
        ['2','2','2','6','4','NA','NA','4','NA'], '10',
        ['2','1','0','NA','2','2','2','2','0','NA','NA','NA','NA','NA','NA','2','2','3','3','3','NA','8','NA','2','3','3','3','NA','8','NA']],
      ['234G1A0211', 'BALAJI B',
        ['0','0','0','2','0','NA','2','NA','8'],
        ['2','1','1','7','NA','2','NA','6','NA'], '8',
        ['0','0','0','0','0','1','1','1','0','0','1','2','0','0','NA','NA','1','2','1','4','NA','0','2','1','2','1','4','NA','0','2']],
      ['234G1A0213', 'BHARATH D',
        ['0','0','0','NA','NA','0','NA','NA','0'],
        ['0','0','NA','2','NA','6','NA','4','NA'], '7',
        ['2','2','2','1','1','0','0','0','0','0','1','1','NA','5','NA','3','NA','NA','NA','NA','4','6','NA','NA','NA','NA','NA','4','6','NA']],
      ['234G1A0215', 'CHAITHANYA JYOTHI K',
        ['0','0','1','8','NA','NA','2','2','NA'],
        ['0','1','1','NA','1','1','NA','4','NA'], '9',
        ['2','0','0','0','0','0','NA','0','0','0','1','1','0','0','0','NA','2','2','1','2','NA','2','NA','2','2','1','2','NA','2','NA']],
      ['234G1A0216', 'CHAMUNDESHWARI B',
        ['0','2','1','NA','3','2','NA','NA','8'],
        ['0','1','1','NA','4','6','NA','6','NA'], '10',
        ['0','0','2','2','0','0','1','0','NA','NA','NA','NA','4','6','NA','8','NA','NA','3','3','NA','4','NA','NA','NA','3','3','NA','4','NA']],
      ['234G1A0218', 'DHANANJANEYULU K',
        ['NA','NA','2','7','NA','8','NA','NA','8'],
        ['1','1','2','NA','4','8','NA','8','NA'], '10',
        ['0','2','0','0','1','0','0','1','0','NA','1','1','NA','5','NA','8','NA','NA','1','2','NA','6','NA','NA','NA','1','2','NA','6','NA']],
    ];

    const cie1Ids = ['CIE1_Q1a','CIE1_Q1b','CIE1_Q1c','CIE1_Q2','CIE1_Q3','CIE1_Q4','CIE1_Q5','CIE1_Q6','CIE1_Q7'];
    const cie2Ids = ['CIE2_Q1a','CIE2_Q1b','CIE2_Q1c','CIE2_Q2','CIE2_Q3','CIE2_Q4','CIE2_Q5','CIE2_Q6','CIE2_Q7'];
    const seeIds = createDefaultSeeItems().map((x) => x.id);

    state.students = rawStudents.map(([usn, name, c1, c2, caa, seeArr], idx) => {
      const cie = {};
      cie1Ids.forEach((id, i) => { cie[id] = c1[i]; });
      cie2Ids.forEach((id, i) => { cie[id] = c2[i]; });
      cie.CAA_Q1 = caa;

      const see = {};
      seeIds.forEach((id, i) => { see[id] = seeArr[i]; });

      return {
        id: `STU_${idx + 1}`,
        usn,
        name,
        cie,
        seeTotal: '',
        see,
      };
    });

    return state;
  }

  return {
    DEFAULT_WKS,
    DEFAULT_POS,
    DEFAULT_SYLLABUS_TEXT,
    BLOOMS_LEVELS,
    DEPARTMENT_LIST,
    DEPARTMENT_PRESETS,
    normalizeDepartmentName,
    createDefaultCieTerms,
    createDefaultCieItems,
    createDefaultSeeItems,
    createEmptyState,
    createSampleState,
  };
})();
