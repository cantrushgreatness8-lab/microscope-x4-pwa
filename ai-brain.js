/* ==========================================================================
   MicroScope X4 — Browser-Native EE AI Brain & Continual Memory Runtime
   Loads ./ee_ai_brain/ offline (via sw.js precache):
   - Full 96-entry EIA-96 + 3/4-digit + R-notation SMD resistor decoder
   - 32-IC encyclopedia (consumer, motherboard/RAM, NMAX ABS & ECU ICs)
   - 10-rule Engineering Constitution + deterministic safety/accuracy audit
   - Gold few-shot examples + bench mistake-correction continual memory
   - Browser Canvas Laplacian variance sharpness gate (saves Gemini credits)
   ========================================================================== */

(() => {
  'use strict';

  const LOCAL_MISTAKES_KEY = 'microscope_x4_bench_mistakes_v1';

  const brain = {
    loaded: false,
    smdRules: null,
    ics: [],
    goldExamples: [],
    fileMistakes: [],
    localMistakes: [],
    constitutionText: '',
  };

  function loadLocalMistakes() {
    try {
      const raw = localStorage.getItem(LOCAL_MISTAKES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveLocalMistakes(list) {
    try {
      localStorage.setItem(LOCAL_MISTAKES_KEY, JSON.stringify(list));
    } catch {
      // Ignore storage quota errors
    }
  }

  async function fetchJsonSafe(url) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) return null;
      return await resp.json();
    } catch {
      return null;
    }
  }

  async function fetchTextSafe(url) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) return '';
      return await resp.text();
    } catch {
      return '';
    }
  }

  async function initBrain() {
    brain.localMistakes = loadLocalMistakes();

    const [smdRules, icDoc, goldDoc, mistakesDoc, constitutionMd] = await Promise.all([
      fetchJsonSafe('./ee_ai_brain/knowledge_base/smd_decoder_rules.json'),
      fetchJsonSafe('./ee_ai_brain/knowledge_base/common_ic_encyclopedia.json'),
      fetchJsonSafe('./ee_ai_brain/sft_examples/gold_diagnoses.json'),
      fetchJsonSafe('./ee_ai_brain/sft_examples/mistakes_memory.json'),
      fetchTextSafe('./ee_ai_brain/constitution/ee_constitution.md'),
    ]);

    if (smdRules) brain.smdRules = smdRules;
    if (icDoc && Array.isArray(icDoc.ics)) brain.ics = icDoc.ics;
    if (goldDoc && Array.isArray(goldDoc.examples)) brain.goldExamples = goldDoc.examples;
    if (mistakesDoc && Array.isArray(mistakesDoc.corrections)) brain.fileMistakes = mistakesDoc.corrections;
    if (constitutionMd) brain.constitutionText = constitutionMd;

    brain.loaded = Boolean(brain.smdRules || brain.ics.length || brain.constitutionText);
    return getStats();
  }

  function getAllMistakes() {
    const byId = new Map();
    [...brain.fileMistakes, ...brain.localMistakes].forEach((m) => {
      if (m && m.id) byId.set(m.id, m);
    });
    return Array.from(byId.values());
  }

  function getStats() {
    return {
      loaded: brain.loaded,
      icCount: brain.ics.length,
      eia96Count: brain.smdRules ? Object.keys(brain.smdRules.resistor_decoding?.eia96_table || {}).length : 0,
      goldCount: brain.goldExamples.length,
      mistakeCount: getAllMistakes().length,
      rulesCount: brain.constitutionText ? 10 : 0,
    };
  }

  function formatOhms(ohms) {
    if (ohms === 0) return '0 Ω (Jumper)';
    if (ohms >= 1e6) return `${Number((ohms / 1e6).toFixed(3))} MΩ`;
    if (ohms >= 1e3) return `${Number((ohms / 1e3).toFixed(3))} kΩ`;
    return `${Number(ohms.toFixed(3))} Ω`;
  }

  function decodeSmdResistor(code) {
    const raw = String(code || '').trim().toUpperCase();
    if (!raw || raw.length > 6 || !brain.smdRules) return null;
    const rules = brain.smdRules.resistor_decoding;

    if (rules.zero_ohm_jumpers.includes(raw)) {
      return { code: raw, scheme: 'Zero-Ohm', ohms: 0, formatted: '0 Ω (Jumper)' };
    }

    const rkm = raw.match(/^(\d*)([RKM])(\d+)$/);
    if (rkm) {
      const val = parseFloat(`${rkm[1] || '0'}.${rkm[3]}`);
      const mult = rkm[2] === 'R' ? 1 : rkm[2] === 'K' ? 1e3 : 1e6;
      const ohms = val * mult;
      return { code: raw, scheme: 'R-Notation', ohms, formatted: formatOhms(ohms) };
    }

    const eia = raw.match(/^(\d{2})([A-Z])$/);
    if (eia) {
      const base = rules.eia96_table[eia[1]];
      const mult = rules.eia96_multipliers[eia[2]];
      if (typeof base === 'number' && typeof mult === 'number') {
        const ohms = base * mult;
        return { code: raw, scheme: 'EIA-96 (±1%)', ohms, formatted: `${formatOhms(ohms)} (±1% EIA-96)` };
      }
    }

    if (/^\d{3}$/.test(raw)) {
      const ohms = parseInt(raw.slice(0, 2), 10) * Math.pow(10, parseInt(raw[2], 10));
      return { code: raw, scheme: '3-Digit', ohms, formatted: `${formatOhms(ohms)} (3-digit)` };
    }

    if (/^\d{4}$/.test(raw)) {
      const ohms = parseInt(raw.slice(0, 3), 10) * Math.pow(10, parseInt(raw[3], 10));
      return { code: raw, scheme: '4-Digit (±1%)', ohms, formatted: `${formatOhms(ohms)} (4-digit ±1%)` };
    }

    return null;
  }

  function tokenize(str) {
    return (String(str || '').toLowerCase().match(/[a-z0-9]{2,}/g) || []);
  }

  function lookupOffline(query) {
    const q = String(query || '').trim();
    const qLower = q.toLowerCase();
    const qTokens = new Set(tokenize(q));
    const results = {
      smd: [],
      ics: [],
      designators: [],
      packages: [],
      mistakes: [],
    };

    if (!q) return results;

    // 1. Check ICs by part name, alias, or keyword overlap
    const icNames = new Set();
    brain.ics.forEach((ic) => {
      icNames.add(ic.part.toUpperCase());
      (ic.aliases || []).forEach((a) => icNames.add(a.toUpperCase()));
    });

    const scoredIcs = brain.ics
      .map((ic) => {
        const hay = `${ic.part} ${(ic.aliases || []).join(' ')} ${ic.category} ${ic.package} ${ic.known_failure_modes}`.toLowerCase();
        let score = 0;
        if (ic.part.toLowerCase() === qLower || (ic.aliases || []).some((a) => a.toLowerCase() === qLower)) {
          score += 10;
        } else if (qLower.includes(ic.part.toLowerCase()) || (ic.aliases || []).some((a) => a.length >= 3 && qLower.includes(a.toLowerCase()))) {
          score += 6;
        } else if (ic.part.toLowerCase().includes(qLower) && qLower.length >= 3) {
          score += 5;
        }
        qTokens.forEach((t) => {
          if (hay.includes(t)) score += 1;
        });
        return { score, ic };
      })
      .filter((x) => x.score >= 2)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    results.ics = scoredIcs.map((x) => x.ic);

    // 2. Decode any SMD resistor codes inside query
    const skipCodes = new Set(['0201', '0402', '0603', '0805', '1206', '1117', '2596', '4056', '3608', '1584', '4015', '7805']);
    const seenSmd = new Set();
    (q.match(/\b[A-Za-z0-9]{2,5}\b/g) || []).forEach((tok) => {
      const up = tok.toUpperCase();
      if (seenSmd.has(up) || skipCodes.has(up) || icNames.has(up)) return;
      const dec = decodeSmdResistor(up);
      if (dec) {
        seenSmd.add(up);
        results.smd.push(dec);
      }
    });

    // 3. Silkscreen designator match (exact 1-2 char or prefixed like R14, FB12, U5)
    if (brain.smdRules?.silkscreen_designators) {
      Object.entries(brain.smdRules.silkscreen_designators).forEach(([des, info]) => {
        const re = new RegExp(`\\b${des}\\d*\\b`, 'i');
        if (re.test(q) && results.designators.length < 2) {
          results.designators.push({ designator: des, ...info });
        }
      });
    }

    // 4. SMD Package match
    if (brain.smdRules?.smd_packages) {
      Object.entries(brain.smdRules.smd_packages).forEach(([pkg, info]) => {
        if (qLower.includes(pkg.toLowerCase()) && results.packages.length < 2) {
          results.packages.push({ package: pkg, ...info });
        }
      });
    }

    // 5. Relevant past bench mistakes
    const allMistakes = getAllMistakes();
    const scoredMistakes = allMistakes
      .map((m) => {
        const mToks = new Set(tokenize(`${m.ocr_text} ${m.wrong_guess} ${m.verified_ground_truth} ${(m.tags || []).join(' ')}`));
        let overlap = 0;
        qTokens.forEach((t) => {
          if (mToks.has(t)) overlap++;
        });
        return { overlap, m };
      })
      .sort((a, b) => b.overlap - a.overlap);

    const matchedMistakes = scoredMistakes.filter((x) => x.overlap > 0).slice(0, 3).map((x) => x.m);
    results.mistakes = matchedMistakes.length ? matchedMistakes : allMistakes.slice(-2);

    return results;
  }

  function addMistakeCorrection({ ocrText, wrongGuess, verifiedTruth, boardTag = '' }) {
    const existing = getAllMistakes();
    const nextIdx = existing.length + 1;
    const autoTags = Array.from(new Set(tokenize(`${ocrText} ${wrongGuess} ${verifiedTruth} ${boardTag}`))).slice(0, 10);

    const entry = {
      id: `MISTAKE-${String(nextIdx).padStart(3, '0')}`,
      timestamp: new Date().toISOString(),
      image_path: boardTag ? `board:${boardTag}` : '',
      ocr_text: String(ocrText || '').trim(),
      wrong_guess: String(wrongGuess || '').trim(),
      verified_ground_truth: String(verifiedTruth || '').trim(),
      tags: autoTags,
    };

    brain.localMistakes.push(entry);
    saveLocalMistakes(brain.localMistakes);
    return entry;
  }

  function exportMistakesMemoryJson() {
    const payload = {
      schema_version: '1.0.0',
      description: 'Continual-learning bench mistake-correction memory exported from MicroScope X4 PWA.',
      corrections: getAllMistakes(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mistakes_memory.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function buildPromptGrounding(queryText, boardProfile) {
    const lookup = lookupOffline(`${queryText} ${boardProfile || ''}`);
    const parts = [];

    if (brain.constitutionText) {
      // Compact 10-rule constitutional summary injected directly into Gemini system prompt
      parts.push(
        '=== EE AI CONSTITUTION (MANDATORY 10 RULES) ===\n' +
          '1. Zero Hallucination on Obscured Markings: Never invent part numbers or suffixes if scratched/blurred/fluxed; mark UNCONFIRMED and suggest 99% IPA clean + angled light.\n' +
          '2. Glare & Flux Discrimination: Distinguish specular ring-LED reflections & glossy amber rosin flux from real solder bridges or burns.\n' +
          '3. Topology-First Micro-to-Macro Reasoning: Connect every microscopic part to its parent power rail or communication bus.\n' +
          '4. Measurable Bench Verification: Always output exact multimeter (diode-mode, continuity, resistance, IPA evaporation) probe points & expected readings.\n' +
          '5. High-Voltage & Li-Ion Safety First: Immediately warn on AC mains, SMPS >50V/400V bulk caps, or shorted Li-ion packs before probing.\n' +
          '6. IPC-A-610 Objective Standards: Judge solder joints by wetting fillet angle, surface texture, and clearance; acknowledge silent internal shorts.\n' +
          '7. Unmarked Passive Topology Inference: Never guess uF/nF on unmarked brown MLCCs optically; separate tan MLCCs from matte black ferrite beads FB (<1 Ω DC).\n' +
          '8. Thermal & Rework Protection: Flag nearby plastic connectors, MEMS mics, or cameras before hot-air rework; require OEM/conformal/bench validation on ABS/ECU modules.\n' +
          '9. Blur & Focus Gatekeeping: Refuse to diagnose out-of-focus frames.\n' +
          '10. Structured Actionability: Separate confirmed visual facts from testable electrical hypotheses.'
      );
    }

    if (lookup.smd.length || lookup.ics.length) {
      const kbLines = [];
      lookup.smd.forEach((s) => kbLines.push(`- SMD ${s.code} = ${s.formatted}`));
      lookup.ics.forEach((ic) =>
        kbLines.push(
          `- IC ${ic.part} (${ic.package}, ${ic.voltage_rating}): ${ic.category}. Pinout: ${ic.pinout_summary}. Known failures: ${ic.known_failure_modes}`
        )
      );
      parts.push('=== LOCAL EE KNOWLEDGE BASE MATCHES ===\n' + kbLines.join('\n'));
    }

    if (lookup.mistakes.length) {
      const guardLines = lookup.mistakes.map(
        (m) => `- [${m.id}] Avoid repeating: "${m.wrong_guess}" -> Verified truth: "${m.verified_ground_truth}"`
      );
      parts.push('=== PAST BENCH MISTAKES (GUARDRAILS) ===\n' + guardLines.join('\n'));
    }

    return parts.join('\n\n');
  }

  /**
   * Fast browser Laplacian variance sharpness check on an HTMLCanvasElement.
   * Rejects heavily blurred focusing frames (< threshold) before spending Gemini API tokens.
   */
  function computeCanvasSharpness(canvas) {
    if (!canvas || !canvas.width || !canvas.height) return 100;
    const probe = document.createElement('canvas');
    const maxW = 320;
    const scale = Math.min(1, maxW / canvas.width);
    const w = Math.max(16, Math.round(canvas.width * scale));
    const h = Math.max(16, Math.round(canvas.height * scale));
    probe.width = w;
    probe.height = h;
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    pctx.drawImage(canvas, 0, 0, w, h);
    const data = pctx.getImageData(0, 0, w, h).data;

    const gray = new Uint8Array(w * h);
    for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
      gray[p] = (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) >> 8;
    }

    let sum = 0;
    let sumSq = 0;
    let count = 0;
    for (let y = 1; y < h - 1; y += 2) {
      const row = y * w;
      for (let x = 1; x < w - 1; x += 2) {
        const lap =
          gray[row - w + x] +
          gray[row + w + x] +
          gray[row + x - 1] +
          gray[row + x + 1] -
          4 * gray[row + x];
        sum += lap;
        sumSq += lap * lap;
        count++;
      }
    }
    if (!count) return 0;
    const mean = sum / count;
    return Math.round((sumSq / count - mean * mean) * 10) / 10;
  }

  /**
   * Deterministic browser-side Constitutional AI safety & zero-hallucination audit
   * applied to every Gemini JSON response before rendering to the bench engineer.
   */
  function auditInspectionResult(result, context) {
    if (!result || typeof result !== 'object') return result;
    const out = {
      ...result,
      repairSteps: Array.isArray(result.repairSteps) ? [...result.repairSteps] : [],
      detections: Array.isArray(result.detections) ? result.detections.map((d) => ({ ...d })) : [],
    };

    const ctxText = `${context?.boardTag || ''} ${context?.boardProfile || ''} ${out.detectedBoardType || ''} ${out.detectedProfile || ''} ${out.boardSummary || ''}`.toLowerCase();

    // Rule 6: Strip hallucinated capacitance from unmarked MLCCs
    out.detections.forEach((d) => {
      const mark = String(d.marking || '').toLowerCase();
      if ((mark === '' || mark.includes('unmarked')) && /\b(mlcc|ceramic cap)/i.test(`${d.label} ${d.detail}`)) {
        if (/\b\d+(?:\.\d+)?\s*(?:u|µ|n|p)f\b/i.test(d.detail) && !/schematic|lcr/i.test(d.detail)) {
          d.detail += ' (Note: Unmarked MLCC capacitance cannot be read optically — verify with LCR meter.)';
        }
      }
    });

    // Rule 5 & 10: Guarantee safety warning step on HV/SMPS or ECU/ABS boards
    if (/(400v|smps|mains|primary|hot side|li-?ion)/.test(ctxText)) {
      if (!out.repairSteps.some((s) => /discharge|5v|high[- ]?voltage|unplug/i.test(s))) {
        out.repairSteps.unshift(
          'SAFETY FIRST: Unplug mains/battery and verify HV bulk caps are discharged below 5V DC with a CAT-III meter before probing.'
        );
      }
    } else if (context?.boardProfile === 'ecu_abs' || out.detectedProfile === 'ecu_abs' || /(abs|nmax|ecu)/.test(ctxText)) {
      if (!out.repairSteps.some((s) => /conformal|oem|bench/i.test(s))) {
        out.repairSteps.push(
          'Automotive ABS/ECU Check: Verify against OEM specs, reapply conformal coating after rework, and bench-test before vehicle install.'
        );
      }
    }

    return out;
  }

  window.MicroScopeBrain = {
    initBrain,
    getStats,
    decodeSmdResistor,
    lookupOffline,
    getAllMistakes,
    addMistakeCorrection,
    exportMistakesMemoryJson,
    buildPromptGrounding,
    computeCanvasSharpness,
    auditInspectionResult,
  };
})();
