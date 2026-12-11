import base64
import json
import logging
import os
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import AliasChoices, BaseModel, Field

from authenticity import check_authenticity, warmup_authenticity_model
from claims import verify_claims
from compare_generic import compare_with_generic_ai
from extractor import download_images, extract_facts_from_inputs, extract_facts_with_meta
from fidelity import check_fidelity
from interpret import interpret_change_request
from listing import generate_multilingual_listing, retry_single_language_listing
from packshot.composite import compose_packshot
from packshot.styles import BACKGROUND_STYLES, DEFAULT_STYLE, list_styles
from providers.base import ProviderError
from providers.factory import get_image_provider
from text_to_image import _fact_map, _format_value, generate_product_image
from voice import transcribe_audio_bytes

# Load environment variables from ai/.env without logging or printing secrets
load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env")

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Catalog Genius AI Service", version="0.4.0")


class ExtractFactsRequest(BaseModel):
    image_urls: List[str] = Field(
        default_factory=list,
        validation_alias=AliasChoices("image_urls", "imageUrls"),
    )
    description: Optional[str] = ""


class AlternativeItem(BaseModel):
    value: Any
    source: Literal["seller_text", "seller", "ocr", "vision"]


class FactItem(BaseModel):
    key: str
    value: Any = ""
    source: Literal["seller_text", "seller", "ocr", "vision"]
    confidence: Optional[float] = 0.9
    status: Literal["ok", "conflicted", "missing"]
    alternatives: List[AlternativeItem] = Field(default_factory=list)


class ExtractFactsResponse(BaseModel):
    facts: List[FactItem] = Field(default_factory=list)
    provider: Optional[str] = None
    model: Optional[str] = None
    usage: Optional[Dict[str, int]] = None
    cached: Optional[bool] = None
    fallback_used: Optional[bool] = None
    ocr_checked: Optional[bool] = None


class PackshotRequest(BaseModel):
    image_url: str
    category: Optional[str] = ""
    style: Optional[str] = DEFAULT_STYLE
    force_drift: bool = False
    facts: List[Dict[str, Any]] = Field(default_factory=list)


class CompareGenericRequest(BaseModel):
    source_url: str
    facts: List[Dict[str, Any]] = Field(default_factory=list)
    category: Optional[str] = ""
    style: Optional[str] = DEFAULT_STYLE


class PixelTestResult(BaseModel):
    passed: bool
    differing_pixels: int
    total_pixels: int


class FidelityRequest(BaseModel):
    source_url: str
    output_url: str


class FidelityResponse(BaseModel):
    text_similarity: Any
    shape_similarity: float
    colour_delta_e: float
    passed: bool
    reason_codes: List[str] = Field(default_factory=list)
    thresholds: Optional[Dict[str, float]] = None
    seconds: float


class ExifInfo(BaseModel):
    has_camera_exif: bool
    make: Optional[str] = None
    model: Optional[str] = None
    software: Optional[str] = None
    datetime: Optional[str] = None
    c2pa_present: Optional[bool] = False
    c2pa_note: Optional[str] = None
    exif_consistency: Optional[str] = "none"
    consistency_note: Optional[str] = None


class InterpretRequest(BaseModel):
    request: str
    facts: List[Dict[str, Any]] = Field(default_factory=list)
    mode: Literal["photo", "text_only"] = "photo"
    current_style: Optional[str] = DEFAULT_STYLE


class AuthenticityResponse(BaseModel):
    score: float
    verdict: Literal["likely_real", "inconclusive", "likely_ai"]
    heatmap_base64: str
    reasons: List[str] = Field(default_factory=list)
    exif: ExifInfo
    peak_tile: Optional[Dict[str, Any]] = None
    seconds: float


@app.on_event("startup")
def _startup_warmup() -> None:
    def _preload():
        try:
            warmup_authenticity_model()
            logger.info("Authenticity model preloaded cleanly.")
        except FileNotFoundError:
            logger.info("Authenticity model not trained yet; will load on demand after training.")
        except Exception as exc:
            logger.warning("Authenticity model preload skipped: %s", exc)

    threading.Thread(target=_preload, daemon=True).start()


class PackshotResponse(BaseModel):
    image_base64: str
    width: int
    height: int
    style: str
    seconds: float
    pixel_test: PixelTestResult
    used_gpu: bool
    upscaler: Literal["realesrgan", "lanczos"]
    provider: Optional[str] = None
    model: Optional[str] = None
    image_gen_calls: int = 1
    background_source: Optional[str] = "generated"


class GenerateImageRequest(BaseModel):
    facts: List[Dict[str, Any]] = Field(default_factory=list)
    style: Optional[str] = DEFAULT_STYLE


