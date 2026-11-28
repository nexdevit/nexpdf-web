/**
 * @nexdevit/nexpdf-web/engine — the NexPDF SDK running entirely in the browser (WebAssembly): no server,
 * documents never leave the device.
 *
 *   import { loadNexPdf } from '@nexdevit/nexpdf-web/engine';
 *   const nex = await loadNexPdf();                 // fetches nexpdf_bg.wasm next to this module
 *   nex.activateLicense(KEY, location.hostname);
 *   const doc = nex.PdfDocument.fromBytes(new Uint8Array(await file.arrayBuffer()));
 *   const png = doc.render(0, { dpi: 110 });
 *
 * `doc.raw` exposes every function of the C SDK with the same JSON options.
 *
 * Lighter module: `npm run build:wasm:lite` builds `nexpdf_lite_bg.wasm` without the bundled
 * Liberation fonts (about 4 MB less). Load it with `loadNexPdf(urlOfLiteWasm)` and, before
 * opening documents that use non-embedded standard fonts or converting to PDF/A, register
 * fonts: `await nex.loadStandardFonts('/fonts/')` fetches the twelve Liberation files from there.
 */
import init, * as wasm from '../wasm/nexpdf.js';

type Rect = [number, number, number, number];
const json = <T = any>(s: string | undefined | null): T => (s ? JSON.parse(s) : (null as T));
const str = (o: unknown): string | undefined => (o == null ? undefined : typeof o === 'string' ? o : JSON.stringify(o));

/**
 * How a page is displayed (crop box clipped to the media box, /Rotate, /UserUnit) and the
 * transform between PDF user space and the displayed page: origin at the top-left of the page as
 * shown, y down, `scale` pixels per point. Rects in PDF space are `[llx, lly, urx, ury]`.
 */
export class PageView {
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly userUnit: number;
  readonly crop: Rect;
  /** PDF user space to display points: x' = a·x + c·y + e, y' = b·x + d·y + f. */
  readonly toDisplay: [number, number, number, number, number, number];

  constructor(j: { width: number; height: number; rotation?: number; user_unit?: number; crop?: number[]; to_display?: number[] }) {
    this.width = j.width;
    this.height = j.height;
    this.rotation = j.rotation ?? 0;
    this.userUnit = j.user_unit ?? 1;
    this.crop = (j.crop ?? [0, 0, j.width, j.height]) as Rect;
    this.toDisplay = (j.to_display ?? [1, 0, 0, -1, 0, j.height]) as PageView['toDisplay'];
  }

  private get det(): number { const m = this.toDisplay; return m[0] * m[3] - m[1] * m[2]; }
  /** PDF point to display pixels. */
  toView(x: number, y: number, scale = 1): [number, number] {
    const m = this.toDisplay;
    return [(m[0] * x + m[2] * y + m[4]) * scale, (m[1] * x + m[3] * y + m[5]) * scale];
  }
  /** Display pixels (e.g. a tap) to a PDF point. */
  toPdf(vx: number, vy: number, scale = 1): [number, number] {
    const m = this.toDisplay, x = vx / scale - m[4], y = vy / scale - m[5];
    return [(m[3] * x - m[2] * y) / this.det, (m[0] * y - m[1] * x) / this.det];
  }
  /** A displacement on screen (pixels) as a displacement in PDF space. */
  deltaToPdf(dx: number, dy: number, scale = 1): [number, number] {
    const m = this.toDisplay, k = this.det * scale;
    return [(m[3] * dx - m[2] * dy) / k, (m[0] * dy - m[1] * dx) / k];
  }
  /** PDF rect to `{ left, top, width, height }` in display pixels. */
  rectToView([llx, lly, urx, ury]: Rect, scale = 1) {
    const [ax, ay] = this.toView(llx, lly, scale), [bx, by] = this.toView(urx, ury, scale);
    return { left: Math.min(ax, bx), top: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
  }
  /** Display rect (any two corners, pixels) to a PDF rect. */
  rectToPdf(x1: number, y1: number, x2: number, y2: number, scale = 1): Rect {
    const [ax, ay] = this.toPdf(x1, y1, scale), [bx, by] = this.toPdf(x2, y2, scale);
    return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
  }
}

export class PdfDocument {
  constructor(readonly raw: wasm.WasmDocument) {}

