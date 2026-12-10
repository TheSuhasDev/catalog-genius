import io
import logging
import os
import re
from typing import Any, Dict, List, Optional, Set, Tuple

import open_clip
import torch
from PIL import Image

from ocr_client import extract_ocr_lines_with_status

logger = logging.getLogger(__name__)

ALIGNMENT_MARGIN_THRESHOLD = float(os.getenv("ALIGNMENT_MARGIN_THRESHOLD", "0.02"))
CLIP_MODEL_NAME = "ViT-B-32"
CLIP_PRETRAINED = "openai"

_DISTRACTOR_POOL = [
    "a stainless steel insulated water bottle",
    "a pair of black wireless over-ear headphones",
    "a white ceramic coffee mug with handle",
    "a brown leather laptop backpack",
    "a potted green succulent plant in a clay pot",
    "a wooden analog wristwatch on a strap",
    "a pair of white athletic running sneakers",
    "a clear glass bottle of olive oil",
]

_clip_bundle: Optional[Tuple[Any, Any, Any, str]] = None


def _get_clip():
    """Lazily load CLIP ViT-B/32 on GPU if available, otherwise CPU."""
    global _clip_bundle
    if _clip_bundle is not None:
        return _clip_bundle

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model, _, preprocess = open_clip.create_model_and_transforms(
        CLIP_MODEL_NAME,
        pretrained=CLIP_PRETRAINED,
        device=device,
        quick_gelu=True,
    )
    model.eval()
    tokenizer = open_clip.get_tokenizer(CLIP_MODEL_NAME)
    _clip_bundle = (model, preprocess, tokenizer, device)
    return _clip_bundle


def _flatten_fact_value(value: Any) -> str:
    if value is None or value == "":
        return ""
    if isinstance(value, list):
        parts = [_flatten_fact_value(v) for v in value]
        return ", ".join(p for p in parts if p)
    if isinstance(value, dict):
        parts = []
        for k, v in value.items():
            sub = _flatten_fact_value(v)
            if sub:
                parts.append(f"{k}: {sub}")
        return ", ".join(parts)
    return str(value).strip()


def facts_to_text(facts: List[Dict[str, Any]]) -> str:
    """Build a concise descriptive string purely from non-missing Product Facts."""
    by_key: Dict[str, str] = {}
    for item in facts:
        if not isinstance(item, dict):
            continue
        if item.get("status") == "missing":
            continue
        key = str(item.get("key", "")).strip()
        text_val = _flatten_fact_value(item.get("value"))
        if key and text_val:
            by_key[key] = text_val

    ordered_parts: List[str] = []
    if by_key.get("colours"):
        ordered_parts.append(by_key["colours"])
    if by_key.get("name"):
        ordered_parts.append(by_key["name"])
    if by_key.get("category"):
        ordered_parts.append(f"({by_key['category']})")
    if by_key.get("specs"):
        ordered_parts.append(by_key["specs"])
    if by_key.get("variants"):
        ordered_parts.append(by_key["variants"])
    if by_key.get("brand"):
        ordered_parts.append(f"brand {by_key['brand']}")

    return " ".join(ordered_parts).strip()


def _tokenize_words(text: str) -> Set[str]:
    return {w.lower() for w in re.findall(r"[A-Za-z0-9]{2,}", text)}


def _select_distractors(facts_text: str, count: int = 4) -> List[str]:
    fact_tokens = _tokenize_words(facts_text)
    selected: List[str] = []
    for candidate in _DISTRACTOR_POOL:
        cand_tokens = _tokenize_words(candidate) - {"with", "in", "of", "on", "and", "the", "for"}
        if not (fact_tokens & cand_tokens):
            selected.append(candidate)
        if len(selected) == count:
            return selected

    for candidate in _DISTRACTOR_POOL:
        if candidate not in selected:
            selected.append(candidate)
        if len(selected) == count:
            break
    return selected


def _facts_word_set(facts: List[Dict[str, Any]]) -> Set[str]:
    tokens: Set[str] = set()
    for item in facts:
        if not isinstance(item, dict) or item.get("status") == "missing":
            continue
        tokens |= _tokenize_words(_flatten_fact_value(item.get("value")))
    return tokens


def check_alignment(
    image_bytes: bytes,
    facts: List[Dict[str, Any]],
    margin_threshold: float = ALIGNMENT_MARGIN_THRESHOLD,
) -> Dict[str, Any]:
    """Score image-text alignment using CLIP ViT-B/32 and optional PaddleOCR word check."""
    facts_text = facts_to_text(facts)
    if not facts_text:
        raise ValueError("Cannot check alignment: facts contain no non-missing values.")

    distractors = _select_distractors(facts_text, count=4)
    prompts = [facts_text, *distractors]

    model, preprocess, tokenizer, device = _get_clip()
    with Image.open(io.BytesIO(image_bytes)) as img:
        pil_img = img.convert("RGB")

    image_tensor = preprocess(pil_img).unsqueeze(0).to(device)
    text_tokens = tokenizer(prompts).to(device)

    with torch.no_grad():
        image_features = model.encode_image(image_tensor)
        text_features = model.encode_text(text_tokens)
        image_features = image_features / image_features.norm(dim=-1, keepdim=True)
        text_features = text_features / text_features.norm(dim=-1, keepdim=True)
        similarities = (image_features @ text_features.T).squeeze(0).tolist()

    facts_score = float(similarities[0])
    distractor_scores = [float(s) for s in similarities[1:]]
    best_distractor_score = max(distractor_scores)
    margin = facts_score - best_distractor_score

    clip_passed = (facts_score > best_distractor_score) and (margin >= margin_threshold)

    print(
        f"[CLIP alignment] facts_score={facts_score:.4f} | "
        f"best_distractor={best_distractor_score:.4f} | margin={margin:.4f} "
        f"(threshold={margin_threshold:.4f}) | distractors={[round(s, 4) for s in distractor_scores]}"
    )

    reason_codes: List[str] = []
    if not clip_passed:
        reason_codes.append("ALIGNMENT_FAIL")

    ocr_lines, ocr_checked = extract_ocr_lines_with_status([image_bytes])
    if ocr_checked and ocr_lines:
        allowed_words = _facts_word_set(facts)
        found_words: Set[str] = set()
        for line in ocr_lines:
            cleaned_line = re.sub(r"^\[Image \d+\]\s*", "", line)
            found_words |= _tokenize_words(cleaned_line)
        unexpected_words = sorted(found_words - allowed_words)
        if unexpected_words:
            logger.warning("OCR detected words not in facts: %s", unexpected_words)
            reason_codes.append("TEXT_NOT_IN_FACTS")

    passed = len(reason_codes) == 0

    return {
        "score": round(facts_score, 4),
        "margin": round(margin, 4),
        "passed": passed,
        "ocr_checked": ocr_checked,
        "best_distractor_score": round(best_distractor_score, 4),
        "distractor_scores": [round(s, 4) for s in distractor_scores],
        "reason_codes": reason_codes,
        "facts_text": facts_text,
    }
