"""Continual-learning mistake logger & few-shot guardrail retriever.

Usage (CLI):
  python ee_ai_brain/sft_examples/log_correction.py \
    --ocr "AMS1117 3.3" \
    --wrong "Guessed 5.0V regulator" \
    --truth "Verified AMS1117-3.3 outputting 3.3V; Pin 1 tied directly to GND" \
    --image ./captures/board1.png \
    --tags ams1117,ldo,marking
"""

from __future__ import annotations

import argparse
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

SFT_DIR = Path(__file__).resolve().parent
MISTAKES_PATH = SFT_DIR / "mistakes_memory.json"
GOLD_PATH = SFT_DIR / "gold_diagnoses.json"

_WORD_RE = re.compile(r"[a-z0-9]{2,}", re.IGNORECASE)


def _tokens(text: str) -> set[str]:
    return {t.lower() for t in _WORD_RE.findall(text or "")}


def load_mistakes(path: Path = MISTAKES_PATH) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    data = json.loads(path.read_text(encoding="utf-8"))
    return list(data.get("corrections", []))


def load_gold_examples(path: Path = GOLD_PATH) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    data = json.loads(path.read_text(encoding="utf-8"))
    return list(data.get("examples", []))


def log_correction(
    ocr_text: str,
    wrong_guess: str,
    verified_ground_truth: str,
    image_path: str = "",
    tags: Optional[List[str]] = None,
    path: Path = MISTAKES_PATH,
) -> Dict[str, Any]:
    """Append a verified bench correction to mistakes_memory.json."""
    if path.exists():
        data = json.loads(path.read_text(encoding="utf-8"))
    else:
        data = {
            "schema_version": "1.0.0",
            "description": "Continual-learning bench mistake-correction memory.",
            "corrections": [],
        }

    corrections = data.setdefault("corrections", [])
    next_num = len(corrections) + 1
    auto_tags = sorted(_tokens(f"{ocr_text} {wrong_guess} {verified_ground_truth}"))[:10]
    final_tags = sorted(set((tags or []) + auto_tags))

    entry = {
        "id": f"MISTAKE-{next_num:03d}",
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "image_path": str(image_path or ""),
        "ocr_text": ocr_text.strip(),
        "wrong_guess": wrong_guess.strip(),
        "verified_ground_truth": verified_ground_truth.strip(),
        "tags": final_tags,
    }
    corrections.append(entry)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    return entry


def retrieve_relevant_mistakes(query: str, top_k: int = 3, path: Path = MISTAKES_PATH) -> List[Dict[str, Any]]:
    """Rank past bench mistakes by lexical overlap so relevant guardrails inject into prompts."""
    q_toks = _tokens(query)
    mistakes = load_mistakes(path)
    if not mistakes:
        return []

    scored = []
    for m in mistakes:
        haystack = _tokens(
            f"{m.get('ocr_text', '')} {m.get('wrong_guess', '')} "
            f"{m.get('verified_ground_truth', '')} {' '.join(m.get('tags', []))}"
        )
        overlap = len(q_toks & haystack)
        scored.append((overlap, m))

    scored.sort(key=lambda x: x[0], reverse=True)
    relevant = [m for score, m in scored if score > 0][:top_k]
    return relevant if relevant else mistakes[-min(top_k, len(mistakes)):]


def retrieve_relevant_gold(query: str, top_k: int = 2, path: Path = GOLD_PATH) -> List[Dict[str, Any]]:
    """Retrieve the closest gold-standard SFT diagnostic demonstrations."""
    q_toks = _tokens(query)
    examples = load_gold_examples(path)
    scored = []
    for ex in examples:
        blob = (
            f"{ex.get('scenario', '')} "
            f"{ex.get('input', {}).get('visual_description', '')} "
            f"{ex.get('input', {}).get('ocr_string', '')}"
        )
        overlap = len(q_toks & _tokens(blob))
        scored.append((overlap, ex))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [ex for _, ex in scored[:top_k]]


def main() -> None:
    parser = argparse.ArgumentParser(description="Log a verified EE microscope correction into mistakes_memory.json")
    parser.add_argument("--ocr", required=True, help="OCR text or component designator seen in frame")
    parser.add_argument("--wrong", required=True, help="What the AI misdiagnosed")
    parser.add_argument("--truth", required=True, help="Verified bench ground truth")
    parser.add_argument("--image", default="", help="Optional path to captured microscope image")
    parser.add_argument("--tags", default="", help="Comma-separated tags (e.g., ecu,abs,glare)")
    args = parser.parse_args()

    tag_list = [t.strip().lower() for t in args.tags.split(",") if t.strip()]
    saved = log_correction(
        ocr_text=args.ocr,
        wrong_guess=args.wrong,
        verified_ground_truth=args.truth,
        image_path=args.image,
        tags=tag_list,
    )
    print(f"Saved bench guardrail {saved['id']} -> {MISTAKES_PATH}")


if __name__ == "__main__":
    main()
