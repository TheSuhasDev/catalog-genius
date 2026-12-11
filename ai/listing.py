"""Category-aware multilingual listing generator with code lint, quality score, combined HI/KN translation, and resilient fallbacks."""

from __future__ import annotations

import json
import logging
import os
import re
import time
from typing import Any, Dict, List, Optional, Set, Tuple

from claims import verify_claims, verify_multilingual_claims
from providers.base import ProviderError, TextVisionProvider
from providers.resilient_llm import get_resilient_llm_client

logger = logging.getLogger(__name__)

PROMPT_VERSION = "v3"
LISTING_FIELDS = ("title", "bullets", "description", "attributes", "tags", "category")

BANNED_PHRASES = (
    "net weight",
    "high-quality",
    "high quality",
    "our shop",
    "looking for",
    "authentic",
    "genuine",
    "original",
    "pure",
    "premium",
    "best",
    "handmade",
    "traditional",
    "durable",
    "organic",
    "natural",
    "fresh",
    "certified",
    "manufactured",
    "classic",
    "simple",
    "stylish",
    "perfect",
    "ideal",
    "comfortable",
    "elegant",
    "beautiful",
    "great",
    "stunning",
    "wardrobe",
    "collection",
    "selection",
    "welcome",
    "product data",
    "as listed",
    "specified",
    "variant",
    "listing",
    "catalog",
    "catalogue",
    "data",
)

COMMON_ENGLISH_UNTRANSLATED_WORDS = {
    "red", "green", "blue", "yellow", "black", "white", "orange", "brown", "pink", "purple", "grey", "gray", "gold", "silver",
    "packaged", "spice", "powder", "fruit", "vegetable", "vegetables", "food", "goods", "clothing", "apparel", "shirt", "kurta",
    "cotton", "pouch", "packet", "pack", "tin", "jar", "bottle", "box", "bag", "men", "women", "kids", "brand", "weight",
    "colour", "colours", "color", "colors", "category", "material", "size", "handicraft", "apple", "tea", "loose", "leaf",
}

FILLER_REGEXES = (
    re.compile(r"\bis categorized as\b", re.IGNORECASE),
    re.compile(r"\bcategorized under\b", re.IGNORECASE),
    re.compile(r"\bthe product is named\b", re.IGNORECASE),
    re.compile(r"\bcategory item\b", re.IGNORECASE),
    re.compile(r"\binformation provided\b", re.IGNORECASE),
    re.compile(r"\bavailable colours are\b", re.IGNORECASE),
    re.compile(r"\bproduct name\b", re.IGNORECASE),
)

NUMBER_PATTERN = re.compile(r"\b\d+(?:\.\d+)?\b")
NUM_UNIT_PATTERN = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:kg|gm|gms|g|mg|ml|ltr|litre|litres|l|cm|mm|m|inch|inches|oz|lb|pcs|pack|packs|pieces|watts?|w)\b",
    re.IGNORECASE,
)
SPELLED_UNIT_PATTERN = re.compile(
    r"\b(?:kilogram|kilograms|gram|grams|milligram|milligrams|litre|litres|liter|liters|millilitre|millilitres|centimeter|centimeters|inch|inches|ounce|ounces|pound|pounds)\b",
    re.IGNORECASE,
)
REPEATED_UNIT_PATTERN = re.compile(r"\b([A-Za-z]{1,6})\s+\1\b", re.IGNORECASE)

SUGGESTED_DETAIL_CHIPS = [
    {"key": "size_weight_quantity", "label": "Weight / quantity"},
    {"key": "origin", "label": "Origin"},
    {"key": "variety_type", "label": "Variety / type"},
    {"key": "price", "label": "Price"},
    {"key": "shelf_life", "label": "Shelf life"},
]


def _partition_facts(facts: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[str]]:
    usable: List[Dict[str, Any]] = []
    omitted: List[str] = []
    for item in facts:
        if not isinstance(item, dict):
            continue
        key = str(item.get("key", "")).strip()
        status = str(item.get("status", "ok")).strip().lower()
        val = item.get("value")
        if not key:
            continue
        if status == "missing":
            continue
        if status == "conflicted":
            omitted.append(key)
            continue
        if val in (None, "", [], {}):
            continue
        usable.append({"key": key, "value": val, "source": item.get("source", "vision")})
    return usable, omitted


def _flatten_facts_text(usable_facts: List[Dict[str, Any]]) -> str:
    parts: List[str] = []
    for item in usable_facts:
        parts.append(str(item.get("key", "")))
        val = item.get("value")
        if isinstance(val, dict):
            for k, v in val.items():
                parts.append(f"{k} {v}")
        elif isinstance(val, list):
            parts.extend(str(v) for v in val)
        else:
            parts.append(str(val))
    return " ".join(parts)


def _allowed_banned_words(facts_text: str) -> Set[str]:
    lowered = facts_text.lower()
    return {p for p in BANNED_PHRASES if re.search(rf"\b{re.escape(p)}\b", lowered)}


