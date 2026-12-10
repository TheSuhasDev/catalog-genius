"""Default DetectorProvider backed by CLIP ViT-B/32 authenticity module."""

from typing import Any, Dict

from providers.base import DetectorProvider


class DefaultDetectorProvider(DetectorProvider):
    """Authenticity detector using the calibrated CLIP ViT-B/32 classifier."""

    def authenticity(self, image_bytes: bytes) -> Dict[str, Any]:
        from authenticity import check_authenticity

        return check_authenticity(image_bytes)
