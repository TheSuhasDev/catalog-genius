import io
import logging
import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

import numpy as np
from PIL import Image, ImageEnhance, ImageFilter
from scipy import ndimage

from packshot.cutout import cutout, last_used_gpu
from packshot.styles import DEFAULT_STYLE, build_background_prompt
from providers.base import ImageProvider
from providers.factory import get_image_provider

logger = logging.getLogger(__name__)

CANVAS_SIZE = 2048
MIN_CANVAS_SIZE = 1600
TARGET_FILL_RATIO = 0.62  # 60-65% of canvas width or height
SURFACE_BOTTOM_RATIO = 0.86  # lower-middle surface resting line
REALESRGAN_TILE_SIZE = 256
REALESRGAN_MODEL_URL = (
    "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.1/RealESRGAN_x2plus.pth"
)

_upscaler_cache: Optional[Tuple[object, bool]] = None
_upscaler_unavailable: bool = False
_upscaler_warned: bool = False


@dataclass
class PackshotResult:
    image_bytes: bytes
    width: int
    height: int
    style: str
    seconds: float
    pixel_test: Dict[str, Any]
    used_gpu: bool
    upscaler: str
    provider_name: str
    model_name: str
    scaled_cutout: Image.Image
    position: Tuple[int, int]
    background_source: str = "generated"


def _get_realesrgan_upsampler() -> Tuple[Optional[object], bool]:
    """Lazily initialize RealESRGAN_x2plus (tiled, fp16 on GPU, tile=256).

    If Real-ESRGAN / basicsr fails to import or initialize (for example due to
    basicsr vs torchvision incompatibility), logs a warning once and returns (None, False)
    without modifying torch or torchvision.
    """
    global _upscaler_cache, _upscaler_unavailable, _upscaler_warned

    if _upscaler_unavailable:
        return None, False
    if _upscaler_cache is not None:
        return _upscaler_cache

    try:
        import torch
        from basicsr.archs.rrdbnet_arch import RRDBNet  # type: ignore
        from realesrgan import RealESRGANer  # type: ignore
    except Exception as exc:
        if not _upscaler_warned:
            logger.warning(
                "Real-ESRGAN unavailable (%s: %s); using Lanczos resize fallback.",
                type(exc).__name__,
                exc,
            )
            _upscaler_warned = True
        _upscaler_unavailable = True
        return None, False

    try:
        use_gpu = bool(torch.cuda.is_available())
        weights_dir = Path(__file__).resolve().parent.parent / "weights"
        weights_dir.mkdir(parents=True, exist_ok=True)
        weights_path = weights_dir / "RealESRGAN_x2plus.pth"
        model_path = str(weights_path) if weights_path.is_file() else REALESRGAN_MODEL_URL

        model = RRDBNet(
            num_in_ch=3,
            num_out_ch=3,
            num_feat=64,
            num_block=23,
            num_grow_ch=32,
            scale=2,
        )
        upsampler = RealESRGANer(
            scale=2,
            model_path=model_path,
            model=model,
            tile=REALESRGAN_TILE_SIZE,
            tile_pad=10,
            pre_pad=0,
            half=use_gpu,
            gpu_id=0 if use_gpu else None,
        )
        _upscaler_cache = (upsampler, use_gpu)
        return _upscaler_cache
    except Exception as exc:
        if not _upscaler_warned:
            logger.warning(
                "Real-ESRGAN initialization failed (%s: %s); using Lanczos resize fallback.",
                type(exc).__name__,
                exc,
            )
            _upscaler_warned = True
        _upscaler_unavailable = True
        return None, False


def upscale_background(bg_bytes: bytes, target_size: int = CANVAS_SIZE) -> Tuple[Image.Image, str, bool]:
    """Upscale generated background to target_size x target_size square.

    Uses RealESRGAN_x2plus (tile=256, fp16 on GPU) when available, otherwise falls
    back cleanly to Lanczos resampling.
    """
    with Image.open(io.BytesIO(bg_bytes)) as img:
        bg_rgb = img.convert("RGB")

    upsampler, upscaler_gpu = _get_realesrgan_upsampler()
    if upsampler is not None:
        try:
            rgb_np = np.asarray(bg_rgb, dtype=np.uint8)
            bgr_np = rgb_np[:, :, ::-1]
            output_bgr, _ = upsampler.enhance(bgr_np, outscale=2)
            output_rgb = output_bgr[:, :, ::-1]
            upscaled = Image.fromarray(output_rgb, mode="RGB")
            if upscaled.size != (target_size, target_size):
                upscaled = upscaled.resize((target_size, target_size), Image.Resampling.LANCZOS)
            return upscaled, "realesrgan", upscaler_gpu
        except Exception as exc:
            logger.warning(
                "Real-ESRGAN inference failed (%s); falling back to Lanczos resize.",
                exc,
            )

    resized = bg_rgb.resize((target_size, target_size), Image.Resampling.LANCZOS)
    return resized, "lanczos", False


