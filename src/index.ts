/**
 * @nexdevit/nexpdf-web — Universal Web SDK (Vanilla JS / TypeScript)
 * Works in Vanilla JS, React, Next.js, Vue, Nuxt.js, Angular, Svelte & SvelteKit.
 *
 * The viewer runs in an iframe served by the NexPDF WebViewer server. Start the server with
 * NEXPDF_FRAME_ANCESTORS set to your page's origin so it may be embedded, e.g.
 *   NEXPDF_FRAME_ANCESTORS="https://app.example.com" nexpdf-webviewer
 * Everything else (configuration, documents, commands, events) goes through postMessage, so the
 * server needs no CORS setup.
 */
import type { NexPdfEvents, NexPdfUIConfig, ToolbarItem, ViewerMode, ViewerState, AnnotationTool } from './ui-config';

export type * from './ui-config';

export interface NexPdfViewerOptions {
  /** DOM element or CSS selector to mount the viewer into. */
  container: HTMLElement | string;
  /** NexPDF WebViewer server URL (e.g. "http://127.0.0.1:7878"). */
  serverUrl?: string;
  /** Optional initial PDF file (URL, File, or Uint8Array). */
  document?: string | File | Uint8Array;
  /** UI configuration (sdks/ui-config/schema.json). */
  config?: NexPdfUIConfig;
  /** Shortcut for config.modeConfig.initialMode. */
  initialMode?: ViewerMode;
  /** Shortcut for config.globalConfig.themeMode. */
  theme?: 'light' | 'dark' | 'system';
  /** Shortcut for config.globalConfig.language. */
  language?: string;
  /**
   * License key sent to the WebViewer server and activated there: a `server` key for app id
   * `nexpdf-webviewer` (not a `web` key). Ignored by servers that have an API key; prefer setting
   * NEXPDF_LICENSE on the server.
   */
  licenseKey?: string;
  /**
   * How long a command waits for the viewer to become ready, in ms, before it fails (the iframe never
   * loaded: wrong `serverUrl`, a blocked frame, a server that is down). Default 30000; 0 = no limit.
   */
  readyTimeout?: number;
}

/** The options that can change while the viewer runs (the rest need a new viewer: `serverUrl`, `container`). */
export type LiveViewerProps = Pick<NexPdfViewerOptions, 'initialMode' | 'theme' | 'language' | 'licenseKey'>;

type Listener<K extends keyof NexPdfEvents> = (detail: NexPdfEvents[K]) => void;

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function mergeDeep(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = isPlainObject(v) && isPlainObject(a[k]) ? mergeDeep(a[k] as Record<string, unknown>, v) : v;
  return out;
}

/** Merge the option shortcuts into the config (explicit config keys win). */
export function buildConfig(options: Pick<NexPdfViewerOptions, 'config' | 'initialMode' | 'theme' | 'language'>): NexPdfUIConfig {
  const c: NexPdfUIConfig = JSON.parse(JSON.stringify(options.config ?? {}));
  if (options.initialMode) c.modeConfig = { initialMode: options.initialMode, ...c.modeConfig };
  if (options.theme || options.language) {
    c.globalConfig = {
      ...(options.theme ? { themeMode: options.theme } : {}),
      ...(options.language ? { language: options.language } : {}),
      ...c.globalConfig,
    };
  }
  return c;
}

/**
 * Applies what changed between `prev` and `next` to a running viewer: the theme, the language, the mode and the
 * license key, which the framework wrappers (React, Vue, Angular, Svelte) call when a prop changes after mount.
 * A prop that became undefined keeps its last value (the viewer has no "unset"). Resolves once all are applied.
 */
export async function applyLiveProps(viewer: NexPdfViewer, prev: LiveViewerProps, next: LiveViewerProps): Promise<void> {
  const jobs: Promise<unknown>[] = [];
  if (next.theme && next.theme !== prev.theme) jobs.push(viewer.setTheme(next.theme));
  if (next.language && next.language !== prev.language) jobs.push(viewer.setLanguage(next.language));
  if (next.initialMode && next.initialMode !== prev.initialMode) jobs.push(viewer.setMode(next.initialMode));
  if (next.licenseKey && next.licenseKey !== prev.licenseKey) jobs.push(viewer.activateLicense(next.licenseKey));
  await Promise.all(jobs);
}

