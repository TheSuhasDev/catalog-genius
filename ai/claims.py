"""Rule-based + single batched LLM claim verifier for English product listings."""

from __future__ import annotations

import logging
import re
import time
from typing import Any, Dict, List, Optional, Tuple

from llm_cache import get_cached_response, log_usage, make_cache_key, set_cached_response
from providers.factory import get_text_vision_provider

logger = logging.getLogger(__name__)

NUM_UNIT_RE = re.compile(
    r"(\d+(?:\.\d+)?)\s*(%|kg|gms|gm|g|mg|ml|ltr|litres?|l|cm|mm|m|inch(?:es)?|oz|lb|pcs|packs?|pieces|watts?|mah|gb|tb|w|v)\b",
    re.IGNORECASE,
)

UNSUPPORTED_CLAIM_KEYWORDS = [
    r"\borganic\b",
    r"\bcertified\b",
    r"\bcertification\b",
    r"\biso(?:\s*\d+)?\b",
    r"\bfssai\b",
    r"\bhandmade\b",
    r"\bpure\b",
    r"\bpurity\b",
    r"\blab[\s-]*tested\b",
    r"\bauthentic\b",
    r"\bgenuine\b",
    r"\bpremium\b",
    r"\bwaterproof\b",
    r"\beco[\s-]*friendly\b",
    r"\bchemical[\s-]*free\b",
    r"\bclinically\b",
    r"\bnatural\b",
    r"\bfresh\b",
    r"\bimported\b",
    r"\bguaranteed\b",
]
UNSUPPORTED_CLAIM_RE = re.compile("|".join(UNSUPPORTED_CLAIM_KEYWORDS), re.IGNORECASE)


def _flatten_value(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, (list, tuple, set)):
        return " ".join(_flatten_value(v) for v in val)
    if isinstance(val, dict):
        return " ".join(f"{k} {_flatten_value(v)}" for k, v in val.items())
    return str(val)


def _canonical_unit(unit: str) -> str:
    u = unit.lower().strip()
    if u in ("gm", "gms"):
        return "g"
    if u in ("ltr", "litre", "litres"):
        return "l"
    if u in ("pack", "packs"):
        return "pack"
    if u in ("piece", "pieces", "pcs"):
        return "pcs"
    if u in ("inch", "inches"):
        return "inch"
    if u in ("watt", "watts", "w"):
        return "w"
    return u


def _extract_unit_pairs(text: str) -> List[Tuple[str, str]]:
    pairs: List[Tuple[str, str]] = []
    for num, unit in NUM_UNIT_RE.findall(text or ""):
        try:
            norm_num = str(float(num))
            if norm_num.endswith(".0"):
                norm_num = norm_num[:-2]
        except ValueError:
            norm_num = num
        pairs.append((norm_num, _canonical_unit(unit)))
    return pairs


def _split_sentences(text: str) -> List[str]:
    parts = [p.strip() for p in re.split(r"(?<=[.!?])\s+|\n+", text or "") if p.strip()]
    return parts


def _split_bullet_clauses(bullet: str) -> List[str]:
    parts = [p.strip() for p in re.split(r"\s*;\s*|\n+", bullet or "") if p.strip()]
    return parts or ([bullet.strip()] if bullet.strip() else [])


def _apply_rule_check(
    claim_text: str,
    usable_facts: List[Dict[str, Any]],
    facts_text_lower: str,
    fact_unit_pairs: List[Tuple[str, str, str]],
) -> Optional[Tuple[str, Optional[str]]]:
    """Return (status, fact_key) if deterministic rules catch a problem, else None."""
    # 1. Check numbers with units
    claim_pairs = _extract_unit_pairs(claim_text)
    known_pair_set = {(num, unit) for num, unit, _ in fact_unit_pairs}
    known_unit_map: Dict[str, Tuple[str, str]] = {}
    for num, unit, fkey in fact_unit_pairs:
        known_unit_map.setdefault(unit, (num, fkey))

    for num, unit in claim_pairs:
        if (num, unit) not in known_pair_set:
            if unit in known_unit_map:
                _, conflict_key = known_unit_map[unit]
                return ("contradicted", conflict_key)
            return ("unsupported", None)

    # 2. Check unsupported certification / quality words unless present in facts
    for match in UNSUPPORTED_CLAIM_RE.finditer(claim_text):
        phrase = match.group(0).strip().lower()
        normalized_phrase = re.sub(r"[\s-]+", " ", phrase)
        normalized_facts = re.sub(r"[\s-]+", " ", facts_text_lower)
        if normalized_phrase not in normalized_facts:
            return ("unsupported", None)

    return None


