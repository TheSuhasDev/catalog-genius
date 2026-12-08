from typing import Tuple, Union

from providers.base import ImageProvider


class FluxColabImageProvider(ImageProvider):
    """Stub ImageProvider for FLUX running on Colab."""

    def generate_background(
        self,
        prompt: str,
        size: Union[Tuple[int, int], str] = (1024, 1024),
    ) -> bytes:
        raise NotImplementedError(
            "FluxColabImageProvider.generate_background is not implemented yet. "
            "Configure and connect the Colab FLUX endpoint before calling it."
        )

    def generate_image(
        self,
        prompt: str,
        size: Union[Tuple[int, int], str] = (1024, 1024),
    ) -> bytes:
        raise NotImplementedError(
            "FluxColabImageProvider.generate_image is not implemented yet. "
            "Configure and connect the Colab FLUX endpoint before calling it."
        )