def _scale_cutout(full_cutout: Image.Image, canvas_size: int = CANVAS_SIZE) -> Image.Image:
    """Scale cutout once from full resolution so it fills ~62% of limiting canvas axis."""
    orig_w, orig_h = full_cutout.size
    target_span = int(round(canvas_size * TARGET_FILL_RATIO))
    scale = min(target_span / orig_w, target_span / orig_h)
    new_w = max(1, int(round(orig_w * scale)))
    new_h = max(1, int(round(orig_h * scale)))
    return full_cutout.resize((new_w, new_h), Image.Resampling.LANCZOS)


def _match_background_lighting(bg_rgb: Image.Image, cutout_rgba: Image.Image) -> Image.Image:
    """Subtly nudge ONLY the background's brightness and warmth toward the product's average."""
    cut_arr = np.asarray(cutout_rgba, dtype=np.float32)
    alpha_mask = cut_arr[:, :, 3] >= 128
    if not np.any(alpha_mask):
        return bg_rgb

    prod_mean = cut_arr[alpha_mask, :3].mean(axis=0)
    bg_arr = np.asarray(bg_rgb, dtype=np.float32)
    bg_mean = bg_arr.mean(axis=(0, 1))

    # Avoid division by zero or harsh shifts on pure white studio scenes
    safe_bg = np.maximum(bg_mean, 1.0)
    channel_ratio = np.clip(prod_mean / safe_bg, 0.85, 1.15)
    subtle_gains = 1.0 + 0.12 * (channel_ratio - 1.0)

    adjusted = np.clip(bg_arr * subtle_gains[None, None, :], 0, 255).astype(np.uint8)
    result = Image.fromarray(adjusted, mode="RGB")

    # Gentle brightness balance (clamped) without altering product pixels
    prod_lum = float(prod_mean.mean())
    bg_lum = float(bg_mean.mean())
    if bg_lum > 1.0:
        lum_ratio = max(0.92, min(1.08, 1.0 + 0.08 * ((prod_lum / bg_lum) - 1.0)))
        result = ImageEnhance.Brightness(result).enhance(lum_ratio)

    return result


