from typing import Dict, List

DEFAULT_STYLE = "studio_white"

_EMPTY_SCENE_DIRECTIVE = (
    "completely empty scene, empty flat surface in the lower foreground with clear open room "
    "in the center for placing a product later, no product, no objects, no props, no text, "
    "no labels, no logos, no people, no hands"
)

BACKGROUND_STYLES: Dict[str, str] = {
    "studio_white": (
        "clean pure white seamless backdrop and smooth white tabletop surface in the lower "
        "foreground, soft even diffused lighting, gentle natural shadow gradient, minimal pure "
        "white space, no studio equipment, no light stands, no tripods, no lamps"
    ),
    "wooden_table": (
        "warm light natural wooden tabletop in the foreground, softly blurred bright modern "
        "home interior background, gentle warm daylight, shallow depth of field"
    ),
    "marble_counter": (
        "clean white veined marble kitchen countertop in the foreground, soft natural window "
        "light from the side, softly blurred neutral kitchen backdrop, shallow depth of field"
    ),
}

_CATEGORY_HINTS: Dict[str, str] = {
    "packaged goods": (
        "eye-level tabletop framing suited for a packaged retail product such as a bottle, jar, or box"
    ),
    "apparel": (
        "wide open studio staging with generous clean vertical and horizontal clearance suited for apparel"
    ),
    "handicraft": (
        "balanced artisan presentation angle with gentle directional light highlighting natural surface texture"
    ),
}


def list_styles() -> List[str]:
    return list(BACKGROUND_STYLES.keys())


def build_background_prompt(style: str = DEFAULT_STYLE, category: str = "") -> str:
    """Build an empty-scene background prompt for a preset style and product category."""
    selected_style = (style or DEFAULT_STYLE).strip().lower()
    if selected_style not in BACKGROUND_STYLES:
        supported = ", ".join(BACKGROUND_STYLES.keys())
        raise ValueError(f"Unknown background style '{style}'. Supported styles: {supported}")

    base_scene = BACKGROUND_STYLES[selected_style]
    cat_key = category.strip().lower()
    if cat_key in _CATEGORY_HINTS:
        category_clause = _CATEGORY_HINTS[cat_key]
    else:
        category_clause = "clean commercial tabletop framing"

    return (
        f"Photorealistic product backdrop, {base_scene}, {category_clause}, "
        f"{_EMPTY_SCENE_DIRECTIVE}, high resolution, sharp foreground surface."
    )
