"""Local CPU speech-to-text transcription fallback via faster-whisper."""

from __future__ import annotations

import logging
import os
import tempfile
import threading
import time
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

_WHISPER_LOCK = threading.Lock()
_WHISPER_MODEL: Any = None


def _get_whisper_model():
    global _WHISPER_MODEL
    if _WHISPER_MODEL is not None:
        return _WHISPER_MODEL
    with _WHISPER_LOCK:
        if _WHISPER_MODEL is None:
            from faster_whisper import WhisperModel

            model_size = os.getenv("WHISPER_MODEL_SIZE", "tiny").strip() or "tiny"
            _WHISPER_MODEL = WhisperModel(model_size, device="cpu", compute_type="int8")
        return _WHISPER_MODEL


def transcribe_audio_bytes(
    audio_bytes: bytes,
    filename: str = "voice.webm",
    language: Optional[str] = None,
) -> Dict[str, Any]:
    if not audio_bytes:
        raise ValueError("Empty audio payload")

    t0 = time.perf_counter()
    model = _get_whisper_model()
    suffix = os.path.splitext(filename or "voice.webm")[1] or ".webm"

    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(audio_bytes)
            tmp_path = tmp.name

        lang_arg = language if language in ("en", "hi", "kn") else None
        segments, info = model.transcribe(tmp_path, language=lang_arg, beam_size=1)
        text = " ".join(seg.text.strip() for seg in segments if seg.text and seg.text.strip()).strip()
        return {
            "text": text,
            "language": getattr(info, "language", lang_arg or "en"),
            "seconds": round(time.perf_counter() - t0, 3),
            "model": f"faster-whisper-{os.getenv('WHISPER_MODEL_SIZE', 'tiny')}",
        }
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
