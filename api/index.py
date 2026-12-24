"""Vercel Python Function entrypoint exposing the LokaFin v2.1 FastAPI app."""

from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

os.environ.setdefault("LOKAFIN_DB_PATH", "/tmp/lokafin.db")

from app.api.main import app  # noqa: E402, F401
