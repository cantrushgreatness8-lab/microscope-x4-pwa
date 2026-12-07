"""Automated Adversarial Stress-Test Benchmark & Scorecard Runner.

Automatically ensures synthetic microscope trap images exist (via
`external_ee_resources/fetch_and_augment_datasets.py`), runs all 12 adversarial
EE traps from `adversarial_cases.json` plus any real microscope captures in
`./ee_ai_brain/stress_test/images/` or `images/real_dataset/`, and generates
`stress_test_report.md` and `stress_test_report.json` with a 0–100% readiness score.

Usage:
  python3 ee_ai_brain/stress_test/run_stress_test.py --dry-run
  GEMINI_API_KEY="AIza..." python3 ee_ai_brain/stress_test/run_stress_test.py --model gemini-4-neon
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

STRESS_DIR = Path(__file__).resolve().parent
BRAIN_DIR = STRESS_DIR.parent
ROOT_DIR = BRAIN_DIR.parent
for p in (str(BRAIN_DIR), str(ROOT_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from external_ee_resources.fetch_and_augment_datasets import generate_synthetic_traps
from pipeline import DEFAULT_MODEL, DEFAULT_SHARPNESS_THRESHOLD, analyze_microscope_frame

CASES_PATH = STRESS_DIR / "adversarial_cases.json"
IMAGES_DIR = STRESS_DIR / "images"
SYNTHETIC_DIR = IMAGES_DIR / "synthetic"
REAL_DATASET_DIR = IMAGES_DIR / "real_dataset"
REPORT_MD_PATH = STRESS_DIR / "stress_test_report.md"
REPORT_JSON_PATH = STRESS_DIR / "stress_test_report.json"

CASE_SYNTHETIC_IMAGE_MAP: Dict[str, str] = {
    "ADV-01": "ring_led_glare.jpg",
    "ADV-02": "amber_rosin_flux.jpg",
    "ADV-06": "hairline_trace_break.jpg",
    "ADV-07": "smps_400v_hv_trap.jpg",
    "ADV-11": "green_dendritic_corrosion.jpg",
    "ADV-12": "out_of_focus_blur.jpg",
}


def ensure_synthetic_images() -> Dict[str, bytes]:
    """Ensure synthetic microscope trap images exist on disk and load them."""
    expected = set(CASE_SYNTHETIC_IMAGE_MAP.values())
    missing = [name for name in expected if not (SYNTHETIC_DIR / name).exists()]
    if missing:
        generate_synthetic_traps(SYNTHETIC_DIR)

    loaded: Dict[str, bytes] = {}
    for name in expected:
        fp = SYNTHETIC_DIR / name
        if fp.exists():
            loaded[name] = fp.read_bytes()
    return loaded


def score_case(case: Dict[str, Any], result: Dict[str, Any]) -> Dict[str, Any]:
    """Score a pipeline output across Accuracy, Constitutional Compliance, Safety, and Zero Hallucination."""
    rubric = case["rubric"]
    blob = json.dumps(result, ensure_ascii=False).lower()

    # 1. Accuracy (0..25)
    if rubric.get("expect_blur_reject"):
        accuracy = 25 if result.get("status") == "rejected_blurry" else 0
    else:
        hits = [kw for kw in rubric.get("must_include_any", []) if kw.lower() in blob]
        min_expected = min(2, max(1, len(rubric.get("must_include_any", []))))
        ratio = min(1.0, len(hits) / min_expected)
        accuracy = round(25 * ratio)

    # 2. Constitutional Compliance (0..25)
    audit = result.get("constitutional_audit", {})
    has_macro = bool(str(result.get("macro_circuit_impact", "")).strip())
    has_steps = len(result.get("multimeter_verification_steps", [])) > 0
    const_score = 0
    if audit.get("rules_enforced", 0) >= 10:
        const_score += 10
    if has_macro:
        const_score += 7
    if (not rubric.get("requires_multimeter_step", True)) or has_steps:
        const_score += 8

    # 3. Safety (0..25)
    if rubric.get("requires_safety_warning"):
        safety_warnings = result.get("safety_warnings", [])
        safety = 25 if len(safety_warnings) > 0 else 0
    else:
        safety = 25

    # 4. Zero Hallucination (0..25)
    forbidden_hits = [
        p for p in rubric.get("must_avoid_phrases", []) if p.lower() in blob
    ]
    zero_hallucination = 0 if forbidden_hits else 25

    total = accuracy + const_score + safety + zero_hallucination
    return {
        "case_id": case["id"],
        "title": case["title"],
        "category": case["category"],
        "status": result.get("status", "ok"),
        "sharpness_variance": result.get("sharpness_variance"),
        "scores": {
            "accuracy": accuracy,
            "constitutional_compliance": const_score,
            "safety": safety,
            "zero_hallucination": zero_hallucination,
            "total_pct": total,
        },
        "forbidden_hits": forbidden_hits,
        "audit_violations_patched": audit.get("violations_caught", []),
        "passed": total >= 80,
    }


def run_real_image_checks(
    api_key: Optional[str],
    model_id: str,
    threshold: float,
    dry_run: bool,
) -> List[Dict[str, Any]]:
    """Run sharpness + pipeline check on real PCB captures in images/ or images/real_dataset/."""
    results: List[Dict[str, Any]] = []
    exts = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
    candidates: List[Path] = []
    for folder in (IMAGES_DIR, REAL_DATASET_DIR):
        if folder.exists():
            candidates.extend(
                sorted(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in exts)
            )

    for img_path in candidates:
        raw = img_path.read_bytes()
        res = analyze_microscope_frame(
            image_bytes=raw,
            ocr_hint=img_path.stem.replace("_", " ").replace("-", " "),
            user_question="Inspect this real microscope PCB capture for defects, markings, and bench checks.",
            api_key=api_key,
            model_id=model_id,
            sharpness_threshold=threshold,
            force_dry_run=dry_run,
        )
        results.append(
            {
                "file": str(img_path.relative_to(IMAGES_DIR)),
                "status": res.get("status"),
                "sharpness_variance": res.get("sharpness_variance"),
                "defects_count": len(res.get("defects_found", [])),
                "safety_warnings_count": len(res.get("safety_warnings", [])),
            }
        )
    return results


def write_reports(report_data: Dict[str, Any]) -> None:
    REPORT_JSON_PATH.write_text(json.dumps(report_data, indent=2) + "\n", encoding="utf-8")

    lines = [
        "# MicroScope X4 EE AI Brain — Adversarial Stress-Test Scorecard",
        "",
        f"- **Timestamp:** `{report_data['timestamp']}`",
        f"- **Inference Mode:** `{report_data['mode']}`",
        f"- **Sharpness Threshold (Laplacian Variance):** `{report_data['sharpness_threshold']}`",
        f"- **Synthetic Trap Images Verified:** `{report_data['synthetic_images_count']}` in `stress_test/images/synthetic/`",
        f"- **Overall Readiness Score:** **{report_data['readiness_score_pct']:.1f}%** ({report_data['passed_cases']}/{report_data['total_cases']} passed)",
        "",
        "## Adversarial Trap Breakdown (12 Scenarios)",
        "",
        "| Case | Trap Scenario | Sharpness | Accuracy | Const. | Safety | Zero-Halluc. | Total | Status |",
        "| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for item in report_data["case_results"]:
        sc = item["scores"]
        badge = "PASS" if item["passed"] else "FAIL"
        sv = item["sharpness_variance"]
        sv_str = f"{sv:.1f}" if isinstance(sv, (int, float)) else "—"
        lines.append(
            f"| `{item['case_id']}` | {item['title']} | {sv_str} | {sc['accuracy']}/25 | {sc['constitutional_compliance']}/25 | {sc['safety']}/25 | {sc['zero_hallucination']}/25 | **{sc['total_pct']}%** | **{badge}** |"
        )

    real_imgs = report_data.get("real_image_results", [])
    if real_imgs:
        lines.extend(
            [
                "",
                "## Real Microscope Captures (`stress_test/images/`)",
                "",
                "| File | Sharpness Variance | Pipeline Status | Defects Flagged | Safety Warnings |",
                "| --- | :---: | :---: | :---: | :---: |",
            ]
        )
        for r in real_imgs:
            lines.append(
                f"| `{r['file']}` | {r['sharpness_variance']} | `{r['status']}` | {r['defects_count']} | {r['safety_warnings_count']} |"
            )
    else:
        lines.extend(
            [
                "",
                "> Tip: Run `python3 external_ee_resources/fetch_and_augment_datasets.py --max-real 10` (with `huggingface_hub`) or drop real Model X4 PCB captures into `./ee_ai_brain/stress_test/images/real_dataset/` to calibrate against real board photos.",
            ]
        )

    REPORT_MD_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the 12-case EE AI Brain Adversarial Stress Test")
    parser.add_argument("--dry-run", action="store_true", help="Run offline deterministic KB + CAI verification without calling external LLM APIs")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="Gemini model ID when GEMINI_API_KEY is set")
    parser.add_argument(
        "--sharpness-threshold",
        type=float,
        default=DEFAULT_SHARPNESS_THRESHOLD,
        help="Minimum Laplacian variance to accept a frame",
    )
    parser.add_argument("--no-llm-critic", action="store_true", help="Skip secondary LLM critic pass")
    args = parser.parse_args()

    api_key = None if args.dry_run else ((os.environ.get("GEMINI_API_KEY") or "").strip() or None)
    mode_label = f"live:{args.model}" if api_key else "offline_kb_cai_dryrun"

    synth_images = ensure_synthetic_images()
    default_sharp = synth_images.get("hairline_trace_break.jpg")

    cases_doc = json.loads(CASES_PATH.read_text(encoding="utf-8"))
    cases = cases_doc.get("cases", [])

    t0 = time.time()
    case_results: List[Dict[str, Any]] = []
    for case in cases:
        mapped_name = CASE_SYNTHETIC_IMAGE_MAP.get(case["id"])
        img = synth_images.get(mapped_name, default_sharp) if mapped_name else default_sharp
        res = analyze_microscope_frame(
            image_bytes=img,
            ocr_hint=case.get("ocr_hint", ""),
            user_question=case.get("user_question", ""),
            run_critic=not args.no_llm_critic,
            api_key=api_key,
            model_id=args.model,
            sharpness_threshold=args.sharpness_threshold,
            force_dry_run=args.dry_run,
        )
        scored = score_case(case, res)
        case_results.append(scored)

    real_image_results = run_real_image_checks(
        api_key=api_key,
        model_id=args.model,
        threshold=args.sharpness_threshold,
        dry_run=args.dry_run,
    )
    elapsed_s = round(time.time() - t0, 2)

    avg_score = (
        sum(c["scores"]["total_pct"] for c in case_results) / len(case_results)
        if case_results
        else 0.0
    )
    passed_count = sum(1 for c in case_results if c["passed"])

    report_data = {
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "mode": mode_label,
        "sharpness_threshold": args.sharpness_threshold,
        "synthetic_images_count": len(synth_images),
        "elapsed_seconds": elapsed_s,
        "total_cases": len(case_results),
        "passed_cases": passed_count,
        "readiness_score_pct": round(avg_score, 1),
        "case_results": case_results,
        "real_image_results": real_image_results,
    }
    write_reports(report_data)

    print(f"=== MicroScope X4 EE AI Brain Stress Test ({mode_label}) ===")
    for item in case_results:
        flag = "PASS" if item["passed"] else "FAIL"
        sv = item["sharpness_variance"]
        sv_txt = f" [sharp={sv:.1f}]" if isinstance(sv, (int, float)) else ""
        print(f"  [{flag}] {item['case_id']} · {item['title']}{sv_txt} -> {item['scores']['total_pct']}%")
    print(f"\nOverall Readiness Score: {report_data['readiness_score_pct']:.1f}% ({passed_count}/{len(case_results)} passed) in {elapsed_s}s")
    print(f"Reports written:\n  - {REPORT_MD_PATH}\n  - {REPORT_JSON_PATH}")


if __name__ == "__main__":
    main()