def _build_batch_claim_prompt(
    claims_to_judge: List[Dict[str, Any]],
    usable_facts: List[Dict[str, Any]],
) -> str:
    facts_payload = [{"key": f.get("key"), "value": f.get("value")} for f in usable_facts]
    claims_payload = [{"index": c["llm_index"], "text": c["text"]} for c in claims_to_judge]
    return f"""You are a strict catalog claim verifier.
Compare each atomic English product claim below against ONLY the provided verified Product Facts.

Verified Product Facts (JSON):
{facts_payload}

Atomic Claims to Verify (JSON):
{claims_payload}

Rules:
1. Return STRICT JSON ONLY matching this exact schema:
{{
  "results": [
    {{
      "index": 0,
      "status": "supported" | "unsupported" | "contradicted",
      "fact_key": "<key from Verified Product Facts or null>"
    }}
  ]
}}
2. "supported": every detail in the claim comes directly from Verified Product Facts (normal natural phrasing, combining name/brand/category/colours/specs/variants from those facts is fine). Put the primary matching fact key in "fact_key" (e.g. "name", "brand", "specs", "colours", "category", "variants").
3. "contradicted": the claim directly conflicts with a value in Verified Product Facts. Put that conflicting fact key in "fact_key".
4. "unsupported": the claim introduces any origin (e.g. "in Kerala"), material, certification, benefit, usage, audience, packaging, or specification NOT present in Verified Product Facts. Put "fact_key": null.
5. Judge EVERY index in the input list once. Do not omit any claim.
"""


def _judge_remaining_with_llm(
    claims_to_judge: List[Dict[str, Any]],
    usable_facts: List[Dict[str, Any]],
) -> Tuple[Dict[int, Tuple[str, Optional[str]]], Optional[Dict[str, int]], str, str]:
    if not claims_to_judge:
        return {}, None, "", ""

    provider = get_text_vision_provider("openai")
    provider_name = getattr(provider, "provider_name", "openai")
    model_name = getattr(provider, "model_name", "unknown")

    cache_input = {
        "claims": [c["text"] for c in claims_to_judge],
        "facts": [{"key": f.get("key"), "value": f.get("value")} for f in usable_facts],
    }
    ckey = make_cache_key(provider_name, model_name, "verify_claims", cache_input)
    cached = get_cached_response(ckey)

    t0 = time.perf_counter()
    usage: Optional[Dict[str, int]] = None
    if cached is not None and isinstance(cached, dict) and isinstance(cached.get("results"), list):
        log_usage(provider_name, model_name, "verify_claims", cached=True, seconds=round(time.perf_counter() - t0, 4))
        raw = cached
    else:
        prompt = _build_batch_claim_prompt(claims_to_judge, usable_facts)
        raw = provider.extract_json(prompt=prompt, reasoning_effort="low")
        usage = getattr(provider, "last_usage", None)
        elapsed = round(time.perf_counter() - t0, 4)
        if isinstance(raw, dict) and isinstance(raw.get("results"), list):
            set_cached_response(ckey, raw)
        log_usage(provider_name, model_name, "verify_claims", cached=False, seconds=elapsed)

    verdicts: Dict[int, Tuple[str, Optional[str]]] = {}
    results = raw.get("results", []) if isinstance(raw, dict) else []
    for item in results:
        if not isinstance(item, dict):
            continue
        idx = item.get("index")
        if not isinstance(idx, int):
            continue
        status = str(item.get("status", "unsupported")).strip().lower()
        if status not in ("supported", "unsupported", "contradicted"):
            status = "unsupported"
        fact_key = item.get("fact_key")
        fact_key_str = str(fact_key).strip() if fact_key not in (None, "", "null") else None
        verdicts[idx] = (status, fact_key_str if status != "unsupported" else None)

    return verdicts, usage, provider_name, model_name


def _fallback_title(usable_facts: List[Dict[str, Any]], original_title: str) -> str:
    brand = next((str(f["value"]).strip() for f in usable_facts if f.get("key") == "brand" and f.get("value")), "")
    name = next((str(f["value"]).strip() for f in usable_facts if f.get("key") == "name" and f.get("value")), "")
    parts = [p for p in (brand, name) if p]
    if parts:
        return " ".join(parts)[:80]
    return original_title[:80]


