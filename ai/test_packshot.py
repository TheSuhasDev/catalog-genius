import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
from PIL import Image

from packshot.composite import compose_packshot, pixel_test
from packshot.styles import DEFAULT_STYLE, list_styles
from providers.base import ProviderError

load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Run the full packshot pipeline on a local image and verify pixel integrity."
    )
    parser.add_argument("image_path", help="Path to the product photo")
    parser.add_argument(
        "category",
        nargs="?",
        default="packaged goods",
        help="Product category (e.g. 'packaged goods', 'apparel', 'handicraft')",
    )
    parser.add_argument(
        "style",
        nargs="?",
        default=DEFAULT_STYLE,
        help=f"Background style ({', '.join(list_styles())}) or 'all'",
    )
    parser.add_argument(
        "--provider",
        default=None,
        help="Optional IMAGE_PROVIDER override (e.g. cloudflare_flux)",
    )
    args = parser.parse_args()

    if args.provider:
        os.environ["IMAGE_PROVIDER"] = args.provider

    src_path = Path(args.image_path)
    if not src_path.is_file():
        print(f"Error: Image file not found: {src_path}", file=sys.stderr)
        return 1

    styles_to_run = list_styles() if args.style.lower() == "all" else [args.style.lower()]
    photo_bytes = src_path.read_bytes()

    out_dir = Path(__file__).resolve().parent / "outputs"
    out_dir.mkdir(parents=True, exist_ok=True)
    log_path = out_dir / "timing_log.jsonl"

    for style in styles_to_run:
        try:
            result = compose_packshot(
                photo_bytes=photo_bytes,
                category=args.category,
                style=style,
            )
        except (ProviderError, NotImplementedError, ValueError) as exc:
            message = getattr(exc, "message", str(exc))
            print(f"Packshot failed for '{style}': {message}", file=sys.stderr)
            return 1

        out_path = out_dir / f"{src_path.stem}_{style}_packshot.png"
        out_path.write_bytes(result.image_bytes)

        # Verify pixel_test on the decoded saved file from disk
        with Image.open(out_path) as decoded_saved:
            disk_pixel_test = pixel_test(decoded_saved, result.scaled_cutout, result.position)

        entry = {
            "endpoint": "test_packshot",
            "provider": result.provider_name,
            "model": result.model_name,
            "style": result.style,
            "category": args.category,
            "upscaler": result.upscaler,
            "used_gpu": result.used_gpu,
            "seconds": result.seconds,
            "pixel_test": disk_pixel_test,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
        with log_path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry) + "\n")

        print(f"Style:      {result.style}")
        print(f"Saved:      {out_path}")
        print(f"Size:       {result.width}x{result.height}")
        print(f"Time:       {result.seconds:.3f}s")
        print(f"GPU used:   {'yes' if result.used_gpu else 'no (CPU)'}")
        print(f"Upscaler:   {result.upscaler}")
        print(f"Pixel test: {json.dumps(disk_pixel_test)}")
        print("-" * 50)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
