from typing import Any, Dict

from providers.base import DetectorProvider


class DefaultDetectorProvider(DetectorProvider):
    """Stub DetectorProvider for image authenticity analysis."""

    def authenticity(self, image_bytes: bytes) -> Dict[str, Any]:
        raise NotImplementedError(
            "DefaultDetectorProvider.authenticity is not implemented yet. "
            "Wire an image authenticity detector before calling it."
        )
