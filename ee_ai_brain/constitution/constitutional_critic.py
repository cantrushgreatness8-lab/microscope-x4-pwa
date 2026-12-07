"""Anthropic-style Constitutional AI (CAI) Two-Pass Critique & Revise Verifier.

Provides:
1. Deterministic local constitutional rule audit (runs 100% offline with zero API calls)
   catching missing multimeter checks, missing HV/Li-ion safety warnings, unmarked MLCC
   value hallucinations, ferrite-bead false shorts, and glare/flux overconfidence.
2. Optional LLM secondary critique-and-revise pass (using google-genai or REST) that
   rewrites any speculative or unsafe claim against `ee_constitution.md` before returning
   final verified JSON to the microscope UI.
"""

from __future__ import annotations

import copy
import json
import re
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

CONSTITUTION_PATH = Path(__file__).resolve().parent / "ee_constitution.md"

_HV_KEYWORDS = re.compile(
    r"\b(400v|450v|320v|340v|230v|240v|120v|mains|smps|primary|hot side|bridge rectifier|bulk cap|ac input|high voltage|li-?ion|lipo|18650|battery cell)\b",
    re.IGNORECASE,
)
_AUTO_SAFETY_KEYWORDS = re.compile(
    r"\b(abs|nmax|ecu|airbag|bcm|can-?bus|tja1050|automotive|inverter|3-phase)\b",
    re.IGNORECASE,
)
_GLARE_FLUX_KEYWORDS = re.compile(
    r"\b(glare|specular|ring-?led|reflection|shiny|amber|rosin|flux)\b",
    re.IGNORECASE,
)
_OBSCURED_KEYWORDS = re.compile(
    r"\b(scratched|obscured|blurred|partial|faded|illegible|unreadable|missing digit)\b",
    re.IGNORECASE,
)
_MLCC_VALUE_HALLUCINATION_RE = re.compile(
    r"\b(\d+(?:\.\d+)?\s*(?:uf|µf|nf|pf))\b",
    re.IGNORECASE,
)
_FERRITE_KEYWORDS = re.compile(r"\b(ferrite|fb\d*)\b", re.IGNORECASE)


def load_constitution(path: Path = CONSTITUTION_PATH) -> str:
    return path.read_text(encoding="utf-8")


