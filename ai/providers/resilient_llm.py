"""Resilient LLM client with retries, backoff+jitter, model fallback chain, circuit breaker, concurrency limiter, and Redis/disk cache."""

from __future__ import annotations

import logging
import os
import random
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from dotenv import load_dotenv

from llm_cache import get_cached_response, log_usage, make_cache_key, set_cached_response
from providers.base import ImageInput, ProviderError, TextVisionProvider
from providers.factory import get_text_vision_provider

load_dotenv(dotenv_path=Path(__file__).resolve().parent.parent / ".env")

logger = logging.getLogger(__name__)

DEFAULT_GEMINI_CHAIN = (
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-flash-latest",
)
MAX_ATTEMPTS_PER_TARGET = 3
CIRCUIT_FAILURE_THRESHOLD = 3
CIRCUIT_COOLDOWN_SECONDS = 45.0

_CONCURRENCY_LIMIT = max(1, int(os.getenv("LLM_MAX_CONCURRENCY", "4") or "4"))
_LLM_SEMAPHORE = threading.BoundedSemaphore(_CONCURRENCY_LIMIT)

_CB_LOCK = threading.Lock()
_CIRCUIT_STATE: Dict[Tuple[str, str], Dict[str, Any]] = {}


@dataclass
class ResilientLLMResult:
    data: Any
    provider: str
    model: str
    task: str
    cached: bool
    fallback_used: bool
    retries: int
    input_tokens: int
    output_tokens: int
    seconds: float
    errors: List[str] = field(default_factory=list)

    @property
    def usage_dict(self) -> Dict[str, int]:
        return {
            "calls": 1,
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
            "retries": self.retries,
            "cached": int(self.cached),
            "fallback": int(self.fallback_used),
        }


def get_gemini_model_chain() -> List[str]:
    env_chain = os.getenv("GEMINI_MODEL_CHAIN", "").strip()
    configured_primary = os.getenv("GEMINI_MODEL", "").strip()
    raw = [m.strip() for m in env_chain.split(",") if m.strip()] if env_chain else list(DEFAULT_GEMINI_CHAIN)
    ordered: List[str] = []
    if configured_primary:
        ordered.append(configured_primary)
    for m in raw:
        if m not in ordered:
            ordered.append(m)
    return ordered or list(DEFAULT_GEMINI_CHAIN)


def _is_circuit_open(target: Tuple[str, str]) -> bool:
    with _CB_LOCK:
        entry = _CIRCUIT_STATE.get(target)
        if not entry:
            return False
        open_until = float(entry.get("open_until", 0.0))
        if open_until > time.monotonic():
            return True
        if open_until > 0.0:
            # Cooldown expired: allow half-open probe
            entry["open_until"] = 0.0
            entry["failures"] = 0
        return False


def _record_success(target: Tuple[str, str]) -> None:
    with _CB_LOCK:
        _CIRCUIT_STATE[target] = {"failures": 0, "open_until": 0.0}


def _record_failure(target: Tuple[str, str], is_transient: bool) -> None:
    if not is_transient:
        return
    with _CB_LOCK:
        entry = _CIRCUIT_STATE.setdefault(target, {"failures": 0, "open_until": 0.0})
        entry["failures"] = int(entry.get("failures", 0)) + 1
        if entry["failures"] >= CIRCUIT_FAILURE_THRESHOLD:
            entry["open_until"] = time.monotonic() + CIRCUIT_COOLDOWN_SECONDS
            logger.warning(
                "Circuit breaker OPEN for %s:%s for %.0fs after %d transient failures.",
                target[0],
                target[1],
                CIRCUIT_COOLDOWN_SECONDS,
                entry["failures"],
            )


def _is_transient_error(exc: Exception) -> bool:
    msg = str(getattr(exc, "message", exc)).lower()
    if any(
        fatal in msg
        for fatal in (
            "no longer available",
            "not_found",
            "is not found",
            "404 not found",
            "permission denied",
            "api_key_invalid",
            "does not have access to model",
            "http 403",
            "error code: 403",
        )
    ):
        return False
    code = getattr(exc, "status_code", None)
    if code in (429, 500, 502, 503, 504):
        return True
    return any(
        term in msg
        for term in (
            "429",
            "500",
            "502",
            "503",
            "504",
            "rate limit",
            "resource_exhausted",
            "quota",
            "timeout",
            "timed out",
            "unavailable",
            "high demand",
            "overloaded",
            "empty response",
            "connection",
        )
    )


def _is_openai_enabled() -> bool:
    return os.getenv("ENABLE_OPENAI", "0").strip() == "1"


