# Security Policy

SlimX Reader is a local-first application. It is designed to keep your documents and reading
on your own machine.

## Reporting a vulnerability

Please report security issues **privately**. Do not open a public GitHub issue for a
vulnerability.

- Email: **security@slimx.ai**
- Or use GitHub's private "Report a vulnerability" advisory flow on this repository.

We aim to acknowledge reports within a few business days.

## Scope & design notes

- **No authentication — keep the ports local.** The API is a single-user local service with no
  login: anyone who can reach it can list, read, upload, and delete every document, and change
  settings (including enabling cloud providers). `docker-compose.yml` therefore publishes ports
  on `127.0.0.1` by default, and `./scripts/dev.sh` runs the API on localhost. If you set
  `READER_BIND=0.0.0.0` (or otherwise expose the ports), you are offering an unauthenticated
  document store to your network — only do that behind a reverse proxy that adds authentication,
  or on a network where you trust every device.
- **No telemetry.** The app makes no analytics or phone-home calls.
- **Cloud is opt-in.** With `READER_ALLOW_CLOUD_PROVIDERS=false` (the default), the API blocks
  any request that would send a prompt, document chunk, or evidence to a non-local endpoint,
  before that data leaves the machine.
- **Secret redaction.** Authorization headers, API keys, and tokens are redacted from logs,
  persisted error records, and any response returned to the frontend.
- **Documents are untrusted.** Scripts, event handlers and frames in a Markdown or HTML document are
  removed before it is drawn. An image from another address waits behind a button.
- **The plugin runs in a locked frame.** An application that shows the Reader as a plugin puts it in a
  sandboxed frame with an origin of its own and a content policy without network access. The frame cannot
  read the application's cookies, storage or page, holds no credentials and stores nothing. Every file,
  image and link goes through the application, which must check each request itself. See
  [docs/integration.md](docs/integration.md).
- **Local network trust.** SlimX-RAG, Ollama, and any OpenAI-compatible server are treated as
  local/internal services. Point them only at endpoints you control.

If you enable cloud providers, you are responsible for the keys you configure and for the data
you choose to send to those providers.
