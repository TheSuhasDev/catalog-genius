import os
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

from providers.base import DetectorProvider, ImageProvider, ProviderError, TextVisionProvider
from providers.cloudflare_flux_provider import CloudflareFluxImageProvider
from providers.cloudflare_text_provider import CloudflareTextProvider
from providers.default_detector import DefaultDetectorProvider
from providers.flux_colab_provider import FluxColabImageProvider
from providers.gemini_provider import GeminiTextVisionProvider
from providers.openai_provider import OpenAITextVisionProvider

load_dotenv(dotenv_path=Path(__file__).resolve().parent.parent / ".env")


def is_openai_enabled() -> bool:
    return os.getenv("ENABLE_OPENAI", "0").strip() == "1"


def get_text_vision_provider(
    provider_name: Optional[str] = None,
    model_name: Optional[str] = None,
) -> TextVisionProvider:
    name = (
        provider_name
        if provider_name is not None
        else os.getenv("TEXT_VISION_PROVIDER", "gemini")
    ).strip().lower()
    if name == "gemini":
        return GeminiTextVisionProvider(model_name=model_name)
    if name == "openai":
        if not is_openai_enabled():
            raise ProviderError(
                status_code=403,
                message="OpenAI provider is disabled. Set ENABLE_OPENAI=1 to opt in explicitly.",
            )
        return OpenAITextVisionProvider(model_name=model_name)
    if name == "cloudflare_text":
        return CloudflareTextProvider(model=model_name)
    raise ValueError(
        f"Unknown text-vision provider '{name}'. Supported providers: gemini, cloudflare_text, openai (requires ENABLE_OPENAI=1)"
    )


def get_listing_provider() -> TextVisionProvider:
    default_name = os.getenv("TEXT_VISION_PROVIDER", "gemini")
    name = (os.getenv("LISTING_PROVIDER") or default_name).strip().lower()
    return get_text_vision_provider(name)


def get_translate_provider() -> TextVisionProvider:
    default_name = os.getenv("TEXT_VISION_PROVIDER", "gemini")
    name = (os.getenv("TRANSLATE_PROVIDER") or default_name).strip().lower()
    return get_text_vision_provider(name)


def get_image_provider() -> ImageProvider:
    name = os.getenv("IMAGE_PROVIDER", "flux_colab").strip().lower()
    if name == "disabled":
        raise ProviderError(status_code=503, message="Image service is disabled")
    if name == "flux_colab":
        return FluxColabImageProvider()
    if name == "cloudflare_flux":
        return CloudflareFluxImageProvider()
    raise ValueError(
        f"Unknown IMAGE_PROVIDER '{name}'. Supported providers: flux_colab, cloudflare_flux, disabled"
    )


def get_detector_provider() -> DetectorProvider:
    name = os.getenv("DETECTOR_PROVIDER", "default").strip().lower()
    if name == "default":
        return DefaultDetectorProvider()
    raise ValueError(
        f"Unknown DETECTOR_PROVIDER '{name}'. Supported providers: default"
    )
