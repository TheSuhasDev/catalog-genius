"""Generate a generic-AI drift example from apple facts and compare fidelity against an anchored packshot."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from dotenv import load_dotenv

AI_DIR = Path(__file__).resolve().parent
ROOT_DIR = AI_DIR.parent
sys.path.insert(0, str(AI_DIR))

load_dotenv(dotenv_path=AI_DIR / ".env")

from fidelity import check_fidelity  # noqa: E402
from packshot.composite import compose_packshot  # noqa: E402
from providers.factory import get_image_provider  # noqa: E402


def main() -> None:
    source_path = ROOT_DIR / "red-apple-isolated-clipping-path-19130134.jpg"
    if not source_path.exists():
        raise FileNotFoundError(f"Source apple image not found at {source_path}")

    outputs_dir = AI_DIR / "outputs"
    outputs_dir.mkdir(parents=True, exist_ok=True)
    source_bytes = source_path.read_bytes()

    # 1. Anchored packshot (or reuse cached packshot image in outputs if already generated)
    anchored_path = outputs_dir / "apple_anchored_packshot.png"
    if anchored_path.exists():
        anchored_bytes = anchored_path.read_bytes()
    else:
        packshot_res = compose_packshot(source_bytes, category="Fruit", style="studio_white")
        anchored_bytes = packshot_res.image_bytes
        anchored_path.write_bytes(anchored_bytes)

    anchored_fidelity = check_fidelity(source_bytes, anchored_bytes)

    # 2. Simulated generic AI regeneration from the apple facts only
    apple_facts = [
        {"key": "name", "value": "Red apple", "source": "vision", "status": "ok"},
        {"key": "category", "value": "Fruit", "source": "vision", "status": "ok"},
        {"key": "colours", "value": ["red"], "source": "vision", "status": "ok"},
    ]
    drift_prompt = (
        "Clean product studio photograph of a fresh red apple, Fruit, red colour, "
        "on a white seamless studio backdrop with soft diffused lighting."
    )
    drift_path = outputs_dir / "apple_drift_ai.png"
    if drift_path.exists():
        drift_bytes = drift_path.read_bytes()
    else:
        provider = get_image_provider()
        drift_bytes = provider.generate_image(drift_prompt, size=(1024, 1024))
        drift_path.write_bytes(drift_bytes)

    drift_fidelity = check_fidelity(source_bytes, drift_bytes)

    report = {
        "source_image": str(source_path.name),
        "apple_facts": apple_facts,
        "anchored_packshot": {
            "path": str(anchored_path.relative_to(ROOT_DIR)),
            "fidelity": anchored_fidelity,
        },
        "generic_ai_drift": {
            "path": str(drift_path.relative_to(ROOT_DIR)),
            "prompt": drift_prompt,
            "fidelity": drift_fidelity,
        },
    }
    report_path = outputs_dir / "fidelity_drift_report.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print("Anchored packshot fidelity:", json.dumps(anchored_fidelity, indent=2))
    print("Generic AI drift fidelity:", json.dumps(drift_fidelity, indent=2))
    print(f"Saved report to {report_path}")


if __name__ == "__main__":
    main()
