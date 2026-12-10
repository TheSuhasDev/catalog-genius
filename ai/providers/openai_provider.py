import base64
import json
import logging
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from openai import (
    APIConnectionError,
    APIStatusError,
    APITimeoutError,
    OpenAI,
    RateLimitError,
)

from providers.base import ImageInput, ProviderError, TextVisionProvider

load_dotenv(dotenv_path=Path(__file__).resolve().parent.parent / ".env")

logger = logging.getLogger(__name__)

DEFAULT_OPENAI_MODEL = "gpt-5-nano"
MIN_COMPLETION_TOKENS = 4096


def _strip_json_fences(raw_text: str) -> str:
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    return text.strip()


def _is_quota_or_credit_message(msg: str, status_code: Optional[int] = None) -> bool:
    if status_code in (402, 429):
        return True
    low = msg.lower()
    return any(
        term in low
        for term in (
            "quota",
            "credit",
            "billing",
            "insufficient_quota",
            "rate limit",
            "429",
        )
    )


class OpenAITextVisionProvider(TextVisionProvider):
    """TextVisionProvider using official OpenAI SDK (designed for reasoning models like gpt-5-nano)."""

    provider_name = "openai"

    def __init__(
        self,
        api_key: Optional[str] = None,
        model_name: Optional[str] = None,
        max_completion_tokens: int = MIN_COMPLETION_TOKENS,
        retry_delay_seconds: float = 2.0,
    ) -> None:
        self._api_key = (
            api_key if api_key is not None else os.getenv("OPENAI_API_KEY", "").strip()
        )
        self._model_name = (
            model_name
            if model_name is not None
            else os.getenv("OPENAI_MODEL", DEFAULT_OPENAI_MODEL).strip()
        ) or DEFAULT_OPENAI_MODEL
        self._max_completion_tokens = max(4000, int(max_completion_tokens))
        self._retry_delay_seconds = retry_delay_seconds
        self._client: Optional[OpenAI] = None
        self._last_usage: Optional[Dict[str, int]] = None

    @property
    def model_name(self) -> str:
        return self._model_name

    @property
    def last_usage(self) -> Optional[Dict[str, int]]:
        return self._last_usage

    def _get_client(self) -> OpenAI:
        if not self._api_key:
            raise ProviderError(
                status_code=500,
                message="OPENAI_API_KEY is not configured in ai/.env",
            )
        if self._client is None:
            self._client = OpenAI(api_key=self._api_key)
        return self._client

    def _build_messages(
        self,
        prompt: str,
        images: Optional[List[ImageInput]] = None,
    ) -> List[Dict[str, Any]]:
        if not images:
            return [{"role": "user", "content": prompt}]

        content: List[Dict[str, Any]] = [{"type": "text", "text": prompt}]
        for img in images:
            b64 = base64.b64encode(img.data).decode("ascii")
            content.append(
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:{img.mime_type};base64,{b64}"},
                }
            )
        return [{"role": "user", "content": content}]

    def _call_chat(
        self,
        messages: List[Dict[str, Any]],
        json_mode: bool,
        token_budget: int,
        reasoning_effort: str,
    ):
        client = self._get_client()
        kwargs: Dict[str, Any] = {
            "model": self._model_name,
            "messages": messages,
            "max_completion_tokens": token_budget,
            "reasoning_effort": reasoning_effort,
        }
        if json_mode:
            kwargs["response_format"] = {"type": "json_object"}
        # Intentionally do NOT send temperature (unsupported by reasoning models like gpt-5-nano)
        return client.chat.completions.create(**kwargs)

    def _run_with_retries(
        self,
        prompt: str,
        images: Optional[List[ImageInput]],
        json_mode: bool,
        reasoning_effort: str = "minimal",
    ) -> Any:
        messages = self._build_messages(prompt, images)
        token_budget = self._max_completion_tokens
        effort = reasoning_effort if reasoning_effort in ("minimal", "low", "medium", "high") else "minimal"
        self._last_usage = None

        transient_retried = False
        budget_doubled = False
        effort_fallback_used = False

        while True:
            try:
                response = self._call_chat(
                    messages=messages,
                    json_mode=json_mode,
                    token_budget=token_budget,
                    reasoning_effort=effort,
                )
            except RateLimitError as exc:
                err_msg = getattr(exc, "message", "") or str(exc)
                is_quota = _is_quota_or_credit_message(err_msg, 429)
                if not transient_retried and "insufficient_quota" not in err_msg.lower():
                    transient_retried = True
                    logger.warning("OpenAI 429 rate limit; retrying once after %.1fs.", self._retry_delay_seconds)
                    time.sleep(self._retry_delay_seconds)
                    continue
                raise ProviderError(
                    status_code=429,
                    message=f"OpenAI quota or rate limit error: {err_msg}",
                    is_quota_error=is_quota,
                ) from exc
            except APIStatusError as exc:
                status = getattr(exc, "status_code", 502) or 502
                err_msg = getattr(exc, "message", "") or str(exc)

                if (
                    status == 400
                    and not effort_fallback_used
                    and effort == "minimal"
                    and ("reasoning_effort" in err_msg.lower() or "minimal" in err_msg.lower())
                ):
                    effort_fallback_used = True
                    effort = "low"
                    logger.warning("OpenAI rejected reasoning_effort='minimal'; falling back to 'low'.")
                    continue

                if status in (429, 500, 502, 503, 504) and not transient_retried:
                    transient_retried = True
                    logger.warning(
                        "OpenAI HTTP %s; retrying once after %.1fs.",
                        status,
                        self._retry_delay_seconds,
                    )
                    time.sleep(self._retry_delay_seconds)
                    continue

                is_quota = _is_quota_or_credit_message(err_msg, status)
                out_status = 429 if status == 429 else (402 if status == 402 else 502)
                raise ProviderError(
                    status_code=out_status,
                    message=f"OpenAI API error (HTTP {status}): {err_msg}",
                    is_quota_error=is_quota,
                ) from exc
            except (APIConnectionError, APITimeoutError) as exc:
                if not transient_retried:
                    transient_retried = True
                    logger.warning("OpenAI connection/timeout error; retrying once after %.1fs.", self._retry_delay_seconds)
                    time.sleep(self._retry_delay_seconds)
                    continue
                raise ProviderError(
                    status_code=502,
                    message=f"OpenAI connection error: {type(exc).__name__}",
                ) from exc
            except ProviderError:
                raise
            except Exception as exc:
                raise ProviderError(
                    status_code=502,
                    message=f"OpenAI provider error: {type(exc).__name__}",
                ) from exc

            usage_obj = getattr(response, "usage", None)
            if usage_obj is not None:
                usage_dict: Dict[str, int] = {
                    "prompt_tokens": int(getattr(usage_obj, "prompt_tokens", 0) or 0),
                    "completion_tokens": int(getattr(usage_obj, "completion_tokens", 0) or 0),
                    "total_tokens": int(getattr(usage_obj, "total_tokens", 0) or 0),
                }
                details = getattr(usage_obj, "completion_tokens_details", None)
                if details is not None and getattr(details, "reasoning_tokens", None) is not None:
                    usage_dict["reasoning_tokens"] = int(details.reasoning_tokens)
                self._last_usage = usage_dict

            choice = response.choices[0] if getattr(response, "choices", None) else None
            raw_text = (getattr(getattr(choice, "message", None), "content", None) or "").strip()
            finish_reason = getattr(choice, "finish_reason", None)

            if (not raw_text or finish_reason == "length") and not budget_doubled:
                budget_doubled = True
                token_budget *= 2
                logger.warning(
                    "OpenAI response empty or truncated (finish_reason=%s); retrying once with max_completion_tokens=%d.",
                    finish_reason,
                    token_budget,
                )
                continue

            if not raw_text:
                raise ProviderError(
                    status_code=502,
                    message="OpenAI returned an empty response.",
                )

            if not json_mode:
                return raw_text

            try:
                parsed = json.loads(_strip_json_fences(raw_text))
                if not isinstance(parsed, dict):
                    raise ValueError("JSON output must be an object")
                return parsed
            except (json.JSONDecodeError, ValueError) as exc:
                if not budget_doubled:
                    budget_doubled = True
                    token_budget *= 2
                    logger.warning(
                        "OpenAI returned invalid/truncated JSON (%s); retrying once with max_completion_tokens=%d.",
                        exc,
                        token_budget,
                    )
                    continue
                raise ProviderError(
                    status_code=502,
                    message=f"OpenAI returned invalid JSON: {exc}",
                ) from exc

    def extract_json(
        self,
        prompt: str,
        images: Optional[List[ImageInput]] = None,
        **kwargs: Any,
    ) -> Dict[str, Any]:
        effort = str(kwargs.get("reasoning_effort") or "minimal").strip().lower()
        return self._run_with_retries(
            prompt=prompt,
            images=images,
            json_mode=True,
            reasoning_effort=effort,
        )

    def generate_text(self, prompt: str, **kwargs: Any) -> str:
        effort = str(kwargs.get("reasoning_effort") or "minimal").strip().lower()
        return self._run_with_retries(
            prompt=prompt,
            images=None,
            json_mode=False,
            reasoning_effort=effort,
        )
