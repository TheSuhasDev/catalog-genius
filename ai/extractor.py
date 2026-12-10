import hashlib
import io
import time
from typing import Any, Dict, List, Optional, Set

import httpx
from fastapi import HTTPException
from PIL import Image

from llm_cache import get_cached_response, log_usage, make_cache_key, set_cached_response
from ocr_client import extract_ocr_lines
from providers.base import ImageInput, ProviderError, TextVisionProvider
from providers.factory import get_text_vision_provider

CANONICAL_KEYS = (
    "name",
    "category",
    "brand",
    "variants",
    "specs",
    "visible_text",
    "colours",
)
REQUIRED_KEYS = ("name", "category", "brand")
ALL_SOURCES = {"seller_text", "ocr", "vision"}
VALID_STATUSES = {"ok", "conflicted", "missing"}

MAX_IMAGE_BYTES = 15 * 1024 * 1024  # 15 MB safety cap for downloads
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
    """Build strict JSON extraction prompt combining seller_text, ocr, and vision."""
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

Allowed output keys (use ONLY these keys):
- name
- category
- brand
- variants
- specs
- visible_text
- colours

Available sources for this request: {", ".join(allowed_sources)}

Rules:
1. Return STRICT JSON ONLY matching this exact schema:
{{
  "facts": [
    {{
      "key": "<one of the 7 keys above>",
      "value": "<string, list, or object from the primary source>",
      "source": "seller_text" | "ocr" | "vision",
      "status": "ok" | "conflicted" | "missing",
      "alternatives": [
        {{"value": "<conflicting value>", "source": "seller_text" | "ocr" | "vision"}}
      ]
    }}
  ]
}}
2. Every fact MUST keep the exact source it came from:
   - "seller_text": explicitly stated in the seller description below.
   - "ocr": explicitly present in the OCR text below.
   - "vision": directly observed visually in the provided images.
3. Visual inference & strict anti-hallucination:
   - When images are provided, you MAY identify the item's obvious "name" and infer "category" and "colours" from what is clearly visible (for example, a photo of an apple has category "Fruit" and colours ["red"]).
   - For "brand", extract the FULL brand name exactly as written (for example "Surya Spices", never shorten to a single word).
   - You MUST NEVER guess "brand", weight, size, material, or other "specs" or "variants" that you cannot clearly see or read in the image, OCR text, or seller description.
   - Keep status "missing" with value "" for "brand" whenever no brand is clearly visible in the image or written in the OCR text or seller description.
   - If no images are provided (text-only input), NEVER create a "visible_text" fact.
4. If two sources disagree on the same key (for example seller_text says "200 g" and ocr/vision says "100 g"), set "status": "conflicted", put one value in "value" (with its "source"), and put the disagreeing value(s) in "alternatives" each with its "source".
5. If a key is not present in any available source:
   - For "name", "category", or "brand": include it with "value": "", "status": "missing", "alternatives": [].
   - For "variants", "specs", "visible_text", "colours": omit the key if nothing is observed or stated.
6. Never invent facts beyond what is explicitly stated or clearly visible.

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


def _normalize_alternatives(raw_alts: Any, allowed_sources: Set[str]) -> List[Dict[str, Any]]:
    if not isinstance(raw_alts, list):
        return []

    normalized: List[Dict[str, Any]] = []
    for item in raw_alts:
        if isinstance(item, dict):
            val = item.get("value")
            src = item.get("source")
            if _is_empty_value(val):
                continue
            if src not in allowed_sources:
                continue
            normalized.append({"value": val, "source": src})
        elif not _is_empty_value(item):
            fallback_src = "seller_text" if allowed_sources == {"seller_text"} else "vision"
            normalized.append({"value": item, "source": fallback_src})
    return normalized


