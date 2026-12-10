import io
import logging
from typing import List, Optional

from PIL import Image

logger = logging.getLogger(__name__)

_ocr_instance: Optional[object] = None
_ocr_unavailable: bool = False
_easyocr_reader: Optional[object] = None
_easyocr_unavailable: bool = False


def _get_easyocr_engine():
    """Fallback OCR via EasyOCR (GPU with CPU fallback) when PaddleOCR is not installed."""
    global _easyocr_reader, _easyocr_unavailable
    if _easyocr_unavailable:
        return None
    if _easyocr_reader is not None:
        return _easyocr_reader

    try:
        import easyocr
        import torch

        use_gpu = bool(torch.cuda.is_available())
        try:
            _easyocr_reader = easyocr.Reader(["en"], gpu=use_gpu, verbose=False)
        except Exception:
            _easyocr_reader = easyocr.Reader(["en"], gpu=False, verbose=False)
        return _easyocr_reader
    except Exception as exc:
        logger.warning("EasyOCR unavailable (%s); continuing without OCR.", exc)
        _easyocr_unavailable = True
        return None


def _get_ocr_engine():
    """Lazily initialize PaddleOCR (CPU). Returns None if unavailable."""
    global _ocr_instance, _ocr_unavailable
    if _ocr_unavailable:
        return None
    if _ocr_instance is not None:
        return _ocr_instance

    try:
        from paddleocr import PaddleOCR  # type: ignore
    except Exception as exc:
        logger.warning(
            "PaddleOCR is not installed or failed to import (%s); continuing without OCR.",
            type(exc).__name__,
        )
        _ocr_unavailable = True
        return None

    init_attempts = [
        {"use_angle_cls": True, "lang": "en", "use_gpu": False, "show_log": False},
        {"use_textline_orientation": True, "lang": "en", "device": "cpu"},
        {"lang": "en"},
    ]
    for kwargs in init_attempts:
        try:
            _ocr_instance = PaddleOCR(**kwargs)
            return _ocr_instance
        except TypeError:
            continue
        except Exception as exc:
            logger.warning(
                "PaddleOCR initialization failed (%s); continuing without OCR.",
                exc,
            )
            _ocr_unavailable = True
            return None

    logger.warning("PaddleOCR could not be initialized with supported arguments; continuing without OCR.")
    _ocr_unavailable = True
    return None


def _parse_ocr_result(result) -> List[str]:
    lines: List[str] = []
    if not result:
        return lines

    # PaddleOCR 2.x returns list of pages -> list of [box, (text, score)]
    # PaddleOCR 3.x may return dicts/objects with rec_texts
    for entry in result:
        if isinstance(entry, dict) and "rec_texts" in entry:
            for text in entry.get("rec_texts") or []:
                cleaned = str(text).strip()
                if cleaned:
                    lines.append(cleaned)
        elif hasattr(entry, "get") and entry.get("rec_texts") is not None:
            for text in entry.get("rec_texts") or []:
                cleaned = str(text).strip()
                if cleaned:
                    lines.append(cleaned)
        elif isinstance(entry, list):
            for item in entry:
                if (
                    isinstance(item, (list, tuple))
                    and len(item) >= 2
                    and isinstance(item[1], (list, tuple))
                    and len(item[1]) >= 1
                ):
                    cleaned = str(item[1][0]).strip()
                    if cleaned:
                        lines.append(cleaned)
    return lines


def extract_ocr_per_image(image_bytes_list: List[bytes]) -> tuple[List[List[str]], bool]:
    """Run PaddleOCR (or EasyOCR fallback) on each image and return (per_image_lines, ocr_checked)."""
    if not image_bytes_list:
        return [], False

    engine = _get_ocr_engine()
    easy = None if engine is not None else _get_easyocr_engine()
    if engine is None and easy is None:
        return [[] for _ in image_bytes_list], False

    try:
        import numpy as np  # type: ignore
    except Exception as exc:
        logger.warning("NumPy unavailable for OCR (%s); continuing without OCR.", exc)
        return [[] for _ in image_bytes_list], False

    per_image: List[List[str]] = []
    any_succeeded = False
    for idx, img_bytes in enumerate(image_bytes_list, start=1):
        img_lines: List[str] = []
        try:
            image = Image.open(io.BytesIO(img_bytes)).convert("RGB")
            img_array = np.array(image)
            if engine is not None:
                if hasattr(engine, "ocr"):
                    try:
                        result = engine.ocr(img_array, cls=True)
                    except TypeError:
                        result = engine.ocr(img_array)
                elif hasattr(engine, "predict"):
                    result = engine.predict(img_array)
                else:
                    result = None
                if result is not None:
                    any_succeeded = True
                    img_lines = _parse_ocr_result(result)
            elif easy is not None:
                raw_easy = easy.readtext(img_array, detail=1)
                any_succeeded = True
                for _, text, conf in raw_easy:
                    cleaned = str(text).strip()
                    if cleaned and float(conf) >= 0.40:
                        img_lines.append(cleaned)
        except Exception as exc:
            logger.warning("OCR failed on image %d (%s); skipping OCR for this image.", idx, exc)
        per_image.append(img_lines)

    return per_image, any_succeeded


def extract_ocr_lines_with_status(image_bytes_list: List[bytes]) -> tuple[List[str], bool]:
    """Run OCR on each image and return flattened tagged lines plus ocr_checked."""
    per_image, any_succeeded = extract_ocr_per_image(image_bytes_list)
    all_lines: List[str] = []
    for idx, lines in enumerate(per_image, start=1):
        for line in lines:
            all_lines.append(f"[Image {idx}] {line}")
    return all_lines, any_succeeded


def extract_ocr_lines(image_bytes_list: List[bytes]) -> List[str]:
    """Run OCR on each image and return extracted text lines."""
    lines, _ = extract_ocr_lines_with_status(image_bytes_list)
    return lines
