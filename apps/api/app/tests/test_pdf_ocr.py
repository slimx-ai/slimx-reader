from __future__ import annotations

import subprocess
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject, NumberObject

from app.core.config import Settings, get_settings
from app.services import documents, pdf_ocr
from app.services.rag.contract import IndexResult
from app.services.rag.errors import RagRequestError
from app.services.rag.fake_rag_adapter import FakeRagAdapter
from app.tests.conftest import drive_indexing_worker, make_pdf

TEXT = "Reference: BX-67428\nDate: 2026-10-14\nAmount: USD 472.65"


def image_only_pdf() -> bytes:
    """Two black and two white pixels, with no text layer or external assets."""
    writer = PdfWriter()
    page = writer.add_blank_page(width=72, height=72)
    image = DecodedStreamObject()
    image.update(
        {
            NameObject("/Type"): NameObject("/XObject"),
            NameObject("/Subtype"): NameObject("/Image"),
            NameObject("/Width"): NumberObject(2),
            NameObject("/Height"): NumberObject(2),
            NameObject("/ColorSpace"): NameObject("/DeviceGray"),
            NameObject("/BitsPerComponent"): NumberObject(8),
        }
    )
    image.set_data(bytes([0, 255, 255, 0]))
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/XObject"): DictionaryObject({NameObject("/Im0"): image})}
    )
    stream = DecodedStreamObject()
    stream.set_data(b"q 72 0 0 72 0 0 cm /Im0 Do Q")
    page[NameObject("/Contents")] = stream
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def upload_pdf(client: TestClient, data: bytes) -> str:
    response = client.post(
        "/api/documents/upload", files={"file": ("fixture.pdf", data, "application/pdf")}
    )
    assert response.status_code == 201, response.text
    assert response.json()["page_count"] == 1
    return str(response.json()["id"])


def unsupported_file(*args: Any, **kwargs: Any) -> IndexResult:
    raise RagRequestError("fixture has no supported native text", status_code=422)


def no_binary_calls(*args: Any, **kwargs: Any) -> str:
    pytest.fail("OCR should not have been called")


