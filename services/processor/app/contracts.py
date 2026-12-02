from typing import Literal

from pydantic import BaseModel


ServiceStatus = Literal["ok", "degraded", "unavailable"]


class ServiceHealthResponse(BaseModel):
    """Health check response matching @vectorai/contracts ServiceHealthResponse."""

    status: ServiceStatus
    service: Literal["processor"]
    version: str
    milestone: Literal["mvp-0"]
    timestamp: str
    uptime_seconds: float
    details: dict[str, str | int | float | bool]
