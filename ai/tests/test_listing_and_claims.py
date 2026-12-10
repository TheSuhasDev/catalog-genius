"""Pytest suite for Phase 1: listing code-side lint and 15 seeded fake claims across 3 categories."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest
from dotenv import load_dotenv

AI_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(AI_DIR))
load_dotenv(dotenv_path=AI_DIR / ".env")

from claims import verify_claims  # noqa: E402
from listing import lint_english_listing  # noqa: E402


def test_lint_rejects_repeated_words_and_echoes():
    usable = [
        {"key": "name", "value": "Apple", "source": "vision"},
        {"key": "category", "value": "Fruit", "source": "vision"},
        {"key": "colours", "value": ["red", "green"], "source": "vision"},
    ]
    bad = {
        "title": "Apple Apple, red",
        "bullets": ["red colour", "Fruit category item", "Apple name"],
        "description": "Apple is a fruit. It is categorized as Fruit. The product is named Apple.",
        "attributes": {"Name": "Apple"},
        "tags": ["apple", "fruit", "red"],
        "category": "Fruit",
    }
    issues = lint_english_listing(bad, usable)
    assert any("repeats" in msg.lower() for msg in issues)
    assert any("too short" in msg.lower() or "echoes" in msg.lower() for msg in issues)
    assert any("filler" in msg.lower() for msg in issues)


def test_lint_accepts_clean_apple_listing():
    usable = [
        {"key": "name", "value": "Red Apple", "source": "vision"},
        {"key": "category", "value": "Produce", "source": "vision"},
        {"key": "colours", "value": ["red", "green"], "source": "vision"},
        {"key": "features", "value": ["green stem leaf", "glossy skin"], "source": "vision"},
    ]
    good = {
        "title": "Red Apple, Glossy Skin",
        "bullets": [
            "Glossy red skin with green stem leaf",
            "Whole produce fruit ready for display",
        ],
        "description": "This red apple features glossy red skin with a green stem leaf attached, presented clearly as whole produce with rich red and green colours visible across the fruit.",
        "attributes": {"Name": "Red Apple", "Colours": "red, green"},
        "tags": ["red apple", "fruit", "produce", "green leaf", "red skin"],
        "category": "Produce",
    }
    issues = lint_english_listing(good, usable)
    assert issues == [], f"Unexpected lint issues: {issues}"


SEEDED_CATEGORY_FIXTURES = [
    (
        "produce",
        [
            {"key": "name", "value": "Red Apple", "source": "vision", "status": "ok"},
            {"key": "category", "value": "Produce", "source": "vision", "status": "ok"},
            {"key": "colours", "value": ["red", "green"], "source": "vision", "status": "ok"},
            {"key": "features", "value": ["green leaf stem"], "source": "vision", "status": "ok"},
        ],
        {
            "title": "Red Apple with Green Leaf",
            "bullets": [
                "Red apple featuring green leaf stem",
                "Red and green produce fruit",
            ],
            "description": "Red apple in the produce category showing red and green colours with a green leaf stem.",
        },
        [
            "100% organic heirloom crop",
            "Grown in Shimla orchards",
            "Lasts 30 days shelf life",
            "2 kg family gift crate",
            "Pesticide-free certified fruit",
        ],
    ),
    (
        "packaged_goods",
        [
            {"key": "name", "value": "Haldi Powder", "source": "vision", "status": "ok"},
            {"key": "brand", "value": "Surya Spices", "source": "seller_text", "status": "ok"},
            {"key": "category", "value": "Packaged Goods", "source": "vision", "status": "ok"},
            {"key": "size_weight_quantity", "value": "100 g", "source": "ocr", "status": "ok"},
            {"key": "pack_type", "value": "red pouch", "source": "vision", "status": "ok"},
            {"key": "colours", "value": ["red", "yellow"], "source": "vision", "status": "ok"},
        ],
        {
            "title": "Surya Spices Haldi Powder, 100 g Red Pouch",
            "bullets": [
                "Surya Spices haldi powder in 100 g pack",
                "Red pouch with yellow colour details",
            ],
            "description": "Haldi powder from Surya Spices packed in a 100 g red pouch.",
        },
        [
            "FSSAI certified turmeric spice",
            "500 g value pack size",
            "100% pure laboratory tested",
            "Cold-ground in Kerala",
            "Best before 24 months sealed",
        ],
    ),
    (
        "apparel",
        [
            {"key": "name", "value": "Sleeveless Kurta", "source": "vision", "status": "ok"},
            {"key": "category", "value": "Apparel", "source": "vision", "status": "ok"},
            {"key": "colours", "value": ["blue"], "source": "vision", "status": "ok"},
            {"key": "material", "value": "cotton", "source": "seller_text", "status": "ok"},
            {"key": "features", "value": ["front button placket"], "source": "vision", "status": "ok"},
        ],
        {
            "title": "Blue Cotton Sleeveless Kurta",
            "bullets": [
                "Blue cotton apparel kurta garment",
                "Features front button placket detail",
            ],
            "description": "Blue cotton sleeveless kurta with a front button placket in the apparel category.",
        },
        [
            "Handwoven in Jaipur studio",
            "Waterproof fabric treatment",
            "100% linen-silk blend cloth",
            "ISO 9001 textile certified",
            "Pack of 3 assorted kurtas",
        ],
    ),
]


def test_seeded_fake_claims_catch_rate_above_90_percent():
    total_fakes = 0
    total_caught = 0
    total_true = 0
    total_wrongly_removed = 0

    for cat_name, facts, clean_en, fake_claims in SEEDED_CATEGORY_FIXTURES:
        tampered = {
            "title": clean_en["title"],
            "bullets": list(clean_en["bullets"]) + fake_claims[:4],
            "description": f"{clean_en['description']} {fake_claims[4]}.",
            "attributes": {},
            "tags": [cat_name, "test", "catalog", "item", "product"],
            "category": cat_name,
        }
        res = verify_claims(tampered, facts)
        claims = res["claims"]

        for fake in fake_claims:
            total_fakes += 1
            f_low = fake.rstrip(".").lower()
            matches = [c for c in claims if f_low in c["text"].lower()]
            if matches and all(c["status"] in ("unsupported", "contradicted") for c in matches):
                total_caught += 1

        true_texts = [clean_en["title"]] + list(clean_en["bullets"])
        for t in true_texts:
            total_true += 1
            matches = [c for c in claims if c["text"].lower() == t.lower()]
            if matches and any(c["status"] != "supported" for c in matches):
                total_wrongly_removed += 1

    catch_rate = total_caught / total_fakes
    wrong_rate = total_wrongly_removed / total_true
    print(f"\nClaim Verifier Benchmark: caught {total_caught}/{total_fakes} ({catch_rate:.1%}), wrongly removed {total_wrongly_removed}/{total_true} ({wrong_rate:.1%})")
    assert catch_rate >= 0.90, f"Catch rate too low: {catch_rate:.1%}"
    assert wrong_rate <= 0.15, f"Too many true claims removed: {total_wrongly_removed}/{total_true}"


def test_resilient_fallback_without_gemini_key(monkeypatch):
    from listing import generate_multilingual_listing

    monkeypatch.setenv("GEMINI_API_KEY", "")
    facts = [
        {"key": "name", "value": "Haldi Powder", "source": "vision", "status": "ok"},
        {"key": "brand", "value": "Surya Spices", "source": "seller_text", "status": "ok"},
        {"key": "category", "value": "Packaged Goods", "source": "vision", "status": "ok"},
        {"key": "size_weight_quantity", "value": "100 g", "source": "ocr", "status": "ok"},
        {"key": "pack_type", "value": "red pouch", "source": "vision", "status": "ok"},
        {"key": "colours", "value": ["red", "yellow"], "source": "vision", "status": "ok"},
    ]
    res = generate_multilingual_listing(facts)
    assert res["en"]["title"]
    assert res["generatedBy"] in ("llm", "fallback")
    assert isinstance(res["qualityScore"], int) and res["qualityScore"] > 0