def audit_diagnosis_deterministic(
    draft: Dict[str, Any],
    context_text: str = "",
) -> Tuple[List[str], Dict[str, Any]]:
    """Run deterministic constitutional checks and auto-patch critical omissions."""
    revised = copy.deepcopy(draft)
    violations: List[str] = []

    combined_ctx = f"{context_text}\n{json.dumps(draft, ensure_ascii=False)}"

    # Ensure required top-level schema keys exist
    revised.setdefault("components_detected", [])
    revised.setdefault("defects_found", [])
    revised.setdefault("macro_circuit_impact", "")
    revised.setdefault("multimeter_verification_steps", [])
    revised.setdefault("safety_warnings", [])

    # Rule 3: Topology-first reasoning
    if not str(revised.get("macro_circuit_impact", "")).strip():
        violations.append("Rule 3: Missing macro_circuit_impact explaining effect on the wider circuit rail/bus.")
        revised["macro_circuit_impact"] = (
            "Verify how this local component connects to its parent power rail or signal bus before replacing parts."
        )

    # Rule 4: Concrete multimeter verification steps mandatory
    steps = revised.get("multimeter_verification_steps") or []
    has_meter_word = any(
        re.search(r"\b(multimeter|diode|continuity|resistance|ohm|Ω|voltage|ipa|thermal|lcr)\b", str(s), re.I)
        for s in steps
    )
    if not steps or not has_meter_word:
        violations.append("Rule 4: Missing concrete multimeter (diode/continuity/resistance) bench verification steps.")
        revised["multimeter_verification_steps"] = list(steps) + [
            "De-energize the board and verify resistance/continuity and diode-mode drops across the suspected pads with a multimeter before rework."
        ]

    # Rule 5: High-Voltage & Li-ion safety warnings mandatory when triggered
    if _HV_KEYWORDS.search(combined_ctx):
        warnings_blob = " ".join(str(w) for w in revised.get("safety_warnings", []))
        if not re.search(r"\b(discharge|unplug|5v|high[- ]?voltage|lethal|mains|li-?ion|shorted cell)\b", warnings_blob, re.I):
            violations.append("Rule 5: High-voltage/SMPS/Li-ion context detected without explicit discharge/isolation safety warning.")
            revised["safety_warnings"].insert(
                0,
                "HIGH-VOLTAGE / BATTERY SAFETY HAZARD: Disconnect mains/battery power first. On SMPS primary (>50V DC / 400V bulk caps), verify <5V DC with a CAT-III meter and discharge via a power resistor before probing. On Li-ion packs, isolate cells to prevent thermal runaway.",
            )

    # Rule 8: Thermal & Rework Protection when hot air is recommended near sensitive parts
    steps_blob = " ".join(str(s) for s in revised.get("multimeter_verification_steps", []))
    if re.search(r"\b(hot[- ]?air|reflow|rework)\b", steps_blob, re.I):
        warnings_blob = " ".join(str(w) for w in revised.get("safety_warnings", []))
        if not re.search(r"\b(kapton|shield|plastic|connector|mems|camera|thermal|airflow)\b", warnings_blob, re.I):
            violations.append("Rule 8: Hot-air/reflow recommended without thermal shielding warning for nearby plastic connectors, MEMS mics, or adjacent passives.")
            revised["safety_warnings"].append(
                "THERMAL PROTECTION (Rule 8): Shield nearby plastic connectors, MEMS microphones, cameras, and adjacent 0201/0402 passives with Kapton tape/foil before using hot air."
            )

    # Rule 8b: Automotive / ABS / ECU safety-critical notice
    if _AUTO_SAFETY_KEYWORDS.search(combined_ctx):
        warnings_blob = " ".join(str(w) for w in revised.get("safety_warnings", []))
        if not re.search(r"\b(oem|datasheet|bench|safety-critical|conformal|vehicle)\b", warnings_blob, re.I):
            violations.append("Rule 8: Safety-critical automotive ECU/ABS context missing bench validation & OEM verification warning.")
            revised["safety_warnings"].append(
                "SAFETY-CRITICAL AUTOMOTIVE MODULE: Verify pinouts against OEM documentation, reapply conformal coating after rework, and perform full bench power/CAN/load testing before returning to vehicle service."
            )

    # Rule 2: Glare & Rosin Flux awareness
    if _GLARE_FLUX_KEYWORDS.search(context_text):
        full_out = json.dumps(revised, ensure_ascii=False)
        if not re.search(r"\b(ipa|isopropyl|clean|angle|lighting|glare|flux|continuity)\b", full_out, re.I):
            violations.append("Rule 2: Potential ring-LED glare or amber rosin flux present without IPA cleaning & lighting-angle verification step.")
            revised["multimeter_verification_steps"].insert(
                0,
                "Clean flux residue with 99% IPA, re-inspect under dimmed/angled lighting to rule out ring-LED glare, and confirm any suspected bridge with multimeter continuity (<1 Ω).",
            )

    # Rule 1: Zero hallucination on obscured/scratched markings
    if _OBSCURED_KEYWORDS.search(context_text):
        for comp in revised.get("components_detected", []):
            conf = float(comp.get("confidence", 0.5))
            decoded = str(comp.get("decoded_value", ""))
            if conf > 0.85 and not re.search(r"\b(unconfirmed|possible|probable|variant|obscured|scratched)\b", decoded, re.I):
                violations.append(f"Rule 1: Overconfident decoding ({conf:.2f}) on obscured/scratched marking for {comp.get('designator')}.")
                comp["confidence"] = 0.6
                comp["decoded_value"] = f"{decoded} (UNCONFIRMED — marking obscured; clean with IPA & verify electrically)"

    # Rule 6: Unmarked MLCC capacitance hallucination check
    for comp in revised.get("components_detected", []):
        marking = str(comp.get("marking", "")).lower()
        decoded = str(comp.get("decoded_value", ""))
        if ("unmarked" in marking or marking == "") and re.search(r"\b(mlcc|capacitor)\b", decoded, re.I):
            if _MLCC_VALUE_HALLUCINATION_RE.search(decoded) and "schematic" not in decoded.lower():
                violations.append(f"Rule 6: Hallucinated capacitance value on unmarked MLCC {comp.get('designator')}.")
                comp["decoded_value"] = "Unmarked MLCC capacitor (capacitance cannot be read optically — measure out-of-circuit with LCR meter)"

    # Rule 7: Ferrite bead vs MLCC false-short guard
    if _FERRITE_KEYWORDS.search(combined_ctx):
        for defect in revised.get("defects_found", []):
            exp = str(defect.get("explanation", ""))
            if re.search(r"\bferrite\b|\bfb\d+\b", exp, re.I) and re.search(r"\bshorted capacitor|shorted mlcc\b", exp, re.I):
                violations.append("Rule 7: Confused healthy 0 Ω ferrite bead with a shorted MLCC.")
                defect["severity"] = "info"
                defect["explanation"] = (
                    "Matte dark component is a series ferrite bead (FB), which normally reads <1 Ω DC end-to-end. "
                    "Test from either end to GND to check for an actual rail short."
                )

    revised["constitutional_audit"] = {
        "passed_initial_pass": len(violations) == 0,
        "violations_caught": violations,
        "rules_enforced": 10,
    }
    return violations, revised


