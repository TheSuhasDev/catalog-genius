from typing import Any, Dict, List, Optional

from gemini_client import GeminiClient
from providers.base import ImageInput, TextVisionProvider


class GeminiTextVisionProvider(TextVisionProvider):
    """TextVisionProvider backed by GeminiClient (google-genai SDK)."""

    def __init__(self, client: Optional[GeminiClient] = None) -> None:
        self._client = client or GeminiClient()

    def extract_json(
        self,
        prompt: str,
        images: Optional[List[ImageInput]] = None,
        **kwargs: Any,
    ) -> Dict[str, Any]:
        return self._client.extract_json(prompt=prompt, images=images)

    def generate_text(self, prompt: str, **kwargs: Any) -> str:
        return self._client.generate_text(prompt=prompt)
