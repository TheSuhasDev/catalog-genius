"""Structured product fact extractor merging up to 3 photos (vision + per-photo OCR) and seller text."""

from __future__ import annotations

import hashlib
import io
from typing import Any, Dict, List, Optional, Set

import httpx
from fastapi import HTTPException
from PIL import Image

from ocr_client import extract_ocr_per_image
from providers.base import ImageInput, ProviderError, TextVisionProvider
from providers.resilient_llm import get_resilient_llm_client

CANONICAL_KEYS = (
    "name",
    "variety_type",
    "brand",
    "category",
    "colours",
    "material",
    "size_weight_quantity",
    "pack_type",
    "visible_text",
    "shape",
    "condition",
    "features",
    "variants",
    "specs",
)
REQUIRED_KEYS = ("name", "category", "brand")
ALL_SOURCES = {"seller_text", "seller", "ocr", "vision"}
VALID_STATUSES = {"ok", "conflicted", "missing"}

KEY_ALIASES = {
    "variety": "variety_type",
    "type": "variety_type",
    "variety/type": "variety_type",
    "size": "size_weight_quantity",
    "weight": "size_weight_quantity",
    "quantity": "size_weight_quantity",
    "size/weight/quantity": "size_weight_quantity",
    "packaging": "pack_type",
    "pack type": "pack_type",
    "pack": "pack_type",
    "color": "colours",
    "colors": "colours",
    "colour": "colours",
}

MAX_IMAGE_BYTES = 15 * 1024 * 1024
PIL_FORMAT_TO_MIME = {
    "JPEG": "image/jpeg",
    "PNG": "image/png",
    "WEBP": "image/webp",
    "GIF": "image/gif",
    "BMP": "image/bmp",
}


def detect_image_mime(data: bytes) -> str:
    """Validate image bytes using Pillow and return an image MIME type."""
    try:
        with Image.open(io.BytesIO(data)) as img:
            fmt = (img.format or "").upper()
            img.verify()
    except Exception as exc:
        raise ValueError("Invalid or unsupported image data") from exc

    mime = PIL_FORMAT_TO_MIME.get(fmt)
    if not mime:
        raise ValueError(f"Unsupported image format: {fmt or 'unknown'}")
    return mime


async def download_images(image_urls: List[str]) -> List[ImageInput]:
    """Download 0-3 image URLs and validate they are valid images."""
    if not image_urls:
        return []

    images: List[ImageInput] = []
    headers = {"ngrok-skip-browser-warning": "true"}

    async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
        for url in image_urls:
            try:
                resp = await client.get(url, headers=headers)
            except httpx.HTTPError as exc:
                raise HTTPException(
                    status_code=400,
                    detail=f"Failed to download image URL '{url}': {exc}",
                ) from exc

            if resp.status_code >= 400:
                raise HTTPException(
                    status_code=400,
                    detail=f"Image URL '{url}' returned HTTP {resp.status_code}",
                )

            data = resp.content
            if len(data) > MAX_IMAGE_BYTES:
                raise HTTPException(
                    status_code=400,
                    detail=f"Image at '{url}' exceeds maximum allowed size",
                )

            try:
                mime_type = detect_image_mime(data)
            except ValueError as exc:
                raise HTTPException(
                    status_code=400,
                    detail=f"URL '{url}' did not return a valid image: {exc}",
                ) from exc

            images.append(ImageInput(data=data, mime_type=mime_type))

    return images


