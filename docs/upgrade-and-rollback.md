# Installing, upgrading and rolling back the plugin

The plugin stores nothing and has no database, so changing its version never changes a document, a mark or a
comment. This page is for a host that shows the Reader as described in
[integration.md](integration.md).

## Install a version

1. Build it from a clean checkout of the version you want:

   ```bash
   cd apps/plugin && npm ci && npm run build && npm test
   ```

2. Copy `apps/plugin/dist/` into a new folder named after the version in its `manifest.json`. Never change a
   folder that is in use.
3. Note the checksums, so that you can prove later which build is running:

   ```bash
   cd <folder> && find . -type f | sort | xargs sha256sum | sha256sum
   ```

4. Point the host at the new folder and open one PDF and one text document that already have marks.

## Check after a change

- The pages appear, and the marks lie over their words.
- A new highlight is still there after a reload.
- Find reaches a page near the end of a long PDF.
- The browser's console shows no blocked worker. Without `worker-src blob:` a PDF still opens, but the page
  stutters while it works.

## Go back

Point the host at the previous folder. Nothing has to be converted: marks belong to the host, and both
versions read them in the same form. Keep the faulty folder until you know what was wrong.

A host and a plugin work together while their `apiVersion` is the same. A plugin ignores fields it does not
know, so the host may be newer. If `apiVersion` differs, the host must refuse the plugin and say why.