class AlignmentResult(BaseModel):
    score: float
    margin: float
    passed: bool
    ocr_checked: bool


class AttemptRecord(BaseModel):
    attempt: int
    prompt: str
    score: float
    margin: float
    passed: bool
    ocr_checked: bool
    reason_codes: List[str] = Field(default_factory=list)


class GenerateImageResponse(BaseModel):
    image_base64: str
    label: Literal["ai-generated"] = "ai-generated"
    alignment: AlignmentResult
    attempts: List[AttemptRecord]
    flagged: bool
    reason_codes: List[str] = Field(default_factory=list)
    seconds: float
    provider: Optional[str] = None
    model: Optional[str] = None
    image_gen_calls: Optional[int] = None


class ListingRequest(BaseModel):
    facts: List[Dict[str, Any]] = Field(default_factory=list)
    include_translations: bool = True


class LocalizedListing(BaseModel):
    title: str
    bullets: List[str]
    description: str
    attributes: Dict[str, str]
    tags: List[str]
    category: str


class ClaimItem(BaseModel):
    lang: Optional[str] = "en"
    text: str
    status: Literal["supported", "unsupported", "contradicted"]
    fact_key: Optional[str] = None
    action_taken: Optional[str] = None


class ListingResponse(BaseModel):
    en: LocalizedListing
    hi: Optional[LocalizedListing] = None
    kn: Optional[LocalizedListing] = None
    claims: List[ClaimItem] = Field(default_factory=list)
    omitted_facts: List[str] = Field(default_factory=list)
    failed_languages: List[str] = Field(default_factory=list)
    warnings: List[str] = Field(default_factory=list)
    language_status: Optional[Dict[str, Dict[str, Any]]] = None
    generatedBy: Optional[str] = "llm"
    promptVersion: Optional[str] = "v3"
    qualityScore: Optional[int] = None
    qualityReasons: List[str] = Field(default_factory=list)
    insufficientFacts: Optional[bool] = False
    missingDetailSuggestions: List[Dict[str, str]] = Field(default_factory=list)
    seconds: float
    timings: Optional[Dict[str, float]] = None
    providers: Optional[Dict[str, str]] = None
    cached: Optional[Dict[str, bool]] = None
    usage: Optional[Dict[str, Any]] = None
    calls: List[Dict[str, Any]] = Field(default_factory=list)
    self_check: Optional[Dict[str, Any]] = None
    model: str


class RetryLanguageRequest(BaseModel):
    en_listing: Dict[str, Any]
    facts: List[Dict[str, Any]] = Field(default_factory=list)
    lang: Literal["hi", "kn"]


class VerifyClaimsRequest(BaseModel):
    listing_en: Dict[str, Any]
    facts: List[Dict[str, Any]] = Field(default_factory=list)


def _append_timing_log(entry: Dict[str, Any]) -> None:
    out_dir = Path(__file__).resolve().parent / "outputs"
    out_dir.mkdir(parents=True, exist_ok=True)
    log_path = out_dir / "timing_log.jsonl"
    with log_path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry) + "\n")


def _load_mock_listing(facts: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    out_dir = Path(__file__).resolve().parent / "outputs"
    files = sorted(out_dir.glob("listing_*.json"))
    if not files:
        return None

    fact_text = " ".join(
        str(item.get("value", "")).lower()
        for item in facts
        if isinstance(item, dict) and item.get("value")
    )
    selected = files[0]
    for path in files:
        tokens = [t for t in path.stem.replace("listing_", "").split("_") if len(t) > 2]
        if any(tok in fact_text for tok in tokens):
            selected = path
            break

    data = json.loads(selected.read_text(encoding="utf-8"))
    data.setdefault("providers", {"en": "mock", "hi": "mock", "kn": "mock"})
    data.setdefault("cached", {"en": True, "hi": True, "kn": True})
    return data


def _mock_extracted_facts(description: str) -> List[Dict[str, Any]]:
    return [
        {
            "key": "name",
            "value": description.strip()[:60] if description.strip() else "Sample Product",
            "source": "seller_text" if description.strip() else "vision",
            "status": "ok",
            "alternatives": [],
        },
        {
            "key": "category",
            "value": "Packaged Goods",
            "source": "vision",
            "status": "ok",
            "alternatives": [],
        },
        {
            "key": "brand",
            "value": "",
            "source": "vision",
            "status": "missing",
            "alternatives": [],
        },
    ]


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "ai",
        "providers": {
            "text_vision": os.getenv("TEXT_VISION_PROVIDER", ""),
            "image": os.getenv("IMAGE_PROVIDER", ""),
            "detector": os.getenv("DETECTOR_PROVIDER", ""),
        },
    }