def build_extraction_prompt(seller_text: str, ocr_lines: List[str], has_images: bool) -> str:
    """Build strict JSON extraction prompt combining seller_text, per-photo ocr, and vision."""
    allowed_sources = []
    if seller_text:
        allowed_sources.append('"seller_text"')
    if has_images:
        allowed_sources.append('"vision"')
        if ocr_lines:
            allowed_sources.append('"ocr"')

    ocr_block = "\n".join(ocr_lines) if ocr_lines else "(none)"
    seller_block = seller_text if seller_text else "(none)"

    return f"""You are a strict product-catalog fact extractor.
Extract structured product facts ONLY from the provided evidence.

Allowed output keys (use ONLY these canonical keys):
- name (clear generic/product name, e.g. "Red Apple", "Haldi Powder", "Sleeveless Kurta", "Organic Green Tea")
- variety_type (e.g. "loose leaf", "turmeric powder", "sleeveless ethnic wear" if observed/stated)
- brand (EXACT full brand name as printed or written; "missing" with "" if absent)
- category (clear product category such as "Produce", "Packaged Goods", "Apparel", "Handicraft", "Tea")
- colours (list of clearly visible/stated colours)
- material (e.g. "cotton", "brass", "tin" if stated or clearly obvious like "apple"/"natural fruit" omit if unsure)
- size_weight_quantity (exact weight, volume, dimensions, or count seen on label or text, e.g. "100 g", "200 g")
- pack_type (e.g. "pouch", "tin", "loose", "jar", "bottle", "box" if visible or stated)
- visible_text (exact words/lines printed on the product packaging/label ONLY when images are provided)
- shape (visual form/silhouette, e.g. "round whole fruit", "stand-up rectangular pouch", "long knee-length tunic")
- condition (e.g. "fresh whole", "new packaged", "new")
- features (notable visual/factual traits, e.g. ["stem and leaf intact", "mandarin collar", "chest pocket", "glossy skin"])

Available sources for this request: {", ".join(allowed_sources)}

Rules:
1. Return STRICT JSON ONLY matching this exact schema:
{{
  "facts": [
    {{
      "key": "<one of the canonical keys above>",
      "value": "<string, list, or object from the primary source>",
      "source": "seller_text" | "ocr" | "vision",
      "confidence": 0.95,
      "status": "ok" | "conflicted" | "missing",
      "alternatives": [
        {{"value": "<conflicting value>", "source": "seller_text" | "ocr" | "vision"}}
      ]
    }}
  ]
}}
2. Source fidelity:
   - "seller_text": explicitly stated in the seller description below.
   - "ocr": explicitly printed in the OCR text lines below.
   - "vision": directly observed visually in the provided photos.
3. Multi-photo merging & conflicts:
   - You may receive 1 to 3 photos (front/back/angles or multiple uploads). Read OCR and visual details across ALL photos.
   - Merge compatible details (for example, front brand + back weight OCR).
   - If two photos, OCR lines, or seller_text DISAGREE on a key (including different weights, colours, or different products in different photos), ALWAYS output the primary photo/source value in "value", set "status": "conflicted", and list the disagreeing value(s) in "alternatives". NEVER return all keys as "missing" when products differ across photos—pick Image 1's item and flag conflicts!
4. Anti-hallucination:
   - You MAY infer obvious visual traits like "name", "category", "colours", "shape", "pack_type", "condition", and visual "features" (e.g. collar style, pocket, glossy skin, leaf intact) from clearly visible details.
   - NEVER guess "brand", "material" (unless obviously visible/written), "size_weight_quantity", origin, certifications, or specs you cannot see or read!
   - Keep "brand" with "value": "", "status": "missing", "confidence": 0.0 when no brand is visible or stated.
   - If no images are provided (text-only input), NEVER create a "visible_text" fact.
5. For "name", "category", or "brand": ALWAYS include the key (with "status": "missing" and "value": "" if absent). Omit optional keys that have no evidence.

Seller Description (source = "seller_text"):
{seller_block}

OCR Text from Images (source = "ocr"):
{ocr_block}
"""


def _is_empty_value(val: Any) -> bool:
    if val is None:
        return True
    if isinstance(val, str):
        return not val.strip()
    if isinstance(val, (list, dict, tuple, set)):
        return len(val) == 0
    return False


def _sanitize_source(raw_source: Any, allowed_sources: Set[str], fallback_source: str) -> str:
    src = str(raw_source or "").strip().lower()
    if src == "seller":
        src = "seller_text"
    if src in allowed_sources:
        return src
    return fallback_source


def _default_confidence(source: str, status: str) -> float:
    if status == "missing":
        return 0.0
    if source in ("seller_text", "seller", "ocr"):
        return 0.95
    if status == "conflicted":
        return 0.65
    return 0.85


