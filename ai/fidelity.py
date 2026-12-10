"""Fidelity gate checking printed text, shape/identity, and colour against the source product photo."""

from __future__ import annotations

import io
import logging
import os
import re
import threading
import time
from typing import Any, Dict, List, Optional, Tuple, Union

import numpy as np
from PIL import Image
from skimage.color import deltaE_ciede2000, rgb2lab

from packshot.cutout import cutout

logger = logging.getLogger(__name__)

TEXT_THRESHOLD = float(os.getenv("FIDELITY_TEXT_THRESHOLD", "0.95"))
SHAPE_THRESHOLD = float(os.getenv("FIDELITY_SHAPE_THRESHOLD", "0.90"))
COLOUR_THRESHOLD = float(os.getenv("FIDELITY_COLOUR_THRESHOLD", "5.0"))
DINOV2_MODEL_ID = os.getenv("FIDELITY_DINOV2_MODEL", "facebook/dinov2-small")

_OCR_LOCK = threading.Lock()
_OCR_READER: Any = None

_DINO_LOCK = threading.Lock()
_DINO_PROCESSOR: Any = None
_DINO_MODEL: Any = None
_DINO_DEVICE: Optional[str] = None


def _get_ocr_reader():
    global _OCR_READER
    if _OCR_READER is not None:
        return _OCR_READER
    with _OCR_LOCK:
        if _OCR_READER is not None:
            return _OCR_READER
        import easyocr
        import torch

        use_gpu = bool(torch.cuda.is_available())
        try:
            _OCR_READER = easyocr.Reader(["en"], gpu=use_gpu, verbose=False)
        except Exception as exc:
            logger.warning("EasyOCR GPU init failed (%s); falling back to CPU.", exc)
            _OCR_READER = easyocr.Reader(["en"], gpu=False, verbose=False)
        return _OCR_READER


def _get_dino_bundle():
    global _DINO_PROCESSOR, _DINO_MODEL, _DINO_DEVICE
    if _DINO_MODEL is not None:
        return _DINO_PROCESSOR, _DINO_MODEL, _DINO_DEVICE
    with _DINO_LOCK:
        if _DINO_MODEL is not None:
            return _DINO_PROCESSOR, _DINO_MODEL, _DINO_DEVICE
        import torch
        from transformers import AutoImageProcessor, AutoModel

        device = "cuda" if torch.cuda.is_available() else "cpu"
        processor = AutoImageProcessor.from_pretrained(DINOV2_MODEL_ID)
        model = AutoModel.from_pretrained(DINOV2_MODEL_ID)
        model.eval()
        try:
            model.to(device)
        except Exception as exc:
            logger.warning("Failed moving DINOv2 to %s (%s); using CPU.", device, exc)
            device = "cpu"
            model.to(device)

        _DINO_PROCESSOR = processor
        _DINO_MODEL = model
        _DINO_DEVICE = device
        return _DINO_PROCESSOR, _DINO_MODEL, _DINO_DEVICE


def _normalize_ocr_text(raw_chunks: List[str]) -> str:
    joined = " ".join(str(c) for c in raw_chunks if c)
    alnum = re.sub(r"[^a-z0-9\s]+", " ", joined.lower())
    return re.sub(r"\s+", " ", alnum).strip()


def _levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    if len(a) < len(b):
        a, b = b, a
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, start=1):
        curr = [i]
        for j, cb in enumerate(b, start=1):
            cost = 0 if ca == cb else 1
            curr.append(min(curr[-1] + 1, prev[j] + 1, prev[j - 1] + cost))
        prev = curr
    return prev[-1]


