import argparse
import sys
import time
from pathlib import Path

from packshot.cutout import cutout, last_used_gpu


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Run product cutout on an image and save <name>_cutout.png and <name>_mask.png to ai/outputs/."
    )
    parser.add_argument("image_path", help="Path to the input product image")
    args = parser.parse_args()

    src_path = Path(args.image_path)
    if not src_path.is_file():
        print(f"Error: Image file not found: {src_path}", file=sys.stderr)
        return 1

    out_dir = Path(__file__).resolve().parent / "outputs"
    out_dir.mkdir(parents=True, exist_ok=True)

    stem = src_path.stem
    cutout_path = out_dir / f"{stem}_cutout.png"
    mask_path = out_dir / f"{stem}_mask.png"

    image_bytes = src_path.read_bytes()

    start = time.perf_counter()
    rgba_png_bytes, mask = cutout(image_bytes)
    elapsed = time.perf_counter() - start

    cutout_path.write_bytes(rgba_png_bytes)
    mask.save(mask_path, format="PNG")

    print(f"Cutout saved: {cutout_path}")
    print(f"Mask saved:   {mask_path}")
    print(f"Time taken:   {elapsed:.3f}s")
    print(f"GPU used:     {'yes' if last_used_gpu() else 'no (CPU)'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
