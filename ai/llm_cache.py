import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

AI_ROOT = Path(__file__).resolve().parent
CACHE_DIR = AI_ROOT / "cache"
OUTPUTS_DIR = AI_ROOT / "outputs"
USAGE_LOG_PATH = OUTPUTS_DIR / "usage_log.jsonl"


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
    path = CACHE_DIR / f"{cache_key}.json"
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def set_cached_response(cache_key: str, data: Any) -> None:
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
) -> None:
    OUTPUTS_DIR.mkdir(parents=True, exist_ok=True)
    entry = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "provider": provider,
        "model": model,
        "task": task,
        "cached": cached,
        "seconds": round(float(seconds), 4),
    }
    with USAGE_LOG_PATH.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
