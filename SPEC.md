# MicroScope X4 — Offline UVC Digital Microscope PWA Specification

**Target Hardware:** USB UVC Digital Microscope (Model X4 — `640×480` VGA / `1280×720` HD)  
**Target Host Device:** Android Tablet (Xiaomi Redmi Pad Pro — 12.1", 2560×1600, 16:10 Landscape & 10:16 Portrait, Chrome / Chromium PWA)  
**Runtime Constraint:** 100% Offline, Zero External CDN Dependencies, Single-Page PWA

---

## 1. Architecture Overview

The application is a self-contained static Progressive Web App composed of five core files plus local manifest icons:

| File | Responsibility |
| --- | --- |
| `SPEC.md` | Engineering specification (UVC pipeline, calibration math, UI layout) |
| `index.html` | Semantic single-page shell, viewport `<canvas>`, telemetry HUD, responsive control panels, inline SVG icons |
| `styles.css` | Industrial Lab dark theme (`#0D0D0D` base, `#FA5804` accent), responsive Landscape/Portrait grid, touch-ergonomic controls |
| `app.js` | UVC camera manager with auto-reconnect, render pipeline, filter engine, pinch/pan controller, calibration & caliper geometry engine, PNG snapshot exporter |
| `manifest.json` | Web App Manifest (`display: standalone`, orientation `any`, theme `#0D0D0D`) |
| `sw.js` | Offline-first Service Worker precaching all local assets with cache-versioning and instant activation |

---

## 2. USB UVC Camera Pipeline

### 2.1 Discovery & Device Selection
Android Chrome exposes external USB OTG UVC cameras through the standard MediaDevices API (`navigator.mediaDevices`). Because browsers withhold `MediaDeviceInfo.label` until camera permission is granted, the pipeline uses a two-stage bootstrap:

1. **Permission & Enumeration (`enumerateDevices`)**:
   - Query `navigator.mediaDevices.enumerateDevices()` and filter for `kind === 'videoinput'`.
   - If labels are empty, request a permissive initial stream (`{ video: true, audio: false }`) to unlock labels, then immediately re-enumerate.
2. **External UVC Prioritization Heuristic**:
   - Saved preference: match previously persisted `deviceId` (or fallback `label`) from `localStorage`.
   - Auto-select priority: prefer labels matching `/uvc|usb|microscope|x4|camera\s*2|external|capture|av\s*to\s*usb/i` over built-in tablet front/rear cameras (`facing front`, `facing back`).
3. **Model X4 Resolution Profiles**:
   - **HD Profile (`1280×720`)**: `{ width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }`
   - **VGA Profile (`640×480`)**: `{ width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }`
   - Uses `ideal` constraints (never hard `exact` on first attempt) so UVC bridges reporting slightly differing negotiated dimensions or MJPEG/YUY2 frame rates still open cleanly; actual negotiated `video.videoWidth × video.videoHeight` is read from `loadedmetadata` and used as the ground-truth sensor dimension.

### 2.2 Stream Lifecycle & Auto-Reconnect State Machine
USB OTG connections on tablets are prone to momentary cable wiggle, power brownouts, or Android USB host re-enumeration. The camera manager maintains an explicit state machine:

```
IDLE ──▶ CONNECTING ──▶ LIVE ──▶ RECONNECTING ──▶ LIVE
                          │            ▲
                          └──(ended / stall / devicechange)──┘
```

- **Disconnect Detection Signals**:
  1. `MediaStreamTrack` `ended` event on the active video track.
  2. `navigator.mediaDevices` `devicechange` event (re-scans connected devices and attempts immediate recovery if the target UVC device reappears).
  3. **Frame Liveness Watchdog**: tracks `video.currentTime` / decoded frame timestamps every `1500 ms`. If a `LIVE` stream stalls for `> 4000 ms` while not frozen by the user, it triggers a clean track teardown and enters `RECONNECTING`.
- **Reconnection Strategy**:
  - Tears down existing tracks (`track.stop()`) to avoid Android UVC device lockouts.
  - Polls every `2000 ms` (capped retry loop while `autoReconnect` is enabled) to re-enumerate and re-open the selected UVC device by `deviceId` or matched `label`.
- **Offline Lab Test Slide (Fallback / Demo Mode)**:
  - When no physical USB microscope is attached (or explicitly toggled by the user), an internal synthetic generator draws a precision calibration slide (metric 1 mm / 0.5 mm ruler ticks + 0603 SMD PCB traces & pads at exact known synthetic `px/mm`) onto a source canvas at `1280×720` or `640×480`. All downstream math, filters, calibration, calipers, and PNG exports operate identically on live video or the test slide.

### 2.3 Rendering & Real-Time Image Filter Pipeline
Each animation frame (`requestAnimationFrame`):

1. **Source Acquisition**:
   - Live mode: draws `<video>` frame (or frozen frame buffer when Freeze is active).
   - Demo mode: renders synthetic calibration slide.
2. **Filter Processing (Zero External Dependencies)**:
   - **`NORMAL`**: direct GPU-accelerated `ctx.drawImage()` of the source frame.
   - **`GRAYSCALE`**: offscreen pixel luminance conversion (`Y = 0.2126 R + 0.7152 G + 0.0722 B`) with mild S-curve lab contrast stretch for PCB trace readability.
   - **`EDGE` (High-Contrast Edge Filter)**: converts source frame to luminance on a reusable offscreen buffer (downscaled only if needed to preserve ≥ 30 FPS on mobile CPUs, full resolution at 640×480 and 1280×720 using typed `Uint8ClampedArray` / `Int16Array` scratch buffers with zero per-frame garbage collection), applies a 3×3 Sobel gradient operator:
     $$G_x = \begin{bmatrix}-1 & 0 & 1 \\ -2 & 0 & 2 \\ -1 & 0 & 1\end{bmatrix} * L, \quad G_y = \begin{bmatrix}-1 & -2 & -1 \\ 0 & 0 & 0 \\ 1 & 2 & 1\end{bmatrix} * L$$
     $$G = \min(255,\; \text{gain} \cdot (|G_x| + |G_y|))$$
     Maps edges onto high-contrast industrial dark monochrome with optional crisp edge boost so solder bridges, hairline cracks, and ruler ticks pop cleanly.
3. **Viewport Compositing**:
   - Applies the digital zoom/pan transform (`1.0×` – `8.0×`) to draw the processed frame into the high-DPI display `<canvas>`.
   - Draws vector overlays (mm grid, crosshair, scale bar, calibration pins, caliper measurements, and precision drag loupe) in screen space using crisp physical pixel alignment so annotations stay razor-sharp at any zoom level.

---

## 3. Coordinate Spaces & Calibration Math

### 3.1 Coordinate Systems
To guarantee measurements remain physically locked to the specimen while zooming (`1×`–`8×`) and panning, **all pins and grid anchors are stored in Native Source Pixel Space**.

Let:
- $(W_s, H_s)$ = native source dimensions (e.g., `1280×720` or `640×480`).
- $(W_v, H_v)$ = viewport `<canvas>` CSS dimensions.
- $s_0 = \min\left(\frac{W_v}{W_s}, \frac{H_v}{H_s}\right)$ = base fit-to-viewport scale (`zoom = 1.0`).
- $z \in [1.0, 8.0]$ = user digital zoom factor.
- $s = s_0 \cdot z$ = effective display scale (CSS px per source px).
- $(p_x, p_y)$ = pan offset in CSS pixels from centered origin.

#### Source-to-Viewport Projection:
$$v_x = \frac{W_v}{2} + p_x + \left(s_x - \frac{W_s}{2}\right) \cdot s$$
$$v_y = \frac{H_v}{2} + p_y + \left(s_y - \frac{H_s}{2}\right) \cdot s$$

#### Viewport-to-Source Inverse Projection:
$$s_x = \frac{W_s}{2} + \frac{v_x - \frac{W_v}{2} - p_x}{s}$$
$$s_y = \frac{H_s}{2} + \frac{v_y - \frac{H_v}{2} - p_y}{s}$$

#### Anchor-Preserving Pinch / Wheel Zoom:
When zooming from $z_{\text{old}}$ to $z_{\text{new}}$ around focal viewport point $(f_x, f_y)$:
1. Compute source point under focal point $(s_x, s_y) = \text{viewportToSource}(f_x, f_y; z_{\text{old}}, p_{\text{old}})$.
2. Solve for new pan $(p'_x, p'_y)$ so $(s_x, s_y)$ remains stationary at $(f_x, f_y)$:
$$p'_x = f_x - \frac{W_v}{2} - \left(s_x - \frac{W_s}{2}\right) \cdot s_0 z_{\text{new}}$$
$$p'_y = f_y - \frac{H_v}{2} - \left(s_y - \frac{H_s}{2}\right) \cdot s_0 z_{\text{new}}$$
3. Clamp $(p'_x, p'_y)$ so the rendered image always covers at least the allowed pan envelope:
$$|p_x| \le \max\left(0,\; \frac{W_s s - W_v}{2}\right), \quad |p_y| \le \max\left(0,\; \frac{H_s s - H_v}{2}\right)$$

### 3.2 Two-Point Millimeter Calibration
Given user-positioned calibration pins $A = (s_{x1}, s_{y1})$ and $B = (s_{x2}, s_{y2})$ across a known physical reference length $L_{\text{mm}} > 0$:

$$d_{\text{px}} = \sqrt{(s_{x2} - s_{x1})^2 + (s_{y2} - s_{y1})^2}$$
$$k = \text{pxPerMm} = \frac{d_{\text{px}}}{L_{\text{mm}}} \quad \left[\frac{\text{px}}{\text{mm}}\right]$$

#### Persistence Schema (`localStorage` key: `microscope_x4_calibration_v1`):
```json
{
  "profiles": {
    "1280x720": {
      "pxPerMm": 142.857,
      "refPx": 714.285,
      "refMm": 5.0,
      "updatedAt": "2026-12-07T18:50:00.000Z"
    },
    "640x480": {
      "pxPerMm": 71.428,
      "refPx": 357.14,
      "refMm": 5.0,
      "updatedAt": "2026-12-07T18:50:00.000Z"
    }
  }
}
```
- Calibrations are keyed by exact native resolution (`"${W_s}x${H_s}"`) because switching between `1280×720` and `640×480` on Model X4 changes pixel pitch (and sometimes sensor crop/FOV).
- If the active resolution has no saved profile, the HUD clearly displays `UNCAL` and caliper readouts fall back to pixels (`px`) until calibrated.

### 3.3 Live Point-to-Point Caliper Math
For any caliper pair $P_1 = (s_{x1}, s_{y1})$ and $P_2 = (s_{x2}, s_{y2})$:

$$\Delta x_{\text{px}} = s_{x2} - s_{x1}, \quad \Delta y_{\text{px}} = s_{y2} - s_{y1}$$
$$d_{\text{px}} = \sqrt{\Delta x_{\text{px}}^2 + \Delta y_{\text{px}}^2}$$
$$\theta = \text{atan2}(\Delta y_{\text{px}}, \Delta x_{\text{px}}) \cdot \frac{180}{\pi} \in (-180^\circ, 180^\circ]$$

When calibrated ($k = \text{pxPerMm} > 0$):
$$d_{\text{mm}} = \frac{d_{\text{px}}}{k}, \quad d_{\mu\text{m}} = d_{\text{mm}} \cdot 1000$$
$$\Delta x_{\text{mm}} = \frac{|\Delta x_{\text{px}}|}{k}, \quad \Delta y_{\text{mm}} = \frac{|\Delta y_{\text{px}}|}{k}$$

Display formatting rules:
- If $d_{\text{mm}} < 1.00$: show primary `${d_mm.toFixed(3)} mm` + secondary `${Math.round(d_um)} µm`.
- If $d_{\text{mm}} \ge 1.00$: show `${d_mm.toFixed(2)} mm`.

### 3.4 Dynamic Millimeter Grid & Scale Bar
- **Grid Spacing**: Major lines every `1.0 mm` ($k$ source px, corresponding to $k \cdot s$ CSS px on screen).
  - Adaptive subdivision prevents visual clutter:
    - If $k \cdot s \ge 140\text{ CSS px}$: draw `0.2 mm` minor subdivisions.
    - Else if $k \cdot s \ge 55\text{ CSS px}$: draw `0.5 mm` minor subdivisions.
    - Else if $k \cdot s < 18\text{ CSS px}$: coarsen major grid to `5 mm` or `10 mm` steps.
  - Grid origin is anchored at the center of the source frame $(W_s/2, H_s/2)$ so the crosshair center aligns with a major grid intersection.
- **Scale Bar**: Picks the largest "nice" physical increment from `[0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50]` mm whose rendered width $L \cdot k \cdot s$ falls within `[70, 180]` CSS px.

### 3.5 PNG Snapshot Export & Burn-In
- **Burn-In OFF**: exports an offscreen canvas of the active viewport or full source frame with the selected image filter (`NORMAL`, `GRAYSCALE`, `EDGE`) applied, free of UI overlays.
- **Burn-In ON**: renders the filtered frame plus:
  1. Active overlays (mm grid, crosshair, scale bar).
  2. All active caliper segments, endpoint reticles, and high-contrast dimension callouts.
  3. A `36 px` industrial telemetry footer bar containing `MODEL X4`, resolution, zoom (`e.g. 2.5×`), calibration factor (`px/mm`), filter mode, and ISO timestamp.
- Exported via `canvas.toBlob('image/png')` and downloaded with filename `microscope-x4-YYYYMMDD-HHMMSS.png`.

---

## 4. UI Layout & Industrial Lab Design System

### 4.1 Visual Tokens (Zero External Assets)
- **Primary Canvas / Chassis Background:** `#0D0D0D`
- **Elevated Instrument Panel:** `#151517`
- **Control Well / Input Surface:** `#1D1D21`
- **Hairline Mechanical Borders:** `#2A2A30` (active focus `#FA5804`)
- **Primary Accent (Safety Orange):** `#FA5804` (hover `#FF6B1E`, muted tint `rgba(250, 88, 4, 0.16)`)
- **Secondary Measurement Accent (Precision Cyan):** `#22D3EE` (used for calibration pins to clearly distinguish Calibration from Orange Caliper measurements)
- **Status Semantics:** Live `#22C55E`, Reconnecting/Warning `#F59E0B`, Offline/Error `#EF4444`
- **Text Hierarchy:** Primary `#F2F2F4`, Secondary `#A0A0AA`, Muted `#6C6C76`
- **Typography:** System sans (`system-ui, -apple-system, Roboto, sans-serif`) for labels; system monospace (`ui-monospace, 'Roboto Mono', monospace`) with `font-variant-numeric: tabular-nums` for all coordinates, zoom, FPS, and millimeter readouts.

### 4.2 Responsive Tablet Layout (Redmi Pad Pro)

#### Landscape Mode (`min-aspect-ratio: 1/1` & `min-width: 820px`)
```
┌─────────────────────────────────────────────────────────────────────────┐
│ TOP TELEMETRY BAR (48px): [X4 LIVE] [Device Selector] [1280×720] [CAL]  │
├──────────────────────────────────────────────────────┬──────────────────┤
│                                                      │ RIGHT INSTRUMENT │
│                                                      │ DOCK (300px)     │
│                                                      │                  │
│             LIVE MICROSCOPE CANVAS                   │ • Zoom 1x–8x     │
│         (Pinch / Pan / Reticle / Pins)               │ • Tools (Cal /   │
│                                                      │   Caliper / Pan) │
│   [Precision Loupe]             [Scale Bar]          │ • Overlays &     │
│   (while dragging)              [Zoom / Coords HUD]  │   Filters        │
│                                                      │ • Burn-in Toggle │
│                                                      │ • [CAPTURE PNG]  │
└──────────────────────────────────────────────────────┴──────────────────┘
```

#### Portrait Mode (`max-aspect-ratio: 1/1` or `max-width: 819px`)
```
┌──────────────────────────────────────────┐
│ TOP TELEMETRY BAR (Compact, 2-row wrap)  │
├──────────────────────────────────────────┤
│                                          │
│          LIVE MICROSCOPE CANVAS          │
│         (Flexible ~58-62% height)        │
│                                          │
├──────────────────────────────────────────┤
│ BOTTOM ERGONOMIC DOCK (Tabbed/Scrollable)│
│ • Quick Bar: [Zoom] [Mode] [Freeze] [PNG]│
│ • Expandable Controls: Cal / Caliper /   │
│   Overlays / Filters / Camera            │
└──────────────────────────────────────────┘
```

### 4.3 Touch Ergonomics & Precision Aids
- Minimum touch target size: `44×44 px` across all buttons, toggles, and slider thumbs.
- `touch-action: none` on the viewport `<canvas>` so Android Chrome never hijacks pinch-zoom or pan gestures for page scrolling.
- **Auto Precision Loupe**: Whenever the user drags a Calibration or Caliper pin with a finger or stylus, a `128×128 px` circular 4× optical magnifier inset automatically appears in the opposite upper corner of the viewport, displaying the exact pixels beneath the pin tip with a 1 px crosshair so fingertip occlusion is completely eliminated.
- **Collapsible Dock Toggle**: Allows maximizing the microscope canvas to near full-screen while retaining quick Capture, Zoom, and Freeze floating controls.

---

## 5. Google AI Pro · Board-Level Electronics Vision Lab

### 5.1 Hybrid Connection Model (Zero Backend, Offline-Resilient)
1. **Direct Gemini REST API (`ai-client.js`)**: Uses the user's personal Google AI Studio API key (backed by recurring **Google AI Pro monthly API credits** claimed in AI Studio) stored exclusively in device `localStorage` (`microscope_x4_ai_config_v1`). Calls `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` directly over HTTPS when online.
2. **Zero-Key Android Share (`Share to Gemini App`)**: Packages the burn-in calibrated PNG + structured ECU/Motherboard engineering prompt via `navigator.share({ files, text })` into the installed Android Gemini app (with clipboard + download fallback on desktop).
3. **Offline Preservation**: All new modules (`ai-client.js`, `lab-store.js`, `voice-io.js`) are local vanilla JS precached in `sw.js`. When offline, microscope viewing, calibration, calipers, filters, and PNG capture work identically and inspection frames queue locally in IndexedDB.

### 5.2 Board Diagnostic Profiles
- **`ecu_abs` (Automotive ECU / ABS — e.g., Yamaha NMAX ABS, Engine ECU, BCM)**: Prioritizes circumferential cracked solder rings on high-vibration pins/relays/inductors, moisture corrosion & copper via rot, conformal coating delamination, blown TVS diodes / CAN transceivers / VRM MOSFETs, and cracked MLCCs.
- **`mobo_ram` (Motherboard / RAM / GPU)**: Prioritizes knocked-off `0201`/`0402`/`0603` caps near CPU/DIMM slots, oxidized/scratched RAM gold fingers, fine-pitch QFN/Super-I/O bridges, burnt VRMs, and blown micro-fuses.
- **`general_smd` (General IPC-A-610 Solder QC)**: General reflow quality, polarity, skew, tombstoning, and SMD marking decode.

### 5.3 Spatial Bounding-Box & Auto-Caliper Geometry
Gemini structured JSON returns `box_2d: [ymin, xmin, ymax, xmax]` normalized on `[0, 1000]`. Each box maps directly into native source pixel space:
$$x_0 = \frac{x_{\min}}{1000} W_s,\quad y_0 = \frac{y_{\min}}{1000} H_s,\quad x_1 = \frac{x_{\max}}{1000} W_s,\quad y_1 = \frac{y_{\max}}{1000} H_s$$
- Boxes zoom and pan seamlessly with the live/frozen frame and burn into exported PNGs when **Measurement Burn-In** is enabled.
- Clicking **Measure** on any detected item snaps `activeCaliper.p1` and `p2` across the item's target axis (`width`, `height`, or `diagonal`) and computes physical `mm` / `µm` via active `pxPerMm`.
- **AI Ruler Cal** maps two detected millimeter tick points `[y, x]` from `[0, 1000]` onto `calPins.a` & `calPins.b` and populates `calMmInput` for loupe verification and 1-tap save.

### 5.4 Offline IndexedDB Queue & Self-Contained Repair Reports (`lab-store.js`)
- IndexedDB database `microscope_x4_lab_db` (store `inspections`) persists board tag (`NMAX-ABS-01`), rework stage (`PRE-REWORK` / `POST-REWORK`), board profile, calibration `px/mm`, caliper readings, clean + annotated image blobs, AI JSON findings, and bench Q&A turns.
- **Batch Sync**: Queued offline frames (`status: 'queued_offline'`) batch-analyze sequentially when Wi-Fi returns.
- **Report Export**: Exports a 100% self-contained offline **HTML Report** (embedded base64 snapshots + print-to-PDF light stylesheet) and a **Markdown Report** summarizing Pass/Warn/Fail verdicts, decoded markings, calipers, and recommended bench checks.