def _build_target_chain(preferred_provider: str, has_images: bool = False) -> List[Tuple[str, str]]:
    """Build ordered (provider_name, model_name) chain defaulting to free-tier Gemini + Cloudflare fallback."""
    pref = (preferred_provider or os.getenv("TEXT_VISION_PROVIDER", "gemini")).strip().lower()
    has_gemini = bool(os.getenv("GEMINI_API_KEY", "").strip())
    openai_allowed = _is_openai_enabled() and bool(os.getenv("OPENAI_API_KEY", "").strip())
    has_cf = bool(os.getenv("CF_ACCOUNT_ID", "").strip() and os.getenv("CF_API_TOKEN", "").strip())

    openai_model = os.getenv("OPENAI_MODEL", "gpt-5-nano").strip() or "gpt-5-nano"
    cf_model = os.getenv("CF_TEXT_MODEL", "@cf/meta/llama-3.1-8b-instruct").strip() or "@cf/meta/llama-3.1-8b-instruct"
    gemini_targets = [("gemini", m) for m in get_gemini_model_chain()] if has_gemini else []

    chain: List[Tuple[str, str]] = []
    if pref == "openai" and openai_allowed:
        chain.append(("openai", openai_model))
        chain.extend(gemini_targets)
    elif pref == "cloudflare_text":
        if has_cf:
            chain.append(("cloudflare_text", cf_model))
        chain.extend(gemini_targets)
    else:
        chain.extend(gemini_targets)
        if openai_allowed:
            chain.append(("openai", openai_model))

    if has_cf and ("cloudflare_text", cf_model) not in chain:
        # Always include Cloudflare Workers AI text as final free-tier fallback
        chain.append(("cloudflare_text", cf_model))

    return chain


def reset_circuit_breakers() -> None:
    """Reset in-memory circuit breaker state (useful for unit tests)."""
    with _CB_LOCK:
        _CIRCUIT_STATE.clear()


