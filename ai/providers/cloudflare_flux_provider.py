from typing import Tuple, Union

from providers.base import ImageProvider


class CloudflareFluxImageProvider(ImageProvider):
    """Stub ImageProvider for Cloudflare Workers AI FLUX."""

    def generate_background(
        self,
        prompt: str,
        size: Union[Tuple[int, int], str] = (1024, 1024),
    ) -> bytes:
        raise NotImplementedError(
            "CloudflareFluxImageProvider.generate_background is not implemented yet. "
            "Implement the Cloudflare Workers AI FLUX client before calling it."
        )

    def generate_image(
        self,
        prompt: str,
        size: Union[Tuple[int, int], str] = (1024, 1024),
    ) -> bytes:
        raise NotImplementedError(
            "CloudflareFluxImageProvider.generate_image is not implemented yet. "
            "Implement the Cloudflare Workers AI FLUX client before calling it."
        )
