import base64
import io
import logging
import os
import time
from pathlib import Path
from typing import Any, Dict, Optional, Tuple, Union

import httpx
from dotenv import load_dotenv
from PIL import Image

from providers.base import ImageProvider, ProviderError

load_dotenv(dotenv_path=Path(__file__).resolve().parent.parent / ".env")

logger = logging.getLogger(__name__)

DEFAULT_CF_IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell"


def _parse_size(size: Union[Tuple[int, int], str]) -> Tuple[int, int]:
    if isinstance(size, (tuple, list)) and len(size) == 2:
        return int(size[0]), int(size[1])
    if isinstance(size, str) and "x" in size.lower():
        parts = size.lower().split("x", 1)
        return int(parts[0].strip()), int(parts[1].strip())
    raise ValueError(f"Invalid image size: {size!r}")


def _decode_base64_image(b64_value: str) -> bytes:
    cleaned = b64_value.strip()
    if cleaned.startswith("data:") and "," in cleaned:
        cleaned = cleaned.split(",", 1)[1]
    return base64.b64decode(cleaned)


def _resize_if_needed(image_bytes: bytes, target_size: Tuple[int, int]) -> bytes:
    with Image.open(io.BytesIO(image_bytes)) as img:
        if img.size == target_size:
            return image_bytes
        resized = img.resize(target_size, Image.Resampling.LANCZOS)
        out = io.BytesIO()
        resized.save(out, format="PNG")
        return out.getvalue()


class CloudflareFluxImageProvider(ImageProvider):
    """ImageProvider backed by Cloudflare Workers AI FLUX REST API."""

    def __init__(
        self,
        account_id: Optional[str] = None,
        api_token: Optional[str] = None,
        model: Optional[str] = None,
        retry_delay_seconds: float = 2.0,
        timeout_seconds: float = 90.0,
    ) -> None:
        self._account_id = (
            account_id if account_id is not None else os.getenv("CF_ACCOUNT_ID", "").strip()
        )
        self._api_token = (
            api_token if api_token is not None else os.getenv("CF_API_TOKEN", "").strip()
        )
        self._model = (
            model
            if model is not None
            else os.getenv("CF_IMAGE_MODEL", DEFAULT_CF_IMAGE_MODEL).strip()
        ) or DEFAULT_CF_IMAGE_MODEL
        self._retry_delay_seconds = retry_delay_seconds
        self._timeout_seconds = timeout_seconds

    @property
    def model_name(self) -> str:
        return self._model

    def _build_payload(self, prompt: str) -> Dict[str, Any]:
        payload: Dict[str, Any] = {"prompt": prompt}
        if "schnell" in self._model.lower() or "flux-1" in self._model.lower():
            payload["steps"] = 4
        return payload

    def _run_inference(self, prompt: str, size: Union[Tuple[int, int], str]) -> bytes:
        if not prompt or not prompt.strip():
            raise ValueError("Image generation prompt must not be empty")
        if not self._account_id or not self._api_token:
            raise ProviderError(
                status_code=500,
                message="CF_ACCOUNT_ID and CF_API_TOKEN must be configured in ai/.env",
            )

        target_size = _parse_size(size)
        url = (
            f"https://api.cloudflare.com/client/v4/accounts/"
            f"{self._account_id}/ai/run/{self._model}"
        )
        headers = {
            "Authorization": f"Bearer {self._api_token}",
            "Content-Type": "application/json",
        }
        payload = self._build_payload(prompt.strip())

        last_error: Optional[ProviderError] = None
        for attempt in range(2):
            try:
                with httpx.Client(timeout=self._timeout_seconds) as client:
                    response = client.post(url, headers=headers, json=payload)
            except httpx.HTTPError as exc:
                last_error = ProviderError(
                    status_code=502,
                    message=f"Cloudflare Workers AI request failed: {type(exc).__name__}",
                )
                if attempt == 0:
                    logger.warning(
                        "Cloudflare network error (%s); retrying once after %.1fs.",
                        type(exc).__name__,
                        self._retry_delay_seconds,
                    )
                    time.sleep(self._retry_delay_seconds)
                    continue
                raise last_error from exc

            status = response.status_code
            if status == 429 or status >= 500:
                detail = (
                    "Cloudflare Workers AI rate limit exceeded (429)."
                    if status == 429
                    else f"Cloudflare Workers AI error (HTTP {status})."
                )
                last_error = ProviderError(status_code=status, message=detail)
                if attempt == 0:
                    logger.warning(
                        "Cloudflare Workers AI returned HTTP %s; retrying once after %.1fs.",
                        status,
                        self._retry_delay_seconds,
                    )
                    time.sleep(self._retry_delay_seconds)
                    continue
                raise last_error

            if status >= 400:
                err_msg = f"Cloudflare Workers AI returned HTTP {status}"
                try:
                    body = response.json()
                    errors = body.get("errors") or []
                    if errors and isinstance(errors[0], dict) and errors[0].get("message"):
                        err_msg = f"{err_msg}: {errors[0]['message']}"
                except Exception:
                    pass
                raise ProviderError(status_code=status, message=err_msg)

            content_type = response.headers.get("content-type", "").lower()
            if content_type.startswith("image/"):
                return _resize_if_needed(response.content, target_size)

            try:
                data = response.json()
            except Exception as exc:
                raise ProviderError(
                    status_code=502,
                    message="Cloudflare Workers AI returned a non-JSON response.",
                ) from exc

            if data.get("success") is False:
                errors = data.get("errors") or []
                msg = (
                    errors[0].get("message")
                    if errors and isinstance(errors[0], dict)
                    else "Unknown Cloudflare API error"
                )
                raise ProviderError(status_code=502, message=f"Cloudflare Workers AI failed: {msg}")

            b64_image = (data.get("result") or {}).get("image")
            if not isinstance(b64_image, str) or not b64_image.strip():
                raise ProviderError(
                    status_code=502,
                    message="Cloudflare Workers AI response did not contain result.image.",
                )

            try:
                raw_bytes = _decode_base64_image(b64_image)
            except Exception as exc:
                raise ProviderError(
                    status_code=502,
                    message="Failed to decode base64 image from Cloudflare Workers AI.",
                ) from exc

            return _resize_if_needed(raw_bytes, target_size)

        raise last_error or ProviderError(
            status_code=502,
            message="Cloudflare Workers AI request failed after retry.",
        )

    def generate_background(
        self,
        prompt: str,
        size: Union[Tuple[int, int], str] = (1024, 1024),
    ) -> bytes:
        return self._run_inference(prompt=prompt, size=size)

    def generate_image(
        self,
        prompt: str,
        size: Union[Tuple[int, int], str] = (1024, 1024),
    ) -> bytes:
        return self._run_inference(prompt=prompt, size=size)
