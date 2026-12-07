"""Local zero-cloud Electrical Engineering Knowledge Base retriever & SMD decoder.

Uses pure Python stdlib (keyword + TF-IDF cosine hybrid ranking) so the microscope
pipeline runs 100% locally with zero external vector database or cloud dependencies.
"""

from __future__ import annotations

import json
import math
import re
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

KB_DIR = Path(__file__).resolve().parent
SMD_RULES_PATH = KB_DIR / "smd_decoder_rules.json"
IC_ENCYCLOPEDIA_PATH = KB_DIR / "common_ic_encyclopedia.json"
TOPOLOGIES_PATH = KB_DIR / "circuit_topologies_micro_to_macro.md"

_TOKEN_RE = re.compile(r"[a-z0-9][a-z0-9._+-]*", re.IGNORECASE)


def _tokenize(text: str) -> List[str]:
    return [t.lower() for t in _TOKEN_RE.findall(text or "")]


def format_ohms(ohms: float) -> str:
    if ohms == 0:
        return "0 Ω (Jumper)"
    if ohms >= 1_000_000:
        val = ohms / 1_000_000
        return f"{val:g} MΩ"
    if ohms >= 1_000:
        val = ohms / 1_000
        return f"{val:g} kΩ"
    return f"{ohms:g} Ω"


