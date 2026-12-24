# Testing

| Suite | Run | Covers |
|---|---|---|
| Browser journeys | `cd apps/web && npm run e2e` | What a person sees and does, in the real builds of every edition |
| Web | `cd apps/web && npm test` | Rules that need no browser: finding a quote again, shared lines, error texts |
| Browser edition | `cd apps/web-lite && npm test` | Its storage, extraction and search |
| Plugin | `cd apps/plugin && npm test` | The messages between the Reader and its host |
| API | `cd apps/api && python -m pytest -q` | Storage, byte ranges, limits and the cloud gate |

## Browser journeys

Install the browser once with `npx playwright install chromium`, or set `READER_CHROMIUM` to one you have. The
standalone edition needs `apps/api/.venv` (see [CONTRIBUTING.md](../CONTRIBUTING.md)), or `READER_PYTHON`.

The first run builds the editions. Servers started for a run stop with it. If one is already listening on
the suite's ports (3299, 3399, 3499, 8299), the run uses it, and **you then test that build**, not your last change.

```bash
npm run e2e -- --project=standalone       # one edition
npm run e2e -- -g "long document"         # some journeys
```

- `e2e/support/pdf.ts` and `docx.ts` build documents in memory. Add no binary files and no real documents.
- `e2e/support/reader.ts` is what a person can do. Class names belong there, never in a test.
- `e2e/support/slowFile.ts` is a server that stalls or fails on purpose.
- `e2e/support/host.html`, `pluginHost.mjs` and `plugin.ts` are a host for the plugin. It knows only
  [integration.md](integration.md), never the plugin's code, so it notices when the two differ.

Check where something is, not only that it exists: a saved mark must lie over its words. jsdom has no layout, so
a unit test cannot see a mark in the wrong place or a page that has collapsed.

## Prove that a test can fail

Before you rely on a new test, break the behaviour in a copy and watch the test fail:

```bash
copy=$(mktemp -d) && git archive HEAD | tar -x -C "$copy" && echo "$copy"
```

Never do this in your working folder.
