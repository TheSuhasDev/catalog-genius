"""Cloudflare Workers AI text provider (free-tier last-resort LLM fallback)."""

from __future__ import annotations

import json
import logging
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx
from dotenv import load_dotenv

from providers.base import ImageInput, ProviderError, TextVisionProvider

load_dotenv(dotenv_path=Path(__file__).resolve().parent.parent / ".env")

logger = logging.getLogger(__name__)

DEFAULT_CF_TEXT_MODEL = "@cf/meta/llama-3.1-8b-instruct"


def _extract_json_object(raw_text: str) -> Dict[str, Any]:
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    text = text.strip()
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    match = re.search(r"\{.*\}", text, flags=re.DOTALL)
    if match:
        try:
            parsed = json.loads(match.group(0))
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass
    raise ProviderError(status_code=502, message="Cloudflare Workers AI returned invalid JSON.")


class CloudflareTextProvider(TextVisionProvider):
    """TextVisionProvider backed by Cloudflare Workers AI REST endpoint."""

    provider_name = "cloudflare_text"

    def __init__(
        self,
        account_id: Optional[str] = None,
        api_token: Optional[str] = None,
        model: Optional[str] = None,
        timeout_seconds: float = 45.0,
    ) -> None:
        self._account_id = (
            account_id if account_id is not None else os.getenv("CF_ACCOUNT_ID", "").strip()
        )
        self._api_token = (
            api_token if api_token is not None else os.getenv("CF_API_TOKEN", "").strip()
        )
        self._model = (
            model if model is not None else os.getenv("CF_TEXT_MODEL", DEFAULT_CF_TEXT_MODEL).strip()
        ) or DEFAULT_CF_TEXT_MODEL
        self._timeout = timeout_seconds
        self._last_usage: Optional[Dict[str, int]] = None

    @property
    def model_name(self) -> str:
        return self._model

    @property
    def last_usage(self) -> Optional[Dict[str, int]]:
        return self._last_usage

    def generate_text(self, prompt: str, **kwargs: Any) -> str:
        if not self._account_id or not self._api_token:
            raise ProviderError(
                status_code=500,
                message="CF_ACCOUNT_ID and CF_API_TOKEN must be configured for Cloudflare text fallback.",
            )

        url = f"https://api.cloudflare.com/client/v4/accounts/{self._account_id}/ai/run/{self._model}"
        headers = {
            "Authorization": f"Bearer {self._api_token}",
            "Content-Type": "application/json",
        }
        payload = {
            "messages": [
                {"role": "system", "content": "You are a precise assistant. Return valid JSON when asked for JSON."},
                {"role": "user", "content": prompt},
            ],
            "max_tokens": 1800,
            "temperature": 0.2,
        }

        try:
            with httpx.Client(timeout=self._timeout) as client:
                resp = client.post(url, headers=headers, json=payload)
        except httpx.HTTPError as exc:
            raise ProviderError(
                status_code=502,
                message=f"Cloudflare text request failed: {type(exc).__name__}",
            ) from exc

        if resp.status_code in (402, 429):
            raise ProviderError(
                status_code=429,
                message="Cloudflare Workers AI text rate limit exceeded (429).",
                is_quota_error=True,
            )
        if resp.status_code >= 500:
            raise ProviderError(
                status_code=resp.status_code,
                message=f"Cloudflare Workers AI server error ({resp.status_code}).",
            )
        if resp.status_code >= 400:
            raise ProviderError(
                status_code=502,
                message=f"Cloudflare Workers AI request failed ({resp.status_code}).",
            )

        data = resp.json()
        if not data.get("success", True):
            raise ProviderError(status_code=502, message="Cloudflare Workers AI returned unsuccessful response.")

        result = data.get("result") or {}
        text = str(result.get("response") or result.get("text") or "").strip()
        if not text:
            raise ProviderError(status_code=502, message="Cloudflare Workers AI returned empty response.")

        # Estimate token counts when Cloudflare REST doesn't expose explicit usage fields
        usage = result.get("usage") if isinstance(result, dict) else None
        if isinstance(usage, dict):
            self._last_usage = {
                "input_tokens": int(usage.get("prompt_tokens", 0) or 0),
                "output_tokens": int(usage.get("completion_tokens", 0) or 0),
            }
        else:
            self._last_usage = {
                "input_tokens": max(1, len(prompt) // 4),
                "output_tokens": max(1, len(text) // 4),
            }
        return text

    def extract_json(
        self,
        prompt: str,
        images: Optional[List[ImageInput]] = None,
        **kwargs: Any,
    ) -> Dict[str, Any]:
        # Append reminder so Llama returns clean JSON without preamble
        json_prompt = f"{prompt}\n\nIMPORTANT: Output ONLY a single valid JSON object. No markdown fences or prose."
        if images:
            json_prompt += "\n(Note: Visual image binary unavailable in text fallback; extract from Seller/OCR text only.)"
        raw = self.generate_text(json_prompt, **kwargs)
        return _extract_json_object(raw)
