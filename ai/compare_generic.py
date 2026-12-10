"""Compare an anchored packshot workflow against a plain generic AI image tool."""

from __future__ import annotations

import base64
import time
from typing import Any, Dict, List

from authenticity import check_authenticity
from fidelity import check_fidelity
from packshot.styles import BACKGROUND_STYLES, DEFAULT_STYLE
from providers.factory import get_image_provider
from text_to_image import _fact_map, _format_value


def compare_with_generic_ai(
    source_bytes: bytes,
    facts: List[Dict[str, Any]],
    category: str = "",
    style: str = "studio_white",
) -> Dict[str, Any]:
    """Generate an unanchored AI product photo and run the exact same fidelity + authenticity checks."""
    t0 = time.perf_counter()
    fmap = _fact_map(facts or [])
    name = _format_value(fmap.get("name", "")) if "name" in fmap else (category or "retail product")
    cat = _format_value(fmap.get("category", "")) if "category" in fmap else (category or "packaged goods")
    colours = _format_value(fmap.get("colours", "")) if "colours" in fmap else ""
    colour_part = f", featuring {colours}" if colours else ""

    bg_hint = BACKGROUND_STYLES.get(style or DEFAULT_STYLE, BACKGROUND_STYLES[DEFAULT_STYLE])
    prompt = (
        f"Studio commercial product photograph of {name}{colour_part} ({cat}) in the center of the frame. "
        f"Clean attractive lighting, professional e-commerce product shot. Scene note: {bg_hint}"
    )

    provider = get_image_provider()
    gen_bytes = provider.generate_image(prompt=prompt, size=(1024, 1024))

    fidelity = check_fidelity(source_bytes, gen_bytes)
    authenticity = check_authenticity(gen_bytes)

    return {
        "generic_image_base64": base64.b64encode(gen_bytes).decode("ascii"),
        "label": "ai-generated",
        "fidelity": fidelity,
        "authenticity": authenticity,
        "prompt": prompt,
        "provider": getattr(provider, "provider_name", "image_provider"),
        "model": getattr(provider, "model_name", ""),
        "image_gen_calls": 1,
        "seconds": round(time.perf_counter() - t0, 3),
    }