def _scan_text_offenders(
    text: str,
    forbidden_phrases: List[str],
    allowed_numbers: Set[str],
    allowed_num_units: Set[str],
    allowed_spelled_units: Set[str],
) -> List[str]:
    found: List[str] = []
    lowered = text.lower()
    for phrase in forbidden_phrases:
        if re.search(rf"\b{re.escape(phrase)}\b", lowered):
            found.append(phrase)
    for num in NUMBER_PATTERN.findall(text):
        if num not in allowed_numbers:
            found.append(f"number:{num}")
    for num_unit in NUM_UNIT_PATTERN.findall(text):
        norm = re.sub(r"\s+", "", num_unit.lower())
        if norm not in allowed_num_units:
            found.append(f"unit:{num_unit.strip()}")
    for unit_word in SPELLED_UNIT_PATTERN.findall(text):
        if unit_word.lower() not in allowed_spelled_units:
            found.append(f"unit:{unit_word}")
    return list(dict.fromkeys(found))


def _scan_listing(en_listing: Dict[str, Any], usable_facts: List[Dict[str, Any]]) -> Dict[str, List[str]]:
    facts_text = _flatten_facts_text(usable_facts)
    allowed_banned = _allowed_banned_words(facts_text)
    forbidden_phrases = [p for p in BANNED_PHRASES if p not in allowed_banned]
    allowed_numbers = set(NUMBER_PATTERN.findall(facts_text))
    allowed_num_units = {re.sub(r"\s+", "", u.lower()) for u in NUM_UNIT_PATTERN.findall(facts_text)}
    allowed_spelled_units = {u.lower() for u in SPELLED_UNIT_PATTERN.findall(facts_text)}

    offenders_by_field: Dict[str, List[str]] = {}
    for field_name in ("title", "description", "category"):
        hits = _scan_text_offenders(
            str(en_listing.get(field_name, "")),
            forbidden_phrases,
            allowed_numbers,
            allowed_num_units,
            allowed_spelled_units,
        )
        if hits:
            offenders_by_field[field_name] = hits
    for idx, bullet in enumerate(en_listing.get("bullets", [])):
        hits = _scan_text_offenders(
            bullet, forbidden_phrases, allowed_numbers, allowed_num_units, allowed_spelled_units
        )
        if hits:
            offenders_by_field[f"bullets[{idx}]"] = hits
    return offenders_by_field


def lint_english_listing(en_listing: Dict[str, Any], usable_facts: List[Dict[str, Any]]) -> List[str]:
    """Deterministic code-side quality linter catching field-echoes, repeated tokens, duplicates, and filler."""
    errors: List[str] = []
    title = str(en_listing.get("title", "")).strip()
    bullets = [str(b).strip() for b in (en_listing.get("bullets") or []) if str(b).strip()]
    description = str(en_listing.get("description", "")).strip()

    # 1. Repeated token check inside title (e.g. "Apple Apple, red")
    title_words = [w.lower() for w in re.findall(r"[A-Za-z0-9]+", title) if len(w) >= 3]
    seen_title: Set[str] = set()
    for w in title_words:
        if w in seen_title:
            errors.append(f"Title repeats the word '{w}': '{title}'")
            break
        seen_title.add(w)

    # 2. Bullet quality checks: no fact key echoing, minimum 3 words, no Key: prefix
    fact_keys_norm = {str(f.get("key", "")).replace("_", " ").strip().lower() for f in usable_facts}
    seen_bullets: Set[str] = set()
    for idx, b in enumerate(bullets):
        words = re.findall(r"[A-Za-z0-9]+", b)
        if len(words) < 3:
            errors.append(f"Bullet[{idx}] '{b}' is too short (< 3 words)")
        b_low = b.lower()
        for fk in fact_keys_norm:
            if fk and (b_low == fk or b_low.endswith(f" {fk}") or b_low.startswith(f"{fk} ")):
                if len(words) <= 3:
                    errors.append(f"Bullet[{idx}] '{b}' echoes fact key '{fk}'")
                    break
        if re.match(r"^[A-Za-z][A-Za-z /]{1,24}:\s", b):
            errors.append(f"Bullet[{idx}] '{b}' uses a 'Label:' prefix")
        if b_low in seen_bullets:
            errors.append(f"Bullet[{idx}] '{b}' duplicates another bullet")
        seen_bullets.add(b_low)

    # 3. Description filler & sentence duplicate checks
    for rx in FILLER_REGEXES:
        if rx.search(description):
            errors.append(f"Description contains filler phrasing matching '{rx.pattern}'")

    sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", description) if s.strip()]
    seen_sents: Set[str] = set()
    for s in sents:
        norm_s = re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()
        if norm_s in seen_sents:
            errors.append("Description contains duplicate sentences")
            break
        seen_sents.add(norm_s)

    rich_fact_count = len([f for f in usable_facts if f.get("key") != "visible_text"])
    word_count = len(description.split())
    if rich_fact_count >= 4 and word_count < 25:
        errors.append(f"Description is under 25 words ({word_count}) despite {rich_fact_count} usable facts")

    offenders = _scan_listing(en_listing, usable_facts)
    if offenders:
        errors.append(f"Forbidden/unverified terms found: {offenders}")

    return errors


def _detect_category_bucket(usable_facts: List[Dict[str, Any]]) -> str:
    cat = " ".join(
        str(f.get("value", "")).lower()
        for f in usable_facts
        if f.get("key") in ("category", "name")
    )
    if any(k in cat for k in ("fruit", "produce", "vegetable", "apple", "mango", "tomato", "banana")):
        return "produce"
    if any(k in cat for k in ("apparel", "clothing", "kurta", "shirt", "dress", "saree", "wear", "jacket")):
        return "apparel"
    if any(k in cat for k in ("spice", "tea", "packaged", "pouch", "powder", "food", "biscuit", "oil")):
        return "packaged_goods"
    return "general"


