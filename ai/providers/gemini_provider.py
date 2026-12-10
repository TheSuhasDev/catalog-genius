from typing import Any, Dict, List, Optional

from gemini_client import GeminiClient
from providers.base import ImageInput, TextVisionProvider


class GeminiTextVisionProvider(TextVisionProvider):
    """TextVisionProvider backed by GeminiClient (google-genai SDK)."""

    provider_name = "gemini"

    def __init__(
        self,
        client: Optional[GeminiClient] = None,
        model_name: Optional[str] = None,
        disable_retries: bool = True,
    ) -> None:
        self._client = client or GeminiClient(model_name=model_name, disable_retries=disable_retries)

    @property
    def model_name(self) -> str:
        return self._client._model_name

    @property
    def last_usage(self) -> Optional[Dict[str, int]]:
        return self._client.last_usage

    def extract_json(
        self,
        prompt: str,
        images: Optional[List[ImageInput]] = None,
        **kwargs: Any,
    ) -> Dict[str, Any]:
        return self._client.extract_json(prompt=prompt, images=images)

    def generate_text(self, prompt: str, **kwargs: Any) -> str:
        return self._client.generate_text(prompt=prompt)
