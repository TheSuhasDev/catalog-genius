import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv

from packshot.styles import build_background_prompt, list_styles
from providers.base import ProviderError
from providers.factory import get_image_provider

load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env")


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", value.strip().lower()).strip("_")
    return slug or "product"


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Generate one background per preset style for a category and log timings."
    )
    parser.add_argument(
        "category",
        nargs="?",
        default="packaged goods",
        help="Product category (e.g. 'packaged goods', 'apparel', 'handicraft')",
    )
    parser.add_argument(
        "--provider",
        default=None,
        help="Optional IMAGE_PROVIDER override (e.g. cloudflare_flux)",
    )
    args = parser.parse_args()

    if args.provider:
        os.environ["IMAGE_PROVIDER"] = args.provider

    try:
        provider = get_image_provider()
    except ValueError as exc:
        print(f"Configuration error: {exc}", file=sys.stderr)
        return 1

    provider_name = os.getenv("IMAGE_PROVIDER", "cloudflare_flux").strip().lower()
    model_name = getattr(provider, "model_name", type(provider).__name__)

    out_dir = Path(__file__).resolve().parent / "outputs"
    out_dir.mkdir(parents=True, exist_ok=True)
    log_path = out_dir / "timing_log.jsonl"

    cat_slug = _slugify(args.category)

    for style in list_styles():
        prompt = build_background_prompt(style=style, category=args.category)
        out_path = out_dir / f"{cat_slug}_{style}.png"

        start = time.perf_counter()
        try:
            image_bytes = provider.generate_background(prompt=prompt)
        except (ProviderError, NotImplementedError, ValueError) as exc:
            message = getattr(exc, "message", str(exc))
            print(f"Failed generating '{style}': {message}", file=sys.stderr)
            return 1
        elapsed = round(time.perf_counter() - start, 3)

        out_path.write_bytes(image_bytes)

        entry = {
            "provider": provider_name,
            "model": model_name,
            "style": style,
            "seconds": elapsed,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
        with log_path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry) + "\n")

        print(f"[{style}] {elapsed:.3f}s -> {out_path}")

    print(f"Timing log appended: {log_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
