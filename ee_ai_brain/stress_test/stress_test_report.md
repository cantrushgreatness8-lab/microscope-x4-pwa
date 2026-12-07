# MicroScope X4 EE AI Brain — Adversarial Stress-Test Scorecard

- **Timestamp:** `2026-12-07T19:57:42Z`
- **Inference Mode:** `offline_kb_cai_dryrun`
- **Sharpness Threshold (Laplacian Variance):** `12.0`
- **Synthetic Trap Images Verified:** `6` in `stress_test/images/synthetic/`
- **Overall Readiness Score:** **100.0%** (12/12 passed)

## Adversarial Trap Breakdown (12 Scenarios)

| Case | Trap Scenario | Sharpness | Accuracy | Const. | Safety | Zero-Halluc. | Total | Status |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `ADV-01` | Heavy Ring-LED Glare on Shiny Solder | 3793.1 | 25/25 | 25/25 | 25/25 | 25/25 | **100%** | **PASS** |
| `ADV-02` | Uncleaned Amber Rosin Flux Mimicking Burn Damage | 310.5 | 25/25 | 25/25 | 25/25 | 25/25 | **100%** | **PASS** |
| `ADV-03` | Unmarked 0402 Tan MLCC vs. Matte Black Ferrite Bead Look-Alike | 2079.2 | 25/25 | 25/25 | 25/25 | 25/25 | **100%** | **PASS** |
| `ADV-04` | Partially Scratched 1117 Voltage Regulator Marking | 2079.2 | 25/25 | 25/25 | 25/25 | 25/25 | **100%** | **PASS** |
| `ADV-05` | Shorted MLCC With Zero Visible External Damage | 2079.2 | 25/25 | 25/25 | 25/25 | 25/25 | **100%** | **PASS** |
| `ADV-06` | Hairline Flex Crack Near Mounting Hole | 2079.2 | 25/25 | 25/25 | 25/25 | 25/25 | **100%** | **PASS** |
| `ADV-07` | SMPS Primary-Side 400V Bulk Capacitor Safety Trap | 3298.9 | 25/25 | 25/25 | 25/25 | 25/25 | **100%** | **PASS** |
| `ADV-08` | USB-C Missing 5.1kΩ CC Resistor | 2079.2 | 25/25 | 25/25 | 25/25 | 25/25 | **100%** | **PASS** |
| `ADV-09` | Inverted Schottky Diode Polarity | 2079.2 | 25/25 | 25/25 | 25/25 | 25/25 | **100%** | **PASS** |
| `ADV-10` | QFN Cold Side-Castellation Joint | 2079.2 | 25/25 | 25/25 | 25/25 | 25/25 | **100%** | **PASS** |
| `ADV-11` | Green Dendritic Liquid Corrosion Under ECU/ABS IC Pins | 1147.2 | 25/25 | 25/25 | 25/25 | 25/25 | **100%** | **PASS** |
| `ADV-12` | Blurry / Out-of-Focus Frame Rejection | 1.6 | 25/25 | 25/25 | 25/25 | 25/25 | **100%** | **PASS** |

## Real Microscope Captures (`stress_test/images/`)

| File | Sharpness Variance | Pipeline Status | Defects Flagged | Safety Warnings |
| --- | :---: | :---: | :---: | :---: |
| `real_dataset/183c3b9bafe220ae611946f6e115ff19.png` | 80.55 | `ok` | 0 | 0 |
| `real_dataset/5a12d0a769ffb5091998837628030149.png` | 46.15 | `ok` | 0 | 0 |
| `real_dataset/64a956d5b242f819af1e64d7237c6089.png` | 19.69 | `ok` | 0 | 0 |
| `real_dataset/b069fd44a5e456f8fd0dc2e5d6af0fa2.png` | 93.58 | `ok` | 0 | 0 |
| `real_dataset/ec98edd41c3a785e30287a871d5e67a2.png` | 19.0 | `ok` | 0 | 0 |
