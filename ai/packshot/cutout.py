import io
import logging
import os
from pathlib import Path
from typing import Optional, Tuple

import numpy as np
from PIL import Image, ImageFilter, ImageOps
from rembg import new_session, remove
from scipy import ndimage

logger = logging.getLogger(__name__)

# Configurable model name so BiRefNet (e.g. "birefnet-general") can be tried later
CUTOUT_MODEL_NAME = os.getenv("CUTOUT_MODEL", "isnet-general-use").strip() or "isnet-general-use"

# Keep ONNX Runtime CUDA arena well within the 4 GB RTX 3050 VRAM budget
CUDA_VRAM_LIMIT_BYTES = 3 * 1024 * 1024 * 1024  # 3 GiB

_sessions: dict[Tuple[str, bool], object] = {}
_last_used_gpu: bool = False


def last_used_gpu() -> bool:
    """Return whether the most recent cutout() call executed on GPU."""
    return _last_used_gpu


def _ensure_cuda_dll_paths() -> None:
    """Register nvidia CUDA 12 / cuDNN 9 DLL directories so onnxruntime-gpu finds them quietly."""
    if os.name != "nt":
        return

    import ctypes
    import sys

    site_packages = Path(sys.prefix) / "Lib" / "site-packages"
    nvidia_bins = [
        site_packages / "nvidia" / "cuda_runtime" / "bin",
        site_packages / "nvidia" / "cublas" / "bin",
        site_packages / "nvidia" / "cufft" / "bin",
        site_packages / "nvidia" / "cudnn" / "bin",
        site_packages / "nvidia" / "cuda_nvrtc" / "bin",
        site_packages / "nvidia" / "nvjitlink" / "bin",
    ]
    for bin_dir in nvidia_bins:
        if bin_dir.is_dir() and hasattr(os, "add_dll_directory"):
            os.add_dll_directory(str(bin_dir))

    # Preload core CUDA 12 / cuDNN 9 libraries in dependency order without noisy warnings
    for bin_dir, dll_name in (
        (site_packages / "nvidia" / "cuda_runtime" / "bin", "cudart64_12.dll"),
        (site_packages / "nvidia" / "cublas" / "bin", "cublasLt64_12.dll"),
        (site_packages / "nvidia" / "cublas" / "bin", "cublas64_12.dll"),
        (site_packages / "nvidia" / "cufft" / "bin", "cufft64_11.dll"),
        (site_packages / "nvidia" / "cudnn" / "bin", "cudnn64_9.dll"),
    ):
        dll_path = bin_dir / dll_name
        if dll_path.is_file():
            try:
                ctypes.CDLL(str(dll_path))
            except Exception:
                pass


def _cuda_is_available() -> bool:
    try:
        import torch

        if not torch.cuda.is_available():
            return False
    except Exception:
        return False

    try:
        import onnxruntime as ort

        return "CUDAExecutionProvider" in ort.get_available_providers()
    except Exception:
        return False


def _get_session(model_name: str, prefer_gpu: bool) -> Tuple[object, bool]:
    """Return a cached rembg session and whether it actually uses CUDAExecutionProvider."""
    cache_key = (model_name, prefer_gpu)
    if cache_key in _sessions:
        sess = _sessions[cache_key]
        inner = getattr(sess, "inner_session", None)
        used_gpu = bool(inner and "CUDAExecutionProvider" in inner.get_providers())
        return sess, used_gpu

    if prefer_gpu:
        _ensure_cuda_dll_paths()
        providers = [
            (
                "CUDAExecutionProvider",
                {
                    "gpu_mem_limit": CUDA_VRAM_LIMIT_BYTES,
                    "arena_extend_strategy": "kSameAsRequested",
                },
            ),
            "CPUExecutionProvider",
        ]
        try:
            sess = new_session(model_name, providers=providers)
            inner = getattr(sess, "inner_session", None)
            used_gpu = bool(inner and "CUDAExecutionProvider" in inner.get_providers())
            if used_gpu:
                _sessions[cache_key] = sess
                return sess, True
            logger.warning("CUDAExecutionProvider unavailable in rembg session; falling back to CPU.")
        except Exception as exc:
            logger.warning("GPU rembg session failed (%s); falling back to CPU.", exc)

    cpu_sess = new_session(model_name, providers=["CPUExecutionProvider"])
    _sessions[(model_name, False)] = cpu_sess
    return cpu_sess, False


def _keep_largest_component(binary: np.ndarray) -> np.ndarray:
    structure = np.ones((3, 3), dtype=int)
    labeled, num_features = ndimage.label(binary, structure=structure)
    if num_features <= 1:
        return binary

    counts = np.bincount(labeled.ravel())
    counts[0] = 0  # background
    largest_label = int(np.argmax(counts))
    return labeled == largest_label


