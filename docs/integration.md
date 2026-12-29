# Showing the Reader inside another application

The Reader can run as a plugin: a folder of static files that a host application shows in a locked frame.
The Reader draws a document and reports what a person does. The host keeps the files, access, saved marks,
comments, questions and settings, and decides what happens.

`apps/plugin/src/protocol.ts` holds the same messages as types. `apps/web/e2e/support/host.html` and
`pluginHost.mjs` are a complete small host to copy from. The browser tests drive the plugin with it.

## 1. Serve the files

Build with `cd apps/plugin && npm ci && npm run build`. The result is `apps/plugin/dist/`, with a manifest:

```json
{ "id": "slimx.reader", "apiVersion": 1, "version": "0.2.0", "entry": "index.html" }
```

Keep one read-only folder for each version. Serve only `.html`, `.js`, `.css` and `.woff2` files from it, each
with these headers:

```text
Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'self' 'wasm-unsafe-eval';
  worker-src blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:;
  base-uri 'none'; form-action 'none'; frame-ancestors <your own address>
Access-Control-Allow-Origin: *
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```

`worker-src blob:` lets PDF work run beside the page. `'wasm-unsafe-eval'` is for JPEG 2000 images, which
pdf.js decodes with WebAssembly. There is no `connect-src`, so the frame cannot reach any network address.

## 2. Open the frame

```html
<iframe title="Document" sandbox="allow-scripts" referrerpolicy="no-referrer" src="…/index.html"></iframe>
```

Do not add `allow-same-origin`: without it the frame cannot read your cookies, storage or page. After the
first `load`, hand it one end of a `MessageChannel`:

```js
frame.contentWindow.postMessage({ type: 'slimx.reader.connect', apiVersion: 1, sessionId }, '*', [port]);
```

Every later message goes over that port as `{ apiVersion: 1, sessionId, type, payload }`. A second `load`
means that the frame shows another page. Close the session then.

- Every payload except `ready` and `result` carries `documentKey`: 8 to 64 characters of `A–Z a–z 0–9 _ -`.
  Make a random one for each document you open. It must not be your own document ID. Both sides drop a message
  with another key, so nothing of an earlier document can reach the present one.
- Unknown types and fields are ignored. A message with a wrong field is dropped whole, except for a wrong mark in
  a list. The Reader notes it once for each type in the frame's console.
- Send in this order after `ready`: `document`, `marks`, `viewport` if your page scrolls, then `focus` if
  you want to open at a place.
- A box is `{ left, top, width, height }` in CSS pixels, measured from the frame's top left corner.

## 3. What the host sends

| Type | Payload, besides `documentKey` |
|---|---|
| `document` | `{ title, kind, bytes?, text?, scroll, bar, preferences, images, theme? }` |
| `marks` | `{ revision, items }`: all saved marks, every time |
| `viewport` | `{ top, height }`: the part of the frame a person can see, without what your own bar covers |
| `focus` | `{ token, mark?: { kind, id }, page? }`: bring this into view |
| `control` | `{ id, value?, zoomId? }`: a person used one of the controls you drew |
| `selection.clear` | `{}`: forget the selection, for example after you saved it |
| `result` | `{ requestId, ok: true, data }` or `{ requestId, ok: false, message, code?, status? }` |

| Field of `document` | Values |
|---|---|
| `kind` | `pdf` with `bytes: { length, version? }`, or `markdown`, `text`, `html` or `csv` with `text` |
| `scroll` | `reader`: the frame scrolls. `host`: your page scrolls, and the frame is as tall as the document |
| `bar` | `reader`: the frame draws its toolbar. `host`: you draw it from `view.controls` |
| `preferences` | `{ sidebarOpen? }`. Closed if absent |
| `images` | `ask`: an image from another address waits behind a button. `load`: it is shown at once |
| `theme` | `{ scheme: 'light' \| 'dark', colors }`. Without it the Reader follows the system |

`theme.colors` may set `text`, `muted`, `surface`, `surface-soft`, `surface-hover`, `line`, `line-strong`,
`accent`, `accent-strong`, `accent-soft`, `danger` and `info`, as `#rgb`, `rgb()` or `hsl()`.

Send `document` again with the same key to change its title, preferences, images or theme in place. Use a new
key for another document and for every new version of a text. A PDF may keep its key: if `bytes.length` or
`bytes.version` differs, it is opened again. Use the ETag as `version`, or the Reader cannot know that a file of
the same length has changed.

The Reader draws only these five kinds. For another one, such as a Word file or source code, send its text.
`text` keeps every space and line break. HTML and Markdown lose their styles, scripts, forms, inline SVG and
everything that could load an address by itself.

A **mark** is
`{ id, kind, quote, start?, end?, pdf?: { pageStart, pageEnd, rects }, color?, tooltip? }`:

- `id` is your own name for the mark, without spaces. A mark with a wrong field is left out and the others are
  drawn. The frame's console says so once.
- `kind` is `highlight`, `comment`, `question` or `task`. `color` is `yellow`, `green`, `blue`, `pink` or
  `orange`.
- `start` and `end` count characters of the drawn text. They are trusted while they still cover `quote`.
- A rectangle is `{ page, x, y, width, height }`. Pages start at 1. The rest is a share of the page, from 0
  to 1, so a mark stays in place at every zoom.