  /** A PDF, or a Word / Excel / PowerPoint file (converted). */
  static fromBytes(bytes: Uint8Array, options: { password?: string } = {}): PdfDocument {
    return new PdfDocument(wasm.WasmDocument.open(bytes, options.password));
  }
  static async fromFile(file: Blob, options: { password?: string } = {}): Promise<PdfDocument> {
    return PdfDocument.fromBytes(new Uint8Array(await file.arrayBuffer()), options);
  }
  static async fromUrl(url: string, options: { password?: string } = {}): Promise<PdfDocument> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return PdfDocument.fromBytes(new Uint8Array(await res.arrayBuffer()), options);
  }
  static fromHtml(html: string): PdfDocument { return new PdfDocument(wasm.WasmDocument.fromHtml(html)); }

  get pageCount(): number { return this.raw.pageCount(); }
  /** Displayed page size in points: the crop box (clipped to the media box), after /Rotate and /UserUnit. */
  pageSize(page: number) { return { width: this.raw.pageWidth(page), height: this.raw.pageHeight(page) }; }
  /** How a page is displayed, and the transform between PDF and display coordinates (see PageView). */
  pageView(page: number): PageView {
    // Older WASM builds lack pageViewJson: fall back to an unrotated page at the origin.
    const raw = this.raw as wasm.WasmDocument & { pageViewJson?(page: number): string };
    const j = raw.pageViewJson ? json(raw.pageViewJson(page)) : null;
    return new PageView(j ?? this.pageSize(page));
  }
  text(page: number): string { return this.raw.extractPageText(page); }
  markdown(): string { return this.raw.extractMarkdown(); }
  search(query: string) { return json(this.raw.searchJson(query)); }
  metadata() { return json(this.raw.metadataJson()); }

  toBytes(): Uint8Array { return this.raw.saveBytes(); }
  /** The document as a Blob, e.g. for `URL.createObjectURL` or a download link. */
  toBlob(): Blob { return new Blob([this.raw.saveBytes() as BlobPart], { type: 'application/pdf' }); }
  /** PNG bytes of a page. */
  render(page: number, options: { dpi?: number } = {}): Uint8Array { return this.raw.renderPagePng(page, options.dpi ?? 110); }
  /** A page as an object URL (revoke it when done). */
  renderUrl(page: number, options: { dpi?: number } = {}): string {
    return URL.createObjectURL(new Blob([this.render(page, options) as BlobPart], { type: 'image/png' }));
  }

  toDocx(): Uint8Array { return this.raw.toDocx(); }
  toXlsx(): Uint8Array { return this.raw.toXlsx(); }
  toPptx(): Uint8Array { return this.raw.toPptx(); }
  toReflowHtml(options?: { pages?: number[]; images?: boolean; full_page?: boolean; title?: string }): string {
    return this.raw.toReflowHtml(str(options));
  }

  annotations(page: number) { return json(this.raw.annotationsJson(page)); }
  addAnnotation(a: { page?: number; kind: string; color?: string; opacity?: number; contents?: string; rect: Rect }): number {
    const [llx, lly, urx, ury] = a.rect;
    return this.raw.addAnnotation(a.page ?? 0, a.kind, a.color ?? '#E5484D', a.opacity ?? 1, a.contents ?? '', llx, lly, urx, ury);
  }
  addImageStamp(s: { page?: number; rect: Rect; rgba: Uint8Array; width: number; height: number; opacity?: number }): number {
    const [llx, lly, urx, ury] = s.rect;
    return this.raw.addImageStamp(s.page ?? 0, llx, lly, urx, ury, s.rgba, s.width, s.height, s.opacity ?? 1);
  }
  addMeasurement(page: number, m: { kind: 'distance' | 'perimeter' | 'area'; points: Array<[number, number]>; unit?: string; per_point?: number; label?: string }) {
    return json(this.raw.addMeasurement(page, str(m)));
  }
  measurements() { return json(this.raw.measurementsJson()); }
  setBackground(options: { color?: string | null; fit?: string; scale?: number; opacity?: number; pages?: number[] } = {}, image?: { rgb: Uint8Array; width: number; height: number }): number {
    return image
      ? this.raw.setPageBackground(str(options), image.rgb, image.width, image.height)
      : this.raw.setPageBackground(str(options), new Uint8Array(0), 0, 0);
  }

