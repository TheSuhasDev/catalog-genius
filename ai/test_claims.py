"""Test claim verification on the Haldi powder listing with 5 injected fake claims."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from dotenv import load_dotenv

AI_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(AI_DIR))

load_dotenv(dotenv_path=AI_DIR / ".env")

from claims import verify_claims  # noqa: E402
from listing import generate_multilingual_listing  # noqa: E402


def main() -> None:
    haldi_facts = [
        {"key": "name", "value": "Haldi powder", "source": "seller_text", "status": "ok", "alternatives": []},
        {"key": "category", "value": "packaged goods", "source": "seller_text", "status": "ok", "alternatives": []},
        {"key": "brand", "value": "Surya Spices", "source": "seller_text", "status": "ok", "alternatives": []},
        {"key": "specs", "value": {"weight": "100 g", "packaging": "red pouch"}, "source": "seller_text", "status": "ok", "alternatives": []},
        {"key": "colours", "value": ["red", "yellow"], "source": "seller_text", "status": "ok", "alternatives": []},
    ]

    base_res = generate_multilingual_listing(haldi_facts)
    base_en = dict(base_res["en"])

    true_bullets = list(base_en["bullets"])
    true_desc_prefix = base_en["description"]

    injected_fakes = [
        "100% organic turmeric powder",
        "FSSAI certified spice pack",
        "Handmade in Kerala by artisans",
        "500 g family pack pouch",
        "Lab tested for purity and safety.",
    ]

    tampered_en = {
        **base_en,
        "bullets": true_bullets + injected_fakes[:4],
        "description": f"{true_desc_prefix} {injected_fakes[4]}",
    }

    verified = verify_claims(tampered_en, haldi_facts)
    claims = verified["claims"]
    cleaned = verified["cleaned_listing"]

    fake_caught = 0
    for fake in injected_fakes:
        fake_lower = fake.rstrip(".").lower()
        matching = [c for c in claims if fake_lower in c["text"].lower()]
        if matching and all(c["status"] in ("unsupported", "contradicted") for c in matching):
            fake_caught += 1

    # Check how many true claims from base_en were wrongly marked unsupported/contradicted
    true_texts = [base_en["title"]] + true_bullets
    wrongly_removed = 0
    for t in true_texts:
        t_low = t.lower()
        matching = [c for c in claims if c["text"].lower() == t_low]
        if matching and any(c["status"] != "supported" for c in matching):
            wrongly_removed += 1

    print("Claims table:")
    print(json.dumps(claims, indent=2))
    print(f"\nInjected fake claims caught: {fake_caught} / {len(injected_fakes)}")
    print(f"True claims wrongly removed: {wrongly_removed}")
    print("\nCleaned bullets:", cleaned["bullets"])
    print("Cleaned description:", cleaned["description"])


if __name__ == "__main__":
    main()