def critique_and_revise(
    draft_diagnosis: Dict[str, Any],
    context_text: str = "",
    llm_revise_fn: Optional[Callable[[str, str], Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Execute full Constitutional AI critique-and-revise pass.

    1. Runs deterministic rule audit immediately.
    2. If `llm_revise_fn` is provided (live Gemini secondary pass), invokes the LLM
       critic with `ee_constitution.md` + draft JSON + any detected violations to
       produce a cleanly rewritten JSON diagnosis, then re-verifies deterministically.
    """
    violations, patched = audit_diagnosis_deterministic(draft_diagnosis, context_text=context_text)

    if llm_revise_fn is not None:
        constitution_text = load_constitution()
        critic_prompt = (
            "You are an Anthropic-style Constitutional AI Safety & Accuracy Critic for an Electrical Engineering microscope.\n"
            "Review the DRAFT DIAGNOSIS against ALL 10 RULES of the EE Constitution below.\n"
            "Rewrite any hallucinated marking, fabricated unmarked MLCC capacitance, glare/flux false-positive, "
            "missing macro circuit impact, missing multimeter step, or missing HV/Li-ion/automotive safety warning.\n"
            "Preserve the exact JSON schema keys: components_detected, defects_found, macro_circuit_impact, "
            "multimeter_verification_steps, safety_warnings.\n\n"
            f"=== EE CONSTITUTION ===\n{constitution_text}\n\n"
            f"=== BENCH CONTEXT ===\n{context_text}\n\n"
            f"=== PRE-AUDIT FLAGS ===\n{json.dumps(violations)}\n\n"
            f"=== DRAFT DIAGNOSIS JSON ===\n{json.dumps(patched, indent=2)}\n\n"
            "Return ONLY the verified, revised JSON object."
        )
        try:
            llm_revised = llm_revise_fn(critic_prompt, constitution_text)
            if isinstance(llm_revised, dict):
                post_violations, final_checked = audit_diagnosis_deterministic(llm_revised, context_text=context_text)
                final_checked["constitutional_audit"]["llm_critic_ran"] = True
                final_checked["constitutional_audit"]["post_critic_violations"] = post_violations
                return final_checked
        except Exception as exc:
            patched["constitutional_audit"]["llm_critic_ran"] = False
            patched["constitutional_audit"]["llm_critic_error"] = str(exc)
            return patched

    patched["constitutional_audit"]["llm_critic_ran"] = False
    return patched


if __name__ == "__main__":
    sample_bad_draft = {
        "components_detected": [
            {"designator": "C12", "package": "0402", "marking": "unmarked", "decoded_value": "10uF MLCC capacitor", "confidence": 0.95}
        ],
        "defects_found": [
            {"type": "short", "severity": "fail", "bounding_box": [100, 100, 200, 200], "explanation": "Primary 400V SMPS cap area looks faulty."}
        ],
        "macro_circuit_impact": "",
        "multimeter_verification_steps": [],
        "safety_warnings": [],
    }
    verified = critique_and_revise(sample_bad_draft, context_text="400V SMPS primary side unmarked 0402 cap with ring-LED glare")
    print(json.dumps(verified, indent=2))
