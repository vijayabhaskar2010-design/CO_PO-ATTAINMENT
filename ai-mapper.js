/**
 * AI-Assisted CO-to-WK Mapping Engine
 * Supports:
 * 1. Google Gemini API
 * 2. OpenAI / OpenAI-Compatible API (OpenAI, Groq, OpenRouter, Azure/custom)
 * 3. Local Ollama LLM (http://localhost:11434)
 * 4. Built-in Offline Semantic Engineering NLP Engine (zero-key fallback)
 */

window.AI_WK_MAPPER = (() => {
  const WK_LEXICON = {
    WK1: {
      keywords: [
        'physics', 'chemistry', 'biology', 'thermodynamic', 'electromagnetic', 'optics', 'quantum',
        'natural science', 'scientific law', 'conservation law', 'mechanics', 'wave', 'atomic',
        'material science', 'molecular', 'fluid property', 'chemical', 'kinetic', 'physical principle'
      ],
      bloomBoost: ['L1', 'L2', 'L3'],
    },
    WK2: {
      keywords: [
        'math', 'mathematical', 'calculus', 'algebra', 'matrix', 'matrices', 'differential',
        'probability', 'statistic', 'statistical', 'regression', 'correlation', 'dataset', 'data analysis',
        'computing', 'computational', 'algorithm', 'algorithmic', 'numerical', 'simulation', 'model',
        'modeling', 'optimization', 'fourier', 'laplace', 'discrete', 'graph theory', 'machine learning',
        'data processing', 'complexity', 'quantitative', 'analytics', 'equation'
      ],
      bloomBoost: ['L3', 'L4'],
    },
    WK3: {
      keywords: [
        'fundamental', 'foundation', 'principle', 'theory', 'circuit', 'signal', 'system',
        'architecture', 'kinematics', 'dynamics', 'structural', 'heat transfer', 'fluid mechanics',
        'control system', 'operating system', 'database', 'network', 'electronic', 'digital logic',
        'microprocessor', 'core concept', 'engineering science', 'transport phenomena', 'mechanism'
      ],
      bloomBoost: ['L2', 'L3'],
    },
    WK4: {
      keywords: [
        'specialist', 'specialized', 'advanced', 'domain', 'vlsi', 'dsp', 'deep learning',
        'neural network', 'cloud', 'embedded', 'robotics', 'cybersecurity', 'compiler', 'intelligent',
        'autonomous', 'power electronics', 'finite element', 'cryptography', 'iot', 'blockchain',
        'distributed system', 'microcontroller', 'rf', 'microwave', 'biomedical', 'aerospace',
        'pipeline', 'efficient', 'scalable'
      ],
      bloomBoost: ['L4', 'L5', 'L6'],
    },
    WK5: {
      keywords: [
        'sustainab', 'sustainable', 'sustainability', 'resource efficien', 'energy efficien',
        'green', 'renewable', 'carbon', 'environment', 'environmental', 'waste', 'recycle', 'recycling',
        'lifecycle', 'life cycle', 'eco', 'low power', 'low-power', 'climate', 'clean energy',
        'conservation', 'footprint', 'emission'
      ],
      bloomBoost: ['L5', 'L6'],
    },
    WK6: {
      keywords: [
        'tool', 'modern tool', 'software', 'platform', 'framework', 'hardware', 'lab', 'laboratory',
        'experiment', 'implement', 'implementation', 'develop', 'build', 'prototype', 'deploy',
        'deployment', 'python', 'matlab', 'simulink', 'cad', 'verilog', 'vhdl', 'spice',
        'instrumentation', 'testing', 'test', 'debug', 'fabrication', 'practice', 'code', 'program',
        'sdk', 'api', 'ide', 'technology', 'workshop'
      ],
      bloomBoost: ['L3', 'L6'],
    },
    WK7: {
      keywords: [
        'society', 'societal', 'public health', 'safety', 'legal', 'law', 'regulation', 'standard',
        'compliance', 'cultural', 'global', 'community', 'welfare', 'accessibility', 'humanitarian',
        'impact', 'policy', 'social', 'stakeholder', 'user need', 'real-world', 'public'
      ],
      bloomBoost: ['L4', 'L5'],
    },
    WK8: {
      keywords: [
        'life-long', 'lifelong', 'self-directed', 'independent', 'independently', 'research',
        'investigate', 'investigation', 'complex problem', 'open-ended', 'emerging', 'state-of-the-art',
        'literature', 'survey', 'continuous learning', 'adapt', 'self-learning', 'explore', 'unknown'
      ],
      bloomBoost: ['L4', 'L5', 'L6'],
    },
    WK9: {
      keywords: [
        'ethic', 'ethical', 'ethics', 'integrity', 'plagiarism', 'bias', 'fairness', 'diversity',
        'inclusion', 'inclusive', 'team', 'teamwork', 'collaborat', 'leadership', 'communicat',
        'communication', 'report', 'presentation', 'documentation', 'project management', 'finance',
        'budget', 'cost', 'schedule', 'professional', 'responsibility', 'multidisciplinary'
      ],
      bloomBoost: ['L5', 'L6'],
    },
  };

  function mapOfflineSemantic(cos, wks) {
    const mappings = cos.map((co) => {
      const text = String(co.statement || '').toLowerCase();
      const matched = [];
      const reasons = [];

      for (const wk of wks) {
        const cfg = WK_LEXICON[wk.id];
        if (!cfg) continue;
        const hits = cfg.keywords.filter((kw) => text.includes(kw));
        if (hits.length > 0) {
          matched.push(wk.id);
          const posStr = (wk.linkedPOs || []).length ? ` -> contributes to ${wk.linkedPOs.join(', ')}` : '';
          reasons.push(`• ${wk.id} (${wk.area}): Addressed via domain concepts [${hits.slice(0, 4).join(', ')}] at Bloom's ${co.bloom} cognitive level${posStr}.`);
        }
      }

      if (matched.length === 0) {
        const fallbackIds = (co.bloom === 'L1' || co.bloom === 'L2') ? ['WK1', 'WK3'] : (co.bloom === 'L3') ? ['WK2', 'WK3'] : ['WK3', 'WK4'];
        fallbackIds.forEach((fId) => {
          const wkObj = wks.find((w) => w.id === fId);
          if (wkObj) {
            matched.push(fId);
            const posStr = (wkObj.linkedPOs || []).length ? ` -> contributes to ${wkObj.linkedPOs.join(', ')}` : '';
            reasons.push(`• ${fId} (${wkObj.area}): Inferred from Bloom's ${co.bloom} cognitive rigor for "${co.statement}"${posStr}.`);
          }
        });
      }

      return {
        coId: co.id,
        wks: wks.map((w) => w.id).filter((id) => matched.includes(id)),
        confidence: matched.length >= 2 ? 'High' : 'Medium',
        reason: reasons.join('\n'),
      };
    });

    return { provider: 'Offline Semantic Analyzer', mappings };
  }

  function buildPrompt(course, cos, wks) {
    const wkList = wks.map((w) => `- ${w.id}: ${w.area} (Links to ${w.linkedPOs.join(', ')})`).join('\n');
    const coList = cos.map((c) => `- ${c.id} [Bloom ${c.bloom}]: ${c.statement}`).join('\n');

    return `You are an Outcome-Based Education (OBE / NBA Washington Accord) accreditation specialist.
Map each Course Outcome (CO) below to the appropriate Knowledge and Attitude Profiles (WK1 through WK9) and provide a detailed NBA-audit-ready justification.

Course Context:
- Course Code & Title: ${course.courseCode} — ${course.courseTitle}
- Program / Department: ${course.program} / ${course.department}

Available Knowledge Profiles (WKs):
${wkList}

Course Outcomes (COs):
${coList}

Rules:
1. Only assign WK IDs from WK1..WK9 that are genuinely addressed by the CO statement and Bloom's level.
2. Typically each CO maps to 1 to 4 WKs (be precise, do not over-map).
3. In "reason", provide a detailed multi-point WK-by-WK justification (using bullet lines "• WK# (...): ...") explaining the specific technical/engineering concepts, Bloom's cognitive rigor, and how each mapped WK leads to the linked POs.
4. Return ONLY valid JSON matching this exact schema:
{
  "mappings": [
    {
      "coId": "CO1",
      "wks": ["WK1", "WK2"],
      "confidence": "High",
      "reason": "• WK1 (Natural sciences): ...\\n• WK2 (Math, data analysis, statistics, computing): ..."
    }
  ]
}`;
  }

  function sanitizeMappings(rawJson, cos, wks) {
    const validWkSet = new Set(wks.map((w) => w.id));
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    const list = Array.isArray(parsed?.mappings) ? parsed.mappings : Array.isArray(parsed) ? parsed : [];

    return cos.map((co) => {
      const found = list.find((m) => String(m.coId).trim().toUpperCase() === co.id.toUpperCase());
      const rawWks = Array.isArray(found?.wks) ? found.wks : [];
      const cleanWks = wks
        .map((w) => w.id)
        .filter((id) => rawWks.some((r) => String(r).trim().toUpperCase() === id) && validWkSet.has(id));
      return {
        coId: co.id,
        wks: cleanWks,
        confidence: found?.confidence || 'Medium',
        reason: found?.reason || 'Mapped by AI model',
      };
    });
  }

  function extractJsonBlock(text) {
    const trimmed = String(text || '').trim();
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
    if (fence) return fence[1].trim();
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return trimmed.slice(firstBrace, lastBrace + 1);
    }
    return trimmed;
  }

  async function mapWithGemini({ apiKey, model, course, cos, wks }) {
    if (!apiKey) throw new Error('Please enter your Google Gemini API key.');
    const modelName = model || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const prompt = buildPrompt(course, cos, wks);

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 220)}`);
    }

    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('Empty response from Gemini API.');
    return {
      provider: `Gemini (${modelName})`,
      mappings: sanitizeMappings(extractJsonBlock(text), cos, wks),
    };
  }

  async function mapWithOpenAiCompatible({ apiKey, baseUrl, model, course, cos, wks }) {
    if (!apiKey) throw new Error('Please enter your API key.');
    const endpoint = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '') + '/chat/completions';
    const modelName = model || 'gpt-4o-mini';
    const prompt = buildPrompt(course, cos, wks);

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelName,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'You output strictly valid JSON for NBA Outcome-Based Education mapping.' },
          { role: 'user', content: prompt },
        ],
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`API error (${res.status}): ${errText.slice(0, 220)}`);
    }

    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    if (!text) throw new Error('Empty response from AI API.');
    return {
      provider: `OpenAI-Compatible (${modelName})`,
      mappings: sanitizeMappings(extractJsonBlock(text), cos, wks),
    };
  }

  async function mapWithOllama({ baseUrl, model, course, cos, wks }) {
    const endpoint = (baseUrl || 'http://localhost:11434').replace(/\/+$/, '') + '/api/chat';
    const modelName = model || 'llama3.1';
    const prompt = buildPrompt(course, cos, wks);

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: modelName,
        stream: false,
        format: 'json',
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Ollama error (${res.status}): ${errText.slice(0, 220)}`);
    }

    const data = await res.json();
    const text = data?.message?.content;
    if (!text) throw new Error('Empty response from Ollama.');
    return {
      provider: `Ollama (${modelName})`,
      mappings: sanitizeMappings(extractJsonBlock(text), cos, wks),
    };
  }

  function mapPsosOfflineSemantic(psos, wks, deptContext = '') {
    const deptText = String(deptContext || '').toLowerCase();
    const mappings = (psos || []).map((pso, idx) => {
      const stmtText = String(pso.title || '').toLowerCase();
      const combined = `${stmtText} ${deptText}`;
      const matched = [];
      const reasons = [];

      for (const wk of wks) {
        const cfg = WK_LEXICON[wk.id];
        if (!cfg) continue;
        const stmtHits = cfg.keywords.filter((kw) => stmtText.includes(kw));
        const deptHits = stmtHits.length ? stmtHits : cfg.keywords.filter((kw) => combined.includes(kw));
        if (deptHits.length > 0) {
          matched.push(wk.id);
          reasons.push(`• ${wk.id} (${wk.area}): AI matched [${deptHits.slice(0, 3).join(', ')}] from ${pso.id}${deptText ? ` (${deptContext})` : ''}.`);
        }
      }

      if (matched.length < 2) {
        const defaults = idx % 2 === 0 ? ['WK2', 'WK3', 'WK4', 'WK6'] : ['WK5', 'WK7', 'WK8', 'WK9'];
        defaults.forEach((fId) => {
          if (!matched.includes(fId)) {
            const wkObj = wks.find((w) => w.id === fId);
            if (wkObj) {
              matched.push(fId);
              reasons.push(`• ${fId} (${wkObj.area}): Inferred by AI semantic analyzer for ${pso.id} (${deptContext || 'Engineering'}).`);
            }
          }
        });
      }

      return {
        psoId: pso.id,
        wks: wks.map((w) => w.id).filter((id) => matched.includes(id)),
        confidence: 'High',
        reason: reasons.join('\n'),
      };
    });

    return { provider: 'Offline Semantic AI (PSO Mapper)', mappings };
  }

  function buildPsoPrompt(course, psos, wks) {
    const wkList = wks.map((w) => `- ${w.id}: ${w.area} (Links to ${w.linkedPOs.join(', ')})`).join('\n');
    const psoList = psos.map((p) => `- ${p.id}: ${p.title}`).join('\n');
    const deptName = course.department === 'Other' ? (course.customDepartment || 'Other Engineering') : course.department;

    return `You are an NBA Outcome-Based Education (OBE / Washington Accord) specialist.
Map each Program Specific Outcome (PSO) of the department "${deptName}" (${course.program}) to the relevant Knowledge Profiles (WK1..WK9).

Available Knowledge Profiles (WKs):
${wkList}

Program Specific Outcomes (PSOs):
${psoList}

Return ONLY valid JSON matching:
{
  "mappings": [
    { "psoId": "PSO1", "wks": ["WK2", "WK3", "WK4", "WK6"], "confidence": "High", "reason": "..." }
  ]
}`;
  }

  function sanitizePsoMappings(rawJson, psos, wks) {
    const validWkSet = new Set(wks.map((w) => w.id));
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    const list = Array.isArray(parsed?.mappings) ? parsed.mappings : Array.isArray(parsed) ? parsed : [];
    return psos.map((pso) => {
      const found = list.find((m) => String(m.psoId || m.id || '').trim().toUpperCase() === pso.id.toUpperCase());
      const rawWks = Array.isArray(found?.wks) ? found.wks : [];
      const cleanWks = wks.map((w) => w.id).filter((id) => rawWks.some((r) => String(r).trim().toUpperCase() === id) && validWkSet.has(id));
      return {
        psoId: pso.id,
        wks: cleanWks,
        confidence: found?.confidence || 'Medium',
        reason: found?.reason || 'Mapped by AI model',
      };
    });
  }

  async function runAiPsoMapping(config) {
    const { provider, apiKey, baseUrl, model, course, psos, wks } = config;
    const deptName = course.department === 'Other' ? (course.customDepartment || 'Other Engineering') : course.department;
    if (!provider || provider === 'offline') {
      return mapPsosOfflineSemantic(psos, wks, deptName);
    }
    const prompt = buildPsoPrompt(course, psos, wks);
    if (provider === 'gemini') {
      if (!apiKey) throw new Error('Please enter your Google Gemini API key.');
      const modelName = model || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.1, responseMimeType: 'application/json' } }),
      });
      if (!res.ok) throw new Error(`Gemini API error (${res.status}): ${(await res.text()).slice(0, 220)}`);
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error('Empty response from Gemini API.');
      return { provider: `Gemini (${modelName})`, mappings: sanitizePsoMappings(extractJsonBlock(text), psos, wks) };
    }
    if (provider === 'openai') {
      if (!apiKey) throw new Error('Please enter your API key.');
      const endpoint = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '') + '/chat/completions';
      const modelName = model || 'gpt-4o-mini';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: modelName, temperature: 0.1, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] }),
      });
      if (!res.ok) throw new Error(`API error (${res.status}): ${(await res.text()).slice(0, 220)}`);
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content;
      if (!text) throw new Error('Empty response from AI API.');
      return { provider: `OpenAI-Compatible (${modelName})`, mappings: sanitizePsoMappings(extractJsonBlock(text), psos, wks) };
    }
    if (provider === 'ollama') {
      const endpoint = (baseUrl || 'http://localhost:11434').replace(/\/+$/, '') + '/api/chat';
      const modelName = model || 'llama3.1';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: modelName, stream: false, format: 'json', messages: [{ role: 'user', content: prompt }] }),
      });
      if (!res.ok) throw new Error(`Ollama error (${res.status}): ${(await res.text()).slice(0, 220)}`);
      const data = await res.json();
      const text = data?.message?.content;
      if (!text) throw new Error('Empty response from Ollama.');
      return { provider: `Ollama (${modelName})`, mappings: sanitizePsoMappings(extractJsonBlock(text), psos, wks) };
    }
    return mapPsosOfflineSemantic(psos, wks, deptName);
  }

  function generateCoRemarksOffline(cos, evalResult, syllabusText = '') {
    const coSummary = evalResult?.coSummary || {};
    const out = {};
    const cleanSnippet = (co) => {
      const words = String(co.statement || '').replace(/[^\w\s-]/g, ' ').trim().split(/\s+/).filter((w) => w.length > 3);
      return words.slice(0, 4).join(' ') || 'core syllabus topics';
    };

    (cos || []).forEach((co) => {
      const r = coSummary[co.id] || {};
      const topicDesc = cleanSnippet(co);

      if (r.overallLevel === null || r.overallLevel === undefined || r.attained === null) {
        out[co.id] = `Pending marks or CES survey data for ${co.id} (${co.bloom || 'L3'}).`;
        return;
      }

      const cieStr = r.cieLevel !== null && r.cieLevel !== undefined ? `L${r.cieLevel.toFixed(1).replace(/\.0$/, '')}` : '—';
      const caaStr = r.caaLevel !== null && r.caaLevel !== undefined ? `L${r.caaLevel.toFixed(1).replace(/\.0$/, '')}` : '—';
      const seeStr = r.seeLevel !== null && r.seeLevel !== undefined ? `L${r.seeLevel.toFixed(1).replace(/\.0$/, '')}` : '—';
      const cesStr = r.indirectLevel !== null && r.indirectLevel !== undefined ? `L${r.indirectLevel.toFixed(2)}` : '—';
      const gapStr = `${r.gap >= 0 ? '+' : ''}${r.gap.toFixed(2)}`;

      if (r.attained) {
        const weakestWatch =
          (r.seeLevel !== null && r.seeLevel < r.target) ? ` Reinforce SEE university-pattern numericals (SEE ${seeStr}).` :
          (r.cieLevel !== null && r.cieLevel < r.target) ? ` Strengthen formative CIE practice (CIE ${cieStr}).` :
          ` Maintain current pedagogy and elevate ${topicDesc} case problems (${co.bloom || 'L3'}).`;
        out[co.id] = `Target attained (${r.overallLevel.toFixed(2)} >= ${r.target.toFixed(2)}, gap ${gapStr}; CIE ${cieStr}, CAA ${caaStr}, SEE ${seeStr}, CES ${cesStr}).${weakestWatch}`;
      } else {
        let diag = '';
        if (r.seeLevel !== null && (r.cieLevel === null || r.seeLevel <= r.cieLevel) && r.seeLevel < r.target) {
          diag = `SEE attainment (${seeStr}) trailed internal performance (CIE ${cieStr}, CAA ${caaStr}); conduct remedial tutorials, university previous-paper drills & solved numericals on ${topicDesc}.`;
        } else if (r.cieLevel !== null && r.cieLevel < r.target) {
          diag = `CIE attainment (${cieStr}) fell below target; introduce weekly diagnostic quizzes & guided problem-solving sessions for ${topicDesc}.`;
        } else if (r.caaLevel !== null && r.caaLevel < r.target) {
          diag = `CAA score (${caaStr}) needs improvement; strengthen rubric-guided assignments and peer review on ${topicDesc}.`;
        } else {
          diag = `Reinforce core ${topicDesc} concepts with targeted feedback sessions before final evaluation.`;
        }
        out[co.id] = `Not attained (${r.overallLevel.toFixed(2)} vs target ${r.target.toFixed(2)}, gap ${gapStr}). ${diag}`;
      }
    });

    return out;
  }

  function generatePoRemarksOffline(outcomes, cos, evalResult) {
    const coSummary = evalResult?.coSummary || {};
    const coPoMatrix = evalResult?.coPoMatrix || {};
    const coPsoMatrix = evalResult?.coPsoMatrix || {};
    const out = {};

    (outcomes || []).forEach((p) => {
      if (p.overallAttainment === null || p.overallAttainment === undefined) {
        out[p.id] = `Unmapped to active COs in Syllabus/CO Matrix; review ${p.id} alignment if addressed in syllabus.`;
        return;
      }

      const isPso = /^PSO/i.test(p.id);
      const mat = isPso ? coPsoMatrix : coPoMatrix;
      const contribCos = (cos || [])
        .map((co) => ({
          id: co.id,
          m: mat[`${co.id}:${p.id}`]?.effectiveLevel || 0,
          att: coSummary[co.id]?.overallLevel ?? null,
          target: coSummary[co.id]?.target ?? p.target,
        }))
        .filter((x) => x.m > 0);

      const mappedCoStr = contribCos.length ? contribCos.map((x) => `${x.id}(${x.m})`).join(', ') : 'mapped COs';
      const corrStr = p.mappingAvg !== null ? p.mappingAvg.toFixed(2) : '—';
      const gapStr = `${p.gap >= 0 ? '+' : ''}${p.gap.toFixed(2)}`;

      if (p.attained) {
        const strongCos = contribCos.filter((x) => x.att !== null && x.att >= x.target).map((x) => x.id).slice(0, 3);
        const coNote = strongCos.length ? ` Led by ${strongCos.join(', ')}.` : '';
        out[p.id] = `Attained (${p.overallAttainment.toFixed(2)} >= ${p.target.toFixed(2)}, gap ${gapStr}; avg corr. ${corrStr} via ${mappedCoStr}).${coNote} Sustain via integrated mini-projects & labs.`;
      } else {
        const weakCos = contribCos
          .filter((x) => x.att === null || x.att < x.target)
          .sort((a, b) => (a.att ?? 0) - (b.att ?? 0))
          .map((x) => `${x.id}${x.att !== null ? ` (${x.att.toFixed(2)})` : ''}`)
          .slice(0, 3);
        const focusNote = weakCos.length
          ? ` Remediate weak contributing COs (${weakCos.join(', ')}) through targeted assignments & simulation/case exercises.`
          : ` Add targeted syllabus exercises covering ${p.id}.`;
        out[p.id] = `Below target (${p.overallAttainment.toFixed(2)} vs ${p.target.toFixed(2)}, gap ${gapStr}; avg corr. ${corrStr} via ${mappedCoStr}).${focusNote}`;
      }
    });

    return out;
  }

  async function runAiRemarksGeneration({ provider, apiKey, baseUrl, model, course, cos, outcomes, evalResult }) {
    const offlineCo = generateCoRemarksOffline(cos, evalResult, course?.syllabusText || '');
    const offlinePo = generatePoRemarksOffline(outcomes, cos, evalResult);

    if (!provider || provider === 'offline') {
      return { provider: 'Offline Semantic AI', coRemarks: offlineCo, poRemarks: offlinePo };
    }

    const coData = (cos || []).map((co) => {
      const r = evalResult?.coSummary?.[co.id] || {};
      return {
        coId: co.id,
        statement: co.statement,
        bloom: co.bloom,
        cieLevel: r.cieLevel,
        caaLevel: r.caaLevel,
        seeLevel: r.seeLevel,
        directLevel: r.directLevel,
        indirectLevel: r.indirectLevel,
        overallLevel: r.overallLevel,
        target: r.target,
        gap: r.gap,
        status: r.attained === null ? 'No Data' : r.attained ? 'Attained' : 'Not Attained',
      };
    });

    const poData = (outcomes || []).map((p) => ({
      id: p.id,
      title: p.title,
      avgCorr: p.mappingAvg,
      direct: p.directAttainment,
      indirect: p.indirectAttainment,
      overall: p.overallAttainment,
      target: p.target,
      gap: p.gap,
      status: p.overallAttainment === null ? 'Unmapped' : p.attained ? 'Attained' : 'Not Attained',
    }));

    const prompt = `You are an NBA Outcome-Based Education quality audit expert reviewing "${course.courseCode} — ${course.courseTitle}".
Generate concise, editable, actionable faculty "Action Plan / Remarks" strictly grounded in the preceding numeric fields for each CO and PO/PSO row.
Keep each remark 1 to 2 sentences mentioning key numbers/gaps and concrete academic actions (remedial tutorials, numerical drills, labs, case studies).

CO Attainment Rows:
${JSON.stringify(coData, null, 2)}

PO & PSO Attainment Rows:
${JSON.stringify(poData, null, 2)}

Return ONLY valid JSON:
{
  "coRemarks": { "CO1": "...", "CO2": "..." },
  "poRemarks": { "PO1": "...", "PSO1": "..." }
}`;

    let rawText = '';
    let providerLabel = provider;
    if (provider === 'gemini') {
      if (!apiKey) throw new Error('Please enter your Google Gemini API key.');
      const modelName = model || 'gemini-2.5-flash';
      providerLabel = `Gemini (${modelName})`;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, responseMimeType: 'application/json' } }),
      });
      if (!res.ok) throw new Error(`Gemini API error (${res.status}): ${(await res.text()).slice(0, 220)}`);
      const data = await res.json();
      rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } else if (provider === 'openai') {
      if (!apiKey) throw new Error('Please enter your API key.');
      const modelName = model || 'gpt-4o-mini';
      providerLabel = `OpenAI-Compatible (${modelName})`;
      const endpoint = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '') + '/chat/completions';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: modelName, temperature: 0.2, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] }),
      });
      if (!res.ok) throw new Error(`API error (${res.status}): ${(await res.text()).slice(0, 220)}`);
      const data = await res.json();
      rawText = data?.choices?.[0]?.message?.content || '';
    } else if (provider === 'ollama') {
      const modelName = model || 'llama3.1';
      providerLabel = `Ollama (${modelName})`;
      const endpoint = (baseUrl || 'http://localhost:11434').replace(/\/+$/, '') + '/api/chat';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: modelName, stream: false, format: 'json', messages: [{ role: 'user', content: prompt }] }),
      });
      if (!res.ok) throw new Error(`Ollama error (${res.status}): ${(await res.text()).slice(0, 220)}`);
      const data = await res.json();
      rawText = data?.message?.content || '';
    }

    const parsed = JSON.parse(extractJsonBlock(rawText));
    return {
      provider: providerLabel,
      coRemarks: { ...offlineCo, ...(parsed?.coRemarks || {}) },
      poRemarks: { ...offlinePo, ...(parsed?.poRemarks || {}) },
    };
  }

  const OUTCOME_PLAYBOOKS = {
    PO1: { label: 'Engineering Knowledge', action: 'Reinforce foundational derivations via guided tutorial sheets, concept tests, and worked numerical banks.' },
    PO2: { label: 'Problem Analysis', action: 'Introduce multi-constraint analytical problem sets, fault/case diagnostics, and structured first-principles modeling.' },
    PO3: { label: 'Design & Development of Solutions', action: 'Embed open-ended design assignments with realistic safety, cost, and performance specifications.' },
    PO4: { label: 'Conduct Investigations of Complex Problems', action: 'Strengthen design-of-experiments (DOE) lab protocols, error/uncertainty analysis, and instrumentation interpretation.' },
    PO5: { label: 'Modern Tool Usage', action: 'Expand hands-on simulation/software tool workshops (MATLAB, Simulink, CAD, Python, Spice) with tool-competency rubrics.' },
    PO6: { label: 'Engineer & The World', action: 'Integrate societal safety codes, regulatory compliance case studies, and public-impact technical reflections.' },
    PO7: { label: 'Ethics / Sustainability', action: 'Add sustainable design criteria, energy/resource efficiency metrics, and life-cycle environmental assessment mini-tasks.' },
    PO8: { label: 'Individual & Collaborative Team Work', action: 'Use structured team micro-projects with peer-assessment rubrics, engineering ethics checks, and shared accountability.' },
    PO9: { label: 'Communication', action: 'Mandate IEEE-format lab/project reports, structured technical seminars, and oral viva presentation rubrics.' },
    PO10: { label: 'Project Management & Finance', action: 'Incorporate structured technical communication/seminar critiques alongside CPM/PERT scheduling & BOM cost estimation.' },
    PO11: { label: 'Life-Long Learning', action: 'Assign literature-review critiques of recent IEEE/ACM articles, self-study MOOCs, and emerging technology seminars.' },
  };

  function playbookForOutcome(code, title) {
    const up = String(code || '').toUpperCase();
    if (OUTCOME_PLAYBOOKS[up]) return OUTCOME_PLAYBOOKS[up];
    if (up.startsWith('PSO')) {
      return {
        label: title || up,
        action: `Conduct domain-specific studio labs, capstone design reviews, and industry practitioner workshops targeting ${up}.`,
      };
    }
    return {
      label: title || up,
      action: `Integrate targeted problem-solving tasks, rubric-based assessments, and applied mini-projects for ${up}.`,
    };
  }

  function generatePoPsoInsightsOffline({ scope = 'program', contextLabel = '', target = 2.0, outcomes = [] }) {
    const valid = (outcomes || []).filter((o) => o && o.overall !== null && o.overall !== undefined && !Number.isNaN(Number(o.overall)));
    const poList = valid.filter((o) => !String(o.code).toUpperCase().startsWith('PSO'));
    const psoList = valid.filter((o) => String(o.code).toUpperCase().startsWith('PSO'));

    const isMet = (o) => {
      const ov = Number(o.overall);
      const tg = Number(o.target ?? target);
      return ov >= tg;
    };

    const metOutcomes = valid.filter(isMet);
    const flaggedOutcomes = valid.filter((o) => !isMet(o)).sort((a, b) => (Number(a.overall) - Number(a.target ?? target)) - (Number(b.overall) - Number(b.target ?? target)));
    const metPos = poList.filter(isMet);
    const metPsos = psoList.filter(isMet);
    const avgOverall = valid.length ? (valid.reduce((s, o) => s + Number(o.overall), 0) / valid.length) : 0;

    const sortedByVal = [...valid].sort((a, b) => Number(b.overall) - Number(a.overall));
    const topStr = sortedByVal.slice(0, 3).map((o) => `${o.code} (${Number(o.overall).toFixed(2)})`).join(', ');
    const weakStr = flaggedOutcomes.map((o) => `${o.code} (${Number(o.overall).toFixed(2)}, gap +${Math.abs(Number(o.target ?? target) - Number(o.overall)).toFixed(2)})`).join(', ');

    const directVsIndirectNotes = valid
      .filter((o) => o.direct !== null && o.direct !== undefined && o.indirect !== null && o.indirect !== undefined && Math.abs(Number(o.direct) - Number(o.indirect)) >= 0.25)
      .slice(0, 2)
      .map((o) => `${o.code} (Direct ${Number(o.direct).toFixed(2)} vs Indirect ${Number(o.indirect).toFixed(2)})`);

    const concParts = [];
    if (valid.length === 0) {
      concParts.push(`No mapped PO or PSO attainment data is available yet for ${contextLabel || 'this assessment'}. Map outcomes or submit course results to generate AI conclusions.`);
    } else {
      concParts.push(
        `${scope === 'course' ? 'Course-level' : 'Program-level'} evaluation for ${contextLabel || 'the active cohort'} achieved an overall mean outcome attainment of ${avgOverall.toFixed(2)}/3.00 against target ${Number(target).toFixed(2)}.`
      );
      concParts.push(
        `${metPos.length}/${poList.length} Program Outcomes (POs) and ${metPsos.length}/${psoList.length} Program Specific Outcomes (PSOs) met or exceeded the target benchmark${topStr ? `, led by ${topStr}` : ''}.`
      );
      if (flaggedOutcomes.length > 0) {
        concParts.push(
          `${flaggedOutcomes.length} outcome(s) fell below target and require Criterion 8 continuous-improvement intervention: ${weakStr}.`
        );
      } else {
        concParts.push('All evaluated POs and PSOs successfully met their attainment targets; sustain momentum through advanced industry-aligned mini-projects and continuous rubric audits.');
      }
      if (directVsIndirectNotes.length > 0) {
        concParts.push(`Notable Direct-to-Indirect survey divergence observed in ${directVsIndirectNotes.join(' and ')}, indicating a need to align assessment rigor with stakeholder feedback.`);
      }
    }

    const suggestions = [...valid]
      .sort((a, b) => {
        const aFlag = isMet(a) ? 1 : 0;
        const bFlag = isMet(b) ? 1 : 0;
        if (aFlag !== bFlag) return aFlag - bFlag;
        return Number(a.overall) - Number(b.overall);
      })
      .map((o) => {
        const ov = Number(o.overall);
        const tg = Number(o.target ?? target);
        const gap = Number((tg - ov).toFixed(2));
        const met = gap <= 0;
        const pb = playbookForOutcome(o.code, o.title);
        const contrib = o.contributors ? ` Weak contributors: ${o.contributors}.` : '';
        const marginNote = (!met)
          ? `Gap of +${gap.toFixed(2)} (${ov.toFixed(2)} vs ${tg.toFixed(2)}).${contrib} Recommended action: ${pb.action}`
          : (gap > -0.20)
            ? `Marginally attained (${ov.toFixed(2)} vs ${tg.toFixed(2)}). Strengthen buffer via added case drills & formative quizzes aligned to ${pb.label}.`
            : `Strongly attained (${ov.toFixed(2)} >= ${tg.toFixed(2)}). Benchmark best practices and sustain via advanced capstone/industry tasks.`;

        return {
          code: o.code,
          type: String(o.code).toUpperCase().startsWith('PSO') ? 'PSO' : 'PO',
          overall: Number(ov.toFixed(2)),
          target: Number(tg.toFixed(2)),
          gap,
          status: met ? 'Met' : 'Not met',
          priority: !met ? 'High Priority (Gap > 0)' : (gap > -0.20 ? 'Monitor (Marginal)' : 'Sustain'),
          contributors: o.contributors || '—',
          suggestion: marginNote,
        };
      });

    return {
      provider: 'Built-in Offline Semantic AI',
      conclusion: concParts.join(' '),
      suggestions,
    };
  }

  async function runAiPoPsoInsights({ provider = 'offline', apiKey = '', baseUrl = '', model = '', scope = 'program', contextLabel = '', target = 2.0, outcomes = [] }) {
    const offline = generatePoPsoInsightsOffline({ scope, contextLabel, target, outcomes });
    if (!provider || provider === 'offline') {
      return offline;
    }

    const prompt = `You are an NBA Outcome-Based Education (Tier-I SAR) accreditation advisor analyzing ${scope === 'course' ? 'course-level' : 'program-level'} PO and PSO attainment for "${contextLabel}".
Provide:
1) An executive Conclusion (3-4 sentences citing actual attainment counts, strongest outcomes, and flagged below-target outcomes).
2) Specific, actionable academic improvement suggestions for each PO/PSO (especially flagged Not met outcomes with Gap > 0).

Outcome Data:
${JSON.stringify(outcomes, null, 2)}

Return ONLY valid JSON matching:
{
  "conclusion": "Executive conclusion paragraph...",
  "suggestions": {
    "PO1": "Specific recommendation...",
    "PO7": "Specific bridge course / curriculum action..."
  }
}`;

    let rawText = '';
    let providerLabel = provider;
    if (provider === 'gemini') {
      if (!apiKey) throw new Error('Please enter your Google Gemini API key.');
      const modelName = model || 'gemini-2.5-flash';
      providerLabel = `Gemini (${modelName})`;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, responseMimeType: 'application/json' } }),
      });
      if (!res.ok) throw new Error(`Gemini API error (${res.status}): ${(await res.text()).slice(0, 220)}`);
      const data = await res.json();
      rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } else if (provider === 'openai') {
      if (!apiKey) throw new Error('Please enter your API key.');
      const modelName = model || 'gpt-4o-mini';
      providerLabel = `OpenAI-Compatible (${modelName})`;
      const endpoint = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '') + '/chat/completions';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: modelName, temperature: 0.2, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] }),
      });
      if (!res.ok) throw new Error(`API error (${res.status}): ${(await res.text()).slice(0, 220)}`);
      const data = await res.json();
      rawText = data?.choices?.[0]?.message?.content || '';
    } else if (provider === 'ollama') {
      const modelName = model || 'llama3.1';
      providerLabel = `Ollama (${modelName})`;
      const endpoint = (baseUrl || 'http://localhost:11434').replace(/\/+$/, '') + '/api/chat';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: modelName, stream: false, format: 'json', messages: [{ role: 'user', content: prompt }] }),
      });
      if (!res.ok) throw new Error(`Ollama error (${res.status}): ${(await res.text()).slice(0, 220)}`);
      const data = await res.json();
      rawText = data?.message?.content || '';
    }

    const parsed = JSON.parse(extractJsonBlock(rawText));
    const sugMap = parsed?.suggestions || {};
    return {
      provider: providerLabel,
      conclusion: parsed?.conclusion || offline.conclusion,
      suggestions: offline.suggestions.map((s) => ({
        ...s,
        suggestion: sugMap[s.code] || s.suggestion,
      })),
    };
  }

  // ---------- Syllabus + CO -> PO & PSO Direct Mapping Engine ----------

  const PO_LEXICON = {
    PO1: {
      keywords: [
        'knowledge', 'fundamental', 'principle', 'law', 'theorem', 'theory', 'equation', 'formula', 'derive',
        'derivation', 'mathematical', 'calculus', 'algebra', 'matrix', 'matrices', 'differential', 'phasor',
        'physics', 'chemistry', 'mechanics', 'thermodynamic', 'electromagnetic', 'circuit', 'transmission',
        'signal', 'system', 'structure', 'determine', 'compute', 'calculate', 'model', 'per-unit', 'admittance',
        'impedance', 'power', 'voltage', 'current', 'algorithm', 'data structure', 'database', 'network'
      ],
      bloomCore: ['L1', 'L2', 'L3', 'L4', 'L5'],
    },
    PO2: {
      keywords: [
        'analyze', 'analysis', 'analyse', 'formulate', 'identify', 'evaluate', 'examine', 'solve', 'solution',
        'interpret', 'load flow', 'fault', 'stability', 'regulation', 'efficiency', 'ferranti', 'corona',
        'travelling wave', 'traveling wave', 'bewley', 'lattice', 'swing equation', 'equal area', 'short circuit',
        'symmetrical component', 'newton-raphson', 'gauss-seidel', 'complex', 'differential', 'optimiz', 'error',
        'diagnos', 'compare', 'estimate', 'steady-state', 'transient', 'problem'
      ],
      bloomCore: ['L3', 'L4', 'L5'],
    },
    PO3: {
      keywords: [
        'design', 'develop', 'synthes', 'construct', 'architecture', 'plan', 'create', 'specify', 'select',
        'compensation', 'rating', 'circuit breaker', 'protection', 'mitigat', 'reliable', 'specification',
        'layout', 'prototype', 'system component', 'module', 'application', 'controller', 'process'
      ],
      bloomCore: ['L4', 'L5', 'L6'],
    },
    PO4: {
      keywords: [
        'investigate', 'investigation', 'experiment', 'experimental', 'lab', 'laboratory', 'testing', 'test',
        'validat', 'verify', 'verification', 'research', 'fault', 'unbalanced', 'unsymmetrical', 'critical clearing',
        'stability margin', 'simulation study', 'step-by-step', 'numerical', 'parametric', 'case study', 'benchmark'
      ],
      bloomCore: ['L4', 'L5', 'L6'],
    },
    PO5: {
      keywords: [
        'tool', 'modern tool', 'software', 'simulat', 'matlab', 'simulink', 'etap', 'mipower', 'pss', 'python',
        'java', 'c++', 'cad', 'cam', 'cae', 'verilog', 'vhdl', 'spice', 'comput', 'matrix', 'gauss-seidel',
        'newton-raphson', 'fdlf', 'fast decoupled', 'iterative', 'api', 'framework', 'ide', 'automation',
        'cloud', 'machine learning', 'deep learning', 'digital', 'algorithm'
      ],
      bloomCore: ['L3', 'L4', 'L5', 'L6'],
    },
    PO6: {
      keywords: [
        'society', 'societal', 'sustainab', 'environment', 'green', 'renewable', 'clean energy', 'grid',
        'public', 'safety', 'health', 'legal', 'regulation', 'standard', 'code', 'ieee', 'iec', 'cea', 'is code',
        'reliability', 'blackout', 'security', 'resource', 'energy efficiency', 'loss', 'emission', 'welfare'
      ],
      bloomCore: ['L4', 'L5', 'L6'],
    },
    PO7: {
      keywords: [
        'ethic', 'ethical', 'ethics', 'integrity', 'plagiarism', 'professionalism', 'responsibility', 'norm',
        'code of conduct', 'fairness', 'bias', 'privacy', 'compliance', 'honesty', 'accountability'
      ],
      bloomCore: ['L3', 'L4', 'L5', 'L6'],
    },
    PO8: {
      keywords: [
        'team', 'teamwork', 'individual', 'group', 'collaborat', 'multidisciplinary', 'peer', 'leadership',
        'caa', 'mini-project', 'project work', 'activity', 'seminar', 'workshop'
      ],
      bloomCore: ['L3', 'L4', 'L5', 'L6'],
    },
    PO9: {
      keywords: [
        'communicat', 'report', 'reporting', 'documentation', 'present', 'presentation', 'diagram', 'single-line',
        'technical writing', 'viva', 'explain', 'illustrate', 'oral', 'written', 'visualize'
      ],
      bloomCore: ['L2', 'L3', 'L4', 'L5', 'L6'],
    },
    PO10: {
      keywords: [
        'project management', 'management', 'finance', 'financial', 'cost', 'budget', 'economic', 'schedule',
        'timeline', 'planning', 'resource allocation', 'execution', 'feasibility', 'life-cycle cost'
      ],
      bloomCore: ['L4', 'L5', 'L6'],
    },
    PO11: {
      keywords: [
        'life-long', 'lifelong', 'continuous learning', 'independent', 'self-directed', 'emerging', 'state-of-the-art',
        'latest standard', 'ieee', 'cea', 'evolving', 'literature', 'self-study', 'modern', 'future', 'adapt'
      ],
      bloomCore: ['L4', 'L5', 'L6'],
    },
  };

  function parseSyllabusUnits(syllabusText) {
    const raw = String(syllabusText || '').trim();
    if (!raw) return [];
    const lines = raw.split(/\r?\n/);
    const headingRe = /^\s*(?:UNIT|MODULE|CHAPTER|PART|WEEK)\s*[-:\s.]*(?:[IVXLCD]+|\d+)\b/i;
    const units = [];
    let current = null;

    lines.forEach((line) => {
      const clean = line.trim();
      if (!clean) return;
      if (headingRe.test(clean)) {
        if (current) units.push(current);
        current = { heading: clean, body: '' };
      } else if (!current) {
        current = { heading: 'Course Syllabus', body: clean };
      } else {
        current.body = current.body ? `${current.body} ${clean}` : clean;
      }
    });
    if (current) units.push(current);
    return units;
  }

  function tokenizeMeaningfulWords(text) {
    const stop = new Set([
      'about', 'above', 'after', 'among', 'analysis', 'apply', 'based', 'between', 'concept', 'concepts',
      'course', 'define', 'describe', 'determine', 'engineering', 'evaluate', 'explain', 'for', 'from',
      'into', 'level', 'method', 'methods', 'outcome', 'outcomes', 'problems', 'study', 'studies',
      'student', 'students', 'syllabus', 'system', 'systems', 'their', 'these', 'those', 'through', 'understand',
      'using', 'with', 'without', 'which', 'where', 'when',
    ]);
    return Array.from(new Set(
      String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9_/-]+/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !stop.has(w))
    ));
  }

  function pickRelevantSyllabusSlice(co, coIdx, units, fullSyllabusText) {
    const cleanFull = String(fullSyllabusText || '').trim();
    if (!units || units.length === 0) {
      return {
        label: cleanFull ? 'Complete Syllabus' : 'CO Statement Only',
        text: cleanFull,
      };
    }

    // Content-driven unit matching purely from CO statement & syllabus units
    // (No compulsory CO# -> Unit lock; same CO statement + BTL always yields identical unit slice & justification)
    const coTokens = tokenizeMeaningfulWords(co.statement);
    const scored = units.map((u, uIdx) => {
      const hay = `${u.heading} ${u.body}`.toLowerCase();
      let score = 0;
      coTokens.forEach((tok) => {
        if (hay.includes(tok)) score += 2;
      });
      return { u, uIdx, score };
    });

    const maxScore = Math.max(0, ...scored.map((x) => x.score));
    const matchedUnitsCount = scored.filter((x) => x.score >= 2).length;
    const isBroadOverview =
      /\b(complete|entire|overall|comprehensive|fundamental concepts|all units|principles of|overview)\b/i.test(co.statement || '') ||
      (matchedUnitsCount >= Math.max(3, Math.ceil(units.length * 0.6)) && maxScore <= 6) ||
      maxScore === 0;

    if (isBroadOverview) {
      return {
        label: `Complete Syllabus (${units.length} Unit${units.length > 1 ? 's' : ''})`,
        text: units.map((u) => `${u.heading} ${u.body}`).join('\n') || cleanFull,
      };
    }

    const sorted = [...scored].sort((a, b) => (b.score - a.score) || (a.uIdx - b.uIdx));
    const primary = sorted[0].u;
    const related = sorted
      .slice(1)
      .filter((x) => x.score >= 2 && x.score >= Math.max(2, sorted[0].score * 0.45))
      .slice(0, 2)
      .map((x) => x.u);

    const chosen = [primary, ...related];
    const primaryTag = primary.heading.slice(0, 48);
    const label = related.length
      ? `${primaryTag} + Related Units (${related.map((u) => u.heading.split(/[:\-]/)[0].trim()).join(', ')})`
      : `${primaryTag}`;

    return {
      label,
      text: chosen.map((u) => `${u.heading} ${u.body}`).join('\n'),
    };
  }

  function scoreToLevel(score, bloom, { allowLowThreshold = 1, medThreshold = 3.5, highThreshold = 6.5 } = {}) {
    if (score >= highThreshold) return 3;
    if (score >= medThreshold) return 2;
    if (score >= allowLowThreshold) return 1;
    return 0;
  }

  function mapCosToOutcomesFromSyllabusOffline({ course = {}, syllabusText = '', cos = [], pos = [], psos = [] }) {
    const rawSyllabus = String(syllabusText || course.syllabusText || '').trim();
    const units = parseSyllabusUnits(rawSyllabus);
    const deptCtx = String(course.department === 'Other' ? (course.customDepartment || '') : (course.department || '')).toLowerCase();
    const courseCtx = `${course.courseTitle || ''} ${course.program || ''} ${deptCtx}`.toLowerCase();

    const poMap = {};
    const psoMap = {};
    const justifications = {};
    const coDetails = [];

    (cos || []).forEach((co, coIdx) => {
      const coText = String(co.statement || '').toLowerCase();
      const slice = pickRelevantSyllabusSlice(co, coIdx, units, rawSyllabus);
      const sylText = String(slice.text || rawSyllabus).toLowerCase();
      const bloom = co.bloom || 'L3';
      const mappedPoSummary = [];
      const mappedPsoSummary = [];
      const matchedConceptsAll = new Set();

      (pos || []).forEach((po) => {
        const lex = PO_LEXICON[po.id] || { keywords: tokenizeMeaningfulWords(`${po.title} ${po.description || ''}`), bloomCore: ['L3', 'L4', 'L5'] };
        const extraTitleWords = tokenizeMeaningfulWords(`${po.title} ${po.description || ''}`);
        const keywords = Array.from(new Set([...(lex.keywords || []), ...extraTitleWords]));

        const coHits = keywords.filter((kw) => coText.includes(kw));
        const sylHits = keywords.filter((kw) => !coHits.includes(kw) && sylText.includes(kw));
        const allHits = [...coHits, ...sylHits];
        allHits.slice(0, 3).forEach((h) => matchedConceptsAll.add(h));

        let rawScore = coHits.length * 2.2 + Math.min(4, sylHits.length) * 1.1;
        if (allHits.length > 0 && (lex.bloomCore || []).includes(bloom)) rawScore += 1.1;
        // Core technical engineering outcomes naturally carry baseline rigor when problem-solving is in higher Bloom
        if ((po.id === 'PO1' || po.id === 'PO2') && allHits.length > 0 && ['L3', 'L4', 'L5', 'L6'].includes(bloom)) rawScore += 1.5;

        const lvl = scoreToLevel(rawScore, bloom, {
          allowLowThreshold: 1.5,
          medThreshold: 3.6,
          highThreshold: 6.4,
        });
        poMap[`${co.id}:${po.id}`] = lvl;
        if (lvl > 0) mappedPoSummary.push(`${po.id}(${lvl})`);
      });

      // Fallback safeguard so a non-empty CO is never completely unmapped to POs
      if (mappedPoSummary.length === 0 && coText.trim() && (pos || []).length > 0) {
        const firstPo = pos[0];
        poMap[`${co.id}:${firstPo.id}`] = 2;
        mappedPoSummary.push(`${firstPo.id}(2)`);
        if (pos[1] && ['L3', 'L4', 'L5', 'L6'].includes(bloom)) {
          poMap[`${co.id}:${pos[1].id}`] = 2;
          mappedPoSummary.push(`${pos[1].id}(2)`);
        }
      }

      (psos || []).forEach((pso) => {
        const psoLower = String(pso.title || '').toLowerCase();
        const domainExtra = [];
        if (/infrastructure|economic|sustainable|modern tools/.test(psoLower)) {
          domainExtra.push('structur', 'concrete', 'steel', 'foundation', 'construction', 'bim', 'cad', 'staad', 'design', 'sustainable', 'econom');
        }
        if (/transportation|traffic|highway|pavement|railway/.test(psoLower)) {
          domainExtra.push('transport', 'highway', 'traffic', 'pavement', 'road', 'survey', 'geometric', 'alignment', 'planning');
        }
        if (/geological|hydrological|hydraulic|water|irrigation/.test(psoLower)) {
          domainExtra.push('geolog', 'hydrolog', 'hydraulic', 'dam', 'canal', 'spillway', 'runoff', 'groundwater', 'fluid', 'open channel');
        }
        if (/thermal|heat|thermodynamic|fluid|refrigerat|ic engine/.test(psoLower)) {
          domainExtra.push('thermal', 'thermodynamic', 'heat', 'steam', 'turbine', 'boiler', 'engine', 'combustion', 'energy', 'laws');
        }
        if (/manufacturing|machining|maintenance|casting|welding|cnc/.test(psoLower)) {
          domainExtra.push('manufactur', 'machining', 'casting', 'welding', 'lathe', 'cnc', 'production', 'maintenance', 'metrology', 'quality');
        }
        if (/mechanical components|assemblies|principles of mechanics/.test(psoLower)) {
          domainExtra.push('mechanics', 'stress', 'strain', 'kinematic', 'dynamic', 'gear', 'shaft', 'bearing', 'spring', 'design', 'cad');
        }
        if (/generation|transmission|distribution|utilization|electric power/.test(psoLower)) {
          domainExtra.push('generation', 'transmission', 'distribution', 'utilization', 'power', 'load flow', 'fault', 'stability', 'line', 'grid', 'bus', 'swing', 'voltage');
        }
        if (/machines|industrial drives|motor|transformer/.test(psoLower)) {
          domainExtra.push('machine', 'motor', 'drive', 'induction', 'synchronous', 'transformer', 'torque', 'speed control', 'breaker', 'relay');
        }
        if (/electronic systems|microprocessor|control systems/.test(psoLower)) {
          domainExtra.push('electronic', 'microprocessor', 'microcontroller', 'control', 'converter', 'inverter', 'digital', 'simulat', 'etap', 'matlab', 'embedded');
        }
        if (/vlsi|embedded control/.test(psoLower)) {
          domainExtra.push('vlsi', 'cmos', 'mosfet', 'hdl', 'verilog', 'fpga', 'embedded', 'microcontroller', 'asic', 'rtl', 'circuit');
        }
        if (/analog and digital communication|communication systems/.test(psoLower)) {
          domainExtra.push('communication', 'analog', 'digital', 'modulation', 'antenna', 'rf', 'microwave', 'channel', 'coding', 'transceiver');
        }
        if (/signal processing/.test(psoLower)) {
          domainExtra.push('signal', 'dsp', 'filter', 'fourier', 'fft', 'z-transform', 'sampling', 'image', 'speech', 'wavelet', 'matlab');
        }
        if (/application software|desktop|web|mobile/.test(psoLower)) {
          domainExtra.push('software', 'application', 'web', 'mobile', 'desktop', 'ui', 'database', 'api', 'react', 'java', 'python', 'test', 'implement');
        }
        if (/systems software|building applications/.test(psoLower)) {
          domainExtra.push('operating system', 'compiler', 'kernel', 'shell', 'assembler', 'linux', 'driver', 'concurrency', 'memory', 'file system');
        }
        if (/organization and architecture|embedded systems|networked systems/.test(psoLower)) {
          domainExtra.push('architecture', 'organization', 'pipeline', 'cache', 'embedded', 'network', 'tcp', 'protocol', 'routing', 'iot');
        }
        if (/multi-disciplinary computing|computing systems and applications/.test(psoLower)) {
          domainExtra.push('algorithm', 'data structure', 'software', 'comput', 'design', 'develop', 'application', 'problem', 'multi-disciplinary');
        }
        if (/machine learning|deep learning|big data/.test(psoLower)) {
          domainExtra.push('machine learning', 'deep learning', 'neural', 'big data', 'regression', 'classification', 'clustering', 'tensorflow', 'pytorch', 'spark', 'ai', 'model');
        }
        if (/cloud computing|natural language processing|iot|robotics|emerging/.test(psoLower)) {
          domainExtra.push('cloud', 'nlp', 'natural language', 'iot', 'robot', 'emerging', 'deploy', 'docker', 'aws', 'transformer', 'llm');
        }
        if (/statistical tools|visualization|interpretation|large data/.test(psoLower)) {
          domainExtra.push('statistic', 'probability', 'visualiz', 'tableau', 'powerbi', 'pandas', 'regression', 'hypothesis', 'chart', 'database', 'sql');
        }
        if (/data science models|extensive data sets|data scientists/.test(psoLower)) {
          domainExtra.push('data science', 'dataset', 'feature', 'machine learning', 'predictive', 'mining', 'warehouse', 'etl', 'analytics', 'python');
        }

        const baseTokens = tokenizeMeaningfulWords(`${pso.title} ${deptCtx}`);
        const allPsoKw = Array.from(new Set([...baseTokens, ...domainExtra]));
        const coHits = allPsoKw.filter((tok) => coText.includes(tok));
        const sylHits = allPsoKw.filter((tok) => !coHits.includes(tok) && sylText.includes(tok));
        const ctxHits = baseTokens.filter((tok) => courseCtx.includes(tok));

        let score = coHits.length * 2.2 + Math.min(5, sylHits.length) * 1.15 + Math.min(2, ctxHits.length) * 0.5;
        if ((coHits.length + sylHits.length) > 0 && ['L3', 'L4', 'L5', 'L6'].includes(bloom)) score += 0.9;

        const lvl = scoreToLevel(score, bloom, {
          allowLowThreshold: 2.0,
          medThreshold: 4.2,
          highThreshold: 6.8,
        });
        psoMap[`${co.id}:${pso.id}`] = lvl;
        if (lvl > 0) mappedPsoSummary.push(`${pso.id}(${lvl})`);
      });

      const conceptsStr = Array.from(matchedConceptsAll).slice(0, 6).join(', ') || 'core domain principles';
      const justText =
        `Syllabus Source: ${slice.label}. Key syllabus/CO concepts [${conceptsStr}] at Bloom's ${bloom} level ` +
        `map to ${mappedPoSummary.join(', ') || 'None'}` +
        `${mappedPsoSummary.length ? ` and ${mappedPsoSummary.join(', ')}` : ''}.`;

      justifications[co.id] = justText;
      coDetails.push({
        coId: co.id,
        syllabusUnit: slice.label,
        confidence: matchedConceptsAll.size >= 3 ? 'High' : 'Medium',
        justification: justText,
      });
    });

    return {
      provider: 'Offline Syllabus & CO Semantic AI',
      unitCount: units.length,
      poMap,
      psoMap,
      justifications,
      coDetails,
    };
  }

  function buildSyllabusMappingPrompt({ course = {}, syllabusText = '', cos = [], pos = [], psos = [] }) {
    const cleanSyllabus = String(syllabusText || course.syllabusText || '').trim().slice(0, 12000) || '(No syllabus text supplied; infer strictly from Course Title & CO statements.)';
    const poList = (pos || []).map((p) => `- ${p.id}: ${p.title}${p.description ? ` — ${p.description}` : ''}`).join('\n');
    const psoList = (psos || []).map((p) => `- ${p.id}: ${p.title}`).join('\n');
    const coList = (cos || []).map((c) => `- ${c.id} [Bloom ${c.bloom || 'L3'}]: ${c.statement}`).join('\n');

    return `You are an NBA (National Board of Accreditation) Outcome-Based Education specialist.
Directly map each Course Outcome (CO) to Program Outcomes (POs) and Program Specific Outcomes (PSOs) with correlation levels 1 (Low), 2 (Moderate), 3 (Strong), or omit / 0 if not genuinely addressed.
DO NOT use Knowledge Profiles (WKs). Ground every mapping level and justification strictly in the uploaded Course Syllabus and CO statements.
Syllabus Coverage Guidelines:
- Generally CO1 spans the Complete Syllabus and CO2–CO6 align with Units 1–5 + related units, but there is NO compulsory rule—any CO may refer to the Complete Syllabus or whichever units match its topic scope.
- CONSISTENCY RULE: If two COs have the exact same CO statement and the same Bloom's Taxonomy Level (BTL), you MUST assign them the exact same PO/PSO mapping levels, unit references, and justification.

Course Context:
- Course: ${course.courseCode || ''} — ${course.courseTitle || ''}
- Department / Program: ${course.department === 'Other' ? (course.customDepartment || 'Other') : (course.department || '')} / ${course.program || ''}

Uploaded Course Syllabus:
"""
${cleanSyllabus}
"""

Program Outcomes (POs):
${poList}

Program Specific Outcomes (PSOs):
${psoList || '(None defined)'}

Course Outcomes (COs):
${coList}

Return ONLY valid JSON matching this exact structure:
{
  "coMappings": [
    {
      "coId": "CO1",
      "poLevels": { "PO1": 3, "PO2": 3, "PO5": 2 },
      "psoLevels": { "PSO1": 3 },
      "confidence": "High",
      "justification": "Syllabus Unit-I (...) covers ... mapping to PO1(3), PO2(3), PSO1(3)."
    }
  ]
}`;
  }

  function sanitizeSyllabusAiResult(rawJson, cos, pos, psos) {
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    const list = Array.isArray(parsed?.coMappings) ? parsed.coMappings : Array.isArray(parsed) ? parsed : [];
    const poMap = {};
    const psoMap = {};
    const justifications = {};
    const coDetails = [];

    (cos || []).forEach((co) => {
      const found = list.find((m) => String(m?.coId || '').trim().toUpperCase() === co.id.toUpperCase()) || {};
      const poLevels = found.poLevels || {};
      const psoLevels = found.psoLevels || {};

      (pos || []).forEach((po) => {
        const rawVal = Number(poLevels[po.id] ?? poLevels[po.id.toUpperCase()] ?? 0);
        poMap[`${co.id}:${po.id}`] = Number.isFinite(rawVal) ? Math.max(0, Math.min(3, Math.round(rawVal))) : 0;
      });
      (psos || []).forEach((pso) => {
        const rawVal = Number(psoLevels[pso.id] ?? psoLevels[pso.id.toUpperCase()] ?? 0);
        psoMap[`${co.id}:${pso.id}`] = Number.isFinite(rawVal) ? Math.max(0, Math.min(3, Math.round(rawVal))) : 0;
      });

      const just = String(found.justification || '').trim() || `Mapped to POs/PSOs from Syllabus & ${co.id}.`;
      justifications[co.id] = just;
      coDetails.push({
        coId: co.id,
        syllabusUnit: 'AI Analyzed Syllabus',
        confidence: found.confidence || 'Medium',
        justification: just,
      });
    });

    return { poMap, psoMap, justifications, coDetails };
  }

  async function runAiSyllabusCoPoMapping({ provider = 'offline', apiKey = '', baseUrl = '', model = '', course = {}, syllabusText = '', cos = [], pos = [], psos = [] }) {
    if (!provider || provider === 'offline') {
      return mapCosToOutcomesFromSyllabusOffline({ course, syllabusText, cos, pos, psos });
    }

    const prompt = buildSyllabusMappingPrompt({ course, syllabusText, cos, pos, psos });
    let rawText = '';
    let providerLabel = provider;

    if (provider === 'gemini') {
      if (!apiKey) throw new Error('Please enter your Google Gemini API key.');
      const modelName = model || 'gemini-2.5-flash';
      providerLabel = `Gemini (${modelName})`;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.15, responseMimeType: 'application/json' },
        }),
      });
      if (!res.ok) throw new Error(`Gemini API error (${res.status}): ${(await res.text()).slice(0, 220)}`);
      const data = await res.json();
      rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } else if (provider === 'openai') {
      if (!apiKey) throw new Error('Please enter your API key.');
      const modelName = model || 'gpt-4o-mini';
      providerLabel = `OpenAI-Compatible (${modelName})`;
      const endpoint = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '') + '/chat/completions';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: modelName,
          temperature: 0.15,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: 'You output strictly valid JSON for Syllabus-based NBA CO-PO/PSO mapping.' },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`API error (${res.status}): ${(await res.text()).slice(0, 220)}`);
      const data = await res.json();
      rawText = data?.choices?.[0]?.message?.content || '';
    } else if (provider === 'ollama') {
      const modelName = model || 'llama3.1';
      providerLabel = `Ollama (${modelName})`;
      const endpoint = (baseUrl || 'http://localhost:11434').replace(/\/+$/, '') + '/api/chat';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: modelName, stream: false, format: 'json', messages: [{ role: 'user', content: prompt }] }),
      });
      if (!res.ok) throw new Error(`Ollama error (${res.status}): ${(await res.text()).slice(0, 220)}`);
      const data = await res.json();
      rawText = data?.message?.content || '';
    }

    if (!rawText) throw new Error(`Empty response from ${providerLabel}.`);
    const clean = sanitizeSyllabusAiResult(extractJsonBlock(rawText), cos, pos, psos);
    return { provider: providerLabel, ...clean };
  }

  async function runAiMapping(config) {
    const { provider } = config;
    if (provider === 'gemini') return mapWithGemini(config);
    if (provider === 'openai') return mapWithOpenAiCompatible(config);
    if (provider === 'ollama') return mapWithOllama(config);
    return mapOfflineSemantic(config.cos, config.wks);
  }

  return {
    parseSyllabusUnits,
    mapCosToOutcomesFromSyllabusOffline,
    runAiSyllabusCoPoMapping,
    runAiMapping,
    mapOfflineSemantic,
    runAiPsoMapping,
    mapPsosOfflineSemantic,
    generateCoRemarksOffline,
    generatePoRemarksOffline,
    runAiRemarksGeneration,
    generatePoPsoInsightsOffline,
    runAiPoPsoInsights,
  };
})();
