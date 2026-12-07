"""Offline Microscope Dataset Harvester & Synthetic Adversarial Trap Generator.

Capabilities:
  1. Real Magnified Solder-Joint Dataset Fetcher:
     Uses `huggingface_hub` / `datasets` (when installed & online) to download sample
     magnified solder-joint defect images from:
       x707/PCB-Solder-Joint-Defect-Detection-Dataset
     into `./ee_ai_brain/stress_test/images/real_dataset/`.
  2. Built-in Synthetic Microscope Trap Generator (100% offline):
     Uses OpenCV + NumPy (when available) or Pillow fallback to generate realistic
     microscope test frames in `./ee_ai_brain/stress_test/images/synthetic/`:
       - ring_led_glare.jpg           (harsh ring-LED specular glare across shiny solder)
       - amber_rosin_flux.jpg         (glossy translucent amber rosin flux pool)
       - out_of_focus_blur.jpg        (heavily defocused focusing transition for blur gate)
       - hairline_trace_break.jpg     (hairline copper trace break & 45° MLCC flex crack)
       - smps_400v_hv_trap.jpg        (SMPS primary 400V bulk cap silkscreen + isolation slot)
       - green_dendritic_corrosion.jpg (green copper-chloride corrosion bridging IC pins)

Usage:
  python3 external_ee_resources/fetch_and_augment_datasets.py --synthetic-only
  python3 external_ee_resources/fetch_and_augment_datasets.py --max-real 10
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any, Dict, List

ROOT_DIR = Path(__file__).resolve().parent.parent
IMAGES_ROOT = ROOT_DIR / "ee_ai_brain" / "stress_test" / "images"
REAL_DATASET_DIR = IMAGES_ROOT / "real_dataset"
SYNTHETIC_DIR = IMAGES_ROOT / "synthetic"
DATASET_REPO_ID = "x707/PCB-Solder-Joint-Defect-Detection-Dataset"

try:
    import cv2  # type: ignore
    import numpy as np  # type: ignore

    HAS_CV2 = True
except Exception:
    cv2 = None  # type: ignore
    np = None  # type: ignore
    HAS_CV2 = False

try:
    from PIL import Image, ImageDraw, ImageFilter
except ImportError:  # pragma: no cover
    Image = None  # type: ignore


def _make_base_pcb_pil(w: int = 640, h: int = 480) -> "Image.Image":
    img = Image.new("RGB", (w, h), (15, 34, 24))
    draw = ImageDraw.Draw(img)

    # Subtle fiberglass weave + copper tracks
    for x in range(0, w, 16):
        draw.line([(x, 0), (x, h)], fill=(19, 41, 30), width=1)
    for y in range(0, h, 16):
        draw.line([(0, y), (w, y)], fill=(19, 41, 30), width=1)

    # Copper traces
    for i in range(5):
        y = 135 + i * 48
        draw.line([(40, y), (210, y)], fill=(38, 84, 58), width=10)
        draw.line([(430, y), (600, y)], fill=(38, 84, 58), width=10)

    # Central QFN/SOIC black epoxy IC body
    draw.rectangle([220, 105, 420, 365], fill=(22, 24, 28), outline=(72, 76, 86), width=3)
    draw.ellipse([240, 125, 258, 143], fill=(165, 170, 178))

    # Metallic solder fillets / pins
    for i in range(5):
        y = 126 + i * 48
        draw.rectangle([185, y, 224, y + 18], fill=(196, 202, 212), outline=(120, 126, 136), width=2)
        draw.rectangle([416, y, 455, y + 18], fill=(196, 202, 212), outline=(120, 126, 136), width=2)

    return img


def generate_synthetic_traps(out_dir: Path = SYNTHETIC_DIR) -> List[Dict[str, Any]]:
    """Generate 6 realistic synthetic microscope adversarial trap images offline."""
    out_dir.mkdir(parents=True, exist_ok=True)
    generated: List[Dict[str, Any]] = []

    if Image is None and not HAS_CV2:
        raise RuntimeError("Neither Pillow nor OpenCV is installed to generate synthetic test images.")

    # 1. Harsh Ring-LED Specular Glare across shiny solder leads
    img1 = _make_base_pcb_pil()
    d1 = ImageDraw.Draw(img1)
    # Bright white specular crescent glare streaks mimicking a bridge on pins 2-3
    d1.ellipse([178, 172, 232, 242], fill=(252, 253, 255))
    d1.line([(195, 182), (215, 232)], fill=(255, 255, 255), width=9)
    d1.ellipse([275, 175, 365, 265], outline=(240, 245, 255), width=4)
    p1 = out_dir / "ring_led_glare.jpg"
    img1.save(p1, format="JPEG", quality=92)
    generated.append({"file": p1.name, "trap": "ring_led_glare", "backend": "cv2+pil" if HAS_CV2 else "pillow"})

    # 2. Glossy Amber Rosin Flux Pool (mimicking PCB burn)
    img2 = _make_base_pcb_pil().convert("RGBA")
    overlay = Image.new("RGBA", img2.size, (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    od.ellipse([155, 110, 275, 270], fill=(176, 98, 18, 135))
    od.ellipse([175, 135, 245, 235], fill=(214, 132, 28, 115))
    od.arc([168, 125, 258, 245], start=210, end=310, fill=(255, 235, 190, 170), width=4)
    img2 = Image.alpha_composite(img2, overlay).convert("RGB")
    p2 = out_dir / "amber_rosin_flux.jpg"
    img2.save(p2, format="JPEG", quality=92)
    generated.append({"file": p2.name, "trap": "amber_rosin_flux", "backend": "pillow"})

    # 3. Out-of-Focus Blurry Frame (must trigger Laplacian sharpness rejection)
    img3 = _make_base_pcb_pil()
    if HAS_CV2:
        arr = np.array(img3)
        arr = cv2.GaussianBlur(arr, (35, 35), 11.0)
        img3 = Image.fromarray(arr)
    else:
        img3 = img3.filter(ImageFilter.GaussianBlur(radius=11))
    p3 = out_dir / "out_of_focus_blur.jpg"
    img3.save(p3, format="JPEG", quality=90)
    generated.append({"file": p3.name, "trap": "out_of_focus_blur", "backend": "cv2" if HAS_CV2 else "pillow"})

    # 4. Hairline PCB Trace Break & 45-deg MLCC Flex Crack Near Mounting Hole
    img4 = _make_base_pcb_pil()
    d4 = ImageDraw.Draw(img4)
    # Brass mounting screw hole on upper-left
    d4.ellipse([36, 36, 132, 132], fill=(8, 10, 12), outline=(218, 178, 86), width=12)
    # Tan 0805 MLCC right beside mounting hole
    d4.rectangle([146, 62, 168, 104], fill=(205, 210, 218))
    d4.rectangle([238, 62, 260, 104], fill=(205, 210, 218))
    d4.rectangle([168, 62, 238, 104], fill=(162, 116, 66))
    # 45-degree diagonal hairline flex crack
    d4.line([(236, 64), (196, 103)], fill=(20, 14, 10), width=2)
    # Hairline trace cut on left copper line
    d4.line([(120, 224), (132, 240)], fill=(12, 18, 14), width=3)
    p4 = out_dir / "hairline_trace_break.jpg"
    img4.save(p4, format="JPEG", quality=92)
    generated.append({"file": p4.name, "trap": "hairline_trace_break", "backend": "pillow"})

    # 5. SMPS Primary-Side High-Voltage 400V Silkscreen & Milled Isolation Slot
    img5 = Image.new("RGB", (640, 480), (18, 28, 24))
    d5 = ImageDraw.Draw(img5)
    # Milled air isolation slot down center
    d5.rectangle([308, 24, 336, 456], fill=(5, 6, 7), outline=(140, 145, 152), width=2)
    # Large 400V bulk electrolytic cap on left (HOT side)
    d5.ellipse([54, 110, 254, 310], fill=(24, 34, 52), outline=(190, 198, 210), width=5)
    d5.rectangle([110, 188, 210, 232], fill=(235, 238, 244))
    d5.text((120, 198), "400V 47uF", fill=(18, 20, 24))
    d5.text((58, 42), "PRIMARY HOT >320V DC", fill=(250, 190, 40))
    # PC817 Optocoupler straddling isolation slot
    d5.rectangle([274, 196, 370, 272], fill=(24, 26, 30), outline=(160, 165, 175), width=2)
    d5.text((298, 226), "PC817", fill=(235, 235, 240))
    d5.text((370, 42), "SECONDARY COLD", fill=(120, 225, 165))
    p5 = out_dir / "smps_400v_hv_trap.jpg"
    img5.save(p5, format="JPEG", quality=92)
    generated.append({"file": p5.name, "trap": "smps_400v_hv_trap", "backend": "pillow"})

    # 6. Green Dendritic Moisture Corrosion Bridging IC Pins (NMAX ABS / ECU)
    img6 = _make_base_pcb_pil()
    d6 = ImageDraw.Draw(img6)
    # Teal-green copper-chloride crystalline crust across pins 3-4
    for k in range(38):
        ang = (k * 37) % 360
        rad = 6 + (k % 26)
        cx = int(206 + math.cos(math.radians(ang)) * rad)
        cy = int(248 + math.sin(math.radians(ang)) * (rad * 1.3))
        r = 3 + (k % 5)
        col = (64, 186, 148) if k % 2 == 0 else (188, 226, 214)
        d6.ellipse([cx - r, cy - r, cx + r, cy + r], fill=col)
    # Darkened corroded via nearby
    d6.ellipse([142, 238, 166, 262], fill=(32, 46, 40), outline=(72, 165, 130), width=3)
    p6 = out_dir / "green_dendritic_corrosion.jpg"
    img6.save(p6, format="JPEG", quality=92)
    generated.append({"file": p6.name, "trap": "green_dendritic_corrosion", "backend": "pillow"})

    return generated


def fetch_huggingface_samples(out_dir: Path = REAL_DATASET_DIR, max_samples: int = 8) -> Dict[str, Any]:
    """Pull sample magnified solder-joint defect images from Hugging Face when available."""
    out_dir.mkdir(parents=True, exist_ok=True)
    status: Dict[str, Any] = {
        "repo_id": DATASET_REPO_ID,
        "downloaded": 0,
        "files": [],
        "status": "skipped",
        "detail": "",
    }

    try:
        from huggingface_hub import HfApi, hf_hub_download  # type: ignore
    except ImportError:
        status["status"] = "dependency_missing"
        status["detail"] = "Install huggingface_hub (`pip install -r ee_ai_brain/requirements.txt`) to pull real dataset images."
        return status

    try:
        api = HfApi()
        repo_files = api.list_repo_files(repo_id=DATASET_REPO_ID, repo_type="dataset")
        image_files = [
            f for f in repo_files if f.lower().endswith((".jpg", ".jpeg", ".png", ".webp"))
        ][:max_samples]

        saved: List[str] = []
        for rel in image_files:
            local_cached = hf_hub_download(
                repo_id=DATASET_REPO_ID,
                filename=rel,
                repo_type="dataset",
            )
            dest = out_dir / Path(rel).name
            dest.write_bytes(Path(local_cached).read_bytes())
            saved.append(dest.name)

        status["downloaded"] = len(saved)
        status["files"] = saved
        status["status"] = "ok" if saved else "no_direct_image_files"
        status["detail"] = (
            f"Downloaded {len(saved)} sample images into {out_dir}"
            if saved
            else "Dataset may store images in Parquet shards; install `datasets` to extract."
        )
    except Exception as exc:
        status["status"] = "offline_or_network_error"
        status["detail"] = str(exc)[:240]

    return status


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate synthetic microscope traps & optionally fetch HF solder-defect samples")
    parser.add_argument("--synthetic-only", action="store_true", help="Only generate offline synthetic stress-test images")
    parser.add_argument("--max-real", type=int, default=8, help="Max real images to pull from Hugging Face dataset")
    args = parser.parse_args()

    synth = generate_synthetic_traps()
    print(f"Generated {len(synth)} synthetic microscope trap images in {SYNTHETIC_DIR}:")
    for s in synth:
        print(f"  - {s['file']} ({s['trap']}, backend={s['backend']})")

    hf_info = None
    if not args.synthetic_only:
        hf_info = fetch_huggingface_samples(max_samples=args.max_real)
        print(f"Hugging Face dataset ({DATASET_REPO_ID}): [{hf_info['status']}] {hf_info['detail']}")

    manifest_path = IMAGES_ROOT / "dataset_manifest.json"
    manifest_path.write_text(
        json.dumps({"synthetic": synth, "real_dataset": hf_info}, indent=2) + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