export class NexPdfViewer {
  private container: HTMLElement;
  private iframe: HTMLIFrameElement;
  private serverUrl: string;
  private origin: string;
  private config: NexPdfUIConfig;
  private listeners = new Map<string, Set<(d: unknown) => void>>();
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private nextId = 1;
  private readyPromise: Promise<ViewerState>;
  private resolveReady!: (s: ViewerState) => void;
  private rejectReady!: (e: Error) => void;
  private readonly readyTimeout: number;
  private destroyed = false;
  private fetching = new AbortController();
  private onMessage = (e: MessageEvent) => this.handleMessage(e);

  constructor(options: NexPdfViewerOptions) {
    const el =
      typeof options.container === 'string'
        ? document.querySelector<HTMLElement>(options.container)
        : options.container;
    if (!el) {
      throw new Error('NexPdfViewer: container element not found');
    }
    this.container = el;
    this.serverUrl = (options.serverUrl ?? 'http://127.0.0.1:7878').replace(/\/$/, '');
    this.origin = new URL(this.serverUrl, location.href).origin;
    this.config = buildConfig(options);
    this.readyTimeout = options.readyTimeout ?? 30_000;
    this.readyPromise = new Promise((res, rej) => {
      this.resolveReady = res;
      this.rejectReady = rej;
    });
    this.readyPromise.catch(() => undefined); // destroy() rejects it; whoever awaits it hears, nobody else gets an unhandled rejection

    window.addEventListener('message', this.onMessage);
    this.iframe = document.createElement('iframe');
    this.iframe.src = `${this.serverUrl}/?embed=1`;
    this.iframe.style.width = '100%';
    this.iframe.style.height = '100%';
    this.iframe.style.border = 'none';
    this.iframe.setAttribute('title', 'NexPDF WebViewer');
    this.iframe.setAttribute('allow', 'fullscreen; clipboard-write');
    this.container.innerHTML = '';
    this.container.appendChild(this.iframe);

    if (options.licenseKey) {
      void this.activateLicense(options.licenseKey).catch(() => undefined);
    }
    if (options.document) {
      // A viewer destroyed before its document arrived (React StrictMode mounts, unmounts, mounts) is not an error.
      void this.loadDocument(options.document).catch((e) => {
        if (!this.destroyed) console.error(e);
      });
    }
  }

  private handleMessage(e: MessageEvent) {
    if (e.source !== this.iframe.contentWindow || e.origin !== this.origin) return;
    const msg = e.data as { source?: string; type?: string; requestId?: number; result?: unknown; error?: string | null };
    if (!msg || msg.source !== 'nexpdf' || typeof msg.type !== 'string') return;
    if (msg.type === 'hello') {
      // The viewer waits for its configuration before the first paint.
      this.post({ type: 'init', config: this.config });
      return;
    }
    if (msg.type === 'response') {
      const p = this.pending.get(msg.requestId!);
      if (!p) return;
      this.pending.delete(msg.requestId!);
      if (msg.error) p.reject(new Error(msg.error));
      else p.resolve(msg.result);
      return;
    }
    const { source: _s, type, ...detail } = msg as Record<string, unknown>;
    if (type === 'ready') this.resolveReady(detail as unknown as ViewerState);
    this.listeners.get(type as string)?.forEach((fn) => fn(detail));
  }

  private post(msg: Record<string, unknown>, transfer: Transferable[] = []) {
    this.iframe.contentWindow?.postMessage({ target: 'nexpdf', ...msg }, this.origin, transfer);
  }

