# @nexdevit/nexpdf-web

> This repository holds the open-source (MIT) bindings and viewer components of **NexPDF**, a commercial PDF SDK.
> The NexPDF engine it calls is proprietary and distributed separately as binaries; viewing works
> without a key, and every other feature needs a NexPDF license key. The engine for each release is
> attached to this repository's [Releases](../../releases). Synced from the NexPDF source tree at
> commit `9ac53e8`.


NexPDF for the browser, in two parts. `@nexdevit/nexpdf-web/engine` is the whole SDK compiled to WebAssembly (`crates/nexpdf-wasm`): it opens, renders, edits, signs and converts documents in the page, with no server, and documents never leave the device. `@nexdevit/nexpdf-web` and its framework components (React / Next.js, Vue / Nuxt, Angular, Svelte / SvelteKit) embed the ready-made NexPDF viewer, which runs in an iframe served by the NexPDF WebViewer server and is driven through `postMessage`.

```ts
import { loadNexPdf } from '@nexdevit/nexpdf-web/engine';

const nex = await loadNexPdf();                      // fetches wasm/nexpdf_bg.wasm next to the module
nex.activateLicense(licenseXml, location.hostname);
const doc = await nex.PdfDocument.fromUrl('/contract.pdf');
img.src = doc.renderUrl(0, { dpi: 110 });             // object URL of a PNG; revoke it when done
```

## Build the WebAssembly module

Both scripts need `wasm-pack` and run from `sdks/web`:

```bash
npm run build:wasm        # -> wasm/nexpdf.js, wasm/nexpdf_bg.wasm (Liberation fonts compiled in)
npm run build:wasm:lite   # -> wasm/nexpdf_lite_bg.wasm (no bundled fonts)
```

The package publishes `src/` and `wasm/`. Serve `nexpdf_bg.wasm` (or the lite file) from your app and pass its URL to `loadNexPdf` when it is not next to the module.

## Engine (WebAssembly)

```ts
import { loadNexPdf } from '@nexdevit/nexpdf-web/engine';

const nex = await loadNexPdf();
const doc = nex.PdfDocument.fromBytes(new Uint8Array(await file.arrayBuffer()));   // PDF, or DOCX / XLSX / PPTX (converted)

console.log(doc.pageCount, doc.pageSize(0), doc.text(0));
const hits = doc.search('invoice');

doc.addAnnotation({ page: 0, kind: 'FreeText', contents: 'Checked', rect: [72, 700, 300, 720] });
doc.fillField('name', 'Ana Silva');
const ocr = doc.ocr({ languages: 'por+eng' });       // built-in OCR engine

const docx = doc.toDocx();
const blob = doc.toBlob();                           // application/pdf, for a download link
doc.close();
```

`loadNexPdf(wasmUrl?)` instantiates the module once and returns the same engine on every later call.

### `NexPdfEngine`

