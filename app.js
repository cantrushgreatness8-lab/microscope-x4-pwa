/* ==========================================================================
   MicroScope X4 — Offline UVC Digital Microscope PWA
   Zero external dependencies · All math & rendering self-contained
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_CAL_KEY = 'microscope_x4_calibration_v1';
  const STORAGE_PREFS_KEY = 'microscope_x4_prefs_v1';

  const RESOLUTIONS = {
    '1920x1080': { width: 1920, height: 1080, label: '1920×1080' },
    '1280x720': { width: 1280, height: 720, label: '1280×720' },
    '640x480': { width: 640, height: 480, label: '640×480' },
  };

  const NICE_MM_STEPS = [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50];
  const UVC_LABEL_RE = /uvc|usb|microscope|x4|external|capture|endoscope|camera\s*2|av\s*to\s*usb/i;
  const REAR_LABEL_RE = /back|rear|environment|camera2\s*0|main/i;
  const FRONT_LABEL_RE = /front|user|selfie|facetime|camera2\s*1/i;
  const BUILTIN_LABEL_RE = /front|back|rear|facetime|integrated|built-?in|selfie/i;

  // =========================================================================
  // Application State
  // =========================================================================
  const state = {
    // Camera & Stream
    status: 'standby', // 'standby' | 'connecting' | 'live' | 'reconnecting' | 'demo' | 'error'
    cameraSource: 'usb', // 'usb' | 'rear' | 'front'
    devices: [],
    selectedDeviceId: '',
    selectedDeviceLabel: '',
    resolutionKey: '1280x720',
    sourceWidth: 1280,
    sourceHeight: 720,
    autoReconnect: true,
    demoMode: false,
    stream: null,
    torchSupported: false,
    torchOn: false,
    reconnectTimer: null,
    watchdogTimer: null,
    lastVideoTime: -1,
    lastFrameTick: 0,
    frozen: false,
    rawSourceWidth: 1280,
    rawSourceHeight: 720,
    rotation: 0,
    flipH: false,
    flipV: false,

    // Viewport & Digital Zoom/Pan
    viewportWidth: 0,
    viewportHeight: 0,
    dpr: 1,
    zoom: 1.0,
    panX: 0,
    panY: 0,
    viewFitMode: 'auto', // 'auto' | 'fill' | 'fit'
    frameRevision: 0,

    // Tool Mode & Subtabs
    mode: 'bench', // 'bench' | 'measure' | 'compare' | 'inspect'
    measureTool: 'line', // 'line' | 'pitch' | 'circle' | 'calibrate'
    pitchPins: 5,
    inspectTab: 'qc', // 'qc' | 'copilot' | 'brain'

    // Calibration (keyed canonically by maxxMin)
    calProfiles: {},
    calPins: {
      a: { x: 384, y: 360 },
      b: { x: 896, y: 360 },
    },

    // Caliper Measurements (in native source coordinates)
    activeCaliper: {
      p1: { x: 448, y: 360 },
      p2: { x: 832, y: 360 },
    },
    pinnedCalipers: [],

    // Overlays, Filters & Image Tuning
    showCrosshair: true,
    showGrid: false,
    showFocusMeter: true,
    focusScore: 0,
    focusPeak: 1,
    lastFocusTick: 0,
    filter: 'normal', // 'normal' | 'grayscale' | 'edge' | 'peaking'
    edgeGain: 1.6,
    antiGlare: 0,
    contrast: 1.0,
    brightness: 0,
    burnIn: true,

    // Golden-Board Compare
    compare: {
      active: false,
      mode: 'split', // 'split' | 'blend' | 'blink'
      splitX: 0.5,
      opacity: 0.5,
      blinkOn: false,
      blinkTimer: null,
      offsetX: 0,
      offsetY: 0,
      scale: 1.0,
      refLabel: '',
    },

    // Video Clip Recording
    recording: {
      active: false,
      recorder: null,
      chunks: [],
      startedAt: 0,
      timer: null,
      autoStopTimer: null,
      mimeType: '',
    },

    // AI Board Lab & Copilot State
    aiConfig: null,
    boardTagIsAuto: true,
    aiBusy: false,
    aiResult: null,
    aiSelectedId: null,
    aiQaHistory: [],
    aiFrameBlob: null,
    inspections: [],
    copilot: {
      active: false,
      phase: 'idle',
      busy: false,
      checks: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      spendCapUsd: 0.50,
      history: [],
      watchTimer: null,
      idleTimer: null,
      restartTimer: null,
      lastActivityAt: 0,
      watchStartedAt: 0,
      lastThumbLuma: null,
      micBlocked: false,
      manualTalk: false,
      errCount: 0,
      sessionGen: 0,
    },

    // Pointer / Gesture Interaction
    pointers: new Map(),
    dragTarget: null,
    dragLastClient: null,
    pointerDownOrigin: null,
    pinchState: null,

    // Telemetry
    fps: 0,
    fpsFrames: 0,
    fpsLastStamp: performance.now(),
    toastTimer: null,
  };

  // =========================================================================
  // DOM References
  // =========================================================================
  const dom = {
    video: document.getElementById('uvcVideo'),
    canvas: document.getElementById('viewportCanvas'),

    // Topbar & Camera Hardware Modal
    cameraModalBtn: document.getElementById('cameraModalBtn'),
    statusBadge: document.getElementById('statusBadge'),
    statusLabel: document.getElementById('statusLabel'),
    topbarCamMeta: document.getElementById('topbarCamMeta'),
    cameraModal: document.getElementById('cameraModal'),
    closeCameraModalBtn: document.getElementById('closeCameraModalBtn'),
    srcUsbBtn: document.getElementById('srcUsbBtn'),
    srcRearBtn: document.getElementById('srcRearBtn'),
    srcFrontBtn: document.getElementById('srcFrontBtn'),
    cameraSelect: document.getElementById('cameraSelect'),
    res1920Btn: document.getElementById('res1920Btn'),
    res1280Btn: document.getElementById('res1280Btn'),
    res640Btn: document.getElementById('res640Btn'),
    reconnectBtn: document.getElementById('reconnectBtn'),
    autoReconnectBtn: document.getElementById('autoReconnectBtn'),
    demoModeBtn: document.getElementById('demoModeBtn'),
    aiSettingsBtn: document.getElementById('aiSettingsBtn'),
    aiPillLabel: document.getElementById('aiPillLabel'),
    aiQueueBadge: document.getElementById('aiQueueBadge'),
    calStatusPill: document.getElementById('calStatusPill'),
    calStatusValue: document.getElementById('calStatusValue'),
    toggleDockBtn: document.getElementById('toggleDockBtn'),

    // Stage HUD & Quick Action Bar
    hudRes: document.getElementById('hudRes'),
    hudFps: document.getElementById('hudFps'),
    hudZoom: document.getElementById('hudZoom'),
    hudFocusChip: document.getElementById('hudFocusChip'),
    hudFocusBarFill: document.getElementById('hudFocusBarFill'),
    hudFocusVal: document.getElementById('hudFocusVal'),
    hudOrient: document.getElementById('hudOrient'),
    hudFilter: document.getElementById('hudFilter'),
    hudFrozen: document.getElementById('hudFrozen'),
    hudRec: document.getElementById('hudRec'),
    hudRecTime: document.getElementById('hudRecTime'),
    torchBtn: document.getElementById('torchBtn'),
    torchBtnLabel: document.getElementById('torchBtnLabel'),
    quickRotateBtn: document.getElementById('quickRotateBtn'),
    freezeBtn: document.getElementById('freezeBtn'),
    freezeBtnLabel: document.getElementById('freezeBtnLabel'),
    viewFitBtn: document.getElementById('viewFitBtn'),
    viewFitLabel: document.getElementById('viewFitLabel'),
    resetViewBtn: document.getElementById('resetViewBtn'),

    stageActionBar: document.getElementById('stageActionBar'),
    stageZoomOutBtn: document.getElementById('stageZoomOutBtn'),
    stageZoomReadout: document.getElementById('stageZoomReadout'),
    stageZoomInBtn: document.getElementById('stageZoomInBtn'),
    stageCaptureBtn: document.getElementById('stageCaptureBtn'),
    stageRecBtn: document.getElementById('stageRecBtn'),
    stageCopilotQuickBtn: document.getElementById('stageCopilotQuickBtn'),

    cameraOverlay: document.getElementById('cameraOverlay'),
    overlayTitle: document.getElementById('overlayTitle'),
    overlayMessage: document.getElementById('overlayMessage'),
    overlayHint: document.getElementById('overlayHint'),
    overlayConnectBtn: document.getElementById('overlayConnectBtn'),
    overlayDeviceCamBtn: document.getElementById('overlayDeviceCamBtn'),
    overlayDemoBtn: document.getElementById('overlayDemoBtn'),

    shutterFlash: document.getElementById('shutterFlash'),
    toast: document.getElementById('toast'),

    // 5-Workspace Mode Rail & Contextual Drawer Panes
    modeRail: document.getElementById('modeRail'),
    modeBenchBtn: document.getElementById('modeBenchBtn'),
    modeMeasureBtn: document.getElementById('modeMeasureBtn'),
    modeCompareBtn: document.getElementById('modeCompareBtn'),
    modeInspectBtn: document.getElementById('modeInspectBtn'),
    modeStudioBtn: document.getElementById('modeStudioBtn'),
    instrumentDock: document.getElementById('instrumentDock'),
    dockTitle: document.getElementById('dockTitle'),
    modeHint: document.getElementById('modeHint'),
    dockCloseBtn: document.getElementById('dockCloseBtn'),
    benchPane: document.getElementById('benchPane'),
    measurePane: document.getElementById('measurePane'),
    comparePane: document.getElementById('comparePane'),
    inspectPane: document.getElementById('inspectPane'),
    studioPane: document.getElementById('studioPane'),

    // Bench Pane Controls
    orientReadout: document.getElementById('orientReadout'),
    rotCwBtn: document.getElementById('rotCwBtn'),
    rot180Btn: document.getElementById('rot180Btn'),
    flipHBtn: document.getElementById('flipHBtn'),
    flipVBtn: document.getElementById('flipVBtn'),
    orientResetBtn: document.getElementById('orientResetBtn'),
    tuneResetBtn: document.getElementById('tuneResetBtn'),
    antiGlareSlider: document.getElementById('antiGlareSlider'),
    antiGlareVal: document.getElementById('antiGlareVal'),
    contrastSlider: document.getElementById('contrastSlider'),
    contrastVal: document.getElementById('contrastVal'),
    brightnessSlider: document.getElementById('brightnessSlider'),
    brightnessVal: document.getElementById('brightnessVal'),
    focusMeterRow: document.getElementById('focusMeterRow'),
    focusScoreVal: document.getElementById('focusScoreVal'),
    focusMeterBarFill: document.getElementById('focusMeterBarFill'),
    focusMeterToggle: document.getElementById('focusMeterToggle'),
    benchCopilotBtn: document.getElementById('benchCopilotBtn'),
    benchCheckBtn: document.getElementById('benchCheckBtn'),

    // Compare Pane Controls
    compareStatusChip: document.getElementById('compareStatusChip'),
    compareSnapRefBtn: document.getElementById('compareSnapRefBtn'),
    compareLoadFileBtn: document.getElementById('compareLoadFileBtn'),
    compareFileInput: document.getElementById('compareFileInput'),
    compareFromLogBtn: document.getElementById('compareFromLogBtn'),
    compareClearBtn: document.getElementById('compareClearBtn'),
    compareModeSplitBtn: document.getElementById('compareModeSplitBtn'),
    compareModeBlendBtn: document.getElementById('compareModeBlendBtn'),
    compareModeBlinkBtn: document.getElementById('compareModeBlinkBtn'),
    compareOpacityRow: document.getElementById('compareOpacityRow'),
    compareOpacitySlider: document.getElementById('compareOpacitySlider'),
    compareOpacityVal: document.getElementById('compareOpacityVal'),
    nudgeUpBtn: document.getElementById('nudgeUpBtn'),
    nudgeLeftBtn: document.getElementById('nudgeLeftBtn'),
    nudgeResetBtn: document.getElementById('nudgeResetBtn'),
    nudgeRightBtn: document.getElementById('nudgeRightBtn'),
    nudgeDownBtn: document.getElementById('nudgeDownBtn'),
    nudgeScaleOutBtn: document.getElementById('nudgeScaleOutBtn'),
    nudgeScaleVal: document.getElementById('nudgeScaleVal'),
    nudgeScaleInBtn: document.getElementById('nudgeScaleInBtn'),

    // Inspect Subtabs & AI Lab Panel
    inspectTabQcBtn: document.getElementById('inspectTabQcBtn'),
    inspectTabCopilotBtn: document.getElementById('inspectTabCopilotBtn'),
    inspectTabBrainBtn: document.getElementById('inspectTabBrainBtn'),
    aiPanel: document.getElementById('aiPanel'),
    copilotSubPane: document.getElementById('copilotSubPane'),
    brainSubPane: document.getElementById('brainSubPane'),
    aiOpenSettingsLink: document.getElementById('aiOpenSettingsLink'),
    boardTagInput: document.getElementById('boardTagInput'),
    stagePreBtn: document.getElementById('stagePreBtn'),
    stagePostBtn: document.getElementById('stagePostBtn'),
    profileAutoBtn: document.getElementById('profileAutoBtn'),
    profileEcuBtn: document.getElementById('profileEcuBtn'),
    profileMoboBtn: document.getElementById('profileMoboBtn'),
    profileSmdBtn: document.getElementById('profileSmdBtn'),
    aiScanQcBtn: document.getElementById('aiScanQcBtn'),
    aiScanSmdBtn: document.getElementById('aiScanSmdBtn'),
    aiAutoRulerBtn: document.getElementById('aiAutoRulerBtn'),
    aiQueueBtn: document.getElementById('aiQueueBtn'),
    aiShareBtn: document.getElementById('aiShareBtn'),
    aiBoxesToggle: document.getElementById('aiBoxesToggle'),
    aiDemoBtn: document.getElementById('aiDemoBtn'),
    aiClearBtn: document.getElementById('aiClearBtn'),
    aiBusyBar: document.getElementById('aiBusyBar'),
    aiBusyText: document.getElementById('aiBusyText'),
    aiQcModelBadge: document.getElementById('aiQcModelBadge'),
    aiQcSettingsBtn: document.getElementById('aiQcSettingsBtn'),
    aiResultsWrap: document.getElementById('aiResultsWrap'),
    aiVerdictBadge: document.getElementById('aiVerdictBadge'),
    aiModelTag: document.getElementById('aiModelTag'),
    aiDetectedBoard: document.getElementById('aiDetectedBoard'),
    aiSummaryText: document.getElementById('aiSummaryText'),
    aiFindingsList: document.getElementById('aiFindingsList'),
    aiRepairStepsWrap: document.getElementById('aiRepairStepsWrap'),
    aiTtsToggle: document.getElementById('aiTtsToggle'),
    aiQaThread: document.getElementById('aiQaThread'),
    aiQaInput: document.getElementById('aiQaInput'),
    aiMicBtn: document.getElementById('aiMicBtn'),
    aiQaSendBtn: document.getElementById('aiQaSendBtn'),
    aiQueueSummary: document.getElementById('aiQueueSummary'),
    aiOpenLogBtn: document.getElementById('aiOpenLogBtn'),
    aiSyncQueueBtn: document.getElementById('aiSyncQueueBtn'),
    aiExportHtmlBtn: document.getElementById('aiExportHtmlBtn'),
    aiExportMdBtn: document.getElementById('aiExportMdBtn'),

    // Hands-Free Solder Copilot + Stage Floating Bar
    stageCopilotBar: document.getElementById('stageCopilotBar'),
    stageCopilotDot: document.getElementById('stageCopilotDot'),
    stageCopilotStatus: document.getElementById('stageCopilotStatus'),
    stageCopilotCost: document.getElementById('stageCopilotCost'),
    stageCopilotTalkBtn: document.getElementById('stageCopilotTalkBtn'),
    stageCopilotCheckBtn: document.getElementById('stageCopilotCheckBtn'),
    stageCopilotStopBtn: document.getElementById('stageCopilotStopBtn'),
    copilotStateChip: document.getElementById('copilotStateChip'),
    copilotSettingsBtn: document.getElementById('copilotSettingsBtn'),
    copilotToggleBtn: document.getElementById('copilotToggleBtn'),
    copilotToggleLabel: document.getElementById('copilotToggleLabel'),
    copilotCheckBtn: document.getElementById('copilotCheckBtn'),
    copilotEcoBtn: document.getElementById('copilotEcoBtn'),
    copilotMainBtn: document.getElementById('copilotMainBtn'),
    copilotOpenMicBtn: document.getElementById('copilotOpenMicBtn'),
    copilotWakeBtn: document.getElementById('copilotWakeBtn'),
    copilotWatchOffBtn: document.getElementById('copilotWatchOffBtn'),
    copilotWatch15Btn: document.getElementById('copilotWatch15Btn'),
    copilotWatch30Btn: document.getElementById('copilotWatch30Btn'),
    copilotMeterText: document.getElementById('copilotMeterText'),
    copilotResetMeterBtn: document.getElementById('copilotResetMeterBtn'),
    copilotReplyBox: document.getElementById('copilotReplyBox'),

    // AI Settings & Log Modals
    aiSettingsModal: document.getElementById('aiSettingsModal'),
    closeAiSettingsBtn: document.getElementById('closeAiSettingsBtn'),
    aiApiKeyInput: document.getElementById('aiApiKeyInput'),
    toggleKeyVisBtn: document.getElementById('toggleKeyVisBtn'),
    fetchModelsBtn: document.getElementById('fetchModelsBtn'),
    aiModelSelect: document.getElementById('aiModelSelect'),
    aiAutoFreezeCheck: document.getElementById('aiAutoFreezeCheck'),
    aiSettingsStatus: document.getElementById('aiSettingsStatus'),
    clearAiKeyBtn: document.getElementById('clearAiKeyBtn'),
    testAiKeyBtn: document.getElementById('testAiKeyBtn'),
    saveAiSettingsBtn: document.getElementById('saveAiSettingsBtn'),

    aiLogModal: document.getElementById('aiLogModal'),
    closeAiLogBtn: document.getElementById('closeAiLogBtn'),
    aiLogList: document.getElementById('aiLogList'),
    clearLogBtn: document.getElementById('clearLogBtn'),
    modalSyncQueueBtn: document.getElementById('modalSyncQueueBtn'),
    modalExportHtmlBtn: document.getElementById('modalExportHtmlBtn'),
    modalExportMdBtn: document.getElementById('modalExportMdBtn'),

    // EE AI Brain Offline Lookup & Teach Modal
    brainStatsChip: document.getElementById('brainStatsChip'),
    brainLookupInput: document.getElementById('brainLookupInput'),
    brainLookupBtn: document.getElementById('brainLookupBtn'),
    teachBrainBtn: document.getElementById('teachBrainBtn'),
    brainLookupResult: document.getElementById('brainLookupResult'),
    teachBrainModal: document.getElementById('teachBrainModal'),
    closeTeachBrainBtn: document.getElementById('closeTeachBrainBtn'),
    teachOcrInput: document.getElementById('teachOcrInput'),
    teachWrongInput: document.getElementById('teachWrongInput'),
    teachTruthInput: document.getElementById('teachTruthInput'),
    exportMistakesBtn: document.getElementById('exportMistakesBtn'),
    saveTeachBrainBtn: document.getElementById('saveTeachBrainBtn'),

    // Measure Metrology Pane
    mToolLineBtn: document.getElementById('mToolLineBtn'),
    mToolPitchBtn: document.getElementById('mToolPitchBtn'),
    mToolCircleBtn: document.getElementById('mToolCircleBtn'),
    mToolCalBtn: document.getElementById('mToolCalBtn'),
    caliperPanel: document.getElementById('caliperPanel'),
    caliperCalNote: document.getElementById('caliperCalNote'),
    caliperPrimaryVal: document.getElementById('caliperPrimaryVal'),
    caliperSecondaryVal: document.getElementById('caliperSecondaryVal'),
    smdMatchBadge: document.getElementById('smdMatchBadge'),
    caliperDx: document.getElementById('caliperDx'),
    caliperDy: document.getElementById('caliperDy'),
    caliperAngle: document.getElementById('caliperAngle'),
    pitchControls: document.getElementById('pitchControls'),
    pitchMinusBtn: document.getElementById('pitchMinusBtn'),
    pitchCountVal: document.getElementById('pitchCountVal'),
    pitchPlusBtn: document.getElementById('pitchPlusBtn'),
    pinCaliperBtn: document.getElementById('pinCaliperBtn'),
    centerCaliperBtn: document.getElementById('centerCaliperBtn'),
    clearCaliperBtn: document.getElementById('clearCaliperBtn'),
    pinnedMeasurementsWrap: document.getElementById('pinnedMeasurementsWrap'),

    calibratePanel: document.getElementById('calibratePanel'),
    calSpanPx: document.getElementById('calSpanPx'),
    calMmInput: document.getElementById('calMmInput'),
    saveCalBtn: document.getElementById('saveCalBtn'),
    resetCalPinsBtn: document.getElementById('resetCalPinsBtn'),
    calSavedInfo: document.getElementById('calSavedInfo'),
    clearCalBtn: document.getElementById('clearCalBtn'),

    zoomReadout: document.getElementById('zoomReadout'),
    zoomSlider: document.getElementById('zoomSlider'),
    zoomOutBtn: document.getElementById('zoomOutBtn'),
    zoomInBtn: document.getElementById('zoomInBtn'),

    crosshairToggle: document.getElementById('crosshairToggle'),
    gridToggle: document.getElementById('gridToggle'),

    filterReadout: document.getElementById('filterReadout'),
    filterNormalBtn: document.getElementById('filterNormalBtn'),
    filterGrayBtn: document.getElementById('filterGrayBtn'),
    filterEdgeBtn: document.getElementById('filterEdgeBtn'),
    filterPeakBtn: document.getElementById('filterPeakBtn'),
    edgeControls: document.getElementById('edgeControls'),
    edgeGainSlider: document.getElementById('edgeGainSlider'),
    edgeGainVal: document.getElementById('edgeGainVal'),

    burnInToggle: document.getElementById('burnInToggle'),
    captureBtn: document.getElementById('captureBtn'),
  };

  const ctx = dom.canvas.getContext('2d', { alpha: false });

  // Reusable Offscreen Buffers (Zero Per-Frame Allocation)
  const sourceCanvas = document.createElement('canvas');
  const sourceCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  const freezeCanvas = document.createElement('canvas');
  const freezeCtx = freezeCanvas.getContext('2d');
  const filterCanvas = document.createElement('canvas');
  const filterCtx = filterCanvas.getContext('2d', { willReadFrequently: true });
  const demoCacheCanvas = document.createElement('canvas');
  const demoCacheCtx = demoCacheCanvas.getContext('2d');
  const copilotCapCanvas = document.createElement('canvas');
  const copilotCapCtx = copilotCapCanvas.getContext('2d');
  const motionCanvas = document.createElement('canvas');
  const motionCtx = motionCanvas.getContext('2d', { willReadFrequently: true });
  const orientedCanvas = document.createElement('canvas');
  const orientedCtx = orientedCanvas.getContext('2d');
  const focusCanvas = document.createElement('canvas');
  const focusCtx = focusCanvas.getContext('2d', { willReadFrequently: true });
  const compareRefCanvas = document.createElement('canvas');
  const compareRefCtx = compareRefCanvas.getContext('2d');

  let lumaBuffer = new Uint8Array(0);
  const focusLuma = new Uint8Array(240 * 135);
  const antiGlareLut = new Uint8Array(256);
  let lastLutKey = '';
  let demoCacheKey = '';

  // =========================================================================
  // Persistence Helpers
  // =========================================================================
  function loadStorage() {
    try {
      const rawCal = localStorage.getItem(STORAGE_CAL_KEY);
      if (rawCal) {
        const parsed = JSON.parse(rawCal);
        if (parsed && typeof parsed.profiles === 'object') {
          state.calProfiles = parsed.profiles;
        }
      }
    } catch {
      state.calProfiles = {};
    }

    try {
      const rawPrefs = localStorage.getItem(STORAGE_PREFS_KEY);
      if (rawPrefs) {
        const p = JSON.parse(rawPrefs);
        if (p.resolutionKey && RESOLUTIONS[p.resolutionKey]) state.resolutionKey = p.resolutionKey;
        if (['usb', 'rear', 'front'].includes(p.cameraSource)) state.cameraSource = p.cameraSource;
        if (typeof p.selectedDeviceId === 'string') state.selectedDeviceId = p.selectedDeviceId;
        if (typeof p.selectedDeviceLabel === 'string') state.selectedDeviceLabel = p.selectedDeviceLabel;
        if (typeof p.autoReconnect === 'boolean') state.autoReconnect = p.autoReconnect;
        if (typeof p.showCrosshair === 'boolean') state.showCrosshair = p.showCrosshair;
        if (typeof p.showGrid === 'boolean') state.showGrid = p.showGrid;
        if (typeof p.showFocusMeter === 'boolean') state.showFocusMeter = p.showFocusMeter;
        if (['normal', 'grayscale', 'edge', 'peaking'].includes(p.filter)) state.filter = p.filter;
        if (typeof p.edgeGain === 'number' && p.edgeGain >= 0.5 && p.edgeGain <= 4.0) state.edgeGain = p.edgeGain;
        if ([0, 90, 180, 270].includes(p.rotation)) state.rotation = p.rotation;
        if (typeof p.flipH === 'boolean') state.flipH = p.flipH;
        if (typeof p.flipV === 'boolean') state.flipV = p.flipV;
        if (typeof p.antiGlare === 'number' && p.antiGlare >= 0 && p.antiGlare <= 100) state.antiGlare = p.antiGlare;
        if (typeof p.contrast === 'number' && p.contrast >= 0.5 && p.contrast <= 2.5) state.contrast = p.contrast;
        if (typeof p.brightness === 'number' && p.brightness >= -60 && p.brightness <= 60) state.brightness = p.brightness;
        if (typeof p.burnIn === 'boolean') state.burnIn = p.burnIn;
      }
    } catch {
      // Ignore corrupt preferences
    }
  }

  function saveCalibrationStorage() {
    try {
      localStorage.setItem(
        STORAGE_CAL_KEY,
        JSON.stringify({ profiles: state.calProfiles })
      );
    } catch {
      showToast('Storage full — could not persist calibration');
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(
        STORAGE_PREFS_KEY,
        JSON.stringify({
          resolutionKey: state.resolutionKey,
          cameraSource: state.cameraSource,
          selectedDeviceId: state.selectedDeviceId,
          selectedDeviceLabel: state.selectedDeviceLabel,
          autoReconnect: state.autoReconnect,
          showCrosshair: state.showCrosshair,
          showGrid: state.showGrid,
          showFocusMeter: state.showFocusMeter,
          filter: state.filter,
          edgeGain: state.edgeGain,
          rotation: state.rotation,
          flipH: state.flipH,
          flipV: state.flipV,
          antiGlare: state.antiGlare,
          contrast: state.contrast,
          brightness: state.brightness,
          burnIn: state.burnIn,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }

  function activeResProfileKey() {
    const hi = Math.max(state.sourceWidth, state.sourceHeight);
    const lo = Math.min(state.sourceWidth, state.sourceHeight);
    return `${hi}x${lo}`;
  }

  function getActiveCalibration() {
    return (
      state.calProfiles[activeResProfileKey()] ||
      state.calProfiles[`${state.sourceWidth}x${state.sourceHeight}`] ||
      null
    );
  }

  function getPxPerMm() {
    const cal = getActiveCalibration();
    return cal && cal.pxPerMm > 0 ? cal.pxPerMm : null;
  }

  // =========================================================================
  // Toast & UI Helpers
  // =========================================================================
  function showToast(message) {
    dom.toast.textContent = message;
    dom.toast.classList.add('visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      dom.toast.classList.remove('visible');
    }, 2400);
  }

  function setStatus(status, labelText) {
    state.status = status;
    dom.statusBadge.className = `status-badge status-${status}`;
    dom.statusLabel.textContent = labelText || status.toUpperCase();

    const showOverlay = status === 'standby' || status === 'error';
    dom.cameraOverlay.classList.toggle('hidden', !showOverlay);
    updateTopbarMeta();
    updateFocusMeterUI();
  }

  function updateSourceDimensions(width, height) {
    if (!width || !height) return;
    const changed = state.sourceWidth !== width || state.sourceHeight !== height;
    const prevW = state.sourceWidth || width;
    const prevH = state.sourceHeight || height;

    state.sourceWidth = width;
    state.sourceHeight = height;

    if (sourceCanvas.width !== width || sourceCanvas.height !== height) {
      sourceCanvas.width = width;
      sourceCanvas.height = height;
      filterCanvas.width = width;
      filterCanvas.height = height;
      lumaBuffer = new Uint8Array(width * height);
    }
    if (freezeCanvas.width !== width || freezeCanvas.height !== height) {
      freezeCanvas.width = width;
      freezeCanvas.height = height;
    }

    if (changed) {
      const rx = width / prevW;
      const ry = height / prevH;
      state.calPins.a.x *= rx;
      state.calPins.a.y *= ry;
      state.calPins.b.x *= rx;
      state.calPins.b.y *= ry;
      state.activeCaliper.p1.x *= rx;
      state.activeCaliper.p1.y *= ry;
      state.activeCaliper.p2.x *= rx;
      state.activeCaliper.p2.y *= ry;
      state.pinnedCalipers.forEach((m) => {
        m.p1.x *= rx;
        m.p1.y *= ry;
        m.p2.x *= rx;
        m.p2.y *= ry;
      });
      clampPan();
    }

    dom.hudRes.textContent = `${width}×${height}`;
    updateCalibrationUI();
    updateCaliperUI();
    updateViewFitUI();
  }

  // =========================================================================
  // Coordinate Space Math (SPEC §3)
  // =========================================================================
  function isUsingFillMode(
    vw = state.viewportWidth,
    vh = state.viewportHeight,
    sw = state.sourceWidth,
    sh = state.sourceHeight
  ) {
    if (state.viewFitMode === 'fill') return true;
    if (state.viewFitMode === 'fit') return false;
    // Auto-fill when a portrait camera stream (e.g., phone 1080x1920) is shown
    // in a noticeably wider stage, eliminating oversized black pillarboxes.
    if (!state.demoMode && sh > sw && vw > 0 && vh > 0) {
      return vw / vh > (sw / sh) * 1.15;
    }
    return false;
  }

  function updateViewFitUI() {
    if (!dom.viewFitBtn || !dom.viewFitLabel) return;
    const filling = isUsingFillMode();
    dom.viewFitBtn.classList.toggle('active', filling);
    dom.viewFitBtn.setAttribute('aria-pressed', String(filling));
    dom.viewFitLabel.textContent = filling ? 'Fill' : 'Fit';
    dom.viewFitBtn.title = filling
      ? 'Viewport Fill active — tap to Fit full frame'
      : 'Viewport Fit active — tap to Fill edge-to-edge';
  }

  function getTransform() {
    const vw = state.viewportWidth || 1;
    const vh = state.viewportHeight || 1;
    const sw = state.sourceWidth || 1280;
    const sh = state.sourceHeight || 720;
    const useFill = isUsingFillMode(vw, vh, sw, sh);
    const baseScale = useFill ? Math.max(vw / sw, vh / sh) : Math.min(vw / sw, vh / sh);
    const scale = baseScale * state.zoom;
    return { vw, vh, sw, sh, baseScale, scale };
  }

  function sourceToViewport(sx, sy, transform = getTransform()) {
    return {
      x: transform.vw / 2 + state.panX + (sx - transform.sw / 2) * transform.scale,
      y: transform.vh / 2 + state.panY + (sy - transform.sh / 2) * transform.scale,
    };
  }

  function viewportToSource(vx, vy, transform = getTransform()) {
    return {
      x: transform.sw / 2 + (vx - transform.vw / 2 - state.panX) / transform.scale,
      y: transform.sh / 2 + (vy - transform.vh / 2 - state.panY) / transform.scale,
    };
  }

  function clampSourcePoint(pt) {
    return {
      x: Math.max(0, Math.min(state.sourceWidth, pt.x)),
      y: Math.max(0, Math.min(state.sourceHeight, pt.y)),
    };
  }

  function clampPan() {
    const { vw, vh, sw, sh, scale } = getTransform();
    const maxPanX = Math.max(0, (sw * scale - vw) / 2);
    const maxPanY = Math.max(0, (sh * scale - vh) / 2);
    state.panX = Math.max(-maxPanX, Math.min(maxPanX, state.panX));
    state.panY = Math.max(-maxPanY, Math.min(maxPanY, state.panY));
  }

  function setZoomAnchored(newZoom, focalVx, focalVy) {
    const clamped = Math.max(1.0, Math.min(8.0, newZoom));
    const oldT = getTransform();
    const fx = typeof focalVx === 'number' ? focalVx : oldT.vw / 2;
    const fy = typeof focalVy === 'number' ? focalVy : oldT.vh / 2;

    const srcUnderFocal = viewportToSource(fx, fy, oldT);
    state.zoom = clamped;
    const newScale = oldT.baseScale * state.zoom;

    state.panX = fx - oldT.vw / 2 - (srcUnderFocal.x - oldT.sw / 2) * newScale;
    state.panY = fy - oldT.vh / 2 - (srcUnderFocal.y - oldT.sh / 2) * newScale;
    clampPan();
    updateZoomUI();
  }

  function resetView() {
    state.zoom = 1.0;
    state.panX = 0;
    state.panY = 0;
    updateZoomUI();
  }

  function getVisibleSourceBounds() {
    const t = getTransform();
    const tl = clampSourcePoint(viewportToSource(0, 0, t));
    const br = clampSourcePoint(viewportToSource(t.vw, t.vh, t));
    return { minX: tl.x, minY: tl.y, maxX: br.x, maxY: br.y };
  }

  function centerPinsInView(target) {
    const b = getVisibleSourceBounds();
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    const span = Math.max(30, (b.maxX - b.minX) * 0.22);
    if (target === 'cal') {
      state.calPins.a = clampSourcePoint({ x: cx - span, y: cy });
      state.calPins.b = clampSourcePoint({ x: cx + span, y: cy });
      updateCalibrationUI();
    } else {
      state.activeCaliper.p1 = clampSourcePoint({ x: cx - span, y: cy });
      state.activeCaliper.p2 = clampSourcePoint({ x: cx + span, y: cy });
      updateCaliperUI();
    }
  }

  // =========================================================================
  // USB UVC & Built-In Device Camera Pipeline + Auto-Reconnect (SPEC §2)
  // =========================================================================
  function updateCameraSourceUI() {
    dom.srcUsbBtn.classList.toggle('active', state.cameraSource === 'usb');
    dom.srcRearBtn.classList.toggle('active', state.cameraSource === 'rear');
    dom.srcFrontBtn.classList.toggle('active', state.cameraSource === 'front');
    updateTopbarMeta();
  }

  function updateTorchUI() {
    dom.torchBtn.classList.toggle('hidden', !state.torchSupported);
    dom.torchBtn.classList.toggle('active', state.torchOn);
    dom.torchBtn.setAttribute('aria-pressed', String(state.torchOn));
    dom.torchBtnLabel.textContent = state.torchOn ? 'LED ON' : 'LED';
  }

  async function toggleTorch() {
    if (!state.torchSupported || !state.stream) return;
    const track = state.stream.getVideoTracks()[0];
    if (!track || !track.applyConstraints) return;
    const next = !state.torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] });
      state.torchOn = next;
      updateTorchUI();
      showToast(`Device Camera LED ${next ? 'ON' : 'OFF'}`);
    } catch {
      showToast('LED flashlight control not supported on this lens');
    }
  }

  function scoreCameraDevice(device, source = state.cameraSource) {
    const label = device.label || '';
    let score = 0;
    if (source === 'rear') {
      if (REAR_LABEL_RE.test(label)) score += 90;
      if (FRONT_LABEL_RE.test(label)) score -= 50;
      if (UVC_LABEL_RE.test(label)) score -= 30;
    } else if (source === 'front') {
      if (FRONT_LABEL_RE.test(label)) score += 90;
      if (REAR_LABEL_RE.test(label)) score -= 50;
      if (UVC_LABEL_RE.test(label)) score -= 30;
    } else {
      if (state.selectedDeviceId && device.deviceId === state.selectedDeviceId) score += 100;
      if (state.selectedDeviceLabel && label === state.selectedDeviceLabel) score += 60;
      if (UVC_LABEL_RE.test(label)) score += 45;
      if (BUILTIN_LABEL_RE.test(label)) score -= 25;
    }
    return score;
  }

  function formatFriendlyCameraLabel(label, idx) {
    const clean = label && label.trim() ? label.trim() : `Camera ${idx + 1}`;
    if (UVC_LABEL_RE.test(clean)) return `USB · ${clean}`;
    if (REAR_LABEL_RE.test(clean)) return `Rear · ${clean}`;
    if (FRONT_LABEL_RE.test(clean)) return `Front · ${clean}`;
    return clean;
  }

  async function refreshDeviceList() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
      dom.cameraSelect.innerHTML = '<option value="">MediaDevices API unavailable</option>';
      return [];
    }

    const all = await navigator.mediaDevices.enumerateDevices();
    const videos = all.filter((d) => d.kind === 'videoinput');
    state.devices = videos;

    dom.cameraSelect.innerHTML = '';
    if (videos.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No camera detected';
      dom.cameraSelect.appendChild(opt);
      return [];
    }

    videos.forEach((dev, idx) => {
      const opt = document.createElement('option');
      opt.value = dev.deviceId;
      opt.textContent = formatFriendlyCameraLabel(dev.label, idx);
      dom.cameraSelect.appendChild(opt);
    });

    // Pick best matching device if none currently selected or missing
    const exists = videos.some((v) => v.deviceId === state.selectedDeviceId);
    if (!exists) {
      const ranked = [...videos].sort((a, b) => scoreCameraDevice(b) - scoreCameraDevice(a));
      state.selectedDeviceId = ranked[0].deviceId;
      state.selectedDeviceLabel = ranked[0].label || '';
    }
    dom.cameraSelect.value = state.selectedDeviceId;
    return videos;
  }

  function stopCurrentStream() {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
    clearInterval(state.watchdogTimer);
    state.watchdogTimer = null;

    state.torchSupported = false;
    state.torchOn = false;
    updateTorchUI();

    if (state.stream) {
      state.stream.getTracks().forEach((track) => {
        track.onended = null;
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      state.stream = null;
    }
    if (lastProcessedFrame === dom.video) {
      lastProcessedFrame = null;
    }
    dom.video.srcObject = null;
  }

  function startFrameWatchdog() {
    clearInterval(state.watchdogTimer);
    state.lastVideoTime = dom.video.currentTime || 0;
    state.lastFrameTick = performance.now();

    state.watchdogTimer = setInterval(() => {
      if (state.demoMode || state.status !== 'live' || state.frozen) return;
      const tracks = state.stream ? state.stream.getVideoTracks() : [];
      const trackDead = tracks.length === 0 || tracks[0].readyState === 'ended';
      const now = performance.now();
      const ct = dom.video.currentTime;

      if (ct !== state.lastVideoTime) {
        state.lastVideoTime = ct;
        state.lastFrameTick = now;
        return;
      }

      if (trackDead || now - state.lastFrameTick > 4200) {
        handleStreamLost(state.cameraSource === 'usb' ? 'USB UVC signal interrupted' : 'Device camera stream interrupted');
      }
    }, 1500);
  }

  function handleStreamLost(reason) {
    if (state.demoMode) return;
    stopCurrentStream();

    if (state.autoReconnect) {
      setStatus('reconnecting', 'RECONNECT');
      showToast(`${reason} — auto-reconnecting…`);
      scheduleReconnect();
    } else {
      setStatus('error', 'DISCONNECTED');
      dom.overlayTitle.textContent = 'Camera Disconnected';
      dom.overlayMessage.textContent = `${reason}. Re-seat the USB OTG cable or switch to your tablet's Rear Camera.`;
    }
  }

  function scheduleReconnect() {
    clearTimeout(state.reconnectTimer);
    if (!state.autoReconnect || state.demoMode) return;
    state.reconnectTimer = setTimeout(async () => {
      if (!state.autoReconnect || state.demoMode) return;
      const devices = await refreshDeviceList();
      if (devices.length === 0) {
        scheduleReconnect();
        return;
      }
      let target = devices.find((d) => d.deviceId === state.selectedDeviceId);
      if (!target && state.selectedDeviceLabel) {
        target = devices.find((d) => d.label === state.selectedDeviceLabel);
      }
      if (!target) {
        target = [...devices].sort((a, b) => scoreCameraDevice(b) - scoreCameraDevice(a))[0];
      }
      if (target) {
        state.selectedDeviceId = target.deviceId;
        state.selectedDeviceLabel = target.label || '';
        dom.cameraSelect.value = target.deviceId;
        connectCamera({ silentError: true });
      } else {
        scheduleReconnect();
      }
    }, 2000);
  }

  function setCameraSource(source, { autoConnect = true } = {}) {
    if (!['usb', 'rear', 'front'].includes(source)) return;
    state.cameraSource = source;
    updateCameraSourceUI();

    // Auto-select best matching device for this source if already enumerated
    if (state.devices.length > 0) {
      const ranked = [...state.devices].sort((a, b) => scoreCameraDevice(b, source) - scoreCameraDevice(a, source));
      if (source === 'usb') {
        const uvc = ranked.find((d) => UVC_LABEL_RE.test(d.label || ''));
        state.selectedDeviceId = uvc ? uvc.deviceId : '';
        state.selectedDeviceLabel = uvc ? uvc.label || '' : '';
      } else {
        // Let facingMode pick the exact native lens unless a clear label match exists
        const re = source === 'rear' ? REAR_LABEL_RE : FRONT_LABEL_RE;
        const matched = ranked.find((d) => re.test(d.label || ''));
        state.selectedDeviceId = matched ? matched.deviceId : '';
        state.selectedDeviceLabel = matched ? matched.label || '' : '';
      }
    } else {
      state.selectedDeviceId = '';
      state.selectedDeviceLabel = '';
    }

    savePrefs();
    if (autoConnect) {
      connectCamera({ preferFacingMode: source !== 'usb' });
    }
  }

  async function connectCamera({ silentError = false, preferFacingMode = false } = {}) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('error', 'NO API');
      dom.overlayTitle.textContent = 'Camera API Requires Secure Context';
      dom.overlayMessage.textContent =
        'Open this PWA over HTTPS or localhost on Chrome to access USB UVC or device cameras, or use the offline Test Slide.';
      return;
    }

    state.demoMode = false;
    dom.demoModeBtn.classList.remove('active');
    dom.demoModeBtn.setAttribute('aria-pressed', 'false');

    stopCurrentStream();
    setStatus('connecting', 'CONNECTING');
    dom.reconnectBtn.classList.add('spinning');

    const res = RESOLUTIONS[state.resolutionKey] || RESOLUTIONS['1280x720'];
    const baseVideoConstraint = {
      width: { ideal: res.width },
      height: { ideal: res.height },
      frameRate: { ideal: 30 },
    };

    if (state.cameraSource === 'rear' && (preferFacingMode || !state.selectedDeviceId)) {
      baseVideoConstraint.facingMode = { ideal: 'environment' };
    } else if (state.cameraSource === 'front' && (preferFacingMode || !state.selectedDeviceId)) {
      baseVideoConstraint.facingMode = { ideal: 'user' };
    } else if (state.selectedDeviceId) {
      baseVideoConstraint.deviceId = { exact: state.selectedDeviceId };
    }

    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: baseVideoConstraint,
        audio: false,
      });
    } catch (err) {
      // Fallback 1: relax deviceId / facingMode cleanly
      try {
        const fallbackConstraint = {
          width: { ideal: res.width },
          height: { ideal: res.height },
        };
        if (state.cameraSource === 'rear') fallbackConstraint.facingMode = 'environment';
        else if (state.cameraSource === 'front') fallbackConstraint.facingMode = 'user';
        stream = await navigator.mediaDevices.getUserMedia({
          video: fallbackConstraint,
          audio: false,
        });
      } catch {
        // Fallback 2: any available video camera
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } catch (fallbackErr) {
          dom.reconnectBtn.classList.remove('spinning');
          if (silentError && state.autoReconnect) {
            setStatus('reconnecting', 'RECONNECT');
            scheduleReconnect();
            return;
          }
          const errMsg = fallbackErr && fallbackErr.name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access in browser site settings.'
            : 'No camera stream available. Check USB OTG connection, try Rear/Front device camera, or load the offline Test Slide.';
          setStatus('error', 'NO CAMERA');
          dom.overlayTitle.textContent = 'Camera Connection Failed';
          dom.overlayMessage.textContent = errMsg;
          if (state.autoReconnect && fallbackErr.name !== 'NotAllowedError') {
            scheduleReconnect();
          }
          return;
        }
      }
    }

    dom.reconnectBtn.classList.remove('spinning');
    state.stream = stream;
    dom.video.srcObject = stream;

    const track = stream.getVideoTracks()[0];
    if (track) {
      const settings = track.getSettings ? track.getSettings() : {};
      if (settings.deviceId) state.selectedDeviceId = settings.deviceId;
      if (track.label) state.selectedDeviceLabel = track.label;

      // Sync source badge with actual active track
      if (UVC_LABEL_RE.test(track.label || '')) state.cameraSource = 'usb';
      else if (settings.facingMode === 'environment' || REAR_LABEL_RE.test(track.label || '')) state.cameraSource = 'rear';
      else if (settings.facingMode === 'user' || FRONT_LABEL_RE.test(track.label || '')) state.cameraSource = 'front';
      updateCameraSourceUI();

      // Enable continuous autofocus & probe LED torch capability on built-in Rear cameras
      if (track.getCapabilities) {
        try {
          const caps = track.getCapabilities();
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous') && track.applyConstraints) {
            track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
          }
          state.torchSupported = Boolean(caps.torch);
          state.torchOn = false;
          updateTorchUI();
        } catch {
          state.torchSupported = false;
          updateTorchUI();
        }
      }

      track.onended = () => {
        handleStreamLost(state.cameraSource === 'usb' ? 'USB camera stream ended' : 'Device camera stream ended');
      };
    }

    try {
      await dom.video.play();
    } catch {
      // Autoplay handled by muted + playsinline
    }

    await refreshDeviceList();
    savePrefs();

    const actualW = dom.video.videoWidth || res.width;
    const actualH = dom.video.videoHeight || res.height;
    updateRawDimensions(actualW, actualH);
    setFrozen(false);
    const liveTag = state.cameraSource === 'usb' ? 'USB LIVE' : state.cameraSource === 'rear' ? 'REAR CAM' : 'FRONT CAM';
    setStatus('live', liveTag);
    startFrameWatchdog();
    showToast(`${liveTag} · ${actualW}×${actualH}`);
  }

  // =========================================================================
  // Built-in Offline Metric Calibration Test Slide (Demo Mode)
  // Exact synthetic scale: 120 px/mm @ 1280×720, 60 px/mm @ 640×480
  // =========================================================================
  function enableDemoSlide() {
    stopCurrentStream();
    state.demoMode = true;
    dom.demoModeBtn.classList.add('active');
    dom.demoModeBtn.setAttribute('aria-pressed', 'true');

    const res = RESOLUTIONS[state.resolutionKey] || RESOLUTIONS['1280x720'];
    updateRawDimensions(res.width, res.height);
    setFrozen(false);
    setStatus('demo', 'TEST SLIDE');
    updateViewFitUI();
    demoCacheKey = '';
    showToast(`Test Slide active (${res.width}×${res.height} · true pitch ${res.width === 1280 ? '120' : '60'} px/mm)`);
  }

  function renderDemoSlideToBuffer() {
    const w = state.rawSourceWidth || 1280;
    const h = state.rawSourceHeight || 720;
    const key = `${w}x${h}`;
    if (demoCacheKey === key) return;
    demoCacheKey = key;

    demoCacheCanvas.width = w;
    demoCacheCanvas.height = h;
    const c = demoCacheCtx;

    // Exact ground-truth px/mm for verification (120 px/mm @ 1280x720, 60 px/mm @ 640x480)
    const ppm = w === 1920 ? 180 : w === 1280 ? 120 : 60;

    // 1. Matte dark green-charcoal PCB soldermask background
    const bg = c.createRadialGradient(w * 0.5, h * 0.45, w * 0.08, w * 0.5, h * 0.5, w * 0.72);
    bg.addColorStop(0, '#162820');
    bg.addColorStop(0.6, '#0F1C17');
    bg.addColorStop(1, '#09110E');
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);

    // Subtle fiberglass weave texture
    c.strokeStyle = 'rgba(255, 255, 255, 0.025)';
    c.lineWidth = 1;
    const weave = Math.max(6, Math.round(ppm * 0.08));
    for (let x = 0; x < w; x += weave) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, h);
      c.stroke();
    }
    for (let y = 0; y < h; y += weave) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(w, y);
      c.stroke();
    }

    // 2. Copper PCB Traces (0.25 mm trace width)
    c.strokeStyle = '#244A39';
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.lineWidth = ppm * 0.22;

    const icCx = w * 0.52;
    const icCy = h * 0.42;
    const icW = ppm * 3.0; // 3.0 mm QFN package
    const icH = ppm * 3.0;

    // Draw fanout traces from QFN pins (0.50 mm pitch, 5 pins per side)
    const pinPitch = ppm * 0.5;
    for (let i = -2; i <= 2; i++) {
      const py = icCy + i * pinPitch;
      // Left fanout
      c.beginPath();
      c.moveTo(icCx - icW * 0.5, py);
      c.lineTo(icCx - icW * 0.5 - ppm * 0.9, py);
      c.lineTo(icCx - icW * 0.5 - ppm * 1.4, py + i * ppm * 0.25);
      c.lineTo(w * 0.04, py + i * ppm * 0.25);
      c.stroke();

      // Right fanout
      c.beginPath();
      c.moveTo(icCx + icW * 0.5, py);
      c.lineTo(icCx + icW * 0.5 + ppm * 0.85, py);
      c.lineTo(icCx + icW * 0.5 + ppm * 1.35, py + i * ppm * 0.2);
      c.lineTo(w * 0.96, py + i * ppm * 0.2);
      c.stroke();
    }

    // 3. QFN-20 IC Package (3.00 mm × 3.00 mm) with ENIG Gold Pads (0.50 mm pitch)
    const padLen = ppm * 0.48;
    const padWid = ppm * 0.24;
    for (let i = -2; i <= 2; i++) {
      const offset = i * pinPitch;
      // Left & right pads
      drawEnigPad(c, icCx - icW / 2 - padLen * 0.55, icCy + offset - padWid / 2, padLen, padWid);
      drawEnigPad(c, icCx + icW / 2 - padLen * 0.45, icCy + offset - padWid / 2, padLen, padWid);
      // Top & bottom pads
      drawEnigPad(c, icCx + offset - padWid / 2, icCy - icH / 2 - padLen * 0.55, padWid, padLen);
      drawEnigPad(c, icCx + offset - padWid / 2, icCy + icH / 2 - padLen * 0.45, padWid, padLen);
    }

    // IC Epoxy Body
    c.fillStyle = '#1A1B1E';
    c.strokeStyle = '#34363D';
    c.lineWidth = Math.max(1.5, ppm * 0.025);
    c.fillRect(icCx - icW / 2, icCy - icH / 2, icW, icH);
    c.strokeRect(icCx - icW / 2, icCy - icH / 2, icW, icH);

    // Pin 1 laser dot + laser-etched marking
    c.fillStyle = '#9CA3AF';
    c.beginPath();
    c.arc(icCx - icW * 0.36, icCy - icH * 0.36, ppm * 0.11, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = 'rgba(215, 220, 226, 0.72)';
    c.font = `600 ${Math.round(ppm * 0.34)}px ui-monospace, monospace`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('X4-LAB', icCx, icCy - ppm * 0.22);
    c.font = `500 ${Math.round(ppm * 0.24)}px ui-monospace, monospace`;
    c.fillStyle = 'rgba(180, 186, 194, 0.55)';
    c.fillText('3.0×3.0mm', icCx, icCy + ppm * 0.24);
    c.fillText('P=0.50mm', icCx, icCy + ppm * 0.56);

    // 4. 0603 SMD Resistor (1.60 mm × 0.80 mm) to the left
    const rCx = w * 0.21;
    const rCy = h * 0.30;
    const rW = ppm * 1.6;
    const rH = ppm * 0.8;
    drawEnigPad(c, rCx - rW * 0.62, rCy - rH * 0.58, rW * 0.35, rH * 1.16);
    drawEnigPad(c, rCx + rW * 0.27, rCy - rH * 0.58, rW * 0.35, rH * 1.16);

    // Ceramic body + silver end caps
    c.fillStyle = '#C9CDD4';
    c.fillRect(rCx - rW / 2, rCy - rH / 2, rW * 0.2, rH);
    c.fillRect(rCx + rW * 0.3, rCy - rH / 2, rW * 0.2, rH);
    c.fillStyle = '#181A1F';
    c.fillRect(rCx - rW * 0.3, rCy - rH / 2, rW * 0.6, rH);
    c.fillStyle = '#E5E7EB';
    c.font = `700 ${Math.round(ppm * 0.32)}px ui-monospace, monospace`;
    c.fillText('472', rCx, rCy + 1);

    // Silkscreen label
    c.fillStyle = 'rgba(240, 242, 245, 0.82)';
    c.font = `600 ${Math.round(ppm * 0.22)}px ui-monospace, monospace`;
    c.fillText('R14 · 0603 (1.60mm)', rCx, rCy - rH * 0.85);

    // 5. Fiducial Target (1.00 mm diameter) on upper right
    const fCx = w * 0.83;
    const fCy = h * 0.26;
    c.strokeStyle = 'rgba(218, 174, 84, 0.45)';
    c.lineWidth = Math.max(1.5, ppm * 0.03);
    c.beginPath();
    c.arc(fCx, fCy, ppm * 0.9, 0, Math.PI * 2);
    c.stroke();

    const fg = c.createRadialGradient(fCx - ppm * 0.15, fCy - ppm * 0.15, ppm * 0.05, fCx, fCy, ppm * 0.5);
    fg.addColorStop(0, '#F5D680');
    fg.addColorStop(1, '#B3842B');
    c.fillStyle = fg;
    c.beginPath();
    c.arc(fCx, fCy, ppm * 0.5, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = 'rgba(240, 242, 245, 0.78)';
    c.fillText('Ø1.00mm', fCx, fCy + ppm * 1.15);

    // 6. Precision Etched Metric Calibration Ruler at Bottom (0 mm to 8 mm)
    const rulerMm = 8;
    const rulerW = rulerMm * ppm;
    const rulerX0 = (w - rulerW) / 2;
    const rulerY = h * 0.78;
    const rulerH = h * 0.15;

    // Brushed steel ruler strip
    const rg = c.createLinearGradient(0, rulerY, 0, rulerY + rulerH);
    rg.addColorStop(0, '#D4D7DD');
    rg.addColorStop(0.5, '#BDC2CB');
    rg.addColorStop(1, '#9EA4AF');
    c.fillStyle = rg;
    c.fillRect(rulerX0 - ppm * 0.4, rulerY, rulerW + ppm * 0.8, rulerH);
    c.strokeStyle = '#525660';
    c.lineWidth = 2;
    c.strokeRect(rulerX0 - ppm * 0.4, rulerY, rulerW + ppm * 0.8, rulerH);

    // Ticks every 0.2 mm (5 ticks per mm)
    c.strokeStyle = '#111317';
    c.fillStyle = '#111317';
    c.textAlign = 'center';
    c.textBaseline = 'top';
    c.font = `700 ${Math.round(ppm * 0.24)}px ui-monospace, monospace`;

    for (let step = 0; step <= rulerMm * 5; step++) {
      const mm = step / 5;
      const x = rulerX0 + mm * ppm;
      const isMajor = step % 5 === 0;
      const isHalf = !isMajor && step % 5 === 2.5; // handled by 0.5 below
      let tickH = rulerH * 0.24;
      let lw = Math.max(1, ppm * 0.012);
      if (isMajor) {
        tickH = rulerH * 0.52;
        lw = Math.max(1.5, ppm * 0.02);
      } else if (step % 5 === 0 || isHalf) {
        tickH = rulerH * 0.36;
      }

      c.lineWidth = lw;
      c.beginPath();
      c.moveTo(x, rulerY);
      c.lineTo(x, rulerY + tickH);
      c.stroke();

      if (isMajor) {
        c.fillText(`${mm}`, x, rulerY + tickH + ppm * 0.07);
      }
    }

    // Add 0.5 mm medium ticks explicitly
    c.lineWidth = Math.max(1.2, ppm * 0.016);
    for (let m = 0; m < rulerMm; m++) {
      const x = rulerX0 + (m + 0.5) * ppm;
      c.beginPath();
      c.moveTo(x, rulerY);
      c.lineTo(x, rulerY + rulerH * 0.38);
      c.stroke();
    }

    c.textAlign = 'left';
    c.font = `700 ${Math.round(ppm * 0.19)}px ui-monospace, monospace`;
    c.fillText('mm', rulerX0 + rulerW + ppm * 0.1, rulerY + rulerH * 0.58);
    state.frameRevision++;
  }

  function drawEnigPad(c, x, y, w, h) {
    const g = c.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, '#E8C56C');
    g.addColorStop(0.5, '#CFA243');
    g.addColorStop(1, '#9D7426');
    c.fillStyle = g;
    c.fillRect(x, y, w, h);
    c.strokeStyle = 'rgba(255, 240, 195, 0.35)';
    c.lineWidth = 1;
    c.strokeRect(x, y, w, h);
  }

  // =========================================================================
  // Orientation, Real-Time Tuning, Focus Peaking & Compare (v3.0.0)
  // =========================================================================
  function getOrientedDimensions(rawW, rawH) {
    if (state.rotation === 90 || state.rotation === 270) {
      return { width: rawH, height: rawW };
    }
    return { width: rawW, height: rawH };
  }

  function updateRawDimensions(rawW, rawH) {
    if (!rawW || !rawH) return;
    state.rawSourceWidth = rawW;
    state.rawSourceHeight = rawH;
    const eff = getOrientedDimensions(rawW, rawH);
    updateSourceDimensions(eff.width, eff.height);
    updateTopbarMeta();
  }

  function rotateFrozenBuffer(deltaDeg, toggleFlipH, toggleFlipV) {
    if (!state.frozen || !freezeCanvas.width || !freezeCanvas.height) return;
    const oldW = freezeCanvas.width;
    const oldH = freezeCanvas.height;
    const swap = deltaDeg === 90 || deltaDeg === 270;
    const newW = swap ? oldH : oldW;
    const newH = swap ? oldW : oldH;

    orientedCanvas.width = newW;
    orientedCanvas.height = newH;
    orientedCtx.save();
    orientedCtx.clearRect(0, 0, newW, newH);
    orientedCtx.translate(newW / 2, newH / 2);
    if (deltaDeg) orientedCtx.rotate((deltaDeg * Math.PI) / 180);
    if (toggleFlipH) orientedCtx.scale(-1, 1);
    if (toggleFlipV) orientedCtx.scale(1, -1);
    orientedCtx.drawImage(freezeCanvas, -oldW / 2, -oldH / 2, oldW, oldH);
    orientedCtx.restore();

    freezeCanvas.width = newW;
    freezeCanvas.height = newH;
    freezeCtx.drawImage(orientedCanvas, 0, 0, newW, newH);
  }

  function setOrientation({ rotation = state.rotation, flipH = state.flipH, flipV = state.flipV } = {}) {
    const nextRot = ((rotation % 360) + 360) % 360;
    const deltaDeg = ((nextRot - state.rotation) + 360) % 360;
    const flipHChanged = flipH !== state.flipH;
    const flipVChanged = flipV !== state.flipV;

    if (state.frozen) {
      rotateFrozenBuffer(deltaDeg, flipHChanged, flipVChanged);
    }

    state.rotation = nextRot;
    state.flipH = Boolean(flipH);
    state.flipV = Boolean(flipV);

    const eff = getOrientedDimensions(state.rawSourceWidth || 1280, state.rawSourceHeight || 720);
    updateSourceDimensions(eff.width, eff.height);
    state.frameRevision++;
    updateOrientationUI();
    savePrefs();
  }

  function rotateClockwise90() {
    setOrientation({ rotation: (state.rotation + 90) % 360 });
    showToast(`Rotated ${state.rotation}°`);
  }

  function updateOrientationUI() {
    const parts = [];
    if (state.rotation !== 0) parts.push(`${state.rotation}°`);
    if (state.flipH) parts.push('H');
    if (state.flipV) parts.push('V');
    const summary = parts.length ? parts.join('·') : '0°';

    if (dom.orientReadout) dom.orientReadout.textContent = summary;
    if (dom.hudOrient) {
      dom.hudOrient.classList.toggle('hidden', parts.length === 0);
      dom.hudOrient.textContent = summary;
    }
    if (dom.rot180Btn) dom.rot180Btn.classList.toggle('active', state.rotation === 180);
    if (dom.flipHBtn) {
      dom.flipHBtn.classList.toggle('active', state.flipH);
      dom.flipHBtn.setAttribute('aria-pressed', String(state.flipH));
    }
    if (dom.flipVBtn) {
      dom.flipVBtn.classList.toggle('active', state.flipV);
      dom.flipVBtn.setAttribute('aria-pressed', String(state.flipV));
    }
    if (dom.quickRotateBtn) {
      dom.quickRotateBtn.classList.toggle('active', state.rotation !== 0 || state.flipH || state.flipV);
    }
  }

  function updateTuningUI() {
    if (dom.antiGlareSlider) dom.antiGlareSlider.value = String(state.antiGlare);
    if (dom.antiGlareVal) dom.antiGlareVal.textContent = `${state.antiGlare}%`;
    if (dom.contrastSlider) dom.contrastSlider.value = String(state.contrast);
    if (dom.contrastVal) dom.contrastVal.textContent = `${state.contrast.toFixed(2)}×`;
    if (dom.brightnessSlider) dom.brightnessSlider.value = String(state.brightness);
    if (dom.brightnessVal) dom.brightnessVal.textContent = `${state.brightness > 0 ? '+' : ''}${state.brightness}`;
    state.frameRevision++;
  }

  function rebuildTuningLut() {
    const key = `${state.brightness}|${state.contrast}|${state.antiGlare}`;
    if (key === lastLutKey) return;
    lastLutKey = key;

    const c = state.contrast;
    const b = state.brightness;
    const glareK = state.antiGlare / 100;
    const knee = 172;

    for (let i = 0; i < 256; i++) {
      let v = (i - 128) * c + 128 + b;
      if (glareK > 0 && v > knee) {
        const excess = v - knee;
        v = knee + excess * (1 - glareK * 0.68);
      }
      antiGlareLut[i] = v <= 0 ? 0 : v >= 255 ? 255 : v | 0;
    }
  }

  function acquireActiveFrame() {
    if (state.frozen) {
      return freezeCanvas;
    }

    let raw = null;
    if (state.demoMode) {
      renderDemoSlideToBuffer();
      raw = demoCacheCanvas;
    } else if (state.status === 'live' && dom.video.readyState >= 2 && dom.video.videoWidth > 0) {
      if (dom.video.videoWidth !== state.rawSourceWidth || dom.video.videoHeight !== state.rawSourceHeight) {
        updateRawDimensions(dom.video.videoWidth, dom.video.videoHeight);
      }
      raw = dom.video;
    }

    if (!raw) return null;

    if (state.rotation === 0 && !state.flipH && !state.flipV) {
      return raw;
    }

    const ew = state.sourceWidth;
    const eh = state.sourceHeight;
    const rw = state.rawSourceWidth || ew;
    const rh = state.rawSourceHeight || eh;
    if (orientedCanvas.width !== ew || orientedCanvas.height !== eh) {
      orientedCanvas.width = ew;
      orientedCanvas.height = eh;
    }
    orientedCtx.save();
    orientedCtx.clearRect(0, 0, ew, eh);
    orientedCtx.translate(ew / 2, eh / 2);
    orientedCtx.rotate((state.rotation * Math.PI) / 180);
    orientedCtx.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);
    orientedCtx.drawImage(raw, -rw / 2, -rh / 2, rw, rh);
    orientedCtx.restore();
    return orientedCanvas;
  }

  const lastFilterMeta = {
    frame: null,
    videoTime: -1,
    filter: '',
    gain: 0,
    tuneKey: '',
    w: 0,
    h: 0,
    revision: -1,
  };

  function applyFilter(rawFrame) {
    if (!rawFrame) return null;
    if (state.filter === 'normal' && state.antiGlare === 0) return rawFrame;

    const w = state.sourceWidth;
    const h = state.sourceHeight;
    const tuneKey = `${state.brightness}|${state.contrast}|${state.antiGlare}`;
    const vidTime = (!state.frozen && !state.demoMode && dom.video) ? dom.video.currentTime : -1;
    if (
      lastFilterMeta.frame === rawFrame &&
      lastFilterMeta.videoTime === vidTime &&
      lastFilterMeta.filter === state.filter &&
      lastFilterMeta.gain === state.edgeGain &&
      lastFilterMeta.tuneKey === tuneKey &&
      lastFilterMeta.w === w &&
      lastFilterMeta.h === h &&
      lastFilterMeta.revision === state.frameRevision
    ) {
      return filterCanvas;
    }

    if (filterCanvas.width !== w || filterCanvas.height !== h) {
      filterCanvas.width = w;
      filterCanvas.height = h;
    }
    filterCtx.drawImage(rawFrame, 0, 0, w, h);
    const imgData = filterCtx.getImageData(0, 0, w, h);
    const data = imgData.data;

    rebuildTuningLut();
    const hasTune = state.antiGlare > 0 || state.brightness !== 0 || Math.abs(state.contrast - 1) > 0.01;
    if (hasTune) {
      for (let i = 0; i < data.length; i += 4) {
        data[i] = antiGlareLut[data[i]];
        data[i + 1] = antiGlareLut[data[i + 1]];
        data[i + 2] = antiGlareLut[data[i + 2]];
      }
    }

    if (state.filter === 'normal') {
      filterCtx.putImageData(imgData, 0, 0);
    } else if (state.filter === 'grayscale') {
      const contrast = 1.18;
      for (let i = 0; i < data.length; i += 4) {
        let y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        y = (y - 128) * contrast + 128;
        const c = y < 0 ? 0 : y > 255 ? 255 : y;
        data[i] = c;
        data[i + 1] = c;
        data[i + 2] = c;
        data[i + 3] = 255;
      }
      filterCtx.putImageData(imgData, 0, 0);
    } else if (state.filter === 'edge' || state.filter === 'peaking') {
      if (lumaBuffer.length !== w * h) {
        lumaBuffer = new Uint8Array(w * h);
      }
      for (let p = 0, i = 0; p < lumaBuffer.length; p++, i += 4) {
        lumaBuffer[p] = (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) >> 8;
      }

      const gain = state.edgeGain;
      if (state.filter === 'edge') {
        for (let x = 0; x < w; x++) {
          const top = x * 4;
          const bot = ((h - 1) * w + x) * 4;
          data[top] = data[top + 1] = data[top + 2] = 10;
          data[bot] = data[bot + 1] = data[bot + 2] = 10;
        }
        for (let y = 1; y < h - 1; y++) {
          const row = y * w;
          const rowUp = row - w;
          const rowDn = row + w;
          const leftIdx = row * 4;
          const rightIdx = (row + w - 1) * 4;
          data[leftIdx] = data[leftIdx + 1] = data[leftIdx + 2] = 10;
          data[rightIdx] = data[rightIdx + 1] = data[rightIdx + 2] = 10;

          for (let x = 1; x < w - 1; x++) {
            const tl = lumaBuffer[rowUp + x - 1];
            const tc = lumaBuffer[rowUp + x];
            const tr = lumaBuffer[rowUp + x + 1];
            const ml = lumaBuffer[row + x - 1];
            const mr = lumaBuffer[row + x + 1];
            const bl = lumaBuffer[rowDn + x - 1];
            const bc = lumaBuffer[rowDn + x];
            const br = lumaBuffer[rowDn + x + 1];

            const gx = -tl + tr - (ml << 1) + (mr << 1) - bl + br;
            const gy = -tl - (tc << 1) - tr + bl + (bc << 1) + br;
            let mag = ((gx < 0 ? -gx : gx) + (gy < 0 ? -gy : gy)) * 0.5 * gain;
            if (mag < 18) mag = 0;
            else if (mag > 255) mag = 255;

            const out = (row + x) * 4;
            const v = mag | 0;
            data[out] = v > 190 ? 255 : Math.min(255, 10 + v);
            data[out + 1] = v > 190 ? Math.min(255, 195 + ((v - 190) * 0.9)) : Math.min(255, 10 + (v * 0.92));
            data[out + 2] = v > 190 ? Math.min(255, 165 + ((v - 190) * 1.1)) : Math.min(255, 12 + (v * 0.85));
            data[out + 3] = 255;
          }
        }
      } else {
        // Focus Peaking: highlight crisp edges in vivid green over live color image
        const thresh = Math.max(24, 92 / gain);
        for (let y = 1; y < h - 1; y++) {
          const row = y * w;
          const rowUp = row - w;
          const rowDn = row + w;
          for (let x = 1; x < w - 1; x++) {
            const gx = -lumaBuffer[row + x - 1] + lumaBuffer[row + x + 1];
            const gy = -lumaBuffer[rowUp + x] + lumaBuffer[rowDn + x];
            const mag = (gx < 0 ? -gx : gx) + (gy < 0 ? -gy : gy);
            if (mag > thresh) {
              const out = (row + x) * 4;
              data[out] = Math.min(255, data[out] * 0.35 + 16);
              data[out + 1] = 245;
              data[out + 2] = Math.min(255, data[out + 2] * 0.35 + 75);
            }
          }
        }
      }
      filterCtx.putImageData(imgData, 0, 0);
    }

    Object.assign(lastFilterMeta, {
      frame: rawFrame,
      videoTime: vidTime,
      filter: state.filter,
      gain: state.edgeGain,
      tuneKey,
      w,
      h,
      revision: state.frameRevision,
    });
    return filterCanvas;
  }

  function updateFocusMeterUI() {
    const active = state.status === 'live' || state.demoMode;
    if (dom.hudFocusChip) {
      dom.hudFocusChip.classList.toggle('hidden', !state.showFocusMeter || !active);
    }
    const pct = active ? Math.min(100, Math.round((state.focusScore / Math.max(18, state.focusPeak)) * 100)) : 0;
    const isSharp = active && state.focusScore >= 22 && pct >= 76;

    if (dom.hudFocusBarFill) dom.hudFocusBarFill.style.width = `${pct}%`;
    if (dom.hudFocusVal) dom.hudFocusVal.textContent = active ? String(Math.round(state.focusScore)) : '--';
    if (dom.hudFocusChip) dom.hudFocusChip.classList.toggle('is-sharp', isSharp);

    if (dom.focusMeterBarFill) {
      dom.focusMeterBarFill.style.width = `${pct}%`;
      dom.focusMeterBarFill.classList.toggle('is-sharp', isSharp);
    }
    if (dom.focusScoreVal) dom.focusScoreVal.textContent = active ? `${Math.round(state.focusScore)}` : '--';
  }

  function updateFocusMeter(rawFrame, now) {
    if (!rawFrame || state.frozen || now - state.lastFocusTick < 350) return;
    if (!state.showFocusMeter && state.mode !== 'bench') return;
    state.lastFocusTick = now;

    const fw = 240;
    const fh = 135;
    if (focusCanvas.width !== fw || focusCanvas.height !== fh) {
      focusCanvas.width = fw;
      focusCanvas.height = fh;
    }
    focusCtx.drawImage(rawFrame, 0, 0, fw, fh);
    const data = focusCtx.getImageData(0, 0, fw, fh).data;
    const n = fw * fh;
    const gray = focusLuma;
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      gray[p] = (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) >> 8;
    }

    let sum = 0;
    let sumSq = 0;
    let count = 0;
    for (let y = 1; y < fh - 1; y += 2) {
      const row = y * fw;
      for (let x = 1; x < fw - 1; x += 2) {
        const lap = gray[row - fw + x] + gray[row + fw + x] + gray[row + x - 1] + gray[row + x + 1] - 4 * gray[row + x];
        sum += lap;
        sumSq += lap * lap;
        count++;
      }
    }
    if (count > 0) {
      const mean = sum / count;
      const variance = Math.max(0, sumSq / count - mean * mean);
      state.focusScore = Math.round((variance * 0.45) * 10) / 10;
      state.focusPeak = Math.max(state.focusScore, state.focusPeak * 0.992, 24);
      updateFocusMeterUI();
    }
  }

  // =========================================================================
  // Golden-Board A/B Compare Controller ($0 Visual Verification)
  // =========================================================================
  function clearCompareBlink() {
    clearInterval(state.compare.blinkTimer);
    state.compare.blinkTimer = null;
    state.compare.blinkOn = false;
  }

  function updateCompareUI() {
    const c = state.compare;
    if (dom.compareStatusChip) {
      dom.compareStatusChip.textContent = c.active ? (c.refLabel || 'REF ACTIVE').slice(0, 14).toUpperCase() : 'NO REF';
      dom.compareStatusChip.classList.toggle('is-speaking', c.active);
    }
    if (dom.compareModeSplitBtn) dom.compareModeSplitBtn.classList.toggle('active', c.mode === 'split');
    if (dom.compareModeBlendBtn) dom.compareModeBlendBtn.classList.toggle('active', c.mode === 'blend');
    if (dom.compareModeBlinkBtn) dom.compareModeBlinkBtn.classList.toggle('active', c.mode === 'blink');
    if (dom.compareOpacityRow) dom.compareOpacityRow.classList.toggle('hidden', c.mode !== 'blend');
    if (dom.nudgeScaleVal) dom.nudgeScaleVal.textContent = `${c.scale.toFixed(2)}×`;
    if (state.mode === 'compare' && dom.modeHint) {
      dom.modeHint.textContent = c.active ? (c.mode === 'split' ? 'SWIPE DIVIDER' : c.mode.toUpperCase()) : 'LOAD REF';
    }
  }

  function setCompareMode(cmpMode) {
    state.compare.mode = ['split', 'blend', 'blink'].includes(cmpMode) ? cmpMode : 'split';
    clearCompareBlink();
    if (state.compare.active && state.compare.mode === 'blink') {
      state.compare.blinkOn = true;
      state.compare.blinkTimer = setInterval(() => {
        state.compare.blinkOn = !state.compare.blinkOn;
      }, 750);
    }
    updateCompareUI();
  }

  function captureCompareRefFromLive() {
    const frame = acquireActiveFrame() || lastProcessedFrame;
    if (!frame) {
      showToast('No active camera frame to capture as Reference');
      return;
    }
    compareRefCanvas.width = state.sourceWidth;
    compareRefCanvas.height = state.sourceHeight;
    compareRefCtx.drawImage(frame, 0, 0, state.sourceWidth, state.sourceHeight);
    state.compare.active = true;
    state.compare.offsetX = 0;
    state.compare.offsetY = 0;
    state.compare.scale = 1.0;
    state.compare.refLabel = 'Live Ref';
    setCompareMode(state.compare.mode);
    showToast('Captured Reference Board — drag cyan divider to compare');
  }

  function loadCompareRefFromBlobOrImage(blobOrFile, label = 'Golden Ref') {
    const url = URL.createObjectURL(blobOrFile);
    const img = new Image();
    img.onload = () => {
      const rw = state.sourceWidth || 1280;
      const rh = state.sourceHeight || 720;
      compareRefCanvas.width = rw;
      compareRefCanvas.height = rh;
      compareRefCtx.fillStyle = '#060708';
      compareRefCtx.fillRect(0, 0, rw, rh);
      const fitScale = Math.min(rw / img.naturalWidth, rh / img.naturalHeight);
      const dw = img.naturalWidth * fitScale;
      const dh = img.naturalHeight * fitScale;
      compareRefCtx.drawImage(img, (rw - dw) / 2, (rh - dh) / 2, dw, dh);
      URL.revokeObjectURL(url);

      state.compare.active = true;
      state.compare.offsetX = 0;
      state.compare.offsetY = 0;
      state.compare.scale = 1.0;
      state.compare.refLabel = label;
      setCompareMode(state.compare.mode);
      showToast(`Loaded Golden Ref (${label})`);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      showToast('Could not decode reference image');
    };
    img.src = url;
  }

  function clearCompareRef() {
    clearCompareBlink();
    state.compare.active = false;
    state.compare.refLabel = '';
    state.compare.offsetX = 0;
    state.compare.offsetY = 0;
    state.compare.scale = 1.0;
    updateCompareUI();
    showToast('Reference board overlay cleared');
  }

  function drawCompareOverlay(c, t) {
    const cmp = state.compare;
    if (!cmp.active || !compareRefCanvas.width || !compareRefCanvas.height) return;

    const dw = t.sw * t.scale * cmp.scale;
    const dh = t.sh * t.scale * cmp.scale;
    const dx = t.vw / 2 + state.panX + cmp.offsetX * t.scale - dw / 2;
    const dy = t.vh / 2 + state.panY + cmp.offsetY * t.scale - dh / 2;

    c.save();
    if (cmp.mode === 'split') {
      const sx = Math.round(t.vw * cmp.splitX);
      c.save();
      c.beginPath();
      c.rect(0, 0, sx, t.vh);
      c.clip();
      c.fillStyle = '#060708';
      c.fillRect(0, 0, sx, t.vh);
      c.imageSmoothingEnabled = state.zoom < 4.5;
      c.drawImage(compareRefCanvas, dx, dy, dw, dh);
      c.restore();

      // Cyan divider line + touch drag knob
      c.strokeStyle = 'rgba(0, 0, 0, 0.85)';
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(sx + 0.5, 0);
      c.lineTo(sx + 0.5, t.vh);
      c.stroke();

      c.strokeStyle = '#22D3EE';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(sx + 0.5, 0);
      c.lineTo(sx + 0.5, t.vh);
      c.stroke();

      const cy = t.vh / 2;
      c.fillStyle = '#0E1014';
      c.strokeStyle = '#22D3EE';
      c.lineWidth = 2;
      c.beginPath();
      c.arc(sx, cy, 14, 0, Math.PI * 2);
      c.fill();
      c.stroke();

      c.fillStyle = '#22D3EE';
      c.font = '700 9px ui-monospace, monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('◀▶', sx, cy + 0.5);

      // REF / LIVE labels
      c.font = '800 10px ui-monospace, monospace';
      if (sx > 54) {
        c.fillStyle = 'rgba(11, 12, 14, 0.85)';
        c.fillRect(sx - 44, 52, 36, 18);
        c.fillStyle = '#22D3EE';
        c.fillText('REF', sx - 26, 61);
      }
      if (t.vw - sx > 58) {
        c.fillStyle = 'rgba(11, 12, 14, 0.85)';
        c.fillRect(sx + 8, 52, 38, 18);
        c.fillStyle = '#22C55E';
        c.fillText('LIVE', sx + 27, 61);
      }
    } else if (cmp.mode === 'blend') {
      c.globalAlpha = cmp.opacity;
      c.imageSmoothingEnabled = state.zoom < 4.5;
      c.drawImage(compareRefCanvas, dx, dy, dw, dh);
      c.globalAlpha = 1;
    } else if (cmp.mode === 'blink') {
      if (cmp.blinkOn) {
        c.imageSmoothingEnabled = state.zoom < 4.5;
        c.drawImage(compareRefCanvas, dx, dy, dw, dh);
      }
      c.font = '800 10.5px ui-monospace, monospace';
      const tag = cmp.blinkOn ? 'BLINK: REF' : 'BLINK: LIVE';
      c.fillStyle = 'rgba(11, 12, 14, 0.9)';
      c.strokeStyle = cmp.blinkOn ? '#22D3EE' : '#22C55E';
      c.lineWidth = 1.2;
      c.fillRect(t.vw / 2 - 46, 52, 92, 20);
      c.strokeRect(t.vw / 2 - 46, 52, 92, 20);
      c.fillStyle = cmp.blinkOn ? '#22D3EE' : '#22C55E';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(tag, t.vw / 2, 62);
    }
    c.restore();
  }

  // =========================================================================
  // Canvas Overlay & Annotation Rendering
  // =========================================================================
  function drawScene(targetCtx, transform, processedFrame, options = {}) {
    const { vw, vh, sw, sh, scale } = transform;
    const includeInteractiveLoupe = Boolean(options.includeLoupe);
    const includeCalibrationOverlay = Boolean(options.includeCalibration);
    const drawableFrame =
      processedFrame &&
      (!(processedFrame instanceof HTMLVideoElement) ||
        (processedFrame.readyState >= 2 && processedFrame.videoWidth > 0))
        ? processedFrame
        : null;

    // Clear stage
    targetCtx.fillStyle = '#060708';
    targetCtx.fillRect(0, 0, vw, vh);

    // Draw live / filtered source image
    if (drawableFrame) {
      const drawW = sw * scale;
      const drawH = sh * scale;
      const drawX = vw / 2 + state.panX - drawW / 2;
      const drawY = vh / 2 + state.panY - drawH / 2;

      const useGpuFilter =
        state.filter === 'normal' &&
        state.antiGlare === 0 &&
        (state.brightness !== 0 || Math.abs(state.contrast - 1) > 0.01);

      targetCtx.save();
      targetCtx.imageSmoothingEnabled = state.zoom < 4.5;
      targetCtx.imageSmoothingQuality = 'high';
      if (useGpuFilter && 'filter' in targetCtx) {
        const bPct = Math.max(20, Math.round(100 + state.brightness * 1.5));
        const cPct = Math.round(state.contrast * 100);
        targetCtx.filter = `brightness(${bPct}%) contrast(${cPct}%)`;
      }
      targetCtx.drawImage(drawableFrame, drawX, drawY, drawW, drawH);
      targetCtx.restore();
    }

    // 0. Golden-Board A/B Compare Overlay
    if (state.compare.active) {
      drawCompareOverlay(targetCtx, transform);
    }

    // 1. Millimeter Grid Overlay
    if (state.showGrid) {
      drawMillimeterGrid(targetCtx, transform);
    }

    // 2. Precision Crosshair Overlay
    if (state.showCrosshair) {
      drawCrosshair(targetCtx, transform);
    }

    // 3. AI Spatial Detections (Locked to native source coordinates, burns into PNG if enabled)
    if (
      state.aiConfig &&
      state.aiConfig.showAiBoxes &&
      state.aiResult &&
      Array.isArray(state.aiResult.detections) &&
      state.aiResult.detections.length > 0
    ) {
      drawAiDetections(targetCtx, transform);
    }

    // 4. Pinned Calipers + Active Caliper
    state.pinnedCalipers.forEach((seg, idx) => {
      drawMeasurementSegment(targetCtx, transform, seg.p1, seg.p2, {
        color: '#FA5804',
        secondary: '#FFB38A',
        labelPrefix: `M${idx + 1}`,
        isActive: false,
        tool: seg.tool || 'line',
        pitchPins: seg.pitchPins || 5,
      });
    });

    if (state.mode === 'measure' && state.measureTool !== 'calibrate') {
      drawMeasurementSegment(
        targetCtx,
        transform,
        state.activeCaliper.p1,
        state.activeCaliper.p2,
        {
          color: '#FA5804',
          secondary: '#FFFFFF',
          labelPrefix: '',
          isActive: true,
          tool: state.measureTool,
          pitchPins: state.pitchPins,
        }
      );
    }

    // 5. Two-Point Calibration Pins
    if (includeCalibrationOverlay && state.mode === 'measure' && state.measureTool === 'calibrate') {
      drawCalibrationSegment(targetCtx, transform);
    }

    // 6. Dynamic Physical Scale Bar
    drawScaleBar(targetCtx, transform);

    // 7. Auto 4x Precision Optical Loupe while dragging any pin
    if (
      includeInteractiveLoupe &&
      drawableFrame &&
      state.dragTarget &&
      typeof state.dragTarget === 'object'
    ) {
      drawDragLoupe(targetCtx, transform, drawableFrame);
    }
  }

  function detectionBoxToSourceRect(box2d, sw = state.sourceWidth, sh = state.sourceHeight) {
    const [ymin, xmin, ymax, xmax] = box2d;
    const x0 = (xmin / 1000) * sw;
    const y0 = (ymin / 1000) * sh;
    const x1 = (xmax / 1000) * sw;
    const y1 = (ymax / 1000) * sh;
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
  }

  function severityStrokeColor(sev) {
    if (sev === 'fail') return '#EF4444';
    if (sev === 'warn') return '#F59E0B';
    if (sev === 'pass') return '#22C55E';
    return '#38BDF8';
  }

  function drawAiDetections(c, t) {
    const pxPerMm = getPxPerMm();
    c.save();

    state.aiResult.detections.forEach((det) => {
      if (!det.box_2d) return;
      const src = detectionBoxToSourceRect(det.box_2d, t.sw, t.sh);
      const tl = sourceToViewport(src.x0, src.y0, t);
      const br = sourceToViewport(src.x1, src.y1, t);
      const bw = br.x - tl.x;
      const bh = br.y - tl.y;
      if (bw < 4 || bh < 4) return;

      const isSelected = state.aiSelectedId === det.id;
      const color = isSelected ? '#FA5804' : severityStrokeColor(det.severity);
      const corner = Math.max(8, Math.min(20, Math.min(bw, bh) * 0.28));

      // Subtle translucent tint
      c.fillStyle = isSelected ? 'rgba(250, 88, 4, 0.14)' : 'rgba(13, 13, 15, 0.14)';
      c.fillRect(tl.x, tl.y, bw, bh);

      // Thin dashed frame
      c.strokeStyle = color;
      c.globalAlpha = isSelected ? 0.9 : 0.45;
      c.lineWidth = isSelected ? 1.5 : 1;
      c.setLineDash([4, 4]);
      c.strokeRect(tl.x, tl.y, bw, bh);
      c.setLineDash([]);
      c.globalAlpha = 1;

      // Industrial corner brackets with dark backing
      const drawBrackets = (strokeCol, lw) => {
        c.strokeStyle = strokeCol;
        c.lineWidth = lw;
        c.beginPath();
        // TL
        c.moveTo(tl.x, tl.y + corner);
        c.lineTo(tl.x, tl.y);
        c.lineTo(tl.x + corner, tl.y);
        // TR
        c.moveTo(br.x - corner, tl.y);
        c.lineTo(br.x, tl.y);
        c.lineTo(br.x, tl.y + corner);
        // BL
        c.moveTo(tl.x, br.y - corner);
        c.lineTo(tl.x, br.y);
        c.lineTo(tl.x + corner, br.y);
        // BR
        c.moveTo(br.x - corner, br.y);
        c.lineTo(br.x, br.y);
        c.lineTo(br.x, br.y - corner);
        c.stroke();
      };

      drawBrackets('rgba(0, 0, 0, 0.85)', isSelected ? 5 : 4);
      drawBrackets(color, isSelected ? 2.8 : 2.1);

      // Header tag pill above box
      const sizeStr = pxPerMm
        ? ` · ${(src.w / pxPerMm).toFixed(2)}×${(src.h / pxPerMm).toFixed(2)}mm`
        : '';
      const tagText = `${det.id} ${det.label}${sizeStr}`;
      c.font = '700 10.5px ui-monospace, monospace';
      const tw = c.measureText(tagText).width;
      const pillW = tw + 10;
      const pillH = 18;
      const px = Math.max(6, Math.min(t.vw - pillW - 6, tl.x));
      const py = tl.y - pillH - 4 >= 44 ? tl.y - pillH - 4 : br.y + 4;

      c.fillStyle = 'rgba(13, 13, 15, 0.92)';
      c.strokeStyle = color;
      c.lineWidth = 1.15;
      c.fillRect(px, py, pillW, pillH);
      c.strokeRect(px, py, pillW, pillH);

      c.fillStyle = '#F2F2F4';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(tagText, px + 5, py + pillH / 2 + 0.5);
    });

    c.restore();
  }

  function drawMillimeterGrid(c, t) {
    const pxPerMm = getPxPerMm();
    const origin = sourceToViewport(t.sw / 2, t.sh / 2, t);

    let majorStepPx;
    let minorDivisions = 1;
    let gridTag = '';

    if (pxPerMm) {
      let majorMm = 1.0;
      let screenStep = pxPerMm * t.scale;
      if (screenStep < 18) {
        majorMm = 5.0;
        screenStep = majorMm * pxPerMm * t.scale;
      }
      if (screenStep < 18) {
        majorMm = 10.0;
        screenStep = majorMm * pxPerMm * t.scale;
      }
      majorStepPx = majorMm * pxPerMm * t.scale;
      if (majorMm === 1.0 && screenStep >= 140) minorDivisions = 5; // 0.2 mm
      else if (majorMm === 1.0 && screenStep >= 54) minorDivisions = 2; // 0.5 mm
      gridTag = `${majorMm} mm GRID`;
    } else {
      majorStepPx = 50 * t.scale;
      if (majorStepPx < 24) majorStepPx = 100 * t.scale;
      gridTag = '50 px GRID (UNCAL)';
    }

    c.save();

    // Minor subdivisions
    if (minorDivisions > 1) {
      const minorStep = majorStepPx / minorDivisions;
      c.strokeStyle = 'rgba(250, 88, 4, 0.14)';
      c.lineWidth = 1;
      c.beginPath();
      const startX = origin.x - Math.ceil(origin.x / minorStep) * minorStep;
      for (let x = startX; x <= t.vw; x += minorStep) {
        const px = Math.round(x) + 0.5;
        c.moveTo(px, 0);
        c.lineTo(px, t.vh);
      }
      const startY = origin.y - Math.ceil(origin.y / minorStep) * minorStep;
      for (let y = startY; y <= t.vh; y += minorStep) {
        const py = Math.round(y) + 0.5;
        c.moveTo(0, py);
        c.lineTo(t.vw, py);
      }
      c.stroke();
    }

    // Major lines
    c.strokeStyle = pxPerMm ? 'rgba(250, 88, 4, 0.34)' : 'rgba(180, 190, 210, 0.24)';
    c.lineWidth = 1;
    c.beginPath();
    const startX = origin.x - Math.ceil(origin.x / majorStepPx) * majorStepPx;
    for (let x = startX; x <= t.vw; x += majorStepPx) {
      const px = Math.round(x) + 0.5;
      c.moveTo(px, 0);
      c.lineTo(px, t.vh);
    }
    const startY = origin.y - Math.ceil(origin.y / majorStepPx) * majorStepPx;
    for (let y = startY; y <= t.vh; y += majorStepPx) {
      const py = Math.round(y) + 0.5;
      c.moveTo(0, py);
      c.lineTo(t.vw, py);
    }
    c.stroke();

    // Subtle grid badge bottom-right
    c.font = '600 10.5px ui-monospace, monospace';
    const textW = c.measureText(gridTag).width;
    const bx = t.vw - textW - 22;
    const by = t.vh - 30;
    c.fillStyle = 'rgba(13, 13, 15, 0.78)';
    c.fillRect(bx, by, textW + 12, 20);
    c.fillStyle = pxPerMm ? '#FA5804' : '#A1A1AC';
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(gridTag, bx + 6, by + 10);

    c.restore();
  }

  function drawCrosshair(c, t) {
    const cx = Math.round(t.vw / 2) + 0.5;
    const cy = Math.round(t.vh / 2) + 0.5;
    const gap = 16;

    c.save();

    // Subtle dark halo for visibility over bright solder reflections
    c.strokeStyle = 'rgba(0, 0, 0, 0.65)';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(0, cy);
    c.lineTo(cx - gap, cy);
    c.moveTo(cx + gap, cy);
    c.lineTo(t.vw, cy);
    c.moveTo(cx, 0);
    c.lineTo(cx, cy - gap);
    c.moveTo(cx, cy + gap);
    c.lineTo(cx, t.vh);
    c.stroke();

    // Crisp orange reticle line
    c.strokeStyle = 'rgba(250, 88, 4, 0.85)';
    c.lineWidth = 1.25;
    c.beginPath();
    c.moveTo(0, cy);
    c.lineTo(cx - gap, cy);
    c.moveTo(cx + gap, cy);
    c.lineTo(t.vw, cy);
    c.moveTo(cx, 0);
    c.lineTo(cx, cy - gap);
    c.moveTo(cx, cy + gap);
    c.lineTo(cx, t.vh);
    c.stroke();

    // Center reticle circle + precision dot
    c.beginPath();
    c.arc(cx, cy, gap, 0, Math.PI * 2);
    c.stroke();

    c.fillStyle = '#FA5804';
    c.beginPath();
    c.arc(cx, cy, 2, 0, Math.PI * 2);
    c.fill();

    // Graduation ticks along crosshair arms
    const pxPerMm = getPxPerMm();
    const tickStep = pxPerMm ? Math.max(14, pxPerMm * 0.5 * t.scale) : 32;
    c.strokeStyle = 'rgba(250, 88, 4, 0.65)';
    c.lineWidth = 1;
    c.beginPath();
    for (let d = tickStep; d < Math.max(t.vw, t.vh) / 2; d += tickStep) {
      const tickLen = Math.round(d / tickStep) % 2 === 0 ? 7 : 4;
      if (cx - d > 0) {
        c.moveTo(cx - d, cy - tickLen);
        c.lineTo(cx - d, cy + tickLen);
      }
      if (cx + d < t.vw) {
        c.moveTo(cx + d, cy - tickLen);
        c.lineTo(cx + d, cy + tickLen);
      }
      if (cy - d > 0) {
        c.moveTo(cx - tickLen, cy - d);
        c.lineTo(cx + tickLen, cy - d);
      }
      if (cy + d < t.vh) {
        c.moveTo(cx - tickLen, cy + d);
        c.lineTo(cx + tickLen, cy + d);
      }
    }
    c.stroke();
    c.restore();
  }

  function formatDistance(pxDist) {
    const pxPerMm = getPxPerMm();
    if (!pxPerMm) {
      return {
        primary: `${pxDist.toFixed(1)} px`,
        secondary: 'UNCAL',
      };
    }
    const mm = pxDist / pxPerMm;
    if (mm < 1.0) {
      return {
        primary: `${mm.toFixed(3)} mm`,
        secondary: `${Math.round(mm * 1000)} µm`,
      };
    }
    return {
      primary: `${mm.toFixed(2)} mm`,
      secondary: `${pxDist.toFixed(0)} px`,
    };
  }

  function drawPinReticle(c, x, y, color, tag, isActive, tagSide = 'right', viewportW = 0) {
    c.save();
    // Outer shadow halo
    c.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    c.lineWidth = 4;
    c.beginPath();
    c.arc(x, y, isActive ? 14 : 10, 0, Math.PI * 2);
    c.stroke();

    // Precision open ring
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.beginPath();
    c.arc(x, y, isActive ? 14 : 10, 0, Math.PI * 2);
    c.stroke();

    // Open center crosshair ticks
    const rIn = 3;
    const rOut = isActive ? 20 : 14;
    c.beginPath();
    c.moveTo(x - rOut, y);
    c.lineTo(x - rIn, y);
    c.moveTo(x + rIn, y);
    c.lineTo(x + rOut, y);
    c.moveTo(x, y - rOut);
    c.lineTo(x, y - rIn);
    c.moveTo(x, y + rIn);
    c.lineTo(x, y + rOut);
    c.stroke();

    // Exact 1.5px center pinpoint
    c.fillStyle = '#FFFFFF';
    c.beginPath();
    c.arc(x, y, 1.8, 0, Math.PI * 2);
    c.fill();

    // Small tag pill beside pin (pointing outward away from segment center)
    if (tag) {
      c.font = '700 10px ui-monospace, monospace';
      const tw = c.measureText(tag).width;
      const tagW = tw + 8;
      const bx =
        tagSide === 'left'
          ? Math.max(6, x - tagW - 13)
          : viewportW
            ? Math.min(viewportW - tagW - 6, x + 13)
            : x + 13;
      const by = Math.max(42, y - 24);
      c.fillStyle = 'rgba(13, 13, 15, 0.9)';
      c.strokeStyle = color;
      c.lineWidth = 1;
      c.fillRect(bx, by, tagW, 16);
      c.strokeRect(bx, by, tagW, 16);
      c.fillStyle = color;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(tag, bx + 4, by + 8.5);
    }

    c.restore();
  }

  function drawMeasurementSegment(c, t, srcP1, srcP2, opts) {
    const v1 = sourceToViewport(srcP1.x, srcP1.y, t);
    const v2 = sourceToViewport(srcP2.x, srcP2.y, t);
    const distPx = Math.hypot(srcP2.x - srcP1.x, srcP2.y - srcP1.y);
    const tool = opts.tool || 'line';
    const pins = Math.max(2, opts.pitchPins || 5);

    let mainText;
    if (tool === 'pitch') {
      const pFmt = formatDistance(distPx / (pins - 1));
      mainText = `P=${pFmt.primary} (${pins}p)`;
    } else if (tool === 'circle') {
      mainText = `Ø ${formatDistance(distPx).primary}`;
    } else {
      mainText = formatDistance(distPx).primary;
    }
    const label = opts.labelPrefix ? `${opts.labelPrefix}: ${mainText}` : mainText;

    c.save();

    if (tool === 'circle') {
      const mx = (v1.x + v2.x) / 2;
      const my = (v1.y + v2.y) / 2;
      const rad = Math.max(2, Math.hypot(v2.x - v1.x, v2.y - v1.y) / 2);
      c.strokeStyle = 'rgba(0, 0, 0, 0.75)';
      c.lineWidth = 3.5;
      c.beginPath();
      c.arc(mx, my, rad, 0, Math.PI * 2);
      c.stroke();

      c.strokeStyle = opts.color;
      c.lineWidth = opts.isActive ? 2 : 1.5;
      c.setLineDash([5, 4]);
      c.beginPath();
      c.arc(mx, my, rad, 0, Math.PI * 2);
      c.stroke();
      c.setLineDash([]);
    }

    // High-contrast backing line
    c.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    c.lineWidth = opts.isActive ? 4.5 : 3.5;
    c.beginPath();
    c.moveTo(v1.x, v1.y);
    c.lineTo(v2.x, v2.y);
    c.stroke();

    // Foreground caliper line
    c.strokeStyle = opts.color;
    c.lineWidth = opts.isActive ? 2.2 : 1.75;
    c.beginPath();
    c.moveTo(v1.x, v1.y);
    c.lineTo(v2.x, v2.y);
    c.stroke();

    // Perpendicular end-caps & pitch intermediate pin ticks
    const ang = Math.atan2(v2.y - v1.y, v2.x - v1.x);
    const perpX = -Math.sin(ang) * 7;
    const perpY = Math.cos(ang) * 7;
    c.beginPath();
    c.moveTo(v1.x - perpX, v1.y - perpY);
    c.lineTo(v1.x + perpX, v1.y + perpY);
    c.moveTo(v2.x - perpX, v2.y - perpY);
    c.lineTo(v2.x + perpX, v2.y + perpY);
    if (tool === 'pitch' && pins > 2) {
      for (let i = 1; i < pins - 1; i++) {
        const k = i / (pins - 1);
        const ix = v1.x + (v2.x - v1.x) * k;
        const iy = v1.y + (v2.y - v1.y) * k;
        c.moveTo(ix - perpX * 0.72, iy - perpY * 0.72);
        c.lineTo(ix + perpX * 0.72, iy + perpY * 0.72);
      }
    }
    c.stroke();

    const p1Side = v1.x <= v2.x ? 'left' : 'right';
    const p2Side = p1Side === 'left' ? 'right' : 'left';
    drawPinReticle(c, v1.x, v1.y, opts.color, opts.isActive ? 'P1' : '', opts.isActive, p1Side, t.vw);
    drawPinReticle(c, v2.x, v2.y, opts.color, opts.isActive ? 'P2' : '', opts.isActive, p2Side, t.vw);

    // Midpoint dimension callout pill (offset cleanly away from pin labels)
    c.font = '700 12px ui-monospace, monospace';
    const tw = c.measureText(label).width;
    const pillW = tw + 14;
    const pillH = 22;
    const mx = (v1.x + v2.x) / 2;
    const rawMy = (v1.y + v2.y) / 2;
    const my = rawMy - 34 - pillH / 2 >= 46 ? rawMy - 34 : rawMy + 30;
    const px = Math.max(8, Math.min(t.vw - pillW - 8, mx - pillW / 2));
    const py = Math.max(46, Math.min(t.vh - pillH - 36, my - pillH / 2));

    c.fillStyle = 'rgba(13, 13, 15, 0.92)';
    c.strokeStyle = opts.color;
    c.lineWidth = 1.25;
    c.fillRect(px, py, pillW, pillH);
    c.strokeRect(px, py, pillW, pillH);

    c.fillStyle = '#F2F2F4';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, px + pillW / 2, py + pillH / 2 + 0.5);

    c.restore();
  }

  function drawCalibrationSegment(c, t) {
    const vA = sourceToViewport(state.calPins.a.x, state.calPins.a.y, t);
    const vB = sourceToViewport(state.calPins.b.x, state.calPins.b.y, t);
    const distPx = Math.hypot(
      state.calPins.b.x - state.calPins.a.x,
      state.calPins.b.y - state.calPins.a.y
    );

    c.save();

    // Dashed calibration line with dark backing
    c.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    c.lineWidth = 4.5;
    c.beginPath();
    c.moveTo(vA.x, vA.y);
    c.lineTo(vB.x, vB.y);
    c.stroke();

    c.strokeStyle = '#22D3EE';
    c.lineWidth = 2.2;
    c.setLineDash([7, 5]);
    c.beginPath();
    c.moveTo(vA.x, vA.y);
    c.lineTo(vB.x, vB.y);
    c.stroke();
    c.setLineDash([]);

    const aSide = vA.x <= vB.x ? 'left' : 'right';
    const bSide = aSide === 'left' ? 'right' : 'left';
    drawPinReticle(c, vA.x, vA.y, '#22D3EE', 'CAL A', true, aSide, t.vw);
    drawPinReticle(c, vB.x, vB.y, '#22D3EE', 'CAL B', true, bSide, t.vw);

    const label = `REF ${distPx.toFixed(1)} px`;
    c.font = '700 12px ui-monospace, monospace';
    const tw = c.measureText(label).width;
    const pillW = tw + 14;
    const pillH = 22;
    const mx = (vA.x + vB.x) / 2;
    const rawMy = (vA.y + vB.y) / 2;
    const my = rawMy - 34 - pillH / 2 >= 46 ? rawMy - 34 : rawMy + 30;
    const px = Math.max(8, Math.min(t.vw - pillW - 8, mx - pillW / 2));
    const py = Math.max(46, Math.min(t.vh - pillH - 36, my - pillH / 2));

    c.fillStyle = 'rgba(10, 18, 22, 0.94)';
    c.strokeStyle = '#22D3EE';
    c.lineWidth = 1.25;
    c.fillRect(px, py, pillW, pillH);
    c.strokeRect(px, py, pillW, pillH);

    c.fillStyle = '#22D3EE';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, px + pillW / 2, py + pillH / 2 + 0.5);

    c.restore();
  }

  function drawScaleBar(c, t) {
    const pxPerMm = getPxPerMm();
    c.save();

    let barWidthCss = 100;
    let label = '';

    if (pxPerMm) {
      // Pick largest nice metric step that fits between 70 and 180 CSS px
      let chosenMm = NICE_MM_STEPS[0];
      for (const step of NICE_MM_STEPS) {
        const w = step * pxPerMm * t.scale;
        if (w <= 185) chosenMm = step;
        if (w >= 75 && w <= 185) {
          chosenMm = step;
          break;
        }
      }
      barWidthCss = Math.max(24, Math.min(220, chosenMm * pxPerMm * t.scale));
      label = chosenMm < 1 ? `${Math.round(chosenMm * 1000)} µm (${chosenMm} mm)` : `${chosenMm} mm`;
    } else {
      barWidthCss = Math.max(40, Math.min(160, 100 * t.scale));
      label = `${Math.round(barWidthCss / t.scale)} px · UNCAL`;
    }

    const x = 14;
    const y = t.vw <= 720 ? t.vh - 64 : t.vh - 18;
    const boxW = Math.max(barWidthCss + 16, 124);

    c.fillStyle = 'rgba(13, 13, 15, 0.82)';
    c.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    c.lineWidth = 1;
    c.fillRect(x - 6, y - 28, boxW + 6, 36);
    c.strokeRect(x - 6, y - 28, boxW + 6, 36);

    // Scale bar line + end ticks
    c.strokeStyle = pxPerMm ? '#FA5804' : '#A1A1AC';
    c.lineWidth = 2.5;
    c.beginPath();
    c.moveTo(x + 2, y - 6);
    c.lineTo(x + 2, y);
    c.lineTo(x + 2 + barWidthCss, y);
    c.lineTo(x + 2 + barWidthCss, y - 6);
    c.stroke();

    // Midpoint tick
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(x + 2 + barWidthCss / 2, y - 4);
    c.lineTo(x + 2 + barWidthCss / 2, y);
    c.stroke();

    c.font = '700 11px ui-monospace, monospace';
    c.fillStyle = '#F2F2F4';
    c.textAlign = 'left';
    c.textBaseline = 'bottom';
    c.fillText(label, x + 2, y - 10);

    c.restore();
  }

  function drawDragLoupe(c, t, processedFrame) {
    const pt = getDraggedSourcePoint();
    if (!pt) return;

    const pinViewport = sourceToViewport(pt.x, pt.y, t);
    const radius = 58;
    const margin = 16;
    // Place loupe in upper corner opposite the active pin so finger never obscures it
    const placeRight = pinViewport.x < t.vw * 0.5;
    const cx = placeRight ? t.vw - radius - margin : radius + margin;
    const cy = radius + 54;

    const loupeZoom = 4.0;
    const sampleSpan = (radius * 2) / (loupeZoom * Math.max(1, t.baseScale));
    const accent = state.dragTarget.kind === 'cal' ? '#22D3EE' : '#FA5804';

    c.save();
    c.beginPath();
    c.arc(cx, cy, radius, 0, Math.PI * 2);
    c.closePath();
    c.fillStyle = '#070708';
    c.fill();
    c.clip();

    c.imageSmoothingEnabled = false;
    c.drawImage(
      processedFrame,
      pt.x - sampleSpan / 2,
      pt.y - sampleSpan / 2,
      sampleSpan,
      sampleSpan,
      cx - radius,
      cy - radius,
      radius * 2,
      radius * 2
    );

    // 1px precision alignment crosshair inside loupe
    c.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(cx - radius, cy);
    c.lineTo(cx + radius, cy);
    c.moveTo(cx, cy - radius);
    c.lineTo(cx, cy + radius);
    c.stroke();

    c.strokeStyle = accent;
    c.lineWidth = 1.25;
    c.beginPath();
    c.moveTo(cx - radius, cy);
    c.lineTo(cx + radius, cy);
    c.moveTo(cx, cy - radius);
    c.lineTo(cx, cy + radius);
    c.stroke();

    c.restore();

    // Loupe bezel + coordinate label
    c.save();
    c.strokeStyle = accent;
    c.lineWidth = 2.5;
    c.beginPath();
    c.arc(cx, cy, radius, 0, Math.PI * 2);
    c.stroke();

    const coordText = `${pt.x.toFixed(0)}, ${pt.y.toFixed(0)} px`;
    c.font = '700 10px ui-monospace, monospace';
    const tw = c.measureText(coordText).width;
    c.fillStyle = 'rgba(13, 13, 15, 0.92)';
    c.fillRect(cx - tw / 2 - 5, cy + radius + 5, tw + 10, 16);
    c.fillStyle = accent;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(coordText, cx, cy + radius + 13.5);
    c.restore();
  }

  function getDraggedSourcePoint() {
    const dt = state.dragTarget;
    if (!dt || typeof dt !== 'object') return null;
    if (dt.kind === 'cal') return state.calPins[dt.key];
    if (dt.kind === 'caliper') {
      if (dt.index === -1) return state.activeCaliper[dt.key];
      const seg = state.pinnedCalipers[dt.index];
      return seg ? seg[dt.key] : null;
    }
    return null;
  }

  // =========================================================================
  // Main 60 FPS Render Loop
  // =========================================================================
  let lastProcessedFrame = null;

  function renderLoop(now) {
    const rawFrame = acquireActiveFrame();
    if (rawFrame) {
      lastProcessedFrame = applyFilter(rawFrame);
      updateFocusMeter(rawFrame, now);
    }

    const transform = getTransform();
    drawScene(ctx, transform, lastProcessedFrame, {
      includeLoupe: true,
      includeCalibration: true,
    });

    // Update FPS counter every 500ms
    state.fpsFrames++;
    if (now - state.fpsLastStamp >= 500) {
      state.fps = Math.round((state.fpsFrames * 1000) / (now - state.fpsLastStamp));
      state.fpsFrames = 0;
      state.fpsLastStamp = now;
      dom.hudFps.textContent =
        state.status === 'live' || state.status === 'demo'
          ? `${state.fps} FPS`
          : '-- FPS';
    }

    requestAnimationFrame(renderLoop);
  }

  // =========================================================================
  // Pointer, Pinch-Zoom, Pan & Pin Drag Controller
  // =========================================================================
  function getCanvasLocalPoint(evt) {
    const rect = dom.canvas.getBoundingClientRect();
    return {
      x: evt.clientX - rect.left,
      y: evt.clientY - rect.top,
    };
  }

  function hitTestPins(localPt, pointerType) {
    const hitRadius = pointerType === 'touch' ? 38 : 24;
    const t = getTransform();

    if (state.mode === 'measure' && state.measureTool === 'calibrate') {
      for (const key of ['a', 'b']) {
        const vp = sourceToViewport(state.calPins[key].x, state.calPins[key].y, t);
        if (Math.hypot(localPt.x - vp.x, localPt.y - vp.y) <= hitRadius) {
          return { kind: 'cal', key };
        }
      }
    }

    if (state.mode === 'measure' && state.measureTool !== 'calibrate') {
      for (const key of ['p1', 'p2']) {
        const vp = sourceToViewport(state.activeCaliper[key].x, state.activeCaliper[key].y, t);
        if (Math.hypot(localPt.x - vp.x, localPt.y - vp.y) <= hitRadius) {
          return { kind: 'caliper', index: -1, key };
        }
      }
      for (let i = state.pinnedCalipers.length - 1; i >= 0; i--) {
        for (const key of ['p1', 'p2']) {
          const vp = sourceToViewport(state.pinnedCalipers[i][key].x, state.pinnedCalipers[i][key].y, t);
          if (Math.hypot(localPt.x - vp.x, localPt.y - vp.y) <= hitRadius) {
            return { kind: 'caliper', index: i, key };
          }
        }
      }
    }

    return null;
  }

  function startPinchIfReady() {
    if (state.pointers.size !== 2) return;
    const pts = Array.from(state.pointers.values());
    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    const midX = (pts[0].x + pts[1].x) / 2;
    const midY = (pts[0].y + pts[1].y) / 2;
    state.dragTarget = null;
    state.pinchState = {
      startDist: Math.max(10, dist),
      startZoom: state.zoom,
      lastMidX: midX,
      lastMidY: midY,
    };
  }

  dom.canvas.addEventListener('pointerdown', (evt) => {
    if (evt.button !== 0 && evt.pointerType === 'mouse') return;
    dom.canvas.setPointerCapture(evt.pointerId);
    const local = getCanvasLocalPoint(evt);
    state.pointers.set(evt.pointerId, local);

    if (state.pointers.size === 2) {
      startPinchIfReady();
      return;
    }

    if (state.pointers.size === 1) {
      if (state.compare.active && state.compare.mode === 'split' && state.viewportWidth > 0) {
        const splitScreenX = state.compare.splitX * state.viewportWidth;
        if (Math.abs(local.x - splitScreenX) <= (evt.pointerType === 'touch' ? 36 : 24)) {
          state.dragTarget = 'compare_split';
          state.dragLastClient = local;
          state.pointerDownOrigin = local;
          return;
        }
      }

      const hit = hitTestPins(local, evt.pointerType);
      if (hit) {
        state.dragTarget = hit;
      } else {
        state.dragTarget = 'pan';
        dom.canvas.classList.add('dragging');
      }
      state.dragLastClient = local;
      state.pointerDownOrigin = local;
    }
  });

  dom.canvas.addEventListener('pointermove', (evt) => {
    if (!state.pointers.has(evt.pointerId)) return;
    const local = getCanvasLocalPoint(evt);
    state.pointers.set(evt.pointerId, local);

    // Two-finger pinch zoom + pan
    if (state.pointers.size === 2 && state.pinchState) {
      const pts = Array.from(state.pointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;

      // Apply simultaneous pan delta
      state.panX += midX - state.pinchState.lastMidX;
      state.panY += midY - state.pinchState.lastMidY;
      state.pinchState.lastMidX = midX;
      state.pinchState.lastMidY = midY;

      const factor = dist / state.pinchState.startDist;
      setZoomAnchored(state.pinchState.startZoom * factor, midX, midY);
      return;
    }

    // Single pointer drag
    if (state.pointers.size === 1 && state.dragTarget) {
      if (state.dragTarget === 'compare_split') {
        const vw = Math.max(1, state.viewportWidth);
        state.compare.splitX = Math.max(0.05, Math.min(0.95, local.x / vw));
      } else if (state.dragTarget === 'pan') {
        if (state.dragLastClient) {
          state.panX += local.x - state.dragLastClient.x;
          state.panY += local.y - state.dragLastClient.y;
          clampPan();
        }
        state.dragLastClient = local;
      } else if (typeof state.dragTarget === 'object') {
        const srcPt = clampSourcePoint(viewportToSource(local.x, local.y));
        if (state.dragTarget.kind === 'cal') {
          state.calPins[state.dragTarget.key] = srcPt;
          updateCalibrationUI();
        } else if (state.dragTarget.kind === 'caliper') {
          if (state.dragTarget.index === -1) {
            state.activeCaliper[state.dragTarget.key] = srcPt;
          } else if (state.pinnedCalipers[state.dragTarget.index]) {
            state.pinnedCalipers[state.dragTarget.index][state.dragTarget.key] = srcPt;
          }
          updateCaliperUI();
        }
      }
    }
  });

  function hitTestAiBox(localPt) {
    if (
      !state.aiConfig ||
      !state.aiConfig.showAiBoxes ||
      !state.aiResult ||
      !Array.isArray(state.aiResult.detections)
    ) {
      return null;
    }
    const t = getTransform();
    const srcPt = viewportToSource(localPt.x, localPt.y, t);
    // Prefer smallest enclosing box if boxes overlap
    let best = null;
    let bestArea = Infinity;
    state.aiResult.detections.forEach((det) => {
      if (!det.box_2d) return;
      const r = detectionBoxToSourceRect(det.box_2d, t.sw, t.sh);
      if (srcPt.x >= r.x0 && srcPt.x <= r.x1 && srcPt.y >= r.y0 && srcPt.y <= r.y1) {
        const area = r.w * r.h;
        if (area < bestArea) {
          bestArea = area;
          best = det;
        }
      }
    });
    return best;
  }

  function endPointer(evt) {
    const local = getCanvasLocalPoint(evt);
    const wasTap =
      state.pointers.size === 1 &&
      state.dragTarget === 'pan' &&
      state.pointerDownOrigin &&
      Math.hypot(local.x - state.pointerDownOrigin.x, local.y - state.pointerDownOrigin.y) < 8;

    state.pointers.delete(evt.pointerId);
    if (state.pointers.size < 2) {
      state.pinchState = null;
    }
    if (state.pointers.size === 0) {
      if (wasTap) {
        const hitDet = hitTestAiBox(local);
        if (hitDet) {
          selectAiDetection(hitDet.id);
        }
      }
      state.dragTarget = null;
      state.dragLastClient = null;
      state.pointerDownOrigin = null;
      dom.canvas.classList.remove('dragging');
    } else if (state.pointers.size === 1) {
      const remaining = Array.from(state.pointers.values())[0];
      state.dragTarget = 'pan';
      state.dragLastClient = remaining;
      state.pointerDownOrigin = null;
    }
  }

  dom.canvas.addEventListener('pointerup', endPointer);
  dom.canvas.addEventListener('pointercancel', endPointer);

  // Mouse wheel zoom anchored at pointer
  dom.canvas.addEventListener(
    'wheel',
    (evt) => {
      evt.preventDefault();
      const local = getCanvasLocalPoint(evt);
      const zoomStep = evt.deltaY < 0 ? 1.15 : 1 / 1.15;
      setZoomAnchored(state.zoom * zoomStep, local.x, local.y);
    },
    { passive: false }
  );

  // =========================================================================
  // PNG Snapshot Export & Shared Frame Blob Builders (SPEC §3.5)
  // =========================================================================
  function buildSnapshotCanvas({ burnIn = state.burnIn } = {}) {
    if (!lastProcessedFrame) return null;

    const expCanvas = document.createElement('canvas');
    const expCtx = expCanvas.getContext('2d');
    const footerH = burnIn ? 38 : 0;

    if (!burnIn && state.zoom <= 1.001 && Math.abs(state.panX) < 1 && Math.abs(state.panY) < 1) {
      expCanvas.width = state.sourceWidth;
      expCanvas.height = state.sourceHeight;
      expCtx.drawImage(lastProcessedFrame, 0, 0, state.sourceWidth, state.sourceHeight);
    } else {
      const viewAspect = (state.viewportWidth || 1280) / Math.max(1, state.viewportHeight || 720);
      const outW = Math.min(2048, Math.max(state.sourceWidth, Math.round(state.viewportWidth * 1.5)));
      const outH = Math.round(outW / viewAspect);
      expCanvas.width = outW;
      expCanvas.height = outH + footerH;

      const ratioX = outW / Math.max(1, state.viewportWidth);
      const ratioY = outH / Math.max(1, state.viewportHeight);
      const useFill = isUsingFillMode(outW, outH, state.sourceWidth, state.sourceHeight);
      const baseScale = useFill
        ? Math.max(outW / state.sourceWidth, outH / state.sourceHeight)
        : Math.min(outW / state.sourceWidth, outH / state.sourceHeight);
      const exportTransform = {
        vw: outW,
        vh: outH,
        sw: state.sourceWidth,
        sh: state.sourceHeight,
        baseScale,
        scale: baseScale * state.zoom,
      };

      const savedPanX = state.panX;
      const savedPanY = state.panY;
      state.panX = savedPanX * ratioX;
      state.panY = savedPanY * ratioY;

      if (burnIn) {
        drawScene(expCtx, exportTransform, lastProcessedFrame, {
          includeLoupe: false,
          includeCalibration: state.mode === 'measure' && state.measureTool === 'calibrate',
        });
      } else {
        expCtx.fillStyle = '#070708';
        expCtx.fillRect(0, 0, outW, outH);
        const drawW = exportTransform.sw * exportTransform.scale;
        const drawH = exportTransform.sh * exportTransform.scale;
        const drawX = outW / 2 + state.panX - drawW / 2;
        const drawY = outH / 2 + state.panY - drawH / 2;
        expCtx.imageSmoothingEnabled = state.zoom < 4.5;
        expCtx.drawImage(lastProcessedFrame, drawX, drawY, drawW, drawH);
      }

      state.panX = savedPanX;
      state.panY = savedPanY;
    }

    if (burnIn) {
      drawExportFooter(expCtx, expCanvas.width, expCanvas.height - footerH, footerH);
    }
    return expCanvas;
  }

  function canvasToBlobAsync(canvas, mimeType = 'image/png', quality = 0.92) {
    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    });
  }

  async function buildCleanAiJpegBlob() {
    const rawFrame = acquireActiveFrame() || lastProcessedFrame;
    if (!rawFrame) return null;
    const c = document.createElement('canvas');
    c.width = state.sourceWidth;
    c.height = state.sourceHeight;
    c.getContext('2d').drawImage(rawFrame, 0, 0, state.sourceWidth, state.sourceHeight);
    return canvasToBlobAsync(c, 'image/jpeg', 0.88);
  }

  function captureSnapshotPng() {
    const expCanvas = buildSnapshotCanvas({ burnIn: state.burnIn });
    if (!expCanvas) {
      showToast('No active image frame to capture');
      return;
    }

    // Visual shutter flash
    dom.shutterFlash.classList.remove('flash');
    void dom.shutterFlash.offsetWidth;
    dom.shutterFlash.classList.add('flash');

    const now = new Date();
    const pad2 = (n) => String(n).padStart(2, '0');
    const stamp =
      `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-` +
      `${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
    const suffix = state.burnIn ? 'annotated' : 'raw';
    const filename = `microscope-x4-${stamp}-${suffix}.png`;

    expCanvas.toBlob((blob) => {
      if (!blob) {
        showToast('PNG encoding failed');
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast(`Saved ${filename}`);
    }, 'image/png');
  }

  function updateRecordingUI() {
    const active = state.recording.active;
    if (dom.stageRecBtn) {
      dom.stageRecBtn.classList.toggle('active', active);
      dom.stageRecBtn.setAttribute('aria-pressed', String(active));
    }
    if (dom.hudRec) {
      dom.hudRec.classList.toggle('hidden', !active);
    }
    if (active && dom.hudRecTime) {
      const sec = Math.max(0, Math.floor((Date.now() - state.recording.startedAt) / 1000));
      const mm = String(Math.floor(sec / 60)).padStart(2, '0');
      const ss = String(sec % 60).padStart(2, '0');
      dom.hudRecTime.textContent = `${mm}:${ss}`;
    }
  }

  function stopClipRecording() {
    clearInterval(state.recording.timer);
    state.recording.timer = null;
    clearTimeout(state.recording.autoStopTimer);
    state.recording.autoStopTimer = null;

    if (state.recording.recorder && state.recording.recorder.state !== 'inactive') {
      try {
        state.recording.recorder.stop();
      } catch {
        // Ignore stop errors
      }
    }
    state.recording.active = false;
    updateRecordingUI();
  }

  function toggleClipRecording() {
    if (state.recording.active) {
      stopClipRecording();
      return;
    }
    if (typeof MediaRecorder === 'undefined' || !dom.canvas || !dom.canvas.captureStream) {
      showToast('Video clip recording is not supported in this browser');
      return;
    }

    const mimeCandidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
      'video/mp4',
    ];
    const pickedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

    try {
      const stream = dom.canvas.captureStream(30);
      const recorder = pickedMime ? new MediaRecorder(stream, { mimeType: pickedMime }) : new MediaRecorder(stream);
      state.recording.chunks = [];
      state.recording.mimeType = pickedMime || recorder.mimeType || 'video/webm';
      state.recording.recorder = recorder;
      state.recording.startedAt = Date.now();
      state.recording.active = true;

      recorder.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          state.recording.chunks.push(evt.data);
        }
      };

      recorder.onstop = () => {
        const chunks = state.recording.chunks;
        state.recording.chunks = [];
        stream.getTracks().forEach((t) => t.stop());
        if (!chunks.length) return;
        const type = state.recording.mimeType;
        const ext = type.includes('mp4') ? 'mp4' : 'webm';
        const now = new Date();
        const pad2 = (n) => String(n).padStart(2, '0');
        const stamp =
          `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-` +
          `${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
        const filename = `microscope-x4-clip-${stamp}.${ext}`;
        const blob = new Blob(chunks, { type });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        showToast(`Saved ${filename}`);
      };

      recorder.start(500);
      state.recording.timer = setInterval(updateRecordingUI, 250);
      state.recording.autoStopTimer = setTimeout(() => {
        if (state.recording.active) {
          stopClipRecording();
          showToast('Recording auto-saved at 60s limit');
        }
      }, 60000);
      updateRecordingUI();
      showToast('Recording rework clip (60s max)…');
    } catch (err) {
      state.recording.active = false;
      updateRecordingUI();
      showToast(`Recording failed: ${err.message || 'Unsupported'}`);
    }
  }

  function drawExportFooter(c, width, y, h) {
    const pxPerMm = getPxPerMm();
    const calText = pxPerMm ? `${pxPerMm.toFixed(1)} px/mm` : 'UNCALIBRATED';
    const filterText = state.filter.toUpperCase();
    const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);

    c.save();
    c.fillStyle = '#0D0D0D';
    c.fillRect(0, y, width, h);
    c.strokeStyle = '#FA5804';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(0, y + 1);
    c.lineTo(width, y + 1);
    c.stroke();

    c.font = '700 13px ui-monospace, monospace';
    c.fillStyle = '#FA5804';
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText('MICROSCOPE X4', 14, y + h / 2 + 1);

    c.font = '500 12px ui-monospace, monospace';
    c.fillStyle = '#D4D4DC';
    c.fillText(
      `SRC ${state.sourceWidth}×${state.sourceHeight}  ·  ZOOM ${state.zoom.toFixed(2)}×  ·  CAL ${calText}  ·  ${filterText}`,
      145,
      y + h / 2 + 1
    );

    c.textAlign = 'right';
    c.fillStyle = '#9A9AA6';
    c.fillText(ts, width - 14, y + h / 2 + 1);
    c.restore();
  }

  // =========================================================================
  // Google AI Pro · Board Inspector Controller
  // =========================================================================
  function sanitizeBoardTag(raw) {
    return String(raw || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32);
  }

  function updateBoardProfileUI() {
    if (!state.aiConfig) return;
    if (dom.profileAutoBtn) dom.profileAutoBtn.classList.toggle('active', state.aiConfig.boardProfile === 'auto');
    dom.profileEcuBtn.classList.toggle('active', state.aiConfig.boardProfile === 'ecu_abs');
    dom.profileMoboBtn.classList.toggle('active', state.aiConfig.boardProfile === 'mobo_ram');
    dom.profileSmdBtn.classList.toggle('active', state.aiConfig.boardProfile === 'general_smd');
  }

  function getAiContext() {
    const calipers = [];
    state.pinnedCalipers.forEach((seg, idx) => {
      const distPx = Math.hypot(seg.p2.x - seg.p1.x, seg.p2.y - seg.p1.y);
      if (seg.tool === 'pitch') {
        const pins = Math.max(2, seg.pitchPins || 5);
        calipers.push(`M${idx + 1}: Pitch ${formatDistance(distPx / (pins - 1)).primary} (${pins}p)`);
      } else if (seg.tool === 'circle') {
        calipers.push(`M${idx + 1}: Dia ${formatDistance(distPx).primary}`);
      } else {
        calipers.push(`M${idx + 1}: ${formatDistance(distPx).primary}`);
      }
    });
    if (state.mode === 'measure' && state.measureTool !== 'calibrate') {
      const dPx = Math.hypot(
        state.activeCaliper.p2.x - state.activeCaliper.p1.x,
        state.activeCaliper.p2.y - state.activeCaliper.p1.y
      );
      if (state.measureTool === 'pitch') {
        calipers.push(`Active Pitch: ${formatDistance(dPx / Math.max(1, state.pitchPins - 1)).primary} (${state.pitchPins}p)`);
      } else if (state.measureTool === 'circle') {
        calipers.push(`Active Dia: ${formatDistance(dPx).primary}`);
      } else {
        calipers.push(`Active: ${formatDistance(dPx).primary}`);
      }
    }
    return {
      boardProfile: state.aiConfig.boardProfile,
      boardTag: state.boardTagIsAuto ? '' : (state.aiConfig.boardTag || '').trim(),
      stageTag: state.aiConfig.stageTag || 'PRE-REWORK',
      sourceWidth: state.sourceWidth,
      sourceHeight: state.sourceHeight,
      zoom: state.zoom,
      pxPerMm: getPxPerMm(),
      calipers,
    };
  }

  function saveAiConfig() {
    if (window.MicroScopeAI && state.aiConfig) {
      window.MicroScopeAI.saveConfig(state.aiConfig);
    }
    updateAiStatusPill();
    window.MicroScopeStudio?.refreshTelemetry?.();
    window.MicroScopeStudio?.syncModels?.();
  }

  function updateAiStatusPill() {
    if (!state.aiConfig) return;
    const online = navigator.onLine;
    const hasKey = Boolean(state.aiConfig.apiKey && state.aiConfig.apiKey.trim());
    const queuedCount = state.inspections.filter((i) => i.status === 'queued_offline').length;

    if (dom.aiQcModelBadge) {
      dom.aiQcModelBadge.textContent = state.aiConfig.modelId || 'gemini-4-hydrogen';
    }

    dom.aiSettingsBtn.classList.remove('ai-ready', 'ai-setup', 'ai-offline');
    if (!online) {
      dom.aiSettingsBtn.classList.add('ai-offline');
      dom.aiPillLabel.textContent = 'OFFLINE';
    } else if (hasKey) {
      dom.aiSettingsBtn.classList.add('ai-ready');
      dom.aiPillLabel.textContent = 'API · READY';
    } else {
      dom.aiSettingsBtn.classList.add('ai-setup');
      dom.aiPillLabel.textContent = 'API SETUP';
    }

    dom.aiQueueBadge.textContent = String(queuedCount);
    dom.aiQueueBadge.classList.toggle('hidden', queuedCount === 0);

    dom.aiQueueSummary.textContent = `${state.inspections.length} saved · ${queuedCount} queued`;
    dom.aiSyncQueueBtn.classList.toggle('hidden', queuedCount === 0);
    dom.aiSyncQueueBtn.textContent = `Sync (${queuedCount})`;
    dom.modalSyncQueueBtn.textContent = queuedCount > 0 ? `Sync Queue (${queuedCount})` : 'Sync Queue';
  }

  function setAiBusy(busy, message = 'Analyzing board with Gemini…') {
    state.aiBusy = busy;
    dom.aiBusyBar.classList.toggle('hidden', !busy);
    dom.aiBusyText.textContent = message;
    [
      dom.aiScanQcBtn,
      dom.aiScanSmdBtn,
      dom.aiAutoRulerBtn,
      dom.aiQaSendBtn,
      dom.aiSyncQueueBtn,
    ].forEach((b) => {
      if (b) b.disabled = busy;
    });
  }

  function selectAiDetection(detId) {
    state.aiSelectedId = detId;
    if (state.mode === 'inspect' && state.inspectTab !== 'qc') {
      setInspectTab('qc');
    }
    renderAiFindings();
    const card = dom.aiFindingsList.querySelector(`[data-det-id="${CSS.escape(detId)}"]`);
    if (card) {
      card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function snapCaliperToDetection(det) {
    if (!det || !det.box_2d) return;
    const r = detectionBoxToSourceRect(det.box_2d);
    const midX = (r.x0 + r.x1) / 2;
    const midY = (r.y0 + r.y1) / 2;

    if (det.measureAxis === 'height') {
      state.activeCaliper.p1 = clampSourcePoint({ x: midX, y: r.y0 });
      state.activeCaliper.p2 = clampSourcePoint({ x: midX, y: r.y1 });
    } else if (det.measureAxis === 'diagonal') {
      state.activeCaliper.p1 = clampSourcePoint({ x: r.x0, y: r.y0 });
      state.activeCaliper.p2 = clampSourcePoint({ x: r.x1, y: r.y1 });
    } else {
      state.activeCaliper.p1 = clampSourcePoint({ x: r.x0, y: midY });
      state.activeCaliper.p2 = clampSourcePoint({ x: r.x1, y: midY });
    }

    const distPx = Math.hypot(
      state.activeCaliper.p2.x - state.activeCaliper.p1.x,
      state.activeCaliper.p2.y - state.activeCaliper.p1.y
    );
    const fmt = formatDistance(distPx);
    setMeasureTool('line');
    setMode('measure');
    showToast(`Snapped caliper to ${det.label}: ${fmt.primary}`);
  }

  function renderAiFindings() {
    const res = state.aiResult;
    if (!res) {
      dom.aiResultsWrap.classList.add('hidden');
      if (dom.aiDetectedBoard) {
        dom.aiDetectedBoard.classList.add('hidden');
        dom.aiDetectedBoard.textContent = '';
      }
      dom.aiFindingsList.innerHTML = '';
      dom.aiRepairStepsWrap.classList.add('hidden');
      return;
    }

    dom.aiResultsWrap.classList.remove('hidden');
    const verdict = String(res.overallVerdict || 'INFO').toUpperCase();
    dom.aiVerdictBadge.textContent = verdict;
    dom.aiVerdictBadge.className = `sev-badge sev-${verdict.toLowerCase()} mono`;
    dom.aiModelTag.textContent = res.modelUsed || state.aiConfig.modelId;
    if (dom.aiDetectedBoard) {
      if (res.detectedBoardType) {
        const profileNames = {
          ecu_abs: 'ECU/ABS',
          mobo_ram: 'MOBO/RAM',
          general_smd: 'GEN SMD',
        };
        const profileLabel = profileNames[res.detectedProfile] || '';
        dom.aiDetectedBoard.textContent = profileLabel
          ? `AI DETECTED: ${res.detectedBoardType} · ${profileLabel}`
          : `AI DETECTED: ${res.detectedBoardType}`;
        dom.aiDetectedBoard.classList.remove('hidden');
      } else {
        dom.aiDetectedBoard.classList.add('hidden');
        dom.aiDetectedBoard.textContent = '';
      }
    }
    dom.aiSummaryText.textContent = res.boardSummary || '';

    const pxPerMm = getPxPerMm();
    dom.aiFindingsList.innerHTML = '';

    (res.detections || []).forEach((det) => {
      const card = document.createElement('div');
      card.className = `finding-card${state.aiSelectedId === det.id ? ' selected' : ''}`;
      card.dataset.detId = det.id;

      let dimText = '';
      if (det.box_2d) {
        const r = detectionBoxToSourceRect(det.box_2d);
        dimText = pxPerMm
          ? `${(r.w / pxPerMm).toFixed(2)} × ${(r.h / pxPerMm).toFixed(2)} mm`
          : `${Math.round(r.w)} × ${Math.round(r.h)} px`;
      }

      const metaParts = [det.marking, det.packageHint, dimText].filter(Boolean);
      card.innerHTML = `
        <div class="finding-head">
          <span class="finding-title">${escapeHtml(det.id)} · ${escapeHtml(det.label)}</span>
          <span class="sev-badge sev-${escapeHtml(det.severity)} mono">${escapeHtml(String(det.severity).toUpperCase())}</span>
        </div>
        ${metaParts.length ? `<div class="finding-meta mono">${escapeHtml(metaParts.join(' · '))}</div>` : ''}
        <p class="finding-detail">${escapeHtml(det.detail)}</p>
        ${det.benchCheck ? `<p class="finding-check">Bench: ${escapeHtml(det.benchCheck)}</p>` : ''}
        <div class="finding-actions">
          <span class="section-meta mono">${escapeHtml(det.kind || 'item')}</span>
          <button type="button" class="btn-measure-snap" data-snap-id="${escapeHtml(det.id)}">Measure</button>
        </div>
      `;

      card.addEventListener('click', (evt) => {
        if (evt.target.closest('.btn-measure-snap')) {
          snapCaliperToDetection(det);
          return;
        }
        selectAiDetection(det.id);
      });

      dom.aiFindingsList.appendChild(card);
    });

    if (res.repairSteps && res.repairSteps.length > 0) {
      dom.aiRepairStepsWrap.classList.remove('hidden');
      dom.aiRepairStepsWrap.innerHTML = `
        <strong>RECOMMENDED BENCH ACTIONS</strong>
        <ol>${res.repairSteps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>
      `;
    } else {
      dom.aiRepairStepsWrap.classList.add('hidden');
    }
  }

  function renderAiQaThread() {
    if (state.aiQaHistory.length === 0) {
      dom.aiQaThread.classList.add('hidden');
      dom.aiQaThread.innerHTML = '';
      return;
    }
    dom.aiQaThread.classList.remove('hidden');
    dom.aiQaThread.innerHTML = '';
    state.aiQaHistory.forEach((turn) => {
      const div = document.createElement('div');
      div.className = `qa-msg qa-msg-${turn.role === 'user' ? 'user' : 'model'}`;
      div.textContent = turn.text;
      dom.aiQaThread.appendChild(div);
    });
    dom.aiQaThread.scrollTop = dom.aiQaThread.scrollHeight;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function refreshInspectionStore() {
    if (!window.MicroScopeStore) return;
    try {
      state.inspections = await window.MicroScopeStore.listInspections();
    } catch {
      state.inspections = [];
    }
    updateAiStatusPill();
  }

  async function persistCurrentInspection({ status = 'analyzed', aiResult = state.aiResult } = {}) {
    if (!window.MicroScopeStore) return null;
    const rawBlob = state.aiFrameBlob || (await buildCleanAiJpegBlob());
    const expCanvas = buildSnapshotCanvas({ burnIn: true });
    const annotatedBlob = expCanvas ? await canvasToBlobAsync(expCanvas, 'image/png', 0.92) : rawBlob;
    const ctxInfo = getAiContext();

    const effectiveBoardTag =
      !state.boardTagIsAuto && state.aiConfig.boardTag?.trim()
        ? state.aiConfig.boardTag.trim()
        : sanitizeBoardTag(aiResult?.suggestedBoardTag) || (dom.boardTagInput.value || '').trim() || 'AUTO-PCB';
    const effectiveBoardProfile =
      state.aiConfig.boardProfile === 'auto' && aiResult?.detectedProfile
        ? aiResult.detectedProfile
        : state.aiConfig.boardProfile;

    const saved = await window.MicroScopeStore.saveInspection({
      status,
      boardTag: effectiveBoardTag,
      stageTag: ctxInfo.stageTag,
      boardProfile: effectiveBoardProfile,
      resolution: `${state.sourceWidth}×${state.sourceHeight}`,
      zoom: state.zoom,
      pxPerMm: ctxInfo.pxPerMm,
      filter: state.filter,
      calipers: ctxInfo.calipers,
      rawImageBlob: rawBlob,
      annotatedImageBlob: annotatedBlob,
      aiResult: aiResult || null,
      qaHistory: [...state.aiQaHistory],
      modelUsed: aiResult?.modelUsed || state.aiConfig.modelId,
    });
    await refreshInspectionStore();
    return saved;
  }

  async function runAiScan(mode = 'board_qc', { forceDemo = false } = {}) {
    if (!lastProcessedFrame) {
      showToast('Connect UVC camera or load Test Slide first');
      return;
    }

    if (state.aiConfig.autoFreeze && !state.frozen) {
      setFrozen(true);
    }

    const context = getAiContext();
    const rawBlob = await buildCleanAiJpegBlob();
    state.aiFrameBlob = rawBlob;

    if (forceDemo) {
      const demoRes = window.MicroScopeAI.buildDemoInspection(mode, context);
      state.aiResult = demoRes;
      state.aiSelectedId = demoRes.detections[0]?.id || null;
      state.aiConfig.showAiBoxes = true;
      dom.aiBoxesToggle.classList.add('active');
      dom.aiBoxesToggle.setAttribute('aria-pressed', 'true');
      if (state.boardTagIsAuto && demoRes.suggestedBoardTag) {
        const autoTag = sanitizeBoardTag(demoRes.suggestedBoardTag);
        if (autoTag) dom.boardTagInput.value = autoTag;
      }
      renderAiFindings();
      await persistCurrentInspection({ status: 'analyzed', aiResult: demoRes });
      showToast('AI Demo Preview loaded · tap Measure on any box');
      return;
    }

    if (!navigator.onLine) {
      showToast('Offline — saved frame to Offline Queue for later sync');
      await queueCurrentFrameOffline();
      return;
    }

    if (!state.aiConfig.apiKey || !state.aiConfig.apiKey.trim()) {
      showToast('Add your Google AI Studio key in AI Setup (or use Demo Preview / Share)');
      openAiSettingsModal();
      return;
    }

    // Constitution Rule 9: Browser Laplacian sharpness gate (saves Gemini API credits on blurry frames)
    const sharpFrame = acquireActiveFrame() || lastProcessedFrame;
    if (window.MicroScopeBrain && sharpFrame && sourceCanvas.width > 0) {
      sourceCtx.drawImage(sharpFrame, 0, 0, state.sourceWidth, state.sourceHeight);
      const sharpScore = window.MicroScopeBrain.computeCanvasSharpness(sourceCanvas);
      if (sharpScore < 20) {
        showToast(`Frame too blurry (${sharpScore}) — refocus lens before scanning`);
        return;
      }
    }

    setAiBusy(true, mode === 'ic_smd_id' ? 'Decoding IC & SMD markings…' : 'Scanning board for faults…');
    try {
      const result = await window.MicroScopeAI.inspectFrame({
        apiKey: state.aiConfig.apiKey,
        modelId: state.aiConfig.modelId,
        imageBlob: rawBlob,
        mode,
        context,
      });

      state.aiResult = result;
      state.aiSelectedId = result.detections[0]?.id || null;
      state.aiConfig.showAiBoxes = true;
      dom.aiBoxesToggle.classList.add('active');
      dom.aiBoxesToggle.setAttribute('aria-pressed', 'true');
      if (state.boardTagIsAuto && result.suggestedBoardTag) {
        const autoTag = sanitizeBoardTag(result.suggestedBoardTag);
        if (autoTag) dom.boardTagInput.value = autoTag;
      }
      renderAiFindings();
      await persistCurrentInspection({ status: 'analyzed', aiResult: result });

      if (state.aiConfig.ttsEnabled && window.MicroScopeVoice) {
        window.MicroScopeVoice.speak(`${result.overallVerdict}. ${result.boardSummary}`);
      }
      showToast(`${result.overallVerdict} · ${result.detections.length} detection(s) mapped`);
    } catch (err) {
      showToast(`Gemini error: ${err.message || 'Scan failed'}`);
    } finally {
      setAiBusy(false);
    }
  }

  async function runAiAutoRuler({ forceDemo = false } = {}) {
    if (!lastProcessedFrame) {
      showToast('Connect UVC camera or load Test Slide first');
      return;
    }
    if (state.aiConfig.autoFreeze && !state.frozen) {
      setFrozen(true);
    }

    const context = getAiContext();
    const useDemo = forceDemo || (!state.aiConfig.apiKey?.trim() && state.demoMode);

    let rulerRes;
    if (useDemo) {
      rulerRes = window.MicroScopeAI.buildDemoInspection('auto_ruler', context);
    } else if (!navigator.onLine) {
      showToast('AI Ruler Cal requires internet (or drag pins A & B manually offline)');
      setMeasureTool('calibrate');
      setMode('measure');
      return;
    } else if (!state.aiConfig.apiKey?.trim()) {
      showToast('Add your Gemini API key in AI Setup to use AI Ruler Cal');
      openAiSettingsModal();
      return;
    } else {
      setAiBusy(true, 'Detecting millimeter ruler ticks…');
      try {
        const rawBlob = await buildCleanAiJpegBlob();
        rulerRes = await window.MicroScopeAI.detectRulerCalibration({
          apiKey: state.aiConfig.apiKey,
          modelId: state.aiConfig.modelId,
          imageBlob: rawBlob,
          context,
        });
      } catch (err) {
        showToast(`AI Ruler error: ${err.message}`);
        setAiBusy(false);
        return;
      }
      setAiBusy(false);
    }

    if (!rulerRes || !rulerRes.found) {
      showToast('No metric ruler detected — align cyan pins A & B manually');
      setMeasureTool('calibrate');
      setMode('measure');
      return;
    }

    state.calPins.a = clampSourcePoint({
      x: (rulerRes.pointA[1] / 1000) * state.sourceWidth,
      y: (rulerRes.pointA[0] / 1000) * state.sourceHeight,
    });
    state.calPins.b = clampSourcePoint({
      x: (rulerRes.pointB[1] / 1000) * state.sourceWidth,
      y: (rulerRes.pointB[0] / 1000) * state.sourceHeight,
    });
    dom.calMmInput.value = String(rulerRes.knownMm || 5);
    setMeasureTool('calibrate');
    setMode('measure');
    updateCalibrationUI();
    showToast(`AI aligned pins across ${rulerRes.knownMm} mm — verify & tap Save Cal`);
  }

  async function runAiQa(questionText) {
    const q = String(questionText || '').trim();
    if (!q) return;

    if (!navigator.onLine) {
      dom.aiQaInput.value = '';
      state.aiQaHistory.push({ role: 'user', text: q });
      state.aiQaHistory.push({
        role: 'model',
        text: 'Device is offline. Queue a frame for later or use the free $0 Offline Decoder below.',
      });
      renderAiQaThread();
      return;
    }

    if (!state.aiConfig.apiKey?.trim()) {
      dom.aiQaInput.value = '';
      state.aiQaHistory.push({ role: 'user', text: q });
      state.aiQaHistory.push({
        role: 'model',
        text: 'Add your Google AI Studio API key in API & Model Settings (just opened) to ask live EE bench questions.',
      });
      renderAiQaThread();
      openAiSettingsModal();
      return;
    }

    dom.aiQaInput.value = '';
    state.aiQaHistory.push({ role: 'user', text: q });
    renderAiQaThread();

    if (!state.aiFrameBlob && lastProcessedFrame) {
      state.aiFrameBlob = await buildCleanAiJpegBlob();
    }

    setAiBusy(true, 'Gemini answering bench question…');
    try {
      let answer = '';
      if (state.aiFrameBlob) {
        answer = await window.MicroScopeAI.askFrameQuestion({
          apiKey: state.aiConfig.apiKey,
          modelId: state.aiConfig.modelId,
          imageBlob: state.aiFrameBlob,
          question: q,
          context: getAiContext(),
          history: state.aiQaHistory.slice(0, -1),
          priorInspection: state.aiResult,
        });
      } else {
        const res = await window.MicroScopeAI.sendEeStudioMessage({
          apiKey: state.aiConfig.apiKey,
          modelId: state.aiConfig.modelId,
          mode: 'diagnose',
          message: q,
          attachments: [],
          pinnedAttachments: [],
          history: state.aiQaHistory.slice(0, -1),
          context: getAiContext(),
        });
        answer = res.text;
      }
      state.aiQaHistory.push({ role: 'model', text: answer });
      renderAiQaThread();
      if (state.aiConfig.ttsEnabled && window.MicroScopeVoice) {
        window.MicroScopeVoice.speak(answer);
      }
    } catch (err) {
      state.aiQaHistory.push({ role: 'model', text: `Error: ${err.message}` });
      renderAiQaThread();
    } finally {
      setAiBusy(false);
    }
  }

  // =========================================================================
  // Hands-Free Solder Copilot (Low-Cost Voice + Event-Driven Vision)
  // =========================================================================
  function getCopilotModelId() {
    if (state.aiConfig && state.aiConfig.copilotModelMode === 'main') {
      return state.aiConfig.modelId || 'gemini-4-hydrogen';
    }
    return 'gemini-3.5-flash-lite';
  }

  function sampleCopilotThumbLuma() {
    const rawFrame = acquireActiveFrame() || lastProcessedFrame;
    if (!rawFrame) return null;
    const mw = 64;
    const mh = 36;
    if (motionCanvas.width !== mw || motionCanvas.height !== mh) {
      motionCanvas.width = mw;
      motionCanvas.height = mh;
    }
    motionCtx.drawImage(rawFrame, 0, 0, mw, mh);
    const data = motionCtx.getImageData(0, 0, mw, mh).data;
    const n = mw * mh;
    const luma = new Uint8Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      luma[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    }
    return luma;
  }

  async function buildCopilotJpegBlob({ checkSharpness = false } = {}) {
    const rawFrame = acquireActiveFrame() || lastProcessedFrame;
    if (!rawFrame) return { blob: null, sharpness: 999 };
    const sw = Math.max(1, state.sourceWidth || 1280);
    const sh = Math.max(1, state.sourceHeight || 720);
    const maxEdge = 1024;
    const scale = Math.min(1, maxEdge / Math.max(sw, sh));
    const cw = Math.max(1, Math.round(sw * scale));
    const ch = Math.max(1, Math.round(sh * scale));
    if (copilotCapCanvas.width !== cw || copilotCapCanvas.height !== ch) {
      copilotCapCanvas.width = cw;
      copilotCapCanvas.height = ch;
    }
    copilotCapCtx.drawImage(rawFrame, 0, 0, cw, ch);

    let sharpness = 999;
    if (checkSharpness && window.MicroScopeBrain && typeof window.MicroScopeBrain.computeCanvasSharpness === 'function') {
      if (sourceCanvas.width !== sw || sourceCanvas.height !== sh) {
        sourceCanvas.width = sw;
        sourceCanvas.height = sh;
      }
      sourceCtx.drawImage(rawFrame, 0, 0, sw, sh);
      sharpness = window.MicroScopeBrain.computeCanvasSharpness(sourceCanvas);
    }

    const blob = await canvasToBlobAsync(copilotCapCanvas, 'image/jpeg', 0.82);
    return { blob, sharpness };
  }

  function cleanSpokenText(text) {
    return String(text || '')
      .replace(/[*`#_>]+/g, ' ')
      .replace(/^\s*[-•]\s+/gm, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function updateCopilotUI() {
    const c = state.copilot;
    const cfg = state.aiConfig || {};
    const modelMode = cfg.copilotModelMode === 'main' ? 'main' : 'eco';
    const triggerMode = cfg.copilotTriggerMode === 'wake' ? 'wake' : 'open';
    const watchSec = Number(cfg.copilotWatchSec) || 0;
    const totalTok = c.inputTokens + c.outputTokens;
    const costStr = c.costUsd < 0.01 ? `$${c.costUsd.toFixed(4)}` : `$${c.costUsd.toFixed(3)}`;

    let phase = c.active ? c.phase : (c.busy ? 'thinking' : 'idle');
    if (c.active && c.micBlocked && !c.busy && phase !== 'speaking') {
      phase = 'tap_only';
    }

    let chipLabel = 'OFF';
    let barStatus = 'Off';
    if (c.busy || phase === 'thinking') {
      chipLabel = 'CHECKING…';
      barStatus = 'Checking board…';
    } else if (phase === 'speaking') {
      chipLabel = 'SPEAKING';
      barStatus = 'Speaking…';
    } else if (c.active && c.micBlocked) {
      chipLabel = 'TAP TALK';
      barStatus = watchSec > 0 ? `Tap Talk · Watch ${watchSec}s` : 'Tap Talk or Check';
    } else if (c.active) {
      chipLabel = triggerMode === 'wake' ? 'WAKE MIC' : 'LISTENING';
      const watchNote = watchSec > 0 ? ` · Watch ${watchSec}s` : '';
      barStatus = (triggerMode === 'wake' ? 'Say "Hey Scope"…' : 'Listening…') + watchNote;
    }

    if (dom.copilotStateChip) {
      dom.copilotStateChip.textContent = chipLabel;
      dom.copilotStateChip.dataset.phase = phase;
      dom.copilotStateChip.classList.remove('is-listening', 'is-thinking', 'is-speaking', 'active', 'tap-only');
      if (c.active || c.busy) {
        dom.copilotStateChip.classList.add('active');
        if (phase === 'listening') dom.copilotStateChip.classList.add('is-listening');
        if (phase === 'thinking') dom.copilotStateChip.classList.add('is-thinking');
        if (phase === 'speaking') dom.copilotStateChip.classList.add('is-speaking');
        if (phase === 'tap_only') dom.copilotStateChip.classList.add('tap-only');
      }
    }

    if (dom.copilotToggleBtn) {
      dom.copilotToggleBtn.classList.toggle('active', c.active);
      dom.copilotToggleBtn.setAttribute('aria-pressed', String(c.active));
    }
    if (dom.copilotToggleLabel) {
      dom.copilotToggleLabel.textContent = c.active ? 'Stop Copilot' : 'Start Copilot';
    }
    if (dom.copilotCheckBtn) {
      dom.copilotCheckBtn.disabled = c.busy;
    }

    if (dom.copilotEcoBtn) dom.copilotEcoBtn.classList.toggle('active', modelMode === 'eco');
    if (dom.copilotMainBtn) dom.copilotMainBtn.classList.toggle('active', modelMode === 'main');
    if (dom.copilotOpenMicBtn) dom.copilotOpenMicBtn.classList.toggle('active', triggerMode === 'open');
    if (dom.copilotWakeBtn) dom.copilotWakeBtn.classList.toggle('active', triggerMode === 'wake');
    if (dom.copilotWatchOffBtn) dom.copilotWatchOffBtn.classList.toggle('active', watchSec === 0);
    if (dom.copilotWatch15Btn) dom.copilotWatch15Btn.classList.toggle('active', watchSec === 15);
    if (dom.copilotWatch30Btn) dom.copilotWatch30Btn.classList.toggle('active', watchSec === 30);

    if (dom.copilotMeterText) {
      dom.copilotMeterText.textContent =
        `${c.checks} chk · ${(totalTok / 1000).toFixed(1)}k tok · ${costStr} / $${c.spendCapUsd.toFixed(2)}`;
    }

    if (dom.stageCopilotBar) {
      dom.stageCopilotBar.classList.toggle('hidden', !c.active && !c.busy);
      dom.stageCopilotBar.dataset.phase = phase;
      dom.stageCopilotBar.classList.toggle('is-listening', phase === 'listening');
      dom.stageCopilotBar.classList.toggle('is-thinking', phase === 'thinking');
      dom.stageCopilotBar.classList.toggle('is-speaking', phase === 'speaking');
    }
    if (dom.stageCopilotDot) {
      dom.stageCopilotDot.dataset.phase = phase;
    }
    if (dom.stageCopilotStatus) {
      dom.stageCopilotStatus.textContent = barStatus;
    }
    if (dom.stageCopilotCost) {
      dom.stageCopilotCost.textContent = `${costStr} · ${c.checks}×`;
    }
    if (dom.stageCopilotCheckBtn) {
      dom.stageCopilotCheckBtn.disabled = c.busy;
    }
    if (dom.stageCopilotQuickBtn) {
      dom.stageCopilotQuickBtn.classList.toggle('active', c.active);
      dom.stageCopilotQuickBtn.setAttribute('aria-pressed', String(c.active));
    }
    if (dom.benchCopilotBtn) {
      dom.benchCopilotBtn.classList.toggle('active', c.active);
      dom.benchCopilotBtn.textContent = c.active ? 'Stop Live Voice' : 'Start Live Voice';
    }
    if (dom.benchCheckBtn) {
      dom.benchCheckBtn.disabled = c.busy;
    }
  }

  function resetCopilotIdleTimer() {
    clearTimeout(state.copilot.idleTimer);
    state.copilot.idleTimer = null;
    if (!state.copilot.active) return;
    state.copilot.lastActivityAt = Date.now();
    const watchSec = Number(state.aiConfig && state.aiConfig.copilotWatchSec) || 0;
    const limitMs = watchSec > 0 ? 30 * 60 * 1000 : 15 * 60 * 1000;
    state.copilot.idleTimer = setTimeout(() => {
      if (!state.copilot.active) return;
      const msg = watchSec > 0
        ? 'Auto-Watch stopped at 30m limit to protect credits'
        : 'Copilot auto-stopped after 15m idle';
      stopCopilot(msg);
    }, limitMs);
  }

  function scheduleCopilotListen(delayMs = 280) {
    clearTimeout(state.copilot.restartTimer);
    state.copilot.restartTimer = null;
    if (!state.copilot.active || state.copilot.busy || state.copilot.micBlocked) {
      updateCopilotUI();
      return;
    }
    if (window.MicroScopeVoice && window.MicroScopeVoice.isSpeaking()) {
      return;
    }
    state.copilot.restartTimer = setTimeout(() => {
      state.copilot.restartTimer = null;
      beginCopilotListenNow();
    }, delayMs);
  }

  function beginCopilotListenNow() {
    if (!state.copilot.active || state.copilot.busy) return false;
    if (!window.MicroScopeVoice || !window.MicroScopeVoice.isRecognitionSupported()) {
      state.copilot.micBlocked = true;
      state.copilot.phase = 'tap_only';
      updateCopilotUI();
      return false;
    }
    if (window.MicroScopeVoice.isSpeaking()) {
      return false;
    }

    state.copilot.phase = 'listening';
    updateCopilotUI();

    const started = window.MicroScopeVoice.startListening({
      onInterim: (interim) => {
        if (!state.copilot.active) return;
        const snippet = String(interim || '').trim().slice(-28);
        if (snippet && dom.stageCopilotStatus) {
          dom.stageCopilotStatus.textContent = `"${snippet}"`;
        }
      },
      onFinal: (finalText) => {
        state.copilot.errCount = 0;
        handleCopilotTranscript(finalText);
      },
      onNoSpeech: () => {
        if (state.copilot.active && !state.copilot.busy && !state.copilot.micBlocked) {
          scheduleCopilotListen(320);
        }
      },
      onError: (msg, code) => {
        if (!state.copilot.active) return;
        if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'unsupported') {
          state.copilot.micBlocked = true;
          state.copilot.manualTalk = false;
          state.copilot.phase = 'tap_only';
          updateCopilotUI();
          showToast('Mic auto-listen paused — tap Talk or Check');
          return;
        }
        state.copilot.errCount = (state.copilot.errCount || 0) + 1;
        if (state.copilot.errCount >= 3) {
          state.copilot.micBlocked = true;
          state.copilot.manualTalk = false;
          state.copilot.phase = 'tap_only';
          updateCopilotUI();
          showToast(msg || 'Tap Talk or Check');
        } else {
          scheduleCopilotListen(850);
        }
      },
      onStateChange: (listening) => {
        if (!state.copilot.active) return;
        if (listening) {
          state.copilot.micBlocked = false;
          state.copilot.phase = 'listening';
          updateCopilotUI();
        } else if (
          !state.copilot.busy &&
          !state.copilot.micBlocked &&
          (!window.MicroScopeVoice || !window.MicroScopeVoice.isSpeaking()) &&
          !state.copilot.restartTimer
        ) {
          scheduleCopilotListen(420);
        }
      },
    });

    if (!started) {
      state.copilot.micBlocked = true;
      state.copilot.phase = 'tap_only';
      updateCopilotUI();
    }
    return started;
  }

  function handleCopilotTranscript(rawText) {
    const text = String(rawText || '').trim();
    if (!text) {
      scheduleCopilotListen(300);
      return;
    }
    resetCopilotIdleTimer();

    const wasManualTalk = Boolean(state.copilot.manualTalk);
    state.copilot.manualTalk = false;
    const lower = text.toLowerCase().replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim();

    // $0 local voice commands (zero API calls)
    if (/\b(stop copilot|copilot stop|turn off copilot|exit copilot|sleep copilot)\b/.test(lower)) {
      stopCopilot('Copilot stopped by voice');
      return;
    }
    if (/\b(freeze|pause frame|hold frame|freeze screen)\b/.test(lower)) {
      setFrozen(true);
      showToast('Frozen by voice ($0)');
      if (dom.copilotReplyBox) {
        dom.copilotReplyBox.classList.remove('hidden');
        dom.copilotReplyBox.textContent = 'Command ($0): Frame frozen.';
      }
      if (window.MicroScopeVoice) {
        state.copilot.phase = 'speaking';
        updateCopilotUI();
        window.MicroScopeVoice.speak('Frozen', {
          onEnd: () => {
            if (state.copilot.active) {
              state.copilot.phase = 'listening';
              updateCopilotUI();
              scheduleCopilotListen(260);
            }
          },
        });
      } else {
        scheduleCopilotListen(260);
      }
      return;
    }
    if (/\b(resume|unfreeze|live feed|unpause)\b/.test(lower)) {
      setFrozen(false);
      showToast('Live feed resumed ($0)');
      if (dom.copilotReplyBox) {
        dom.copilotReplyBox.classList.remove('hidden');
        dom.copilotReplyBox.textContent = 'Command ($0): Live feed resumed.';
      }
      if (window.MicroScopeVoice) {
        state.copilot.phase = 'speaking';
        updateCopilotUI();
        window.MicroScopeVoice.speak('Live', {
          onEnd: () => {
            if (state.copilot.active) {
              state.copilot.phase = 'listening';
              updateCopilotUI();
              scheduleCopilotListen(260);
            }
          },
        });
      } else {
        scheduleCopilotListen(260);
      }
      return;
    }
    if (/\b(capture|take photo|take snapshot|save snapshot|save frame|screenshot)\b/.test(lower)) {
      captureSnapshotPng();
      if (dom.copilotReplyBox) {
        dom.copilotReplyBox.classList.remove('hidden');
        dom.copilotReplyBox.textContent = 'Command ($0): PNG snapshot saved.';
      }
      if (window.MicroScopeVoice) {
        state.copilot.phase = 'speaking';
        updateCopilotUI();
        window.MicroScopeVoice.speak('Snapshot saved', {
          onEnd: () => {
            if (state.copilot.active) {
              state.copilot.phase = 'listening';
              updateCopilotUI();
              scheduleCopilotListen(260);
            }
          },
        });
      } else {
        scheduleCopilotListen(260);
      }
      return;
    }
    if (/\b(rotate|turn view|flip view|rotate camera)\b/.test(lower)) {
      rotateClockwise90();
      if (dom.copilotReplyBox) {
        dom.copilotReplyBox.classList.remove('hidden');
        dom.copilotReplyBox.textContent = `Command ($0): Rotated to ${state.rotation}°.`;
      }
      if (window.MicroScopeVoice) {
        state.copilot.phase = 'speaking';
        updateCopilotUI();
        window.MicroScopeVoice.speak(`Rotated to ${state.rotation} degrees`, {
          onEnd: () => {
            if (state.copilot.active) {
              state.copilot.phase = 'listening';
              updateCopilotUI();
              scheduleCopilotListen(260);
            }
          },
        });
      } else {
        scheduleCopilotListen(260);
      }
      return;
    }

    // Wake-word filter in Wake mode ($0 when ignored)
    let questionText = text;
    if (state.aiConfig && state.aiConfig.copilotTriggerMode === 'wake' && !wasManualTalk) {
      const wakeRe = /\b(?:hey scope|hey lab|scope|copilot|assistant|check|inspect|look|solder|bridge|bridged|pin|chip|pad|short|value|resistor|cap|capacitor|diode|polarity|clean|good|okay)\b/i;
      if (!wakeRe.test(text)) {
        state.copilot.phase = 'listening';
        updateCopilotUI();
        scheduleCopilotListen(260);
        return;
      }
      const stripped = text.replace(/^(?:.*?\b(?:hey scope|hey lab|scope|copilot|assistant)\b[\s,:-]*)/i, '').trim();
      questionText = stripped || 'Check what is under the microscope right now and answer briefly.';
    }

    runCopilotTurn({ question: questionText, isWatchCheck: false });
  }

  async function runCopilotTurn({ question, isWatchCheck = false } = {}) {
    if (state.copilot.busy) return;

    if (state.copilot.costUsd >= state.copilot.spendCapUsd) {
      const capMsg = `Session cap (\$${state.copilot.spendCapUsd.toFixed(2)}) reached — click Reset Meter to continue.`;
      if (dom.copilotReplyBox) {
        dom.copilotReplyBox.classList.remove('hidden');
        dom.copilotReplyBox.textContent = capMsg;
      }
      if (state.copilot.active) {
        stopCopilot('Copilot paused at $0.50 session cap');
      } else {
        showToast(capMsg);
      }
      return;
    }

    if (!window.MicroScopeAI || !state.aiConfig || !state.aiConfig.apiKey || !state.aiConfig.apiKey.trim()) {
      if (dom.copilotReplyBox) {
        dom.copilotReplyBox.classList.remove('hidden');
        dom.copilotReplyBox.textContent = 'Add your Gemini API key in AI Setup first.';
      }
      openAiSettingsModal();
      if (state.copilot.active) stopCopilot('Add Gemini API key first');
      return;
    }

    if (!navigator.onLine) {
      showToast('Offline — Solder Copilot needs internet');
      if (state.copilot.active) scheduleCopilotListen(1000);
      return;
    }

    // Optional Auto-Watch gates: 30m watch cap, scene delta, and sharp focus ($0 if skipped)
    let candThumb = null;
    if (isWatchCheck) {
      if (state.copilot.watchStartedAt && Date.now() - state.copilot.watchStartedAt >= 30 * 60 * 1000) {
        stopCopilot('Auto-Watch stopped at 30m limit to protect credits');
        return;
      }
      candThumb = sampleCopilotThumbLuma();
      if (!candThumb) return;
      if (state.copilot.lastThumbLuma) {
        let diff = 0;
        const prev = state.copilot.lastThumbLuma;
        for (let i = 0; i < candThumb.length; i++) {
          if (Math.abs(candThumb[i] - prev[i]) > 18) diff++;
        }
        if (diff / candThumb.length < 0.045) return;
      }
    }

    const turnGen = state.copilot.sessionGen;
    clearTimeout(state.copilot.restartTimer);
    state.copilot.restartTimer = null;
    state.copilot.busy = true;

    if (!isWatchCheck) {
      if (window.MicroScopeVoice) {
        window.MicroScopeVoice.stopListening();
      }
      state.copilot.phase = 'thinking';
      updateCopilotUI();
    }

    let frameCap;
    try {
      frameCap = await buildCopilotJpegBlob({ checkSharpness: isWatchCheck });
    } catch {
      frameCap = { blob: null, sharpness: 0 };
    }
    const { blob: imageBlob, sharpness } = frameCap || {};
    if (!imageBlob) {
      state.copilot.busy = false;
      if (!isWatchCheck) {
        showToast('No active camera frame');
        if (state.copilot.active && turnGen === state.copilot.sessionGen) {
          state.copilot.phase = state.copilot.micBlocked ? 'tap_only' : 'listening';
          scheduleCopilotListen(320);
        } else {
          state.copilot.phase = 'idle';
        }
        updateCopilotUI();
      }
      return;
    }
    if (isWatchCheck && sharpness < 20) {
      state.copilot.busy = false;
      return; // Skip blurry frame during Watch -> $0 without disturbing listening
    }
    if (isWatchCheck) {
      if (candThumb) {
        state.copilot.lastThumbLuma = candThumb;
      }
      if (window.MicroScopeVoice) {
        window.MicroScopeVoice.stopListening();
      }
      state.copilot.phase = 'thinking';
      updateCopilotUI();
    }

    try {
      const res = await window.MicroScopeAI.askSolderCopilot({
        apiKey: state.aiConfig.apiKey.trim(),
        modelId: getCopilotModelId(),
        imageBlob,
        question,
        context: getAiContext(),
        history: state.copilot.history.slice(-8),
        isWatchCheck,
      });

      const cost = res.cost || {};
      state.copilot.checks += 1;
      state.copilot.inputTokens += cost.inputTokens || 0;
      state.copilot.outputTokens += cost.outputTokens || 0;
      state.copilot.costUsd += cost.costUsd || 0;
      state.copilot.busy = false;

      if (turnGen !== state.copilot.sessionGen) {
        updateCopilotUI();
        return;
      }

      const replyText = String(res.text || '').trim();
      const watchQuietOk = isWatchCheck && /^ok[.!\s]*$/i.test(replyText);

      if (!watchQuietOk && replyText) {
        state.copilot.history.push({ role: 'user', text: question });
        state.copilot.history.push({ role: 'model', text: replyText });
        if (state.copilot.history.length > 8) {
          state.copilot.history = state.copilot.history.slice(-8);
        }

        if (dom.copilotReplyBox) {
          dom.copilotReplyBox.classList.remove('hidden');
          const turnCostStr = (cost.costUsd || 0) < 0.01
            ? `$${(cost.costUsd || 0).toFixed(4)}`
            : `$${(cost.costUsd || 0).toFixed(3)}`;
          dom.copilotReplyBox.textContent = `${replyText} (${res.modelUsed || getCopilotModelId()} · ${turnCostStr})`;
        }

        if (state.copilot.costUsd >= state.copilot.spendCapUsd) {
          if (state.copilot.active) {
            stopCopilot('Copilot paused at $0.50 session cap');
          } else {
            updateCopilotUI();
          }
          if (window.MicroScopeVoice) {
            window.MicroScopeVoice.speak(`${cleanSpokenText(replyText)}. Session cap reached.`);
          }
          return;
        }

        if (window.MicroScopeVoice) {
          state.copilot.phase = 'speaking';
          updateCopilotUI();
          const spoken = cleanSpokenText(replyText);
          window.MicroScopeVoice.speak(spoken, {
            onStart: () => {
              if (state.copilot.active) {
                state.copilot.phase = 'speaking';
                updateCopilotUI();
              }
            },
            onEnd: () => {
              if (turnGen !== state.copilot.sessionGen) return;
              if (state.copilot.active) {
                state.copilot.phase = state.copilot.micBlocked ? 'tap_only' : 'listening';
                updateCopilotUI();
                scheduleCopilotListen(320);
              } else {
                state.copilot.phase = 'idle';
                updateCopilotUI();
              }
            },
          });
        } else if (state.copilot.active) {
          state.copilot.phase = state.copilot.micBlocked ? 'tap_only' : 'listening';
          updateCopilotUI();
          scheduleCopilotListen(320);
        } else {
          state.copilot.phase = 'idle';
          updateCopilotUI();
        }
      } else {
        // Watch saw OK — keep quiet and resume listening without interrupting solder work
        if (state.copilot.active) {
          state.copilot.phase = state.copilot.micBlocked ? 'tap_only' : 'listening';
          scheduleCopilotListen(280);
        }
        updateCopilotUI();
      }
    } catch (err) {
      state.copilot.busy = false;
      const errMsg = err && err.message ? err.message : 'Copilot request failed';
      if (dom.copilotReplyBox) {
        dom.copilotReplyBox.classList.remove('hidden');
        dom.copilotReplyBox.textContent = `Copilot error: ${errMsg}`;
      }
      showToast(`Copilot error: ${errMsg}`);
      if (/\b(api key|billing|quota|depleted|401|403|429)\b/i.test(errMsg) && state.copilot.active) {
        stopCopilot('Copilot paused — check API billing/quota');
        return;
      }
      if (state.copilot.active && turnGen === state.copilot.sessionGen) {
        state.copilot.phase = state.copilot.micBlocked ? 'tap_only' : 'listening';
        scheduleCopilotListen(900);
      }
      updateCopilotUI();
    }
  }

  function syncCopilotWatchTimer() {
    clearInterval(state.copilot.watchTimer);
    state.copilot.watchTimer = null;
    if (!state.copilot.active) return;
    const sec = Number(state.aiConfig && state.aiConfig.copilotWatchSec) || 0;
    if (sec <= 0) return;
    state.copilot.watchStartedAt = Date.now();
    resetCopilotIdleTimer();
    state.copilot.watchTimer = setInterval(() => {
      if (!state.copilot.active || state.copilot.busy) return;
      if (window.MicroScopeVoice && window.MicroScopeVoice.isSpeaking()) return;
      runCopilotTurn({
        question: 'Quick watch check: only report a clear solder bridge, cold joint, tombstoned/misaligned part, wrong polarity, or damaged pad. Otherwise reply exactly OK.',
        isWatchCheck: true,
      });
    }, sec * 1000);
  }

  function startCopilot({ prime = false } = {}) {
    if (!window.MicroScopeAI || !state.aiConfig || !state.aiConfig.apiKey || !state.aiConfig.apiKey.trim()) {
      if (dom.copilotReplyBox) {
        dom.copilotReplyBox.classList.remove('hidden');
        dom.copilotReplyBox.textContent = 'Add your Gemini API key in AI Setup first.';
      }
      openAiSettingsModal();
      showToast('Add your Gemini API key first');
      return;
    }

    if (prime && window.MicroScopeVoice) {
      window.MicroScopeVoice.primeTts('');
    }

    clearTimeout(state.copilot.restartTimer);
    state.copilot.restartTimer = null;
    state.copilot.active = true;
    state.copilot.busy = false;
    state.copilot.micBlocked = false;
    state.copilot.errCount = 0;
    state.copilot.lastThumbLuma = null;
    state.copilot.watchStartedAt = (Number(state.aiConfig.copilotWatchSec) || 0) > 0 ? Date.now() : 0;
    state.copilot.phase = 'listening';

    resetCopilotIdleTimer();
    syncCopilotWatchTimer();
    updateCopilotUI();
    beginCopilotListenNow();
    showToast(`Solder Copilot ON · ${getCopilotModelId()}`);
  }

  function stopCopilot(reasonMsg = '') {
    clearInterval(state.copilot.watchTimer);
    state.copilot.watchTimer = null;
    clearTimeout(state.copilot.idleTimer);
    state.copilot.idleTimer = null;
    clearTimeout(state.copilot.restartTimer);
    state.copilot.restartTimer = null;

    state.copilot.active = false;
    state.copilot.busy = false;
    state.copilot.manualTalk = false;
    state.copilot.phase = 'idle';
    state.copilot.sessionGen = (state.copilot.sessionGen || 0) + 1;

    if (window.MicroScopeVoice) {
      window.MicroScopeVoice.abortListening();
    }
    updateCopilotUI();

    if (reasonMsg) {
      showToast(reasonMsg);
      if (dom.copilotReplyBox) {
        dom.copilotReplyBox.classList.remove('hidden');
        dom.copilotReplyBox.textContent = reasonMsg;
      }
    }
  }

  function triggerCopilotQuickCheck() {
    if (window.MicroScopeVoice) {
      window.MicroScopeVoice.primeTts('');
    }
    if (state.copilot.active) {
      resetCopilotIdleTimer();
    }
    runCopilotTurn({
      question: 'Inspect the solder joints and SMD parts under the lens right now. Flag bridges, cold joints, misalignment, tombstoning, polarity or missing pads; say clean if all good.',
      isWatchCheck: false,
    });
  }

  async function queueCurrentFrameOffline() {
    if (!lastProcessedFrame) {
      showToast('No active frame to queue');
      return;
    }
    state.aiFrameBlob = await buildCleanAiJpegBlob();
    await persistCurrentInspection({ status: 'queued_offline', aiResult: null });
    showToast(`Queued ${state.aiConfig.boardTag} (${state.aiConfig.stageTag}) offline`);
  }

  async function syncOfflineQueue() {
    const queued = state.inspections.filter((i) => i.status === 'queued_offline');
    if (queued.length === 0) {
      showToast('No offline queued frames to sync');
      return;
    }
    if (!navigator.onLine) {
      showToast('Still offline — reconnect Wi-Fi to sync queue');
      return;
    }
    if (!state.aiConfig.apiKey?.trim()) {
      showToast('Add your Gemini API key in AI Setup before syncing');
      openAiSettingsModal();
      return;
    }

    setAiBusy(true, `Syncing 0/${queued.length} queued boards…`);
    let done = 0;
    for (const item of queued) {
      dom.aiBusyText.textContent = `Analyzing ${done + 1}/${queued.length} · ${item.boardTag}…`;
      try {
        const res = await window.MicroScopeAI.inspectFrame({
          apiKey: state.aiConfig.apiKey,
          modelId: state.aiConfig.modelId,
          imageBlob: item.rawImageBlob || item.annotatedImageBlob,
          mode: 'board_qc',
          context: {
            boardProfile: item.boardProfile || state.aiConfig.boardProfile,
            boardTag: item.boardTag,
            stageTag: item.stageTag,
            sourceWidth: Number(String(item.resolution || '1280×720').split(/[×x]/)[0]) || 1280,
            sourceHeight: Number(String(item.resolution || '1280×720').split(/[×x]/)[1]) || 720,
            zoom: item.zoom || 1,
            pxPerMm: item.pxPerMm || null,
            calipers: item.calipers || [],
          },
        });
        const updatedTag =
          (!item.boardTag || item.boardTag === 'AUTO-PCB') && res.suggestedBoardTag
            ? sanitizeBoardTag(res.suggestedBoardTag) || item.boardTag
            : item.boardTag;
        const updatedProfile =
          item.boardProfile === 'auto' && res.detectedProfile
            ? res.detectedProfile
            : item.boardProfile;
        await window.MicroScopeStore.saveInspection({
          ...item,
          boardTag: updatedTag,
          boardProfile: updatedProfile,
          status: 'analyzed',
          aiResult: res,
          modelUsed: res.modelUsed,
        });
        done++;
      } catch (err) {
        showToast(`Sync paused on ${item.boardTag}: ${err.message}`);
        break;
      }
    }
    setAiBusy(false);
    await refreshInspectionStore();
    if (!dom.aiLogModal.classList.contains('hidden')) {
      renderInspectionLogModal();
    }
    showToast(`Synced ${done}/${queued.length} queued inspection(s)`);
  }

  async function shareFrameToGeminiApp() {
    const expCanvas = buildSnapshotCanvas({ burnIn: true });
    if (!expCanvas) {
      showToast('No active image frame to share');
      return;
    }
    const pngBlob = await canvasToBlobAsync(expCanvas, 'image/png', 0.95);
    if (!pngBlob) return;

    const rawTag = (dom.boardTagInput.value || state.aiConfig.boardTag || 'pcb').trim();
    const tag = rawTag.replace(/[^a-zA-Z0-9_-]/g, '_') || 'pcb';
    const filename = `microscope-x4-${tag}.png`;
    const res = await window.MicroScopeAI.shareToGeminiApp({
      pngBlob,
      filename,
      context: getAiContext(),
    });

    if (res.method === 'web_share') {
      showToast('Shared calibrated PNG + prompt to Android Share sheet');
    } else if (res.method === 'clipboard_download') {
      showToast('Prompt copied & PNG downloaded — attach in Gemini app');
    } else if (res.method === 'download_only') {
      showToast('PNG downloaded — attach in Gemini app');
    }
  }

  function populateModelSelect(extraModels = []) {
    const list = [];
    const seen = new Set();
    [...window.MicroScopeAI.DEFAULT_MODELS, ...(state.aiConfig.customModels || []), ...extraModels].forEach((m) => {
      const id = typeof m === 'string' ? m.trim() : String(m?.id || '').trim();
      if (!id || seen.has(id)) return;
      const label = typeof m === 'string' ? m : String(m?.label || id);
      seen.add(id);
      list.push({ id, label });
    });
    if (state.aiConfig.modelId && !seen.has(state.aiConfig.modelId)) {
      seen.add(state.aiConfig.modelId);
      list.push({ id: state.aiConfig.modelId, label: state.aiConfig.modelId });
    }

    dom.aiModelSelect.innerHTML = '';
    list.forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      dom.aiModelSelect.appendChild(opt);
    });
    if (seen.has(state.aiConfig.modelId)) {
      dom.aiModelSelect.value = state.aiConfig.modelId;
    }
  }

  function openAiSettingsModal() {
    dom.aiApiKeyInput.value = state.aiConfig.apiKey || '';
    dom.aiApiKeyInput.type = 'password';
    dom.toggleKeyVisBtn.textContent = 'Show';
    dom.aiAutoFreezeCheck.checked = Boolean(state.aiConfig.autoFreeze);
    dom.aiSettingsStatus.textContent = state.aiConfig.apiKey
      ? 'Key saved locally in browser storage.'
      : 'No key saved yet — paste your Google AI Studio key or use Share to Gemini App.';
    populateModelSelect();
    dom.aiSettingsModal.classList.remove('hidden');
  }

  function closeAiSettingsModal() {
    dom.aiSettingsModal.classList.add('hidden');
  }

  async function renderInspectionLogModal() {
    await refreshInspectionStore();
    dom.aiLogList.innerHTML = '';
    if (state.inspections.length === 0) {
      dom.aiLogList.innerHTML = '<p class="tool-instruction">No saved or queued board inspections yet. Run a Board QC Scan or tap Queue Offline.</p>';
      return;
    }

    state.inspections.forEach((rec) => {
      const card = document.createElement('div');
      card.className = 'log-card';
      const thumbUrl = rec.annotatedImageBlob || rec.rawImageBlob
        ? URL.createObjectURL(rec.annotatedImageBlob || rec.rawImageBlob)
        : '';
      const verdict = rec.aiResult?.overallVerdict || (rec.status === 'queued_offline' ? 'QUEUED' : 'INFO');

      card.innerHTML = `
        ${thumbUrl ? `<img class="log-thumb" src="${thumbUrl}" alt="${escapeHtml(rec.boardTag)}" />` : '<div class="log-thumb"></div>'}
        <div class="log-info">
          <div class="log-top">
            <span class="sev-badge sev-${escapeHtml(verdict.toLowerCase())} mono">${escapeHtml(verdict)}</span>
            <span class="mono">${escapeHtml(rec.boardTag || 'BOARD')}</span>
            <span class="section-meta mono">${escapeHtml(rec.stageTag || 'INSPECT')}</span>
          </div>
          <div class="log-sub mono">${escapeHtml(String(rec.createdAt).replace('T', ' ').slice(0, 19))} · ${escapeHtml(rec.resolution || '')} · ${rec.pxPerMm ? `${Number(rec.pxPerMm).toFixed(1)} px/mm` : 'UNCAL'}</div>
          <div class="log-summary">${escapeHtml(rec.aiResult?.boardSummary || 'Queued offline — pending Gemini analysis')}</div>
        </div>
        <div class="log-actions">
          <button type="button" class="btn btn-secondary btn-xs" data-ref-log="${escapeHtml(rec.id)}">Use Ref</button>
          <button type="button" class="btn btn-ghost btn-xs" data-del-log="${escapeHtml(rec.id)}">Delete</button>
        </div>
      `;

      const refBtn = card.querySelector('[data-ref-log]');
      refBtn.addEventListener('click', () => {
        const blob = rec.rawImageBlob || rec.annotatedImageBlob;
        if (!blob) {
          showToast('No image stored for this entry');
          return;
        }
        loadCompareRefFromBlobOrImage(blob, rec.boardTag || 'Log Ref');
        closeAiLogModal();
        setMode('compare');
      });

      const delBtn = card.querySelector('[data-del-log]');
      delBtn.addEventListener('click', async () => {
        await window.MicroScopeStore.deleteInspection(rec.id);
        renderInspectionLogModal();
      });

      dom.aiLogList.appendChild(card);
    });
  }

  function openAiLogModal() {
    dom.aiLogModal.classList.remove('hidden');
    renderInspectionLogModal();
  }

  function closeAiLogModal() {
    dom.aiLogModal.classList.add('hidden');
  }

  function openCameraModal() {
    if (dom.cameraModal) {
      dom.cameraModal.classList.remove('hidden');
    }
  }

  function closeCameraModal() {
    if (dom.cameraModal) {
      dom.cameraModal.classList.add('hidden');
    }
  }

  async function exportLabReport(format) {
    try {
      if (state.inspections.length === 0 && lastProcessedFrame) {
        await persistCurrentInspection({
          status: state.aiResult ? 'analyzed' : 'queued_offline',
          aiResult: state.aiResult,
        });
      }
      const filename =
        format === 'html'
          ? await window.MicroScopeStore.exportHtmlReport(state.inspections)
          : await window.MicroScopeStore.exportMarkdownReport(state.inspections);
      showToast(`Exported ${filename}`);
    } catch (err) {
      showToast(err.message || 'Export failed');
    }
  }

  // =========================================================================
  // UI Synchronization Functions (v3.0.0 Pro Workbench)
  // =========================================================================
  function updateTopbarMeta() {
    if (!dom.topbarCamMeta) return;
    const srcTag = state.demoMode
      ? 'SLIDE'
      : state.cameraSource === 'usb'
        ? 'USB'
        : state.cameraSource === 'rear'
          ? 'REAR'
          : 'FRONT';
    const shortH = Math.min(state.rawSourceWidth || state.sourceWidth, state.rawSourceHeight || state.sourceHeight);
    dom.topbarCamMeta.textContent = `${srcTag} · ${shortH}p`;
  }

  function isPortraitLayout() {
    return window.innerWidth <= 840 || window.innerHeight > window.innerWidth;
  }

  function setMode(requestedMode, { fromRail = false } = {}) {
    let mode = requestedMode;
    let calShortcut = false;
    if (mode === 'pan') mode = 'bench';
    else if (mode === 'caliper') mode = 'measure';
    else if (mode === 'calibrate') {
      mode = 'measure';
      calShortcut = true;
    } else if (mode === 'ai') {
      mode = 'inspect';
    }
    if (!['bench', 'measure', 'compare', 'inspect', 'studio'].includes(mode)) {
      mode = 'bench';
    }

    if (fromRail && isPortraitLayout() && mode === state.mode && !calShortcut) {
      const collapsed = document.body.classList.toggle('dock-collapsed');
      if (dom.toggleDockBtn) dom.toggleDockBtn.setAttribute('aria-expanded', String(!collapsed));
      setTimeout(syncCanvasSize, 30);
      return;
    }

    document.body.classList.remove('dock-collapsed');
    document.body.classList.toggle('mode-studio', mode === 'studio');
    if (mode !== 'studio') {
      document.body.classList.remove('studio-expanded');
    }
    if (dom.toggleDockBtn) dom.toggleDockBtn.setAttribute('aria-expanded', 'true');
    setTimeout(syncCanvasSize, 40);

    state.mode = mode;

    [
      [dom.modeBenchBtn, 'bench'],
      [dom.modeMeasureBtn, 'measure'],
      [dom.modeCompareBtn, 'compare'],
      [dom.modeInspectBtn, 'inspect'],
      [dom.modeStudioBtn, 'studio'],
    ].forEach(([btn, key]) => {
      if (!btn) return;
      const active = key === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    if (dom.benchPane) dom.benchPane.classList.toggle('hidden', mode !== 'bench');
    if (dom.measurePane) dom.measurePane.classList.toggle('hidden', mode !== 'measure');
    if (dom.comparePane) dom.comparePane.classList.toggle('hidden', mode !== 'compare');
    if (dom.inspectPane) dom.inspectPane.classList.toggle('hidden', mode !== 'inspect');
    if (dom.studioPane) dom.studioPane.classList.toggle('hidden', mode !== 'studio');

    if (calShortcut) {
      setMeasureTool('calibrate');
    }

    dom.canvas.classList.toggle('mode-crosshair', mode === 'measure');

    if (mode === 'bench') {
      if (dom.dockTitle) dom.dockTitle.textContent = 'BENCH OPTICS';
      if (dom.modeHint) dom.modeHint.textContent = 'DRAG TO PAN';
    } else if (mode === 'measure') {
      if (dom.dockTitle) dom.dockTitle.textContent = 'METROLOGY';
      if (state.measureTool === 'calibrate') {
        if (dom.modeHint) dom.modeHint.textContent = 'ALIGN A & B';
        ensurePinsVisible(state.calPins.a, state.calPins.b, 'cal');
        updateCalibrationUI();
      } else {
        if (dom.modeHint) dom.modeHint.textContent = state.measureTool === 'pitch' ? 'SPAN N LEADS' : state.measureTool === 'circle' ? 'SPAN PAD Ø' : 'DRAG P1 / P2';
        ensurePinsVisible(state.activeCaliper.p1, state.activeCaliper.p2, 'caliper');
        updateCaliperUI();
      }
    } else if (mode === 'compare') {
      if (dom.dockTitle) dom.dockTitle.textContent = 'GOLDEN COMPARE';
      if (dom.modeHint) dom.modeHint.textContent = state.compare.active ? 'SWIPE DIVIDER' : 'LOAD REF';
      updateCompareUI();
    } else if (mode === 'inspect') {
      if (dom.dockTitle) dom.dockTitle.textContent = 'INSPECT & AI';
      if (dom.modeHint) dom.modeHint.textContent = 'QC · COPILOT';
      renderAiFindings();
      updateCopilotUI();
    } else if (mode === 'studio') {
      if (dom.dockTitle) dom.dockTitle.textContent = 'EE STUDIO';
      if (dom.modeHint) dom.modeHint.textContent = 'MENTOR · STUDY';
      if (window.MicroScopeStudio?.onActivate) {
        window.MicroScopeStudio.onActivate();
      }
    }
  }

  function setMeasureTool(tool) {
    const valid = ['line', 'pitch', 'circle', 'calibrate'].includes(tool) ? tool : 'line';
    state.measureTool = valid;

    [
      [dom.mToolLineBtn, 'line'],
      [dom.mToolPitchBtn, 'pitch'],
      [dom.mToolCircleBtn, 'circle'],
      [dom.mToolCalBtn, 'calibrate'],
    ].forEach(([btn, key]) => {
      if (btn) btn.classList.toggle('active', key === valid);
    });

    if (dom.caliperPanel) dom.caliperPanel.classList.toggle('hidden', valid === 'calibrate');
    if (dom.calibratePanel) dom.calibratePanel.classList.toggle('hidden', valid !== 'calibrate');
    if (dom.pitchControls) dom.pitchControls.classList.toggle('hidden', valid !== 'pitch');

    if (valid === 'calibrate') {
      if (state.mode === 'measure' && dom.modeHint) dom.modeHint.textContent = 'ALIGN A & B';
      ensurePinsVisible(state.calPins.a, state.calPins.b, 'cal');
      updateCalibrationUI();
    } else {
      if (state.mode === 'measure' && dom.modeHint) {
        dom.modeHint.textContent = valid === 'pitch' ? 'SPAN N LEADS' : valid === 'circle' ? 'SPAN PAD Ø' : 'DRAG P1 / P2';
      }
      ensurePinsVisible(state.activeCaliper.p1, state.activeCaliper.p2, 'caliper');
      updateCaliperUI();
    }
  }

  function setInspectTab(tab) {
    const valid = ['qc', 'copilot', 'brain'].includes(tab) ? tab : 'qc';
    state.inspectTab = valid;

    [
      [dom.inspectTabQcBtn, 'qc'],
      [dom.inspectTabCopilotBtn, 'copilot'],
      [dom.inspectTabBrainBtn, 'brain'],
    ].forEach(([btn, key]) => {
      if (!btn) return;
      const active = key === valid;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    if (dom.aiPanel) dom.aiPanel.classList.toggle('hidden', valid !== 'qc');
    if (dom.copilotSubPane) dom.copilotSubPane.classList.toggle('hidden', valid !== 'copilot');
    if (dom.brainSubPane) dom.brainSubPane.classList.toggle('hidden', valid !== 'brain');
  }

  function ensurePinsVisible(p1, p2, kind) {
    const b = getVisibleSourceBounds();
    const p1Out = p1.x < b.minX || p1.x > b.maxX || p1.y < b.minY || p1.y > b.maxY;
    const p2Out = p2.x < b.minX || p2.x > b.maxX || p2.y < b.minY || p2.y > b.maxY;
    if (p1Out && p2Out) {
      centerPinsInView(kind);
    }
  }

  function updateZoomUI() {
    const zStr = `${state.zoom.toFixed(2)}×`;
    dom.zoomReadout.textContent = zStr;
    dom.hudZoom.textContent = `${state.zoom.toFixed(1)}×`;
    if (dom.stageZoomReadout) dom.stageZoomReadout.textContent = `${state.zoom.toFixed(1)}×`;
    dom.zoomSlider.value = String(state.zoom);

    document.querySelectorAll('.zoom-presets .chip-btn').forEach((btn) => {
      const val = parseFloat(btn.dataset.zoom);
      btn.classList.toggle('active', Math.abs(state.zoom - val) < 0.08);
    });

    const isDefault = state.zoom <= 1.01 && Math.abs(state.panX) < 1 && Math.abs(state.panY) < 1;
    dom.resetViewBtn.classList.toggle('active', !isDefault);
  }

  function updateCalibrationUI() {
    const distPx = Math.hypot(
      state.calPins.b.x - state.calPins.a.x,
      state.calPins.b.y - state.calPins.a.y
    );
    dom.calSpanPx.textContent = `${distPx.toFixed(1)} px`;

    const cal = getActiveCalibration();
    if (cal && cal.pxPerMm > 0) {
      dom.calStatusPill.classList.remove('cal-uncal');
      dom.calStatusPill.classList.add('cal-ready');
      dom.calStatusValue.textContent = `${cal.pxPerMm.toFixed(1)} px/mm`;
      dom.calSavedInfo.textContent = `${activeResProfileKey()}: ${cal.pxPerMm.toFixed(2)} px/mm (${cal.refMm} mm ref)`;
      dom.clearCalBtn.classList.remove('hidden');
    } else {
      dom.calStatusPill.classList.add('cal-uncal');
      dom.calStatusPill.classList.remove('cal-ready');
      dom.calStatusValue.textContent = 'UNCAL';
      dom.calSavedInfo.textContent = `Uncalibrated for ${activeResProfileKey()}`;
      dom.clearCalBtn.classList.add('hidden');
    }
    if (state.aiResult) {
      renderAiFindings();
    }
  }

  function matchSmdPackage(mm, tool) {
    if (!Number.isFinite(mm) || mm <= 0) return '';
    if (tool === 'pitch') {
      const stdPitches = [
        [0.40, '0.40 mm micro-QFN'],
        [0.50, '0.50 mm QFN / LQFP'],
        [0.65, '0.65 mm TSSOP / MSOP'],
        [0.80, '0.80 mm QFP'],
        [1.00, '1.00 mm Connector'],
        [1.27, '1.27 mm SOIC / JTAG'],
        [2.00, '2.00 mm JST PH'],
        [2.54, '2.54 mm Header / DIP'],
      ];
      let best = null;
      let bestErr = 0.09;
      for (const [val, label] of stdPitches) {
        const err = Math.abs(mm - val) / val;
        if (err < bestErr) {
          bestErr = err;
          best = `≈ ${label}`;
        }
      }
      return best || '';
    }
    if (tool === 'circle') {
      const stdPads = [
        [0.30, 'Ø 0.30 mm Via / Micro-BGA'],
        [0.40, 'Ø 0.40 mm Via / 0.8-pitch BGA'],
        [0.50, 'Ø 0.50 mm BGA Ball'],
        [0.80, 'Ø 0.80 mm Test Pad'],
        [1.00, 'Ø 1.00 mm Fiducial / Via'],
        [1.50, 'Ø 1.50 mm Mounting / TH'],
        [2.00, 'Ø 2.00 mm Lug / Screw'],
      ];
      let best = null;
      let bestErr = 0.10;
      for (const [val, label] of stdPads) {
        const err = Math.abs(mm - val) / val;
        if (err < bestErr) {
          bestErr = err;
          best = `≈ ${label}`;
        }
      }
      return best || '';
    }
    const smdDims = [
      [0.30, '0201 W / Trace (0.30mm)'],
      [0.50, '0402 W (0.50mm)'],
      [0.60, '0201 L (0.60mm)'],
      [0.80, '0603 W (0.80mm)'],
      [1.00, '0402 L (1.00mm)'],
      [1.25, '0805 W (1.25mm)'],
      [1.60, '0603 L / 1206 W (1.60mm)'],
      [2.00, '0805 L (2.00mm)'],
      [3.20, '1206 L / 2512 W (3.20mm)'],
      [5.00, '2010 L (5.00mm)'],
      [6.30, '2512 L (6.30mm)'],
    ];
    let best = null;
    let bestErr = 0.11;
    for (const [val, label] of smdDims) {
      const err = Math.abs(mm - val) / val;
      if (err < bestErr) {
        bestErr = err;
        best = `≈ ${label}`;
      }
    }
    return best || '';
  }

  function updateCaliperUI() {
    const p1 = state.activeCaliper.p1;
    const p2 = state.activeCaliper.p2;
    const dxPx = Math.abs(p2.x - p1.x);
    const dyPx = Math.abs(p2.y - p1.y);
    const distPx = Math.hypot(dxPx, dyPx);
    const angleDeg = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;

    const pxPerMm = getPxPerMm();
    const tool = state.measureTool === 'calibrate' ? 'line' : state.measureTool;

    if (tool === 'pitch') {
      const div = Math.max(1, state.pitchPins - 1);
      const pitchPx = distPx / div;
      const pitchFmt = formatDistance(pitchPx);
      const spanFmt = formatDistance(distPx);
      dom.caliperPrimaryVal.textContent = `P=${pitchFmt.primary}`;
      dom.caliperSecondaryVal.textContent = `Span ${spanFmt.primary} ÷ ${div}`;
      if (dom.pitchCountVal) dom.pitchCountVal.textContent = `${state.pitchPins} pins`;
      if (dom.smdMatchBadge) {
        const match = pxPerMm ? matchSmdPackage(pitchPx / pxPerMm, 'pitch') : '';
        dom.smdMatchBadge.textContent = match;
        dom.smdMatchBadge.classList.toggle('hidden', !match);
      }
    } else if (tool === 'circle') {
      const fmt = formatDistance(distPx);
      dom.caliperPrimaryVal.textContent = `Ø ${fmt.primary}`;
      dom.caliperSecondaryVal.textContent = `r=${pxPerMm ? `${((distPx / pxPerMm) / 2).toFixed(2)} mm` : `${(distPx / 2).toFixed(0)} px`}`;
      if (dom.smdMatchBadge) {
        const match = pxPerMm ? matchSmdPackage(distPx / pxPerMm, 'circle') : '';
        dom.smdMatchBadge.textContent = match;
        dom.smdMatchBadge.classList.toggle('hidden', !match);
      }
    } else {
      const fmt = formatDistance(distPx);
      dom.caliperPrimaryVal.textContent = fmt.primary;
      dom.caliperSecondaryVal.textContent = fmt.secondary;
      if (dom.smdMatchBadge) {
        const match = pxPerMm ? matchSmdPackage(distPx / pxPerMm, 'line') : '';
        dom.smdMatchBadge.textContent = match;
        dom.smdMatchBadge.classList.toggle('hidden', !match);
      }
    }

    dom.caliperCalNote.textContent = pxPerMm ? `${pxPerMm.toFixed(1)} px/mm` : 'UNCALIBRATED';

    if (pxPerMm) {
      dom.caliperDx.textContent = `${(dxPx / pxPerMm).toFixed(2)}mm`;
      dom.caliperDy.textContent = `${(dyPx / pxPerMm).toFixed(2)}mm`;
    } else {
      dom.caliperDx.textContent = `${dxPx.toFixed(0)}px`;
      dom.caliperDy.textContent = `${dyPx.toFixed(0)}px`;
    }
    dom.caliperAngle.textContent = `${angleDeg.toFixed(1)}°`;

    document.querySelectorAll('.pitch-preset').forEach((btn) => {
      btn.classList.toggle('active', parseInt(btn.dataset.pins, 10) === state.pitchPins);
    });

    renderPinnedMeasurementsList();
  }

  function renderPinnedMeasurementsList() {
    const wrap = dom.pinnedMeasurementsWrap;
    if (state.pinnedCalipers.length === 0) {
      wrap.classList.add('hidden');
      wrap.innerHTML = '';
      return;
    }

    wrap.classList.remove('hidden');
    wrap.innerHTML = '';
    state.pinnedCalipers.forEach((seg, idx) => {
      const distPx = Math.hypot(seg.p2.x - seg.p1.x, seg.p2.y - seg.p1.y);
      let labelText;
      if (seg.tool === 'pitch') {
        const pins = Math.max(2, seg.pitchPins || 5);
        labelText = `P=${formatDistance(distPx / (pins - 1)).primary} (${pins}p)`;
      } else if (seg.tool === 'circle') {
        labelText = `Ø ${formatDistance(distPx).primary}`;
      } else {
        labelText = formatDistance(distPx).primary;
      }
      const row = document.createElement('div');
      row.className = 'pinned-item';
      row.innerHTML = `
        <span><span class="pinned-item-idx">M${idx + 1}</span>${labelText}</span>
        <button type="button" class="pinned-del-btn" data-idx="${idx}" aria-label="Delete measurement M${idx + 1}">×</button>
      `;
      wrap.appendChild(row);
    });
  }

  function setFilter(filter) {
    state.filter = ['normal', 'grayscale', 'edge', 'peaking'].includes(filter) ? filter : 'normal';
    [
      [dom.filterNormalBtn, 'normal'],
      [dom.filterGrayBtn, 'grayscale'],
      [dom.filterEdgeBtn, 'edge'],
      [dom.filterPeakBtn, 'peaking'],
    ].forEach(([btn, key]) => {
      if (btn) btn.classList.toggle('active', key === state.filter);
    });

    const names = {
      normal: 'COLOR',
      grayscale: 'GRAY',
      edge: 'HI-EDGE',
      peaking: 'PEAKING',
    };
    dom.filterReadout.textContent = names[state.filter] || 'COLOR';
    dom.edgeControls.classList.toggle('hidden', state.filter !== 'edge' && state.filter !== 'peaking');
    dom.hudFilter.classList.toggle('hidden', state.filter === 'normal');
    dom.hudFilter.textContent = names[state.filter] || 'COLOR';
    savePrefs();
  }

  function setFrozen(frozen) {
    if (frozen && !state.frozen) {
      const frame = acquireActiveFrame();
      if (frame) {
        if (freezeCanvas.width !== state.sourceWidth || freezeCanvas.height !== state.sourceHeight) {
          freezeCanvas.width = state.sourceWidth;
          freezeCanvas.height = state.sourceHeight;
        }
        freezeCtx.drawImage(frame, 0, 0, state.sourceWidth, state.sourceHeight);
        state.frameRevision++;
      }
    }
    state.frozen = frozen;
    dom.freezeBtn.classList.toggle('active', frozen);
    dom.freezeBtn.setAttribute('aria-pressed', String(frozen));
    dom.freezeBtnLabel.textContent = frozen ? 'Resume' : 'Freeze';
    dom.hudFrozen.classList.toggle('hidden', !frozen);
  }

  function setResolution(resKey) {
    if (!RESOLUTIONS[resKey]) return;
    state.resolutionKey = resKey;
    dom.res1920Btn.classList.toggle('active', resKey === '1920x1080');
    dom.res1280Btn.classList.toggle('active', resKey === '1280x720');
    dom.res640Btn.classList.toggle('active', resKey === '640x480');
    savePrefs();

    if (state.demoMode) {
      const res = RESOLUTIONS[resKey];
      updateRawDimensions(res.width, res.height);
      demoCacheKey = '';
      showToast(`Test Slide switched to ${res.label}`);
    } else if (state.status === 'live' || state.status === 'reconnecting') {
      connectCamera();
    } else {
      const res = RESOLUTIONS[resKey];
      updateRawDimensions(res.width, res.height);
    }
  }

  function syncCanvasSize() {
    const stage = dom.canvas.parentElement;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (
      state.viewportWidth === w &&
      state.viewportHeight === h &&
      state.dpr === dpr
    ) {
      return;
    }

    state.viewportWidth = w;
    state.viewportHeight = h;
    state.dpr = dpr;

    dom.canvas.width = Math.round(w * dpr);
    dom.canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    clampPan();
    updateViewFitUI();
  }

  // =========================================================================
  // Event Bindings
  // =========================================================================
  function bindEvents() {
    // Resize observer for instant landscape/portrait adaptation
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => syncCanvasSize());
      ro.observe(dom.canvas.parentElement);
    }
    window.addEventListener('resize', syncCanvasSize);
    window.addEventListener('orientationchange', () => setTimeout(syncCanvasSize, 120));

    // Online / Offline reactivity for AI Lab
    window.addEventListener('online', () => {
      updateAiStatusPill();
      showToast('Back online — AI Lab & Queue Sync ready');
    });
    window.addEventListener('offline', () => {
      updateAiStatusPill();
      showToast('Offline mode — microscope active, AI frames will queue locally');
    });

    // Camera controls (USB UVC + Built-in Rear / Front Device Cameras)
    dom.srcUsbBtn.addEventListener('click', () => setCameraSource('usb'));
    dom.srcRearBtn.addEventListener('click', () => setCameraSource('rear'));
    dom.srcFrontBtn.addEventListener('click', () => setCameraSource('front'));

    dom.cameraSelect.addEventListener('change', () => {
      state.selectedDeviceId = dom.cameraSelect.value;
      const opt = dom.cameraSelect.selectedOptions[0];
      state.selectedDeviceLabel = opt ? opt.textContent.replace(/^(USB|Rear|Front) · /, '') : '';
      if (opt) {
        if (/^USB · /.test(opt.textContent)) state.cameraSource = 'usb';
        else if (/^Rear · /.test(opt.textContent)) state.cameraSource = 'rear';
        else if (/^Front · /.test(opt.textContent)) state.cameraSource = 'front';
        updateCameraSourceUI();
      }
      savePrefs();
      if (state.selectedDeviceId) {
        connectCamera();
      }
    });

    dom.res1920Btn.addEventListener('click', () => setResolution('1920x1080'));
    dom.res1280Btn.addEventListener('click', () => setResolution('1280x720'));
    dom.res640Btn.addEventListener('click', () => setResolution('640x480'));
    dom.reconnectBtn.addEventListener('click', async () => {
      await refreshDeviceList();
      connectCamera();
    });

    dom.autoReconnectBtn.addEventListener('click', () => {
      state.autoReconnect = !state.autoReconnect;
      dom.autoReconnectBtn.classList.toggle('active', state.autoReconnect);
      dom.autoReconnectBtn.setAttribute('aria-pressed', String(state.autoReconnect));
      savePrefs();
      showToast(`USB Auto-Reconnect ${state.autoReconnect ? 'ON' : 'OFF'}`);
    });

    dom.demoModeBtn.addEventListener('click', () => {
      if (state.demoMode) {
        connectCamera();
      } else {
        enableDemoSlide();
      }
    });

    if (dom.cameraModalBtn) dom.cameraModalBtn.addEventListener('click', openCameraModal);
    if (dom.closeCameraModalBtn) dom.closeCameraModalBtn.addEventListener('click', closeCameraModal);
    if (dom.cameraModal) {
      dom.cameraModal.addEventListener('click', (evt) => {
        if (evt.target === dom.cameraModal) closeCameraModal();
      });
    }

    dom.overlayConnectBtn.addEventListener('click', () => setCameraSource('usb'));
    dom.overlayDeviceCamBtn.addEventListener('click', () => setCameraSource('rear'));
    dom.overlayDemoBtn.addEventListener('click', () => enableDemoSlide());

    dom.aiSettingsBtn.addEventListener('click', openAiSettingsModal);
    dom.aiOpenSettingsLink.addEventListener('click', openAiSettingsModal);
    if (dom.aiQcSettingsBtn) dom.aiQcSettingsBtn.addEventListener('click', openAiSettingsModal);
    if (dom.copilotSettingsBtn) dom.copilotSettingsBtn.addEventListener('click', openAiSettingsModal);

    dom.calStatusPill.addEventListener('click', () => {
      document.body.classList.remove('dock-collapsed');
      setMeasureTool('calibrate');
      setMode('measure');
    });

    const toggleDock = () => {
      const collapsed = document.body.classList.toggle('dock-collapsed');
      dom.toggleDockBtn.setAttribute('aria-expanded', String(!collapsed));
      setTimeout(syncCanvasSize, 30);
    };
    dom.toggleDockBtn.addEventListener('click', toggleDock);
    if (dom.dockCloseBtn) dom.dockCloseBtn.addEventListener('click', toggleDock);

    // Viewport HUD buttons
    dom.torchBtn.addEventListener('click', toggleTorch);
    if (dom.quickRotateBtn) dom.quickRotateBtn.addEventListener('click', rotateClockwise90);

    dom.freezeBtn.addEventListener('click', () => {
      if (!lastProcessedFrame) return;
      setFrozen(!state.frozen);
      showToast(state.frozen ? 'Frame frozen for precision measurement' : 'Live feed resumed');
    });

    if (dom.viewFitBtn) {
      dom.viewFitBtn.addEventListener('click', () => {
        const nextMode = isUsingFillMode() ? 'fit' : 'fill';
        state.viewFitMode = nextMode;
        clampPan();
        updateViewFitUI();
        showToast(nextMode === 'fill' ? 'Viewport Fill (edge-to-edge)' : 'Viewport Fit (full sensor frame)');
      });
    }

    dom.resetViewBtn.addEventListener('click', () => {
      resetView();
      showToast('View reset to 1.0×');
    });

    // 5-Workspace Mode Rail + Inspect Subtabs
    if (dom.modeBenchBtn) dom.modeBenchBtn.addEventListener('click', () => setMode('bench', { fromRail: true }));
    if (dom.modeMeasureBtn) dom.modeMeasureBtn.addEventListener('click', () => setMode('measure', { fromRail: true }));
    if (dom.modeCompareBtn) dom.modeCompareBtn.addEventListener('click', () => setMode('compare', { fromRail: true }));
    if (dom.modeInspectBtn) dom.modeInspectBtn.addEventListener('click', () => setMode('inspect', { fromRail: true }));
    if (dom.modeStudioBtn) dom.modeStudioBtn.addEventListener('click', () => setMode('studio', { fromRail: true }));

    if (dom.inspectTabQcBtn) dom.inspectTabQcBtn.addEventListener('click', () => setInspectTab('qc'));
    if (dom.inspectTabCopilotBtn) dom.inspectTabCopilotBtn.addEventListener('click', () => setInspectTab('copilot'));
    if (dom.inspectTabBrainBtn) dom.inspectTabBrainBtn.addEventListener('click', () => setInspectTab('brain'));

    // AI Lab Controls
    dom.boardTagInput.addEventListener('input', () => {
      const val = dom.boardTagInput.value;
      state.aiConfig.boardTag = val;
      state.boardTagIsAuto = val.trim().length === 0;
      saveAiConfig();
    });

    [dom.stagePreBtn, dom.stagePostBtn].forEach((btn) => {
      btn.addEventListener('click', () => {
        state.aiConfig.stageTag = btn.dataset.stage;
        dom.stagePreBtn.classList.toggle('active', state.aiConfig.stageTag === 'PRE-REWORK');
        dom.stagePostBtn.classList.toggle('active', state.aiConfig.stageTag === 'POST-REWORK');
        saveAiConfig();
      });
    });

    [dom.profileAutoBtn, dom.profileEcuBtn, dom.profileMoboBtn, dom.profileSmdBtn].forEach((btn) => {
      btn.addEventListener('click', () => {
        state.aiConfig.boardProfile = btn.dataset.profile;
        updateBoardProfileUI();
        saveAiConfig();
      });
    });

    dom.aiScanQcBtn.addEventListener('click', () => runAiScan('board_qc'));
    dom.aiScanSmdBtn.addEventListener('click', () => runAiScan('ic_smd_id'));
    dom.aiAutoRulerBtn.addEventListener('click', () => runAiAutoRuler());
    dom.aiQueueBtn.addEventListener('click', () => queueCurrentFrameOffline());
    dom.aiShareBtn.addEventListener('click', () => shareFrameToGeminiApp());
    dom.aiDemoBtn.addEventListener('click', () => runAiScan('board_qc', { forceDemo: true }));

    // Hands-Free Solder Copilot
    const setCopilotModelMode = (mode) => {
      state.aiConfig.copilotModelMode = mode;
      saveAiConfig();
      updateCopilotUI();
      showToast(mode === 'eco' ? 'Copilot: Eco · Lite (~$0.02–$0.05/hr)' : 'Copilot: Main · Hydrogen (~$0.10–$0.15/hr)');
    };
    const setCopilotTriggerMode = (mode) => {
      state.aiConfig.copilotTriggerMode = mode;
      saveAiConfig();
      updateCopilotUI();
      showToast(mode === 'wake' ? 'Copilot Trigger: Wake Word ("Check…", "Hey Scope", "Hey Lab", or solder terms)' : 'Copilot Trigger: Any Speech');
    };
    const setCopilotWatchSec = (sec) => {
      state.aiConfig.copilotWatchSec = sec;
      saveAiConfig();
      syncCopilotWatchTimer();
      updateCopilotUI();
      showToast(sec > 0 ? `Auto-Watch every ${sec}s (only when scene changes + sharp)` : 'Auto-Watch Off ($0 idle)');
    };

    const toggleCopilotActive = () => {
      if (state.copilot.active) {
        stopCopilot();
      } else {
        startCopilot({ prime: true });
      }
    };
    if (dom.copilotToggleBtn) dom.copilotToggleBtn.addEventListener('click', toggleCopilotActive);
    if (dom.stageCopilotQuickBtn) dom.stageCopilotQuickBtn.addEventListener('click', toggleCopilotActive);
    if (dom.benchCopilotBtn) dom.benchCopilotBtn.addEventListener('click', toggleCopilotActive);

    if (dom.copilotCheckBtn) dom.copilotCheckBtn.addEventListener('click', triggerCopilotQuickCheck);
    if (dom.stageCopilotCheckBtn) dom.stageCopilotCheckBtn.addEventListener('click', triggerCopilotQuickCheck);
    if (dom.benchCheckBtn) dom.benchCheckBtn.addEventListener('click', triggerCopilotQuickCheck);

    if (dom.stageCopilotTalkBtn) {
      dom.stageCopilotTalkBtn.addEventListener('click', () => {
        if (window.MicroScopeVoice) {
          window.MicroScopeVoice.stopSpeaking();
          window.MicroScopeVoice.primeTts('');
        }
        if (!state.copilot.active) {
          state.copilot.manualTalk = true;
          startCopilot({ prime: false });
          return;
        }
        if (window.MicroScopeVoice && window.MicroScopeVoice.isListeningNow()) {
          state.copilot.manualTalk = true;
          resetCopilotIdleTimer();
          showToast('Listening — speak your question');
          return;
        }
        state.copilot.manualTalk = true;
        state.copilot.micBlocked = false;
        resetCopilotIdleTimer();
        beginCopilotListenNow();
      });
    }
    if (dom.stageCopilotStopBtn) {
      dom.stageCopilotStopBtn.addEventListener('click', () => stopCopilot());
    }
    if (dom.copilotEcoBtn) dom.copilotEcoBtn.addEventListener('click', () => setCopilotModelMode('eco'));
    if (dom.copilotMainBtn) dom.copilotMainBtn.addEventListener('click', () => setCopilotModelMode('main'));
    if (dom.copilotOpenMicBtn) dom.copilotOpenMicBtn.addEventListener('click', () => setCopilotTriggerMode('open'));
    if (dom.copilotWakeBtn) dom.copilotWakeBtn.addEventListener('click', () => setCopilotTriggerMode('wake'));
    if (dom.copilotWatchOffBtn) dom.copilotWatchOffBtn.addEventListener('click', () => setCopilotWatchSec(0));
    if (dom.copilotWatch15Btn) dom.copilotWatch15Btn.addEventListener('click', () => setCopilotWatchSec(15));
    if (dom.copilotWatch30Btn) dom.copilotWatch30Btn.addEventListener('click', () => setCopilotWatchSec(30));
    if (dom.copilotResetMeterBtn) {
      dom.copilotResetMeterBtn.addEventListener('click', () => {
        state.copilot.checks = 0;
        state.copilot.inputTokens = 0;
        state.copilot.outputTokens = 0;
        state.copilot.costUsd = 0;
        state.copilot.history = [];
        updateCopilotUI();
        showToast('Copilot session spend meter reset');
      });
    }

    dom.aiBoxesToggle.addEventListener('click', () => {
      state.aiConfig.showAiBoxes = !state.aiConfig.showAiBoxes;
      dom.aiBoxesToggle.classList.toggle('active', state.aiConfig.showAiBoxes);
      dom.aiBoxesToggle.setAttribute('aria-pressed', String(state.aiConfig.showAiBoxes));
      saveAiConfig();
    });

    dom.aiClearBtn.addEventListener('click', () => {
      state.aiResult = null;
      state.aiSelectedId = null;
      state.aiQaHistory = [];
      state.aiFrameBlob = null;
      renderAiFindings();
      renderAiQaThread();
      showToast('Cleared AI overlays & Q&A');
    });

    dom.aiTtsToggle.addEventListener('click', () => {
      state.aiConfig.ttsEnabled = !state.aiConfig.ttsEnabled;
      dom.aiTtsToggle.classList.toggle('active', state.aiConfig.ttsEnabled);
      dom.aiTtsToggle.setAttribute('aria-pressed', String(state.aiConfig.ttsEnabled));
      dom.aiTtsToggle.textContent = state.aiConfig.ttsEnabled ? 'TTS ON' : 'TTS OFF';
      if (!state.aiConfig.ttsEnabled && window.MicroScopeVoice) {
        window.MicroScopeVoice.stopSpeaking();
      }
      saveAiConfig();
    });

    dom.aiQaSendBtn.addEventListener('click', () => runAiQa(dom.aiQaInput.value));
    dom.aiQaInput.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter') {
        evt.preventDefault();
        runAiQa(dom.aiQaInput.value);
      }
    });

    dom.aiMicBtn.addEventListener('click', () => {
      if (!window.MicroScopeVoice || !window.MicroScopeVoice.isRecognitionSupported()) {
        showToast('Voice input requires Android Chrome SpeechRecognition');
        return;
      }
      window.MicroScopeVoice.startListening({
        onInterim: (text) => {
          dom.aiQaInput.value = text;
        },
        onFinal: (text) => {
          dom.aiQaInput.value = text;
          runAiQa(text);
        },
        onError: (msg) => showToast(msg),
        onStateChange: (listening) => {
          dom.aiMicBtn.classList.toggle('listening', listening);
        },
      });
    });

    dom.aiSyncQueueBtn.addEventListener('click', syncOfflineQueue);
    dom.aiOpenLogBtn.addEventListener('click', openAiLogModal);
    dom.aiExportHtmlBtn.addEventListener('click', () => exportLabReport('html'));
    dom.aiExportMdBtn.addEventListener('click', () => exportLabReport('md'));

    // AI Settings Modal
    dom.closeAiSettingsBtn.addEventListener('click', closeAiSettingsModal);
    dom.aiSettingsModal.addEventListener('click', (evt) => {
      if (evt.target === dom.aiSettingsModal) closeAiSettingsModal();
    });

    dom.toggleKeyVisBtn.addEventListener('click', () => {
      const masked = dom.aiApiKeyInput.type === 'password';
      dom.aiApiKeyInput.type = masked ? 'text' : 'password';
      dom.toggleKeyVisBtn.textContent = masked ? 'Hide' : 'Show';
    });

    dom.fetchModelsBtn.addEventListener('click', async () => {
      const key = dom.aiApiKeyInput.value.trim();
      dom.aiSettingsStatus.textContent = 'Querying Gemini models…';
      try {
        const models = await window.MicroScopeAI.listAvailableModels(key);
        state.aiConfig.customModels = models;
        populateModelSelect(models);
        dom.aiSettingsStatus.textContent = `Loaded ${models.length} vision-capable Gemini model(s).`;
      } catch (err) {
        dom.aiSettingsStatus.textContent = `Model fetch failed: ${err.message}`;
      }
    });

    dom.testAiKeyBtn.addEventListener('click', async () => {
      const key = dom.aiApiKeyInput.value.trim();
      dom.aiSettingsStatus.textContent = 'Testing API key…';
      try {
        const models = await window.MicroScopeAI.listAvailableModels(key);
        state.aiConfig.customModels = models;
        populateModelSelect(models);
        dom.aiSettingsStatus.textContent = `Key valid · ${models.length} Gemini models available.`;
      } catch (err) {
        dom.aiSettingsStatus.textContent = `Key check failed: ${err.message}`;
      }
    });

    dom.clearAiKeyBtn.addEventListener('click', () => {
      dom.aiApiKeyInput.value = '';
      state.aiConfig.apiKey = '';
      saveAiConfig();
      dom.aiSettingsStatus.textContent = 'API key removed from local storage.';
    });

    dom.saveAiSettingsBtn.addEventListener('click', () => {
      state.aiConfig.apiKey = dom.aiApiKeyInput.value.trim();
      state.aiConfig.modelId = dom.aiModelSelect.value || 'gemini-4-hydrogen';
      state.aiConfig.autoFreeze = dom.aiAutoFreezeCheck.checked;
      saveAiConfig();
      closeAiSettingsModal();
      showToast(state.aiConfig.apiKey ? `AI configured · ${state.aiConfig.modelId}` : 'AI settings saved');
    });

    // AI Log Modal
    dom.closeAiLogBtn.addEventListener('click', closeAiLogModal);
    dom.aiLogModal.addEventListener('click', (evt) => {
      if (evt.target === dom.aiLogModal) closeAiLogModal();
    });
    dom.clearLogBtn.addEventListener('click', async () => {
      await window.MicroScopeStore.clearAllInspections();
      renderInspectionLogModal();
      showToast('Cleared board inspection log');
    });
    dom.modalSyncQueueBtn.addEventListener('click', syncOfflineQueue);
    dom.modalExportHtmlBtn.addEventListener('click', () => exportLabReport('html'));
    dom.modalExportMdBtn.addEventListener('click', () => exportLabReport('md'));

    // Measure Sub-tools & Pitch Pin Count
    if (dom.mToolLineBtn) dom.mToolLineBtn.addEventListener('click', () => setMeasureTool('line'));
    if (dom.mToolPitchBtn) dom.mToolPitchBtn.addEventListener('click', () => setMeasureTool('pitch'));
    if (dom.mToolCircleBtn) dom.mToolCircleBtn.addEventListener('click', () => setMeasureTool('circle'));
    if (dom.mToolCalBtn) dom.mToolCalBtn.addEventListener('click', () => setMeasureTool('calibrate'));

    const setPitchPins = (count) => {
      state.pitchPins = Math.max(2, Math.min(64, count));
      updateCaliperUI();
    };
    if (dom.pitchMinusBtn) dom.pitchMinusBtn.addEventListener('click', () => setPitchPins(state.pitchPins - 1));
    if (dom.pitchPlusBtn) dom.pitchPlusBtn.addEventListener('click', () => setPitchPins(state.pitchPins + 1));
    document.querySelectorAll('.pitch-preset[data-pins]').forEach((btn) => {
      btn.addEventListener('click', () => setPitchPins(parseInt(btn.dataset.pins, 10) || 5));
    });

    // Caliper Actions
    dom.pinCaliperBtn.addEventListener('click', () => {
      if (state.pinnedCalipers.length >= 12) {
        showToast('Maximum 12 pinned measurements reached');
        return;
      }
      const activeTool = state.measureTool === 'calibrate' ? 'line' : state.measureTool;
      state.pinnedCalipers.push({
        p1: { ...state.activeCaliper.p1 },
        p2: { ...state.activeCaliper.p2 },
        tool: activeTool,
        pitchPins: state.pitchPins,
      });
      const offset = Math.max(18, state.sourceHeight * 0.05);
      state.activeCaliper.p1 = clampSourcePoint({
        x: state.activeCaliper.p1.x,
        y: state.activeCaliper.p1.y + offset,
      });
      state.activeCaliper.p2 = clampSourcePoint({
        x: state.activeCaliper.p2.x,
        y: state.activeCaliper.p2.y + offset,
      });
      updateCaliperUI();
      showToast(`Pinned measurement M${state.pinnedCalipers.length}`);
    });

    dom.centerCaliperBtn.addEventListener('click', () => centerPinsInView('caliper'));

    dom.clearCaliperBtn.addEventListener('click', () => {
      state.pinnedCalipers = [];
      centerPinsInView('caliper');
      showToast('Cleared caliper measurements');
    });

    dom.pinnedMeasurementsWrap.addEventListener('click', (evt) => {
      const btn = evt.target.closest('.pinned-del-btn');
      if (!btn) return;
      const idx = parseInt(btn.dataset.idx, 10);
      if (!Number.isNaN(idx)) {
        state.pinnedCalipers.splice(idx, 1);
        updateCaliperUI();
      }
    });

    // Calibration Actions
    document.querySelectorAll('#calibratePanel .chip-btn[data-mm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        dom.calMmInput.value = btn.dataset.mm;
      });
    });

    dom.resetCalPinsBtn.addEventListener('click', () => centerPinsInView('cal'));

    dom.saveCalBtn.addEventListener('click', () => {
      const knownMm = parseFloat(dom.calMmInput.value);
      const distPx = Math.hypot(
        state.calPins.b.x - state.calPins.a.x,
        state.calPins.b.y - state.calPins.a.y
      );
      if (!Number.isFinite(knownMm) || knownMm <= 0) {
        showToast('Enter a valid positive distance in mm');
        return;
      }
      if (distPx < 4) {
        showToast('Separate pins A and B across the ruler first');
        return;
      }

      const pxPerMm = distPx / knownMm;
      const key = activeResProfileKey();
      state.calProfiles[key] = {
        pxPerMm,
        refPx: distPx,
        refMm: knownMm,
        updatedAt: new Date().toISOString(),
      };
      saveCalibrationStorage();
      updateCalibrationUI();
      updateCaliperUI();
      showToast(`Saved ${key}: ${pxPerMm.toFixed(2)} px/mm`);
    });

    dom.clearCalBtn.addEventListener('click', () => {
      const key = activeResProfileKey();
      delete state.calProfiles[key];
      saveCalibrationStorage();
      updateCalibrationUI();
      updateCaliperUI();
      showToast(`Cleared calibration for ${key}`);
    });

    // Golden-Board Compare Controls
    if (dom.compareSnapRefBtn) dom.compareSnapRefBtn.addEventListener('click', captureCompareRefFromLive);
    if (dom.compareLoadFileBtn && dom.compareFileInput) {
      dom.compareLoadFileBtn.addEventListener('click', () => dom.compareFileInput.click());
      dom.compareFileInput.addEventListener('change', () => {
        const file = dom.compareFileInput.files && dom.compareFileInput.files[0];
        if (file) {
          loadCompareRefFromBlobOrImage(file, file.name.slice(0, 22));
        }
        dom.compareFileInput.value = '';
      });
    }
    if (dom.compareFromLogBtn) dom.compareFromLogBtn.addEventListener('click', openAiLogModal);
    if (dom.compareClearBtn) dom.compareClearBtn.addEventListener('click', clearCompareRef);
    if (dom.compareModeSplitBtn) dom.compareModeSplitBtn.addEventListener('click', () => setCompareMode('split'));
    if (dom.compareModeBlendBtn) dom.compareModeBlendBtn.addEventListener('click', () => setCompareMode('blend'));
    if (dom.compareModeBlinkBtn) dom.compareModeBlinkBtn.addEventListener('click', () => setCompareMode('blink'));
    if (dom.compareOpacitySlider) {
      dom.compareOpacitySlider.addEventListener('input', () => {
        const pct = parseInt(dom.compareOpacitySlider.value, 10) || 50;
        state.compare.opacity = Math.max(0, Math.min(1, pct / 100));
        if (dom.compareOpacityVal) dom.compareOpacityVal.textContent = `${pct}%`;
      });
    }
    const nudgeStep = Math.max(4, Math.round((state.sourceWidth || 1280) * 0.005));
    if (dom.nudgeUpBtn) dom.nudgeUpBtn.addEventListener('click', () => { state.compare.offsetY -= nudgeStep; });
    if (dom.nudgeDownBtn) dom.nudgeDownBtn.addEventListener('click', () => { state.compare.offsetY += nudgeStep; });
    if (dom.nudgeLeftBtn) dom.nudgeLeftBtn.addEventListener('click', () => { state.compare.offsetX -= nudgeStep; });
    if (dom.nudgeRightBtn) dom.nudgeRightBtn.addEventListener('click', () => { state.compare.offsetX += nudgeStep; });
    if (dom.nudgeResetBtn) {
      dom.nudgeResetBtn.addEventListener('click', () => {
        state.compare.offsetX = 0;
        state.compare.offsetY = 0;
        state.compare.scale = 1.0;
        updateCompareUI();
        showToast('Reference alignment centered');
      });
    }
    if (dom.nudgeScaleOutBtn) {
      dom.nudgeScaleOutBtn.addEventListener('click', () => {
        state.compare.scale = Math.max(0.5, Number((state.compare.scale - 0.02).toFixed(2)));
        updateCompareUI();
      });
    }
    if (dom.nudgeScaleInBtn) {
      dom.nudgeScaleInBtn.addEventListener('click', () => {
        state.compare.scale = Math.min(2.0, Number((state.compare.scale + 0.02).toFixed(2)));
        updateCompareUI();
      });
    }

    // Orientation Controls
    if (dom.rotCwBtn) dom.rotCwBtn.addEventListener('click', rotateClockwise90);
    if (dom.rot180Btn) {
      dom.rot180Btn.addEventListener('click', () => setOrientation({ rotation: (state.rotation + 180) % 360 }));
    }
    if (dom.flipHBtn) {
      dom.flipHBtn.addEventListener('click', () => setOrientation({ flipH: !state.flipH }));
    }
    if (dom.flipVBtn) {
      dom.flipVBtn.addEventListener('click', () => setOrientation({ flipV: !state.flipV }));
    }
    if (dom.orientResetBtn) {
      dom.orientResetBtn.addEventListener('click', () => setOrientation({ rotation: 0, flipH: false, flipV: false }));
    }

    // Image Tuning (Anti-Glare / Contrast / Brightness)
    if (dom.antiGlareSlider) {
      dom.antiGlareSlider.addEventListener('input', () => {
        state.antiGlare = parseInt(dom.antiGlareSlider.value, 10) || 0;
        updateTuningUI();
        savePrefs();
      });
    }
    if (dom.contrastSlider) {
      dom.contrastSlider.addEventListener('input', () => {
        state.contrast = parseFloat(dom.contrastSlider.value) || 1.0;
        updateTuningUI();
        savePrefs();
      });
    }
    if (dom.brightnessSlider) {
      dom.brightnessSlider.addEventListener('input', () => {
        state.brightness = parseInt(dom.brightnessSlider.value, 10) || 0;
        updateTuningUI();
        savePrefs();
      });
    }
    if (dom.tuneResetBtn) {
      dom.tuneResetBtn.addEventListener('click', () => {
        state.antiGlare = 0;
        state.contrast = 1.0;
        state.brightness = 0;
        updateTuningUI();
        savePrefs();
        showToast('Image tuning reset');
      });
    }

    // Digital Zoom
    dom.zoomSlider.addEventListener('input', () => {
      setZoomAnchored(parseFloat(dom.zoomSlider.value));
    });

    dom.zoomOutBtn.addEventListener('click', () => setZoomAnchored(state.zoom - 0.5));
    dom.zoomInBtn.addEventListener('click', () => setZoomAnchored(state.zoom + 0.5));
    if (dom.stageZoomOutBtn) dom.stageZoomOutBtn.addEventListener('click', () => setZoomAnchored(state.zoom - 0.5));
    if (dom.stageZoomInBtn) dom.stageZoomInBtn.addEventListener('click', () => setZoomAnchored(state.zoom + 0.5));

    document.querySelectorAll('.zoom-presets .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => setZoomAnchored(parseFloat(btn.dataset.zoom)));
    });

    // Overlays
    dom.crosshairToggle.addEventListener('click', () => {
      state.showCrosshair = !state.showCrosshair;
      dom.crosshairToggle.classList.toggle('active', state.showCrosshair);
      dom.crosshairToggle.setAttribute('aria-pressed', String(state.showCrosshair));
      savePrefs();
    });

    dom.gridToggle.addEventListener('click', () => {
      state.showGrid = !state.showGrid;
      dom.gridToggle.classList.toggle('active', state.showGrid);
      dom.gridToggle.setAttribute('aria-pressed', String(state.showGrid));
      savePrefs();
      if (state.showGrid && !getPxPerMm()) {
        showToast('mm Grid showing pixels until calibrated');
      }
    });

    if (dom.focusMeterToggle) {
      dom.focusMeterToggle.addEventListener('click', () => {
        state.showFocusMeter = !state.showFocusMeter;
        dom.focusMeterToggle.classList.toggle('active', state.showFocusMeter);
        dom.focusMeterToggle.setAttribute('aria-pressed', String(state.showFocusMeter));
        updateFocusMeterUI();
        savePrefs();
      });
    }

    // Filters
    dom.filterNormalBtn.addEventListener('click', () => setFilter('normal'));
    dom.filterGrayBtn.addEventListener('click', () => setFilter('grayscale'));
    dom.filterEdgeBtn.addEventListener('click', () => setFilter('edge'));
    if (dom.filterPeakBtn) dom.filterPeakBtn.addEventListener('click', () => setFilter('peaking'));

    dom.edgeGainSlider.addEventListener('input', () => {
      state.edgeGain = parseFloat(dom.edgeGainSlider.value);
      dom.edgeGainVal.textContent = `${state.edgeGain.toFixed(1)}×`;
      savePrefs();
    });

    // Burn-in, Capture PNG & Video Clip Recording
    dom.burnInToggle.addEventListener('change', () => {
      state.burnIn = dom.burnInToggle.checked;
      savePrefs();
    });

    dom.captureBtn.addEventListener('click', captureSnapshotPng);
    if (dom.stageCaptureBtn) dom.stageCaptureBtn.addEventListener('click', captureSnapshotPng);
    if (dom.stageRecBtn) dom.stageRecBtn.addEventListener('click', toggleClipRecording);

    // USB Hot-plug / Unplug detection
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', async () => {
        const devices = await refreshDeviceList();
        if (state.demoMode) return;
        if (state.status === 'reconnecting' || state.status === 'error') {
          if (state.autoReconnect && devices.length > 0) {
            showToast('USB video device detected — reconnecting…');
            connectCamera({ silentError: true });
          }
        }
      });
    }

    // EE AI Brain Offline Decoder & Teach Brain Modal
    function updateBrainStatsChip() {
      if (!window.MicroScopeBrain || !dom.brainStatsChip) return;
      const st = window.MicroScopeBrain.getStats();
      dom.brainStatsChip.textContent = st.loaded
        ? `${st.icCount} ICs · ${st.eia96Count} EIA-96 · ${st.mistakeCount} MEM`
        : 'OFFLINE READY';
    }

    function runOfflineBrainLookup() {
      if (!window.MicroScopeBrain) return;
      const q = (dom.brainLookupInput.value || '').trim();
      if (!q) {
        dom.brainLookupResult.classList.add('hidden');
        return;
      }
      const res = window.MicroScopeBrain.lookupOffline(q);
      const blocks = [];
      res.smd.forEach((s) => {
        blocks.push(
          `<div><span class="brain-hit-title mono">SMD ${escapeHtml(s.code)}</span> → <strong>${escapeHtml(s.formatted)}</strong></div>`
        );
      });
      res.ics.forEach((ic) => {
        blocks.push(
          `<div><span class="brain-hit-title mono">${escapeHtml(ic.part)}</span> (${escapeHtml(ic.package)} · ${escapeHtml(ic.voltage_rating)})<div class="brain-hit-sub">${escapeHtml(ic.category)} — ${escapeHtml(ic.pinout_summary)}</div><div class="brain-hit-sub">Failures: ${escapeHtml(ic.known_failure_modes)}</div></div>`
        );
      });
      res.designators.forEach((d) => {
        blocks.push(
          `<div><span class="brain-hit-title mono">${escapeHtml(d.designator)}</span> · ${escapeHtml(d.component)}<div class="brain-hit-sub">${escapeHtml(d.notes)}</div></div>`
        );
      });
      res.packages.forEach((p) => {
        blocks.push(
          `<div><span class="brain-hit-title mono">${escapeHtml(p.package)}</span> (${escapeHtml(p.length_mm)}×${escapeHtml(p.width_mm)} mm)<div class="brain-hit-sub">${escapeHtml(p.visual_cues)}</div></div>`
        );
      });
      if (!blocks.length) {
        blocks.push('<div class="brain-hit-sub">No local KB match. Try an SMD code (472, 69B, 4R7), IC (TJA1050, AMS1117, TP4056, TPS51225), or package (0402, QFN).</div>');
      }
      dom.brainLookupResult.innerHTML = blocks.join('');
      dom.brainLookupResult.classList.remove('hidden');
    }

    function openTeachBrainModal() {
      dom.teachOcrInput.value = (dom.brainLookupInput.value || state.aiConfig.boardTag || '').trim();
      dom.teachWrongInput.value = '';
      dom.teachTruthInput.value = '';
      dom.teachBrainModal.classList.remove('hidden');
    }

    function closeTeachBrainModal() {
      dom.teachBrainModal.classList.add('hidden');
    }

    dom.brainLookupBtn.addEventListener('click', runOfflineBrainLookup);
    dom.brainLookupInput.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter') {
        evt.preventDefault();
        runOfflineBrainLookup();
      }
    });
    dom.teachBrainBtn.addEventListener('click', openTeachBrainModal);
    dom.closeTeachBrainBtn.addEventListener('click', closeTeachBrainModal);
    dom.teachBrainModal.addEventListener('click', (evt) => {
      if (evt.target === dom.teachBrainModal) closeTeachBrainModal();
    });
    dom.exportMistakesBtn.addEventListener('click', () => {
      if (window.MicroScopeBrain) {
        window.MicroScopeBrain.exportMistakesMemoryJson();
        showToast('Exported mistakes_memory.json');
      }
    });
    dom.saveTeachBrainBtn.addEventListener('click', () => {
      const ocrText = dom.teachOcrInput.value.trim();
      const wrongGuess = dom.teachWrongInput.value.trim();
      const verifiedTruth = dom.teachTruthInput.value.trim();
      if (!wrongGuess || !verifiedTruth) {
        showToast('Enter both the AI mistake and verified bench truth');
        return;
      }
      const saved = window.MicroScopeBrain.addMistakeCorrection({
        ocrText,
        wrongGuess,
        verifiedTruth,
        boardTag: state.aiConfig.boardTag || '',
      });
      updateBrainStatsChip();
      closeTeachBrainModal();
      showToast(`Saved guardrail ${saved.id} to EE Brain memory`);
    });

    window.addEventListener('beforeunload', () => {
      stopCopilot();
      stopClipRecording();
      clearCompareBlink();
    });

    // Keyboard & USB Foot-Pedal shortcuts for benchtop workflows
    window.addEventListener('keydown', (evt) => {
      if (evt.key === 'Escape') {
        closeCameraModal();
        closeAiSettingsModal();
        closeAiLogModal();
        closeTeachBrainModal();
        return;
      }
      if (evt.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(evt.target.tagName)) return;
      if (evt.code === 'Space') {
        evt.preventDefault();
        dom.freezeBtn.click();
      } else if (evt.key === 's' || evt.key === 'S') {
        captureSnapshotPng();
      } else if (evt.key === 'r' || evt.key === 'R') {
        rotateClockwise90();
      } else if (evt.key === 'v' || evt.key === 'V') {
        triggerCopilotQuickCheck();
      } else if (evt.key === 'g' || evt.key === 'G') {
        dom.gridToggle.click();
      } else if (evt.key === 'c' || evt.key === 'C') {
        dom.crosshairToggle.click();
      } else if (evt.key === '0') {
        resetView();
      } else if (evt.key === '1') {
        setMode('bench');
      } else if (evt.key === '2') {
        setMode('measure');
      } else if (evt.key === '3') {
        setMode('compare');
      } else if (evt.key === '4') {
        setMode('inspect');
      } else if (evt.key === '5') {
        setMode('studio');
      }
    });

    if (window.MicroScopeBrain) {
      window.MicroScopeBrain.initBrain().then(updateBrainStatsChip);
    }
  }

  // =========================================================================
  // Service Worker Registration & Bootstrap
  // =========================================================================
  function registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .catch(() => {
          // Silent fallback if served in an environment without SW support
        });
    }
  }

  async function init() {
    loadStorage();
    state.aiConfig = window.MicroScopeAI ? window.MicroScopeAI.loadConfig() : {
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
    };

    // Hydrate saved preferences into DOM
    updateCameraSourceUI();
    updateTorchUI();
    dom.res1920Btn.classList.toggle('active', state.resolutionKey === '1920x1080');
    dom.res1280Btn.classList.toggle('active', state.resolutionKey === '1280x720');
    dom.res640Btn.classList.toggle('active', state.resolutionKey === '640x480');
    dom.autoReconnectBtn.classList.toggle('active', state.autoReconnect);
    dom.autoReconnectBtn.setAttribute('aria-pressed', String(state.autoReconnect));
    dom.crosshairToggle.classList.toggle('active', state.showCrosshair);
    dom.crosshairToggle.setAttribute('aria-pressed', String(state.showCrosshair));
    dom.gridToggle.classList.toggle('active', state.showGrid);
    dom.gridToggle.setAttribute('aria-pressed', String(state.showGrid));
    if (dom.focusMeterToggle) {
      dom.focusMeterToggle.classList.toggle('active', state.showFocusMeter);
      dom.focusMeterToggle.setAttribute('aria-pressed', String(state.showFocusMeter));
    }
    dom.edgeGainSlider.value = String(state.edgeGain);
    dom.edgeGainVal.textContent = `${state.edgeGain.toFixed(1)}×`;
    dom.burnInToggle.checked = state.burnIn;

    // Hydrate AI Lab preferences
    dom.boardTagInput.value = state.aiConfig.boardTag || '';
    state.boardTagIsAuto = !String(state.aiConfig.boardTag || '').trim();
    dom.stagePreBtn.classList.toggle('active', state.aiConfig.stageTag !== 'POST-REWORK');
    dom.stagePostBtn.classList.toggle('active', state.aiConfig.stageTag === 'POST-REWORK');
    updateBoardProfileUI();
    dom.aiBoxesToggle.classList.toggle('active', state.aiConfig.showAiBoxes);
    dom.aiBoxesToggle.setAttribute('aria-pressed', String(state.aiConfig.showAiBoxes));
    dom.aiTtsToggle.classList.toggle('active', Boolean(state.aiConfig.ttsEnabled));
    dom.aiTtsToggle.textContent = state.aiConfig.ttsEnabled ? 'TTS ON' : 'TTS OFF';
    if (window.MicroScopeVoice && !window.MicroScopeVoice.isRecognitionSupported()) {
      dom.aiMicBtn.title = 'Voice recognition unavailable in this browser';
    }
    updateCopilotUI();

    setFilter(state.filter);
    updateOrientationUI();
    updateTuningUI();
    updateFocusMeterUI();
    updateCompareUI();

    const res = RESOLUTIONS[state.resolutionKey] || RESOLUTIONS['1280x720'];
    updateRawDimensions(res.width, res.height);

    window.MicroScopeBridge = {
      getAiConfig: () => state.aiConfig,
      setAiModel: (modelId) => {
        if (!state.aiConfig) return;
        state.aiConfig.modelId = String(modelId || 'gemini-4-hydrogen');
        saveAiConfig();
      },
      getAiContext,
      openAiSettings: () => openAiSettingsModal(),
      openTeachBrain: () => {
        if (dom.teachBrainBtn) dom.teachBrainBtn.click();
      },
      captureScopeFrame: async ({ cropped = false } = {}) => {
        if (!cropped) return buildCleanAiJpegBlob();
        const c = buildSnapshotCanvas({ burnIn: false });
        return c ? canvasToBlobAsync(c, 'image/jpeg', 0.88) : null;
      },
      applyBoardOverlays: (overlays, modelUsed, title) => {
        const cleanList = Array.isArray(overlays) ? overlays : [];
        state.aiResult = {
          mode: 'studio_map',
          overallVerdict: 'INFO',
          modelUsed: modelUsed || state.aiConfig?.modelId || 'gemini-4-hydrogen',
          boardSummary: title || 'EE Studio Component Map',
          detections: cleanList,
          repairSteps: [],
        };
        state.aiSelectedId = cleanList[0]?.id || null;
        if (state.aiConfig) {
          state.aiConfig.showAiBoxes = true;
          if (dom.aiBoxesToggle) {
            dom.aiBoxesToggle.classList.add('active');
            dom.aiBoxesToggle.setAttribute('aria-pressed', 'true');
          }
          saveAiConfig();
        }
        renderAiFindings();
      },
      highlightOverlay: (detId) => {
        state.aiSelectedId = detId;
        renderAiFindings();
      },
      measureOverlay: (det) => {
        snapCaliperToDetection(det);
      },
      sendBlobToCompare: (blob, label) => {
        if (!blob) return;
        loadCompareRefFromBlobOrImage(blob, label || 'Chat Ref');
        setMode('compare');
      },
      setMode,
      showToast,
      syncCanvas: () => syncCanvasSize(),
    };

    bindEvents();
    syncCanvasSize();
    updateViewFitUI();
    updateZoomUI();
    updateAiStatusPill();
    setMeasureTool(state.measureTool);
    setInspectTab(state.inspectTab);
    setMode('bench');

    registerServiceWorker();

    // Start render loop immediately
    requestAnimationFrame(renderLoop);

    if (window.MicroScopeStudio?.init) {
      try {
        await window.MicroScopeStudio.init();
      } catch {
        // Non-fatal if IndexedDB storage fails during Studio bootstrap
      }
    }
    try {
      await refreshInspectionStore();
    } catch {
      // Non-fatal if IndexedDB storage fails
    }

    // Probe connected USB UVC devices
    const devices = await refreshDeviceList();
    if (devices.length > 0 && devices.some((d) => UVC_LABEL_RE.test(d.label || ''))) {
      await connectCamera({ silentError: true });
    } else {
      setStatus('standby', 'STANDBY');
    }
    window.MicroScopeStudio?.refreshTelemetry?.();
  }

  init();
})();