@app.post("/ai/extract-facts", response_model=ExtractFactsResponse)
async def extract_facts(payload: ExtractFactsRequest):
    """Extract structured product facts from 0-3 image URLs and/or seller description."""
    urls = [u.strip() for u in (payload.image_urls or []) if isinstance(u, str) and u.strip()]
    description = (payload.description or "").strip()

    if len(urls) > 3:
        raise HTTPException(status_code=400, detail="At most 3 image_urls are allowed")

    if not urls and not description:
        raise HTTPException(
            status_code=400,
            detail="At least one of image_urls or description must be provided",
        )

    if os.getenv("EXTRACT_MOCK", "0").strip() == "1":
        return ExtractFactsResponse(facts=_mock_extracted_facts(description))

    images = await download_images(urls)

    try:
        meta = await run_in_threadpool(
            extract_facts_with_meta,
            images,
            description,
        )
    except ValueError as exc:
        logger.error("Provider configuration error: %s", exc)
        return JSONResponse(status_code=500, content={"detail": str(exc)})
    except ProviderError as exc:
        logger.error("Provider extraction error (status=%s): %s", exc.status_code, exc.message)
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})

    return ExtractFactsResponse(
        facts=meta["facts"],
        provider=meta.get("provider"),
        model=meta.get("model"),
        usage=meta.get("usage"),
        cached=meta.get("cached"),
        fallback_used=meta.get("fallback_used"),
        ocr_checked=meta.get("ocr_checked"),
    )