- A mark without a usable place is drawn only if its quote occurs exactly once. Otherwise the Reader lists it
  as "Location ambiguous" and draws nothing. Send a citation only while it still fits the document.

## 4. What the Reader sends

| Type | Payload, besides `documentKey` |
|---|---|
| `ready` | `{ version }`: it is listening |
| `view` | `{ state: 'loading' \| 'ready' \| 'error', page?, pages?, controls, error?, worker? }` |
| `layout` | `{ width, height, direction, pane, blocks, marks, revision }`: where pages and marks are now |
| `selection` | `{ quote, start, end, page?, rects?, box }`, or `{ empty: true, reason?: 'pages' }` |
| `activate` | `{ marks: [{ kind, id }], box }`: a person clicked saved marks |
| `reveal` | `{ top, height, block: 'start' \| 'center' \| 'nearest', smooth, zoomId?, navigation? }`: please scroll your page |
| `focused` | `{ token, outcome: 'shown' \| 'ambiguous' \| 'unavailable' \| 'no-page', page?, pages? }` |
| `press`, `key` | A press in the frame, and Escape when the Reader had no use for it |
| `request` | `{ requestId, action, args }`: something only the host can do |

- **`selection`** comes when a person lets go of the mouse or changes the selection with the keyboard. Save
  `quote`, `start`, `end` and `rects` as they are and send them back in `marks`. `reason: 'pages'` means that
  the selection ran over two PDF pages, which cannot be saved.
- **`layout`** comes after every change of what is drawn. With it you can place your own cards beside a mark.
  `pane` is the part that shows pages, and `revision` is that of the marks that were drawn.
- **`focused`** answers a `focus` once the place is really visible. `no-page` means that the document has
  fewer pages now. A newer `focus` replaces an older one, which then gets no answer. While a PDF cannot be
  opened, the answer waits until **Retry** has worked.
- **`view.worker: false`** means that the browser refused the background worker, so the page stutters while a
  PDF is drawn. Check `worker-src blob:` in your policy. The field is absent when all is well.
- **`view.error`** with the state `ready` means that a part of the open PDF could not be read. The frame shows
  the reason and **Retry** by itself.

If your page scrolls (`scroll: 'host'`), give the frame exactly the height from `layout` and at least its
width, which is `0` for texts because they fit any width. Send `viewport` after every scroll and resize, and
after `layout`. A `layout` comes before the `reveal` that needs it, so give the frame its new size at once. The
space bar also comes as a `reveal`, one screen further.

For host-scrolled PDFs a host may number `zoom-in`, `zoom-out` and `zoom-reset` controls with an
increasing positive safe integer `zoomId`. Only the corresponding zoom restoration echoes that ID.
Its preceding `layout.zoom` carries `{ zoomId, sheets }` once. In page order, each sheet gives
`[oldTop, oldHeight, newTop, newHeight]` in frame pixels, including pages without a drawn block.
If the person moved before the layout arrived, measure the visible place before resizing and
carry it to the new sheet. A move after layout is already in the new coordinates.
An unchanged scale produces no restoration. A page jump, search hit or space-bar turn instead sets
`navigation: true`, even if the destination already fits. Keep the latest user navigation when an
older zoom restoration arrives. A layout or a change in measured page size alone is not navigation.
Apply untagged reveals as before. Either side can omit these fields in version 1.

If you draw the bar (`bar: 'host'`), draw every entry of `view.controls`:
`{ id, kind: 'button' | 'toggle' | 'text' | 'find', label, text?, title?, pressed?, disabled?, value?, status? }`.
Send `control` with its `id` when it is used. For `find`, send the words as `value`. The same words again go to
the next match, `find-previous` with the same words goes back, and an empty value closes the search. Its
`status` is for example `1 / 11`, `Finding…` or `No matches`.

### Requests

Answer every request with exactly one `result`. The Reader has no time limit of its own, and a browser does
not tell it when you close the port, so a missing answer leaves a person waiting. Each `requestId` is unique,
and only the first answer to it counts.

| Action | `args` | `data` |
|---|---|---|
| `bytes.read` | `{ start, end }`, at most 1 MiB, `end` not included | `{ bytes }`: an `ArrayBuffer` of exactly that length, transferred |
| `preferences.write` | `{ sidebarOpen }` | `{}` |
| `link.open` | `{ href }` as written in the document | `{}` |
| `image.read` | `{ src }` as written in the document | `{ bytes, type }`, with an `image/*` type |

For a failed `bytes.read`, send the HTTP `status`. The Reader tries again once by itself after a lost
connection, a timeout or a server error, then shows the reason with **Retry**. It shows 401, 403, 404 and 410
at once. If the file changed since you opened it, answer with `code: 'changed'`. An answer of the wrong length
counts as changed, too.

## 5. What the host must guarantee

- **Check every request.** The frame shows documents from other people. Compare `documentKey` with the
  document you opened, check that this person may still read it, and check the range.
- **Treat an address as text from the document.** Open a link only after your own checks. Load an image only
  if `src` stands in the document.
- **A selection is not a decision.** Save, ask or start something only when the person does so in your own
  page.
- **Say it when the plugin is missing.** Show a reason and a way to try again. Do not fall back to another
  viewer without saying so.