  formFields() { return json(this.raw.formFieldsJson()); }
  fillField(name: string, value: string | number | boolean): number { return this.raw.fillFormField(name, String(value)); }
  flattenForms(): number { return this.raw.flattenForms(); }

  ocr(options?: { engine?: 'builtin'; languages?: string; dpi?: number; pages?: number[]; force?: boolean }) {
    return json(this.raw.ocr(str({ engine: 'builtin', ...options })));
  }
  redact(page: number, [llx, lly, urx, ury]: Rect, fillWhite = false): number {
    return this.raw.applyRedaction(page, llx, lly, urx, ury, fillWhite ? 1 : 0);
  }
  encrypt(userPassword: string, ownerPassword: string): number { return this.raw.encryptAes256(userPassword, ownerPassword); }
  sign(p12: Uint8Array, password: string, options?: Record<string, unknown>): Uint8Array {
    return this.raw.signPkcs12(p12, password, str(options));
  }
  merge(other: PdfDocument): number { return this.raw.appendDocument(other.raw); }
  close(): void { this.raw.free(); }
}

export interface NexPdfEngine {
  PdfDocument: typeof PdfDocument;
  /** `host` is `location.hostname`; keys are bound to web domains. Returns 2 (licensed) or 1 (trial). */
  activateLicense(keyOrXml: string, host?: string): number;
  licenseStatus(): { state: string; modules: string[]; [k: string]: unknown };
  verifySignatures(pdfBytes: Uint8Array): Array<Record<string, unknown>>;
  version(): string;
  /** Whether the Liberation fonts are compiled in (false in the lighter module). */
  hasBundledFonts(): boolean;
  /** Registers a Helvetica/Times/Courier-compatible TrueType font (chosen by its PostScript name). */
  registerStandardFont(font: Uint8Array): void;
  /**
   * Fetches and registers the Liberation fonts (`LiberationSans-Regular.ttf`, …-Bold, -Italic,
   * -BoldItalic, and the Serif and Mono families) from `baseUrl`. Does nothing when they are
   * compiled in. Resolves to the number of fonts registered.
   */
  loadStandardFonts(baseUrl: string | URL): Promise<number>;
}

const LIBERATION = ['Sans', 'Serif', 'Mono'].flatMap((f) =>
  ['Regular', 'Bold', 'Italic', 'BoldItalic'].map((s) => `Liberation${f}-${s}.ttf`),
);

async function loadStandardFonts(baseUrl: string | URL): Promise<number> {
  if (wasm.hasBundledFonts() === 1) return 0;
  const base = new URL(String(baseUrl), globalThis.location?.href);
  const fonts = await Promise.all(
    LIBERATION.map(async (name) => {
      const res = await fetch(new URL(name, base));
      if (!res.ok) throw new Error(`NexPDF: could not fetch ${name} (${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
    }),
  );
  fonts.forEach((f) => wasm.registerStandardFont(f));
  return fonts.length;
}

let ready: Promise<NexPdfEngine> | null = null;

/** Loads and instantiates the WebAssembly module once. `wasmUrl` overrides where `nexpdf_bg.wasm` is fetched from. */
export function loadNexPdf(wasmUrl?: string | URL): Promise<NexPdfEngine> {
  return (ready ??= init(wasmUrl ? { module_or_path: wasmUrl } : undefined).then(() => ({
    PdfDocument,
    activateLicense: (key: string, host = globalThis.location?.hostname ?? 'localhost') => wasm.activateLicense(key, host),
    licenseStatus: () => JSON.parse(wasm.licenseStatus()),
    verifySignatures: (bytes: Uint8Array) => json(wasm.verifySignaturesJson(bytes)),
    version: () => wasm.version(),
    hasBundledFonts: () => wasm.hasBundledFonts() === 1,
    registerStandardFont: (font: Uint8Array) => { wasm.registerStandardFont(font); },
    loadStandardFonts,
  })));
}