@app.post("/ai/packshot", response_model=PackshotResponse)
async def create_packshot(payload: PackshotRequest):
    """Generate a studio packshot from a product image URL, category, and style preset."""
    image_url = (payload.image_url or "").strip()
    category = (payload.category or "").strip()
    style = (payload.style or DEFAULT_STYLE).strip().lower()

    if not image_url:
        raise HTTPException(status_code=400, detail="image_url must be provided")

    if style not in list_styles():
        raise HTTPException(
            status_code=400,
            detail=f"Unknown style '{style}'. Supported styles: {', '.join(list_styles())}",
        )

    images = await download_images([image_url])

    if payload.force_drift:
        import io
        import time as _time
        from PIL import Image as _PilImage

        t0 = _time.perf_counter()
        fmap = _fact_map(payload.facts or [])
        subject = _format_value(fmap.get("name", "")) if "name" in fmap else (category or "retail product")
        scene = BACKGROUND_STYLES.get(style, BACKGROUND_STYLES[DEFAULT_STYLE])
        drift_prompt = (
            f"Completely re-imagined artistic marketing photo of {subject} ({category or 'product'}), "
            f"styled creatively from scratch with different shape and vibrant studio lighting. {scene}"
        )
        img_prov = get_image_provider()
        gen_bytes = await run_in_threadpool(img_prov.generate_image, drift_prompt, (1024, 1024))
        with _PilImage.open(io.BytesIO(gen_bytes)) as im:
            upscaled = im.convert("RGB").resize((2048, 2048), _PilImage.Resampling.LANCZOS)
            out_buf = io.BytesIO()
            upscaled.save(out_buf, format="PNG")
            drift_png = out_buf.getvalue()
        sec = round(_time.perf_counter() - t0, 3)
        return PackshotResponse(
            image_base64=base64.b64encode(drift_png).decode("ascii"),
            width=2048,
            height=2048,
            style=style,
            seconds=sec,
            pixel_test=PixelTestResult(passed=False, differing_pixels=600000, total_pixels=600000),
            used_gpu=False,
            upscaler="lanczos",
            provider=getattr(img_prov, "provider_name", "image_provider"),
            model=getattr(img_prov, "model_name", ""),
            image_gen_calls=1,
        )

    try:
        result = await run_in_threadpool(
            compose_packshot,
            images[0].data,
            category,
            style,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (ProviderError, NotImplementedError) as exc:
        message = getattr(exc, "message", str(exc))
        logger.error("Packshot provider error: %s", message)
        return JSONResponse(status_code=502, content={"detail": message})

    _append_timing_log(
        {
            "endpoint": "/ai/packshot",
            "provider": result.provider_name,
            "model": result.model_name,
            "style": result.style,
            "category": category,
            "upscaler": result.upscaler,
            "used_gpu": result.used_gpu,
            "seconds": result.seconds,
            "pixel_test": result.pixel_test,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
    )

    return PackshotResponse(
        image_base64=base64.b64encode(result.image_bytes).decode("ascii"),
        width=result.width,
        height=result.height,
        style=result.style,
        seconds=result.seconds,
        pixel_test=PixelTestResult(**result.pixel_test),
        used_gpu=result.used_gpu,
        upscaler=result.upscaler,
        provider=result.provider_name,
        model=result.model_name,
        image_gen_calls=1,
        background_source=getattr(result, "background_source", "generated"),
    )


@app.post("/ai/generate-image", response_model=GenerateImageResponse)
async def generate_image_endpoint(payload: GenerateImageRequest):
    """Generate a 1024x1024 product image from Product Facts and verify CLIP/OCR alignment."""
    facts = payload.facts or []
    style = (payload.style or DEFAULT_STYLE).strip().lower()

    if not facts:
        raise HTTPException(status_code=400, detail="facts must be a non-empty list")

    if style not in list_styles():
        raise HTTPException(
            status_code=400,
            detail=f"Unknown style '{style}'. Supported styles: {', '.join(list_styles())}",
        )

    try:
        result = await run_in_threadpool(
            generate_product_image,
            facts,
            style,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (ProviderError, NotImplementedError) as exc:
        message = getattr(exc, "message", str(exc))
        code = getattr(exc, "status_code", 502)
        if code not in (429, 502, 503):
            code = 502
        logger.error("Generate-image provider error (status=%s): %s", code, message)
        return JSONResponse(status_code=code, content={"detail": message})

    _append_timing_log(
        {
            "endpoint": "/ai/generate-image",
            "provider": result.provider_name,
            "model": result.model_name,
            "style": style,
            "label": result.label,
            "alignment": result.alignment,
            "attempts_count": len(result.attempts),
            "flagged": result.flagged,
            "reason_codes": result.reason_codes,
            "seconds": result.seconds,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
    )

    return GenerateImageResponse(
        image_base64=base64.b64encode(result.image_bytes).decode("ascii"),
        label="ai-generated",
        alignment=AlignmentResult(**result.alignment),
        attempts=[AttemptRecord(**a) for a in result.attempts],
        flagged=result.flagged,
        reason_codes=result.reason_codes,
        seconds=result.seconds,
        provider=result.provider_name,
        model=result.model_name,
        image_gen_calls=len(result.attempts),
    )


@app.post("/ai/listing", response_model=ListingResponse)
async def create_listing(payload: ListingRequest):
    """Generate a verified English listing from facts and translate it to Hindi and Kannada."""
    facts = payload.facts or []
    if not facts:
        raise HTTPException(status_code=400, detail="facts must be a non-empty list")

    if os.getenv("LISTING_MOCK", "0").strip() == "1":
        mock_data = _load_mock_listing(facts)
        if mock_data is None:
            raise HTTPException(
                status_code=500,
                detail="LISTING_MOCK=1 is set, but no ai/outputs/listing_*.json file was found.",
            )
        return ListingResponse(**mock_data)

    try:
        result = await run_in_threadpool(
            generate_multilingual_listing,
            facts,
            None,
            None,
            None,
            payload.include_translations,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ProviderError as exc:
        status = 429 if exc.status_code == 429 else 502
        logger.error("Listing provider error (status=%s): %s", status, exc.message)
        return JSONResponse(status_code=status, content={"detail": exc.message})

    _append_timing_log(
        {
            "endpoint": "/ai/listing",
            "model": result["model"],
            "omitted_facts": result["omitted_facts"],
            "failed_languages": result.get("failed_languages", []),
            "timings": result.get("timings"),
            "self_check": result.get("self_check"),
            "seconds": result["seconds"],
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
    )

    return ListingResponse(**result)


@app.post("/ai/listing/retry-language")
async def retry_language_endpoint(payload: RetryLanguageRequest):
    """Retry a failed Hindi or Kannada translation without regenerating English."""
    try:
        res = await run_in_threadpool(
            retry_single_language_listing,
            payload.en_listing,
            payload.facts,
            payload.lang,
        )
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ProviderError as exc:
        return JSONResponse(status_code=502, content={"detail": exc.message})


@app.post("/ai/verify-claims")
async def verify_claims_endpoint(payload: VerifyClaimsRequest):
    """Verify edited English listing text against verified Product Facts."""
    try:
        res = await run_in_threadpool(verify_claims, payload.listing_en, payload.facts)
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ProviderError as exc:
        return JSONResponse(status_code=502, content={"detail": exc.message})


@app.post("/ai/fidelity", response_model=FidelityResponse)
async def fidelity_check_endpoint(payload: FidelityRequest):
    """Compare output image against source photo across OCR text, DINOv2 shape, and CIEDE2000 colour."""
    source_url = (payload.source_url or "").strip()
    output_url = (payload.output_url or "").strip()
    if not source_url or not output_url:
        raise HTTPException(status_code=400, detail="Both source_url and output_url are required")

    downloaded = await download_images([source_url, output_url])
    result = await run_in_threadpool(check_fidelity, downloaded[0].data, downloaded[1].data)

    _append_timing_log(
        {
            "endpoint": "/ai/fidelity",
            "passed": result["passed"],
            "reason_codes": result["reason_codes"],
            "text_similarity": result["text_similarity"],
            "shape_similarity": result["shape_similarity"],
            "colour_delta_e": result["colour_delta_e"],
            "seconds": result["seconds"],
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
    )

    return FidelityResponse(**result)


@app.post("/ai/authenticity", response_model=AuthenticityResponse)
async def authenticity_check_endpoint(request: Request):
    """Assess image realism vs AI generation via multipart upload or JSON {image_url}."""
    content_type = (request.headers.get("content-type") or "").lower()
    image_bytes: Optional[bytes] = None

    if "multipart/form-data" in content_type:
        form = await request.form()
        uploaded = form.get("image") or form.get("file")
        if uploaded is not None and hasattr(uploaded, "read"):
            image_bytes = await uploaded.read()
        else:
            url_val = form.get("image_url")
            if isinstance(url_val, str) and url_val.strip():
                downloaded = await download_images([url_val.strip()])
                image_bytes = downloaded[0].data
    else:
        try:
            body = await request.json()
        except Exception:
            body = {}
        image_url = str(body.get("image_url", "")).strip() if isinstance(body, dict) else ""
        if image_url:
            downloaded = await download_images([image_url])
            image_bytes = downloaded[0].data

    if not image_bytes:
        raise HTTPException(
            status_code=400,
            detail="Provide multipart file ('image' or 'file') or JSON {'image_url': '...'}",
        )

    try:
        result = await run_in_threadpool(check_authenticity, image_bytes)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        logger.error("Authenticity check failed: %s", exc)
        raise HTTPException(status_code=400, detail=f"Invalid image or authenticity failure: {exc}") from exc

    _append_timing_log(
        {
            "endpoint": "/ai/authenticity",
            "score": result["score"],
            "verdict": result["verdict"],
            "seconds": result["seconds"],
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
    )

    return AuthenticityResponse(**result)


@app.post("/ai/interpret")
async def interpret_endpoint(payload: InterpretRequest):
    """Interpret a typed seller change request into structured edit instructions."""
    req_text = (payload.request or "").strip()
    if not req_text:
        raise HTTPException(status_code=400, detail="request must not be empty")
    try:
        res = await run_in_threadpool(
            interpret_change_request,
            req_text,
            payload.facts or [],
            payload.mode,
            payload.current_style or DEFAULT_STYLE,
        )
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.error("Interpret failed: %s", exc)
        return JSONResponse(status_code=502, content={"detail": str(exc)})


@app.post("/ai/compare-generic")
async def compare_generic_endpoint(payload: CompareGenericRequest):
    """Generate an unanchored generic AI image and run fidelity + authenticity comparisons."""
    src_url = (payload.source_url or "").strip()
    if not src_url:
        raise HTTPException(status_code=400, detail="source_url is required")

    images = await download_images([src_url])
    try:
        res = await run_in_threadpool(
            compare_with_generic_ai,
            images[0].data,
            payload.facts or [],
            payload.category or "",
            (payload.style or DEFAULT_STYLE).strip().lower(),
        )
        return res
    except (ProviderError, NotImplementedError) as exc:
        msg = getattr(exc, "message", str(exc))
        code = getattr(exc, "status_code", 502)
        return JSONResponse(status_code=429 if code == 429 else 502, content={"detail": msg})


@app.post("/ai/transcribe")
async def transcribe_endpoint(request: Request):
    """Transcribe an uploaded voice clip using local faster-whisper (tiny, CPU)."""
    form = await request.form()
    uploaded = form.get("audio") or form.get("file")
    language = str(form.get("language") or "").strip().lower() or None
    if uploaded is None or not hasattr(uploaded, "read"):
        raise HTTPException(status_code=400, detail="Provide multipart file field 'audio' or 'file'")
    audio_bytes = await uploaded.read()
    filename = getattr(uploaded, "filename", "voice.webm") or "voice.webm"
    try:
        res = await run_in_threadpool(transcribe_audio_bytes, audio_bytes, filename, language)
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.error("Transcription failed: %s", exc)
        return JSONResponse(status_code=502, content={"detail": f"Transcription error: {exc}"})
