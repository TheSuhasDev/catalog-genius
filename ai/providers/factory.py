import os
from pathlib import Path

from dotenv import load_dotenv

from providers.base import DetectorProvider, ImageProvider, TextVisionProvider
from providers.cloudflare_flux_provider import CloudflareFluxImageProvider
from providers.default_detector import DefaultDetectorProvider
from providers.flux_colab_provider import FluxColabImageProvider
from providers.gemini_provider import GeminiTextVisionProvider

load_dotenv(dotenv_path=Path(__file__).resolve().parent.parent / ".env")


def get_text_vision_provider() -> TextVisionProvider:
    name = os.getenv("TEXT_VISION_PROVIDER", "gemini").strip().lower()
    if name == "gemini":
        return GeminiTextVisionProvider()
    raise ValueError(
        f"Unknown TEXT_VISION_PROVIDER '{name}'. Supported providers: gemini"
    )


def get_image_provider() -> ImageProvider:
    name = os.getenv("IMAGE_PROVIDER", "flux_colab").strip().lower()
    if name == "flux_colab":
        return FluxColabImageProvider()
    if name == "cloudflare_flux":
        return CloudflareFluxImageProvider()
    raise ValueError(
        f"Unknown IMAGE_PROVIDER '{name}'. Supported providers: flux_colab, cloudflare_flux"
    )


def get_detector_provider() -> DetectorProvider:
    name = os.getenv("DETECTOR_PROVIDER", "default").strip().lower()
    if name == "default":
        return DefaultDetectorProvider()
    raise ValueError(
        f"Unknown DETECTOR_PROVIDER '{name}'. Supported providers: default"
    )