class EEKnowledgeBase:
    """Loads structured SMD rules, IC encyclopedia, and macro circuit topologies."""

    def __init__(self, kb_dir: Optional[Path] = None) -> None:
        self.kb_dir = Path(kb_dir) if kb_dir else KB_DIR
        self.smd_rules: Dict[str, Any] = json.loads(
            (self.kb_dir / "smd_decoder_rules.json").read_text(encoding="utf-8")
        )
        self.ic_data: Dict[str, Any] = json.loads(
            (self.kb_dir / "common_ic_encyclopedia.json").read_text(encoding="utf-8")
        )
        self.topologies_md: str = (
            self.kb_dir / "circuit_topologies_micro_to_macro.md"
        ).read_text(encoding="utf-8")

        self.documents: List[Dict[str, Any]] = []
        self._idf: Dict[str, float] = {}
        self._build_index()

    def _build_index(self) -> None:
        docs: List[Dict[str, Any]] = []

        # Index ICs
        for ic in self.ic_data.get("ics", []):
            aliases = " ".join(ic.get("aliases", []))
            content = (
                f"IC {ic['part']} ({aliases}) | {ic['category']} | Package: {ic['package']} | "
                f"Rating: {ic['voltage_rating']} | Pinout: {ic['pinout_summary']} | "
                f"Surrounding: {ic['typical_surrounding_passives']} | "
                f"Failures: {ic['known_failure_modes']}"
            )
            docs.append(
                {
                    "id": f"ic:{ic['part']}",
                    "kind": "ic",
                    "title": ic["part"],
                    "aliases": [ic["part"].lower()] + [a.lower() for a in ic.get("aliases", [])],
                    "text": content,
                    "raw": ic,
                }
            )

        # Index PCB designators & SMD packages
        for des, info in self.smd_rules.get("silkscreen_designators", {}).items():
            docs.append(
                {
                    "id": f"designator:{des}",
                    "kind": "designator",
                    "title": f"Designator {des} ({info['component']})",
                    "aliases": [des.lower()],
                    "text": f"Silkscreen designator {des}: {info['component']}. {info['notes']}",
                    "raw": info,
                }
            )

        for pkg, info in self.smd_rules.get("smd_packages", {}).items():
            docs.append(
                {
                    "id": f"package:{pkg}",
                    "kind": "package",
                    "title": f"Package {pkg}",
                    "aliases": [pkg.lower(), str(info.get("metric", "")).lower()],
                    "text": (
                        f"SMD package {pkg} ({info.get('imperial','')}/{info.get('metric','')}), "
                        f"{info.get('length_mm')}x{info.get('width_mm')}mm. {info.get('visual_cues','')}"
                    ),
                    "raw": info,
                }
            )

        # Index MLCC cues
        mlcc = self.smd_rules.get("mlcc_visual_cues", {})
        docs.append(
            {
                "id": "rule:mlcc",
                "kind": "rule",
                "title": "Unmarked MLCC vs Ferrite Bead & Flex Cracks",
                "aliases": ["mlcc", "capacitor", "ferrite", "flex", "crack", "0402", "0603", "tan"],
                "text": json.dumps(mlcc),
                "raw": mlcc,
            }
        )

        # Index Markdown topology sections by heading
        sections = re.split(r"(?=^#{2,3}\s+)", self.topologies_md, flags=re.MULTILINE)
        for idx, sec in enumerate(sections):
            clean = sec.strip()
            if not clean:
                continue
            first_line = clean.splitlines()[0].lstrip("# ").strip()
            docs.append(
                {
                    "id": f"topology:{idx}",
                    "kind": "topology",
                    "title": first_line,
                    "aliases": [],
                    "text": clean,
                    "raw": clean,
                }
            )

        # Compute TF-IDF weights
        df: Counter = Counter()
        for doc in docs:
            tokens = _tokenize(doc["text"] + " " + doc["title"] + " " + " ".join(doc["aliases"]))
            doc["tf"] = Counter(tokens)
            for tok in set(tokens):
                df[tok] += 1

        n_docs = max(1, len(docs))
        self._idf = {tok: math.log((n_docs + 1) / (freq + 1)) + 1.0 for tok, freq in df.items()}

        for doc in docs:
            norm_sq = 0.0
            vec: Dict[str, float] = {}
            for tok, count in doc["tf"].items():
                w = (1.0 + math.log(count)) * self._idf.get(tok, 1.0)
                vec[tok] = w
                norm_sq += w * w
            doc["vec"] = vec
            doc["norm"] = math.sqrt(norm_sq) or 1.0

        self.documents = docs

    def decode_smd_resistor(self, code: str) -> Optional[Dict[str, Any]]:
        """Decode 3-digit, 4-digit, R/K/M-notation, zero-ohm, and EIA-96 SMD codes."""
        raw = (code or "").strip().upper()
        if not raw or len(raw) > 6:
            return None

        rules = self.smd_rules["resistor_decoding"]

        if raw in rules["zero_ohm_jumpers"]:
            return {"code": raw, "scheme": "zero_ohm", "ohms": 0.0, "formatted": "0 Ω (Jumper)"}

        # R / K / M decimal notation (e.g., 4R7, R10, 0R22, 4K7, 1M5)
        m_rkm = re.fullmatch(r"(\d*)([RKM])(\d+)", raw)
        if m_rkm:
            whole, unit, frac = m_rkm.groups()
            val = float(f"{whole or '0'}.{frac}")
            mult = {"R": 1.0, "K": 1e3, "M": 1e6}[unit]
            ohms = val * mult
            return {"code": raw, "scheme": "r_notation", "ohms": ohms, "formatted": format_ohms(ohms)}

        # EIA-96 (2 digits 01..96 + multiplier letter)
        m_eia = re.fullmatch(r"(\d{2})([A-Z])", raw)
        if m_eia:
            digits, letter = m_eia.groups()
            base = rules["eia96_table"].get(digits)
            mult = rules["eia96_multipliers"].get(letter)
            if base is not None and mult is not None:
                ohms = round(base * mult, 6)
                return {
                    "code": raw,
                    "scheme": "eia96_1pct",
                    "ohms": ohms,
                    "formatted": f"{format_ohms(ohms)} (±1% EIA-96)",
                }

        # 3-digit standard SMD resistor (e.g., 472 -> 4.7 kΩ)
        if re.fullmatch(r"\d{3}", raw):
            sig = int(raw[:2])
            exp = int(raw[2])
            ohms = sig * (10 ** exp)
            return {
                "code": raw,
                "scheme": "3_digit_5pct",
                "ohms": float(ohms),
                "formatted": f"{format_ohms(float(ohms))} (3-digit)",
            }

        # 4-digit precision SMD resistor (e.g., 5101 -> 5.1 kΩ)
        if re.fullmatch(r"\d{4}", raw):
            sig = int(raw[:3])
            exp = int(raw[3])
            ohms = sig * (10 ** exp)
            return {
                "code": raw,
                "scheme": "4_digit_1pct",
                "ohms": float(ohms),
                "formatted": f"{format_ohms(float(ohms))} (4-digit ±1%)",
            }

        return None

    def extract_smd_codes_from_text(self, text: str) -> List[Dict[str, Any]]:
        """Scan OCR hints / user notes for valid SMD resistor markings (avoiding IC part numbers)."""
        found: List[Dict[str, Any]] = []
        seen = set()
        ic_tokens = set()
        for ic in self.ic_data.get("ics", []):
            ic_tokens.add(ic["part"].upper())
            for alias in ic.get("aliases", []):
                ic_tokens.add(alias.upper())

        for tok in re.findall(r"\b[A-Za-z0-9]{2,5}\b", text or ""):
            up = tok.upper()
            if up in seen or up in ic_tokens:
                continue
            # Avoid common package sizes or voltage numbers being decoded as resistors
            if up in {"0201", "0402", "0603", "0805", "1206", "1117", "2596", "4056", "3608", "1584", "4015", "7805", "400V"}:
                continue
            decoded = self.decode_smd_resistor(up)
            if decoded:
                seen.add(up)
                found.append(decoded)
        return found

    def retrieve(self, query: str, top_k: int = 5) -> Dict[str, Any]:
        """Hybrid exact-alias + TF-IDF cosine retrieval for microscope OCR & visual descriptions."""
        q_tokens = _tokenize(query)
        q_lower = (query or "").lower()
        q_tf = Counter(q_tokens)

        q_vec: Dict[str, float] = {}
        q_norm_sq = 0.0
        for tok, count in q_tf.items():
            w = (1.0 + math.log(count)) * self._idf.get(tok, 1.0)
            q_vec[tok] = w
            q_norm_sq += w * w
        q_norm = math.sqrt(q_norm_sq) or 1.0

        scored: List[Tuple[float, Dict[str, Any]]] = []
        for doc in self.documents:
            dot = sum(w * doc["vec"].get(tok, 0.0) for tok, w in q_vec.items())
            cos = dot / (q_norm * doc["norm"])

            # Exact alias / substring boost for IC part numbers (e.g., AMS1117, TJA1050, TP4056)
            alias_boost = 0.0
            for alias in doc["aliases"]:
                if len(alias) >= 3 and alias in q_lower:
                    alias_boost = max(alias_boost, 1.25)
                elif len(alias) <= 2 and re.search(rf"\b{re.escape(alias)}\d+\b", q_lower):
                    alias_boost = max(alias_boost, 0.45)

            score = cos + alias_boost
            if score > 0.05:
                scored.append((score, doc))

        scored.sort(key=lambda x: x[0], reverse=True)
        matches = [
            {
                "id": d["id"],
                "kind": d["kind"],
                "title": d["title"],
                "score": round(s, 3),
                "excerpt": d["text"][:520],
            }
            for s, d in scored[:top_k]
        ]

        decoded_smd = self.extract_smd_codes_from_text(query)
        return {
            "query": query,
            "decoded_smd_codes": decoded_smd,
            "matches": matches,
        }


if __name__ == "__main__":
    kb = EEKnowledgeBase()
    print("EIA-96 01C ->", kb.decode_smd_resistor("01C"))
    print("EIA-96 69B ->", kb.decode_smd_resistor("69B"))
    print("3-digit 472 ->", kb.decode_smd_resistor("472"))
    print("R-notation 4R7 ->", kb.decode_smd_resistor("4R7"))
    res = kb.retrieve("AMS1117 3.3V regulator next to 472 resistor and 0402 tan MLCC on NMAX ABS CAN TJA1050", top_k=4)
    print("Retrieved:", json.dumps(res, indent=2))