def _extract_allowed_brand_and_units(usable_facts: List[Dict[str, Any]]) -> Tuple[Set[str], Set[str], str]:
    brand_name = ""
    brand_tokens: Set[str] = set()
    unit_tokens: Set[str] = set()
    for item in usable_facts:
        key = str(item.get("key", "")).strip().lower()
        val = item.get("value")
        text_val = _flatten_facts_text([item])
        if key == "brand" and isinstance(val, str) and val.strip():
            brand_name = val.strip()
            for tok in re.findall(r"[A-Za-z]+", brand_name):
                brand_tokens.add(tok.lower())
        for _, unit in re.findall(r"\b(\d+(?:\.\d+)?)\s*([a-zA-Z]+)\b", text_val):
            unit_tokens.add(unit.lower())
    return brand_tokens, unit_tokens, brand_name


def postprocess_listing(listing_dict: Dict[str, Any], lang: str) -> Dict[str, Any]:
    cleaned = dict(listing_dict)
    raw_tags = cleaned.get("tags") or []
    processed: List[str] = []
    seen: Set[str] = set()

    for tag in raw_tags:
        val = re.sub(r"\s+", " ", str(tag).replace("_", " ")).strip()
        if lang == "en":
            val = val.lower()
        if not val or "," in val:
            continue
        dedup_key = val.lower() if lang == "en" else val
        if dedup_key not in seen:
            seen.add(dedup_key)
            processed.append(val)
        if len(processed) == 8:
            break

    while len(processed) < 5:
        fallback_tok = str(cleaned.get("category") or cleaned.get("title") or "item").split()[0]
        if lang == "en":
            fallback_tok = fallback_tok.lower()
        if fallback_tok and fallback_tok not in seen:
            seen.add(fallback_tok)
            processed.append(fallback_tok)
        else:
            break

    cleaned["tags"] = processed[:8]
    return cleaned


def _validate_target_script_field(
    text: str,
    field_label: str,
    lang: str,
    allowed_brand_tokens: Set[str],
    allowed_unit_tokens: Set[str],
    require_target_char: bool = True,
) -> None:
    if REPEATED_UNIT_PATTERN.search(text):
        raise ValueError(f"{lang}.{field_label} contains repeated unit/word ('{text}')")

    target_range = (0x0900, 0x097F) if lang == "hi" else (0x0C80, 0x0CFF)
    has_target = False
    for ch in text:
        cp = ord(ch)
        if target_range[0] <= cp <= target_range[1]:
            has_target = True
            continue
        if cp in (0x200C, 0x200D, 0x0964, 0x0965) or cp < 128 or ch in "–—’‘“”•":
            continue
        raise ValueError(f"{lang}.{field_label} contains disallowed non-{lang} character '{ch}'")

    allowed_latin = allowed_brand_tokens | allowed_unit_tokens
    latin_words = re.findall(r"[A-Za-z]+", text)
    disallowed = [w for w in latin_words if w.lower() not in allowed_latin]
    if disallowed:
        raise ValueError(
            f"{lang}.{field_label} contains untranslated English words {disallowed} (only brand/units allowed)"
        )

    if require_target_char and not has_target:
        stripped = text
        for tok in allowed_latin:
            stripped = re.sub(rf"\b{re.escape(tok)}\b", "", stripped, flags=re.IGNORECASE)
        stripped = re.sub(r"[\d\s.,:;!?\-+/()\"']+", "", stripped)
        if stripped or not latin_words:
            raise ValueError(f"{lang}.{field_label} must be written in {lang} script")


