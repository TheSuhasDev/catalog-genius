"""CLIP ViT-B/32 + calibrated classifier authenticity detector with 6x6 batched heatmap and EXIF reasons."""

from __future__ import annotations

import base64
import io
import logging
import os
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import joblib
import numpy as np
from PIL import ExifTags, Image

logger = logging.getLogger(__name__)

AI_DIR = Path(__file__).resolve().parent
MODEL_PATH = Path(os.getenv("AUTHENTICITY_MODEL_PATH", str(AI_DIR / "models" / "authenticity_clf.joblib")))
CLIP_MODEL_NAME = "ViT-B-32"
CLIP_PRETRAINED = "openai"

_BUNDLE_LOCK = threading.Lock()
_CLIP_MODEL: Any = None
_CLIP_PREPROCESS: Any = None
_CLIP_DEVICE: str = "cpu"
_CLF_BUNDLE: Optional[Dict[str, Any]] = None


def _get_bundle():
    global _CLIP_MODEL, _CLIP_PREPROCESS, _CLIP_DEVICE, _CLF_BUNDLE
    if _CLIP_MODEL is not None and _CLF_BUNDLE is not None:
        return _CLIP_MODEL, _CLIP_PREPROCESS, _CLIP_DEVICE, _CLF_BUNDLE

    with _BUNDLE_LOCK:
        if _CLIP_MODEL is None:
            import open_clip
            import torch

            device = "cuda" if torch.cuda.is_available() else "cpu"
            model, _, preprocess = open_clip.create_model_and_transforms(
                CLIP_MODEL_NAME, pretrained=CLIP_PRETRAINED
            )
            model.eval()
            try:
                model.to(device)
            except Exception as exc:
                logger.warning("Failed moving authenticity CLIP to %s (%s); using CPU.", device, exc)
                device = "cpu"
                model.to(device)
            _CLIP_MODEL = model
            _CLIP_PREPROCESS = preprocess
            _CLIP_DEVICE = device

        if _CLF_BUNDLE is None:
            if not MODEL_PATH.exists():
                raise FileNotFoundError(
                    f"Authenticity model not found at {MODEL_PATH}. Run train_authenticity.py first."
                )
            _CLF_BUNDLE = joblib.load(MODEL_PATH)

        return _CLIP_MODEL, _CLIP_PREPROCESS, _CLIP_DEVICE, _CLF_BUNDLE


def extract_exif_info(img: Image.Image, raw_bytes: Optional[bytes] = None) -> Dict[str, Any]:
    raw_exif = {}
    try:
        exif = img.getexif()
        if exif:
            for tag_id, val in exif.items():
                name = ExifTags.TAGS.get(tag_id, str(tag_id))
                if name in ("Make", "Model", "Software", "DateTime", "DateTimeOriginal", "LensModel"):
                    raw_exif[name] = str(val).strip()
    except Exception:
        pass

    make = raw_exif.get("Make")
    model = raw_exif.get("Model")
    software = raw_exif.get("Software")
    has_camera_exif = bool(make or model)

    c2pa_present = False
    c2pa_note = "No C2PA Content Credentials found"
    if raw_bytes:
        head = raw_bytes[:250_000].lower()
        if b"c2pa" in head or b"contentcredentials" in head or b"c2pa.org" in head:
            c2pa_present = True
            c2pa_note = "C2PA Content Credentials marker detected in file header"
        elif b"jumb" in head:
            c2pa_present = True
            c2pa_note = "JUMBF metadata box marker detected (check Content Credentials)"

    sw_lower = (software or "").lower()
    ai_software_tokens = (
        "stable diffusion",
        "comfyui",
        "automatic1111",
        "midjourney",
        "dall-e",
        "flux",
        "firefly",
        "bing image",
    )
    edit_software_tokens = ("photoshop", "lightroom", "gimp", "canva", "snapseed", "pillow", "lavf")

    if has_camera_exif:
        if any(tok in sw_lower for tok in ai_software_tokens):
            exif_consistency = "suspicious"
            consistency_note = f"Camera EXIF ({make or ''} {model or ''}) conflicts with AI Software tag ({software})"
        elif software and any(tok in sw_lower for tok in edit_software_tokens):
            exif_consistency = "consistent_edited"
            consistency_note = f"Camera EXIF present ({make or ''} {model or ''}), post-processed in {software}"
        else:
            exif_consistency = "consistent"
            consistency_note = "Camera EXIF Make/Model metadata is present and consistent"
    elif software:
        exif_consistency = "software_only"
        consistency_note = f"Software tag present ({software}) without camera Make/Model"
    else:
        exif_consistency = "none"
        consistency_note = "No camera EXIF or software metadata found"

    return {
        "has_camera_exif": has_camera_exif,
        "make": make,
        "model": model,
        "software": software,
        "datetime": raw_exif.get("DateTimeOriginal") or raw_exif.get("DateTime"),
        "c2pa_present": c2pa_present,
        "c2pa_note": c2pa_note,
        "exif_consistency": exif_consistency,
        "consistency_note": consistency_note,
    }


