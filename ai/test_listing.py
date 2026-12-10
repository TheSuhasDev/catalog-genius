import argparse
import json
import logging
import sys
import time
from pathlib import Path

from dotenv import load_dotenv

from listing import LISTING_FIELDS, generate_multilingual_listing, postprocess_listing
from providers.base import ProviderError

load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env")
logging.basicConfig(level=logging.INFO, format="%(levelname)s:%(name)s:%(message)s")

TEST_CASES = [
    {
        "slug": "haldi_powder_branded",
        "title": "Haldi powder 100 g with a brand",
        "facts": [
            {"key": "name", "value": "Haldi Powder", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "category", "value": "Packaged Spice", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "brand", "value": "Surya Spices", "source": "ocr", "status": "ok", "alternatives": []},
            {"key": "specs", "value": {"weight": "100 g", "packaging": "red pouch"}, "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "colours", "value": ["red", "yellow"], "source": "vision", "status": "ok", "alternatives": []},
        ],
    },
    {
        "slug": "blue_cotton_kurta",
        "title": "Blue cotton kurta for men",
        "facts": [
            {"key": "name", "value": "Cotton Kurta for Men", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "category", "value": "Apparel", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "brand", "value": "VastraCraft", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "specs", "value": {"material": "cotton", "gender": "men"}, "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "colours", "value": ["blue"], "source": "vision", "status": "ok", "alternatives": []},
        ],
    },
    {
        "slug": "brass_diya",
        "title": "Brass diya",
        "facts": [
            {"key": "name", "value": "Brass Diya", "source": "vision", "status": "ok", "alternatives": []},
            {"key": "category", "value": "Handicraft", "source": "vision", "status": "ok", "alternatives": []},
            {"key": "brand", "value": "KalaKriti", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "specs", "value": {"material": "brass"}, "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "colours", "value": ["gold", "brass"], "source": "vision", "status": "ok", "alternatives": []},
        ],
    },
    {
        "slug": "missing_brand_tea",
        "title": "Product with a missing brand",
        "facts": [
            {"key": "name", "value": "Assam Loose Leaf Black Tea", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "category", "value": "Beverages", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "brand", "value": "", "source": "vision", "status": "missing", "alternatives": []},
            {"key": "specs", "value": {"weight": "250 g"}, "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "colours", "value": ["black", "brown"], "source": "vision", "status": "ok", "alternatives": []},
        ],
    },
    {
        "slug": "conflicted_weight_almonds",
        "title": "Product with a conflicted weight",
        "facts": [
            {"key": "name", "value": "Whole Raw Almonds", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "category", "value": "Dry Fruits", "source": "seller_text", "status": "ok", "alternatives": []},
            {"key": "brand", "value": "NutriHarvest", "source": "ocr", "status": "ok", "alternatives": []},
            {
                "key": "weight",
                "value": "200 g",
                "source": "seller_text",
                "status": "conflicted",
                "alternatives": [{"value": "100 g", "source": "ocr"}],
            },
            {"key": "colours", "value": ["brown"], "source": "vision", "status": "ok", "alternatives": []},
        ],
    },
]


def test_postprocess_tags() -> None:
    assert postprocess_listing({"tags": [" Surya_Spices ", "surya spices", "Haldi_Powder", "red_pouch", "100_g", "spice", "turmeric", "yellow", "extra"]}, "en")["tags"] == ["surya spices", "haldi powder", "red pouch", "100 g", "spice", "turmeric", "yellow", "extra"]


def verify_all_fields_filled(result: dict) -> None:
    for lang in ("en", "hi", "kn"):
        block = result.get(lang)
        assert isinstance(block, dict), f"Missing '{lang}' listing"
        for field in LISTING_FIELDS:
            val = block.get(field)
            assert val not in (None, "", [], {}), f"{lang}.{field} is empty"
        assert len(block["bullets"]) == len(result["en"]["bullets"]), f"{lang} bullet count mismatch"


def main() -> int:
    parser = argparse.ArgumentParser(description="Run multilingual listing generator on 5 test sets.")
    parser.add_argument(
        "--pause",
        type=float,
        default=50.0,
        help="Seconds to pause between test cases to respect free-tier RPM limits (default: 50.0)",
    )
    parser.add_argument(
        "--start-from",
        type=int,
        default=0,
        help="0-based index of test case to start from",
    )
    parser.add_argument(
        "--only",
        default=None,
        help="Run only one test case by slug (e.g. haldi_powder_branded)",
    )
    args = parser.parse_args()

    out_dir = Path(__file__).resolve().parent / "outputs"
    out_dir.mkdir(parents=True, exist_ok=True)

    if args.only:
        selected_cases = [c for c in TEST_CASES if c["slug"] == args.only]
        if not selected_cases:
            print(f"Error: Unknown test slug '{args.only}'", file=sys.stderr)
            return 1
    else:
        selected_cases = TEST_CASES[args.start_from :]
    for idx, case in enumerate(selected_cases):
        if idx > 0 and args.pause > 0:
            time.sleep(args.pause)
        print(f"=== {case['title']} ({case['slug']}) ===")
        try:
            result = generate_multilingual_listing(case["facts"])
        except (ProviderError, ValueError) as exc:
            status = getattr(exc, "status_code", 500)
            message = getattr(exc, "message", str(exc))
            print(f"Listing generation failed ({status}): {message}", file=sys.stderr)
            return 1

        verify_all_fields_filled(result)

        if case["slug"] == "conflicted_weight_almonds":
            assert "weight" in result["omitted_facts"], "Expected 'weight' in omitted_facts"

        out_path = out_dir / f"listing_{case['slug']}.json"
        out_path.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")

        print(f"Saved:      {out_path}")
        print(f"Providers:  {json.dumps(result.get('providers'))}")
        print(f"Cached:     {json.dumps(result.get('cached'))}")
        print(f"Timings:    {json.dumps(result.get('timings'))}")
        print(f"Usage:      {json.dumps(result.get('usage'))}")
        print(f"Self-check: {json.dumps(result.get('self_check'))}")
        print(json.dumps(result, indent=2, ensure_ascii=False))
        print()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