def _validate_single_listing(
    data: Any,
    lang: str,
    is_english: bool = False,
    expected_bullet_count: Optional[int] = None,
    usable_facts: Optional[List[Dict[str, Any]]] = None,
    allowed_brand_tokens: Optional[Set[str]] = None,
    allowed_unit_tokens: Optional[Set[str]] = None,
    english_tags: Optional[List[str]] = None,
    thin_facts: bool = False,
) -> Dict[str, Any]:
    if not isinstance(data, dict):
        raise ValueError(f"{lang} listing must be a JSON object")

    for field in LISTING_FIELDS:
        if field not in data:
            raise ValueError(f"{lang} listing missing required field '{field}'")

    title = str(data["title"]).strip()
    if not title:
        raise ValueError(f"{lang} title must not be empty")
    if is_english and len(title) > 80:
        title = title[:80].rstrip(" ,;:-")

    raw_bullets = data["bullets"]
    if not isinstance(raw_bullets, list):
        raise ValueError(f"{lang} bullets must be a list")
    bullets = [str(b).strip() for b in raw_bullets if str(b).strip()]

    min_bullets = 2 if thin_facts else 3
    if expected_bullet_count is not None:
        if len(bullets) != expected_bullet_count:
            raise ValueError(f"{lang} bullets count ({len(bullets)}) must match English ({expected_bullet_count})")
    elif not (min_bullets <= len(bullets) <= 5):
        raise ValueError(f"{lang} bullets must contain {min_bullets} to 5 items (got {len(bullets)})")

    description = str(data["description"]).strip()
    if not description:
        raise ValueError(f"{lang} description must not be empty")
    if is_english:
        word_count = len(description.split())
        min_words = 10 if thin_facts else 25
        if word_count < min_words or word_count > 85:
            raise ValueError(
                f"English description must be {min_words} to 85 words (got {word_count})"
            )

    raw_attrs = data["attributes"]
    if not isinstance(raw_attrs, dict) or len(raw_attrs) == 0:
        raise ValueError(f"{lang} attributes must be a non-empty JSON object")
    attributes = {}
    for k, v in raw_attrs.items():
        if not str(k).strip() or v in (None, "", [], {}):
            continue
        if isinstance(v, list):
            attributes[str(k).strip()] = ", ".join(str(x).strip() for x in v if x not in (None, ""))
        elif isinstance(v, dict):
            attributes[str(k).strip()] = ", ".join(f"{sk}: {sv}" for sk, sv in v.items() if sv not in (None, ""))
        else:
            attributes[str(k).strip()] = str(v).strip()
    if not attributes:
        raise ValueError(f"{lang} attributes must contain at least one key/value pair")

    raw_tags = data["tags"]
    if not isinstance(raw_tags, list):
        raise ValueError(f"{lang} tags must be a list")
    tags: List[str] = []
    seen_tags: Set[str] = set()
    for t in raw_tags:
        cleaned = str(t).strip()
        if is_english:
            cleaned = cleaned.lower()
        if not cleaned or "," in cleaned:
            continue
        dk = cleaned.lower() if is_english else cleaned
        if dk not in seen_tags:
            seen_tags.add(dk)
            tags.append(cleaned)
    if len(tags) < 3:
        raise ValueError(f"{lang} tags must contain at least 3 valid items")

    category = str(data["category"]).strip()
    if not category:
        raise ValueError(f"{lang} category must not be empty")

    candidate = {
        "title": title,
        "bullets": bullets,
        "description": description,
        "attributes": attributes,
        "tags": tags,
        "category": category,
    }

    if is_english and usable_facts is not None:
        lint_issues = lint_english_listing(candidate, usable_facts)
        if lint_issues:
            raise ValueError("; ".join(lint_issues))

    if lang in ("hi", "kn"):
        b_toks = allowed_brand_tokens or set()
        u_toks = allowed_unit_tokens or set()
        _validate_target_script_field(title, "title", lang, b_toks, u_toks, require_target_char=True)
        _validate_target_script_field(description, "description", lang, b_toks, u_toks, require_target_char=True)
        _validate_target_script_field(category, "category", lang, b_toks, u_toks, require_target_char=True)
        for idx, b in enumerate(bullets):
            _validate_target_script_field(b, f"bullets[{idx}]", lang, b_toks, u_toks, require_target_char=True)
        for k, v in attributes.items():
            _validate_target_script_field(k, f"attributes_key[{k}]", lang, b_toks, u_toks, require_target_char=True)
            _validate_target_script_field(v, f"attributes[{k}]", lang, b_toks, u_toks, require_target_char=False)
        en_tag_set = {re.sub(r"\s+", " ", t.replace("_", " ")).strip().lower() for t in (english_tags or [])}
        for idx, t in enumerate(tags):
            _validate_target_script_field(t, f"tags[{idx}]", lang, b_toks, u_toks, require_target_char=False)
            norm_t = re.sub(r"\s+", " ", t.replace("_", " ")).strip().lower()
            if norm_t in en_tag_set and not any(tok in norm_t for tok in (b_toks | u_toks)):
                raise ValueError(f"{lang}.tags[{idx}] '{t}' must be translated, not copied from English")

    return postprocess_listing(candidate, lang=lang)


def _build_english_prompt(
    usable_facts: List[Dict[str, Any]],
    omitted_facts: List[str],
    category_bucket: str,
    thin_facts: bool,
    correction_note: str = "",
) -> str:
    facts_json = json.dumps(usable_facts, indent=2, ensure_ascii=False)
    omitted_note = (
        f"Do NOT mention disputed keys: {', '.join(omitted_facts)}."
        if omitted_facts
        else "No conflicted keys."
    )
    cat_guidance = {
        "produce": "Category tone (Fresh Produce): write plainly about colour, visual condition, variety/weight if present. Never repeat 'Fruit category' or echo field names.",
        "packaged_goods": "Category tone (Packaged Goods): put brand + exact item + weight/pack type clearly upfront. Never guess ingredients or shelf life.",
        "apparel": "Category tone (Apparel): state garment type, colour, neckline/sleeve/material details clearly if observed. Never guess fabric/fit not in facts.",
        "general": "Category tone (General Shop): crisp, shopper-friendly factual bullets highlighting what makes the item identifiable.",
    }[category_bucket]

    length_rule = (
        "Facts are sparse: write ONLY 2 to 3 concise natural bullets (at least 3 words each) and a concise 2-sentence description (15 to 40 words). Do NOT pad."
        if thin_facts
        else "Write 3 to 5 distinct natural bullets (at least 3 words each) and 2 to 4 complete natural sentences (30 to 70 words)."
    )

    corr_block = f"\nPREVIOUS OUTPUT FAILED LINT (FIX IMMEDIATELY):\n{correction_note}\n" if correction_note else ""

    return f"""You are a shop owner writing a natural, trustworthy English catalog listing.
Write ONLY from the Verified Product Facts below.

{cat_guidance}

Verified Product Facts:
{facts_json}

{omitted_note}
{corr_block}
Strict Rules:
1. Return STRICT JSON ONLY:
{{
  "title": "<max 80 chars, NO repeated words like 'Apple Apple'>",
  "bullets": ["<point 1 (min 3 words)>", "<point 2 (min 3 words)>"],
  "description": "<natural shopper prose>",
  "attributes": {{"<Attribute>": "<value>"}},
  "tags": ["<5 to 8 concise lowercase tags>"],
  "category": "<clean category>"
}}
2. Title: Brand (if present) + clear product name + primary differentiator (weight, pack, or colour). NEVER duplicate any word (e.g. write "Red & Green Apple" or "Whole Red Apple", NEVER "Apple Apple").
3. Bullets ({length_rule}):
   - Every bullet must read like real buyer-facing copy grounded in a fact (e.g., "Bright red skin with green leaf" or "100 g red stand-up spice pouch").
   - NEVER echo fact labels ("Apple name", "Fruit category item", "Weight: 100 g", "red colour").
   - Minimum 3 words per bullet; no duplicate bullets.
4. Description:
   - Write crisp, natural shopper sentences with NO filler ("is categorized as", "the product is named", "available colours are", "as listed").
   - NO invented weight, origin, shelf life, certifications, organic claims, benefits, or uses not in the facts.
5. Forbidden superlatives unless present in facts: authentic, pure, premium, organic, certified, best, handmade, natural, fresh, traditional, classic, ideal, perfect.
"""


