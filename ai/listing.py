import json
import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Dict, List, Optional, Set, Tuple

from claims import verify_claims
from llm_cache import get_cached_response, log_usage, make_cache_key, set_cached_response
from providers.base import ProviderError, TextVisionProvider, is_quota_or_credit_error
from providers.factory import (
    get_listing_provider,
    get_text_vision_provider,
    get_translate_provider,
)

logger = logging.getLogger(__name__)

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
    "home use",
    "daily use",
    "cooking",
    "kitchen",
    "indian",
    "product data",
    "as listed",
    "specified",
    "variant",
    "listing",
    "data",
    "catalog",
    "catalogue",
)

COMMON_ENGLISH_UNTRANSLATED_WORDS = {
    "red",
    "yellow",
    "blue",
    "green",
    "black",
    "white",
    "brown",
    "gold",
    "brass",
    "orange",
    "pink",
    "purple",
    "grey",
    "gray",
    "silver",
    "packaged",
    "spice",
    "spices",
    "powder",
    "pouch",
    "pack",
    "packet",
    "weight",
    "colour",
    "colours",
    "color",
    "colors",
    "brand",
    "category",
    "packaging",
    "cotton",
    "kurta",
    "men",
    "women",
    "apparel",
    "handicraft",
    "material",
    "fruit",
    "apple",
    "tea",
    "almonds",
    "dry",
    "fruits",
    "product",
    "item",
    "name",
    "gender",
    "size",
}

REPEATED_UNIT_PATTERN = re.compile(r"\b([a-zA-Z]{1,6})\s+\1\b", re.IGNORECASE)

SPELLED_UNIT_PATTERN = re.compile(
    r"\b(?:grams?|kilograms?|milligrams?|milliliters?|millilitres?|liters?|litres?|ounces?|pounds?|inches)\b",
    re.IGNORECASE,
)
NUM_UNIT_PATTERN = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:g|kg|mg|ml|l|cm|mm|m|oz|lb|lbs|pcs)\b",
    re.IGNORECASE,
)
NUMBER_PATTERN = re.compile(r"\b\d+(?:\.\d+)?\b")


def _partition_facts(facts: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[str]]:
    """Filter out missing/empty facts and separate conflicted fact keys into omitted_facts."""
    usable: List[Dict[str, Any]] = []
    omitted_facts: List[str] = []

    for item in facts:
        if not isinstance(item, dict):
            continue
        key = str(item.get("key", "")).strip()
        if not key:
            continue

        status = str(item.get("status", "ok")).strip().lower()
        val = item.get("value")

        if status == "conflicted":
            if key not in omitted_facts:
                omitted_facts.append(key)
            continue

        if status == "missing" or val in (None, "", [], {}):
            continue

        usable.append({"key": key, "value": val, "source": item.get("source", "seller_text")})

    return usable, omitted_facts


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
    allowed: Set[str] = set()
    for phrase in BANNED_PHRASES:
        if re.search(rf"\b{re.escape(phrase)}\b", lowered):
            allowed.add(phrase)
    return allowed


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

    seen: Set[str] = set()
    unique: List[str] = []
    for item in found:
        if item not in seen:
            seen.add(item)
            unique.append(item)
    return unique


def _scan_listing(en_listing: Dict[str, Any], usable_facts: List[Dict[str, Any]]) -> Dict[str, List[str]]:
    """Scan all English listing fields for banned words and unverified numbers/units."""
    facts_text = _flatten_facts_text(usable_facts)
    allowed_banned = _allowed_banned_words(facts_text)
    forbidden_phrases = [p for p in BANNED_PHRASES if p not in allowed_banned]

    allowed_numbers = set(NUMBER_PATTERN.findall(facts_text))
    allowed_num_units = {re.sub(r"\s+", "", u.lower()) for u in NUM_UNIT_PATTERN.findall(facts_text)}
    allowed_spelled_units = {u.lower() for u in SPELLED_UNIT_PATTERN.findall(facts_text)}

    offenders_by_field: Dict[str, List[str]] = {}

    def _check(field_name: str, text: str) -> None:
        hits = _scan_text_offenders(
            text,
            forbidden_phrases,
            allowed_numbers,
            allowed_num_units,
            allowed_spelled_units,
        )
        if hits:
            offenders_by_field[field_name] = hits

    _check("title", en_listing.get("title", ""))
    _check("description", en_listing.get("description", ""))
    _check("category", en_listing.get("category", ""))

    for idx, bullet in enumerate(en_listing.get("bullets", [])):
        _check(f"bullets[{idx}]", bullet)

    for k, v in (en_listing.get("attributes") or {}).items():
        _check(f"attributes.{k}", f"{k} {v}")

    for idx, tag in enumerate(en_listing.get("tags", [])):
        _check(f"tags[{idx}]", tag)

    return offenders_by_field