def verdict_from_score(score: float, likely_ai_threshold: float = 0.65) -> str:
    if score < 0.35:
        return "likely_real"
    if score <= likely_ai_threshold:
        return "inconclusive"
    return "likely_ai"


def _predict_probs(bundle: Dict[str, Any], features: np.ndarray) -> np.ndarray:
    clf = bundle["classifier"]
    iso = bundle.get("calibrator")
    raw_probs = clf.predict_proba(features)[:, 1]
    if iso is not None:
        calibrated = np.clip(iso.predict(raw_probs), 0.0, 1.0)
        return calibrated
    return raw_probs


def _build_6x6_tiles(rgb_img: Image.Image) -> Tuple[List[Image.Image], List[str]]:
    w, h = rgb_img.size
    grid = 6
    # Overlapping tiles: span ~30% of each axis stepped smoothly across [0, w-tile_w]
    tile_w = max(32, int(round(w * 0.30)))
    tile_h = max(32, int(round(h * 0.30)))
    xs = np.linspace(0, max(0, w - tile_w), grid).astype(int)
    ys = np.linspace(0, max(0, h - tile_h), grid).astype(int)

    tiles: List[Image.Image] = []
    labels: List[str] = []
    v_names = ["top", "top", "middle", "middle", "bottom", "bottom"]
    h_names = ["left", "left", "center", "center", "right", "right"]

    for r, y0 in enumerate(ys):
        for c, x0 in enumerate(xs):
            crop = rgb_img.crop((int(x0), int(y0), int(min(w, x0 + tile_w)), int(min(h, y0 + tile_h))))
            tiles.append(crop)
            labels.append(f"{v_names[r]}-{h_names[c]}" if not (r in (2, 3) and c in (2, 3)) else "center")
    return tiles, labels


def _render_heatmap_overlay_b64(rgb_img: Image.Image, score_grid: np.ndarray) -> str:
    # Upsample 6x6 grid smoothly to image dimensions (capped at 768px max side for fast transport)
    w, h = rgb_img.size
    max_side = 768
    if max(w, h) > max_side:
        scale = max_side / max(w, h)
        disp_w, disp_h = max(64, int(round(w * scale))), max(64, int(round(h * scale)))
        base = rgb_img.resize((disp_w, disp_h), Image.Resampling.LANCZOS).convert("RGBA")
    else:
        disp_w, disp_h = w, h
        base = rgb_img.convert("RGBA")

    grid_uint8 = np.clip(score_grid * 255.0, 0, 255).astype(np.uint8)
    grid_img = Image.fromarray(grid_uint8, mode="L").resize((disp_w, disp_h), Image.Resampling.BICUBIC)
    heat = np.array(grid_img, dtype=np.float32) / 255.0

    # Colour ramp: green/blue low -> yellow mid -> red high
    r = np.clip(heat * 2.0, 0.0, 1.0)
    g = np.clip(1.0 - np.abs(heat - 0.5) * 2.0, 0.0, 1.0)
    b = np.clip((1.0 - heat) * 1.4, 0.0, 1.0)
    alpha = np.clip(0.18 + 0.42 * heat, 0.15, 0.60)

    overlay_arr = np.stack(
        [
            (r * 255).astype(np.uint8),
            (g * 255).astype(np.uint8),
            (b * 255).astype(np.uint8),
            (alpha * 255).astype(np.uint8),
        ],
        axis=-1,
    )
    overlay = Image.fromarray(overlay_arr, mode="RGBA")
    blended = Image.alpha_composite(base, overlay)

    buf = io.BytesIO()
    blended.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _build_reasons(
    score: float,
    verdict: str,
    tile_scores: np.ndarray,
    tile_labels: List[str],
    exif_info: Dict[str, Any],
    likely_ai_threshold: float = 0.65,
) -> List[str]:
    verdict_text = verdict.replace("_", " ")
    pct = int(round(score * 100))
    s1 = f"Whole-image AI likelihood is {pct}% ({verdict_text}; score {score:.2f} on 0-1 scale)."

    top_indices = np.argsort(tile_scores)[::-1][:3]
    seen_pos: List[str] = []
    for idx in top_indices:
        pos = tile_labels[int(idx)]
        if pos not in seen_pos:
            seen_pos.append(pos)
    pos_text = " and ".join(seen_pos[:2])
    peak_tile = float(tile_scores[int(top_indices[0])])
    exceed_ai_count = int(np.sum(tile_scores > likely_ai_threshold))
    inconclusive_count = int(np.sum((tile_scores >= 0.35) & (tile_scores <= likely_ai_threshold)))

    if peak_tile > likely_ai_threshold:
        s2 = (
            f"Localized patch warning: {exceed_ai_count} tile(s) exceed the {likely_ai_threshold:.2f} AI threshold, "
            f"peaking in the {pos_text} region(s) at {peak_tile:.2f}."
        )
    elif peak_tile >= 0.35:
        s2 = (
            f"Elevated regional signal ({inconclusive_count} tile(s) in 0.35-{likely_ai_threshold:.2f} inconclusive band), "
            f"highest in the {pos_text} region(s) at {peak_tile:.2f}."
        )
    elif score >= 0.35:
        s2 = (
            f"Whole-image composition triggers the detector (score {score:.2f}), while all 36 small tiles stay below 0.35 "
            f"(highest regional tile {peak_tile:.2f} in {pos_text})."
        )
    else:
        s2 = (
            f"All 36 image regions score below 0.35 (highest regional tile score {peak_tile:.2f} in {pos_text})."
        )

    if exif_info.get("has_camera_exif"):
        cam_parts = [p for p in (exif_info.get("make"), exif_info.get("model")) if p]
        extra_c2pa = " C2PA credentials marker found." if exif_info.get("c2pa_present") else ""
        s3 = f"Camera EXIF metadata is present ({' '.join(cam_parts)}; {exif_info.get('consistency_note') or 'consistent'}).{extra_c2pa}"
    elif exif_info.get("software"):
        s3 = f"{exif_info.get('consistency_note') or 'Software-only metadata found.'} ({exif_info.get('c2pa_note')})."
    else:
        s3 = f"No camera EXIF metadata was found (common in AI outputs, web downloads, and re-saved images); {exif_info.get('c2pa_note')}."

    s4 = "Note: Automated AI detectors are imperfect and should be read alongside fidelity and source checks."
    return [s1, s2, s3, s4]


