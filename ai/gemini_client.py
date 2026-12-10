import json
import logging
import os
import re
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from dotenv import load_dotenv
from google import genai
from google.genai import errors as genai_errors
from google.genai import types

from providers.base import ImageInput, ProviderError

load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env")

logger = logging.getLogger(__name__)


class GeminiServiceError(ProviderError):
    """Raised when Gemini fails or rate-limits after retry."""


def _strip_json_fences(raw_text: str) -> str:
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    return text.strip()


def _is_rate_limit_error(exc: Exception) -> bool:
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if code == 429:
        return True
    msg = str(exc).lower()
    return "429" in msg or "resource_exhausted" in msg or "rate limit" in msg or "quota" in msg


def _is_retryable_error(exc: Exception) -> bool:
    if _is_rate_limit_error(exc):
        return True
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if isinstance(code, int) and code >= 500:
        return True
    msg = str(exc).lower()
    return any(term in msg for term in ("503", "502", "500", "unavailable", "timeout", "temporarily"))


class GeminiClient:
    """Wrapper around google-genai SDK with single-retry error and 429 handling."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        model_name: Optional[str] = None,
        retry_delay_seconds: float = 2.0,
        disable_retries: bool = False,
    ) -> None:
        self._api_key = api_key if api_key is not None else os.getenv("GEMINI_API_KEY", "").strip()
        self._model_name = (
            model_name if model_name is not None else os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip()
        ) or "gemini-2.5-flash"
        self._retry_delay_seconds = retry_delay_seconds
        self._disable_retries = disable_retries
        self._client: Optional[genai.Client] = None
        self.last_usage: Optional[Dict[str, int]] = None

    def _get_client(self) -> genai.Client:
        if not self._api_key:
            raise GeminiServiceError(
                status_code=500,
                message="GEMINI_API_KEY is not configured in ai/.env",
            )
        if self._client is None:
            self._client = genai.Client(api_key=self._api_key)
        return self._client

    def _execute_with_retry(self, operation: Callable[[], Any]) -> Any:
        last_exc: Optional[Exception] = None
        max_attempts = 1 if self._disable_retries else 2
        for attempt in range(max_attempts):
            try:
                return operation()
            except GeminiServiceError as exc:
                last_exc = exc
                if attempt + 1 < max_attempts and exc.status_code >= 500:
                    logger.warning("Gemini error (%s); retrying once.", exc.message)
                    time.sleep(self._retry_delay_seconds)
                    continue
                raise
            except genai_errors.APIError as exc:
                last_exc = exc
                is_429 = _is_rate_limit_error(exc)
                if attempt + 1 < max_attempts and _is_retryable_error(exc):
                    logger.warning(
                        "Gemini API error (rate_limit=%s); retrying once after %.1fs.",
                        is_429,
                        self._retry_delay_seconds,
                    )
                    time.sleep(self._retry_delay_seconds)
                    continue
                status = 429 if is_429 else 502
                detail = (
                    "Gemini rate limit exceeded (429). Please retry shortly."
                    if is_429
                    else f"Gemini API request failed: {getattr(exc, 'message', str(exc))}"
                )
                raise GeminiServiceError(status_code=status, message=detail) from exc
            except Exception as exc:
                last_exc = exc
                if attempt + 1 < max_attempts:
                    logger.warning("Unexpected Gemini call failure (%s); retrying once.", type(exc).__name__)
                    time.sleep(self._retry_delay_seconds)
                    continue
                raise GeminiServiceError(
                    status_code=502,
                    message=f"Gemini service error: {type(exc).__name__}",
                ) from exc

        raise GeminiServiceError(
            status_code=502,
            message=f"Gemini request failed: {last_exc}",
        )

    def extract_json(
        self,
        prompt: str,
        images: Optional[List[ImageInput]] = None,
    ) -> Dict[str, Any]:
        """Call Gemini with prompt + optional images and parse strict JSON."""
        client = self._get_client()
        contents: List[Any] = [prompt]
        for img in images or []:
            contents.append(types.Part.from_bytes(data=img.data, mime_type=img.mime_type))

        config = types.GenerateContentConfig(
            response_mime_type="application/json",
            temperature=0.0,
        )

        def _run() -> Dict[str, Any]:
            response = client.models.generate_content(
                model=self._model_name,
                contents=contents,
                config=config,
            )
            um = getattr(response, "usage_metadata", None)
            if um is not None:
                self.last_usage = {
                    "input_tokens": int(getattr(um, "prompt_token_count", 0) or 0),
                    "output_tokens": int(getattr(um, "candidates_token_count", 0) or 0),
                }
            else:
                self.last_usage = None
            raw_text = response.text or ""
            if not raw_text.strip():
                raise GeminiServiceError(
                    status_code=502,
                    message="Gemini returned an empty response.",
                )
            try:
                parsed = json.loads(_strip_json_fences(raw_text))
            except json.JSONDecodeError as exc:
                raise GeminiServiceError(
                    status_code=502,
                    message=f"Gemini returned invalid JSON: {exc.msg}",
                ) from exc
            if not isinstance(parsed, dict):
                raise GeminiServiceError(
                    status_code=502,
                    message="Gemini response JSON must be an object.",
                )
            return parsed

        return self._execute_with_retry(_run)

    def generate_text(self, prompt: str) -> str:
        """Call Gemini with a text prompt and return the generated string."""
        client = self._get_client()
        config = types.GenerateContentConfig(temperature=0.0)

        def _run() -> str:
            response = client.models.generate_content(
                model=self._model_name,
                contents=[prompt],
                config=config,
            )
            um = getattr(response, "usage_metadata", None)
            if um is not None:
                self.last_usage = {
                    "input_tokens": int(getattr(um, "prompt_token_count", 0) or 0),
                    "output_tokens": int(getattr(um, "candidates_token_count", 0) or 0),
                }
            else:
                self.last_usage = None
            raw_text = (response.text or "").strip()
            if not raw_text:
                raise GeminiServiceError(
                    status_code=502,
                    message="Gemini returned an empty response.",
                )
            return raw_text

        return self._execute_with_retry(_run)