| Member | What it does |
|---|---|
| `PdfDocument` | The document class (below). |
| `activateLicense(keyOrXml, host?)` | Activates a key; `host` defaults to `location.hostname`. Returns 2 (licensed) or 1 (trial). |
| `licenseStatus()` | `{ state, modules, … }`. |
| `verifySignatures(pdfBytes)` | Signature report for a PDF. |
| `version()` | Engine version. |
| `hasBundledFonts()` / `registerStandardFont(bytes)` / `loadStandardFonts(baseUrl)` | Standard fonts, see [Lighter module](#lighter-module). |

### `PdfDocument`

| Area | Methods |
|---|---|
| Open | `fromBytes(bytes, { password })`, `fromFile(blob)`, `fromUrl(url)`, `fromHtml(html)` |
| Pages | `pageCount`, `pageSize(page)`, `pageView(page)` |
| Render | `render(page, { dpi })` (PNG bytes), `renderUrl(page, { dpi })` (object URL) |
| Text | `text(page)`, `markdown()`, `search(query)`, `metadata()` |
| Save | `toBytes()`, `toBlob()` |
| Convert | `toDocx()`, `toXlsx()`, `toPptx()`, `toReflowHtml({ pages, images, full_page, title })` |
| Annotate | `annotations(page)`, `addAnnotation({ page, kind, color, opacity, contents, rect })`, `addImageStamp(…)`, `addMeasurement(page, { kind, points, unit, per_point, label })`, `measurements()`, `setBackground(options, image?)` |
| Forms | `formFields()`, `fillField(name, value)`, `flattenForms()` |
| OCR | `ocr({ languages, dpi, pages, force })` |
| Security | `redact(page, rect, fillWhite?)`, `encrypt(userPassword, ownerPassword)`, `sign(p12, password, options?)` |
| Merge | `merge(other)` (appends the pages of another `PdfDocument`) |
| Lifetime | `close()` |

Rects are PDF user space, `[llx, lly, urx, ury]`. `pageView(page)` returns a `PageView` with the displayed size, `rotation`, `crop` and the PDF-to-display matrix. Use `toView` / `toPdf`, `rectToView` / `rectToPdf` and `deltaToPdf` to map between PDF points and screen pixels on rotated or cropped pages.

`doc.raw` is the underlying `WasmDocument`, with every function of the C SDK and the same JSON options (for example `doc.raw.signPades(signer, reason, location)`).

### Lighter module

`npm run build:wasm:lite` builds `wasm/nexpdf_lite_bg.wasm` without the bundled Liberation fonts, about 4 MB smaller. The script copies only the `.wasm` file, so the JS glue in `wasm/` comes from `npm run build:wasm`.

Load it by URL and register the fonts before opening documents with non-embedded standard fonts (Helvetica, Times, Courier) or converting to PDF/A:

```ts
const nex = await loadNexPdf('/assets/nexpdf_lite_bg.wasm');
if (!nex.hasBundledFonts()) {
  await nex.loadStandardFonts('/fonts/');   // resolves to the number of fonts registered
}
```

`loadStandardFonts(baseUrl)` fetches twelve files from `baseUrl`: `LiberationSans-`, `LiberationSerif-` and `LiberationMono-` with `Regular`, `Bold`, `Italic` and `BoldItalic`, `.ttf` (for example `LiberationSans-BoldItalic.ttf`). It does nothing when the fonts are compiled in. To register one font yourself, call `nex.registerStandardFont(bytes)`. The PostScript name of the TrueType font picks the standard font it replaces.

## Viewer components

The viewer is the NexPDF WebViewer UI in an iframe. Start the server with `NEXPDF_FRAME_ANCESTORS` set to your page's origin so it may be embedded:

```bash
NEXPDF_FRAME_ANCESTORS="https://app.example.com" nexpdf-webviewer
```

Configuration, documents, commands and events go through `postMessage`, so the server needs no CORS setup. `serverUrl` defaults to `http://127.0.0.1:7878`.

### Vanilla JS / TypeScript

```ts
import { createNexPdfViewer } from '@nexdevit/nexpdf-web';

const viewer = createNexPdfViewer({
  container: '#viewer',
  serverUrl: 'http://127.0.0.1:7878',
  document: '/contract.pdf',             // URL, File or Uint8Array
  initialMode: 'annotations',
  theme: 'dark',
  language: 'pt',
});
viewer.on('pageChanged', ({ page, pageCount }) => console.log(page, pageCount));
await viewer.ready();
const pdf = await viewer.getDocument();   // Blob with every change applied
const docx = await viewer.exportAs('docx');
```

`NexPdfViewer` commands: `loadDocument`, `getDocument`, `exportAs` (`docx`, `xlsx`, `pptx`, `html`, `csv`, `json`, `xml`, `rtf`, `md`), `search`, `setConfig`, `updateConfig`, `getConfig`, `setMode`, `setTheme`, `setLanguage`, `goToPage` (1-based), `setAnnotationTool`, `disableElements`, `enableElements`, `setCustomStyle`, `undo`, `redo`, `getState`, `on` / `off`, `destroy`.

Events: `ready`, `documentLoaded`, `documentChanged`, `modeChanged`, `pageChanged`, `themeChanged`, `languageChanged`, `customItemTapped`, `remoteChange`.

`config` is the shared UI configuration (modes, hidden items, custom buttons, tools, theme, accent colour, language). See sdks/ui-config.

### Frameworks

Every component takes the same props as the viewer options (`serverUrl`, `document`, `config`, `initialMode`, `theme`, `language`, `licenseKey`). It reloads the document when `document` changes and applies a new `config` in place.

| Import | Component | Events |
|---|---|---|
| `@nexdevit/nexpdf-web/react` (React, Next.js) | `NexPdfViewerComponent` (default export) | `onReady(viewer)`, `onEvent(type, detail)`, `onCustomItemTapped(id)` |
| `@nexdevit/nexpdf-web/vue` (Vue 3, Nuxt) | `NexPdfViewerVue` (default export) | `@ready`, `@document-loaded`, `@page-changed`, `@custom-item-tapped`, … |
| `@nexdevit/nexpdf-web/angular` | `NexPdfViewerComponent`, standalone, selector `nexpdf-viewer` | `(ready)`, `(viewerEvent)`, `(customItemTapped)` |
| `@nexdevit/nexpdf-web/svelte` (Svelte 4/5, SvelteKit) | default export | `on:ready`, `on:event`, and one event per viewer event (`on:pageChanged`, …) |

```tsx
'use client';
import NexPdfViewer from '@nexdevit/nexpdf-web/react';

export default function Page() {
  return (
    <NexPdfViewer
      serverUrl="http://127.0.0.1:7878"
      document="/contract.pdf"
      config={{ modeConfig: { availableModes: ['viewer', 'annotations'] } }}
      onCustomItemTapped={(id) => console.log('tapped', id)}
    />
  );
}
```

The React component is a client component (`'use client'`). In Nuxt, render the Vue component client-only. The Svelte component also takes `height` (default `100vh`) and `class`, and `getViewer()` returns the underlying `NexPdfViewer`.

## Licensing

The two parts of this package take different keys. See licensing.

- **Engine (WebAssembly):** the key is issued for platform `web` and bound to the page host name. Wildcards such as `*.acme.com` are allowed. Activate it with `nex.activateLicense(keyOrXml, location.hostname)`. It returns 2 (licensed) or 1 (trial). A call that needs a module the license lacks throws. `nex.licenseStatus().modules` lists the unlocked modules.
- **Viewer (`NexPdfViewer` and the components):** the engine behind the viewer is the WebViewer server, so its key is issued for platform `server` and app id `nexpdf-webviewer` (or the server's `NEXPDF_APP_ID`). A `web` key is rejected there. Give it to the server with `NEXPDF_LICENSE` (a key, or the path of the license XML). This is the recommended way, because it keeps the key out of the page. The `licenseKey` option sends the key from the browser instead. It works only when the server has no API key configured: in server mode, `POST /api/license` needs the API key, so set `NEXPDF_LICENSE` there.

Without a license, only the `viewer` module works (open, render, search, text), and rendered pages carry the "NexPDF • Unlicensed" watermark.

## Requirements and limitations

- The engine needs a browser with WebAssembly and ES modules. Call `close()` on a document to free its memory.
- OCR in the browser uses the built-in engine only (`engine: 'builtin'`).
- The viewer components need a running NexPDF WebViewer server, reachable from the page and allowed to be framed by its origin.
- `svelte` (>= 4) is an optional peer dependency, needed only for `@nexdevit/nexpdf-web/svelte`.

## Tests

- `tests/wasm.html` is a browser smoke test of the WebAssembly module. Serve `sdks/web/` over HTTP and open it. Add `?key=<license file URL>` to run the licensed paths and `?pdf=<url>` to use another file (default `sample.pdf`).
- `node sdks/web/tests/ui_e2e.mjs` checks the viewer workflows against a running WebViewer server (`NEXPDF_URL`, default `http://127.0.0.1:7878`).
