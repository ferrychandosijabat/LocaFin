"""Batch 3 tests for LokaFin v2.1: Mode Review, Quick-Entry sheet, mobile staging cards, Quarantine & modern modules."""

from __future__ import annotations

from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"


def test_built_bundle_contains_batch3_mobile_ux_and_modern_modules() -> None:
    js_files = list((FRONTEND_DIST / "assets").glob("*.js"))
    assert js_files, "Compiled JS bundle missing in frontend/dist/assets"
    bundle = "\n".join(p.read_text(encoding="utf-8") for p in js_files)

    expected_markers = (
        "lokafin_review_mode",
        "Mode Review",
        "Quick-Entry 1 Tangan",
        "15rb",
        "25rb",
        "50rb",
        "100rb",
        "Safe-to-Spend",
        "Impulse Quarantine (24h Cool-Off)",
        "Subscription & Admin Leakage Radar",
        "Patungan / Split Quick Note",
        "Streak Catat:",
        "RECEIVABLE (Debts)",
    )
    for marker in expected_markers:
        assert marker in bundle, f"Expected Batch 3 marker missing from JS bundle: {marker}"
