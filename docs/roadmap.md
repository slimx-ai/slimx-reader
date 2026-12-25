# Roadmap

## v0.1 (current)

A professional, local-first reader with grounded Q&A:

- Open/upload PDF, DOCX, Markdown, TXT, code.
- Professional PDF viewing: zoom, page nav, search, long-PDF virtualization, local PDF.js worker.
- Highlight, comment, ask, copy — annotations persist across reloads.
- Index with SlimX-RAG; visible indexing status and chunk inspector.
- Ask over one or more documents; grounded answers with page/section citations and a
  "context used" panel.
- Save chunks/answers as evidence/notes; export notes/annotations/citations to Markdown/JSON.
- Ollama/local by default; cloud opt-in and off by default.
- A plugin edition, so that another application can show the Reader ([integration.md](integration.md)).

### Known limitations

- No DB migrations yet: the SQLite schema is created on startup (`create_all`); schema changes
  will need Alembic (or a fresh `data/` dir) once the model evolves.
- Side-panel tabs unmount on switch, so a typed-but-unasked question is lost when you leave the
  Ask tab (keep-mounted panels are planned).
- No authentication — the API must stay bound to localhost (see SECURITY.md); an optional
  auth layer for LAN use is future work.

- [Local OCR](ocr.md) is optional and off by default. It supports small image-only PDFs.
- Word/DOCX files are opened via **extracted text**, not rendered with their native layout and
  styles (headings/tables/images are flattened). Native DOCX rendering is future work.
- Annotations are app-level overlays; writing them back into the PDF is future work.
- Cloud models are optional and disabled by default.
- No multi-user/team mode; no agents, MCP, or web search.

## v0.2

- Broader OCR coverage, including documents with both scanned and searchable pages.
- Real PDF annotation export (write highlights/comments into the PDF).
- Flashcards + summary/study mode.
- Collection-level Q&A (ask across a small local library).

## v0.3

- Native Word/DOCX rendering (preserve layout & styles) instead of text extraction.
- Figure/table understanding.
- VLM question over a selected page region.
- Zotero export/import.
- Obsidian / Markdown vault export.

## v0.4

- Desktop packaging (Tauri or Electron).
- Optional agents for reading plans.
- Multi-document literature-review mode.
