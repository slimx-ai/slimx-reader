# Local OCR for scanned PDFs

SlimX Reader can recover text from newly uploaded image-only PDFs. OCR runs on the API host and
is off by default. A PDF with selectable text keeps its native text. A PDF with both scanned and
searchable pages does not use the OCR fallback.

To enable it, make Poppler's `pdftoppm` and Tesseract with English language data available on the
API host, then set `READER_ENABLE_OCR=true` and restart the API. The two executables can be on the
API process's PATH or set explicitly with `READER_OCR_PDFTOPPM_PATH` and
`READER_OCR_TESSERACT_PATH` (absolute paths). Use `READER_OCR_TESSDATA_DIR` if Tesseract cannot
find its English data. The standard API container does not include these optional tools.

The fallback handles up to 10 pages, renders pages no larger than 1800 pixels on either edge,
and has a shared 20-second budget for rendering and recognition. If OCR fails or produces no
text, you can still open and annotate the original PDF.

Open **Text** to see the recovered content. OCR doesn't change the original PDF or add a
searchable text layer to the PDF canvas. When RAG is enabled, indexing uses the recovered text.
The OCR index does not retain the original PDF's page and section structure.
