/* ==========================================================================
   MicroScope X4 — Offline IndexedDB Inspection Queue & QC Report Generator
   Stores PRE-REWORK / POST-REWORK board frames offline and exports
   self-contained HTML (print-to-PDF ready) & Markdown repair reports.
   ========================================================================== */

(() => {
  'use strict';

  const DB_NAME = 'microscope_x4_lab_db';
  const DB_VERSION = 2;
  const STORE_NAME = 'inspections';
  const CHAT_STORE = 'chat_threads';
  const STUDY_STORE = 'study_cards';

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          dbPromise = null;
          reject(new Error('IndexedDB open timed out'));
        }
      }, 3000);

      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('createdAt', 'createdAt', { unique: false });
          store.createIndex('status', 'status', { unique: false });
        }
        if (!db.objectStoreNames.contains(CHAT_STORE)) {
          const chatStore = db.createObjectStore(CHAT_STORE, { keyPath: 'id' });
          chatStore.createIndex('updatedAt', 'updatedAt', { unique: false });
          chatStore.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STUDY_STORE)) {
          const studyStore = db.createObjectStore(STUDY_STORE, { keyPath: 'id' });
          studyStore.createIndex('updatedAt', 'updatedAt', { unique: false });
          studyStore.createIndex('createdAt', 'createdAt', { unique: false });
          studyStore.createIndex('status', 'status', { unique: false });
        }
      };
      req.onblocked = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          dbPromise = null;
          reject(new Error('IndexedDB upgrade blocked by another tab'));
        }
      };
      req.onsuccess = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          const db = req.result;
          db.onversionchange = () => {
            db.close();
            dbPromise = null;
          };
          resolve(db);
        }
      };
      req.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          dbPromise = null;
          reject(req.error || new Error('IndexedDB open failed'));
        }
      };
    });
    return dbPromise;
  }

  async function saveInspection(record) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const item = {
        id: record.id || `insp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: record.createdAt || new Date().toISOString(),
        ...record,
      };
      store.put(item);
      tx.oncomplete = () => resolve(item);
      tx.onerror = () => reject(tx.error || new Error('Failed to save inspection'));
    });
  }

  async function listInspections() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result || []).sort((a, b) =>
          String(b.createdAt).localeCompare(String(a.createdAt))
        );
        resolve(items);
      };
      req.onerror = () => reject(req.error || new Error('Failed to list inspections'));
    });
  }

  async function deleteInspection(id) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete inspection'));
    });
  }

  async function clearAllInspections() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to clear inspections'));
    });
  }

  function blobToDataUrl(blob) {
    if (!blob) return Promise.resolve('');
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ''));
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
  }

  function escHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatStampForFile() {
    const now = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}`;
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function exportHtmlReport(records, reportTitle = 'MicroScope X4 — Board Inspection & Rework Report') {
    const list = records && records.length ? records : await listInspections();
    if (!list.length) {
      throw new Error('No saved or queued inspections to export');
    }

    const enriched = await Promise.all(
      list.map(async (rec) => ({
        ...rec,
        imgDataUrl: await blobToDataUrl(rec.annotatedImageBlob || rec.rawImageBlob),
      }))
    );

    const counts = { PASS: 0, WARN: 0, FAIL: 0, QUEUED: 0 };
    enriched.forEach((r) => {
      const v = r.aiResult?.overallVerdict;
      if (v === 'PASS') counts.PASS++;
      else if (v === 'WARN') counts.WARN++;
      else if (v === 'FAIL') counts.FAIL++;
      else if (r.status === 'queued_offline') counts.QUEUED++;
    });

    const cardsHtml = enriched
      .map((rec, idx) => {
        const verdict = rec.aiResult?.overallVerdict || (rec.status === 'queued_offline' ? 'QUEUED' : 'INFO');
        const detections = rec.aiResult?.detections || [];
        const repairSteps = rec.aiResult?.repairSteps || [];
        const calipers = rec.calipers || [];

        const detRows = detections.length
          ? `<table class="det-table">
              <thead><tr><th>ID</th><th>Severity</th><th>Component / Fault</th><th>Package / Marking</th><th>Bench Check &amp; Detail</th></tr></thead>
              <tbody>
                ${detections
                  .map(
                    (d) => `<tr>
                      <td class="mono">${escHtml(d.id)}</td>
                      <td><span class="sev sev-${escHtml(d.severity)}">${escHtml(String(d.severity).toUpperCase())}</span></td>
                      <td><strong>${escHtml(d.label)}</strong></td>
                      <td class="mono">${escHtml([d.marking, d.packageHint].filter(Boolean).join(' · ') || '—')}</td>
                      <td>${escHtml(d.detail)}${d.benchCheck ? `<br><em class="check">Bench Check: ${escHtml(d.benchCheck)}</em>` : ''}</td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>`
          : `<p class="muted">${rec.status === 'queued_offline' ? 'Queued offline — pending Gemini analysis.' : 'No structured AI detections recorded.'}</p>`;

        const stepsHtml = repairSteps.length
          ? `<div class="steps"><h4>Recommended Bench Actions</h4><ol>${repairSteps.map((s) => `<li>${escHtml(s)}</li>`).join('')}</ol></div>`
          : '';

        const qaHtml =
          rec.qaHistory && rec.qaHistory.length
            ? `<div class="qa"><h4>Bench Q&amp;A Log</h4>${rec.qaHistory
                .map((q) => `<p><strong>${q.role === 'user' ? 'Engineer' : 'Gemini'}:</strong> ${escHtml(q.text)}</p>`)
                .join('')}</div>`
            : '';

        return `<article class="record-card">
          <header class="record-head">
            <div>
              <span class="stage-pill stage-${escHtml(String(rec.stageTag || 'INSPECT').toLowerCase())}">${escHtml(rec.stageTag || 'INSPECT')}</span>
              <span class="board-tag mono">${escHtml(rec.boardTag || `BOARD-${idx + 1}`)}</span>
              <span class="profile-tag">${escHtml(rec.boardProfile || 'ecu_abs')}</span>
            </div>
            <div class="head-right">
              <span class="verdict verdict-${escHtml(verdict.toLowerCase())}">${escHtml(verdict)}</span>
              <span class="ts mono">${escHtml(String(rec.createdAt).replace('T', ' ').slice(0, 19))}</span>
            </div>
          </header>
          <div class="meta-strip mono">
            <span>RES ${escHtml(rec.resolution || '1280×720')}</span>
            <span>ZOOM ${Number(rec.zoom || 1).toFixed(2)}×</span>
            <span>CAL ${rec.pxPerMm ? `${Number(rec.pxPerMm).toFixed(2)} px/mm` : 'UNCAL'}</span>
            <span>FILTER ${escHtml(String(rec.filter || 'normal').toUpperCase())}</span>
            ${rec.aiResult?.modelUsed ? `<span>MODEL ${escHtml(rec.aiResult.modelUsed)}</span>` : ''}
          </div>
          ${rec.imgDataUrl ? `<figure class="snap-wrap"><img src="${rec.imgDataUrl}" alt="Microscope snapshot for ${escHtml(rec.boardTag)}" /></figure>` : ''}
          ${rec.aiResult?.boardSummary ? `<p class="summary">${escHtml(rec.aiResult.boardSummary)}</p>` : ''}
          ${calipers.length ? `<p class="calipers mono"><strong>Calipers:</strong> ${escHtml(calipers.join('  |  '))}</p>` : ''}
          ${detRows}
          ${stepsHtml}
          ${qaHtml}
        </article>`;
      })
      .join('\n');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(reportTitle)}</title>
  <style>
    :root { --bg:#0D0D0D; --card:#151519; --border:#2A2A32; --accent:#FA5804; --text:#F2F2F4; --muted:#9A9AA6; }
    * { box-sizing:border-box; }
    body { margin:0; padding:24px; background:var(--bg); color:var(--text); font-family:system-ui,-apple-system,Roboto,sans-serif; line-height:1.45; }
    .mono { font-family:ui-monospace,'Roboto Mono',Consolas,monospace; font-variant-numeric:tabular-nums; }
    .wrap { max-width:980px; margin:0 auto; }
    .report-header { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-end; gap:12px; padding-bottom:14px; border-bottom:2px solid var(--accent); margin-bottom:20px; }
    h1 { margin:0; font-size:20px; letter-spacing:0.04em; }
    .subtitle { color:var(--muted); font-size:12px; margin-top:4px; }
    .kpi-row { display:flex; gap:10px; flex-wrap:wrap; }
    .kpi { padding:6px 12px; border-radius:6px; background:var(--card); border:1px solid var(--border); font-size:12px; font-weight:700; }
    .record-card { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:16px; margin-bottom:18px; page-break-inside:avoid; }
    .record-head { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px; }
    .stage-pill { display:inline-block; padding:3px 8px; border-radius:4px; font-size:11px; font-weight:700; background:rgba(250,88,4,0.18); color:var(--accent); border:1px solid rgba(250,88,4,0.5); margin-right:6px; }
    .stage-post-rework { background:rgba(34,197,94,0.15); color:#4ADE80; border-color:rgba(34,197,94,0.45); }
    .board-tag { font-size:15px; font-weight:700; margin-right:8px; }
    .profile-tag { font-size:11px; color:var(--muted); text-transform:uppercase; }
    .verdict { padding:3px 9px; border-radius:4px; font-size:11px; font-weight:800; margin-right:8px; }
    .verdict-pass { background:#14532D; color:#BBF7D0; }
    .verdict-warn { background:#78350F; color:#FDE68A; }
    .verdict-fail { background:#7F1D1D; color:#FECACA; }
    .verdict-info, .verdict-queued { background:#1E293B; color:#BAE6FD; }
    .ts { font-size:11.5px; color:var(--muted); }
    .meta-strip { display:flex; flex-wrap:wrap; gap:14px; font-size:11.5px; color:var(--muted); padding:7px 10px; background:#0F0F12; border-radius:6px; margin-bottom:12px; }
    .snap-wrap { margin:0 0 12px; }
    .snap-wrap img { width:100%; height:auto; border-radius:6px; border:1px solid var(--border); display:block; }
    .summary { margin:0 0 10px; font-size:14px; }
    .calipers { font-size:12px; color:#FDBA74; margin:0 0 12px; }
    .det-table { width:100%; border-collapse:collapse; font-size:12.5px; margin-top:8px; }
    .det-table th, .det-table td { text-align:left; padding:7px 8px; border-bottom:1px solid var(--border); vertical-align:top; }
    .det-table th { color:var(--muted); font-size:11px; text-transform:uppercase; letter-spacing:0.06em; }
    .sev { display:inline-block; padding:2px 6px; border-radius:4px; font-size:10.5px; font-weight:700; }
    .sev-fail { background:rgba(239,68,68,0.2); color:#FCA5A5; }
    .sev-warn { background:rgba(245,158,11,0.2); color:#FCD34D; }
    .sev-pass { background:rgba(34,197,94,0.2); color:#86EFAC; }
    .sev-info { background:rgba(56,189,248,0.2); color:#7DD3FC; }
    .check { color:#93C5FD; font-style:normal; font-size:11.5px; }
    .steps, .qa { margin-top:12px; padding-top:10px; border-top:1px solid var(--border); font-size:12.5px; }
    .steps h4, .qa h4 { margin:0 0 6px; font-size:11.5px; text-transform:uppercase; letter-spacing:0.08em; color:var(--accent); }
    .disclaimer { margin-top:24px; padding:12px; border-radius:6px; background:#141418; border:1px solid var(--border); font-size:11.5px; color:var(--muted); }
    @media print {
      body { background:#FFFFFF; color:#111111; padding:10px; }
      .record-card, .kpi, .meta-strip, .disclaimer { background:#FFFFFF; border-color:#CCCCCC; color:#111111; }
      .muted, .ts, .subtitle, .det-table th { color:#444444; }
      .check { color:#1D4ED8; }
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header class="report-header">
      <div>
        <h1>${escHtml(reportTitle)}</h1>
        <div class="subtitle mono">Generated ${escHtml(new Date().toISOString().replace('T', ' ').slice(0, 19))} · ${enriched.length} Frame(s)</div>
      </div>
      <div class="kpi-row mono">
        <span class="kpi">PASS ${counts.PASS}</span>
        <span class="kpi">WARN ${counts.WARN}</span>
        <span class="kpi">FAIL ${counts.FAIL}</span>
        ${counts.QUEUED ? `<span class="kpi">QUEUED ${counts.QUEUED}</span>` : ''}
      </div>
    </header>
    ${cardsHtml}
    <footer class="disclaimer">
      <strong>Safety &amp; Engineering Notice:</strong> AI-assisted detections, decoded markings, and bench-check hints are diagnostic aids generated by Gemini Vision. Always verify pinouts, resistances, voltages, and repair integrity against OEM schematics/datasheets and proper load testing before returning safety-critical automotive ABS/ECU or motherboard hardware to service.
    </footer>
  </div>
</body>
</html>`;

    const filename = `microscope-x4-report-${formatStampForFile()}.html`;
    triggerBlobDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), filename);
    return filename;
  }

  async function exportMarkdownReport(records) {
    const list = records && records.length ? records : await listInspections();
    if (!list.length) {
      throw new Error('No saved or queued inspections to export');
    }

    const lines = [
      '# MicroScope X4 — Board Inspection & Rework Report',
      '',
      `- **Generated:** ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC`,
      `- **Total Frames:** ${list.length}`,
      '',
      '---',
      '',
    ];

    list.forEach((rec, idx) => {
      const verdict = rec.aiResult?.overallVerdict || (rec.status === 'queued_offline' ? 'QUEUED' : 'INFO');
      lines.push(`## ${idx + 1}. [${rec.stageTag || 'INSPECT'}] ${rec.boardTag || `BOARD-${idx + 1}`} — ${verdict}`);
      lines.push(
        `- **Timestamp:** ${String(rec.createdAt).replace('T', ' ').slice(0, 19)} | **Profile:** \`${rec.boardProfile || 'ecu_abs'}\` | **Res:** ${rec.resolution || '1280×720'} | **Zoom:** ${Number(rec.zoom || 1).toFixed(2)}× | **Cal:** ${rec.pxPerMm ? `${Number(rec.pxPerMm).toFixed(2)} px/mm` : 'UNCAL'}`
      );
      if (rec.calipers && rec.calipers.length) {
        lines.push(`- **Calipers:** ${rec.calipers.join(' | ')}`);
      }
      if (rec.aiResult?.boardSummary) {
        lines.push('', rec.aiResult.boardSummary);
      }
      const dets = rec.aiResult?.detections || [];
      if (dets.length) {
        lines.push('', '| ID | Severity | Label | Marking / Package | Detail & Bench Check |', '| --- | --- | --- | --- | --- |');
        dets.forEach((d) => {
          const pkg = [d.marking, d.packageHint].filter(Boolean).join(' · ') || '—';
          const info = `${d.detail}${d.benchCheck ? ` *(Bench: ${d.benchCheck})*` : ''}`.replace(/\|/g, '/');
          lines.push(`| ${d.id} | ${String(d.severity).toUpperCase()} | ${d.label} | ${pkg} | ${info} |`);
        });
      }
      const steps = rec.aiResult?.repairSteps || [];
      if (steps.length) {
        lines.push('', '**Recommended Bench Actions:**');
        steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
      }
      if (rec.qaHistory && rec.qaHistory.length) {
        lines.push('', '**Bench Q&A:**');
        rec.qaHistory.forEach((q) => {
          lines.push(`- **${q.role === 'user' ? 'Engineer' : 'Gemini'}:** ${q.text}`);
        });
      }
      lines.push('', '---', '');
    });

    lines.push(
      '> **Safety Notice:** AI detections and bench-check hints are diagnostic aids. Always verify pinouts and repair integrity against OEM documentation and proper bench load testing before returning ABS/ECU or motherboard assemblies to service.'
    );

    const filename = `microscope-x4-report-${formatStampForFile()}.md`;
    triggerBlobDownload(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }), filename);
    return filename;
  }

  // =========================================================================
  // EE Studio Threads & Study Deck Persistence (v3.1.0)
  // =========================================================================
  async function saveChatThread(thread) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(CHAT_STORE, 'readwrite');
      const store = tx.objectStore(CHAT_STORE);
      const now = new Date().toISOString();
      const item = {
        id: thread.id || `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: thread.title || 'New Board Chat',
        boardTag: thread.boardTag || '',
        createdAt: thread.createdAt || now,
        updatedAt: now,
        totalTokens: Number(thread.totalTokens) || 0,
        totalCostUsd: Number(thread.totalCostUsd) || 0,
        messages: Array.isArray(thread.messages) ? thread.messages : [],
      };
      store.put(item);
      tx.oncomplete = () => resolve(item);
      tx.onerror = () => reject(tx.error || new Error('Failed to save chat thread'));
    });
  }

  async function listChatThreads() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(CHAT_STORE, 'readonly');
      const req = tx.objectStore(CHAT_STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result || []).sort((a, b) =>
          String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt))
        );
        resolve(list);
      };
      req.onerror = () => reject(req.error || new Error('Failed to list chat threads'));
    });
  }

  async function deleteChatThread(id) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(CHAT_STORE, 'readwrite');
      tx.objectStore(CHAT_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete chat thread'));
    });
  }

  async function saveStudyCard(card) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STUDY_STORE, 'readwrite');
      const store = tx.objectStore(STUDY_STORE);
      const now = new Date().toISOString();
      const item = {
        id: card.id || `card-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: card.title || 'Component Study Card',
        category: card.category || 'SMD / Bench',
        summary: card.summary || '',
        testTip: card.testTip || '',
        status: ['new', 'learning', 'mastered'].includes(card.status) ? card.status : 'new',
        thumbDataUrl: card.thumbDataUrl || '',
        sourceBlob: card.sourceBlob || null,
        boardTag: card.boardTag || '',
        createdAt: card.createdAt || now,
        updatedAt: now,
      };
      store.put(item);
      tx.oncomplete = () => resolve(item);
      tx.onerror = () => reject(tx.error || new Error('Failed to save study card'));
    });
  }

  async function listStudyCards() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STUDY_STORE, 'readonly');
      const req = tx.objectStore(STUDY_STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result || []).sort((a, b) =>
          String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt))
        );
        resolve(list);
      };
      req.onerror = () => reject(req.error || new Error('Failed to list study cards'));
    });
  }

  async function deleteStudyCard(id) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STUDY_STORE, 'readwrite');
      tx.objectStore(STUDY_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete study card'));
    });
  }

  async function exportChatNotebookHtml(thread) {
    if (!thread || !Array.isArray(thread.messages) || thread.messages.length === 0) {
      throw new Error('No messages in this board chat to export');
    }

    const msgHtmlBlocks = await Promise.all(
      thread.messages.map(async (m) => {
        const isUser = m.role === 'user';
        const imgs = [];
        const otherFiles = [];
        for (const att of m.attachments || []) {
          if (att.kind === 'image') {
            const url = att.blob ? await blobToDataUrl(att.blob) : (att.thumbDataUrl || '');
            if (url) imgs.push(`<figure class="att-img"><img src="${url}" alt="${escHtml(att.name)}" /><figcaption>${escHtml(att.name)}</figcaption></figure>`);
          } else {
            otherFiles.push(`<span class="att-file">${escHtml(att.name)}</span>`);
          }
        }
        const metaStr = isUser
          ? escHtml(m.mode ? String(m.mode).toUpperCase() : 'ENGINEER')
          : `${escHtml(String(m.mode || 'EE AI').toUpperCase())} · ${escHtml(m.modelUsed || '')} · $${Number(m.cost?.costUsd || 0).toFixed(4)}`;

        return `<article class="turn ${isUser ? 'turn-user' : 'turn-ai'}">
          <div class="turn-head"><span>${isUser ? 'Engineer' : 'EE Studio AI'}</span><span class="mono">${metaStr}</span></div>
          ${imgs.length ? `<div class="att-grid">${imgs.join('')}</div>` : ''}
          ${otherFiles.length ? `<div class="att-files">${otherFiles.join(' ')}</div>` : ''}
          <pre class="msg-pre">${escHtml(m.text || '')}</pre>
        </article>`;
      })
    );

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escHtml(thread.title || 'EE Notebook')}</title>
  <style>
    body { margin:0; padding:24px; background:#0B0C0E; color:#F2F3F5; font-family:system-ui,-apple-system,sans-serif; line-height:1.5; }
    .mono { font-family:ui-monospace,monospace; font-size:11px; color:#9DA3B0; }
    .wrap { max-width:900px; margin:0 auto; }
    header { border-bottom:2px solid #FA5804; padding-bottom:12px; margin-bottom:20px; display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; }
    h1 { margin:0; font-size:20px; }
    .turn { background:#14171D; border:1px solid #222630; border-radius:8px; padding:14px; margin-bottom:14px; page-break-inside:avoid; }
    .turn-user { border-left:3px solid #FA5804; }
    .turn-ai { border-left:3px solid #22D3EE; }
    .turn-head { display:flex; justify-content:space-between; font-weight:700; font-size:12px; margin-bottom:8px; color:#FA5804; }
    .turn-ai .turn-head { color:#22D3EE; }
    .att-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:8px; margin-bottom:10px; }
    .att-img { margin:0; }
    .att-img img { width:100%; border-radius:6px; border:1px solid #323746; }
    .att-img figcaption { font-size:11px; color:#9DA3B0; margin-top:3px; }
    .att-files { margin-bottom:8px; }
    .att-file { display:inline-block; padding:2px 7px; border-radius:4px; background:#0E1014; border:1px solid #323746; font-size:11px; margin-right:4px; }
    .msg-pre { white-space:pre-wrap; word-break:break-word; font-family:inherit; margin:0; font-size:13.5px; }
    @media print { body { background:#fff; color:#111; } .turn { background:#fff; border-color:#ccc; } .mono { color:#555; } }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div><h1>${escHtml(thread.title || 'MicroScope X4 — EE Studio Notebook')}</h1><div class="mono">Board: ${escHtml(thread.boardTag || 'Unassigned')} · ${thread.messages.length} turns · $${Number(thread.totalCostUsd || 0).toFixed(4)}</div></div>
      <div class="mono">${escHtml(String(thread.updatedAt || '').replace('T', ' ').slice(0, 19))}</div>
    </header>
    ${msgHtmlBlocks.join('\n')}
  </div>
</body>
</html>`;

    const filename = `ee-notebook-${formatStampForFile()}.html`;
    triggerBlobDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), filename);
    return filename;
  }

  function exportChatNotebookMd(thread) {
    if (!thread || !Array.isArray(thread.messages) || thread.messages.length === 0) {
      throw new Error('No messages in this board chat to export');
    }
    const lines = [
      `# ${thread.title || 'EE Studio Engineering Notebook'}`,
      '',
      `- **Board Tag:** ${thread.boardTag || 'Unassigned'}`,
      `- **Updated:** ${String(thread.updatedAt || '').replace('T', ' ').slice(0, 19)}`,
      `- **Estimated Spend:** $${Number(thread.totalCostUsd || 0).toFixed(4)} (${Number(thread.totalTokens || 0).toLocaleString()} tokens)`,
      '',
      '---',
      '',
    ];
    thread.messages.forEach((m) => {
      const role = m.role === 'user' ? 'Engineer' : `EE Studio AI (${m.mode || 'diagnose'} · ${m.modelUsed || ''})`;
      lines.push(`## ${role}`);
      if (m.attachments && m.attachments.length) {
        lines.push(`*Attachments: ${m.attachments.map((a) => a.name).join(', ')}*`, '');
      }
      lines.push(m.text || '', '', '---', '');
    });
    const filename = `ee-notebook-${formatStampForFile()}.md`;
    triggerBlobDownload(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }), filename);
    return filename;
  }

  window.MicroScopeStore = {
    saveInspection,
    listInspections,
    deleteInspection,
    clearAllInspections,
    exportHtmlReport,
    exportMarkdownReport,
    saveChatThread,
    listChatThreads,
    deleteChatThread,
    saveStudyCard,
    listStudyCards,
    deleteStudyCard,
    exportChatNotebookHtml,
    exportChatNotebookMd,
  };
})();
