"""Graceful open-source GitHub EE skill & datasheet schema harvester.

Attempts shallow git clones of:
  - https://github.com/IxTechCrypto/kicad-skills.git
  - https://github.com/oaslananka/kicad-mcp-pro.git
  - https://github.com/nkorai/datasheet-schema.git
into `./external_ee_resources/`, recording live status in `harvest_manifest.json`
and never failing hard when running offline or in restricted network environments.
"""

from __future__ import annotations

import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List

RESOURCES_DIR = Path(__file__).resolve().parent
MANIFEST_PATH = RESOURCES_DIR / "harvest_manifest.json"

REPOS: List[Dict[str, str]] = [
    {
        "name": "kicad-skills",
        "url": "https://github.com/IxTechCrypto/kicad-skills.git",
        "purpose": "KiCad PCB DRC, clearance, power/signal integrity, and layout review rules",
    },
    {
        "name": "kicad-mcp-pro",
        "url": "https://github.com/oaslananka/kicad-mcp-pro.git",
        "purpose": "KiCad MCP PCB inspection, netlist/BOM auditing, and design rule automation",
    },
    {
        "name": "datasheet-schema",
        "url": "https://github.com/nkorai/datasheet-schema.git",
        "purpose": "Structured machine-readable electronic component datasheet JSON schemas",
    },
]


def harvest() -> Dict[str, object]:
    results = []
    for repo in REPOS:
        target = RESOURCES_DIR / repo["name"]
        entry = {**repo, "local_path": str(target), "status": "unknown", "detail": ""}

        if target.exists() and (target / ".git").exists():
            entry["status"] = "already_cloned"
            entry["detail"] = "Existing local clone preserved."
            results.append(entry)
            continue

        try:
            proc = subprocess.run(
                ["git", "clone", "--depth", "1", repo["url"], str(target)],
                capture_output=True,
                text=True,
                timeout=20,
                check=False,
            )
            if proc.returncode == 0:
                entry["status"] = "cloned"
                entry["detail"] = "Shallow clone succeeded."
            else:
                entry["status"] = "offline_fallback"
                entry["detail"] = (proc.stderr or proc.stdout or "git clone failed").strip()[:240]
        except Exception as exc:
            entry["status"] = "offline_fallback"
            entry["detail"] = str(exc)[:240]

        results.append(entry)

    manifest = {
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "repos": results,
        "synthesized_skill": ".agents/skills/ee-microscope-inspector/SKILL.md",
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


if __name__ == "__main__":
    out = harvest()
    for r in out["repos"]:
        print(f"[{r['status']}] {r['name']} -> {r['detail']}")
