import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv

from packshot.styles import DEFAULT_STYLE
from providers.base import ProviderError
from text_to_image import generate_product_image

load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env")

TEST_CASES = [
    {
        "slug": "haldi_powder",
        "title": "Haldi powder 100 g packaged spice in a red pouch",
        "facts": [
            {"key": "name", "value": "Haldi Powder", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "category", "value": "Packaged Spice", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "brand", "value": "", "source": "seller_text", "status": "missing", "alternatives": []},
            {"key": "specs", "value": {"weight": "100 g", "packaging": "red pouch"}, "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "colours", "value": ["red", "yellow"], "source": "seller_text", "status": "ok", "alternatives": []},
        ],
    },
    {
        "slug": "blue_cotton_kurta",
        "title": "Blue cotton kurta for men",
        "facts": [
            {"key": "name", "value": "Cotton Kurta for Men", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "category", "value": "Apparel", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "brand", "value": "", "source": "seller_text", "status": "missing", "alternatives": []},
            {"key": "specs", "value": {"material": "cotton", "gender": "men"}, "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "colours", "value": ["blue"], "source": "seller_text", "status": "ok", "alternatives": []},
        ],
    },
    {
        "slug": "brass_diya",
        "title": "Brass diya handicraft",
        "facts": [
            {"key": "name", "value": "Brass Diya", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "category", "value": "Handicraft", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "brand", "value": "", "source": "seller_text", "status": "missing", "alternatives": []},
            {"key": "specs", "value": {"material": "brass"}, "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "colours", "value": ["gold", "brass"], "source": "seller_text", "status": "ok", "alternatives": []},
        ],
    },
]


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Run text-only product image generation and CLIP alignment on 3 test cases."
    )
    parser.add_argument(
        "--style",
        default=DEFAULT_STYLE,
        help="Background style preset (default: studio_white)",
    )
    parser.add_argument(
        "--provider",
        default=None,
        help="Optional IMAGE_PROVIDER override (e.g. cloudflare_flux)",
    )
    args = parser.parse_args()

    if args.provider:
        os.environ["IMAGE_PROVIDER"] = args.provider

    out_dir = Path(__file__).resolve().parent / "outputs"
    out_dir.mkdir(parents=True, exist_ok=True)
    log_path = out_dir / "timing_log.jsonl"

    for case in TEST_CASES:
        print(f"=== {case['title']} ===")
        try:
            result = generate_product_image(facts=case["facts"], style=args.style)
        except (ProviderError, NotImplementedError, ValueError) as exc:
            message = getattr(exc, "message", str(exc))
            print(f"Generation failed for '{case['slug']}': {message}", file=sys.stderr)
            return 1

        out_path = out_dir / f"gen_{case['slug']}.png"
        out_path.write_bytes(result.image_bytes)

        entry = {
            "endpoint": "test_generate_image",
            "case": case["slug"],
            "provider": result.provider_name,
            "model": result.model_name,
            "style": args.style,
            "label": result.label,
            "alignment": result.alignment,
            "attempts_count": len(result.attempts),
            "flagged": result.flagged,
            "reason_codes": result.reason_codes,
            "seconds": result.seconds,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
        with log_path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry) + "\n")

        print(f"Saved:        {out_path}")
        print(f"Label:        {result.label}")
        print(f"Time:         {result.seconds:.3f}s")
        print(f"Alignment:    {json.dumps(result.alignment)}")
        print(f"Attempts:     {len(result.attempts)}")
        print(f"Flagged:      {result.flagged}")
        print(f"Reason codes: {result.reason_codes}")
        print()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
