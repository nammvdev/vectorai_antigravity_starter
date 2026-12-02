from datetime import datetime, timezone
import platform
import time

from fastapi import FastAPI

from app.contracts import ServiceHealthResponse

APP_VERSION = "0.1.0"
_START_TIME = time.monotonic()


def create_app() -> FastAPI:
    """Create the FastAPI application for MVP 0 Foundation."""
    application = FastAPI(
        title="VectorAI Processor",
        version=APP_VERSION,
        description="Python FastAPI processing service for VectorAI (MVP 0 Foundation)",
    )

    @application.get("/health", response_model=ServiceHealthResponse)
    def get_health() -> ServiceHealthResponse:
        uptime = round(time.monotonic() - _START_TIME, 2)
        return ServiceHealthResponse(
            status="ok",
            service="processor",
            version=APP_VERSION,
            milestone="mvp-0",
            timestamp=datetime.now(timezone.utc).isoformat(),
            uptime_seconds=uptime,
            details={
                "python_version": platform.python_version(),
                "ai_models": False,
                "geometry_engine": False,
                "dwg_adapter": False,
            },
        )

    return application


app = create_app()
