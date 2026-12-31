"""OUR INTEL — AI intelligence service.

Foundation scope (Prompt 01): service skeleton with health/readiness
endpoints and a versioned router stub. Model-backed capabilities
(classification, duplicate detection, summarization, assistant) arrive in
Prompt 18 and must always operate on retrieved platform data — never
invent events or verdicts.
"""
from fastapi import APIRouter, FastAPI

from .config import settings

SERVICE_NAME = "our-intel-ai-engine"
SERVICE_VERSION = "0.1.0"

app = FastAPI(
    title="Our Intel AI Engine",
    version=SERVICE_VERSION,
    docs_url="/docs" if settings.app_env != "production" else None,
)

v1 = APIRouter(prefix="/v1")


@v1.get("/capabilities")
def capabilities() -> dict:
    """Declared capabilities so the API can negotiate features."""
    return {
        "service": SERVICE_NAME,
        "version": SERVICE_VERSION,
        "capabilities": [],
        "note": "No model capabilities registered yet (foundation scaffold).",
    }


app.include_router(v1)


@app.get("/health")
def health() -> dict:
    return {
        "status": "ok",
        "service": SERVICE_NAME,
        "version": SERVICE_VERSION,
        "environment": settings.app_env,
    }


@app.get("/ready")
def ready() -> dict:
    return {"status": "ready"}
