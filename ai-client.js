/* ==========================================================================
   MicroScope X4 — Google AI Pro / Gemini Vision Client (Zero Dependencies)
   Supports:
   - Direct Gemini REST API (Google AI Pro monthly AI Studio credits)
   - Zero-Key Android Web Share ("Share to Gemini App")
   - Specialized Board Profiles: Automotive ECU / ABS, Motherboard / RAM, General SMD
   ========================================================================== */

(() => {
  'use strict';

  const AI_CONFIG_KEY = 'microscope_x4_ai_config_v1';
  const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

  const DEFAULT_MODELS = [
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen · Recommended (Free & Pro Credits)' },
    { id: 'gemini-4-neon', label: 'Gemini 4 Neon · Fast Pro Vision (Paid / Credits)' },
    { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon · Deep ECU/Mobo Pro (Paid / Credits)' },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash · High-Speed Batch' },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite · Ultra-Low Cost (Free & Paid)' },
  ];

  const BOARD_PROFILES = {
    auto: {
      id: 'auto',
      shortLabel: 'AI Auto',
      name: 'Auto-Detect PCB / Electronic Module (identify board type automatically from visual features)',
      checklist: [
        'First identify what type of circuit board/module this is from visible ICs, silkscreen, connectors, coating, and layout (e.g., Automotive ECU/ABS, PC Motherboard/RAM/GPU, Power Supply/SMPS, Sensor/Breakout Module, Battery Charger/BMS, or General SMD PCB).',
        'Apply the matching repair checklist: IPC-A-610 solder fillet quality, solder bridges, cold or circumferential cracked solder joints, knocked-off/tombstoned SMD parts, lifted pads, burnt traces/ICs, moisture/green corrosion, blown fuses/TVS diodes, and component polarity.',
        'Decode clearly legible IC and SMD resistor/diode markings without guessing obscured text.',
      ].join(' '),
    },
    ecu_abs: {
      id: 'ecu_abs',
      shortLabel: 'ECU / ABS',
      name: 'Automotive ECU & ABS Module (e.g., Yamaha NMAX ABS, Engine ECU, BCM)',
      checklist: [
        'Circumferential hairline cracked solder rings on heavy connector pins, relays, inductors, and power MOSFETs caused by vibration and thermal cycling.',
        'Green/white moisture corrosion, dendritic growth, and rotted/darkened copper vias or ground planes.',
        'Conformal coating delamination, moisture trapping, or potting-removal scratches exposing bare copper traces.',
        'Blown or blistered TVS protection diodes, CAN/LIN bus transceivers, high-side/low-side drivers, VRM MOSFETs, and burnt high-current traces.',
        'Cracked ceramic MLCCs near board edges or mounting bosses, and cold/dry solder fillets.',
      ].join(' '),
    },
    mobo_ram: {
      id: 'mobo_ram',
      shortLabel: 'Mobo / RAM',
      name: 'PC Motherboard, Laptop Logic Board, DDR RAM & GPU PCB',
      checklist: [
        'Knocked-off, missing, or tombstoned 0201/0402/0603 MLCC capacitors and coupling resistors near CPU/DIMM/PCIe sockets.',
        'Oxidized, scratched, burnt, or delaminated RAM DIMM / PCIe gold edge fingers.',
        'Fine-pitch solder bridges, bent legs, or dry joints on QFN, LQFP, Super I/O, EC, and BIOS SPI chips.',
        'Burnt VRM DrMOS phases, shorted tantalum/MLCC power rail caps, blown micro-fuses, and lifted SMD pads.',
      ].join(' '),
    },
    general_smd: {
      id: 'general_smd',
      shortLabel: 'General SMD',
      name: 'General Electronics PCB & IPC-A-610 Solder Quality Control',
      checklist: [
        'IPC-A-610 solder fillet quality: solder bridges, insufficient wetting, cold/grainy joints, solder balls, and tombstoning.',
        'Component polarity markings (diodes, tantalum caps, pin-1 IC dots) and skew/misalignment.',
        'Trace continuity, lifted pads, burnt flux residue, and damaged soldermask.',
      ].join(' '),
    },
  };

  function loadConfig() {
    const defaults = {
      apiKey: '',
      modelId: 'gemini-4-hydrogen',
      boardProfile: 'auto',
      autoFreeze: true,
      showAiBoxes: true,
      boardTag: '',
      stageTag: 'PRE-REWORK',
      ttsEnabled: false,
      copilotModelMode: 'eco',
      copilotTriggerMode: 'open',
      copilotWatchSec: 0,
      customModels: [],
      autoProfileMigrated: true,
    };
    try {
      const raw = localStorage.getItem(AI_CONFIG_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      const merged = {
        ...defaults,
        ...parsed,
        boardProfile: BOARD_PROFILES[parsed.boardProfile] ? parsed.boardProfile : defaults.boardProfile,
      };
      if (!parsed.autoProfileMigrated) {
        if (merged.boardTag === 'NMAX-ABS-01') merged.boardTag = '';
        if (merged.boardProfile === 'ecu_abs') merged.boardProfile = 'auto';
        if (merged.modelId === 'gemini-4-neon' && !String(merged.apiKey || '').trim()) {
          merged.modelId = 'gemini-4-hydrogen';
        }
        merged.autoProfileMigrated = true;
        saveConfig(merged);
      }
      return merged;
    } catch {
      return defaults;
    }
  }

  function saveConfig(cfg) {
    try {
      localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(cfg));
    } catch {
      // Ignore storage quota errors
    }
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = String(reader.result || '');
        const comma = res.indexOf(',');
        resolve(comma >= 0 ? res.slice(comma + 1) : res);
      };
      reader.onerror = () => reject(new Error('Failed to encode image frame'));
      reader.readAsDataURL(blob);
    });
  }

  function buildTelemetryContext(context) {
    const profile = BOARD_PROFILES[context.boardProfile] || BOARD_PROFILES.auto;
    const calLine = context.pxPerMm
      ? `Calibrated optical scale: ${context.pxPerMm.toFixed(2)} px/mm (field of view ${(context.sourceWidth / context.pxPerMm).toFixed(2)} mm × ${(context.sourceHeight / context.pxPerMm).toFixed(2)} mm).`
      : 'Optical scale: UNCALIBRATED (estimate package sizes from standard IPC/JEDEC proportions if visible).';
    const caliperSummary =
      context.calipers && context.calipers.length > 0
        ? `User caliper measurements on frame: ${context.calipers.join(', ')}.`
        : 'No manual caliper lines pinned yet.';

    const profileLine =
      profile.id === 'auto'
        ? 'Target Board Profile: AUTO-DETECT — identify the board/module type and closest diagnostic category (ecu_abs / mobo_ram / general_smd) directly from the image.'
        : `Target Board Profile: ${profile.name}`;
    const hasTag = Boolean(context.boardTag && String(context.boardTag).trim());
    const tagLine = hasTag
      ? `Board Job Tag: ${String(context.boardTag).trim()} (${context.stageTag || 'INSPECT'})`
      : `Board Job Tag: AUTO-GENERATE a short uppercase tag from visible silkscreen/IC/module type (${context.stageTag || 'INSPECT'})`;

    return [
      profileLine,
      tagLine,
      `Microscope: USB UVC Model X4 · Native Frame ${context.sourceWidth}×${context.sourceHeight} px · Digital Zoom ${Number(context.zoom || 1).toFixed(2)}×`,
      calLine,
      caliperSummary,
    ].join('\n');
  }

  function getInspectionSchema() {
    return {
      type: 'OBJECT',
      properties: {
        detectedBoardType: {
          type: 'STRING',
          description: 'Concise identified board or module type from visual features, e.g. "LM393 Comparator Module", "Yamaha NMAX ABS ECU", "DDR4 RAM DIMM", "5V Buck Converter PCB"',
        },
        detectedProfile: {
          type: 'STRING',
          enum: ['ecu_abs', 'mobo_ram', 'general_smd'],
          description: 'Closest diagnostic category for this board',
        },
        suggestedBoardTag: {
          type: 'STRING',
          description: 'Short uppercase filename-safe tag up to 24 chars using letters, numbers, and hyphens, e.g. "LM393-MOD-01" or "NMAX-ABS-01"',
        },
        overallVerdict: {
          type: 'STRING',
          enum: ['PASS', 'WARN', 'FAIL', 'INFO'],
        },
        boardSummary: { type: 'STRING' },
        repairSteps: {
          type: 'ARRAY',
          items: { type: 'STRING' },
        },
        detections: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              id: { type: 'STRING' },
              kind: {
                type: 'STRING',
                enum: ['defect', 'component', 'pin', 'via', 'trace'],
              },
              severity: {
                type: 'STRING',
                enum: ['fail', 'warn', 'pass', 'info'],
              },
              label: { type: 'STRING' },
              marking: { type: 'STRING' },
              packageHint: { type: 'STRING' },
              detail: { type: 'STRING' },
              benchCheck: { type: 'STRING' },
              box_2d: {
                type: 'ARRAY',
                items: { type: 'INTEGER' },
                description: 'Tight bounding box [ymin, xmin, ymax, xmax] normalized 0 to 1000',
              },
              measureAxis: {
                type: 'STRING',
                enum: ['width', 'height', 'diagonal'],
              },
            },
            required: ['id', 'kind', 'severity', 'label', 'detail', 'box_2d', 'measureAxis'],
          },
        },
      },
      required: [
        'detectedBoardType',
        'detectedProfile',
        'suggestedBoardTag',
        'overallVerdict',
        'boardSummary',
        'repairSteps',
        'detections',
      ],
    };
  }

  function getAutoRulerSchema() {
    return {
      type: 'OBJECT',
      properties: {
        found: { type: 'BOOLEAN' },
        knownMm: { type: 'NUMBER' },
        pointA: {
          type: 'ARRAY',
          items: { type: 'INTEGER' },
          description: '[y, x] normalized 0..1000 of the left/start millimeter tick mark',
        },
        pointB: {
          type: 'ARRAY',
          items: { type: 'INTEGER' },
          description: '[y, x] normalized 0..1000 of the right/end millimeter tick mark',
        },
        note: { type: 'STRING' },
      },
      required: ['found', 'knownMm', 'pointA', 'pointB', 'note'],
    };
  }

  const MODEL_PRICING = {
    'gemini-3.5-flash-lite': { inPer1M: 0.30, outPer1M: 2.50, label: '3.5 Flash-Lite' },
    'gemini-3.8-flash': { inPer1M: 0.75, outPer1M: 3.75, label: '3.8 Flash' },
    'gemini-4-hydrogen': { inPer1M: 1.50, outPer1M: 7.50, label: '4 Hydrogen' },
    'gemini-4-neon': { inPer1M: 3.00, outPer1M: 15.00, label: '4 Neon' },
    'gemini-4-carbon': { inPer1M: 4.00, outPer1M: 20.00, label: '4 Carbon' },
  };

  function estimateUsageCostUsd(modelId, usage) {
    const inputTokens = Number(usage?.promptTokenCount) || 0;
    const outputTokens =
      (Number(usage?.candidatesTokenCount) || 0) + (Number(usage?.thoughtsTokenCount) || 0);
    const totalTokens = Number(usage?.totalTokenCount) || inputTokens + outputTokens;

    const clean = String(modelId || 'gemini-3.5-flash-lite').replace(/^models\//, '').toLowerCase();
    const matchedKey = Object.keys(MODEL_PRICING).find((k) => clean.startsWith(k));
    const rate = matchedKey ? MODEL_PRICING[matchedKey] : { inPer1M: 1.50, outPer1M: 7.50 };
    const costUsd = (inputTokens / 1e6) * rate.inPer1M + (outputTokens / 1e6) * rate.outPer1M;

    return { inputTokens, outputTokens, totalTokens, costUsd };
  }

  async function callGeminiDetailed({
    apiKey,
    modelId,
    contents,
    systemInstruction,
    responseSchema,
    temperature = 0.2,
    maxOutputTokens,
    timeoutMs = 60000,
  }) {
    if (!apiKey || !apiKey.trim()) {
      throw new Error('NO_API_KEY');
    }
    if (!navigator.onLine) {
      throw new Error('OFFLINE');
    }

    const cleanModel = (modelId || 'gemini-4-hydrogen').replace(/^models\//, '');
    const url = `${API_BASE}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;

    const generationConfig = { temperature };
    if (Number.isFinite(maxOutputTokens) && maxOutputTokens > 0) {
      generationConfig.maxOutputTokens = maxOutputTokens;
    }
    if (responseSchema) {
      generationConfig.responseMimeType = 'application/json';
      generationConfig.responseSchema = responseSchema;
    }

    const body = {
      contents,
      generationConfig,
    };
    if (systemInstruction) {
      body.systemInstruction = {
        parts: [{ text: systemInstruction }],
      };
    }

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl
      ? setTimeout(() => ctrl.abort(), Math.max(5000, Number(timeoutMs) || 60000))
      : null;

    let resp;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl ? ctrl.signal : undefined,
      });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error(`Request timed out after ${Math.round((Number(timeoutMs) || 60000) / 1000)}s — try again or switch model`);
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const apiMsg = data?.error?.message || `HTTP ${resp.status}`;
      throw new Error(apiMsg);
    }

    const parts = data?.candidates?.[0]?.content?.parts || [];
    let text = parts
      .filter((p) => !p.thought)
      .map((p) => p.text || '')
      .join('')
      .trim();

    if (!text) {
      text = parts
        .map((p) => p.text || '')
        .join('')
        .trim();
    }

    if (!text) {
      const finishReason = data?.candidates?.[0]?.finishReason;
      const blockReason = data?.promptFeedback?.blockReason;
      const detail = blockReason
        ? `blockReason: ${blockReason}`
        : finishReason
          ? `finishReason: ${finishReason}`
          : 'empty candidates';
      throw new Error(`Gemini returned no visible answer (${detail})`);
    }
    return { text, usage: data?.usageMetadata || null };
  }

  async function callGemini(opts) {
    const res = await callGeminiDetailed(opts);
    return res.text;
  }

  function parseJsonSafely(text) {
    try {
      return JSON.parse(text);
    } catch {
      const stripped = text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      return JSON.parse(stripped);
    }
  }

  function sanitizeBox2d(box) {
    if (!Array.isArray(box) || box.length !== 4) return null;
    const nums = box.map((n) => Math.max(0, Math.min(1000, Math.round(Number(n) || 0))));
    const ymin = Math.min(nums[0], nums[2]);
    const ymax = Math.max(nums[0], nums[2]);
    const xmin = Math.min(nums[1], nums[3]);
    const xmax = Math.max(nums[1], nums[3]);
    if (xmax - xmin < 4 || ymax - ymin < 4) return null;
    return [ymin, xmin, ymax, xmax];
  }

  async function inspectFrame({ apiKey, modelId, imageBlob, mode = 'board_qc', context }) {
    const profile = BOARD_PROFILES[context.boardProfile] || BOARD_PROFILES.auto;
    const base64 = await blobToBase64(imageBlob);
    const telemetry = buildTelemetryContext(context);
    const brainGrounding = window.MicroScopeBrain
      ? window.MicroScopeBrain.buildPromptGrounding(`${context.boardTag || ''} ${context.ocrHint || ''}`, context.boardProfile)
      : '';

    const systemInstruction =
      'You are a senior board-level electrical repair engineer specializing in PC motherboards, RAM DIMMs, motorcycle ABS modules (e.g., Yamaha NMAX ABS), automotive ECUs, power supplies, and general SMD modules. ' +
      'Analyze microscope frames with rigorous visual accuracy. Never fabricate markings you cannot read clearly — state uncertainty honestly. ' +
      'For every bounding box use exact normalized coordinates [ymin, xmin, ymax, xmax] on a 0..1000 scale matching the image frame. ' +
      'Safety reminder: provide practical multimeter/diode-mode bench verification hints.\n\n' +
      brainGrounding;

    const autoIdInstruction =
      'Always identify the visible board/module in detectedBoardType, classify detectedProfile (ecu_abs, mobo_ram, or general_smd), and generate a concise uppercase suggestedBoardTag from visible silkscreen/IC/module features.';

    const taskPrompt =
      mode === 'ic_smd_id'
        ? `MODE: IC MARKING & SMD COMPONENT DECODER.\n${telemetry}\n\n${autoIdInstruction}\n\nIdentify all clearly visible ICs, SMD resistors, capacitors, diodes, MOSFETs, and fiducials. Decode any legible resistor codes (3-digit, 4-digit, EIA-96) and IC/transistor markings, note Pin-1 orientation, estimate footprint (0201/0402/0603/0805/SOIC/QFN/SOT-23/DPAK) cross-checked with the calibrated px/mm if available, and provide a practical bench check for each. Return up to 10 high-confidence detections with tight box_2d.`
        : `MODE: BOARD FAULT & SOLDER QC SCAN.\n${telemetry}\n\n${autoIdInstruction}\n\nPriority inspection checklist for ${profile.shortLabel}: ${profile.checklist}\n\nLocate visible defects (bridges, cracked solder rings, corrosion, burnt traces, missing/tombstoned SMD parts, lifted pads) AND key reference components in view. Assign severity (fail/warn/pass/info), concise bench-check instructions (e.g. diode-mode/continuity test), prioritized repairSteps, and tight box_2d [ymin, xmin, ymax, xmax] (0..1000) for up to 10 detections.`;

    const rawText = await callGemini({
      apiKey,
      modelId,
      systemInstruction,
      responseSchema: getInspectionSchema(),
      contents: [
        {
          role: 'user',
          parts: [
            { text: taskPrompt },
            { inlineData: { mimeType: imageBlob.type || 'image/jpeg', data: base64 } },
          ],
        },
      ],
    });

    const parsed = parseJsonSafely(rawText);
    const detections = (Array.isArray(parsed.detections) ? parsed.detections : [])
      .map((d, idx) => ({
        id: d.id || `D${idx + 1}`,
        kind: d.kind || 'component',
        severity: d.severity || 'info',
        label: d.label || `Item ${idx + 1}`,
        marking: d.marking || '',
        packageHint: d.packageHint || '',
        detail: d.detail || '',
        benchCheck: d.benchCheck || '',
        box_2d: sanitizeBox2d(d.box_2d),
        measureAxis: d.measureAxis || 'width',
      }))
      .filter((d) => d.box_2d !== null);

    const assembled = {
      mode,
      detectedBoardType: parsed.detectedBoardType || '',
      detectedProfile: parsed.detectedProfile || '',
      suggestedBoardTag: parsed.suggestedBoardTag || '',
      overallVerdict: parsed.overallVerdict || 'INFO',
      boardSummary: parsed.boardSummary || 'Inspection complete.',
      repairSteps: Array.isArray(parsed.repairSteps) ? parsed.repairSteps : [],
      detections,
      analyzedAt: new Date().toISOString(),
      modelUsed: modelId,
    };
    return window.MicroScopeBrain
      ? window.MicroScopeBrain.auditInspectionResult(assembled, context)
      : assembled;
  }

  async function detectRulerCalibration({ apiKey, modelId, imageBlob, context }) {
    const base64 = await blobToBase64(imageBlob);
    const prompt =
      'Locate a physical millimeter ruler or calibration reticle in this microscope image. ' +
      'Pick TWO crisp, clearly labeled major millimeter graduation tick tips separated by a wide clean integer span (prefer 3 mm to 6 mm if visible) along the same ruler edge. ' +
      'Return pointA as [y, x] and pointB as [y, x] in normalized 0..1000 image coordinates pointing exactly at the center of those two tick marks, and set knownMm to the exact physical distance in millimeters between them. ' +
      'If no metric ruler is visible, set found=false.';

    const rawText = await callGemini({
      apiKey,
      modelId,
      responseSchema: getAutoRulerSchema(),
      temperature: 0.1,
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            { inlineData: { mimeType: imageBlob.type || 'image/jpeg', data: base64 } },
          ],
        },
      ],
    });

    const parsed = parseJsonSafely(rawText);
    return {
      found: Boolean(parsed.found),
      knownMm: Number(parsed.knownMm) || 5,
      pointA: Array.isArray(parsed.pointA) && parsed.pointA.length === 2 ? parsed.pointA : [780, 200],
      pointB: Array.isArray(parsed.pointB) && parsed.pointB.length === 2 ? parsed.pointB : [780, 800],
      note: parsed.note || '',
    };
  }

  async function askFrameQuestion({ apiKey, modelId, imageBlob, question, context, history = [], priorInspection = null }) {
    const base64 = await blobToBase64(imageBlob);
    const telemetry = buildTelemetryContext(context);
    const brainGrounding = window.MicroScopeBrain
      ? window.MicroScopeBrain.buildPromptGrounding(`${question} ${context.boardTag || ''}`, context.boardProfile)
      : '';

    const systemInstruction =
      'You are an expert board-level electrical repair assistant helping an engineer at a microscope bench inspecting PC motherboards, RAM modules, Yamaha NMAX ABS boards, and automotive ECUs. ' +
      'Keep answers crisp, actionable, and bench-focused (under 90 words unless the user asks for deep detail). Reference visible pins, traces, markings, and calibrated mm dimensions. Always advise verifying safety-critical ABS/ECU pinouts with OEM documentation and bench testing.\n\n' +
      brainGrounding;

    const priorContext = priorInspection
      ? `\nPrevious automated scan verdict: ${priorInspection.overallVerdict} — ${priorInspection.boardSummary}`
      : '';

    const contents = [
      {
        role: 'user',
        parts: [
          {
            text: `Current frozen microscope frame context:\n${telemetry}${priorContext}\n\nUse this image to answer my bench questions.`,
          },
          { inlineData: { mimeType: imageBlob.type || 'image/jpeg', data: base64 } },
        ],
      },
      {
        role: 'model',
        parts: [{ text: 'Frame loaded. Ready for board-level questions.' }],
      },
    ];

    history.slice(-6).forEach((turn) => {
      contents.push({
        role: turn.role === 'model' ? 'model' : 'user',
        parts: [{ text: turn.text }],
      });
    });

    contents.push({
      role: 'user',
      parts: [{ text: question }],
    });

    return callGemini({
      apiKey,
      modelId,
      systemInstruction,
      contents,
      temperature: 0.3,
    });
  }

  async function listAvailableModels(apiKey) {
    if (!apiKey || !apiKey.trim()) {
      throw new Error('Enter your Gemini API key first');
    }
    if (!navigator.onLine) {
      throw new Error('Device is offline');
    }

    const url = `${API_BASE}/models?key=${encodeURIComponent(apiKey.trim())}`;
    const resp = await fetch(url);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data?.error?.message || `HTTP ${resp.status}`);
    }

    const models = (data.models || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => {
        const id = String(m.name || '').replace(/^models\//, '');
        return {
          id,
          label: m.displayName ? `${m.displayName} (${id})` : id,
        };
      })
      .filter((m) => /^gemini/i.test(m.id) && !/embedding|tts|transcribe|imagen|veo/i.test(m.id));

    return models;
  }

  async function shareToGeminiApp({ pngBlob, filename, context }) {
    const profile = BOARD_PROFILES[context.boardProfile] || BOARD_PROFILES.auto;
    const inspectInstructions =
      profile.id === 'auto'
        ? 'First identify what type of circuit board/module this is from the image, then inspect this microscope snapshot for faults (solder joints, bridges, corrosion, cracked rings, knocked-off SMD parts, burnt traces), decode any legible IC/SMD markings, and suggest quick multimeter bench checks.'
        : `Please inspect this microscope snapshot for ${profile.name} faults (solder joints, bridges, corrosion, cracked rings, knocked-off SMD parts, burnt traces), decode any legible IC/SMD markings, and suggest quick multimeter bench checks.`;

    const prompt = [
      `[MicroScope X4 · ${profile.shortLabel} Inspection]`,
      buildTelemetryContext(context),
      '',
      inspectInstructions,
    ].join('\n');

    const file = new File([pngBlob], filename, { type: 'image/png' });

    // Android Chrome Web Share API with file attachment (launches installed Gemini AI Pro app)
    if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          title: `MicroScope X4 · ${context.boardTag || 'PCB'} Inspection`,
          text: prompt,
          files: [file],
        });
        return { method: 'web_share', prompt };
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return { method: 'cancelled', prompt };
        }
      }
    }

    // Fallback: copy structured prompt to clipboard + trigger PNG download
    let copied = false;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(prompt);
        copied = true;
      } catch {
        copied = false;
      }
    }

    const url = URL.createObjectURL(pngBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);

    return { method: copied ? 'clipboard_download' : 'download_only', prompt };
  }

  // Built-in Offline AI Preview for the synthetic Test Slide (verifies overlays, auto-caliper, queue & reports without an API key)
  function buildDemoInspection(mode, context) {
    const w = context.sourceWidth || 1280;
    const h = context.sourceHeight || 720;
    const ppm = w === 1280 ? 120 : 60;

    // Exact normalized [ymin, xmin, ymax, xmax] coordinates matching app.js renderDemoSlideToBuffer()
    const toNormBox = (x0, y0, x1, y1) => [
      Math.round((y0 / h) * 1000),
      Math.round((x0 / w) * 1000),
      Math.round((y1 / h) * 1000),
      Math.round((x1 / w) * 1000),
    ];

    const rCx = w * 0.21;
    const rCy = h * 0.30;
    const rW = ppm * 1.6;
    const rH = ppm * 0.8;

    const icCx = w * 0.52;
    const icCy = h * 0.42;
    const icW = ppm * 3.0;
    const icH = ppm * 3.0;

    const fCx = w * 0.83;
    const fCy = h * 0.26;
    const fR = ppm * 0.5;

    if (mode === 'auto_ruler') {
      const rulerMm = 8;
      const rulerW = rulerMm * ppm;
      const rulerX0 = (w - rulerW) / 2;
      const rulerY = h * 0.78;
      const tick1X = rulerX0 + 1 * ppm;
      const tick6X = rulerX0 + 6 * ppm;
      return {
        found: true,
        knownMm: 5.0,
        pointA: [Math.round((rulerY / h) * 1000), Math.round((tick1X / w) * 1000)],
        pointB: [Math.round((rulerY / h) * 1000), Math.round((tick6X / w) * 1000)],
        note: 'Demo AI aligned pins A & B across 1 mm → 6 mm ticks (5.0 mm span).',
      };
    }

    const profile = BOARD_PROFILES[context.boardProfile] || BOARD_PROFILES.auto;

    return {
      mode,
      isDemo: true,
      detectedBoardType: 'X4 Calibration Test PCB',
      detectedProfile: 'general_smd',
      suggestedBoardTag: 'X4-TEST-SLIDE',
      overallVerdict: mode === 'ic_smd_id' ? 'INFO' : 'WARN',
      boardSummary:
        mode === 'ic_smd_id'
          ? `Decoded 3 precision board features on ${profile.shortLabel} test slide: R14 (4.7 kΩ 0603), QFN-20 controller (0.50 mm pitch), and Ø1.00 mm fiducial.`
          : `${profile.shortLabel} Test Preview: QFN-20 package and R14 terminations look intact; flagged lower-left QFN pin-pair for fine-pitch clearance verification.`,
      repairSteps: [
        'Measure R14 body width (1.60 mm nominal 0603) and check resistance in-circuit (~4.7 kΩ nominal).',
        'Inspect QFN-20 0.50 mm pitch pads under Hi-Edge filter to confirm clean inter-pin clearance with no flux whiskers.',
        'Verify Pin-1 dot alignment (upper-left corner of X4-LAB IC) against board silkscreen before power-up.',
      ],
      detections: [
        {
          id: 'D1',
          kind: 'component',
          severity: 'pass',
          label: 'R14 · 4.7 kΩ (472)',
          marking: '472',
          packageHint: '0603 SMD (1.60 × 0.80 mm)',
          detail: '3-digit SMD code 472 = 47 × 10² = 4.7 kΩ. Both ENIG end terminations show even alignment.',
          benchCheck: 'Measure across end caps with DMM in Ω mode (expect ≤ 4.7 kΩ in-circuit).',
          box_2d: toNormBox(rCx - rW / 2, rCy - rH / 2, rCx + rW / 2, rCy + rH / 2),
          measureAxis: 'width',
        },
        {
          id: 'D2',
          kind: 'component',
          severity: 'info',
          label: 'U1 · X4-LAB QFN-20',
          marking: 'X4-LAB',
          packageHint: 'QFN-20 · 3.0 × 3.0 mm (0.50 mm pitch)',
          detail: 'Pin-1 laser index dot verified at top-left. 5 pins per side on 0.50 mm nominal pitch.',
          benchCheck: 'Verify VCC-to-GND diode drop before applying 12V/5V rail on ECU/motherboard bench supply.',
          box_2d: toNormBox(icCx - icW / 2, icCy - icH / 2, icCx + icW / 2, icCy + icH / 2),
          measureAxis: 'width',
        },
        {
          id: 'D3',
          kind: 'pin',
          severity: 'warn',
          label: 'QFN Left Pitch Check',
          marking: 'P=0.50mm',
          packageHint: 'Fine-pitch leads',
          detail: 'Close-pitch 0.50 mm QFN lead bank — inspect closely for micro-solder bridges or moisture oxidation.',
          benchCheck: 'Beep continuity between adjacent pins (expect OL unless tied to shared rail/GND).',
          box_2d: toNormBox(icCx - icW / 2 - ppm * 0.32, icCy - ppm * 0.72, icCx - icW / 2 + ppm * 0.16, icCy + ppm * 0.72),
          measureAxis: 'height',
        },
        {
          id: 'D4',
          kind: 'via',
          severity: 'pass',
          label: 'FID1 · Optical Fiducial',
          marking: 'Ø1.00mm',
          packageHint: '1.00 mm ENIG pad',
          detail: 'Circular gold fiducial pad — useful secondary optical diameter verification target.',
          benchCheck: 'Click Measure to verify Ø1.00 mm diameter matches current px/mm calibration.',
          box_2d: toNormBox(fCx - fR, fCy - fR, fCx + fR, fCy + fR),
          measureAxis: 'width',
        },
      ],
      analyzedAt: new Date().toISOString(),
      modelUsed: 'offline-test-preview',
    };
  }

  async function askSolderCopilot({
    apiKey,
    modelId,
    imageBlob,
    question,
    context,
    history = [],
    isWatchCheck = false,
  }) {
    const base64 = await blobToBase64(imageBlob);
    const telemetry = buildTelemetryContext(context);
    const brainGrounding = window.MicroScopeBrain
      ? window.MicroScopeBrain.buildPromptGrounding(`${question} ${context.boardTag || ''}`, context.boardProfile)
      : '';

    const systemInstruction =
      'You are a calm, concise live soldering bench copilot watching a live microscope feed while the engineer holds a soldering iron and tweezers. ' +
      'Respond ONLY in plain spoken English (1 to 3 short sentences, under 45 words). Never use markdown, bullet lists, asterisks, or code blocks. ' +
      'Immediately flag visible hazards: solder bridges between pins, tombstoned or shifted SMD parts, lifted pads, reversed polarity or Pin-1 alignment, or iron/hot-air risk near plastic connectors. ' +
      'Never fabricate unreadable markings; say plainly if blurred or glared.\n\n' +
      brainGrounding;

    const taskText = isWatchCheck
      ? `LIVE WATCH CHECK:\n${telemetry}\n\nInspect this live soldering frame. If no obvious defect or safety hazard is visible, reply with the exact single word OK. Otherwise speak one urgent alert under 25 words.`
      : `LIVE SOLDERING QUESTION:\n${telemetry}\n\nQuestion: ${question}`;

    const contents = [];
    history.slice(-4).forEach((turn) => {
      contents.push({
        role: turn.role === 'model' ? 'model' : 'user',
        parts: [{ text: turn.text }],
      });
    });

    contents.push({
      role: 'user',
      parts: [
        { text: taskText },
        { inlineData: { mimeType: imageBlob.type || 'image/jpeg', data: base64 } },
      ],
    });

    const cleanModel = (modelId || 'gemini-3.5-flash-lite').replace(/^models\//, '');
    const res = await callGeminiDetailed({
      apiKey,
      modelId: cleanModel,
      systemInstruction,
      contents,
      temperature: isWatchCheck ? 0.15 : 0.25,
      maxOutputTokens: /^gemini-4/i.test(cleanModel) ? 1024 : 220,
    });

    const cost = estimateUsageCostUsd(cleanModel, res.usage);
    return {
      text: res.text,
      usage: res.usage,
      cost,
      modelUsed: cleanModel,
    };
  }

  // =========================================================================
  // EE Studio 5th-Tab Multimodal Mentor, Diagnose, Improve & Schematic API
  // =========================================================================
  const EE_STUDIO_MODES = {
    diagnose: {
      id: 'diagnose',
      label: 'Diagnose',
      title: 'Root-cause fault diagnosis & bench probe workflow',
      systemGuidance: [
        'Mode: FAULT DIAGNOSIS & SIGNAL TRACING.',
        'Identify the board architecture, visible ICs/components, and probable root causes.',
        'Prioritize safe, methodical bench checks: visual defects first, unpowered continuity/resistance/diode-mode tests second, then live rail voltage checks.',
        'Call out exact pin numbers, expected diode/resistance behavior, and common failure traps (shorted MLCCs on rails, cracked heavy joints, blown TVS diodes).',
      ].join(' '),
    },
    study: {
      id: 'study',
      label: 'Study',
      title: 'Interactive EE Mentor — theory, component roles & flashcards',
      systemGuidance: [
        'Mode: INTERACTIVE ELECTRICAL ENGINEERING MENTOR (STUDY TAB).',
        'Teach clearly like a patient principal EE mentoring a builder on the bench.',
        'Break down WHAT each visible component/block does, WHY the designer chose it here, HOW current/signals flow (include a clean ASCII block diagram or voltage table when useful), and HOW to test it with basic tools (multimeter, diode mode, bench PSU, scope).',
        'Always generate a concise, high-value `studyCard` in the <<<EE_META>>> trailer so the user can save this concept into their Study Deck.',
      ].join(' '),
    },
    improve: {
      id: 'improve',
      label: 'Improve',
      title: 'IPC-A-610 workmanship grading & practical improvement tips',
      systemGuidance: [
        'Mode: WORKMANSHIP REVIEW & IPC-A-610 COACHING.',
        'Evaluate visible solder joints, rework, trace repairs, wire dressing, or PCB layout like a supportive senior manufacturing engineer.',
        'Include a compact Markdown scorecard table (`Criterion | Grade | Observation | Exact Fix`) covering Wetting & Fillet Geometry, Short/Bridge Risk, Thermal Mass & Joint Surface, Flux/Cleanliness, and Strain Relief / Polarity.',
        'Give actionable micro-adjustments (iron tip geometry, temperature °C, tacky flux vs rosin, braid wicking angle, conformal prep).',
      ].join(' '),
    },
    schematic: {
      id: 'schematic',
      label: 'Schematic',
      title: 'Datasheet PDF, schematic & BOM cross-check against hardware',
      systemGuidance: [
        'Mode: DATASHEET / SCHEMATIC / BOM CROSS-CHECK.',
        'Cross-reference any attached PDF datasheets, schematics, KiCad/BOM/CSV files with visible silkscreen markings, pin 1 dots, net names, and populated components.',
        'Flag mismatched resistor divider values, backwards diodes/caps, missing pull-ups, wrong package variants, and list exact pinout tables from the attached documentation.',
      ].join(' '),
    },
  };

  function parseEeMetaTrailer(rawText) {
    const raw = String(rawText || '');
    const markerIdx = raw.indexOf('<<<EE_META>>>');
    if (markerIdx === -1) {
      return {
        displayText: raw.trim(),
        followUps: [],
        studyCard: null,
        overlays: [],
      };
    }

    const displayText = raw.slice(0, markerIdx).trim();
    let jsonChunk = raw.slice(markerIdx + '<<<EE_META>>>'.length);
    const endIdx = jsonChunk.indexOf('<<<END_EE_META>>>');
    if (endIdx !== -1) {
      jsonChunk = jsonChunk.slice(0, endIdx);
    }
    jsonChunk = jsonChunk
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    let followUps = [];
    let studyCard = null;
    let overlays = [];

    try {
      const parsed = JSON.parse(jsonChunk);
      if (Array.isArray(parsed.followUps)) {
        followUps = parsed.followUps
          .map((s) => String(s || '').trim())
          .filter(Boolean)
          .slice(0, 3);
      }
      if (parsed.studyCard && typeof parsed.studyCard === 'object') {
        const sc = parsed.studyCard;
        const title = String(sc.title || sc.concept || '').trim();
        const summary = String(sc.summary || sc.explanation || sc.back || '').trim();
        if (title && summary) {
          studyCard = {
            title: title.slice(0, 100),
            category: String(sc.category || 'Bench EE').trim().slice(0, 40),
            summary,
            testTip: String(sc.testTip || sc.benchCheck || sc.tip || '').trim(),
          };
        }
      }
      if (Array.isArray(parsed.overlays)) {
        overlays = parsed.overlays
          .map((o, idx) => {
            const box = sanitizeBox2d(o?.box_2d || o?.box2d);
            if (!box) return null;
            return {
              id: `EE-${idx + 1}`,
              label: String(o.label || `Part ${idx + 1}`).trim().slice(0, 60),
              kind: String(o.kind || 'component').trim().toLowerCase(),
              severity: ['fail', 'warn', 'pass', 'info'].includes(String(o.severity || '').toLowerCase())
                ? String(o.severity).toLowerCase()
                : 'info',
              marking: String(o.marking || '').trim().slice(0, 40),
              packageHint: String(o.packageHint || o.package || '').trim().slice(0, 30),
              detail: String(o.detail || '').trim(),
              benchCheck: String(o.benchCheck || '').trim(),
              measureAxis: ['width', 'height', 'diagonal'].includes(o.measureAxis) ? o.measureAxis : 'width',
              box_2d: box,
            };
          })
          .filter(Boolean)
          .slice(0, 12);
      }
    } catch {
      // Malformed trailer — keep clean displayText without failing the user turn
    }

    return {
      displayText,
      followUps,
      studyCard,
      overlays,
    };
  }

  async function attachmentToGeminiPart(att) {
    if (!att) return null;
    if (att.textContent !== undefined && att.textContent !== null && att.kind === 'text') {
      return {
        text: `[Attached File: ${att.name || 'file.txt'} (${att.mimeType || 'text/plain'})]\n\`\`\`\n${String(att.textContent).slice(0, 45000)}\n\`\`\``,
      };
    }
    let b64 = att.base64 || '';
    if (!b64 && att.blob) {
      b64 = await blobToBase64(att.blob);
    }
    if (!b64) return null;
    const mimeType = att.mimeType || att.blob?.type || 'image/jpeg';
    return {
      inlineData: {
        mimeType,
        data: b64,
      },
    };
  }

  async function sendEeStudioMessage({
    apiKey,
    modelId = 'gemini-4-hydrogen',
    mode = 'diagnose',
    message = '',
    attachments = [],
    pinnedAttachments = [],
    history = [],
    context = {},
  }) {
    if (!apiKey || !apiKey.trim()) {
      throw new Error('Google AI Studio API key is required. Tap the AI pill in the top bar to add your key.');
    }

    const cleanModel = (modelId || 'gemini-4-hydrogen').replace(/^models\//, '');
    const modeDef = EE_STUDIO_MODES[mode] || EE_STUDIO_MODES.diagnose;
    const telemetry = buildTelemetryContext(context);
    const localBrain = window.MicroScopeBrain
      ? window.MicroScopeBrain.buildPromptGrounding(
          `${message} ${attachments.map((a) => a.name).join(' ')}`,
          context.boardProfile || 'auto'
        )
      : '';

    const systemInstruction = [
      'You are the Senior Principal Electrical Engineer, Bench Rework Specialist, and Interactive EE Study Mentor embedded inside MicroScope X4 EE Studio.',
      modeDef.systemGuidance,
      telemetry,
      localBrain,
      'Formatting rules:',
      '- Respond in crisp, structured Markdown (headings, bullet lists, Markdown pipe tables for pinouts/scores/values, triple-backtick blocks for ASCII block/signal diagrams).',
      '- Use "> SAFETY: ..." for electrostatic, battery/HV, shorted rail, or thermal hazards, and "> TIP: ..." for practical bench tricks.',
      '- Never invent obscured SMD/IC text; state clearly when glare/angle blocks reading and ask to tilt light or zoom.',
      '- At the VERY END of your response, append this exact metadata trailer on new lines so the interactive UI can render quick follow-ups, study cards, and clickable board overlays:',
      '<<<EE_META>>>',
      '{"followUps":["Short next question 1","Short next question 2","Short next question 3"],"studyCard":{"title":"Topic / Component Name","category":"Category","summary":"Concise explanation of role and principle","testTip":"Multimeter / diode-mode / scope test method"},"overlays":[{"label":"Ref/Part","kind":"ic|smd|defect|rail|connector","severity":"info|pass|warn|fail","marking":"visible text","packageHint":"e.g. SOIC-8 or 0402","detail":"What this part does or shows","benchCheck":"Exact bench check","box_2d":[ymin,xmin,ymax,xmax]}]}',
      '<<<END_EE_META>>>',
      '- Only include `overlays` with normalized `box_2d` `[ymin, xmin, ymax, xmax]` (0..1000 scale) when an attached board/microscope image is provided and the part locations are clear.',
    ].filter(Boolean).join('\n\n');

    const contents = [];
    // Never re-send raw binary blobs for old unpinned turns; summarize prior media paths cleanly.
    history.slice(-10).forEach((turn) => {
      const role = turn.role === 'model' ? 'model' : 'user';
      const attNotes = Array.isArray(turn.attachments) && turn.attachments.length
        ? `[Attached earlier: ${turn.attachments.map((a) => a.name).join(', ')}]\n`
        : '';
      const cleanText = String(turn.text || '').split('<<<EE_META>>>')[0].trim();
      const fullTurnText = `${attNotes}${cleanText}`.trim();
      if (fullTurnText) {
        contents.push({
          role,
          parts: [{ text: fullTurnText }],
        });
      }
    });

    const userParts = [];
    const seenIds = new Set();

    if (Array.isArray(pinnedAttachments) && pinnedAttachments.length > 0) {
      userParts.push({ text: '[PINNED REFERENCE CONTEXT — active across follow-ups]' });
      for (const pAtt of pinnedAttachments) {
        if (pAtt?.id) seenIds.add(pAtt.id);
        const part = await attachmentToGeminiPart(pAtt);
        if (part) {
          userParts.push({ text: `Pinned Reference (${pAtt.sourceLabel || pAtt.name || 'ref'}):` });
          userParts.push(part);
        }
      }
    }

    if (Array.isArray(attachments) && attachments.length > 0) {
      for (const att of attachments) {
        if (att?.id && seenIds.has(att.id)) continue;
        const part = await attachmentToGeminiPart(att);
        if (part) {
          userParts.push({ text: `New Attachment (${att.sourceLabel || att.name || 'attachment'}):` });
          userParts.push(part);
        }
      }
    }

    const promptText = String(message || '').trim() || (
      mode === 'improve'
        ? 'Review my attached work carefully using an IPC-A-610 scorecard table and tell me how to improve it.'
        : mode === 'study'
          ? 'Break down everything visible in this attachment for my EE Study Deck — explain each block, component role, and how to test it.'
          : mode === 'schematic'
            ? 'Cross-check this attached datasheet/schematic/BOM against the board view and list key pins, rails, and checks.'
            : 'Analyze this board/attachment, identify visible ICs/components, diagnose potential faults, and give safe bench checks.'
    );
    userParts.push({ text: promptText });

    contents.push({
      role: 'user',
      parts: userParts,
    });

    const res = await callGeminiDetailed({
      apiKey,
      modelId: cleanModel,
      systemInstruction,
      contents,
      temperature: mode === 'study' ? 0.45 : 0.25,
      maxOutputTokens: 8192,
    });

    const parsed = parseEeMetaTrailer(res.text);
    const cost = estimateUsageCostUsd(cleanModel, res.usage);
    return {
      text: parsed.displayText,
      rawText: res.text,
      followUps: parsed.followUps,
      studyCard: parsed.studyCard,
      overlays: parsed.overlays,
      usage: res.usage,
      cost,
      modelUsed: cleanModel,
    };
  }

  window.MicroScopeAI = {
    DEFAULT_MODELS,
    BOARD_PROFILES,
    MODEL_PRICING,
    EE_STUDIO_MODES,
    loadConfig,
    saveConfig,
    estimateUsageCostUsd,
    inspectFrame,
    detectRulerCalibration,
    askFrameQuestion,
    askSolderCopilot,
    sendEeStudioMessage,
    listAvailableModels,
    shareToGeminiApp,
    buildDemoInspection,
  };
})();
