"""Bounded, opt-in OCR for PDFs with no native text."""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from app.core.config import Settings

OCR_TEXT_SOURCE = "ocr"
OCR_NO_TEXT = "ocr_no_text"
OCR_MAX_PAGES = 10
OCR_RASTER_EDGE = 1800
OCR_TIMEOUT_SECONDS = 20.0

_logger = logging.getLogger(__name__)
_ocr_slot = threading.BoundedSemaphore()


def _find_cli(override: Path | None, name: str) -> str | None:
    if os.name == "nt":
        name += ".exe"
    if override is None:
        return shutil.which(name)
    if override.is_absolute() and override.is_file():
        if os.name != "nt" or override.suffix.lower() == ".exe":
            return str(override)
    return None


def _run(command: list[str], deadline: float, *, capture: bool = False) -> bytes:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise subprocess.TimeoutExpired(command, OCR_TIMEOUT_SECONDS)
    result = subprocess.run(
        command,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=True,
        timeout=remaining,
        env={**os.environ, "OMP_THREAD_LIMIT": "1"},
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    return result.stdout or b""


def recognize_pdf(data: bytes, page_count: int, settings: Settings) -> str:
    """Return OCR text or empty text on failure. Call outside the event loop."""
    if not 1 <= page_count <= OCR_MAX_PAGES:
        return ""

    renderer = _find_cli(settings.ocr_pdftoppm_path, "pdftoppm")
    recognizer = _find_cli(settings.ocr_tesseract_path, "tesseract")
    if renderer is None or recognizer is None:
        return ""

    deadline = time.monotonic() + OCR_TIMEOUT_SECONDS
    if not _ocr_slot.acquire(timeout=OCR_TIMEOUT_SECONDS):
        return ""
    try:
        with tempfile.TemporaryDirectory(prefix="reader-ocr-") as directory:
            root = Path(directory)
            source = root / "input.pdf"
            source.write_bytes(data)
            pages = []
            for page in range(1, page_count + 1):
                output = root / f"page-{page}"
                _run(
                    [
                        renderer,
                        "-f",
                        str(page),
                        "-l",
                        str(page),
                        "-scale-to",
                        str(OCR_RASTER_EDGE),
                        "-singlefile",
                        "-gray",
                        "-png",
                        str(source),
                        str(output),
                    ],
                    deadline,
                )
                image = output.with_suffix(".png")
                if not image.is_file():
                    return ""
                command = [recognizer, str(image), "stdout", "-l", "eng", "--psm", "6"]
                if settings.ocr_tessdata_dir is not None:
                    command.extend(["--tessdata-dir", str(settings.ocr_tessdata_dir)])
                text = _run(command, deadline, capture=True).decode("utf-8", errors="replace")
                pages.append(text.strip())
                image.unlink()
            return "\n\n".join(pages).strip()
    except (OSError, subprocess.SubprocessError) as exc:
        _logger.info("Local PDF OCR did not complete (%s).", type(exc).__name__)
        return ""
    finally:
        _ocr_slot.release()
