"""Rule-based + single batched ResilientLLMClient claim verifier for EN, HI, and KN listings."""

from __future__ import annotations

import logging
import re
from typing import Any, Dict, List, Optional, Tuple

from providers.base import ProviderError
from providers.resilient_llm import get_resilient_llm_client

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
    r"\bshelf[\s-]*life\b",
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
    return [p.strip() for p in re.split(r"(?<=[.!?।])\s+|\n+", text or "") if p.strip()]


def _split_bullet_clauses(bullet: str) -> List[str]:
    parts = [p.strip() for p in re.split(r"\s*;\s*|\n+", bullet or "") if p.strip()]
    return parts or ([bullet.strip()] if bullet.strip() else [])


def _apply_rule_check(
    claim_text: str,
    facts_text_lower: str,
    fact_unit_pairs: List[Tuple[str, str, str]],
) -> Optional[Tuple[str, Optional[str]]]:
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
    conflicted_keys: List[str],
) -> str:
    facts_payload = [{"key": f.get("key"), "value": f.get("value")} for f in usable_facts]
    claims_payload = [{"index": c["llm_index"], "text": c["text"]} for c in claims_to_judge]
    return f"""You are a strict catalog claim verifier.
Compare each atomic product claim below against ONLY the provided Verified Product Facts.

Verified Product Facts (JSON):
{facts_payload}

Conflicted keys (DO NOT treat any unconfirmed conflicting claim as supported):
{conflicted_keys}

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
2. "supported": every detail in the claim comes directly from Verified Product Facts. Put the primary matching fact key in "fact_key".
3. "contradicted": the claim conflicts with a value in Verified Product Facts or uses an unresolved conflicted key differently.
4. "unsupported": the claim introduces ANY origin, material, certification, benefit, shelf life, price, usage, audience, or quantity NOT present in Verified Product Facts. Set "fact_key": null.
5. Judge EVERY index once.
"""