def _build_combined_translation_prompt(
    en_listing: Dict[str, Any],
    brand_name: str = "",
    correction_note: str = "",
) -> str:
    en_json = json.dumps(en_listing, indent=2, ensure_ascii=False)
    bullet_count = len(en_listing["bullets"])
    brand_rule = (
        f'Keep ONLY brand "{brand_name}" in Latin letters.'
        if brand_name
        else "Translate ALL words including generic product names (e.g. Apple -> सेब / ಸೇಬು); keep NO English nouns."
    )
    corr = f"\nFix validation issue:\n{correction_note}\n" if correction_note else ""

    return f"""Translate the finished English listing below into natural Hindi ("hi", Devanagari) AND Kannada ("kn", Kannada script) in ONE JSON response.

English Listing:
{en_json}
{corr}
Return STRICT JSON ONLY:
{{
  "hi": {{
    "title": "...",
    "bullets": ["<{bullet_count} Hindi bullets>"],
    "description": "...",
    "attributes": {{"<Hindi key>": "<Hindi value>"}},
    "tags": ["<5-8 Hindi tags>"],
    "category": "..."
  }},
  "kn": {{
    "title": "...",
    "bullets": ["<{bullet_count} Kannada bullets>"],
    "description": "...",
    "attributes": {{"<Kannada key>": "<Kannada value>"}},
    "tags": ["<5-8 Kannada tags>"],
    "category": "..."
  }}
}}
Rules:
1. {brand_rule}
2. Keep exact numbers and units (e.g. "100 g", NEVER "100 g g").
3. Translate EVERY colour, attribute key & value, category, and tag into Hindi / Kannada. Never leave English words like red, green, blue, fruit, spice, pouch, category, cotton, tea, leaf.
4. Exact bullet count ({bullet_count}) for both "hi" and "kn".
5. Natural meaning: "मसाला" / "ಮಸಾಲೆ" for spice; "वजन" / "ತೂಕ" for weight.
"""


def _build_single_translation_prompt(
    en_listing: Dict[str, Any],
    target_lang: str,
    correction_note: str = "",
    brand_name: str = "",
) -> str:
    en_json = json.dumps(en_listing, indent=2, ensure_ascii=False)
    bullet_count = len(en_listing["bullets"])
    lang_label = "Hindi (Devanagari script ONLY)" if target_lang == "hi" else "Kannada (Kannada script ONLY)"
    brand_rule = (
        f'Keep ONLY brand "{brand_name}" in Latin letters.'
        if brand_name
        else "Translate generic names cleanly (e.g. Apple -> सेब or ಸೇಬು); leave NO English words except measurement units."
    )
    corr = f"\nPrevious attempt failed validation (FIX THESE EXACT ISSUES):\n{correction_note}\n" if correction_note else ""

    return f"""Translate the finished English listing below into {lang_label}.

English Listing:
{en_json}
{corr}
Return STRICT JSON ONLY:
{{
  "title": "...",
  "bullets": ["<{bullet_count} bullets>"],
  "description": "...",
  "attributes": {{"<translated key>": "<translated value>"}},
  "tags": ["<5 to 8 translated tags>"],
  "category": "..."
}}
Rules:
1. {brand_rule}
2. Keep exact numbers and units (e.g. "100 g", NEVER repeated units).
3. Translate EVERY colour, attribute key & value, category, and tag into the target script.
4. Exact bullet count: {bullet_count}.
5. Never invent new claims or specs.
"""


