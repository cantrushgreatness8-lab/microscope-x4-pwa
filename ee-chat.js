/* ==========================================================================
   MicroScope X4 — EE Studio 5th-Tab Multimodal Mentor & Study Deck
   Zero-dependency, offline-tolerant Chat + Study Flashcards + Field Guide ($0)
   ========================================================================== */

(() => {
  'use strict';

  const STARTER_MISSIONS = {
    diagnose: [
      {
        label: 'Scan & Diagnose Scope',
        captureScope: true,
        prompt: 'Inspect this live microscope view: identify all visible ICs/components, check for faults or cracked solder joints, and give me safe diode-mode/resistance bench checks.',
      },
      {
        label: 'Trace Shorted Rail',
        captureScope: false,
        prompt: 'Walk me through isolating a low-resistance short on a buck power rail step by step without overheating delicate parts.',
      },
      {
        label: 'Decode Markings',
        captureScope: true,
        prompt: 'Read every SMD resistor, diode, and IC marking you can clearly see here, decode their values, and list which ones look uncertain or glare-hidden.',
      },
    ],
    study: [
      {
        label: 'Explain This Circuit',
        captureScope: true,
        prompt: 'Teach me what every circuit block in this microscope frame does, why those parts are placed together, and create a Study Card for my deck.',
      },
      {
        label: 'How Buck Converters Work',
        captureScope: false,
        prompt: 'Teach me how a synchronous buck converter (VIN, high/low FET, bootstrap cap, inductor, FB divider) works and how to probe it safely.',
      },
      {
        label: 'ECU / ABS Protection',
        captureScope: false,
        prompt: 'Explain TVS diodes, CAN transceivers, and why heavy connector solder joints crack from thermal/vibration cycling in ABS/ECU modules.',
      },
    ],
    improve: [
      {
        label: 'Grade My Solder Work',
        captureScope: true,
        prompt: 'Grade my solder joints in this frame against IPC-A-610 workmanship standards using a scorecard table and tell me exact temp/flux/tip fixes.',
      },
      {
        label: 'Flux & Cleanliness Audit',
        captureScope: true,
        prompt: 'Check this rework zone for bridging risks, solder balls, cold fillets, lifted pads, and trapped corrosive flux.',
      },
      {
        label: 'Hot-Air Safety Check',
        captureScope: true,
        prompt: 'Before I apply hot air here, point out heat-sensitive parts nearby and recommend nozzle size, airflow, temp, and Kapton masking.',
      },
    ],
    schematic: [
      {
        label: 'Check Datasheet vs Board',
        captureScope: true,
        prompt: 'Cross-check my attached datasheet/schematic PDF against the visible board view: verify pin 1 orientation, support caps, and resistor values.',
      },
      {
        label: 'Extract Pinout Table',
        captureScope: false,
        prompt: 'From the attached datasheet or schematic, build a concise pinout table with pin numbers, functions, and expected bench diode/voltage checks.',
      },
      {
        label: 'Verify BOM Values',
        captureScope: false,
        prompt: 'Compare the attached BOM/CSV component list against standard design rules and flag any polarity or missing-part traps.',
      },
    ],
  };

  const ui = {
    subView: 'chat',
    studioMode: 'diagnose',
    threads: [],
    currentThread: null,
    studyCards: [],
    deckFilter: 'all',
    deckSearch: '',
    draftAttachments: [],
    pinnedAttachments: [],
    sending: false,
    micActive: false,
    expanded: false,
    threadsOpen: false,
    cardFormOpen: false,
  };

  let dom = null;
  let initialized = false;

  function q(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function bridge() {
    return window.MicroScopeBridge || null;
  }

  function toast(msg) {
    const b = bridge();
    if (b && typeof b.showToast === 'function') {
      b.showToast(msg);
    }
  }

  function formatInlineMd(escapedText) {
    let s = escapedText;
    // Inline code first via placeholders so bold/italic won't mangle backtick contents
    const codeSlots = [];
    s = s.replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = codeSlots.length;
      codeSlots.push(`<code class="md-code-inline">${code}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    s = s.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeSlots[Number(idx)] || '');
    return s;
  }

  function renderTableHtml(lines) {
    if (lines.length < 2) return null;
    const parseRow = (line) => {
      let trimmed = line.trim();
      if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
      if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
      return trimmed.split('|').map((c) => c.trim());
    };
    const sepLine = lines[1].trim();
    if (!/^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(sepLine)) return null;

    const headers = parseRow(lines[0]);
    const bodyRows = lines.slice(2).map(parseRow);
    const thHtml = headers.map((h) => `<th>${formatInlineMd(escapeHtml(h))}</th>`).join('');
    const rowsHtml = bodyRows
      .map(
        (cols) =>
          `<tr>${headers.map((_, idx) => `<td>${formatInlineMd(escapeHtml(cols[idx] || ''))}</td>`).join('')}</tr>`
      )
      .join('');
    return `<div class="md-table-wrap"><table class="md-table"><thead><tr>${thHtml}</tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
  }

  function renderProseBlock(rawBlock) {
    const lines = rawBlock.split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      if (/^[-*_]{3,}$/.test(trimmed)) {
        out.push('<hr class="md-hr" />');
        i++;
        continue;
      }

      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = Math.min(4, headingMatch[1].length);
        out.push(`<h${level + 1} class="md-h md-h${level}">${formatInlineMd(escapeHtml(headingMatch[2]))}</h${level + 1}>`);
        i++;
        continue;
      }

      // Markdown pipe table detection
      if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+(?:\|[\s:-]+)+\|?\s*$/.test(lines[i + 1])) {
        const tableLines = [lines[i], lines[i + 1]];
        i += 2;
        while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
          tableLines.push(lines[i]);
          i++;
        }
        const tableHtml = renderTableHtml(tableLines);
        if (tableHtml) {
          out.push(tableHtml);
          continue;
        }
      }

      // Blockquote / Safety / Tip callout
      if (trimmed.startsWith('>')) {
        const quoteLines = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        const joined = quoteLines.join(' ').trim();
        const isSafety = /^(?:SAFETY|WARNING|CAUTION|DANGER)\b[:\s-]*/i.test(joined);
        const isTip = /^(?:TIP|BENCH TIP|PRO TIP|NOTE)\b[:\s-]*/i.test(joined);
        if (isSafety) {
          out.push(`<div class="md-callout md-callout-safety">${formatInlineMd(escapeHtml(joined))}</div>`);
        } else if (isTip) {
          out.push(`<div class="md-callout md-callout-tip">${formatInlineMd(escapeHtml(joined))}</div>`);
        } else {
          out.push(`<blockquote class="md-quote">${quoteLines.map((l) => formatInlineMd(escapeHtml(l))).join('<br />')}</blockquote>`);
        }
        continue;
      }

      // Unordered list
      if (/^[-*+]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
          i++;
        }
        out.push(`<ul class="md-list">${items.map((it) => `<li>${formatInlineMd(escapeHtml(it))}</li>`).join('')}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
          i++;
        }
        out.push(`<ol class="md-list md-list-ol">${items.map((it) => `<li>${formatInlineMd(escapeHtml(it))}</li>`).join('')}</ol>`);
        continue;
      }

      // Paragraph accumulation
      const paraLines = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^(?:#{1,4}\s+|[-*_]{3,}$|>|[-*+]\s+|\d+\.\s+)/.test(lines[i].trim()) &&
        !(lines[i].trim().includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+(?:\|[\s:-]+)+\|?\s*$/.test(lines[i + 1]))
      ) {
        paraLines.push(lines[i].trim());
        i++;
      }
      if (paraLines.length) {
        out.push(`<p class="md-p">${paraLines.map((l) => formatInlineMd(escapeHtml(l))).join('<br />')}</p>`);
      }
    }

    return out.join('');
  }

  function renderSafeMarkdown(mdText) {
    const normalized = String(mdText || '').replace(/\r\n/g, '\n').trim();
    if (!normalized) return '';

    const segments = [];
    const fenceRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
    let lastIdx = 0;
    let match;

    while ((match = fenceRe.exec(normalized)) !== null) {
      if (match.index > lastIdx) {
        segments.push({ type: 'prose', content: normalized.slice(lastIdx, match.index) });
      }
      segments.push({ type: 'code', lang: match[1] || 'diagram', content: match[2].replace(/\n$/, '') });
      lastIdx = fenceRe.lastIndex;
    }
    if (lastIdx < normalized.length) {
      segments.push({ type: 'prose', content: normalized.slice(lastIdx) });
    }

    return segments
      .map((seg) => {
        if (seg.type === 'code') {
          const langLabel = escapeHtml(seg.lang.toUpperCase());
          const escapedCode = escapeHtml(seg.content);
          return `<div class="md-code-wrap"><div class="md-code-head"><span class="mono">${langLabel}</span><button type="button" class="btn-tiny md-copy-btn">Copy</button></div><pre class="md-pre"><code>${escapedCode}</code></pre></div>`;
        }
        return renderProseBlock(seg.content);
      })
      .join('');
  }

  function createEmptyThread() {
    const ctx = bridge()?.getAiContext?.() || {};
    const tag = String(ctx.boardTag || '').trim();
    const now = new Date().toISOString();
    return {
      id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: tag ? `${tag} Bench Session` : 'New Board Session',
      boardTag: tag,
      createdAt: now,
      updatedAt: now,
      totalTokens: 0,
      totalCostUsd: 0,
      messages: [],
    };
  }

  function createThumbDataUrl(blob, maxDim = 360) {
    return new Promise((resolve) => {
      if (!blob || !String(blob.type || '').startsWith('image/')) {
        resolve('');
        return;
      }
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.78));
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve('');
      };
      img.src = url;
    });
  }

  async function downscaleLargeImage(blob, maxDim = 1600) {
    if (!blob || !String(blob.type || '').startsWith('image/') || blob.size < 1800000) {
      return blob;
    }
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const maxSide = Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
        if (maxSide <= maxDim) {
          URL.revokeObjectURL(url);
          resolve(blob);
          return;
        }
        const scale = maxDim / maxSide;
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * scale));
        c.height = Math.max(1, Math.round(img.naturalHeight * scale));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob((out) => resolve(out || blob), 'image/jpeg', 0.86);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(blob);
      };
      img.src = url;
    });
  }

  async function ingestFileOrBlob(fileOrBlob, { sourceLabel = '', name = '', pinned = false } = {}) {
    const fileName = name || fileOrBlob.name || `capture-${Date.now()}.jpg`;
    const mime = fileOrBlob.type || '';
    const lower = fileName.toLowerCase();

    let kind = 'text';
    if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(lower)) {
      kind = 'image';
    } else if (mime === 'application/pdf' || lower.endsWith('.pdf')) {
      kind = 'pdf';
    }

    if (kind === 'pdf' && fileOrBlob.size > 15 * 1024 * 1024) {
      toast(`${fileName} exceeds 15 MB PDF limit`);
      return null;
    }

    const att = {
      id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind,
      name: fileName,
      sourceLabel: sourceLabel || (kind === 'pdf' ? 'PDF Doc' : kind === 'image' ? 'Board Photo' : 'Text / BOM'),
      mimeType: mime || (kind === 'pdf' ? 'application/pdf' : kind === 'image' ? 'image/jpeg' : 'text/plain'),
      size: fileOrBlob.size || 0,
      blob: null,
      thumbDataUrl: '',
      textContent: '',
      pinned: Boolean(pinned),
    };

    if (kind === 'image') {
      const processed = await downscaleLargeImage(fileOrBlob);
      att.blob = processed;
      att.mimeType = processed.type || att.mimeType;
      att.size = processed.size || att.size;
      att.thumbDataUrl = await createThumbDataUrl(processed);
    } else if (kind === 'pdf') {
      att.blob = fileOrBlob;
    } else {
      att.textContent = await fileOrBlob.text();
    }

    return att;
  }

  async function addFilesToDraft(fileList, sourceLabel = '') {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    let added = 0;
    for (const file of files) {
      const att = await ingestFileOrBlob(file, { sourceLabel });
      if (att) {
        ui.draftAttachments.push(att);
        added++;
      }
    }
    renderDraftAttachments();
    if (added > 0) {
      toast(`Attached ${added} file${added > 1 ? 's' : ''}`);
    }
  }

  async function attachScopeFrame({ cropped = false } = {}) {
    const b = bridge();
    if (!b || typeof b.captureScopeFrame !== 'function') return false;
    const blob = await b.captureScopeFrame({ cropped });
    if (!blob) {
      toast('Connect a camera or enable Demo Slide to attach a scope frame');
      return false;
    }
    const label = cropped ? 'Scope Crop View' : 'Live Scope Frame';
    const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
    const att = await ingestFileOrBlob(blob, {
      sourceLabel: label,
      name: `${cropped ? 'scope-crop' : 'scope-full'}-${stamp}.jpg`,
    });
    if (att) {
      ui.draftAttachments.push(att);
      renderDraftAttachments();
      toast(`Attached ${label}`);
      return true;
    }
    return false;
  }

  function renderTelemetryBar() {
    if (!dom) return;
    const ctx = bridge()?.getAiContext?.() || {};
    const cfg = bridge()?.getAiConfig?.() || window.MicroScopeAI?.loadConfig?.() || {};
    const hasKey = Boolean(cfg.apiKey && cfg.apiKey.trim());

    if (dom.studioNoKeyBanner) {
      dom.studioNoKeyBanner.classList.toggle('hidden', hasKey);
    }

    if (dom.studioTelemetryChip) {
      const parts = [
        ctx.boardTag ? ctx.boardTag : (ctx.boardProfile || 'auto').toUpperCase(),
        ctx.pxPerMm ? `${Number(ctx.pxPerMm).toFixed(1)} px/mm` : 'UNCAL',
        `${Number(ctx.zoom || 1).toFixed(1)}×`,
      ];
      if (ctx.calipers && ctx.calipers.length) {
        parts.push(ctx.calipers[0]);
      }
      dom.studioTelemetryChip.textContent = parts.join(' · ');
    }

    if (dom.studioCostChip && ui.currentThread) {
      const cost = Number(ui.currentThread.totalCostUsd || 0);
      const tok = Number(ui.currentThread.totalTokens || 0);
      dom.studioCostChip.textContent = `$${cost.toFixed(4)} · ${tok.toLocaleString()} tok`;
    }
  }

  function syncModelSelector() {
    if (!dom?.studioModelSelect || !window.MicroScopeAI) return;
    const cfg = bridge()?.getAiConfig?.() || window.MicroScopeAI.loadConfig();
    const models = [...window.MicroScopeAI.DEFAULT_MODELS];
    (cfg.customModels || []).forEach((m) => {
      const id = typeof m === 'string' ? m.trim() : String(m?.id || '').trim();
      if (!id) return;
      const label = typeof m === 'string' ? `${id} (Custom)` : String(m?.label || id);
      if (!models.some((x) => x.id === id)) {
        models.push({ id, label });
      }
    });
    if (cfg.modelId && !models.some((x) => x.id === cfg.modelId)) {
      models.push({ id: cfg.modelId, label: cfg.modelId });
    }
    dom.studioModelSelect.innerHTML = models
      .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`)
      .join('');
    dom.studioModelSelect.value = models.some((m) => m.id === cfg.modelId) ? cfg.modelId : 'gemini-4-hydrogen';
  }

  function setStudioMode(mode) {
    if (!['diagnose', 'study', 'improve', 'schematic'].includes(mode)) {
      mode = 'diagnose';
    }
    ui.studioMode = mode;
    [
      [dom.studioModeDiagnoseBtn, 'diagnose'],
      [dom.studioModeStudyBtn, 'study'],
      [dom.studioModeImproveBtn, 'improve'],
      [dom.studioModeSchematicBtn, 'schematic'],
    ].forEach(([btn, key]) => {
      if (!btn) return;
      const active = key === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const placeholders = {
      diagnose: 'Ask what is wrong on this board, attach scope/phone photos, or ask for probe checks...',
      study: 'Ask how a part/circuit works, attach a board view, and build your Study Deck...',
      improve: 'Attach your solder work or rework zone to get an IPC-A-610 grade & exact fixes...',
      schematic: 'Attach a PDF datasheet, schematic, or BOM/CSV to cross-check against the live board...',
    };
    if (dom.studioInput) {
      dom.studioInput.placeholder = placeholders[mode];
    }
    if (ui.currentThread && ui.currentThread.messages.length === 0) {
      renderMessages();
    }
  }

  function setSubView(view) {
    ui.subView = view === 'deck' ? 'deck' : 'chat';
    if (dom.studioSubChatBtn) dom.studioSubChatBtn.classList.toggle('active', ui.subView === 'chat');
    if (dom.studioSubDeckBtn) dom.studioSubDeckBtn.classList.toggle('active', ui.subView === 'deck');
    if (dom.studioChatView) dom.studioChatView.classList.toggle('hidden', ui.subView !== 'chat');
    if (dom.studioDeckView) dom.studioDeckView.classList.toggle('hidden', ui.subView !== 'deck');
    if (ui.subView === 'deck') {
      renderStudyDeck();
    }
  }

  function renderPinnedBar() {
    if (!dom?.studioPinnedBar || !dom?.studioPinnedChips) return;
    if (ui.pinnedAttachments.length === 0) {
      dom.studioPinnedBar.classList.add('hidden');
      dom.studioPinnedChips.innerHTML = '';
      return;
    }
    dom.studioPinnedBar.classList.remove('hidden');
    dom.studioPinnedChips.innerHTML = '';
    ui.pinnedAttachments.forEach((att) => {
      const chip = document.createElement('span');
      chip.className = 'studio-pin-chip mono';
      chip.innerHTML = `<span title="${escapeHtml(att.name)}">📌 ${escapeHtml(att.name)}</span><button type="button" class="pin-x" title="Unpin from context">×</button>`;
      chip.querySelector('.pin-x').addEventListener('click', () => {
        ui.pinnedAttachments = ui.pinnedAttachments.filter((p) => p.id !== att.id);
        att.pinned = false;
        renderPinnedBar();
        renderDraftAttachments();
      });
      dom.studioPinnedChips.appendChild(chip);
    });
  }

  function renderDraftAttachments() {
    if (!dom?.studioDraftAttachments) return;
    if (ui.draftAttachments.length === 0) {
      dom.studioDraftAttachments.classList.add('hidden');
      dom.studioDraftAttachments.innerHTML = '';
      return;
    }
    dom.studioDraftAttachments.classList.remove('hidden');
    dom.studioDraftAttachments.innerHTML = '';

    ui.draftAttachments.forEach((att) => {
      const chip = document.createElement('div');
      chip.className = 'studio-draft-chip';
      const iconOrThumb = att.thumbDataUrl
        ? `<img class="draft-thumb" src="${att.thumbDataUrl}" alt="${escapeHtml(att.name)}" />`
        : `<span class="draft-badge mono">${att.kind === 'pdf' ? 'PDF' : 'TXT'}</span>`;
      const isPinned = ui.pinnedAttachments.some((p) => p.id === att.id);
      chip.innerHTML = `
        ${iconOrThumb}
        <div class="draft-meta">
          <span class="draft-name">${escapeHtml(att.name)}</span>
          <span class="draft-sub mono">${escapeHtml(att.sourceLabel)}</span>
        </div>
        <button type="button" class="btn-tiny draft-pin-btn${isPinned ? ' active' : ''}" title="Pin across follow-ups">${isPinned ? 'Pinned' : 'Pin'}</button>
        <button type="button" class="btn-tiny draft-rm-btn" title="Remove">×</button>
      `;
      chip.querySelector('.draft-pin-btn').addEventListener('click', () => {
        const exists = ui.pinnedAttachments.some((p) => p.id === att.id);
        if (exists) {
          ui.pinnedAttachments = ui.pinnedAttachments.filter((p) => p.id !== att.id);
          att.pinned = false;
        } else {
          if (ui.pinnedAttachments.length >= 4) {
            ui.pinnedAttachments.shift();
          }
          att.pinned = true;
          ui.pinnedAttachments.push(att);
        }
        renderPinnedBar();
        renderDraftAttachments();
      });
      chip.querySelector('.draft-rm-btn').addEventListener('click', () => {
        ui.draftAttachments = ui.draftAttachments.filter((d) => d.id !== att.id);
        renderDraftAttachments();
      });
      dom.studioDraftAttachments.appendChild(chip);
    });
  }

  function pinAttachmentToContext(att) {
    if (!att) return;
    if (ui.pinnedAttachments.some((p) => p.id === att.id)) {
      ui.pinnedAttachments = ui.pinnedAttachments.filter((p) => p.id !== att.id);
      toast(`Unpinned ${att.name}`);
    } else {
      if (!att.blob && !att.textContent && att.thumbDataUrl) {
        toast('Original image blob no longer in memory; re-attach from board or file');
        return;
      }
      if (ui.pinnedAttachments.length >= 4) ui.pinnedAttachments.shift();
      ui.pinnedAttachments.push({ ...att, pinned: true });
      toast(`Pinned ${att.name} across follow-ups`);
    }
    renderPinnedBar();
  }

  async function saveCardFromMessage(msg) {
    if (!window.MicroScopeStore?.saveStudyCard) return;
    const sc = msg.studyCard;
    const ctx = bridge()?.getAiContext?.() || {};
    const firstImg = (ui.currentThread?.messages || [])
      .slice()
      .reverse()
      .flatMap((m) => m.attachments || [])
      .find((a) => a.kind === 'image');

    const title = sc?.title || `${String(msg.mode || 'EE').toUpperCase()}: Bench Note`;
    const summary = sc?.summary || String(msg.text || '').split('\n').slice(0, 4).join(' ').slice(0, 320);
    const saved = await window.MicroScopeStore.saveStudyCard({
      title,
      category: sc?.category || (msg.mode === 'improve' ? 'IPC Workmanship' : 'Circuit Study'),
      summary,
      testTip: sc?.testTip || 'Verify rails unpowered (resistance/diode mode) before applying bench power.',
      status: 'new',
      thumbDataUrl: firstImg?.thumbDataUrl || '',
      boardTag: ctx.boardTag || ui.currentThread?.boardTag || '',
    });
    await refreshStudyCards();
    toast(`Saved Study Card: ${saved.title}`);
  }

  function renderMessages() {
    if (!dom?.studioMessages || !ui.currentThread) return;
    const msgs = ui.currentThread.messages || [];
    dom.studioMessages.innerHTML = '';

    if (msgs.length === 0) {
      const missions = STARTER_MISSIONS[ui.studioMode] || STARTER_MISSIONS.diagnose;
      const welcome = document.createElement('div');
      welcome.className = 'studio-welcome';
      welcome.innerHTML = `
        <div class="welcome-head">
          <span class="welcome-badge mono">EE STUDIO MENTOR</span>
          <span class="welcome-model mono">${escapeHtml(dom.studioModelSelect?.value || 'gemini-4-hydrogen')}</span>
        </div>
        <h4>Senior Electrical Engineer on Your Bench</h4>
        <p>Send live microscope frames, phone board photos, PDF datasheets/schematics, or BOM files. Ask how a circuit works, get IPC-A-610 rework grades, map parts directly onto the video canvas, or save concepts to your Study Deck.</p>
        <div class="studio-starter-chips"></div>
      `;
      const chipsWrap = welcome.querySelector('.studio-starter-chips');
      missions.forEach((m) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'studio-starter-chip';
        btn.textContent = m.label;
        btn.addEventListener('click', async () => {
          if (m.captureScope && ui.draftAttachments.length === 0) {
            await attachScopeFrame({ cropped: false });
          }
          if (dom.studioInput) {
            dom.studioInput.value = m.prompt;
            dom.studioInput.focus();
          }
          sendCurrentDraft();
        });
        chipsWrap.appendChild(btn);
      });
      dom.studioMessages.appendChild(welcome);
      renderTelemetryBar();
      return;
    }

    msgs.forEach((msg, idx) => {
      const isUser = msg.role === 'user';
      const isLastAi = !isUser && idx === msgs.length - 1;
      const bubble = document.createElement('article');
      bubble.className = `studio-msg ${isUser ? 'studio-msg-user' : 'studio-msg-ai'}`;

      const timeStr = msg.createdAt ? String(msg.createdAt).slice(11, 16) : '';
      const headMeta = isUser
        ? `${String(msg.mode || 'diagnose').toUpperCase()} · ${timeStr}`
        : `${String(msg.mode || 'diagnose').toUpperCase()} · ${msg.modelUsed || 'gemini'} · $${Number(msg.cost?.costUsd || 0).toFixed(4)}`;

      let attHtml = '';
      if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
        const itemsHtml = msg.attachments
          .map((a, aIdx) => {
            const imgSrc = a.thumbDataUrl || '';
            if (a.kind === 'image' && imgSrc) {
              return `
                <div class="msg-att-card" data-att-idx="${aIdx}">
                  <img src="${imgSrc}" alt="${escapeHtml(a.name)}" class="msg-att-img" />
                  <div class="msg-att-foot">
                    <span class="mono">${escapeHtml(a.sourceLabel || a.name)}</span>
                    <div class="msg-att-btns">
                      <button type="button" class="btn-tiny msg-att-pin" title="Pin image across follow-ups">Pin</button>
                      <button type="button" class="btn-tiny msg-att-cmp" title="Open in Golden Compare">Compare</button>
                    </div>
                  </div>
                </div>
              `;
            }
            return `
              <div class="msg-file-pill" data-att-idx="${aIdx}">
                <span class="mono">${a.kind === 'pdf' ? 'PDF' : 'FILE'} · ${escapeHtml(a.name)}</span>
                <button type="button" class="btn-tiny msg-att-pin">Pin</button>
              </div>
            `;
          })
          .join('');
        attHtml = `<div class="msg-att-strip">${itemsHtml}</div>`;
      }

      const bodyHtml = isUser
        ? `<div class="msg-user-text">${escapeHtml(msg.text || '').replace(/\n/g, '<br />')}</div>`
        : `<div class="msg-md-body">${renderSafeMarkdown(msg.text || '')}</div>`;

      bubble.innerHTML = `
        <div class="msg-head">
          <span class="msg-role mono">${isUser ? 'YOU' : 'EE MENTOR'}</span>
          <span class="msg-meta mono">${escapeHtml(headMeta)}</span>
        </div>
        ${attHtml}
        ${bodyHtml}
      `;

      // Bind attachment pin & compare actions
      bubble.querySelectorAll('[data-att-idx]').forEach((el) => {
        const attIdx = Number(el.dataset.attIdx);
        const att = msg.attachments?.[attIdx];
        if (!att) return;
        const pinBtn = el.querySelector('.msg-att-pin');
        if (pinBtn) pinBtn.addEventListener('click', () => pinAttachmentToContext(att));
        const cmpBtn = el.querySelector('.msg-att-cmp');
        if (cmpBtn) {
          cmpBtn.addEventListener('click', () => {
            if (att.blob) {
              bridge()?.sendBlobToCompare?.(att.blob, att.name);
            } else if (att.thumbDataUrl) {
              fetch(att.thumbDataUrl).then((r) => r.blob()).then((b) => bridge()?.sendBlobToCompare?.(b, att.name));
            }
          });
        }
      });

      // Bind code-block copy buttons
      bubble.querySelectorAll('.md-copy-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const code = btn.closest('.md-code-wrap')?.querySelector('code')?.textContent || '';
          navigator.clipboard?.writeText(code).then(() => toast('Copied diagram / snippet'));
        });
      });

      // AI interactive toolbar: Map on Board, Speak, Study Card, Teach Brain + Overlay Pills + Follow-ups
      if (!isUser) {
        const overlays = Array.isArray(msg.overlays) ? msg.overlays : [];
        if (overlays.length > 0) {
          const ovWrap = document.createElement('div');
          ovWrap.className = 'studio-overlay-pills';
          overlays.forEach((ov) => {
            const item = document.createElement('div');
            item.className = 'studio-ov-pill';
            item.innerHTML = `
              <button type="button" class="ov-focus-btn sev-${escapeHtml(ov.severity || 'info')}" title="${escapeHtml(ov.detail || ov.label)}">
                <span class="mono">${escapeHtml(ov.id)}</span> ${escapeHtml(ov.label)}
              </button>
              <button type="button" class="btn-tiny ov-meas-btn" title="Snap caliper to this part">Measure</button>
            `;
            item.querySelector('.ov-focus-btn').addEventListener('click', () => {
              bridge()?.applyBoardOverlays?.(overlays, msg.modelUsed, ui.currentThread?.title || 'EE Studio');
              bridge()?.highlightOverlay?.(ov.id);
            });
            item.querySelector('.ov-meas-btn').addEventListener('click', () => {
              bridge()?.applyBoardOverlays?.(overlays, msg.modelUsed, ui.currentThread?.title || 'EE Studio');
              bridge()?.measureOverlay?.(ov);
            });
            ovWrap.appendChild(item);
          });
          bubble.appendChild(ovWrap);
        }

        const actions = document.createElement('div');
        actions.className = 'msg-actions';

        if (overlays.length > 0) {
          const mapBtn = document.createElement('button');
          mapBtn.type = 'button';
          mapBtn.className = 'btn btn-cyan btn-xs';
          mapBtn.textContent = `Map on Board (${overlays.length})`;
          mapBtn.addEventListener('click', () => {
            bridge()?.applyBoardOverlays?.(overlays, msg.modelUsed, ui.currentThread?.title || 'EE Studio');
            toast(`Mapped ${overlays.length} boxes onto Microscope canvas`);
          });
          actions.appendChild(mapBtn);
        }

        const speakBtn = document.createElement('button');
        speakBtn.type = 'button';
        speakBtn.className = 'btn btn-ghost btn-xs';
        speakBtn.textContent = 'Speak';
        speakBtn.addEventListener('click', () => {
          if (!window.MicroScopeVoice?.isTtsSupported()) {
            toast('Text-to-speech unavailable in this browser');
            return;
          }
          window.MicroScopeVoice.primeTts();
          window.MicroScopeVoice.speak(String(msg.text || '').replace(/```[\s\S]*?```/g, 'Diagram omitted.').slice(0, 750));
        });
        actions.appendChild(speakBtn);

        const cardBtn = document.createElement('button');
        cardBtn.type = 'button';
        cardBtn.className = `btn ${msg.studyCard ? 'btn-amber' : 'btn-ghost'} btn-xs`;
        cardBtn.textContent = msg.studyCard ? '+ Study Card' : '+ Save Note';
        cardBtn.addEventListener('click', () => saveCardFromMessage(msg));
        actions.appendChild(cardBtn);

        const teachBtn = document.createElement('button');
        teachBtn.type = 'button';
        teachBtn.className = 'btn btn-ghost btn-xs';
        teachBtn.textContent = '+ Teach Brain';
        teachBtn.addEventListener('click', () => bridge()?.openTeachBrain?.());
        actions.appendChild(teachBtn);

        bubble.appendChild(actions);

        if (isLastAi && Array.isArray(msg.followUps) && msg.followUps.length > 0) {
          const fuWrap = document.createElement('div');
          fuWrap.className = 'studio-followup-bar';
          msg.followUps.forEach((qText) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'studio-followup-chip';
            chip.textContent = qText;
            chip.addEventListener('click', () => {
              if (ui.sending) return;
              if (dom.studioInput) dom.studioInput.value = qText;
              sendCurrentDraft();
            });
            fuWrap.appendChild(chip);
          });
          bubble.appendChild(fuWrap);
        }
      }

      dom.studioMessages.appendChild(bubble);
    });

    if (ui.sending) {
      const pending = document.createElement('div');
      pending.className = 'studio-msg studio-msg-ai studio-msg-thinking';
      pending.innerHTML = '<div class="msg-head"><span class="msg-role mono">EE MENTOR</span><span class="msg-meta mono">ANALYZING...</span></div><div class="thinking-dots">Inspecting attachments, board profile &amp; EE Brain rules...</div>';
      dom.studioMessages.appendChild(pending);
    }

    dom.studioMessages.scrollTop = dom.studioMessages.scrollHeight;
    renderTelemetryBar();
  }

  async function persistCurrentThread() {
    if (!ui.currentThread || !window.MicroScopeStore?.saveChatThread) return;
    // Generate clean title from first user message if generic
    if (ui.currentThread.messages.length > 0 && /^New Board Session/i.test(ui.currentThread.title)) {
      const firstUser = ui.currentThread.messages.find((m) => m.role === 'user');
      if (firstUser?.text) {
        ui.currentThread.title = firstUser.text.slice(0, 42).trim() + (firstUser.text.length > 42 ? '...' : '');
      }
    }
    try {
      const saved = await window.MicroScopeStore.saveChatThread(ui.currentThread);
      ui.currentThread = saved;
      await refreshThreadsList();
    } catch {
      // Non-fatal if IndexedDB is blocked or unavailable in private browsing
    }
  }

  async function refreshThreadsList() {
    if (!window.MicroScopeStore?.listChatThreads) return;
    try {
      ui.threads = await window.MicroScopeStore.listChatThreads();
    } catch {
      ui.threads = [];
    }
    if (!dom?.studioThreadsList) return;
    dom.studioThreadsList.innerHTML = '';

    if (ui.threads.length === 0) {
      dom.studioThreadsList.innerHTML = '<p class="tool-instruction">No saved board chats yet. Send a message to save automatically.</p>';
      return;
    }

    ui.threads.forEach((t) => {
      const active = ui.currentThread?.id === t.id;
      const row = document.createElement('div');
      row.className = `thread-row${active ? ' active' : ''}`;
      row.innerHTML = `
        <button type="button" class="thread-open-btn">
          <span class="thread-title">${escapeHtml(t.title || 'Board Chat')}</span>
          <span class="thread-sub mono">${(t.messages || []).length} msgs · $${Number(t.totalCostUsd || 0).toFixed(4)}</span>
        </button>
        <button type="button" class="btn-tiny thread-del-btn" title="Delete chat">×</button>
      `;
      row.querySelector('.thread-open-btn').addEventListener('click', () => {
        ui.currentThread = t;
        ui.pinnedAttachments = [];
        renderPinnedBar();
        renderMessages();
        toggleThreadsDrawer(false);
      });
      row.querySelector('.thread-del-btn').addEventListener('click', async () => {
        await window.MicroScopeStore.deleteChatThread(t.id);
        if (ui.currentThread?.id === t.id) {
          ui.currentThread = createEmptyThread();
          renderMessages();
        }
        await refreshThreadsList();
      });
      dom.studioThreadsList.appendChild(row);
    });
  }

  function toggleThreadsDrawer(forceState) {
    ui.threadsOpen = typeof forceState === 'boolean' ? forceState : !ui.threadsOpen;
    if (dom?.studioThreadsDrawer) {
      dom.studioThreadsDrawer.classList.toggle('hidden', !ui.threadsOpen);
    }
    if (dom?.studioThreadsBtn) {
      dom.studioThreadsBtn.classList.toggle('active', ui.threadsOpen);
    }
    if (ui.threadsOpen) refreshThreadsList();
  }

  async function sendCurrentDraft() {
    if (ui.sending) return;
    const cfg = bridge()?.getAiConfig?.() || window.MicroScopeAI?.loadConfig?.();
    if (!cfg || !cfg.apiKey || !cfg.apiKey.trim()) {
      toast('Add your Google AI Studio API key first');
      bridge()?.openAiSettings?.();
      return;
    }

    const text = String(dom.studioInput?.value || '').trim();
    const attachments = [...ui.draftAttachments];
    if (!text && attachments.length === 0 && ui.pinnedAttachments.length === 0) {
      toast('Type a question or attach a scope frame, photo, or PDF');
      return;
    }

    if (!ui.currentThread) {
      ui.currentThread = createEmptyThread();
    }

    const userMsg = {
      id: `msg-${Date.now()}-u`,
      role: 'user',
      mode: ui.studioMode,
      text: text || `[Sent ${attachments.map((a) => a.name).join(', ')} in ${ui.studioMode.toUpperCase()} mode]`,
      attachments: attachments.map((a) => ({
        id: a.id,
        kind: a.kind,
        name: a.name,
        sourceLabel: a.sourceLabel,
        mimeType: a.mimeType,
        size: a.size,
        blob: a.blob || null,
        thumbDataUrl: a.thumbDataUrl || '',
        textContent: a.textContent || '',
      })),
      createdAt: new Date().toISOString(),
    };

    const historySnapshot = [...ui.currentThread.messages];
    ui.currentThread.messages.push(userMsg);
    ui.draftAttachments = [];
    if (dom.studioInput) dom.studioInput.value = '';
    renderDraftAttachments();

    ui.sending = true;
    if (dom.studioSendBtn) {
      dom.studioSendBtn.disabled = true;
      dom.studioSendBtn.textContent = 'Thinking...';
    }
    renderMessages();

    try {
      const modelId = dom.studioModelSelect?.value || cfg.modelId || 'gemini-4-hydrogen';
      const context = bridge()?.getAiContext?.() || {};
      const res = await window.MicroScopeAI.sendEeStudioMessage({
        apiKey: cfg.apiKey,
        modelId,
        mode: ui.studioMode,
        message: text,
        attachments,
        pinnedAttachments: ui.pinnedAttachments,
        history: historySnapshot,
        context,
      });

      const aiMsg = {
        id: `msg-${Date.now()}-a`,
        role: 'model',
        mode: ui.studioMode,
        modelUsed: res.modelUsed,
        text: res.text,
        followUps: res.followUps || [],
        studyCard: res.studyCard || null,
        overlays: res.overlays || [],
        cost: res.cost || { inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 },
        createdAt: new Date().toISOString(),
      };

      ui.currentThread.messages.push(aiMsg);
      ui.currentThread.totalTokens = Number(ui.currentThread.totalTokens || 0) + Number(aiMsg.cost.totalTokens || 0);
      ui.currentThread.totalCostUsd = Number(ui.currentThread.totalCostUsd || 0) + Number(aiMsg.cost.costUsd || 0);
      if (context.boardTag && !ui.currentThread.boardTag) {
        ui.currentThread.boardTag = context.boardTag;
      }

      await persistCurrentThread();

      if (aiMsg.overlays.length > 0) {
        bridge()?.applyBoardOverlays?.(aiMsg.overlays, aiMsg.modelUsed, ui.currentThread.title);
      }
    } catch (err) {
      const errMsg = {
        id: `msg-${Date.now()}-err`,
        role: 'model',
        mode: ui.studioMode,
        modelUsed: 'error',
        text: `> SAFETY: Request failed — ${err.message || 'Unknown Gemini error'}\n\nVerify your Google AI Studio API key, selected model access, or internet connection.`,
        followUps: [],
        overlays: [],
        createdAt: new Date().toISOString(),
      };
      ui.currentThread.messages.push(errMsg);
    } finally {
      ui.sending = false;
      if (dom.studioSendBtn) {
        dom.studioSendBtn.disabled = false;
        dom.studioSendBtn.textContent = 'Send';
      }
      renderMessages();
    }
  }

  // =========================================================================
  // Interactive Study Deck & Offline $0 Field Guide
  // =========================================================================
  async function refreshStudyCards() {
    if (!window.MicroScopeStore?.listStudyCards) {
      ui.studyCards = [];
      return;
    }
    try {
      ui.studyCards = await window.MicroScopeStore.listStudyCards();
    } catch {
      ui.studyCards = [];
    }
    updateDeckStats();
    if (ui.subView === 'deck') {
      renderStudyDeck();
    }
  }

  function updateDeckStats() {
    const total = ui.studyCards.length;
    const mastered = ui.studyCards.filter((c) => c.status === 'mastered').length;
    if (dom?.studioDeckCountChip) {
      dom.studioDeckCountChip.textContent = String(total);
    }
    if (dom?.studioRankLabel) {
      let rank = 'Bench Rookie';
      if (mastered >= 15) rank = 'Principal Bench EE';
      else if (mastered >= 8) rank = 'Board Surgeon';
      else if (mastered >= 3) rank = 'SMD Detective';
      else if (total >= 1) rank = 'Trace Apprentice';
      dom.studioRankLabel.textContent = rank;
    }
    if (dom?.studioXpReadout) {
      dom.studioXpReadout.textContent = `${mastered} / ${total} Mastered`;
    }
    if (dom?.studioXpFill) {
      const pct = total > 0 ? Math.round((mastered / total) * 100) : 0;
      dom.studioXpFill.style.width = `${pct}%`;
    }
  }

  function renderOfflineGuide(query) {
    if (!dom?.studioDeckList) return;
    if (!window.MicroScopeBrain) {
      dom.studioDeckList.innerHTML = '<p class="tool-instruction">Offline EE Brain not loaded yet.</p>';
      return;
    }

    const trimmed = String(query || '').trim();
    const effectiveQuery = trimmed || 'TPS51225 TJA1050 AMS1117 472 0402 U Q D L R FB';
    const blocks = [];

    // Direct SMD resistor code calculator when user types a 3-char, 4-char, R-notation or EIA-96 code
    if (trimmed && trimmed.length <= 5) {
      const smdDecoded = window.MicroScopeBrain.decodeSmdResistor(trimmed);
      if (smdDecoded) {
        blocks.push(`
          <div class="deck-guide-card deck-guide-highlight">
            <div class="deck-guide-top"><span class="mono">SMD DECODER HIT · $0 OFFLINE</span><span class="mono">${escapeHtml(smdDecoded.code)}</span></div>
            <div class="deck-guide-title">${escapeHtml(smdDecoded.formatted)}</div>
            <div class="deck-guide-sub">Decoded instantly via local MicroScopeBrain IEC 60062 / EIA-96 rules.</div>
          </div>
        `);
      }
    }

    const res = window.MicroScopeBrain.lookupOffline(effectiveQuery);
    res.smd.forEach((s) => {
      blocks.push(`
        <div class="deck-guide-card">
          <div class="deck-guide-top"><span class="mono">SMD RESISTOR · $0</span><span class="mono">${escapeHtml(s.code)}</span></div>
          <div class="deck-guide-title">${escapeHtml(s.formatted)}</div>
        </div>
      `);
    });
    res.ics.forEach((ic) => {
      blocks.push(`
        <div class="deck-guide-card">
          <div class="deck-guide-top"><span class="mono">IC REFERENCE · ${escapeHtml(ic.package || 'IC')}</span><span class="mono">${escapeHtml(ic.voltage_rating || '')}</span></div>
          <div class="deck-guide-title">${escapeHtml(ic.part)} — ${escapeHtml(ic.category)}</div>
          <div class="deck-guide-sub"><strong>Pinout:</strong> ${escapeHtml(ic.pinout_summary)}</div>
          <div class="deck-guide-tip"><strong>Failure modes:</strong> ${escapeHtml(ic.known_failure_modes)}</div>
        </div>
      `);
    });
    res.designators.forEach((d) => {
      blocks.push(`
        <div class="deck-guide-card">
          <div class="deck-guide-top"><span class="mono">DESIGNATOR</span><span class="mono">${escapeHtml(d.designator)}</span></div>
          <div class="deck-guide-title">${escapeHtml(d.component)}</div>
          <div class="deck-guide-sub">${escapeHtml(d.notes)}</div>
        </div>
      `);
    });
    res.packages.forEach((p) => {
      blocks.push(`
        <div class="deck-guide-card">
          <div class="deck-guide-top"><span class="mono">FOOTPRINT</span><span class="mono">${escapeHtml(p.length_mm)}×${escapeHtml(p.width_mm)} mm</span></div>
          <div class="deck-guide-title">${escapeHtml(p.package)}</div>
          <div class="deck-guide-sub">${escapeHtml(p.visual_cues)}</div>
        </div>
      `);
    });
    res.mistakes.forEach((m) => {
      blocks.push(`
        <div class="deck-guide-card deck-guide-guard">
          <div class="deck-guide-top"><span class="mono">BENCH GUARDRAIL</span><span class="mono">${escapeHtml(m.id)}</span></div>
          <div class="deck-guide-title">Avoid: ${escapeHtml(m.wrong_guess)}</div>
          <div class="deck-guide-sub"><strong>Verified truth:</strong> ${escapeHtml(m.verified_ground_truth)}</div>
        </div>
      `);
    });

    if (!blocks.length) {
      blocks.push('<p class="tool-instruction">No offline Field Guide match yet. Try an SMD code (472, 69B, 4R7), IC (TJA1050, AMS1117, TPS51225), designator (FB, U, Q), or footprint (0402, QFN).</p>');
    }
    dom.studioDeckList.innerHTML = blocks.join('');
  }

  function renderStudyDeck() {
    if (!dom?.studioDeckList) return;
    [
      [dom.deckFilterAllBtn, 'all'],
      [dom.deckFilterNewBtn, 'new'],
      [dom.deckFilterLearningBtn, 'learning'],
      [dom.deckFilterMasteredBtn, 'mastered'],
      [dom.deckFilterGuideBtn, 'guide'],
    ].forEach(([btn, key]) => {
      if (!btn) return;
      btn.classList.toggle('active', ui.deckFilter === key);
    });

    updateDeckStats();

    if (ui.deckFilter === 'guide') {
      renderOfflineGuide(ui.deckSearch);
      return;
    }

    const qText = ui.deckSearch.trim().toLowerCase();
    const filtered = ui.studyCards.filter((c) => {
      if (ui.deckFilter !== 'all' && c.status !== ui.deckFilter) return false;
      if (!qText) return true;
      return (
        String(c.title).toLowerCase().includes(qText) ||
        String(c.category).toLowerCase().includes(qText) ||
        String(c.summary).toLowerCase().includes(qText) ||
        String(c.testTip).toLowerCase().includes(qText)
      );
    });

    dom.studioDeckList.innerHTML = '';
    if (filtered.length === 0) {
      dom.studioDeckList.innerHTML = ui.studyCards.length === 0
        ? '<div class="tool-instruction">Your Study Deck is empty. Chat in <strong>Study</strong> mode and tap <strong>+ Study Card</strong>, or tap <strong>+ Card</strong> above to add one manually. Check <strong>Field Guide ($0)</strong> for instant offline references!</div>'
        : '<div class="tool-instruction">No Study Cards match your current filter/search.</div>';
      return;
    }

    filtered.forEach((card) => {
      const el = document.createElement('div');
      el.className = `study-card study-status-${escapeHtml(card.status || 'new')}`;
      el.innerHTML = `
        <div class="study-card-head">
          <div>
            <span class="study-cat mono">${escapeHtml(card.category || 'Bench EE')}</span>
            <h5 class="study-card-title">${escapeHtml(card.title)}</h5>
          </div>
          <span class="study-status-badge mono">${escapeHtml(String(card.status || 'new').toUpperCase())}</span>
        </div>
        ${card.thumbDataUrl ? `<img class="study-thumb" src="${card.thumbDataUrl}" alt="${escapeHtml(card.title)}" />` : ''}
        <p class="study-summary">${escapeHtml(card.summary)}</p>
        ${card.testTip ? `<div class="study-tip"><strong>Bench Test:</strong> ${escapeHtml(card.testTip)}</div>` : ''}
        <div class="study-card-actions">
          <div class="study-stage-btns">
            <button type="button" class="btn-tiny${card.status === 'new' ? ' active' : ''}" data-status="new">New</button>
            <button type="button" class="btn-tiny${card.status === 'learning' ? ' active' : ''}" data-status="learning">Learning</button>
            <button type="button" class="btn-tiny${card.status === 'mastered' ? ' active' : ''}" data-status="mastered">Mastered</button>
          </div>
          <div class="study-right-btns">
            <button type="button" class="btn-tiny study-ask-btn">Ask AI More</button>
            <button type="button" class="btn-tiny study-del-btn">×</button>
          </div>
        </div>
      `;

      el.querySelectorAll('[data-status]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          card.status = btn.dataset.status;
          await window.MicroScopeStore.saveStudyCard(card);
          await refreshStudyCards();
        });
      });

      el.querySelector('.study-ask-btn').addEventListener('click', () => {
        setSubView('chat');
        setStudioMode('study');
        if (dom.studioInput) {
          dom.studioInput.value = `Quiz me and go deeper on "${card.title}" (${card.category}): give me a practical real-board failure example and test values.`;
          dom.studioInput.focus();
        }
      });

      el.querySelector('.study-del-btn').addEventListener('click', async () => {
        await window.MicroScopeStore.deleteStudyCard(card.id);
        await refreshStudyCards();
      });

      dom.studioDeckList.appendChild(el);
    });
  }

  function bindStudioEvents() {
    dom.studioSubChatBtn?.addEventListener('click', () => setSubView('chat'));
    dom.studioSubDeckBtn?.addEventListener('click', () => setSubView('deck'));

    dom.studioSettingsBtn?.addEventListener('click', () => bridge()?.openAiSettings?.());
    dom.studioThreadsBtn?.addEventListener('click', () => toggleThreadsDrawer());
    dom.studioThreadsCloseBtn?.addEventListener('click', () => toggleThreadsDrawer(false));

    dom.studioNewChatBtn?.addEventListener('click', () => {
      ui.currentThread = createEmptyThread();
      ui.pinnedAttachments = [];
      ui.draftAttachments = [];
      renderPinnedBar();
      renderDraftAttachments();
      renderMessages();
      setSubView('chat');
      toggleThreadsDrawer(false);
      toast('Started new EE Studio board session');
    });

    dom.studioExportHtmlBtn?.addEventListener('click', async () => {
      try {
        const file = await window.MicroScopeStore.exportChatNotebookHtml(ui.currentThread);
        toast(`Saved printable HTML notebook: ${file}`);
      } catch (err) {
        toast(err.message);
      }
    });

    dom.studioExportMdBtn?.addEventListener('click', () => {
      try {
        const file = window.MicroScopeStore.exportChatNotebookMd(ui.currentThread);
        toast(`Saved Markdown notebook: ${file}`);
      } catch (err) {
        toast(err.message);
      }
    });

    dom.studioExpandBtn?.addEventListener('click', () => {
      ui.expanded = !ui.expanded;
      document.body.classList.toggle('studio-expanded', ui.expanded);
      dom.studioExpandBtn.classList.toggle('active', ui.expanded);
      dom.studioExpandBtn.textContent = ui.expanded ? 'Split' : 'Expand';
      setTimeout(() => bridge()?.syncCanvas?.(), 40);
    });

    dom.studioModeDiagnoseBtn?.addEventListener('click', () => setStudioMode('diagnose'));
    dom.studioModeStudyBtn?.addEventListener('click', () => setStudioMode('study'));
    dom.studioModeImproveBtn?.addEventListener('click', () => setStudioMode('improve'));
    dom.studioModeSchematicBtn?.addEventListener('click', () => setStudioMode('schematic'));

    dom.studioOpenKeyBtn?.addEventListener('click', () => bridge()?.openAiSettings?.());

    dom.studioClearPinnedBtn?.addEventListener('click', () => {
      ui.pinnedAttachments = [];
      renderPinnedBar();
      renderDraftAttachments();
      toast('Cleared pinned reference context');
    });

    dom.studioAddScopeBtn?.addEventListener('click', () => attachScopeFrame({ cropped: false }));
    dom.studioAddCropBtn?.addEventListener('click', () => attachScopeFrame({ cropped: true }));
    dom.studioAddCamBtn?.addEventListener('click', () => dom.studioCamInput?.click());
    dom.studioAddFileBtn?.addEventListener('click', () => dom.studioFileInput?.click());

    dom.studioCamInput?.addEventListener('change', async (evt) => {
      await addFilesToDraft(evt.target.files, 'Bench Camera');
      evt.target.value = '';
    });

    dom.studioFileInput?.addEventListener('change', async (evt) => {
      await addFilesToDraft(evt.target.files, '');
      evt.target.value = '';
    });

    dom.studioModelSelect?.addEventListener('change', () => {
      bridge()?.setAiModel?.(dom.studioModelSelect.value);
      toast(`EE Studio model: ${dom.studioModelSelect.value}`);
    });

    // Drag & drop + clipboard paste directly in Studio
    if (dom.studioChatView) {
      dom.studioChatView.addEventListener('dragover', (evt) => {
        evt.preventDefault();
        dom.studioChatView.classList.add('is-dragover');
      });
      dom.studioChatView.addEventListener('dragleave', (evt) => {
        if (!dom.studioChatView.contains(evt.relatedTarget)) {
          dom.studioChatView.classList.remove('is-dragover');
        }
      });
      dom.studioChatView.addEventListener('drop', async (evt) => {
        evt.preventDefault();
        dom.studioChatView.classList.remove('is-dragover');
        if (evt.dataTransfer?.files?.length) {
          await addFilesToDraft(evt.dataTransfer.files, 'Dropped');
        }
      });
    }

    dom.studioInput?.addEventListener('paste', async (evt) => {
      const items = Array.from(evt.clipboardData?.items || []);
      const fileItems = items
        .filter((it) => it.kind === 'file')
        .map((it) => it.getAsFile())
        .filter(Boolean);
      if (fileItems.length > 0) {
        evt.preventDefault();
        await addFilesToDraft(fileItems, 'Pasted');
      }
    });

    dom.studioInput?.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter' && !evt.shiftKey) {
        evt.preventDefault();
        sendCurrentDraft();
      }
    });

    dom.studioSendBtn?.addEventListener('click', sendCurrentDraft);

    dom.studioMicBtn?.addEventListener('click', () => {
      if (!window.MicroScopeVoice?.isRecognitionSupported()) {
        toast('Voice dictation unavailable in this browser');
        return;
      }
      if (ui.micActive) {
        window.MicroScopeVoice.stopListening();
        ui.micActive = false;
        dom.studioMicBtn.classList.remove('is-recording');
        return;
      }
      ui.micActive = true;
      dom.studioMicBtn.classList.add('is-recording');
      window.MicroScopeVoice.startListening({
        onResult: (transcript) => {
          ui.micActive = false;
          dom.studioMicBtn.classList.remove('is-recording');
          if (dom.studioInput) {
            dom.studioInput.value = [dom.studioInput.value.trim(), transcript].filter(Boolean).join(' ');
            dom.studioInput.focus();
          }
        },
        onError: (msg) => {
          ui.micActive = false;
          dom.studioMicBtn.classList.remove('is-recording');
          toast(msg);
        },
        onEnd: () => {
          ui.micActive = false;
          dom.studioMicBtn.classList.remove('is-recording');
        },
      });
    });

    // Study Deck events
    [
      [dom.deckFilterAllBtn, 'all'],
      [dom.deckFilterNewBtn, 'new'],
      [dom.deckFilterLearningBtn, 'learning'],
      [dom.deckFilterMasteredBtn, 'mastered'],
      [dom.deckFilterGuideBtn, 'guide'],
    ].forEach(([btn, key]) => {
      btn?.addEventListener('click', () => {
        ui.deckFilter = key;
        renderStudyDeck();
      });
    });

    dom.studioDeckSearchInput?.addEventListener('input', () => {
      ui.deckSearch = dom.studioDeckSearchInput.value;
      renderStudyDeck();
    });

    dom.studioNewCardToggleBtn?.addEventListener('click', () => {
      ui.cardFormOpen = !ui.cardFormOpen;
      dom.studioNewCardForm?.classList.toggle('hidden', !ui.cardFormOpen);
    });

    dom.deckCancelManualBtn?.addEventListener('click', () => {
      ui.cardFormOpen = false;
      dom.studioNewCardForm?.classList.add('hidden');
    });

    dom.deckSaveManualBtn?.addEventListener('click', async () => {
      const title = String(dom.deckTitleInput?.value || '').trim();
      const summary = String(dom.deckSummaryInput?.value || '').trim();
      if (!title || !summary) {
        toast('Enter both card title and explanation');
        return;
      }
      const ctx = bridge()?.getAiContext?.() || {};
      await window.MicroScopeStore.saveStudyCard({
        title,
        category: String(dom.deckCatInput?.value || 'Bench EE').trim(),
        summary,
        testTip: String(dom.deckTipInput?.value || '').trim(),
        status: 'new',
        boardTag: ctx.boardTag || '',
      });
      if (dom.deckTitleInput) dom.deckTitleInput.value = '';
      if (dom.deckSummaryInput) dom.deckSummaryInput.value = '';
      if (dom.deckTipInput) dom.deckTipInput.value = '';
      ui.cardFormOpen = false;
      dom.studioNewCardForm?.classList.add('hidden');
      ui.deckFilter = 'all';
      await refreshStudyCards();
      toast(`Added card: ${title}`);
    });
  }

  async function init() {
    if (initialized) return;
    dom = {
      studioPane: q('studioPane'),
      studioSubChatBtn: q('studioSubChatBtn'),
      studioSubDeckBtn: q('studioSubDeckBtn'),
      studioDeckCountChip: q('studioDeckCountChip'),
      studioSettingsBtn: q('studioSettingsBtn'),
      studioThreadsBtn: q('studioThreadsBtn'),
      studioNewChatBtn: q('studioNewChatBtn'),
      studioExportHtmlBtn: q('studioExportHtmlBtn'),
      studioExportMdBtn: q('studioExportMdBtn'),
      studioExpandBtn: q('studioExpandBtn'),
      studioThreadsDrawer: q('studioThreadsDrawer'),
      studioThreadsCloseBtn: q('studioThreadsCloseBtn'),
      studioThreadsList: q('studioThreadsList'),

      studioChatView: q('studioChatView'),
      studioModeDiagnoseBtn: q('studioModeDiagnoseBtn'),
      studioModeStudyBtn: q('studioModeStudyBtn'),
      studioModeImproveBtn: q('studioModeImproveBtn'),
      studioModeSchematicBtn: q('studioModeSchematicBtn'),
      studioTelemetryChip: q('studioTelemetryChip'),
      studioCostChip: q('studioCostChip'),
      studioNoKeyBanner: q('studioNoKeyBanner'),
      studioOpenKeyBtn: q('studioOpenKeyBtn'),
      studioPinnedBar: q('studioPinnedBar'),
      studioPinnedChips: q('studioPinnedChips'),
      studioClearPinnedBtn: q('studioClearPinnedBtn'),
      studioMessages: q('studioMessages'),
      studioDraftAttachments: q('studioDraftAttachments'),
      studioAddScopeBtn: q('studioAddScopeBtn'),
      studioAddCropBtn: q('studioAddCropBtn'),
      studioAddCamBtn: q('studioAddCamBtn'),
      studioAddFileBtn: q('studioAddFileBtn'),
      studioCamInput: q('studioCamInput'),
      studioFileInput: q('studioFileInput'),
      studioModelSelect: q('studioModelSelect'),
      studioInput: q('studioInput'),
      studioMicBtn: q('studioMicBtn'),
      studioSendBtn: q('studioSendBtn'),

      studioDeckView: q('studioDeckView'),
      studioRankLabel: q('studioRankLabel'),
      studioXpReadout: q('studioXpReadout'),
      studioXpFill: q('studioXpFill'),
      deckFilterAllBtn: q('deckFilterAllBtn'),
      deckFilterNewBtn: q('deckFilterNewBtn'),
      deckFilterLearningBtn: q('deckFilterLearningBtn'),
      deckFilterMasteredBtn: q('deckFilterMasteredBtn'),
      deckFilterGuideBtn: q('deckFilterGuideBtn'),
      studioDeckSearchInput: q('studioDeckSearchInput'),
      studioNewCardToggleBtn: q('studioNewCardToggleBtn'),
      studioNewCardForm: q('studioNewCardForm'),
      deckTitleInput: q('deckTitleInput'),
      deckCatInput: q('deckCatInput'),
      deckSummaryInput: q('deckSummaryInput'),
      deckTipInput: q('deckTipInput'),
      deckSaveManualBtn: q('deckSaveManualBtn'),
      deckCancelManualBtn: q('deckCancelManualBtn'),
      studioDeckList: q('studioDeckList'),
    };

    if (!dom.studioPane) return;
    initialized = true;

    bindStudioEvents();
    syncModelSelector();
    setStudioMode('diagnose');
    setSubView('chat');

    ui.currentThread = createEmptyThread();
    renderMessages();
    renderTelemetryBar();

    try {
      await refreshThreadsList();
      if (ui.threads.length > 0) {
        ui.currentThread = ui.threads[0];
        renderMessages();
      }
      await refreshStudyCards();
      renderTelemetryBar();
    } catch {
      // Non-fatal if IndexedDB is blocked or unavailable
    }
  }

  function onActivate() {
    if (!initialized) {
      init();
      return;
    }
    ui.expanded = document.body.classList.contains('studio-expanded');
    if (dom?.studioExpandBtn) {
      dom.studioExpandBtn.classList.toggle('active', ui.expanded);
      dom.studioExpandBtn.textContent = ui.expanded ? 'Split' : 'Expand';
    }
    syncModelSelector();
    renderTelemetryBar();
  }

  window.MicroScopeStudio = {
    init,
    onActivate,
    refreshTelemetry: renderTelemetryBar,
    syncModels: syncModelSelector,
    setStudioMode,
  };
})();