def warmup_authenticity_model() -> None:
    """Preload CLIP and classifier weights into memory."""
    _get_bundle()


def check_authenticity(image_bytes: bytes) -> Dict[str, Any]:
    """Score image realism vs AI generation, produce a 6x6 heatmap overlay, EXIF info, and reasons."""
    t0 = time.perf_counter()
    import torch

    pil_raw = Image.open(io.BytesIO(image_bytes))
    exif_info = extract_exif_info(pil_raw, image_bytes)
    rgb_img = pil_raw.convert("RGB")

    clip_model, preprocess, device, clf_bundle = _get_bundle()
    tiles, tile_labels = _build_6x6_tiles(rgb_img)

    # Batch full image + 36 overlapping tiles in ONE forward pass
    batch_imgs = [rgb_img] + tiles
    tensors = torch.stack([preprocess(im) for im in batch_imgs]).to(device)
    with torch.no_grad():
        feats = clip_model.encode_image(tensors)
        feats = feats / feats.norm(dim=-1, keepdim=True)
        feats_np = feats.float().cpu().numpy()

    likely_ai_threshold = float(clf_bundle.get("likely_ai_threshold", 0.65))
    probs = _predict_probs(clf_bundle, feats_np)
    overall_score = round(float(probs[0]), 4)
    tile_scores = probs[1:]
    score_grid = tile_scores.reshape(6, 6)

    verdict = verdict_from_score(overall_score, likely_ai_threshold=likely_ai_threshold)
    heatmap_base64 = _render_heatmap_overlay_b64(rgb_img, score_grid)
    reasons = _build_reasons(
        overall_score,
        verdict,
        tile_scores,
        tile_labels,
        exif_info,
        likely_ai_threshold=likely_ai_threshold,
    )

    elapsed = round(time.perf_counter() - t0, 3)
    peak_idx = int(np.argmax(tile_scores))
    peak_score = round(float(tile_scores[peak_idx]), 4)
    logger.info("Authenticity check finished in %.3fs (score=%.4f, verdict=%s)", elapsed, overall_score, verdict)

    return {
        "score": overall_score,
        "verdict": verdict,
        "thresholds": {
            "likely_real_below": 0.35,
            "likely_ai_above": likely_ai_threshold,
        },
        "heatmap_base64": heatmap_base64,
        "reasons": reasons,
        "exif": exif_info,
        "peak_tile": {
            "score": peak_score,
            "region": tile_labels[peak_idx],
            "exceeds_ai_threshold": peak_score > likely_ai_threshold,
        },
        "seconds": elapsed,
    }
