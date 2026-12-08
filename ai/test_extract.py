import argparse
import json
import sys
from pathlib import Path

from dotenv import load_dotenv

from extractor import detect_image_mime, extract_facts_from_inputs
from providers.base import ImageInput, ProviderError

load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Test product fact extraction with a local image and optional description."
    )
    parser.add_argument(
        "image_path",
        nargs="?",
        help="Path to a local product image (jpg, png, webp, etc.)",
    )
    parser.add_argument(
        "positional_description",
        nargs="?",
        default=None,
        help="Optional seller description (alternative to --description)",
    )
    parser.add_argument(
        "-d",
        "--description",
        default=None,
        help="Optional seller description",
    )
    args = parser.parse_args()

    description = args.description if args.description is not None else (args.positional_description or "")

    images = []
    if args.image_path:
        path = Path(args.image_path)
        if not path.is_file():
            print(f"Error: Image file not found: {path}", file=sys.stderr)
            return 1
        data = path.read_bytes()
        try:
            mime_type = detect_image_mime(data)
        except ValueError as exc:
            print(f"Error: {exc}", file=sys.stderr)
            return 1
        images.append(ImageInput(data=data, mime_type=mime_type))

    if not images and not description.strip():
        print("Error: Provide an image_path, --description, or both.", file=sys.stderr)
        return 1

    try:
        facts = extract_facts_from_inputs(images=images, description=description)
    except (ProviderError, ValueError) as exc:
        status = getattr(exc, "status_code", 500)
        message = getattr(exc, "message", str(exc))
        print(f"Extraction failed ({status}): {message}", file=sys.stderr)
        return 1

    print(json.dumps({"facts": facts}, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