def _extract_tight_square_rgba(rgba_bytes: bytes, target_size: int = 256) -> Image.Image:
    rgba = Image.open(io.BytesIO(rgba_bytes)).convert("RGBA")
    arr = np.array(rgba)
    alpha = arr[:, :, 3]
    ys, xs = np.where(alpha > 32)
    if len(xs) > 0 and len(ys) > 0:
        cropped = rgba.crop((int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1))
    else:
        cropped = rgba

    w, h = cropped.size
    side = max(w, h, 1)
    square = Image.new("RGBA", (side, side), (255, 255, 255, 0))
    square.paste(cropped, ((side - w) // 2, (side - h) // 2), cropped)
    return square.resize((target_size, target_size), Image.Resampling.LANCZOS)


def _rgba_on_white(rgba: Image.Image) -> Image.Image:
    bg = Image.new("RGB", rgba.size, (255, 255, 255))
    bg.paste(rgba.convert("RGBA"), (0, 0), rgba.convert("RGBA"))
    return bg


def _embed_dinov2(rgb_img: Image.Image) -> np.ndarray:
    import torch

    processor, model, device = _get_dino_bundle()
    inputs = processor(images=rgb_img, return_tensors="pt")
    inputs = {k: v.to(device) for k, v in inputs.items()}
    with torch.no_grad():
        outputs = model(**inputs)
        cls_emb = outputs.last_hidden_state[:, 0, :].squeeze(0).float().cpu().numpy()
    norm = float(np.linalg.norm(cls_emb))
    return cls_emb / norm if norm > 0 else cls_emb


def _compute_text_similarity(source_img: Image.Image, output_img: Image.Image) -> Tuple[Union[float, str], bool]:
    reader = _get_ocr_reader()
    min_conf = float(os.getenv("FIDELITY_OCR_MIN_CONF", "0.45"))
    src_raw = [
        text
        for _, text, conf in reader.readtext(np.array(source_img.convert("RGB")), detail=1)
        if float(conf) >= min_conf
    ]
    src_norm = _normalize_ocr_text(src_raw)
    src_alnum_only = src_norm.replace(" ", "")
    if len(src_alnum_only) < 3:
        return "not applicable", True

    out_raw = [
        text
        for _, text, conf in reader.readtext(np.array(output_img.convert("RGB")), detail=1)
        if float(conf) >= min_conf
    ]
    out_norm = _normalize_ocr_text(out_raw)

    denom = max(len(src_norm), len(out_norm), 1)
    dist = _levenshtein(src_norm, out_norm)
    score = max(0.0, min(1.0, 1.0 - (dist / denom)))
    score_rounded = round(score, 4)
    return score_rounded, score_rounded >= TEXT_THRESHOLD


def _compute_colour_delta_e(src_square: Image.Image, out_square: Image.Image) -> Tuple[float, bool]:
    src_arr = np.array(src_square.convert("RGBA"))
    out_arr = np.array(out_square.convert("RGBA"))

    mask = (src_arr[:, :, 3] >= 200) & (out_arr[:, :, 3] >= 200)
    if int(mask.sum()) < 50:
        mask = (src_arr[:, :, 3] > 64) & (out_arr[:, :, 3] > 64)
    if int(mask.sum()) == 0:
        mask = np.ones(src_arr.shape[:2], dtype=bool)

    src_rgb = src_arr[:, :, :3].astype(np.float64) / 255.0
    out_rgb = out_arr[:, :, :3].astype(np.float64) / 255.0

    src_lab = rgb2lab(src_rgb)
    out_lab = rgb2lab(out_rgb)
    delta_e = deltaE_ciede2000(src_lab, out_lab)
    mean_delta = float(np.mean(delta_e[mask]))
    mean_rounded = round(mean_delta, 4)
    return mean_rounded, mean_rounded <= COLOUR_THRESHOLD


def check_fidelity(source_bytes: bytes, output_bytes: bytes) -> Dict[str, Any]:
    """Compare output product image against source photo across OCR text, DINOv2 shape, and CIEDE2000 colour."""
    t0 = time.perf_counter()

    # 1. Cut out the product itself in both images (keeps product text/shape/colour, excludes background/watermarks)
    src_cutout_bytes, _ = cutout(source_bytes)
    out_cutout_bytes, _ = cutout(output_bytes)

    src_cutout_rgb = _rgba_on_white(Image.open(io.BytesIO(src_cutout_bytes)).convert("RGBA"))
    out_cutout_rgb = _rgba_on_white(Image.open(io.BytesIO(out_cutout_bytes)).convert("RGBA"))

    # 2. Text similarity on the cutout product (EasyOCR)
    text_sim, text_ok = _compute_text_similarity(src_cutout_rgb, out_cutout_rgb)

    # 3. Tight square alignment for Shape and Colour checks
    src_square_256 = _extract_tight_square_rgba(src_cutout_bytes, target_size=256)
    out_square_256 = _extract_tight_square_rgba(out_cutout_bytes, target_size=256)

    # 4. Shape similarity (DINOv2-small cosine)
    src_emb = _embed_dinov2(_rgba_on_white(src_square_256))
    out_emb = _embed_dinov2(_rgba_on_white(out_square_256))
    shape_sim = round(float(np.dot(src_emb, out_emb)), 4)
    shape_ok = shape_sim >= SHAPE_THRESHOLD

    # 4. Colour fidelity (mean CIEDE2000 over overlapping product masks)
    colour_delta, colour_ok = _compute_colour_delta_e(src_square_256, out_square_256)

    reason_codes: List[str] = []
    if not text_ok:
        reason_codes.append("TEXT_DRIFT")
    if not shape_ok:
        reason_codes.append("SHAPE_DRIFT")
    if not colour_ok:
        reason_codes.append("COLOUR_DRIFT")

    elapsed = round(time.perf_counter() - t0, 3)
    return {
        "text_similarity": text_sim,
        "shape_similarity": shape_sim,
        "colour_delta_e": colour_delta,
        "passed": len(reason_codes) == 0,
        "reason_codes": reason_codes,
        "thresholds": {
            "text_similarity_min": TEXT_THRESHOLD,
            "shape_similarity_min": SHAPE_THRESHOLD,
            "colour_delta_e_max": COLOUR_THRESHOLD,
        },
        "seconds": elapsed,
    }