def normalize_extracted_facts(
    raw_facts: List[Dict[str, Any]],
    has_images: bool,
    has_seller_text: bool,
    has_ocr_text: bool,
) -> List[Dict[str, Any]]:
    """Enforce source attribution, conflict formatting, and missing-key rules."""
    allowed_sources: Set[str] = set()
    if has_seller_text:
        allowed_sources.add("seller_text")
    if has_images:
        allowed_sources.add("vision")
        if has_ocr_text:
            allowed_sources.add("ocr")

    default_source = "seller_text" if (has_seller_text and not has_images) else "vision"

    by_key: Dict[str, Dict[str, Any]] = {}
    for item in raw_facts:
        if not isinstance(item, dict):
            continue
        key = str(item.get("key", "")).strip()
        if key not in CANONICAL_KEYS:
            continue
        if not has_images and key == "visible_text":
            continue

        val = item.get("value")
        src = item.get("source")
        status = item.get("status", "ok")
        alternatives = _normalize_alternatives(item.get("alternatives"), allowed_sources)

        if src not in allowed_sources:
            continue

        if _is_empty_value(val):
            continue

        if status not in VALID_STATUSES:
            status = "ok"

        if key in by_key:
            existing = by_key[key]
            if existing["value"] != val:
                existing["status"] = "conflicted"
                existing["alternatives"].append({"value": val, "source": src})
            for alt in alternatives:
                if alt not in existing["alternatives"] and alt["value"] != existing["value"]:
                    existing["alternatives"].append(alt)
                    existing["status"] = "conflicted"
            continue

        deduped_alts: List[Dict[str, Any]] = []
        for alt in alternatives:
            if alt["value"] != val and alt not in deduped_alts:
                deduped_alts.append(alt)

        if deduped_alts:
            status = "conflicted"
        elif status == "conflicted":
            status = "ok"
        elif status == "missing":
            status = "ok"

        by_key[key] = {
            "key": key,
            "value": val,
            "source": src,
            "status": status,
            "alternatives": deduped_alts,
        }

    for req_key in REQUIRED_KEYS:
        if req_key not in by_key:
            by_key[req_key] = {
                "key": req_key,
                "value": "",
                "source": default_source,
                "status": "missing",
                "alternatives": [],
            }

    return [by_key[k] for k in CANONICAL_KEYS if k in by_key]


def extract_facts_with_meta(
    images: List[ImageInput],
    description: str,
    provider: Optional[TextVisionProvider] = None,
) -> Dict[str, Any]:
    """Run optional OCR + Gemini TextVisionProvider (cached) and normalize facts plus usage metadata."""
    seller_text = description.strip()
    ocr_lines = extract_ocr_lines([img.data for img in images]) if images else []

    # Facts extraction stays on Gemini unless an explicit test provider is passed
    active_provider = provider or get_text_vision_provider("gemini")
    provider_name = getattr(active_provider, "provider_name", "gemini")
    model_name = getattr(active_provider, "model_name", type(active_provider).__name__)

    prompt = build_extraction_prompt(
        seller_text=seller_text,
        ocr_lines=ocr_lines,
        has_images=len(images) > 0,
    )

    image_hashes = [hashlib.sha256(img.data).hexdigest() for img in images]
    cache_key = make_cache_key(
        provider=provider_name,
        model=model_name,
        task="extract_facts",
        input_data={"prompt": prompt, "image_hashes": image_hashes},
    )

    t0 = time.perf_counter()
    raw_result = get_cached_response(cache_key) if provider is None else None
    usage: Optional[Dict[str, int]] = None
    cached = False
    if raw_result is not None:
        cached = True
        log_usage(provider_name, model_name, "extract_facts", cached=True, seconds=time.perf_counter() - t0)
    else:
        raw_result = active_provider.extract_json(prompt=prompt, images=images)
        usage = getattr(active_provider, "last_usage", None)
        if not isinstance(raw_result, dict) or not isinstance(raw_result.get("facts"), list):
            raise ProviderError(
                status_code=502,
                message="Provider response JSON did not contain a valid 'facts' list.",
            )
        if provider is None:
            set_cached_response(cache_key, raw_result)
        log_usage(provider_name, model_name, "extract_facts", cached=False, seconds=time.perf_counter() - t0)

    raw_facts = raw_result.get("facts")
    if not isinstance(raw_facts, list):
        raise ProviderError(
            status_code=502,
            message="Provider response JSON did not contain a valid 'facts' list.",
        )

    facts = normalize_extracted_facts(
        raw_facts=raw_facts,
        has_images=len(images) > 0,
        has_seller_text=bool(seller_text),
        has_ocr_text=bool(ocr_lines),
    )
    return {
        "facts": facts,
        "provider": provider_name,
        "model": model_name,
        "usage": usage,
        "cached": cached,
    }


def extract_facts_from_inputs(
    images: List[ImageInput],
    description: str,
    provider: Optional[TextVisionProvider] = None,
) -> List[Dict[str, Any]]:
    """Run optional OCR + Gemini TextVisionProvider (cached) and normalize facts."""
    return extract_facts_with_meta(images, description, provider=provider)["facts"]
