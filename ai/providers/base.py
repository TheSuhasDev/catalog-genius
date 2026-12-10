from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple, Union


class ProviderError(Exception):
    """Base error raised by AI providers when upstream calls fail."""

    def __init__(self, status_code: int, message: str, is_quota_error: bool = False) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.is_quota_error = is_quota_error


def is_quota_or_credit_error(exc: Exception) -> bool:
    if getattr(exc, "is_quota_error", False):
        return True
    code = getattr(exc, "status_code", None)
    if code in (402, 429):
        return True
    msg = str(exc).lower()
    return any(
        term in msg
        for term in (
            "quota",
            "credit",
            "billing",
            "insufficient_quota",
            "rate limit",
            "resource_exhausted",
            "429",
        )
    )


@dataclass
class ImageInput:
    data: bytes
    mime_type: str


class TextVisionProvider(ABC):
    """Abstract interface for multimodal text + vision models."""

    @abstractmethod
    def extract_json(
        self,
        prompt: str,
        images: Optional[List[ImageInput]] = None,
        **kwargs: Any,
    ) -> Dict[str, Any]:
        """Run prompt (and optional images) and return parsed JSON as a dict."""

    @abstractmethod
    def generate_text(self, prompt: str, **kwargs: Any) -> str:
        """Run a text prompt and return the model's text output."""


class ImageProvider(ABC):
    """Abstract interface for image / background generation models."""

    @abstractmethod
    def generate_background(
        self,
        prompt: str,
        size: Union[Tuple[int, int], str] = (1024, 1024),
    ) -> bytes:
        """Generate a background image matching prompt and size."""

    @abstractmethod
    def generate_image(
        self,
        prompt: str,
        size: Union[Tuple[int, int], str] = (1024, 1024),
    ) -> bytes:
        """Generate an image matching prompt and size."""


class DetectorProvider(ABC):
    """Abstract interface for image authenticity / AI-generation detection."""

    @abstractmethod
    def authenticity(self, image_bytes: bytes) -> Dict[str, Any]:
        """Analyze image bytes and return authenticity detection results."""