def _judge_remaining_with_llm(
    claims_to_judge: List[Dict[str, Any]],
    usable_facts: List[Dict[str, Any]],
    conflicted_keys: List[str],
) -> Tuple[Dict[int, Tuple[str, Optional[str]]], Dict[str, int], str]:
    if not claims_to_judge:
        return {}, {"calls": 0, "input_tokens": 0, "output_tokens": 0}, ""

    def _validate(raw: Any) -> Dict[str, Any]:
        if not isinstance(raw, dict) or not isinstance(raw.get("results"), list):
            raise ValueError("Claim judge JSON must contain a 'results' list")
        return raw

    prompt = _build_batch_claim_prompt(claims_to_judge, usable_facts, conflicted_keys)
    cache_input = {
        "v": 2,
        "claims": [c["text"] for c in claims_to_judge],
        "facts": [{"key": f.get("key"), "value": f.get("value")} for f in usable_facts],
        "conflicted": conflicted_keys,
    }

    client = get_resilient_llm_client()
    try:
        res = client.extract_json(
            task="verify_claims",
            prompt=prompt,
            preferred_provider="gemini",
            cache_input=cache_input,
            validator=_validate,
            reasoning_effort="low",
        )
        raw = res.data
        usage = res.usage_dict
        provider_label = f"{res.provider}:{res.model}"
    except ProviderError as exc:
        logger.warning("LLM claim verifier unavailable (%s); falling back to strict lexical match.", exc.message)
        raw = {"results": []}
        usage = {"calls": 0, "input_tokens": 0, "output_tokens": 0}
        provider_label = "rule_fallback"

    verdicts: Dict[int, Tuple[str, Optional[str]]] = {}
    for item in raw.get("results", []):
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

    return verdicts, usage, provider_label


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
    """Verify atomic claims in English listing against facts and return cleaned listing + actions."""
    usable_facts = [
        f
        for f in (facts or [])
        if isinstance(f, dict)
        and str(f.get("status", "")).lower() not in ("missing", "conflicted")
        and str(_flatten_value(f.get("value"))).strip()
    ]
    conflicted_keys = [
        str(f.get("key", "")).strip()
        for f in (facts or [])
        if isinstance(f, dict) and str(f.get("status", "")).lower() == "conflicted" and f.get("key")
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

    # Pass 1: deterministic rules
    llm_queue: List[Dict[str, Any]] = []
    for claim in atomic_claims:
        rule_verdict = _apply_rule_check(claim["text"], facts_text_lower, fact_unit_pairs)
        if rule_verdict is not None:
            claim["status"], claim["fact_key"] = rule_verdict
        else:
            claim["llm_index"] = len(llm_queue)
            llm_queue.append(claim)

    # Pass 2: ONE batched ResilientLLMClient call for remaining claims
    llm_verdicts, claims_usage, claims_prov = _judge_remaining_with_llm(
        llm_queue, usable_facts, conflicted_keys
    )
    for claim in llm_queue:
        verdict = llm_verdicts.get(claim["llm_index"])
        if verdict is None:
            claim["status"] = "unsupported"
            claim["fact_key"] = None
        else:
            claim["status"], claim["fact_key"] = verdict

    # Pass 3: compute action_taken & drop unsupported/contradicted items from cleaned copy
    bad_title = False
    bad_bullet_indices = set()
    bad_desc_indices = set()

    for c in atomic_claims:
        st = c["status"]
        if st == "supported":
            c["action_taken"] = "kept"
        elif c.get("fact_key") in conflicted_keys:
            c["action_taken"] = "seller to confirm"
            if c["field"] == "bullet":
                bad_bullet_indices.add(c["item_index"])
            elif c["field"] == "description":
                bad_desc_indices.add(c["item_index"])
        else:
            c["action_taken"] = "removed"
            if c["field"] == "title":
                bad_title = True
                c["action_taken"] = "seller to confirm"
            elif c["field"] == "bullet":
                bad_bullet_indices.add(c["item_index"])
            elif c["field"] == "description":
                bad_desc_indices.add(c["item_index"])

    cleaned = dict(listing_en)
    if bad_title:
        cleaned["title"] = _fallback_title(usable_facts, title)

    cleaned_bullets = [b for idx, b in enumerate(bullets) if idx not in bad_bullet_indices]
    cleaned["bullets"] = cleaned_bullets if cleaned_bullets else bullets[:1]

    cleaned_desc_sents = [s for idx, s in enumerate(desc_sentences) if idx not in bad_desc_indices]
    if cleaned_desc_sents:
        cleaned["description"] = " ".join(cleaned_desc_sents)
    else:
        name_val = next(
            (str(f["value"]).strip() for f in usable_facts if f.get("key") == "name" and f.get("value")),
            "Product",
        )
        cleaned["description"] = f"{name_val}."

    claims_table = [
        {
            "lang": "en",
            "text": c["text"],
            "status": c["status"],
            "fact_key": c.get("fact_key"),
            "action_taken": c["action_taken"],
        }
        for c in atomic_claims
    ]

    return {
        "cleaned_listing": cleaned,
        "claims": claims_table,
        "usage": claims_usage,
        "provider": claims_prov,
    }


def verify_multilingual_claims(
    hi_listing: Optional[Dict[str, Any]],
    kn_listing: Optional[Dict[str, Any]],
    facts: List[Dict[str, Any]],
) -> Tuple[List[Dict[str, Any]], Optional[Dict[str, int]]]:
    """Compare translated Hindi and Kannada claims against verified Product Facts in one batched call."""
    usable_facts = [
        f
        for f in (facts or [])
        if isinstance(f, dict)
        and str(f.get("status", "")).lower() not in ("missing", "conflicted")
        and str(_flatten_value(f.get("value"))).strip()
    ]
    fact_unit_pairs: List[Tuple[str, str, str]] = []
    facts_text_parts: List[str] = []
    for f in usable_facts:
        fkey = str(f.get("key", "")).strip()
        fval_str = _flatten_value(f.get("value"))
        facts_text_parts.append(f"{fkey} {fval_str}")
        for num, unit in _extract_unit_pairs(fval_str):
            fact_unit_pairs.append((num, unit, fkey))
    facts_text_lower = " ".join(facts_text_parts).lower()

    items: List[Dict[str, Any]] = []
    for lang_code, block in (("hi", hi_listing), ("kn", kn_listing)):
        if not block or not isinstance(block, dict):
            continue
        title = str(block.get("title", "")).strip()
        if title:
            items.append({"lang": lang_code, "text": title})
        for b in block.get("bullets") or []:
            if str(b).strip():
                items.append({"lang": lang_code, "text": str(b).strip()})
        for s in _split_sentences(str(block.get("description", "")).strip()):
            items.append({"lang": lang_code, "text": s})

    if not items:
        return [], None

    rule_flagged: Dict[int, Tuple[str, Optional[str]]] = {}
    llm_items: List[Dict[str, Any]] = []
    for idx, item in enumerate(items):
        rv = _apply_rule_check(item["text"], facts_text_lower, fact_unit_pairs)
        if rv is not None:
            rule_flagged[idx] = rv
        else:
            llm_items.append({"index": idx, "lang": item["lang"], "text": item["text"]})

    llm_verdicts: Dict[int, Dict[str, Any]] = {}
    usage_out: Optional[Dict[str, int]] = None
    if llm_items:
        facts_payload = [{"key": f.get("key"), "value": f.get("value")} for f in usable_facts]
        prompt = f"""You are a multilingual catalog claim auditor.
Check each Hindi ("hi") and Kannada ("kn") claim against the Verified Product Facts below.

Verified Product Facts:
{facts_payload}

Localized Claims:
{llm_items}

Return STRICT JSON ONLY:
{{
  "results": [
    {{
      "index": 0,
      "status": "supported" | "unsupported" | "contradicted",
      "fact_key": "<matching fact key from facts or null>"
    }}
  ]
}}
Rules:
- Judge meaning faithfully across Hindi/Kannada and English facts (e.g. "सेब" matches Apple, "ಕೆಂಪು" matches red, "100 g" matches 100 g).
- Mark "unsupported" (with fact_key null) if ANY claim introduces weight, origin, certification, material, or benefit not in Verified Product Facts.
- Mark "contradicted" if a number or attribute disagrees with the facts.
"""
        try:
            res = get_resilient_llm_client().extract_json(
                task="verify_claims_multilingual",
                prompt=prompt,
                preferred_provider="gemini",
                cache_input={"claims": llm_items, "facts": facts_payload},
                validator=lambda r: r if isinstance(r, dict) and isinstance(r.get("results"), list) else (_ for _ in ()).throw(ValueError("Missing results list")),
                reasoning_effort="low",
            )
            usage_out = res.usage_dict
            for r in res.data.get("results", []):
                if isinstance(r, dict) and isinstance(r.get("index"), int):
                    llm_verdicts[r["index"]] = r
        except ProviderError as exc:
            logger.warning("Multilingual claim check unavailable (%s); skipping.", exc.message)

    out_claims: List[Dict[str, Any]] = []
    for idx, item in enumerate(items):
        if idx in rule_flagged:
            st, fkey = rule_flagged[idx]
        else:
            v = llm_verdicts.get(idx)
            if v:
                st = str(v.get("status", "unsupported")).lower()
                if st not in ("supported", "unsupported", "contradicted"):
                    st = "unsupported"
                fk = v.get("fact_key")
                fkey = str(fk).strip() if fk not in (None, "", "null") and st != "unsupported" else None
            else:
                # If LLM check skipped offline, note cleanly rather than inventing verdicts
                st = "supported" if not llm_items else "unsupported"
                fkey = None

        out_claims.append(
            {
                "lang": item["lang"],
                "text": item["text"],
                "status": st,
                "fact_key": fkey,
                "action_taken": "kept" if st == "supported" else "seller to confirm",
            }
        )

    return out_claims, usage_out