def _strip_offending_tokens(text: str, tokens: List[str]) -> str:
    cleaned = text
    for tok in tokens:
        if tok.startswith("number:") or tok.startswith("unit:"):
            raw = tok.split(":", 1)[1]
            cleaned = re.sub(rf"\b{re.escape(raw)}\b", "", cleaned, flags=re.IGNORECASE)
        else:
            cleaned = re.sub(rf"\b{re.escape(tok)}\b", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    cleaned = re.sub(r"\s+([,.;:!?])", r"\1", cleaned)
    return cleaned.strip(" ,;:-")


def _clean_listing_offenders(
    en_listing: Dict[str, Any],
    usable_facts: List[Dict[str, Any]],
) -> Tuple[Dict[str, Any], List[str]]:
    """Remove offending sentences/bullets or offending tokens if still present after retry."""
    facts_text = _flatten_facts_text(usable_facts)
    allowed_banned = _allowed_banned_words(facts_text)
    forbidden_phrases = [p for p in BANNED_PHRASES if p not in allowed_banned]
    allowed_numbers = set(NUMBER_PATTERN.findall(facts_text))
    allowed_num_units = {re.sub(r"\s+", "", u.lower()) for u in NUM_UNIT_PATTERN.findall(facts_text)}
    allowed_spelled_units = {u.lower() for u in SPELLED_UNIT_PATTERN.findall(facts_text)}

    actions: List[str] = []
    cleaned = json.loads(json.dumps(en_listing))

    def _find(text: str) -> List[str]:
        return _scan_text_offenders(
            text,
            forbidden_phrases,
            allowed_numbers,
            allowed_num_units,
            allowed_spelled_units,
        )

    desc = cleaned["description"]
    sentences = re.split(r"(?<=[.!?])\s+", desc)
    kept_sentences: List[str] = []
    for sent in sentences:
        hits = _find(sent)
        if hits:
            msg = f"Removed description sentence containing {hits}: {sent}"
            logger.warning(msg)
            actions.append(msg)
        else:
            kept_sentences.append(sent)
    if kept_sentences:
        cleaned["description"] = " ".join(kept_sentences)
    else:
        cleaned["description"] = _strip_offending_tokens(desc, _find(desc))
        msg = "Stripped offending tokens from description fallback."
        logger.warning(msg)
        actions.append(msg)

    new_bullets: List[str] = []
    dropped_indices: List[int] = []
    for idx, b in enumerate(cleaned["bullets"]):
        hits = _find(b)
        if hits:
            if len(cleaned["bullets"]) - len(dropped_indices) - 1 >= 4:
                dropped_indices.append(idx)
                msg = f"Removed bullet[{idx}] containing {hits}: {b}"
                logger.warning(msg)
                actions.append(msg)
                continue
            stripped = _strip_offending_tokens(b, hits)
            new_bullets.append(stripped or b)
            msg = f"Stripped {hits} from bullet[{idx}]."
            logger.warning(msg)
            actions.append(msg)
        else:
            new_bullets.append(b)
    cleaned["bullets"] = new_bullets

    for field in ("title", "category"):
        hits = _find(cleaned[field])
        if hits:
            cleaned[field] = _strip_offending_tokens(cleaned[field], hits)
            msg = f"Stripped {hits} from {field}."
            logger.warning(msg)
            actions.append(msg)

    new_attrs: Dict[str, str] = {}
    for k, v in cleaned["attributes"].items():
        hits = _find(f"{k} {v}")
        if hits and len(cleaned["attributes"]) > 1:
            msg = f"Removed attribute '{k}' containing {hits}."
            logger.warning(msg)
            actions.append(msg)
            continue
        new_attrs[k] = _strip_offending_tokens(v, hits) if hits else v
    cleaned["attributes"] = new_attrs

    new_tags: List[str] = []
    for idx, t in enumerate(cleaned["tags"]):
        hits = _find(t)
        if hits:
            if len(cleaned["tags"]) > 5:
                msg = f"Removed tag[{idx}] '{t}' containing {hits}."
                logger.warning(msg)
                actions.append(msg)
                continue
            stripped = _strip_offending_tokens(t, hits)
            if stripped:
                new_tags.append(stripped)
            msg = f"Stripped {hits} from tag[{idx}]."
            logger.warning(msg)
            actions.append(msg)
        else:
            new_tags.append(t)
    cleaned["tags"] = new_tags

    return cleaned, actions


def _build_english_prompt(
    usable_facts: List[Dict[str, Any]],
    omitted_facts: List[str],
    correction_note: str = "",
    extra_forbidden: Optional[List[str]] = None,
) -> str:
    facts_json = json.dumps(usable_facts, indent=2, ensure_ascii=False)
    omitted_note = (
        f"Do NOT mention these disputed/omitted keys anywhere: {', '.join(omitted_facts)}."
        if omitted_facts
        else "No conflicted keys."
    )

    forbidden_list = ", ".join(BANNED_PHRASES)
    extra_forb_note = (
        f"\nFORBIDDEN TOKENS FROM PREVIOUS OUTPUT (DO NOT USE): {', '.join(extra_forbidden)}\n"
        if extra_forbidden
        else ""
    )
    extra_corr = f"\nPrevious attempt failed check: {correction_note}\n" if correction_note else ""

    return f"""You are a shop owner writing a concise, factual English product listing.
Write ONLY from the Verified Product Facts below.

Verified Product Facts (ONLY allowed source of truth):
{facts_json}

{omitted_note}
{extra_forb_note}{extra_corr}
Strict Rules:
1. Return STRICT JSON ONLY matching this exact schema:
{{
  "title": "<max 80 characters>",
  "bullets": ["<selling point 1>", "<selling point 2>", "<selling point 3>", "<selling point 4>"],
  "description": "<2 to 4 complete natural sentences, 30 to 70 words>",
  "attributes": {{"<attribute name>": "<value>"}},
  "tags": ["<tag1>", "<tag2>", "<tag3>", "<tag4>", "<tag5>"],
  "category": "<category string>"
}}
2. Title (max 80 chars):
   - Format: brand + product name + the most useful size, weight, or colour from the facts (for example: "Surya Spices Haldi Powder, 100 g Red Pouch").
   - If no brand is in the facts, use product name + size or material.
   - Copy brand names with exact spelling.
3. Bullets (4 to 5 items):
   - Each bullet must be a short, distinct selling point built from the facts (for example: "100 g red pouch pack", "Surya Spices packaged spice", "Red and yellow colours").
   - NEVER repeat the product name alone or the title as a bullet, and NEVER repeat the same fact twice across bullets.
   - Do NOT start bullets with ANY "Label:" prefix (never write "Product Name:", "Brand:", "Category:", "Weight:", "Packaging:", or "Colours:").
4. Description (30 to 70 words, 2 to 4 complete sentences):
   - Write 2 to 4 complete, natural, grammatical sentences joining the facts into a readable shop description (every sentence must have a subject and verb; NO sentence fragments).
   - Describe ONLY what the product is, its material, size, weight, packaging, colours, and who it is for, exactly as in the facts.
   - NO greetings, NO calls to action, NO sentences about buyer needs, NO meta filler, NO mentions of data, specifications, or listings (never write "product data", "as listed", "specified", "variant", or "listing"), and NO invented uses/origins (such as "home use", "cooking", or "indian") unless stated in the facts.
5. Strictly Forbidden Words (NEVER use unless the exact word is in Verified Product Facts):
   - {forbidden_list}
   - Say "weight" instead of "net weight".
   - NEVER invent material, size, weight, count, certification, origin, benefit, usage, or occasion not in Verified Product Facts.
   - NEVER include numbers or measurement units that are not in Verified Product Facts.
6. Attributes & Tags:
   - "attributes": flat JSON object of clean human-readable string pairs (e.g. {{"Brand": "Surya Spices", "Weight": "100 g", "Packaging": "red pouch", "Colours": "red, yellow"}}). NEVER output Python dict/list syntax.
   - "tags": 5 to 8 lowercase strings, each a single word or short phrase, NEVER containing a comma, and NOT repeating the full title.
   - "category": product category from the facts (or "Uncategorized" if absent).
"""


def _build_single_translation_prompt(
    english_listing: Dict[str, Any],
    target_lang: str,
    correction_note: str = "",
    brand_name: str = "",
) -> str:
    en_json = json.dumps(english_listing, indent=2, ensure_ascii=False)
    bullet_count = len(english_listing["bullets"])
    tag_count = len(english_listing["tags"])
    extra = f"\nPrevious attempt failed validation (FIX THESE EXACT ISSUES):\n{correction_note}\n" if correction_note else ""
    brand_rule = (
        f'Keep ONLY the exact brand name "{brand_name}" in Latin letters.'
        if brand_name
        else "There is NO brand name; translate the ENTIRE title and product name into target script with ZERO English words (e.g. Apple -> सेब / ಸೇಬು)."
    )

    if target_lang == "hi":
        lang_label = "natural Hindi in Devanagari script"
        name_example = 'for example "Haldi Powder" -> "हल्दी पाउडर", "Apple" -> "सेब", "Cotton Kurta" -> "कॉटन कुर्ता"'
        title_example = "Surya Spices हल्दी पाउडर, 100 g लाल पाउच" if brand_name else "लाल सेब"
        attr_example = 'translate ALL attribute keys and values (e.g., ब्रांड, वजन, पैकेजिंग, रंग; red pouch -> लाल पाउच; red, yellow -> लाल, पीला)'
        cat_example = "मसाला"
        tag_example = '["हल्दी पाउडर", "मसाला", "लाल पाउच", "100 g", "पीला"]'
        weight_rule = 'Use "वजन" for weight in Hindi. NEVER use a word meaning "pure" (never write "शुद्ध"). Use "मसाला" for spice.'
    else:
        lang_label = "natural Kannada in Kannada script"
        name_example = 'for example "Haldi Powder" -> "ಅರಿಶಿನ ಪುಡಿ", "Apple" -> "ಸೇಬು", "Cotton Kurta" -> "ಕಾಟನ್ ಕುರ್ತಾ"'
        title_example = "Surya Spices ಅರಿಶಿನ ಪುಡಿ, 100 g ಕೆಂಪು ಪೌಚ್" if brand_name else "ಕೆಂಪು ಸೇಬು"
        attr_example = 'translate ALL attribute keys and values (e.g., ಬ್ರ್ಯಾಂಡ್, ತೂಕ, ಪ್ಯಾಕೇಜಿಂಗ್, ಬಣ್ಣಗಳು; red pouch -> ಕೆಂಪು ಪೌಚ್; red, yellow -> ಕೆಂಪು, ಹಳದಿ)'
        cat_example = "ಮಸಾಲೆ"
        tag_example = '["ಅರಿಶಿನ ಪುಡಿ", "ಮಸಾಲೆ", "ಕೆಂಪು ಪೌಚ್", "100 g", "ಹಳದಿ"]'
        weight_rule = 'Use "ಮಸಾಲೆ" for spice and "ತೂಕ" for weight.'

    return f"""Translate the finished English product listing below into {lang_label}.

Finished English Listing:
{en_json}
{extra}
Rules:
1. Return STRICT JSON ONLY matching this exact schema:
{{
  "title": "<translated title, e.g. {title_example}>",
  "bullets": ["<translated bullet>"],
  "description": "<translated description>",
  "attributes": {{"<translated key>": "<translated value>"}},
  "tags": {tag_example},
  "category": "<translated category, e.g. {cat_example}>"
}}
2. Translate the generic product name into the target script ({name_example}). {brand_rule}
3. If a brand name and weight are present, the translated "title" MUST include the brand (in Latin letters) and the weight (e.g. "100 g").
4. Translate EVERY colour, EVERY attribute key AND value, EVERY bullet, EVERY description sentence, the category, and ALL tags into the target script! NEVER copy English tags or English words like red, yellow, packaged, spice, powder, pouch, weight, colours, or brand.
5. Keep numbers and measurement units exactly as in English (for example "100 g", NEVER repeat the unit like "100 g g").
6. {weight_rule}
7. Only target-script characters, allowed brand name (if any), numbers/units from facts, and normal punctuation are allowed — NO other Latin words or foreign scripts.
8. Keep the exact same 6 fields, bullet count ({bullet_count}), and 5 to 8 tags.
9. Do NOT add any facts or claims not in the English listing.
"""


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
        for _, unit in NUM_UNIT_PATTERN.findall(text_val) if False else re.findall(
            r"\b(\d+(?:\.\d+)?)\s*([a-zA-Z]+)\b", text_val
        ):
            unit_tokens.add(unit.lower())
    return brand_tokens, unit_tokens, brand_name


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

    # Check every character belongs to target script, ASCII, digits, or standard whitespace/punctuation
    target_range = (0x0900, 0x097F) if lang == "hi" else (0x0C80, 0x0CFF)
    has_target = False
    for ch in text:
        cp = ord(ch)
        if target_range[0] <= cp <= target_range[1]:
            has_target = True
            continue
        # Allow Devanagari/Kannada combining marks, zero-width joiners, ASCII, whitespace, common punctuation
        if cp in (0x200C, 0x200D, 0x0964, 0x0965) or cp < 128 or ch in "–—’‘“”•":
            continue
        raise ValueError(f"{lang}.{field_label} contains disallowed non-{lang} script character '{ch}'")

    # Check Latin words: only allowed brand tokens and allowed measurement units from facts
    allowed_latin = allowed_brand_tokens | allowed_unit_tokens
    latin_words = re.findall(r"[A-Za-z]+", text)
    disallowed = [w for w in latin_words if w.lower() not in allowed_latin]
    if disallowed:
        raise ValueError(
            f"{lang}.{field_label} contains untranslated English words {disallowed} (only brand/units allowed)"
        )

    if require_target_char and not has_target:
        # Allowed if purely brand + numbers/units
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
    product_name: str = "",
    allowed_brand_tokens: Optional[Set[str]] = None,
    allowed_unit_tokens: Optional[Set[str]] = None,
    english_tags: Optional[List[str]] = None,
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
    if expected_bullet_count is not None:
        if len(bullets) != expected_bullet_count:
            raise ValueError(
                f"{lang} bullets count ({len(bullets)}) must match English bullet count ({expected_bullet_count})"
            )
    elif not (4 <= len(bullets) <= 5):
        raise ValueError(f"{lang} bullets must contain 4 to 5 items (got {len(bullets)})")
    if is_english:
        lowered_title = title.lower()
        lowered_name = product_name.strip().lower()
        for b in bullets:
            lb = b.lower()
            if lb == lowered_title or (lowered_name and lb == lowered_name):
                raise ValueError(f"en bullet '{b}' repeats the title or product name")
            if re.match(r"^[A-Za-z][A-Za-z ]{1,20}:\s", b):
                raise ValueError(f"en bullet '{b}' must not start with a 'Label:' prefix")

    description = str(data["description"]).strip()
    if not description:
        raise ValueError(f"{lang} description must not be empty")
    if is_english:
        word_count = len(description.split())
        if word_count < 20 or word_count > 75:
            raise ValueError(
                f"English description must be 2 to 4 complete sentences (20 to 70 words; got {word_count} words)"
            )

    raw_attrs = data["attributes"]
    if not isinstance(raw_attrs, dict) or len(raw_attrs) == 0:
        raise ValueError(f"{lang} attributes must be a non-empty JSON object")
    attributes = {
        str(k).strip(): str(v).strip()
        for k, v in raw_attrs.items()
        if str(k).strip() and v not in (None, "")
    }
    if not attributes:
        raise ValueError(f"{lang} attributes must contain at least one key/value pair")
    for k, v in attributes.items():
        if "{'" in v or "['" in v or '{"' in v:
            raise ValueError(f"{lang} attribute '{k}' must be plain text, not raw dict/list syntax")

    raw_tags = data["tags"]
    if not isinstance(raw_tags, list):
        raise ValueError(f"{lang} tags must be a list")
    tags: List[str] = []
    seen_tags = set()
    lowered_title_for_tag = title.lower()
    for t in raw_tags:
        cleaned = str(t).strip()
        if is_english:
            cleaned = cleaned.lower()
        if not cleaned:
            continue
        if "," in cleaned:
            raise ValueError(f"{lang} tag '{cleaned}' must not contain commas")
        if is_english and cleaned == lowered_title_for_tag:
            raise ValueError(f"en tag '{cleaned}' must not repeat the title")
        dedup_k = cleaned.lower() if is_english else cleaned
        if dedup_k not in seen_tags:
            seen_tags.add(dedup_k)
            tags.append(cleaned)
    if not (5 <= len(tags) <= 8):
        raise ValueError(f"{lang} tags must contain 5 to 8 items (got {len(tags)})")

    category = str(data["category"]).strip()
    if not category:
        raise ValueError(f"{lang} category must not be empty")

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

    return {
        "title": title,
        "bullets": bullets,
        "description": description,
        "attributes": attributes,
        "tags": tags,
        "category": category,
    }


def postprocess_listing(listing: Dict[str, Any], lang: str = "en") -> Dict[str, Any]:
    """Post-process tags after validation (and before caching) with zero model calls."""
    cleaned_tags: List[str] = []
    seen: Set[str] = set()
    for tag in listing.get("tags", []):
        normalized = re.sub(r"\s+", " ", str(tag).replace("_", " ")).strip()
        if lang == "en":
            normalized = normalized.lower()
        dedup_key = normalized.lower() if lang == "en" else normalized
        if normalized and dedup_key not in seen:
            seen.add(dedup_key)
            cleaned_tags.append(normalized)
    return {**listing, "tags": cleaned_tags[:8]}


def _provider_meta(provider: TextVisionProvider) -> Tuple[str, str]:
    pname = getattr(provider, "provider_name", type(provider).__name__.lower())
    mname = getattr(provider, "model_name", type(provider).__name__)
    return pname, mname


def _call_and_validate_with_cache(
    provider: TextVisionProvider,
    task: str,
    cache_input: Any,
    prompt_builder: Callable[[str], str],
    validator: Callable[[Any], Any],
    allow_cache: bool = True,
    reasoning_effort: str = "minimal",
) -> Tuple[Any, str, str, bool, float, Optional[Dict[str, int]]]:
    """Execute a task with disk cache, schema validation retry, and usage logging."""
    pname, mname = _provider_meta(provider)
    t0 = time.perf_counter()

    if allow_cache:
        ckey = make_cache_key(pname, mname, task, cache_input)
        cached_val = get_cached_response(ckey)
        if cached_val is not None:
            try:
                validated = validator(cached_val)
                elapsed = round(time.perf_counter() - t0, 4)
                log_usage(pname, mname, task, cached=True, seconds=elapsed)
                return validated, pname, mname, True, elapsed, None
            except ValueError:
                pass
    else:
        ckey = ""

    last_validation_err: Optional[Exception] = None
    correction_note = ""

    for attempt in range(2):
        prompt = prompt_builder(correction_note)
        raw = provider.extract_json(prompt=prompt, reasoning_effort=reasoning_effort)
        usage = getattr(provider, "last_usage", None)
        try:
            validated = validator(raw)
            elapsed = round(time.perf_counter() - t0, 4)
            if allow_cache and ckey:
                set_cached_response(ckey, validated)
            log_usage(pname, mname, task, cached=False, seconds=elapsed)
            return validated, pname, mname, False, elapsed, usage
        except ValueError as exc:
            last_validation_err = exc
            correction_note = str(exc)
            if attempt == 0:
                logger.warning("Listing validation failed (%s); retrying once.", exc)
                continue
            raise ProviderError(
                status_code=502,
                message=f"Model output failed listing schema validation: {last_validation_err}",
            ) from exc

    raise ProviderError(
        status_code=502,
        message=f"Model output failed listing schema validation: {last_validation_err}",
    )


def _run_with_quota_fallback(
    primary_provider: TextVisionProvider,
    can_fallback: bool,
    task: str,
    cache_input: Any,
    prompt_builder: Callable[[str], str],
    validator: Callable[[Any], Any],
    allow_cache: bool = True,
    reasoning_effort: str = "minimal",
) -> Tuple[Any, str, str, bool, float, Optional[Dict[str, int]]]:
    try:
        return _call_and_validate_with_cache(
            provider=primary_provider,
            task=task,
            cache_input=cache_input,
            prompt_builder=prompt_builder,
            validator=validator,
            allow_cache=allow_cache,
            reasoning_effort=reasoning_effort,
        )
    except ProviderError as exc:
        is_validation_failure = "failed listing schema validation" in exc.message
        if not can_fallback or (not is_quota_or_credit_error(exc) and not is_validation_failure):
            raise
        primary_name, _ = _provider_meta(primary_provider)
        other_name = "openai" if primary_name == "gemini" else "gemini"
        logger.warning(
            "Provider '%s' failed on task '%s' (%s); trying fallback provider '%s'.",
            primary_name,
            task,
            exc.message,
            other_name,
        )
        fallback_provider = get_text_vision_provider(other_name)
        try:
            return _call_and_validate_with_cache(
                provider=fallback_provider,
                task=task,
                cache_input=cache_input,
                prompt_builder=prompt_builder,
                validator=validator,
                allow_cache=allow_cache,
                reasoning_effort=reasoning_effort,
            )
        except ProviderError as fb_exc:
            if is_quota_or_credit_error(fb_exc):
                logger.warning(
                    "Fallback provider '%s' hit quota/credit error on task '%s': %s",
                    other_name,
                    task,
                    fb_exc.message,
                )
                raise exc from fb_exc
            raise


def _translate_single_language(
    provider: TextVisionProvider,
    can_fallback: bool,
    en_listing: Dict[str, Any],
    target_lang: str,
    brand_name: str = "",
    allowed_brand_tokens: Optional[Set[str]] = None,
    allowed_unit_tokens: Optional[Set[str]] = None,
) -> Tuple[Dict[str, Any], str, str, bool, float, Optional[Dict[str, int]]]:
    expected_bullets = len(en_listing["bullets"])
    english_tags = list(en_listing.get("tags", []))
    task = f"translate_{target_lang}"
    return _run_with_quota_fallback(
        primary_provider=provider,
        can_fallback=can_fallback,
        task=task,
        cache_input={
            "en": en_listing,
            "lang": target_lang,
            "brand": brand_name,
            "units": sorted(allowed_unit_tokens or ()),
        },
        prompt_builder=lambda note: _build_single_translation_prompt(
            en_listing, target_lang, note, brand_name=brand_name
        ),
        validator=lambda raw: postprocess_listing(
            _validate_single_listing(
                raw,
                lang=target_lang,
                is_english=False,
                expected_bullet_count=expected_bullets,
                allowed_brand_tokens=allowed_brand_tokens,
                allowed_unit_tokens=allowed_unit_tokens,
                english_tags=english_tags,
            ),
            lang=target_lang,
        ),
        allow_cache=True,
        reasoning_effort="minimal",
    )


def generate_multilingual_listing(
    facts: List[Dict[str, Any]],
    provider: Optional[TextVisionProvider] = None,
    listing_provider: Optional[TextVisionProvider] = None,
    translate_provider: Optional[TextVisionProvider] = None,
) -> Dict[str, Any]:
    """Generate a tight English listing (effort='low'), self-check, and translate HI/KN in parallel (effort='minimal')."""
    if not facts:
        raise ValueError("facts must be a non-empty list")

    usable_facts, omitted_facts = _partition_facts(facts)
    if not usable_facts:
        raise ValueError("No usable non-missing, non-conflicted facts were provided")

    product_name = next(
        (str(f.get("value", "")).strip() for f in usable_facts if f.get("key") == "name"),
        "",
    )

    custom_supplied = any(p is not None for p in (provider, listing_provider, translate_provider))
    active_listing_provider = listing_provider or provider or get_listing_provider()
    active_translate_provider = translate_provider or provider or get_translate_provider()
    can_fallback = not custom_supplied

    total_start = time.perf_counter()

    # Step 1: English listing with reasoning_effort="low" (with cache + quota fallback)
    en_cache_input = {"usable_facts": usable_facts, "omitted_facts": omitted_facts, "prompt_v": 2}
    en_listing, en_prov, en_model, en_cached, en_seconds, en_usage = _run_with_quota_fallback(
        primary_provider=active_listing_provider,
        can_fallback=can_fallback,
        task="listing_en",
        cache_input=en_cache_input,
        prompt_builder=lambda note: _build_english_prompt(usable_facts, omitted_facts, note),
        validator=lambda raw: postprocess_listing(
            _validate_single_listing(
                raw, lang="en", is_english=True, product_name=product_name
            ),
            lang="en",
        ),
        allow_cache=True,
        reasoning_effort="low",
    )

    # Step 2: Self-check for banned words and unverified numbers/units
    initial_offenders_map = _scan_listing(en_listing, usable_facts)
    initial_offenders = sorted({item for vals in initial_offenders_map.values() for item in vals})
    self_check_actions: List[str] = []
    retried_for_self_check = False

    if initial_offenders:
        retried_for_self_check = True
        msg = f"Self-check found forbidden items {initial_offenders_map}; regenerating once."
        logger.warning(msg)
        self_check_actions.append(msg)

        en_t0 = time.perf_counter()
        retry_provider = get_text_vision_provider(en_prov) if can_fallback else active_listing_provider
        en_listing, en_prov, en_model, _, retry_secs, retry_usage = _run_with_quota_fallback(
            primary_provider=retry_provider,
            can_fallback=can_fallback,
            task="listing_en_selfcheck",
            cache_input={"usable_facts": usable_facts, "forbidden": initial_offenders, "prompt_v": 2},
            prompt_builder=lambda note: _build_english_prompt(
                usable_facts,
                omitted_facts,
                correction_note=note,
                extra_forbidden=initial_offenders,
            ),
            validator=lambda raw: postprocess_listing(
                _validate_single_listing(
                    raw, lang="en", is_english=True, product_name=product_name
                ),
                lang="en",
            ),
            allow_cache=False,
            reasoning_effort="low",
        )
        en_seconds = round(en_seconds + retry_secs + (time.perf_counter() - en_t0 - retry_secs), 4)
        if retry_usage:
            en_usage = retry_usage

        remaining_map = _scan_listing(en_listing, usable_facts)
        if remaining_map:
            en_listing, cleanup_actions = _clean_listing_offenders(en_listing, usable_facts)
            self_check_actions.extend(cleanup_actions)

        en_listing = postprocess_listing(en_listing, lang="en")
        ckey = make_cache_key(en_prov, en_model, "listing_en", en_cache_input)
        set_cached_response(ckey, en_listing)

    final_offenders_map = _scan_listing(en_listing, usable_facts)
    claim_check = verify_claims(en_listing, facts)
    en_listing = claim_check["cleaned_listing"]
    claims_table = claim_check["claims"]
    claims_usage = claim_check.get("usage")
    claims_provider_label = claim_check.get("provider")
    allowed_brand_tokens, allowed_unit_tokens, brand_name = _extract_allowed_brand_and_units(usable_facts)

    # Step 3: Run Hindi and Kannada translations in parallel with reasoning_effort="minimal"
    hi_listing: Optional[Dict[str, Any]] = None
    hi_prov, hi_model, hi_cached, hi_seconds, hi_usage = "", "", False, 0.0, None
    kn_listing: Optional[Dict[str, Any]] = None
    kn_prov, kn_model, kn_cached, kn_seconds, kn_usage = "", "", False, 0.0, None
    failed_languages: List[str] = []
    warnings: List[str] = []

    with ThreadPoolExecutor(max_workers=2) as pool:
        hi_future = pool.submit(
            _translate_single_language,
            active_translate_provider,
            can_fallback,
            en_listing,
            "hi",
            brand_name,
            allowed_brand_tokens,
            allowed_unit_tokens,
        )
        kn_future = pool.submit(
            _translate_single_language,
            active_translate_provider,
            can_fallback,
            en_listing,
            "kn",
            brand_name,
            allowed_brand_tokens,
            allowed_unit_tokens,
        )

        try:
            hi_listing, hi_prov, hi_model, hi_cached, hi_seconds, hi_usage = hi_future.result()
        except Exception as exc:
            failed_languages.append("hi")
            msg = getattr(exc, "message", None) or str(exc)
            warnings.append(f"Hindi translation failed: {msg}")
            logger.warning("Hindi translation failed gracefully: %s", msg)

        try:
            kn_listing, kn_prov, kn_model, kn_cached, kn_seconds, kn_usage = kn_future.result()
        except Exception as exc:
            failed_languages.append("kn")
            msg = getattr(exc, "message", None) or str(exc)
            warnings.append(f"Kannada translation failed: {msg}")
            logger.warning("Kannada translation failed gracefully: %s", msg)

    total_seconds = round(time.perf_counter() - total_start, 3)

    self_check_report = {
        "passed_initial": len(initial_offenders) == 0,
        "retried": retried_for_self_check,
        "initial_offenders": initial_offenders_map,
        "final_offenders": final_offenders_map,
        "actions": self_check_actions,
    }

    usage_report: Dict[str, Any] = {}
    if en_usage is not None:
        usage_report["en"] = en_usage
    if claims_usage is not None:
        usage_report["claims"] = claims_usage
    if hi_usage is not None:
        usage_report["hi"] = hi_usage
    if kn_usage is not None:
        usage_report["kn"] = kn_usage

    providers_map: Dict[str, str] = {"en": f"{en_prov}:{en_model}"}
    if claims_provider_label:
        providers_map["claims"] = claims_provider_label
    if hi_prov:
        providers_map["hi"] = f"{hi_prov}:{hi_model}"
    if kn_prov:
        providers_map["kn"] = f"{kn_prov}:{kn_model}"

    cached_map: Dict[str, bool] = {"en": en_cached}
    if "hi" not in failed_languages:
        cached_map["hi"] = hi_cached
    if "kn" not in failed_languages:
        cached_map["kn"] = kn_cached

    return {
        "en": en_listing,
        "hi": hi_listing,
        "kn": kn_listing,
        "claims": claims_table,
        "omitted_facts": omitted_facts,
        "failed_languages": failed_languages,
        "warnings": warnings,
        "seconds": total_seconds,
        "timings": {
            "en": en_seconds,
            "hi": hi_seconds,
            "kn": kn_seconds,
            "total": total_seconds,
        },
        "providers": providers_map,
        "cached": cached_map,
        "usage": usage_report or None,
        "self_check": self_check_report,
        "model": f"{en_model} / {hi_model}" if hi_model and hi_model != en_model else en_model,
    }