def _fill_small_holes(binary: np.ndarray, max_hole_fraction: float = 0.02) -> np.ndarray:
    fg_area = int(np.count_nonzero(binary))
    if fg_area == 0:
        return binary

    inverted = ~binary
    labeled, num_features = ndimage.label(inverted)
    if num_features == 0:
        return binary

    h, w = binary.shape
    border_labels = set()
    border_labels.update(np.unique(labeled[0, :]).tolist())
    border_labels.update(np.unique(labeled[h - 1, :]).tolist())
    border_labels.update(np.unique(labeled[:, 0]).tolist())
    border_labels.update(np.unique(labeled[:, w - 1]).tolist())

    counts = np.bincount(labeled.ravel())
    max_hole_pixels = max(64, int(fg_area * max_hole_fraction))

    filled = binary.copy()
    for label_id in range(1, num_features + 1):
        if label_id in border_labels:
            continue
        if counts[label_id] <= max_hole_pixels:
            filled[labeled == label_id] = True
    return filled


def _cleanup_mask(raw_mask: Image.Image) -> Image.Image:
    """Keep largest component, fill small holes, erode 1-2 px, feather 1-2 px."""
    arr = np.asarray(raw_mask.convert("L"), dtype=np.uint8)
    binary = arr >= 128
    if not np.any(binary):
        binary = arr > 0
    if not np.any(binary):
        return raw_mask.convert("L")

    largest = _keep_largest_component(binary)
    filled = _fill_small_holes(largest)

    min_dim = min(filled.shape)
    erode_px = 1 if min_dim < 256 else 2
    eroded = ndimage.binary_erosion(
        filled,
        structure=np.ones((3, 3), dtype=bool),
        iterations=erode_px,
    )
    if not np.any(eroded):
        eroded = filled

    eroded_img = Image.fromarray((eroded.astype(np.uint8) * 255), mode="L")
    feathered = eroded_img.filter(ImageFilter.GaussianBlur(radius=1.0))
    return feathered


def _crop_to_mask_bbox(
    rgb_image: Image.Image,
    mask_image: Image.Image,
    pad_ratio: float = 0.03,
    min_pad_px: int = 8,
) -> Tuple[Image.Image, Image.Image]:
    """Crop both RGB and mask to the foreground bounding box with small padding."""
    mask_arr = np.asarray(mask_image, dtype=np.uint8)
    ys, xs = np.nonzero(mask_arr > 0)
    if len(xs) == 0 or len(ys) == 0:
        return rgb_image, mask_image

    x_min, x_max = int(xs.min()), int(xs.max()) + 1
    y_min, y_max = int(ys.min()), int(ys.max()) + 1

    box_w = x_max - x_min
    box_h = y_max - y_min
    pad = max(min_pad_px, int(round(max(box_w, box_h) * pad_ratio)))

    width, height = rgb_image.size
    crop_box = (
        max(0, x_min - pad),
        max(0, y_min - pad),
        min(width, x_max + pad),
        min(height, y_max + pad),
    )
    return rgb_image.crop(crop_box), mask_image.crop(crop_box)


def cutout(
    image_bytes: bytes,
    model_name: Optional[str] = None,
) -> Tuple[bytes, Image.Image]:
    """Remove background with rembg, clean mask, keep original RGB pixels, and crop.

    Returns (rgba_png_bytes, mask_pil_image).
    """
    global _last_used_gpu

    if not image_bytes:
        raise ValueError("image_bytes must not be empty")

    active_model = (model_name or CUTOUT_MODEL_NAME).strip() or "isnet-general-use"

    with Image.open(io.BytesIO(image_bytes)) as img:
        orig_rgb = ImageOps.exif_transpose(img).convert("RGB")

    prefer_gpu = _cuda_is_available()
    session, used_gpu = _get_session(active_model, prefer_gpu=prefer_gpu)

    try:
        raw_mask = remove(orig_rgb, session=session, only_mask=True)
    except Exception as exc:
        if used_gpu:
            logger.warning("GPU cutout inference failed (%s); retrying on CPU.", exc)
            session, used_gpu = _get_session(active_model, prefer_gpu=False)
            raw_mask = remove(orig_rgb, session=session, only_mask=True)
        else:
            raise

    _last_used_gpu = used_gpu

    if not isinstance(raw_mask, Image.Image):
        raw_mask = Image.open(io.BytesIO(raw_mask))
    raw_mask = raw_mask.convert("L")

    cleaned_mask = _cleanup_mask(raw_mask)
    cropped_rgb, cropped_mask = _crop_to_mask_bbox(orig_rgb, cleaned_mask)

    # Never alter RGB pixel colours inside the mask: attach alpha channel directly
    rgba = cropped_rgb.copy()
    rgba.putalpha(cropped_mask)

    out_buf = io.BytesIO()
    rgba.save(out_buf, format="PNG")
    return out_buf.getvalue(), cropped_mask
