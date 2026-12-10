"""Disk + optional Redis cache and structured usage logging for AI calls."""

from __future__ import annotations

import hashlib
import json
import logging
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger(__name__)

AI_ROOT = Path(__file__).resolve().parent
CACHE_DIR = AI_ROOT / "cache"
OUTPUTS_DIR = AI_ROOT / "outputs"
USAGE_LOG_PATH = OUTPUTS_DIR / "usage_log.jsonl"

_redis_client: Any = None
_redis_checked = False


def _get_redis():
    global _redis_client, _redis_checked
    if _redis_checked:
        return _redis_client
    _redis_checked = True
    url = os.getenv("REDIS_URL", "").strip()
    if not url:
        return None
    try:
        import redis

        kwargs: dict[str, Any] = {
            "socket_connect_timeout": 1.5,
            "socket_timeout": 1.5,
            "decode_responses": True,
        }
        if url.startswith("rediss://"):
            kwargs["ssl_cert_reqs"] = None
        client = redis.Redis.from_url(url, **kwargs)
        client.ping()
        _redis_client = client
        return _redis_client
    except Exception as exc:
        logger.debug("Redis LLM cache unavailable (%s); using disk cache only.", exc)
        _redis_client = None
        return None


def make_cache_key(provider: str, model: str, task: str, input_data: Any) -> str:
    payload = {
        "provider": provider,
        "model": model,
        "task": task,
        "input": input_data,
    }
    serialized = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(serialized.encode("utf-8")).hexdigest()


def get_cached_response(cache_key: str) -> Optional[Any]:
    rc = _get_redis()
    if rc is not None:
        try:
            raw = rc.get(f"cg:llm:{cache_key}")
            if raw:
                return json.loads(raw)
        except Exception:
            pass

    path = CACHE_DIR / f"{cache_key}.json"
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def set_cached_response(cache_key: str, data: Any, ttl_seconds: int = 86400 * 7) -> None:
    rc = _get_redis()
    if rc is not None:
        try:
            rc.setex(f"cg:llm:{cache_key}", ttl_seconds, json.dumps(data, ensure_ascii=False))
        except Exception:
            pass

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    path = CACHE_DIR / f"{cache_key}.json"
    tmp_path = CACHE_DIR / f"{cache_key}.tmp"
    tmp_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp_path.replace(path)


def log_usage(
    provider: str,
    model: str,
    task: str,
    cached: bool,
    seconds: float,
    input_tokens: int = 0,
    output_tokens: int = 0,
    retries: int = 0,
    fallback: bool = False,
) -> None:
    OUTPUTS_DIR.mkdir(parents=True, exist_ok=True)
    entry = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "provider": provider,
        "model": model,
        "task": task,
        "cached": bool(cached),
        "seconds": round(float(seconds), 4),
        "input_tokens": int(input_tokens or 0),
        "output_tokens": int(output_tokens or 0),
        "retries": int(retries or 0),
        "fallback": bool(fallback),
        "api_cost_inr": 0.0,
    }
    with USAGE_LOG_PATH.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