def _create_soft_shadow(
    cutout_rgba: Image.Image,
    canvas_size: int,
    paste_x: int,
    paste_y: int,
) -> Image.Image:
    """Create a flattened, blurred, darkened contact shadow layer beneath the product."""
    prod_w, prod_h = cutout_rgba.size
    alpha = cutout_rgba.getchannel("A")
    alpha_arr = np.asarray(alpha, dtype=np.uint8)

    # Locate the product's actual bottom edge and base width (bottom 25% of foreground)
    ys, xs = np.nonzero(alpha_arr >= 64)
    if len(ys) > 0:
        fg_top = int(ys.min())
        fg_bottom = int(ys.max())
        base_start = max(fg_top, fg_bottom - max(12, int((fg_bottom - fg_top) * 0.22)))
        base_xs = xs[ys >= base_start]
        base_left = int(base_xs.min()) if len(base_xs) > 0 else int(xs.min())
        base_right = int(base_xs.max()) + 1 if len(base_xs) > 0 else int(xs.max()) + 1
        base_slice = alpha.crop((base_left, base_start, base_right, fg_bottom + 1))
    else:
        fg_bottom = prod_h - 1
        base_left = 0
        base_right = prod_w
        base_slice = alpha

    base_w = max(24, base_right - base_left)
    shadow_w = max(24, int(round(base_w * 1.15)))
    shadow_h = max(24, min(140, int(round(shadow_w * 0.22))))
    flattened_alpha = base_slice.resize((shadow_w, shadow_h), Image.Resampling.BILINEAR)

    # Pad before blurring so the Gaussian tail is never clipped by the shadow box
    blur_radius = max(14, int(round(shadow_w * 0.032)))
    pad = blur_radius * 3
    padded = Image.new("L", (shadow_w + pad * 2, shadow_h + pad * 2), 0)
    padded.paste(flattened_alpha, (pad, pad))

    blurred = padded.filter(ImageFilter.GaussianBlur(radius=blur_radius))
    softened = blurred.point(lambda a: int(round(a * 0.42)))

    shadow_rgb = Image.new("RGBA", softened.size, (14, 16, 22, 0))
    shadow_rgb.putalpha(softened)

    layer = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    base_center_x = paste_x + (base_left + base_right) // 2
    sx = base_center_x - (shadow_w // 2) - pad
    # Center shadow right under the product's contact point so it sits flush on the surface
    sy = paste_y + fg_bottom - int(round(shadow_h * 0.45)) - pad
    layer.paste(shadow_rgb, (sx, sy), shadow_rgb)
    return layer


def pixel_test(
    final_image: Image.Image,
    scaled_cutout: Image.Image,
    position: Tuple[int, int],
) -> Dict[str, Any]:
    """Compare interior product pixels (mask eroded by 3 px) between final_image and scaled_cutout."""
    final_rgb = np.asarray(final_image.convert("RGB"), dtype=np.uint8)
    cut_rgba = np.asarray(scaled_cutout.convert("RGBA"), dtype=np.uint8)

    # Erode opaque/semi-solid product mask by 3 px to ignore the feathered boundary
    alpha = cut_rgba[:, :, 3]
    solid_mask = alpha >= 255
    if not np.any(solid_mask):
        solid_mask = alpha >= 128

    eroded_mask = ndimage.binary_erosion(
        solid_mask,
        structure=np.ones((3, 3), dtype=bool),
        iterations=3,
    )

    total_pixels = int(np.count_nonzero(eroded_mask))
    if total_pixels == 0:
        return {"passed": False, "differing_pixels": 0, "total_pixels": 0}

    px, py = position
    cw, ch = scaled_cutout.size
    region = final_rgb[py : py + ch, px : px + cw]
    cut_rgb = cut_rgba[:, :, :3]

    diffs = np.any(region[eroded_mask] != cut_rgb[eroded_mask], axis=-1)
    differing_pixels = int(np.count_nonzero(diffs))

    return {
        "passed": differing_pixels == 0,
        "differing_pixels": differing_pixels,
        "total_pixels": total_pixels,
    }


def compose_packshot(
    photo_bytes: bytes,
    category: str = "",
    style: str = DEFAULT_STYLE,
    provider: Optional[ImageProvider] = None,
    canvas_size: int = CANVAS_SIZE,
) -> PackshotResult:
    """Run the full packshot pipeline: cutout -> background -> upscale -> light -> shadow -> paste."""
    if canvas_size < MIN_CANVAS_SIZE:
        raise ValueError(f"canvas_size must be at least {MIN_CANVAS_SIZE}")

    selected_style = (style or DEFAULT_STYLE).strip().lower()
    start = time.perf_counter()

    # a. Cutout original product (never altered by any generative model)
    rgba_png_bytes, _ = cutout(photo_bytes)
    cutout_used_gpu = last_used_gpu()
    with Image.open(io.BytesIO(rgba_png_bytes)) as cut_img:
        full_cutout = cut_img.convert("RGBA")

    # b. Generate empty-scene background
    prompt = build_background_prompt(style=selected_style, category=category)
    active_provider = provider or get_image_provider()
    provider_name = os.getenv("IMAGE_PROVIDER", "cloudflare_flux").strip().lower()
    model_name = getattr(active_provider, "model_name", type(active_provider).__name__)
    bg_bytes = active_provider.generate_background(prompt=prompt, size=(1024, 1024))
    bg_source = getattr(active_provider, "last_background_source", "generated")

    # c. Upscale background to 2048x2048 (Real-ESRGAN with Lanczos fallback)
    bg_upscaled, upscaler_name, upscaler_gpu = upscale_background(bg_bytes, target_size=canvas_size)

    # d. Scale cutout once from original full-resolution cutout
    scaled_cutout = _scale_cutout(full_cutout, canvas_size=canvas_size)
    prod_w, prod_h = scaled_cutout.size
    paste_x = (canvas_size - prod_w) // 2
    bottom_y = int(round(canvas_size * SURFACE_BOTTOM_RATIO))
    paste_y = max(0, bottom_y - prod_h)

    # e. Adjust ONLY the background's lighting/warmth subtly toward the product
    lit_bg = _match_background_lighting(bg_upscaled, scaled_cutout)

    # f. Soft shadow composited onto background before pasting product
    shadow_layer = _create_soft_shadow(scaled_cutout, canvas_size, paste_x, paste_y)
    canvas = Image.alpha_composite(lit_bg.convert("RGBA"), shadow_layer).convert("RGB")

    # g. Paste scaled cutout on top last, using its feathered alpha (RGB inside mask stays exact)
    cutout_rgb = scaled_cutout.convert("RGB")
    cutout_alpha = scaled_cutout.getchannel("A")
    canvas.paste(cutout_rgb, (paste_x, paste_y), mask=cutout_alpha)

    # h. Encode lossless PNG so decoded image preserves exact product pixels
    out_buf = io.BytesIO()
    canvas.save(out_buf, format="PNG")
    png_bytes = out_buf.getvalue()

    with Image.open(io.BytesIO(png_bytes)) as decoded_img:
        pt_result = pixel_test(decoded_img, scaled_cutout, (paste_x, paste_y))

    elapsed = round(time.perf_counter() - start, 3)

    return PackshotResult(
        image_bytes=png_bytes,
        width=canvas.width,
        height=canvas.height,
        style=selected_style,
        seconds=elapsed,
        pixel_test=pt_result,
        used_gpu=bool(cutout_used_gpu or upscaler_gpu),
        upscaler=upscaler_name,
        provider_name=provider_name,
        model_name=model_name,
        scaled_cutout=scaled_cutout,
        position=(paste_x, paste_y),
        background_source=bg_source,
    )