  /** Sends a command and resolves with the viewer's answer. */
  private async call<T = unknown>(type: string, args: Record<string, unknown> = {}, transfer: Transferable[] = []): Promise<T> {
    if (this.destroyed) throw new Error('NexPdfViewer destroyed');
    await this.whenReady();
    if (this.destroyed) throw new Error('NexPdfViewer destroyed');
    const requestId = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, { resolve: resolve as (v: unknown) => void, reject });
      this.post({ type, requestId, ...args }, transfer);
    });
  }

  /** `ready()`, bounded by `readyTimeout`. */
  private whenReady(): Promise<ViewerState> {
    if (!(this.readyTimeout > 0)) return this.readyPromise;
    let timer: ReturnType<typeof setTimeout>;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`NexPdfViewer: the viewer was not ready within ${this.readyTimeout / 1000} s (is ${this.serverUrl} reachable and allowed to be embedded?)`)), this.readyTimeout);
    });
    return Promise.race([this.readyPromise, limit]).finally(() => clearTimeout(timer));
  }

  /** Activates a license key on the server (see `licenseKey`). */
  activateLicense(key: string) { return this.call('activateLicense', { key }); }

  /** Resolves once the viewer has loaded its first document (rejects if the viewer is destroyed first). */
  ready(): Promise<ViewerState> {
    return this.readyPromise;
  }

  /** Subscribes to a viewer event; returns an unsubscribe function. */
  on<K extends keyof NexPdfEvents>(event: K, fn: Listener<K>): () => void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn as (d: unknown) => void);
    return () => this.off(event, fn);
  }

  off<K extends keyof NexPdfEvents>(event: K, fn: Listener<K>): void {
    this.listeners.get(event)?.delete(fn as (d: unknown) => void);
  }

  /** Replaces the whole UI configuration. */
  async setConfig(config: NexPdfUIConfig): Promise<void> {
    this.config = JSON.parse(JSON.stringify(config));
    await this.call('setConfig', { config: this.config });
  }

  /** Deep-merges a partial configuration into the current one. */
  async updateConfig(config: NexPdfUIConfig): Promise<void> {
    this.config = mergeDeep(this.config as Record<string, unknown>, config as Record<string, unknown>) as NexPdfUIConfig;
    await this.call('updateConfig', { config });
  }

  getConfig(): NexPdfUIConfig {
    return JSON.parse(JSON.stringify(this.config));
  }

  setMode(mode: ViewerMode) { return this.call('setMode', { mode }); }
  setTheme(theme: 'light' | 'dark' | 'system') { return this.call('setTheme', { theme }); }
  setLanguage(language: string) { return this.call('setLanguage', { language }); }
  /** 1-based page number. */
  goToPage(page: number) { return this.call('goToPage', { page }); }
  setAnnotationTool(tool: AnnotationTool | 'select') { return this.call('setAnnotationTool', { tool }); }
  /** Hides built-in items (same ids as toolbarConfig.hiddenItems). */
  disableElements(ids: ToolbarItem[]) { return this.call('disableElements', { ids }); }
  enableElements(ids: ToolbarItem[]) { return this.call('enableElements', { ids }); }
  /** Injects a stylesheet into the viewer (replaces the previous one). */
  setCustomStyle(css: string) { return this.call('setCustomStyle', { css }); }
  undo() { return this.call('undo'); }
  redo() { return this.call('redo'); }
  getState() { return this.call<ViewerState>('getState'); }

  /** Loads a PDF (or DOCX/XLSX/PPTX) from a URL, File, or Uint8Array. */
  async loadDocument(source: string | File | Uint8Array, filename = 'document.pdf'): Promise<ViewerState> {
    let bytes: ArrayBuffer;
    let name = filename;
    if (typeof source === 'string') {
      const resp = await fetch(source, { signal: this.fetching.signal });
      if (!resp.ok) throw new Error(`NexPdfViewer: could not fetch ${source} (HTTP ${resp.status})`);
      bytes = await resp.arrayBuffer();
      name = decodeURIComponent(source.split(/[?#]/)[0].split('/').pop() || filename);
    } else if (source instanceof File) {
      bytes = await source.arrayBuffer();
      name = source.name;
    } else {
      bytes = source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) as ArrayBuffer;
    }
    if (this.destroyed) throw new Error('NexPdfViewer destroyed');
    return this.call<ViewerState>('openDocument', { data: bytes, filename: name }, [bytes]);
  }

  /** The current PDF, with every change applied. */
  async getDocument(): Promise<Blob> {
    const buf = await this.call<ArrayBuffer>('getDocument');
    return new Blob([buf], { type: 'application/pdf' });
  }

  /** Exports the current PDF to DOCX, XLSX, PPTX, HTML, CSV, JSON, XML, RTF, or Markdown. */
  async exportAs(format: 'docx' | 'xlsx' | 'pptx' | 'html' | 'csv' | 'json' | 'xml' | 'rtf' | 'md'): Promise<Blob> {
    return new Blob([await this.call<ArrayBuffer>('exportAs', { format })]);
  }

  /** Searches the document and returns matches with context snippets and PDF bounding boxes. */
  search(query: string, caseSensitive = false, wholeWord = false) {
    return this.call('search', { query, caseSensitive, wholeWord });
  }

  /** Unmounts the viewer and cleans up DOM resources. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    const gone = new Error('NexPdfViewer destroyed');
    this.rejectReady(gone); // commands waiting for the viewer to become ready
    this.fetching.abort();
    window.removeEventListener('message', this.onMessage);
    this.pending.forEach((p) => p.reject(gone));
    this.pending.clear();
    this.listeners.clear();
    this.iframe.remove();
  }
}

export function createNexPdfViewer(options: NexPdfViewerOptions): NexPdfViewer {
  return new NexPdfViewer(options);
}