def _deterministic_fallback_english(
    usable_facts: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Last-resort non-echo English draft ONLY used when all configured LLMs fail completely."""
    by_key = {f["key"]: f["value"] for f in usable_facts}
    name = str(by_key.get("name") or "Product").strip()
    brand = str(by_key.get("brand") or "").strip()
    cat = str(by_key.get("category") or "General").strip()
    weight = str(by_key.get("size_weight_quantity") or "").strip()
    colours = by_key.get("colours")
    colour_str = ", ".join(str(c) for c in colours) if isinstance(colours, list) else str(colours or "")

    title_parts = [p for p in (brand, name, weight or colour_str) if p]
    title = " — ".join(title_parts)[:80] or name[:80]

    bullets: List[str] = []
    if colour_str:
        bullets.append(f"Finished in {colour_str} tones")
    if weight:
        bullets.append(f"Packaged in {weight} size")
    if by_key.get("material"):
        bullets.append(f"Made with {by_key['material']}")
    if by_key.get("pack_type"):
        bullets.append(f"Supplied in a {by_key['pack_type']}")
    if by_key.get("shape"):
        bullets.append(f"Features a {by_key['shape']} profile")
    while len(bullets) < 2:
        bullets.append(f"Listed under {cat} products")

    desc_bits = [f"{name} in the {cat} category."]
    if colour_str:
        desc_bits.append(f"Observed colours: {colour_str}.")
    if weight:
        desc_bits.append(f"Pack quantity: {weight}.")
    attrs = {}
    for k, v in list(by_key.items())[:6]:
        label_k = str(k).replace("_", " ").title()
        if isinstance(v, list):
            attrs[label_k] = ", ".join(str(x) for x in v if x not in (None, ""))
        else:
            attrs[label_k] = str(v)
    tags = [w.lower() for w in re.findall(r"[A-Za-z0-9]+", f"{name} {cat} {colour_str}")][:6]
    return postprocess_listing(
        {
            "title": title,
            "bullets": bullets[:5],
            "description": " ".join(desc_bits),
            "attributes": attrs or {"Category": cat},
            "tags": tags or ["product", "catalog"],
            "category": cat,
        },
        lang="en",
    )


def compute_listing_quality(
    en_listing: Dict[str, Any],
    usable_facts: List[Dict[str, Any]],
    claims: List[Dict[str, Any]],
    language_status: Dict[str, Dict[str, Any]],
    generated_by: str,
) -> Tuple[int, List[str]]:
    score = 100
    reasons: List[str] = []

    if generated_by != "llm":
        score -= 20
        reasons.append("Fallback basic draft used (-20)")

    rich_count = len([f for f in usable_facts if f.get("key") not in ("visible_text",)])
    if rich_count <= 3:
        score -= 20
        reasons.append(f"Sparse input facts ({rich_count} facts) — add brand, weight, or origin (-20)")
    elif rich_count <= 5:
        score -= 8
        reasons.append(f"Moderate fact detail ({rich_count} facts) (-8)")
    else:
        reasons.append(f"Rich fact coverage ({rich_count} facts)")

    lint_issues = lint_english_listing(en_listing, usable_facts)
    if lint_issues:
        score -= 15
        reasons.append(f"Lint warnings remaining ({len(lint_issues)}) (-15)")

    if claims:
        en_claims = [c for c in claims if c.get("lang", "en") == "en"]
        bad_en = sum(1 for c in en_claims if c.get("status") != "supported")
        if bad_en > 0:
            penalty = min(15, bad_en * 5)
            score -= penalty
            reasons.append(f"{bad_en} claim(s) flagged during verification (-{penalty})")

    failed_langs = [l for l in ("hi", "kn") if language_status.get(l, {}).get("status") == "failed"]
    if failed_langs:
        score -= 10 * len(failed_langs)
        reasons.append(f"Missing translations: {', '.join(failed_langs)} (-{10 * len(failed_langs)})")

    return max(0, min(100, score)), reasons


def retry_single_language_listing(
    en_listing: Dict[str, Any],
    facts: List[Dict[str, Any]],
    target_lang: str,
) -> Dict[str, Any]:
    """Retry generating Hindi or Kannada translation for an existing English listing."""
    usable_facts, _ = _partition_facts(facts)
    b_toks, u_toks, brand_name = _extract_allowed_brand_and_units(usable_facts)
    expected_bullets = len(en_listing.get("bullets") or [])
    en_tags = list(en_listing.get("tags") or [])
    pref = (os.getenv("TRANSLATE_PROVIDER") or os.getenv("TEXT_VISION_PROVIDER") or "gemini").strip().lower()

    client = get_resilient_llm_client()
    res = client.extract_json(
        task=f"translate_{target_lang}",
        prompt="",
        prompt_builder=lambda note: _build_single_translation_prompt(
            en_listing, target_lang, note, brand_name=brand_name
        ),
        preferred_provider=pref,
        cache_input={
            "prompt_v": PROMPT_VERSION,
            "en": en_listing,
            "lang": target_lang,
            "brand": brand_name,
            "units": sorted(u_toks),
        },
        validator=lambda raw: _validate_single_listing(
            raw,
            lang=target_lang,
            is_english=False,
            expected_bullet_count=expected_bullets,
            allowed_brand_tokens=b_toks,
            allowed_unit_tokens=u_toks,
            english_tags=en_tags,
        ),
        reasoning_effort="minimal",
        allow_cache=True,
        max_attempts=3,
        max_targets=None,
        deadline_seconds=45.0,
    )

    hi_arg = res.data if target_lang == "hi" else None
    kn_arg = res.data if target_lang == "kn" else None
    lang_claims, claim_usage = verify_multilingual_claims(hi_arg, kn_arg, facts)

    return {
        "listing": res.data,
        "claims": lang_claims,
        "claim_usage": claim_usage,
        "status": "fallback-model" if res.fallback_used else "ok",
        "provider": res.provider,
        "model": res.model,
        "usage": res.usage_dict,
        "seconds": res.seconds,
        "error_detail": None,
    }


def generate_multilingual_listing(
    facts: List[Dict[str, Any]],
    provider: Optional[TextVisionProvider] = None,
    listing_provider: Optional[TextVisionProvider] = None,
    translate_provider: Optional[TextVisionProvider] = None,
    include_translations: bool = True,
) -> Dict[str, Any]:
    """Generate English listing, lint & verify claims, and translate HI/KN in 1 call (+ per-lang fallbacks)."""
    if not facts:
        raise ValueError("facts must be a non-empty list")

    usable_facts, omitted_facts = _partition_facts(facts)
    if not usable_facts:
        raise ValueError("No usable non-missing, non-conflicted facts were provided")

    total_start = time.perf_counter()
    rich_count = len([f for f in usable_facts if f.get("key") != "visible_text"])
    thin_facts = rich_count <= 3
    category_bucket = _detect_category_bucket(usable_facts)

    en_pref = (os.getenv("LISTING_PROVIDER") or os.getenv("TEXT_VISION_PROVIDER") or "gemini").strip().lower()
    tr_pref = (os.getenv("TRANSLATE_PROVIDER") or os.getenv("TEXT_VISION_PROVIDER") or "gemini").strip().lower()

    client = get_resilient_llm_client()
    all_calls: List[Dict[str, Any]] = []
    usage_report: Dict[str, Any] = {}

    # 1. Generate English listing with code-side lint enforced inside validator
    generated_by = "llm"
    en_status = "ok"
    en_error_detail: Optional[str] = None
    explicit_en = listing_provider or provider

    try:
        en_res = client.extract_json(
            task="listing_en",
            prompt="",
            prompt_builder=lambda note: _build_english_prompt(
                usable_facts, omitted_facts, category_bucket, thin_facts, note
            ),
            preferred_provider=en_pref,
            cache_input={
                "prompt_v": PROMPT_VERSION,
                "usable_facts": usable_facts,
                "omitted_facts": omitted_facts,
                "category_bucket": category_bucket,
                "thin_facts": thin_facts,
            },
            validator=lambda raw: _validate_single_listing(
                raw,
                lang="en",
                is_english=True,
                usable_facts=usable_facts,
                thin_facts=thin_facts,
            ),
            reasoning_effort="low",
            allow_cache=(explicit_en is None),
            explicit_provider=explicit_en,
        )
        en_listing = en_res.data
        en_prov, en_model = en_res.provider, en_res.model
        en_seconds = en_res.seconds
        en_cached = en_res.cached
        if en_res.fallback_used:
            en_status = "fallback-model"
        usage_report["en"] = en_res.usage_dict
        all_calls.append({"task": "listing_en", **en_res.usage_dict, "provider": en_prov, "model": en_model, "seconds": en_seconds})
    except ProviderError as exc:
        logger.warning("All LLMs failed for English listing (%s); generating deterministic basic draft.", exc.message)
        generated_by = "fallback"
        en_status = "fallback-model"
        en_error_detail = exc.message
        en_listing = _deterministic_fallback_english(usable_facts)
        en_prov, en_model, en_seconds, en_cached = "fallback", "deterministic", 0.01, False
        usage_report["en"] = {"calls": 0, "input_tokens": 0, "output_tokens": 0, "fallback": 1}

    # 2. Verify English claims before translating
    claim_check = verify_claims(en_listing, facts)
    en_listing = claim_check["cleaned_listing"]
    claims_table = list(claim_check["claims"])
    if claim_check.get("usage"):
        usage_report["claims"] = claim_check["usage"]
        all_calls.append({"task": "verify_claims", **claim_check["usage"], "provider": claim_check.get("provider", "")})

    # 3. Combined Hindi + Kannada translation in ONE call with per-language retry fallback (up to 2 extra tries)
    b_toks, u_toks, brand_name = _extract_allowed_brand_and_units(usable_facts)
    expected_bullets = len(en_listing["bullets"])
    en_tags = list(en_listing["tags"])

    hi_listing: Optional[Dict[str, Any]] = None
    kn_listing: Optional[Dict[str, Any]] = None
    language_status: Dict[str, Dict[str, Any]] = {
        "en": {"status": en_status, "model": f"{en_prov}:{en_model}", "error_detail": en_error_detail},
        "hi": {"status": "pending" if not include_translations else "failed", "model": "", "error_detail": None},
        "kn": {"status": "pending" if not include_translations else "failed", "model": "", "error_detail": None},
    }
    timings: Dict[str, float] = {"en": en_seconds}
    cached_map: Dict[str, bool] = {"en": en_cached}
    providers_map: Dict[str, str] = {"en": f"{en_prov}:{en_model}"}
    failed_languages: List[str] = []
    warnings: List[str] = []

    if include_translations:
        explicit_tr = translate_provider or provider

    if include_translations:
        def _validate_combined(raw: Any) -> Dict[str, Any]:
            if not isinstance(raw, dict):
                raise ValueError("Combined translation response must be a JSON object with 'hi' and 'kn'")
            if "hi" not in raw or "kn" not in raw:
                raise ValueError("Combined translation JSON must include both 'hi' and 'kn' objects")
            return {
                "hi": _validate_single_listing(
                    raw["hi"],
                    lang="hi",
                    is_english=False,
                    expected_bullet_count=expected_bullets,
                    allowed_brand_tokens=b_toks,
                    allowed_unit_tokens=u_toks,
                    english_tags=en_tags,
                ),
                "kn": _validate_single_listing(
                    raw["kn"],
                    lang="kn",
                    is_english=False,
                    expected_bullet_count=expected_bullets,
                    allowed_brand_tokens=b_toks,
                    allowed_unit_tokens=u_toks,
                    english_tags=en_tags,
                ),
            }

        try:
            comb_res = client.extract_json(
                task="translate_hi_kn",
                prompt="",
                prompt_builder=lambda note: _build_combined_translation_prompt(en_listing, brand_name=brand_name, correction_note=note),
                preferred_provider=tr_pref,
                cache_input={
                    "prompt_v": PROMPT_VERSION,
                    "en": en_listing,
                    "brand": brand_name,
                    "units": sorted(u_toks),
                    "combined": True,
                },
                validator=_validate_combined,
                reasoning_effort="minimal",
                allow_cache=(explicit_tr is None),
                explicit_provider=explicit_tr,
                max_attempts=3,
                max_targets=None,
                deadline_seconds=45.0,
            )
            hi_listing = comb_res.data["hi"]
            kn_listing = comb_res.data["kn"]
            status_flag = "fallback-model" if comb_res.fallback_used else "ok"
            label = f"{comb_res.provider}:{comb_res.model}"
            language_status["hi"] = {"status": status_flag, "model": label, "error_detail": None}
            language_status["kn"] = {"status": status_flag, "model": label, "error_detail": None}
            timings["hi"] = comb_res.seconds
            timings["kn"] = comb_res.seconds
            cached_map["hi"] = comb_res.cached
            cached_map["kn"] = comb_res.cached
            providers_map["hi"] = label
            providers_map["kn"] = label
            usage_report["translate_hi_kn"] = comb_res.usage_dict
            all_calls.append({"task": "translate_hi_kn", **comb_res.usage_dict, "provider": comb_res.provider, "model": comb_res.model, "seconds": comb_res.seconds})
        except ProviderError as comb_exc:
            logger.warning("Combined hi+kn translation failed (%s); falling back to sequential per-language retries.", comb_exc.message)
            for idx, lang_code in enumerate(("hi", "kn")):
                if idx > 0:
                    time.sleep(0.8)
                lang_human = "Hindi" if lang_code == "hi" else "Kannada"
                try:
                    single_res = retry_single_language_listing(en_listing, facts, lang_code)
                    if lang_code == "hi":
                        hi_listing = single_res["listing"]
                    else:
                        kn_listing = single_res["listing"]
                    language_status[lang_code] = {
                        "status": single_res["status"],
                        "model": f"{single_res['provider']}:{single_res['model']}",
                        "error_detail": None,
                    }
                    timings[lang_code] = single_res["seconds"]
                    cached_map[lang_code] = bool(single_res["usage"].get("cached"))
                    providers_map[lang_code] = f"{single_res['provider']}:{single_res['model']}"
                    usage_report[lang_code] = single_res["usage"]
                    all_calls.append({"task": f"translate_{lang_code}", **single_res["usage"], "provider": single_res["provider"], "model": single_res["model"], "seconds": single_res["seconds"]})
                except Exception as exc:
                    last_err = getattr(exc, "message", None) or str(exc)
                    failed_languages.append(lang_code)
                    language_status[lang_code] = {"status": "failed", "model": "", "error_detail": last_err}
                    warnings.append(f"{lang_human} translation unavailable right now; retry cleanly below.")

        # 4. Multilingual claim verification across Hindi and Kannada
        if hi_listing or kn_listing:
            multi_claims, multi_usage = verify_multilingual_claims(hi_listing, kn_listing, facts)
            claims_table.extend(multi_claims)
            if multi_usage:
                usage_report["claims_multilingual"] = multi_usage
                all_calls.append({"task": "verify_claims_multilingual", **multi_usage})

    total_seconds = round(time.perf_counter() - total_start, 3)
    timings["total"] = total_seconds

    quality_score, quality_reasons = compute_listing_quality(
        en_listing=en_listing,
        usable_facts=usable_facts,
        claims=claims_table,
        language_status=language_status,
        generated_by=generated_by,
    )

    present_keys = {str(f.get("key", "")).lower() for f in usable_facts}
    missing_suggestions = [
        chip for chip in SUGGESTED_DETAIL_CHIPS if chip["key"] not in present_keys
    ]

    return {
        "en": en_listing,
        "hi": hi_listing,
        "kn": kn_listing,
        "claims": claims_table,
        "omitted_facts": omitted_facts,
        "failed_languages": failed_languages,
        "warnings": warnings,
        "language_status": language_status,
        "generatedBy": generated_by,
        "promptVersion": PROMPT_VERSION,
        "qualityScore": quality_score,
        "qualityReasons": quality_reasons,
        "insufficientFacts": thin_facts,
        "missingDetailSuggestions": missing_suggestions if thin_facts else missing_suggestions[:3],
        "seconds": total_seconds,
        "timings": timings,
        "providers": providers_map,
        "cached": cached_map,
        "usage": usage_report,
        "calls": all_calls,
        "model": f"{en_prov}:{en_model}",
    }
