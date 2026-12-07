/* ==========================================================================
   MicroScope X4 — Offline IndexedDB Inspection Queue & QC Report Generator
   Stores PRE-REWORK / POST-REWORK board frames offline and exports
   self-contained HTML (print-to-PDF ready) & Markdown repair reports.
   ========================================================================== */

(() => {
  'use strict';

  const DB_NAME = 'microscope_x4_lab_db';
  const DB_VERSION = 1;
  const STORE_NAME = 'inspections';

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('createdAt', 'createdAt', { unique: false });
          store.createIndex('status', 'status', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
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

  window.MicroScopeStore = {
    saveInspection,
    listInspections,
    deleteInspection,
    clearAllInspections,
    exportHtmlReport,
    exportMarkdownReport,
  };
})();