def normalize_extracted_facts(
    raw_facts: List[Dict[str, Any]],
    has_images: bool,
    has_seller_text: bool,
    has_ocr_text: bool,
) -> List[Dict[str, Any]]:
    allowed_sources: Set[str] = set()
    if has_seller_text:
        allowed_sources.add("seller_text")
    if has_images:
        allowed_sources.add("vision")
        if has_ocr_text:
            allowed_sources.add("ocr")

    default_source = "vision" if has_images else "seller_text"
    allowed_keys_set = set(CANONICAL_KEYS)

    by_key: Dict[str, Dict[str, Any]] = {}
    for item in raw_facts:
        if not isinstance(item, dict):
            continue
        raw_key = str(item.get("key", "")).strip().lower().replace(" ", "_")
        key = KEY_ALIASES.get(raw_key, raw_key)
        if key not in allowed_keys_set:
            continue

        if not has_images and key == "visible_text":
            continue

        src = _sanitize_source(item.get("source"), allowed_sources, default_source)
        status = str(item.get("status", "ok")).strip().lower()
        if status not in VALID_STATUSES:
            status = "ok"

        val = item.get("value", "")
        raw_alts = item.get("alternatives")
        alternatives: List[Dict[str, Any]] = []
        if isinstance(raw_alts, list):
            for alt in raw_alts:
                if isinstance(alt, dict) and not _is_empty_value(alt.get("value")):
                    alternatives.append(
                        {
                            "value": alt.get("value"),
                            "source": _sanitize_source(alt.get("source"), allowed_sources, default_source),
                        }
                    )

        raw_conf = item.get("confidence")
        try:
            conf = float(raw_conf) if raw_conf is not None else _default_confidence(src, status)
        except (TypeError, ValueError):
            conf = _default_confidence(src, status)
        conf = round(max(0.0, min(1.0, conf)), 2)

        if key in by_key:
            # Merge repeated keys across sources as conflict when values disagree
            prev = by_key[key]
            if not _is_empty_value(val) and prev["value"] != val:
                if _is_empty_value(prev["value"]):
                    prev["value"] = val
                    prev["source"] = src
                    prev["status"] = "ok"
                    prev["confidence"] = conf
                else:
                    alt_entry = {"value": val, "source": src}
                    if alt_entry not in prev["alternatives"]:
                        prev["alternatives"].append(alt_entry)
                    prev["status"] = "conflicted"
            continue

        if _is_empty_value(val):
            if key in REQUIRED_KEYS:
                by_key[key] = {
                    "key": key,
                    "value": "",
                    "source": src,
                    "confidence": 0.0,
                    "status": "missing",
                    "alternatives": [],
                }
            continue

        deduped_alts: List[Dict[str, Any]] = []
        for alt in alternatives:
            if alt["value"] != val and alt not in deduped_alts:
                deduped_alts.append(alt)

        if deduped_alts:
            status = "conflicted"
        elif status in ("conflicted", "missing"):
            status = "ok"

        by_key[key] = {
            "key": key,
            "value": val,
            "source": src,
            "confidence": conf,
            "status": status,
            "alternatives": deduped_alts,
        }

    for req_key in REQUIRED_KEYS:
        if req_key not in by_key:
            by_key[req_key] = {
                "key": req_key,
                "value": "",
                "source": default_source,
                "confidence": 0.0,
                "status": "missing",
                "alternatives": [],
            }

    return [by_key[k] for k in CANONICAL_KEYS if k in by_key]


def extract_facts_with_meta(
    images: List[ImageInput],
    description: str,
    provider: Optional[TextVisionProvider] = None,
) -> Dict[str, Any]:
    """Run per-photo OCR + ResilientLLMClient (with fallback/cache) and normalize facts."""
    seller_text = description.strip()
    per_image_ocr, ocr_checked = extract_ocr_per_image([img.data for img in images]) if images else ([], False)
    ocr_lines: List[str] = []
    for idx, lines in enumerate(per_image_ocr, start=1):
        for line in lines:
            ocr_lines.append(f"[Photo {idx} OCR] {line}")

    prompt = build_extraction_prompt(
        seller_text=seller_text,
        ocr_lines=ocr_lines,
        has_images=len(images) > 0,
    )

    image_hashes = [hashlib.sha256(img.data).hexdigest() for img in images]

    def _validate_facts_json(raw: Any) -> Dict[str, Any]:
        if not isinstance(raw, dict) or not isinstance(raw.get("facts"), list):
            raise ValueError("Response JSON did not contain a valid 'facts' list.")
        return raw

    client = get_resilient_llm_client()
    res = client.extract_json(
        task="extract_facts",
        prompt=prompt,
        images=images if images else None,
        preferred_provider="gemini",
        cache_input={
            "prompt_v": 3,
            "seller_text": seller_text,
            "ocr_lines": ocr_lines,
            "image_hashes": image_hashes,
        },
        validator=_validate_facts_json,
        allow_cache=(provider is None),
        explicit_provider=provider,
    )

    facts = normalize_extracted_facts(
        raw_facts=res.data["facts"],
        has_images=len(images) > 0,
        has_seller_text=bool(seller_text),
        has_ocr_text=bool(ocr_lines),
    )

    # Ensure merged multi-photo OCR text is captured even if LLM missed visible_text
    if ocr_lines and has_key(facts, "visible_text") is False and len(images) > 0:
        merged_ocr = " | ".join(
            " ".join(lines) for lines in per_image_ocr if lines
        ).strip()
        if merged_ocr:
            facts.append(
                {
                    "key": "visible_text",
                    "value": merged_ocr,
                    "source": "ocr",
                    "confidence": 0.95,
                    "status": "ok",
                    "alternatives": [],
                }
            )

    return {
        "facts": facts,
        "provider": res.provider,
        "model": res.model,
        "usage": res.usage_dict,
        "cached": res.cached,
        "fallback_used": res.fallback_used,
        "ocr_checked": ocr_checked,
        "ocr_lines": ocr_lines,
    }


def has_key(facts: List[Dict[str, Any]], key: str) -> bool:
    return any(f.get("key") == key for f in facts)


def extract_facts_from_inputs(
    images: List[ImageInput],
    description: str,
    provider: Optional[TextVisionProvider] = None,
) -> List[Dict[str, Any]]:
    """Run optional OCR + ResilientLLMClient and return normalized facts list."""
    return extract_facts_with_meta(images, description, provider=provider)["facts"]