def verify_claims(
    listing_en: Dict[str, Any],
    facts: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Verify atomic claims in English listing against verified facts and drop failing sentences/bullets."""
    usable_facts = [
        f
        for f in (facts or [])
        if isinstance(f, dict)
        and str(f.get("status", "")).lower() not in ("missing", "conflicted")
        and str(_flatten_value(f.get("value"))).strip()
    ]

    facts_text_parts: List[str] = []
    fact_unit_pairs: List[Tuple[str, str, str]] = []
    for f in usable_facts:
        fkey = str(f.get("key", "")).strip()
        fval_str = _flatten_value(f.get("value"))
        facts_text_parts.append(f"{fkey} {fval_str}")
        for num, unit in _extract_unit_pairs(fval_str):
            fact_unit_pairs.append((num, unit, fkey))
    facts_text_lower = " ".join(facts_text_parts).lower()

    # Collect atomic claims with origin pointers so failing sentences/bullets can be removed cleanly
    atomic_claims: List[Dict[str, Any]] = []

    title = str(listing_en.get("title", "")).strip()
    if title:
        atomic_claims.append({"field": "title", "item_index": 0, "text": title})

    bullets = [str(b).strip() for b in (listing_en.get("bullets") or []) if str(b).strip()]
    for b_idx, bullet in enumerate(bullets):
        for clause in _split_bullet_clauses(bullet):
            atomic_claims.append({"field": "bullet", "item_index": b_idx, "text": clause})

    description = str(listing_en.get("description", "")).strip()
    desc_sentences = _split_sentences(description)
    for s_idx, sent in enumerate(desc_sentences):
        atomic_claims.append({"field": "description", "item_index": s_idx, "text": sent})

    # Pass 1: deterministic rule checks
    llm_queue: List[Dict[str, Any]] = []
    for claim in atomic_claims:
        rule_verdict = _apply_rule_check(
            claim["text"], usable_facts, facts_text_lower, fact_unit_pairs
        )
        if rule_verdict is not None:
            claim["status"], claim["fact_key"] = rule_verdict
        else:
            claim["llm_index"] = len(llm_queue)
            llm_queue.append(claim)

    # Pass 2: ONE batched LLM call for remaining claims
    llm_verdicts, claims_usage, claims_prov, claims_model = _judge_remaining_with_llm(
        llm_queue, usable_facts
    )
    for claim in llm_queue:
        verdict = llm_verdicts.get(claim["llm_index"])
        if verdict is None:
            claim["status"] = "unsupported"
            claim["fact_key"] = None
        else:
            claim["status"], claim["fact_key"] = verdict

    # Build cleaned listing by removing unsupported/contradicted items
    bad_title = any(
        c["field"] == "title" and c["status"] != "supported" for c in atomic_claims
    )
    bad_bullet_indices = {
        c["item_index"]
        for c in atomic_claims
        if c["field"] == "bullet" and c["status"] != "supported"
    }
    bad_desc_indices = {
        c["item_index"]
        for c in atomic_claims
        if c["field"] == "description" and c["status"] != "supported"
    }

    cleaned = dict(listing_en)
    if bad_title:
        cleaned["title"] = _fallback_title(usable_facts, title)

    cleaned_bullets = [b for idx, b in enumerate(bullets) if idx not in bad_bullet_indices]
    cleaned["bullets"] = cleaned_bullets if cleaned_bullets else bullets[:1]

    cleaned_desc_sents = [s for idx, s in enumerate(desc_sentences) if idx not in bad_desc_indices]
    if cleaned_desc_sents:
        cleaned["description"] = " ".join(cleaned_desc_sents)
    else:
        # Safe factual sentence if every original sentence failed verification
        name_val = next((str(f["value"]).strip() for f in usable_facts if f.get("key") == "name" and f.get("value")), "Product")
        cleaned["description"] = f"{name_val}."

    claims_table = [
        {
            "text": c["text"],
            "status": c["status"],
            "fact_key": c.get("fact_key"),
        }
        for c in atomic_claims
    ]

    return {
        "cleaned_listing": cleaned,
        "claims": claims_table,
        "usage": claims_usage,
        "provider": f"{claims_prov}:{claims_model}" if claims_prov else None,
    }
