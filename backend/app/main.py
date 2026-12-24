"""Re-export LokaFin v2 FastAPI app from app.api.main for PRD path compatibility."""

from app.api.main import app

__all__ = ["app"]
