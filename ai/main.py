import logging
import os
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import AliasChoices, BaseModel, Field

from extractor import download_images, extract_facts_from_inputs
from providers.base import ProviderError

# Load environment variables from ai/.env without logging or printing secrets
load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env")

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Catalog Genius AI Service", version="0.3.0")


class ExtractFactsRequest(BaseModel):
    image_urls: List[str] = Field(
        default_factory=list,
        validation_alias=AliasChoices("image_urls", "imageUrls"),
    )
    description: Optional[str] = ""


class AlternativeItem(BaseModel):
    value: Any
    source: Literal["seller_text", "ocr", "vision"]


class FactItem(BaseModel):
    key: str
    value: Any = ""
    source: Literal["seller_text", "ocr", "vision"]
    status: Literal["ok", "conflicted", "missing"]
    alternatives: List[AlternativeItem] = Field(default_factory=list)


class ExtractFactsResponse(BaseModel):
    facts: List[FactItem] = Field(default_factory=list)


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

    images = await download_images(urls)

    try:
        facts: List[Dict[str, Any]] = await run_in_threadpool(
            extract_facts_from_inputs,
            images,
            description,
        )
    except ValueError as exc:
        logger.error("Provider configuration error: %s", exc)
        return JSONResponse(status_code=500, content={"detail": str(exc)})
    except ProviderError as exc:
        logger.error("Provider extraction error (status=%s): %s", exc.status_code, exc.message)
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})

    return ExtractFactsResponse(facts=facts)