def test_ocr_default_off_keeps_scan_available_as_pdf(
    rag_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("READER_ENABLE_OCR", raising=False)
    get_settings.cache_clear()
    monkeypatch.setattr(documents, "recognize_pdf", no_binary_calls)
    monkeypatch.setattr(FakeRagAdapter, "index_file", unsupported_file)
    data = image_only_pdf()
    doc_id = upload_pdf(rag_client, data)
    assert rag_client.get(f"/api/documents/{doc_id}/file").content == data
    assert rag_client.get(f"/api/documents/{doc_id}/content").json()["available"] is False
    drive_indexing_worker()
    job = rag_client.get(f"/api/documents/{doc_id}/indexing-job").json()
    assert (job["status"], job["error_reason"]) == ("failed", "no_extractable_text")


def test_ocr_does_not_replace_native_text(
    rag_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("READER_ENABLE_OCR", "true")
    get_settings.cache_clear()
    monkeypatch.setattr(documents, "recognize_pdf", no_binary_calls)
    file_ingest = Mock(wraps=FakeRagAdapter().index_file)
    monkeypatch.setattr(FakeRagAdapter, "index_file", file_ingest)
    doc_id = upload_pdf(rag_client, make_pdf("Native reference BX-67428"))
    assert (
        "Native reference BX-67428"
        in rag_client.get(f"/api/documents/{doc_id}/content").json()["text"]
    )
    drive_indexing_worker()
    file_ingest.assert_called_once()


@pytest.mark.parametrize("recognized", [TEXT, ""])
def test_ocr_upload_publishes_only_grounded_text(
    rag_client: TestClient, monkeypatch: pytest.MonkeyPatch, recognized: str
) -> None:
    monkeypatch.setenv("READER_ENABLE_OCR", "true")
    get_settings.cache_clear()
    recognizer = Mock(return_value=recognized)
    monkeypatch.setattr(documents, "recognize_pdf", recognizer)
    file_ingest = Mock(side_effect=RagRequestError("fixture rejects file", status_code=422))
    monkeypatch.setattr(FakeRagAdapter, "index_file", file_ingest)
    data = image_only_pdf()
    doc_id = upload_pdf(rag_client, data)
    assert recognizer.call_args.args[:2] == (data, 1)
    assert rag_client.get(f"/api/documents/{doc_id}/file").content == data
    content = rag_client.get(f"/api/documents/{doc_id}/content").json()
    assert content["available"] is bool(recognized)
    assert content["text"] == recognized
    drive_indexing_worker()
    job = rag_client.get(f"/api/documents/{doc_id}/indexing-job").json()
    if not recognized:
        file_ingest.assert_called_once()
        assert (job["status"], job["error_reason"]) == ("failed", "no_extractable_text")
        return
    file_ingest.assert_not_called()
    assert job["status"] == "ready"
    assert job["chunk_count"] == 1
    chunks = rag_client.get(f"/api/documents/{doc_id}/chunks").json()["chunks"]
    assert TEXT in chunks[0]["text"]
    response = rag_client.post(
        "/api/rag/retrieve", json={"question": "BX-67428", "document_ids": [doc_id]}
    )
    assert response.status_code == 200, response.text
    assert TEXT in response.json()["chunks"][0]["text"]


def test_ocr_does_not_mark_empty_adapter_result_ready(
    rag_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("READER_ENABLE_OCR", "true")
    get_settings.cache_clear()
    monkeypatch.setattr(documents, "recognize_pdf", Mock(return_value=TEXT))
    monkeypatch.setattr(FakeRagAdapter, "index_file", no_binary_calls)
    monkeypatch.setattr(
        FakeRagAdapter, "index_document", Mock(return_value=IndexResult(document_id="fixture"))
    )
    doc_id = upload_pdf(rag_client, image_only_pdf())
    drive_indexing_worker()
    job = rag_client.get(f"/api/documents/{doc_id}/indexing-job").json()
    assert (job["status"], job["error_reason"]) == ("failed", "no_indexed_ocr_text")
    assert rag_client.get(f"/api/documents/{doc_id}/content").json()["text"] == TEXT


def test_ocr_bounds_skip_unavailable_tools_and_over_cap(monkeypatch: pytest.MonkeyPatch) -> None:
    finder = Mock(return_value=None)
    monkeypatch.setattr(pdf_ocr, "_find_cli", finder)
    settings = Settings.model_construct()
    assert pdf_ocr.recognize_pdf(b"fixture", pdf_ocr.OCR_MAX_PAGES + 1, settings) == ""
    finder.assert_not_called()
    assert pdf_ocr.recognize_pdf(b"fixture", 1, settings) == ""
    assert finder.call_count == 2


@pytest.mark.parametrize("mode", ["ok", "no_image", "timeout"])
def test_local_ocr_uses_one_budget_and_cleans_temp_files(
    monkeypatch: pytest.MonkeyPatch, mode: str
) -> None:
    deltas: list[float] = []
    scratch: list[Path] = []
    monkeypatch.setattr(pdf_ocr, "_find_cli", lambda _override, name: name)
    clock = iter([10.0, 11.0, 13.0])
    monkeypatch.setattr(pdf_ocr, "time", SimpleNamespace(monotonic=lambda: next(clock)))

    def run(
        command: list[str], *, timeout: float, **kwargs: Any
    ) -> subprocess.CompletedProcess[bytes]:
        deltas.append(timeout)
        if command[0] == "pdftoppm":
            assert "-scale-to" in command and str(pdf_ocr.OCR_RASTER_EDGE) in command
            stem = Path(command[-1])
            scratch.append(stem.parent)
            if mode != "no_image":
                stem.with_suffix(".png").write_bytes(b"synthetic placeholder")
            return subprocess.CompletedProcess(command, 0, None)
        assert command[0] == "tesseract"
        assert Path(command[1]).is_file()
        if mode == "timeout":
            raise subprocess.TimeoutExpired(command, timeout)
        return subprocess.CompletedProcess(command, 0, TEXT.encode("utf-8"))

    monkeypatch.setattr(pdf_ocr.subprocess, "run", run)
    result = pdf_ocr.recognize_pdf(image_only_pdf(), 1, Settings.model_construct())
    assert result == (TEXT if mode == "ok" else "")
    assert deltas == ([19.0] if mode == "no_image" else [19.0, 17.0])
    assert len(scratch) == 1 and not scratch[0].exists()
