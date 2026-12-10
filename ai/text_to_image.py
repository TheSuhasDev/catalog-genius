import logging
import os
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

from alignment import check_alignment
from packshot.styles import BACKGROUND_STYLES, DEFAULT_STYLE
from providers.base import ImageProvider
from providers.factory import get_image_provider

logger = logging.getLogger(__name__)

MAX_GENERATION_ATTEMPTS = 3


@dataclass
class GeneratedImageResult:
    image_bytes: bytes
    label: str
    alignment: Dict[str, Any]
    attempts: List[Dict[str, Any]]
    flagged: bool
    reason_codes: List[str]
    seconds: float
    provider_name: str
    model_name: str


def _fact_map(facts: List[Dict[str, Any]]) -> Dict[str, Any]:
    mapped: Dict[str, Any] = {}
    for item in facts:
        if not isinstance(item, dict):
            continue
        if item.get("status") == "missing":
            continue
        key = str(item.get("key", "")).strip()
        val = item.get("value")
        if key and val not in (None, "", [], {}):
            mapped[key] = val
    return mapped


def _format_value(val: Any) -> str:
    if isinstance(val, list):
        return ", ".join(_format_value(v) for v in val if v not in (None, ""))
    if isinstance(val, dict):
        return ", ".join(f"{k}: {_format_value(v)}" for k, v in val.items() if v not in (None, ""))
    return str(val).strip()


def build_generation_prompt(
    facts: List[Dict[str, Any]],
    style: str = DEFAULT_STYLE,
    attempt: int = 1,
) -> str:
    """Build a product image prompt strictly from non-missing facts (name, category, colours, specs)."""
    selected_style = (style or DEFAULT_STYLE).strip().lower()
    if selected_style not in BACKGROUND_STYLES:
        supported = ", ".join(BACKGROUND_STYLES.keys())
        raise ValueError(f"Unknown style '{style}'. Supported styles: {supported}")

    fmap = _fact_map(facts)
    if not fmap:
        raise ValueError("facts must contain at least one non-missing product fact")

    name = _format_value(fmap.get("name", "")) if "name" in fmap else ""
    category = _format_value(fmap.get("category", "")) if "category" in fmap else ""
    colours = _format_value(fmap.get("colours", "")) if "colours" in fmap else ""
    specs = _format_value(fmap.get("specs", "")) if "specs" in fmap else ""
    brand = _format_value(fmap.get("brand", "")) if "brand" in fmap else ""
    visible_text = _format_value(fmap.get("visible_text", "")) if "visible_text" in fmap else ""

    subject_parts: List[str] = []
    if colours:
        subject_parts.append(colours)
    if name:
        subject_parts.append(name)
    elif category:
        subject_parts.append(category)

    subject = " ".join(subject_parts).strip() or "product"

    details: List[str] = []
    if category and name:
        details.append(f"category: {category}")
    if specs:
        details.append(f"details: {specs}")

    exact_text = visible_text or brand
    if exact_text:
        text_rule = f"showing only the exact text '{exact_text}' if needed, no other words or logos"
    else:
        text_rule = "plain unbranded surface with no printed text, no words, no letters, no brand name, no logo"

    backdrop = BACKGROUND_STYLES[selected_style]

    if attempt == 1:
        detail_str = f", {', '.join(details)}" if details else ""
        return (
            f"Studio product photograph of a single {subject}{detail_str}, centered on a "
            f"{backdrop}, {text_rule}, natural lighting, sharp focus."
        )
    if attempt == 2:
        detail_str = f" ({'; '.join(details)})" if details else ""
        return (
            f"Clear front-facing e-commerce product photo of one {subject}{detail_str} "
            f"isolated in the center, placed on a {backdrop}, {text_rule}, crisp silhouette."
        )
    detail_str = f", {', '.join(details)}" if details else ""
    return (
        f"Minimalist high-clarity photograph featuring only one {subject}{detail_str} "
        f"filling the frame center against a {backdrop}, {text_rule}, zero extra objects."
    )


def generate_product_image(
    facts: List[Dict[str, Any]],
    style: str = DEFAULT_STYLE,
    provider: Optional[ImageProvider] = None,
) -> GeneratedImageResult:
    """Generate a 1024x1024 product image from facts, check CLIP/OCR alignment, and retry up to 2x."""
    selected_style = (style or DEFAULT_STYLE).strip().lower()
    active_provider = provider or get_image_provider()
    provider_name = os.getenv("IMAGE_PROVIDER", "cloudflare_flux").strip().lower()
    model_name = getattr(active_provider, "model_name", type(active_provider).__name__)

    start = time.perf_counter()
    attempts: List[Dict[str, Any]] = []
    last_image_bytes: bytes = b""
    last_alignment: Dict[str, Any] = {}

    for attempt_num in range(1, MAX_GENERATION_ATTEMPTS + 1):
        prompt = build_generation_prompt(facts=facts, style=selected_style, attempt=attempt_num)
        image_bytes = active_provider.generate_image(prompt=prompt, size=(1024, 1024))
        alignment = check_alignment(image_bytes=image_bytes, facts=facts)

        attempts.append(
            {
                "attempt": attempt_num,
                "prompt": prompt,
                "score": alignment["score"],
                "margin": alignment["margin"],
                "passed": alignment["passed"],
                "ocr_checked": alignment["ocr_checked"],
                "reason_codes": alignment["reason_codes"],
            }
        )

        last_image_bytes = image_bytes
        last_alignment = alignment

        if alignment["passed"]:
            break

        logger.warning(
            "Attempt %d alignment failed (%s); %s",
            attempt_num,
            alignment["reason_codes"],
            "retrying with adjusted prompt." if attempt_num < MAX_GENERATION_ATTEMPTS else "max retries reached.",
        )

    elapsed = round(time.perf_counter() - start, 3)
    flagged = not last_alignment["passed"]
    reason_codes = list(last_alignment.get("reason_codes", [])) if flagged else []

    return GeneratedImageResult(
        image_bytes=last_image_bytes,
        label="ai-generated",
        alignment={
            "score": last_alignment["score"],
            "margin": last_alignment["margin"],
            "passed": last_alignment["passed"],
            "ocr_checked": last_alignment["ocr_checked"],
        },
        attempts=attempts,
        flagged=flagged,
        reason_codes=reason_codes,
        seconds=elapsed,
        provider_name=provider_name,
        model_name=model_name,
    )