class ResilientLLMClient:
    """Single resilient LLM entry point across facts, listing, translation, claims, and interpret."""

    def extract_json(
        self,
        task: str,
        prompt: str,
        images: Optional[List[ImageInput]] = None,
        preferred_provider: Optional[str] = None,
        cache_input: Optional[Any] = None,
        validator: Optional[Callable[[Any], Any]] = None,
        prompt_builder: Optional[Callable[[str], str]] = None,
        reasoning_effort: str = "low",
        allow_cache: bool = True,
        explicit_provider: Optional[TextVisionProvider] = None,
        max_attempts: int = MAX_ATTEMPTS_PER_TARGET,
        max_targets: Optional[int] = None,
        deadline_seconds: Optional[float] = None,
    ) -> ResilientLLMResult:
        t0 = time.perf_counter()
        deadline_mono = (t0 + deadline_seconds) if deadline_seconds else None

        # When caller passes a custom/mock test provider, execute directly against it
        if explicit_provider is not None:
            pname = getattr(explicit_provider, "provider_name", type(explicit_provider).__name__)
            mname = getattr(explicit_provider, "model_name", "custom")
            return self._run_single_provider(
                provider=explicit_provider,
                provider_name=pname,
                model_name=mname,
                task=task,
                prompt=prompt,
                images=images,
                validator=validator,
                prompt_builder=prompt_builder,
                reasoning_effort=reasoning_effort,
                fallback_used=False,
                t0=t0,
                max_attempts=max_attempts,
                deadline_mono=deadline_mono,
            )

        pref = (preferred_provider or os.getenv("TEXT_VISION_PROVIDER", "gemini")).strip().lower()
        if pref == "openai" and not _is_openai_enabled():
            pref = "gemini"
        targets = _build_target_chain(pref, has_images=bool(images))
        if max_targets is not None and max_targets > 0:
            targets = targets[:max_targets]

        # 1. Task-level Redis + disk cache lookup across configured target keys (works even if API key is later removed!)
        cache_payload = cache_input if cache_input is not None else {"prompt": prompt, "task": task}
        if allow_cache:
            # Check primary canonical cache key first, then any configured target's key
            candidate_keys: List[Tuple[str, str, str]] = [
                (pref, "resilient-v1", make_cache_key("resilient", "v1", task, cache_payload)),
            ]
            for p_name, m_name in targets:
                candidate_keys.append((p_name, m_name, make_cache_key(p_name, m_name, task, cache_payload)))

            for p_name, m_name, ckey in candidate_keys:
                cached_val = get_cached_response(ckey)
                if cached_val is None:
                    continue
                try:
                    validated = validator(cached_val) if validator else cached_val
                    elapsed = round(time.perf_counter() - t0, 4)
                    log_usage(p_name, m_name, task, cached=True, seconds=elapsed)
                    return ResilientLLMResult(
                        data=validated,
                        provider=p_name,
                        model=m_name,
                        task=task,
                        cached=True,
                        fallback_used=(p_name != pref),
                        retries=0,
                        input_tokens=0,
                        output_tokens=0,
                        seconds=elapsed,
                    )
                except ValueError:
                    continue

        if not targets:
            raise ProviderError(
                status_code=500,
                message="No free LLM providers configured (GEMINI_API_KEY or Cloudflare credentials missing).",
            )

        errors: List[str] = []
        total_retries = 0

        for idx, (p_name, m_name) in enumerate(targets):
            if deadline_mono is not None and time.perf_counter() >= deadline_mono:
                errors.append("deadline reached")
                break
            if _is_circuit_open((p_name, m_name)):
                errors.append(f"{p_name}:{m_name} skipped (circuit open)")
                continue

            try:
                provider = get_text_vision_provider(p_name, model_name=m_name)
                res = self._run_single_provider(
                    provider=provider,
                    provider_name=p_name,
                    model_name=m_name,
                    task=task,
                    prompt=prompt,
                    images=images,
                    validator=validator,
                    prompt_builder=prompt_builder,
                    reasoning_effort=reasoning_effort,
                    fallback_used=(idx > 0 or p_name != pref),
                    t0=t0,
                    max_attempts=max_attempts,
                    deadline_mono=deadline_mono,
                )
                total_retries += res.retries
                res.retries = total_retries
                res.errors = errors
                _record_success((p_name, m_name))

                if allow_cache:
                    # Save under canonical resilient key so future runs hit cache regardless of active key
                    set_cached_response(
                        make_cache_key("resilient", "v1", task, cache_payload), res.data
                    )
                    set_cached_response(make_cache_key(p_name, m_name, task, cache_payload), res.data)

                log_usage(
                    p_name,
                    m_name,
                    task,
                    cached=False,
                    seconds=res.seconds,
                    input_tokens=res.input_tokens,
                    output_tokens=res.output_tokens,
                    retries=total_retries,
                    fallback=res.fallback_used,
                )
                return res
            except ProviderError as exc:
                _record_failure((p_name, m_name), _is_transient_error(exc))
                errors.append(f"{p_name}:{m_name} -> {exc.message}")
                logger.warning("Target %s:%s failed for task '%s': %s", p_name, m_name, task, exc.message)
                continue
            except Exception as exc:
                _record_failure((p_name, m_name), _is_transient_error(exc))
                errors.append(f"{p_name}:{m_name} -> {type(exc).__name__}: {exc}")
                logger.warning("Target %s:%s errored for task '%s': %s", p_name, m_name, task, exc)
                continue

        raise ProviderError(
            status_code=503,
            message=f"All LLM providers failed for '{task}': {'; '.join(errors[-3:])}",
        )

    def _run_single_provider(
        self,
        provider: TextVisionProvider,
        provider_name: str,
        model_name: str,
        task: str,
        prompt: str,
        images: Optional[List[ImageInput]],
        validator: Optional[Callable[[Any], Any]],
        prompt_builder: Optional[Callable[[str], str]],
        reasoning_effort: str,
        fallback_used: bool,
        t0: float,
        max_attempts: int = MAX_ATTEMPTS_PER_TARGET,
        deadline_mono: Optional[float] = None,
    ) -> ResilientLLMResult:
        retries = 0
        correction_note = ""
        last_exc: Optional[Exception] = None
        total_in = 0
        total_out = 0

        for attempt in range(max(1, max_attempts)):
            if deadline_mono is not None and time.perf_counter() >= deadline_mono:
                raise ProviderError(status_code=504, message=f"Timed out before attempt {attempt + 1}")
            active_prompt = prompt_builder(correction_note) if prompt_builder else prompt
            try:
                with _LLM_SEMAPHORE:
                    raw = provider.extract_json(
                        prompt=active_prompt,
                        images=images,
                        reasoning_effort=reasoning_effort,
                    )
                usage = getattr(provider, "last_usage", None) or {}
                total_in += int(usage.get("input_tokens", 0) or 0)
                total_out += int(usage.get("output_tokens", 0) or 0)

                validated = validator(raw) if validator else raw
                elapsed = round(time.perf_counter() - t0, 4)
                return ResilientLLMResult(
                    data=validated,
                    provider=provider_name,
                    model=model_name,
                    task=task,
                    cached=False,
                    fallback_used=fallback_used,
                    retries=retries,
                    input_tokens=total_in,
                    output_tokens=total_out,
                    seconds=elapsed,
                )
            except ValueError as val_exc:
                last_exc = val_exc
                correction_note = str(val_exc)
                if attempt + 1 < max(1, max_attempts):
                    retries += 1
                    logger.warning("Validation failed on %s:%s (%s); retrying with note.", provider_name, model_name, val_exc)
                    continue
                raise ProviderError(status_code=502, message=f"Validation failed: {val_exc}") from val_exc
            except ProviderError as prov_exc:
                last_exc = prov_exc
                if attempt + 1 < max(1, max_attempts) and _is_transient_error(prov_exc):
                    if deadline_mono is not None and time.perf_counter() + 1.0 >= deadline_mono:
                        raise
                    retries += 1
                    delay = min(8.0, (1.0 * (2 ** attempt)) + random.uniform(0.1, 0.5))
                    logger.warning(
                        "Transient %s error on %s:%s (attempt %d/%d); backing off %.2fs.",
                        prov_exc.status_code,
                        provider_name,
                        model_name,
                        attempt + 1,
                        MAX_ATTEMPTS_PER_TARGET,
                        delay,
                    )
                    time.sleep(delay)
                    continue
                raise

        raise ProviderError(status_code=502, message=f"{provider_name}:{model_name} failed: {last_exc}")


_DEFAULT_CLIENT = ResilientLLMClient()


def get_resilient_llm_client() -> ResilientLLMClient:
    return _DEFAULT_CLIENT
