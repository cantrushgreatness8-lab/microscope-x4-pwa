---
name: ee-microscope-inspector
description: Unified Electrical Engineering PCB design-rule, datasheet schema, and live USB digital microscope defect inspection skill synthesized from open-source KiCad DRC packs (kicad-skills, kicad-mcp-pro), structured datasheet schemas (datasheet-schema), and the local MicroScope X4 EE AI Brain.
---

# EE Microscope & PCB Inspector Skill

Use this skill whenever inspecting a physical PCB under a USB digital microscope, auditing solder joints, decoding SMD/IC markings, diagnosing dead rails on consumer/motherboard/automotive ECU/ABS boards, or cross-checking physical layout against KiCad DRC & datasheet constraints.

---

## 1. Synthesized Open-Source PCB Design, Clearance & Integrity Rules
*(Harvested from `external_ee_resources/kicad-skills` & `external_ee_resources/kicad-mcp-pro`)*

### 1.1 Physical Clearance, High-Speed & Crosstalk Rules
- **Minimum Track/Pad Clearance (Standard Fab):** `>= 0.127 mm` (5 mil) general; `>= 0.20 mm` preferred on power/automotive boards. Any solder sliver, tin whisker, or dendritic crust narrowing pad-to-pad clearance below `0.10 mm` is a critical failure risk.
- **High-Speed Crosstalk Spacing:** Edge-to-edge trace spacing $S \ge \max(2W, 3H)$ (`5W` or stitched ground guard trace every `5 mm` for clock/crystal/analog ADC lines).
- **Differential Pair Skew (USB D+/D-, CAN_H/CAN_L, DDR):** Intra-pair skew $\le 0.127\,\text{mm}$ (5 mils). When repairing a torn differential trace with jumper wire, match length and keep parallel routing tight.
- **Crystal & Decoupling Placement:** Crystal load capacitors (`C0G/NP0`) and IC `100 nF` bypass caps must sit within `< 2 mm` of IC pins with low-inductance ground returns.

### 1.2 High-Current Copper Sizing & Input Protection (IPC-2152)
- **Outer Copper Widths ($\Delta T = 10^\circ\text{C}$):**
  - `1 A`: `0.35 mm` (1 oz) / `0.20 mm` (2 oz)
  - `3 A`: `1.20 mm` (1 oz) / `0.65 mm` (2 oz)
  - `5 A`: `2.10 mm` (1 oz) / `1.15 mm` (2 oz)
  - `10 A+`: Solid copper polygon plane with stitched thermal via arrays.
- **Input Protection Audit:** Verify presence and health of unidirectional/bidirectional TVS diodes (`SMBJ18A`, `SMCJ15A`, `USBLC6-2SC6`), series fuse / eFuse (`TPS25982`), and absence of undersized PPTC polyfuses on `> 5 A` continuous rails.
- **DRC & Fabrication Checks (`kicad-mcp-pro`):** Flag annular-ring breakout on corroded/drilled vias, missing soldermask dams between `0.4–0.5 mm` QFN/LQFP pins (bridge magnet), silkscreen printed over exposed pads, and cold thermal-pad wetting on D2PAK/QFN power stages.

---

## 2. Structured Component Datasheet Schema
*(Aligned with `external_ee_resources/datasheet-schema/schema/datasheet-1.0.schema.json`)*

Whenever documenting or identifying an IC/semiconductor from microscope OCR, normalize verified parameters into this schema (leaving unverified fields explicitly `"UNCONFIRMED"`):

```json
{
  "part_number": "AMS1117-3.3",
  "manufacturer": "Advanced Monolithic Systems (or compatible)",
  "package": "SOT-223",
  "category": "LDO Voltage Regulator",
  "absolute_maximum_ratings": { "vin_max_v": 15.0 },
  "recommended_operating_conditions": { "vin_v": "4.75-12.0", "vout_v": 3.3, "iout_max_a": 1.0 },
  "pinout": { "1": "GND", "2": "VOUT (Tab)", "3": "VIN" },
  "known_failure_modes": ["VIN-to-VOUT internal short dumping 5V into 3.3V MCU rail"]
}
```

---

## 3. Live USB Microscope Diagnostic Protocol (`./ee_ai_brain/`)

Execute every inspection in this exact 5-step order:

1. **Optical Sharpness Gate:** Compute Laplacian variance (`pipeline.py`). Reject blurry/focusing frames immediately (`< 35.0`) rather than hallucinating markings.
2. **Local Knowledge Base Lookup:** Decode SMD resistor markings (`01`–`96` EIA-96, 3-digit, 4-digit, `R`-notation) and pull IC specs from `./ee_ai_brain/knowledge_base/`.
3. **Active Memory Guardrails:** Inject matching past bench corrections from `./ee_ai_brain/sft_examples/mistakes_memory.json` and gold demonstrations from `gold_diagnoses.json`.
4. **Constitutional Compliance (All 10 Rules in `./ee_ai_brain/constitution/ee_constitution.md`):**
   - Never hallucinate scratched/flux-obscured markings or unmarked MLCC capacitance.
   - Discriminate specular ring-LED glare & glossy amber rosin flux from real bridges/burns (instruct 99% IPA cleaning + oblique lighting + continuity test).
   - Flag **AC mains / SMPS `>50V DC` (400V bulk caps) / shorted Li-ion packs** FIRST before any probing steps.
   - Flag nearby **plastic connectors, MEMS mics, optical sensors, and cameras** before recommending hot-air rework (Rule 8).
   - Separate **Confirmed Visual Facts** from **Testable Hypotheses** and always end with exact multimeter probe steps.
5. **Continuous Improvement:** After bench verification, log any misdiagnosis via `python3 ee_ai_brain/sft_examples/log_correction.py` or the PWA's **+ Teach** button and re-run `python3 ee_ai_brain/stress_test/run_stress_test.py --dry-run`.
