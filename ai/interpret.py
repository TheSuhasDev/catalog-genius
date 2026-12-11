"""Interpret seller change requests into structured edits while protecting photo product pixels."""

from __future__ import annotations

import json
import re
from typing import Any, Dict, List

from providers.resilient_llm import get_resilient_llm_client

PROMPT_VERSION = "interpret-v2"

# Deterministic guardrails for obvious product-altering photo requests
_PRODUCT_ALTER_PATTERNS = [
    re.compile(r"\b(change|make|turn|paint|dye|recolour|recolor)\b.*\b(apple|fruit|shirt|kurta|dress|pouch|bottle|jar|product|item|logo|label|text|font|brand|packaging|cap|leaf|stem)\b.*\b(red|blue|green|yellow|black|white|gold|silver|pink|orange|purple|bigger|smaller|different|new)\b", re.IGNORECASE),
    re.compile(r"\b(remove|erase|delete|hide|edit|change|replace|fix|add)\b.*\b(logo|brand|text|printed text|label|sticker|watermark|barcode|ingredients|weight text|mrp)\b", re.IGNORECASE),
    re.compile(r"\b(change|alter|modify|reshape|stretch|slim|enlarge)\b.*\b(shape|product|silhouette|size of the product|design of the product)\b", re.IGNORECASE),
]


def _looks_like_background_only(text: str) -> bool:
    t = text.lower()
    if any(k in t for k in ("background", "backdrop", "table", "surface", "marble", "studio", "lighting", "warm", "bright", "festive", "wood", "wooden", "crop", "listing", "title", "bullet", "description", "tag")):
        if not any(k in t for k in ("logo", "brand", "printed text", "label on", "product colour", "product color", "change colour of", "change color of")):
            return True
    return False


def _deterministic_style(text: str, current_style: str) -> str:
    t = text.lower()
    if any(w in t for w in ("wood", "wooden", "table", "rustic", "warm")):
        return "wooden_table"
    if any(w in t for w in ("marble", "counter", "kitchen", "festive", "gold")):
        return "marble_counter"
    if any(w in t for w in ("white", "clean", "studio", "minimal", "plain")):
        return "studio_white"
    return current_style or "studio_white"


def _deterministic_interpret(request_text: str, mode: str, current_style: str) -> Dict[str, Any]:
    text = request_text.strip()
    lower = text.lower()
    if mode == "photo":
        for pat in _PRODUCT_ALTER_PATTERNS:
            if pat.search(text) and not _looks_like_background_only(text):
                return {
                    "target": "image",
                    "action": "decline",
                    "parameters": {"style": current_style},
                    "refuses_product_change": True,
                    "reason": (
                        "Photo mode keeps the real product pixels identical (colour, shape, logo, and printed text cannot be modified). "
                        "You can change the background style, lighting, or crop, or update facts and listing copy."
                    ),
                    "new_facts": [],
                }

    target = "listing"
    action = "update_listing"
    if any(w in lower for w in ("background", "backdrop", "wooden", "marble", "studio", "lighting", "festive", "crop", "table", "scene")):
        target = "both" if any(w in lower for w in ("title", "bullet", "description", "add ", "price", "weight", "g ", "kg", "origin", "listing")) else "image"
        action = "regenerate_image"

    style = _deterministic_style(text, current_style)
    return {
        "target": target,
        "action": action,
        "parameters": {"style": style, "instruction": text},
        "refuses_product_change": False,
        "reason": "",
        "new_facts": [],
    }


def interpret_change_request(
    request_text: str,
    facts: List[Dict[str, Any]],
    mode: str = "photo",
    current_style: str = "studio_white",
) -> Dict[str, Any]:
    req = (request_text or "").strip()
    if not req:
        raise ValueError("Change request text must not be empty")

    # Fast check for clear photo product-alteration attempts
    quick = _deterministic_interpret(req, mode, current_style)
    if quick["refuses_product_change"]:
        return {
            **quick,
            "provider": "rule_guard",
            "model": "deterministic",
            "cached": True,
            "seconds": 0.0,
            "usage": {"calls": 0, "input_tokens": 0, "output_tokens": 0},
        }

    prompt = (
        "You interpret an e-commerce seller's change request into structured JSON.\n"
        f"Mode: {mode}\n"
        f"Current background style: {current_style}\n"
        f"Known Product Facts JSON: {json.dumps(facts, ensure_ascii=False)}\n"
        f"Seller request: {json.dumps(req, ensure_ascii=False)}\n\n"
        "Rules:\n"
        "1. In 'photo' mode, real product pixels NEVER change: requests to alter product colour, shape, logo, label, or printed text MUST set refuses_product_change=true and action='decline' with a short clear reason.\n"
        "2. Allowed photo image changes: background style ('studio_white', 'wooden_table', 'marble_counter'), lighting, crop/framing.\n"
        "3. If the seller states new factual information (e.g. weight '200 g', origin 'Coorg', material 'cotton', price 'Rs 199', brand, variety_type, shelf_life), put them in new_facts as [{key, value}] and set target='listing' or 'both'.\n"
        "4. Valid actions: 'regenerate_image', 'update_listing', 'regenerate_both', 'decline'.\n"
        "Return strict JSON ONLY with keys: target ('image'|'listing'|'both'), action, parameters ({style, lighting, crop, copy_instruction}), refuses_product_change (bool), reason (string), new_facts (list of {key, value})."
    )

    try:
        res = get_resilient_llm_client().extract_json(
            task="interpret",
            prompt=prompt,
            preferred_provider="gemini",
            reasoning_effort="low",
            cache_input={"req": req, "mode": mode, "style": current_style, "facts": facts, "v": PROMPT_VERSION},
        )
        data = res.data if isinstance(res.data, dict) else {}
        refuses = bool(data.get("refuses_product_change", False))
        if mode != "photo" or _looks_like_background_only(req):
            refuses = False
        target = str(data.get("target") or quick["target"]).lower()
        if target not in ("image", "listing", "both"):
            target = quick["target"]
        action = str(data.get("action") or quick["action"]).lower()
        params = data.get("parameters") if isinstance(data.get("parameters"), dict) else {}
        style = str(params.get("style") or quick["parameters"]["style"]).lower()
        if style not in ("studio_white", "wooden_table", "marble_counter"):
            style = _deterministic_style(req, current_style)
        params["style"] = style
        params.setdefault("instruction", req)
        raw_new_facts = data.get("new_facts") if isinstance(data.get("new_facts"), list) else []
        cleaned_facts = []
        for nf in raw_new_facts:
            if isinstance(nf, dict) and str(nf.get("key") or "").strip() and nf.get("value") not in (None, ""):
                cleaned_facts.append({"key": str(nf["key"]).strip(), "value": nf["value"]})

        return {
            "target": target,
            "action": "decline" if refuses else action,
            "parameters": params,
            "refuses_product_change": refuses,
            "reason": str(data.get("reason") or (quick["reason"] if refuses else "")),
            "new_facts": cleaned_facts,
            "provider": res.provider,
            "model": res.model,
            "cached": res.cached,
            "seconds": round(res.seconds, 3),
            "usage": res.usage_dict,
        }
    except Exception:
        return {
            **quick,
            "provider": "rule_fallback",
            "model": "deterministic",
            "cached": False,
            "seconds": 0.0,
            "usage": {"calls": 0, "input_tokens": 0, "output_tokens": 0},
        }
