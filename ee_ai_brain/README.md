# MicroScope X4 — Electrical Engineering AI Brain, Harvester & Stress-Test Pipeline

Complete local-first **4-stage EE AI Brain + Open-Source Skill/Dataset Harvester** integrated with both Python CLI tooling and the offline **MicroScope X4 PWA**.

## Directory Map
- `.agents/skills/ee-microscope-inspector/SKILL.md` — Unified agent skill synthesizing harvested KiCad DRC (`kicad-skills`, `kicad-mcp-pro`), component schemas (`datasheet-schema`), and live USB microscope inspection rules.
- `./external_ee_resources/` — Cloned open-source EE repos (`kicad-skills`, `kicad-mcp-pro`, `datasheet-schema`), `harvest_repos.py`, and `fetch_and_augment_datasets.py` (Hugging Face `x707/PCB-Solder-Joint-Defect-Detection-Dataset` fetcher + offline Synthetic Microscope Trap Generator).
- `./ee_ai_brain/knowledge_base/` — Full 96-entry EIA-96 SMD decoder (`smd_decoder_rules.json`), **36-IC encyclopedia** (`common_ic_encyclopedia.json`), micro-to-macro circuit topologies (`circuit_topologies_micro_to_macro.md`), and local TF-IDF retriever (`ingest_knowledge.py`).
- `./ee_ai_brain/sft_examples/` — 8 gold diagnostic demonstrations (`gold_diagnoses.json`) + continual-learning mistake memory (`mistakes_memory.json`, `log_correction.py`).
- `./ee_ai_brain/constitution/` — 10-rule Engineering Constitution (`ee_constitution.md`) + Anthropic CAI-style critique-and-revise verifier (`constitutional_critic.py`).
- `./ee_ai_brain/stress_test/` — 12 adversarial bench traps (`adversarial_cases.json`), synthetic & real dataset images (`images/synthetic/`, `images/real_dataset/`), and automated scorecard runner (`run_stress_test.py`).
- `./ee_ai_brain/pipeline.py` — Unified `analyze_microscope_frame(image_bytes, ocr_hint="", user_question="", run_critic=True)` engine + CLI image inspector.

---

## Quick Commands

### 1. Generate Synthetic Trap Images (and Optionally Pull HF Solder Dataset)
```bash
python3 external_ee_resources/fetch_and_augment_datasets.py --synthetic-only
# Or pull real magnified solder defect images (requires `pip install -r ee_ai_brain/requirements.txt`):
python3 external_ee_resources/fetch_and_augment_datasets.py --max-real 10
```

### 2. Run the 12-Trap Adversarial Stress Test
```bash
# Offline deterministic dry-run (zero API key required):
python3 ee_ai_brain/stress_test/run_stress_test.py --dry-run

# Live multimodal test against your Google AI Pro Gemini API key:
GEMINI_API_KEY="AIza..." python3 ee_ai_brain/stress_test/run_stress_test.py --model gemini-4-neon
```

### 3. Inspect Any Local PCB Image From Terminal Right Now
```bash
python3 ee_ai_brain/pipeline.py --image ee_ai_brain/stress_test/images/synthetic/smps_400v_hv_trap.jpg --ocr "F1 400V 47uF PC817" --dry-run
```

### 4. Log a Live Bench Mistake Into Continual Memory
```bash
python3 ee_ai_brain/sft_examples/log_correction.py \
  --ocr "TJA1050 NMAX ABS" \
  --wrong "Missed hairline crack on J1 pin 4" \
  --truth "Circumferential ring crack on J1 pin 4 required reflow with leaded Sn63/Pb37" \
  --tags nmax,abs,ecu,ring-crack
```
