/**
 * @nexdevit/nexpdf-web/sync — real-time collaboration with a NexPDF WebViewer server
 * (`/api/sync/*`): every annotation, comment, form value, bookmark and page change made in this
 * document is pushed to the server, and changes from other people are applied as they happen.
 * The same file is the Node.js client (`@nexdevit/nexpdf-node/sync`).
 *
 * It talks WebSocket (`/api/sync/ws`) where the runtime has one (browsers, Node.js 22+), and
 * falls back to Server-Sent Events plus POST when the socket cannot be opened (a proxy that
 * does not pass upgrades, for example). `transport: 'sse'` or `'websocket'` forces one.
 *
 *   import { NexPdfSync } from '@nexdevit/nexpdf-web/sync';
 *   const res = await fetch(`${base}/api/sync/document`);           // start from the server's copy
 *   const doc = nex.PdfDocument.fromBytes(new Uint8Array(await res.arrayBuffer()));
 *   const sync = new NexPdfSync(doc, { url: base, name: 'Ana', token });
 *   sync.on('remote', () => redraw());
 *   sync.on('presence', (peers) => showCursors(peers));
 *   await sync.connect();
 *   // after a local edit (or let the timer do it):
 *   await sync.flush();
 *
 * `base` is the server URL (local mode) or a session URL `https://host/s/<id>`; `token` is a
 * session token (`Authorization: Bearer`, or the `bearer.<token>` subprotocol on a WebSocket),
 * or omit it in a browser holding the session cookie. Changes travel as NexPDF Sync JSON
 * (crates/nexpdf-annot/SYNC.md); conflicts are resolved by the engine (last writer wins per
 * property) the same way on every copy.
 *
 * Written in erasable TypeScript only (no enums, namespaces or parameter properties) so that
 * Node.js can strip the types: `npm run build:sync` in sdks/nodejs makes sync.mjs from it.
 */

/** The engine calls the client uses (a `WasmDocument`, or anything with the same methods). */
export interface SyncEngine {
  syncSetClientId(clientId: string): unknown;
  syncExportLocalJson(sinceVersion: number): string;
  syncApplyJson(changesJson: string): string;
}

export interface SyncVersion { lamport: number; client: string }
export interface SyncChange {
  id: string;
  type: 'annotation' | 'comment' | 'field' | 'bookmark' | 'page' | 'object';
  version: SyncVersion;
  deleted: boolean;
  hash?: string;
  data: Record<string, unknown>;
  /** Version of each property, `[lamport, client]` (omitted: all at `version`). */
  props?: Record<string, [number, string]>;
  /** Version of the latest deletion, `[lamport, client]`. */
  del?: [number, string];
}
export interface SyncChangeSet { format?: string; client?: string; clock?: number; seq?: number; reset?: boolean; changes: SyncChange[] }
export interface SyncApplyReport {
  ok: boolean;
  clock: number;
  applied: string[];
  ignored: string[];
  conflicts: { id: string; winner: 'local' | 'remote'; local: SyncVersion; remote: SyncVersion }[];
  errors: { id: string; error: string }[];
}
export interface SyncPushResult {
  ok: boolean;
  /** HTTP status of the push (also set on WebSocket replies). */
  status?: number;
  seq: number;
  applied: string[];
  ignored: string[];
  conflicts: { id: string; current: SyncVersion }[];
  errors: { id: string; error: string }[];
}
export interface SyncPeer { client: string; name: string; color: string; page: number; cursor: { x: number; y: number } | null; user: string }
export type SyncStatus = 'connecting' | 'online' | 'offline' | 'closed';
export type SyncTransport = 'auto' | 'websocket' | 'sse';

/** The part of the WHATWG `WebSocket` the client uses. */
export interface SyncSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}
export type SyncSocketConstructor = new (url: string, protocols?: string[]) => SyncSocket;

export interface SyncOptions {
  /** Server base URL: `https://host` (local mode) or `https://host/s/<session id>`. */
  url: string;
  /** Stable id of this device / tab ([A-Za-z0-9-_.:@], at most 64). Random when omitted. */
  clientId?: string;
  /** Shown to the others (the server uses the token's name when it has one). */
  name?: string;
  /** `#RRGGBB` for this person's cursor and selection. */
  color?: string;
  /** Session token, sent as `Authorization: Bearer`. */
  token?: string;
  /** Sequence to catch up from (a previous `seq`); 0 = everything. */
  since?: number;
  /** How often local edits are looked for and pushed, in ms (0 = only on `flush()`). Default 1000. */
  flushInterval?: number;
  /** First reconnect delay in ms (doubles up to 30 s). Default 1000. */
  reconnectDelay?: number;
  /** `fetch` to use (tests, proxies, older runtimes). */
  fetch?: typeof fetch;
  /** `'auto'` (default): WebSocket, else SSE + POST. */
  transport?: SyncTransport;
  /** How long a push, a presence update or a document download may take, in ms, before it fails (and, on a
   *  WebSocket, the connection is dropped and re-opened). Default 120000; 0 = no limit. */
  requestTimeout?: number;
  /** How long the SSE stream may stay silent, in ms, before it is taken for dead and re-opened with backoff.
   *  The server pings every 15 s, so the default 45000 is three beats; 0 = no watchdog. (A browser WebSocket
   *  does not expose ping frames: a dead socket is found when a push gets no answer within `requestTimeout`.) */
  idleTimeout?: number;
  /** `WebSocket` to use (default: the global one; `null`: none, SSE only). */
  WebSocket?: SyncSocketConstructor | null;
  /** Browser credentials mode (`include` for a cross-site session cookie). */
  credentials?: RequestCredentials;
}

type Handlers = {
  remote: (report: SyncApplyReport, changes: SyncChangeSet) => void;
  pushed: (result: SyncPushResult) => void;
  conflict: (conflicts: SyncApplyReport['conflicts'] | SyncPushResult['conflicts']) => void;
  presence: (peers: SyncPeer[]) => void;
  status: (status: SyncStatus) => void;
  /** The server's document was replaced: download `/api/sync/document` again and `attach` it. */
  reload: (seq: number) => void;
  error: (error: unknown) => void;
};

/** Incremental `text/event-stream` parser. */
export class SseParser {
  private buf = '';
  private event = '';
  private data: string[] = [];
  private readonly onEvent: (event: string, data: string) => void;

  constructor(onEvent: (event: string, data: string) => void) {
    this.onEvent = onEvent;
  }

  push(chunk: string): void {
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.search(/\r\n|\r|\n/)) >= 0) {
      const line = this.buf.slice(0, nl);
      const len = this.buf.startsWith('\r\n', nl) ? 2 : 1;
      // A lone '\r' at the end may be the first half of '\r\n': wait for more.
      if (len === 1 && this.buf[nl] === '\r' && nl === this.buf.length - 1) break;
      this.buf = this.buf.slice(nl + len);
      this.line(line);
    }
  }

  private line(line: string): void {
    if (line === '') {
      if (this.data.length) this.onEvent(this.event || 'message', this.data.join('\n'));
      this.event = '';
      this.data = [];
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.event = value;
    else if (field === 'data') this.data.push(value);
  }
}

const randomId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'c-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
};

const engineOf = (doc: SyncEngine | { raw: SyncEngine }): SyncEngine => ('raw' in doc && doc.raw ? doc.raw : (doc as SyncEngine));

/** Keeps one engine document in sync with a NexPDF server. */
export class NexPdfSync {
  readonly clientId: string;
  /** Last server sequence seen (pass it as `since` to resume). */
  seq: number;
  /** Lamport clock of the last successful push (local changes after it are pending). */
  pushedClock = 0;
  peers: SyncPeer[] = [];
  status: SyncStatus = 'closed';

  private engine: SyncEngine;
  private readonly opts: SyncOptions;
  private readonly base: string;
  private readonly doFetch: typeof fetch;
  private readonly handlers: { [K in keyof Handlers]: Set<Handlers[K]> } = {
    remote: new Set(), pushed: new Set(), conflict: new Set(), presence: new Set(), status: new Set(), reload: new Set(), error: new Set(),
  };
  private queue: Promise<unknown> = Promise.resolve();
  /** The flush waiting in the queue (not started yet): later `flush()` calls share it, so they cannot pile up. */
  private pendingFlush: Promise<SyncPushResult | null> | null = null;
  /** Counts connections: every callback of an older one (a socket, a stream, a retry timer, a queued apply) is ignored. */
  private gen = 0;
  /** Resolves `connect()` at the first hello; kept so that a restart can still settle it. */
  private online: Promise<void> | null = null;
  private settleOnline: (err?: unknown) => void = () => {};
  /** The last batch failed to apply: do not reset the backoff on the next hello (a bad batch would loop at the base delay). */
  private poisoned = false;
  private inflight = new Set<AbortController>();
  private abort: AbortController | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private closed = true;
  private delay: number;
  private socket: SyncSocket | null = null;
  /** The socket never got to `hello` in this session (`auto` then stays on SSE). */
  private socketFailed = false;
  private requests = new Map<number, { resolve: (v: any) => void; reject: (e: unknown) => void }>();
  private readonly requestMs: number;
  private readonly idleMs: number;
  private nextRequest = 1;
  /** The transport of the current connection. */
  transport: 'websocket' | 'sse' | null = null;
  private presenceState: { page: number; cursor: { x: number; y: number } | null } = { page: 0, cursor: null };

  constructor(doc: SyncEngine | { raw: SyncEngine }, options: SyncOptions) {
    this.opts = options;
    this.base = options.url.replace(/\/+$/, '');
    this.clientId = options.clientId ?? randomId();
    this.seq = options.since ?? 0;
    this.delay = options.reconnectDelay ?? 1000;
    this.requestMs = options.requestTimeout ?? 120_000;
    this.idleMs = options.idleTimeout ?? 45_000;
    const f = options.fetch ?? (globalThis as { fetch?: typeof fetch }).fetch;
    if (!f) throw new Error('NexPdfSync needs fetch (Node.js 18+, or pass options.fetch)');
    this.doFetch = f.bind(globalThis);
    this.engine = engineOf(doc);
    this.engine.syncSetClientId(this.clientId);
  }

  on<K extends keyof Handlers>(event: K, handler: Handlers[K]): () => void {
    this.handlers[event].add(handler);
    return () => this.handlers[event].delete(handler);
  }

  private emit<K extends keyof Handlers>(event: K, ...args: Parameters<Handlers[K]>): void {
    for (const h of this.handlers[event]) {
      try {
        (h as (...a: Parameters<Handlers[K]>) => void)(...args);
      } catch (e) {
        if (event !== 'error') this.emit('error', e);
      }
    }
  }

  private setStatus(s: SyncStatus): void {
    if (s !== this.status) {
      this.status = s;
      this.emit('status', s);
    }
  }

  private headers(json = false): Record<string, string> {
    const h: Record<string, string> = { 'X-Client': this.clientId };
    if (this.opts.token) h.Authorization = `Bearer ${this.opts.token}`;
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }

  private init(extra: RequestInit): RequestInit {
    return this.opts.credentials ? { ...extra, credentials: this.opts.credentials } : extra;
  }

  /** Runs engine work one call at a time (pushes and applies never interleave). */
  private serial<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Opens the change stream; resolves once the server said hello. Reconnects by itself. Calling it again while
   *  connected returns the same promise; after `close()` it opens a fresh connection. */
  connect(): Promise<void> {
    if (!this.closed && this.online) return this.online;
    this.closed = false;
    const gen = ++this.gen;
    if (this.opts.flushInterval !== 0 && !this.timer) {
      this.timer = setInterval(() => {
        if (this.status === 'online') this.flush().catch((e) => this.emit('error', e));
      }, this.opts.flushInterval ?? 1000);
    }
    this.online = new Promise<void>((resolve, reject) => {
      let first = true;
      this.settleOnline = (err?: unknown) => {
        if (!first) return;
        first = false;
        if (err) reject(err);
        else resolve();
      };
    });
    this.open(gen);
    return this.online;
  }

  private query(): URLSearchParams {
    const q = new URLSearchParams({ since: String(this.seq), client: this.clientId });
    if (this.opts.name) q.set('name', this.opts.name);
    if (this.opts.color) q.set('color', this.opts.color);
    return q;
  }

  private open(gen: number): void {
    if (this.closed || gen !== this.gen) return;
    const settle = this.settleOnline;
    this.setStatus('connecting');
    const mode = this.opts.transport ?? 'auto';
    const WS = this.opts.WebSocket === undefined ? (globalThis as { WebSocket?: SyncSocketConstructor }).WebSocket : this.opts.WebSocket;
    if (mode === 'websocket' && !WS) {
      settle(new Error('NexPdfSync: no WebSocket in this runtime (pass options.WebSocket)'));
      this.close();
      return;
    }
    if (WS && (mode === 'websocket' || (mode === 'auto' && !this.socketFailed))) this.openSocket(WS, gen);
    else this.openStream(gen);
  }

  private openSocket(WS: SyncSocketConstructor, gen: number): void {
    const settle = this.settleOnline;
    const url = `${this.base.replace(/^http/i, 'ws')}/api/sync/ws?${this.query()}`;
    // Browsers cannot set headers on a socket: the token goes as a subprotocol.
    const protocols = ['nexpdf-sync'];
    if (this.opts.token) protocols.push(`bearer.${this.opts.token}`);
    let ws: SyncSocket;
    try {
      ws = new WS(url, protocols);
    } catch (e) {
      this.socketFailed = true;
      this.emit('error', e);
      this.openStream(gen);
      return;
    }
    this.socket = ws;
    let hello = false;
    ws.onmessage = (m) => {
      if (gen !== this.gen) return;
      let v: { event?: string; data?: any };
      try {
        v = JSON.parse(String(m.data));
      } catch (e) {
        this.emit('error', e);
        return;
      }
      if (v.event === 'pushed') {
        const r = this.requests.get(v.data?.id);
        if (r) {
          this.requests.delete(v.data.id);
          r.resolve(v.data);
        }
        return;
      }
      if (v.event === 'hello') {
        hello = true;
        this.transport = 'websocket';
        if (!this.poisoned) this.delay = this.opts.reconnectDelay ?? 1000;
        this.setStatus('online');
        settle();
      }
      if (v.event) this.dispatch(gen, v.event, v.data);
    };
    ws.onerror = () => {};
    ws.onclose = () => {
      if (gen !== this.gen) return; // an older connection (closed, restarted or replaced): not ours any more
      if (this.socket === ws) this.socket = null;
      this.transport = null;
      this.rejectRequests();
      if (this.closed) return;
      if (!hello && (this.opts.transport ?? 'auto') === 'auto') {
        // Upgrades blocked, or the server refused (the SSE request will say why).
        this.socketFailed = true;
        this.openStream(gen);
        return;
      }
      this.reconnect(gen);
    };
  }

  private openStream(gen: number): void {
    const settle = this.settleOnline;
    const abort = new AbortController();
    this.abort = abort;
    const url = `${this.base}/api/sync/stream?${this.query()}`;
    // The server writes something at least every 15 s (a ping comment): a stream silent for `idleMs` is dead
    // (NAT, sleep, a proxy) even though no error came, so give up on it and reconnect with backoff.
    let idle = false;
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (watchdog) clearTimeout(watchdog);
      if (this.idleMs > 0) {
        watchdog = setTimeout(() => {
          idle = true;
          abort.abort();
        }, this.idleMs);
      }
    };
    arm();
    (async () => {
      const res = await this.doFetch(url, this.init({ headers: { ...this.headers(), Accept: 'text/event-stream' }, signal: abort.signal }));
      if (!res.ok || !res.body) {
        const err = new Error(`sync stream: HTTP ${res.status}`) as Error & { fatal?: boolean };
        // Bad token, read-only, unlicensed or no such session: retrying will not help.
        err.fatal = [401, 402, 403, 404].includes(res.status);
        throw err;
      }
      arm();
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseParser((ev, data) => {
        if (gen !== this.gen) return;
        if (ev === 'hello') {
          this.transport = 'sse';
          if (!this.poisoned) this.delay = this.opts.reconnectDelay ?? 1000;
          this.setStatus('online');
          settle();
        }
        this.dispatch(gen, ev, data);
      });
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        arm();
        parser.push(decoder.decode(value, { stream: true }));
      }
    })().then(
      () => {
        if (watchdog) clearTimeout(watchdog);
        this.reconnect(gen);
      },
      (e) => {
        if (watchdog) clearTimeout(watchdog);
        if (gen !== this.gen || this.closed) return;
        if (idle) e = new Error(`sync stream: nothing received for ${this.idleMs / 1000} s`);
        else if (abort.signal.aborted) return;
        this.emit('error', e);
        if ((e as { fatal?: boolean }).fatal) {
          settle(e);
          this.close();
        } else {
          this.reconnect(gen);
        }
      },
    );
  }

  private reconnect(gen: number): void {
    if (this.closed || gen !== this.gen) return;
    this.transport = null;
    this.setStatus('offline');
    const wait = this.delay;
    this.delay = Math.min(this.delay * 2, 30_000);
    this.retry = setTimeout(() => this.open(gen), wait);
  }

  private rejectRequests(): void {
    for (const r of this.requests.values()) r.reject(new Error('sync socket closed'));
    this.requests.clear();
  }

  /** Drops the current connection (socket, stream, requests in flight) without closing the client. */
  private teardown(): void {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.abort?.abort();
    this.abort = null;
    const ws = this.socket;
    this.socket = null;
    this.transport = null;
    if (ws) {
      ws.onmessage = ws.onclose = ws.onopen = null;
      ws.onerror = () => {};
      try {
        ws.close(1000);
      } catch {
        // already closing
      }
    }
    this.rejectRequests();
  }

  /** Throws the connection away and reconnects from the last `seq` that was applied. */
  private restart(): void {
    if (this.closed) return;
    const gen = ++this.gen;
    this.teardown();
    this.reconnect(gen);
  }

  /** Hands a server event to `handleEvent`; a batch that fails to apply is reported and fetched again after a reconnect. */
  private dispatch(gen: number, event: string, data: unknown): void {
    if (gen !== this.gen) return;
    const r = this.handle(gen, event, data);
    if (r) {
      r.catch((e) => {
        if (gen !== this.gen || this.closed) return;
        this.poisoned = true;
        this.emit('error', new Error(`sync: applying remote changes failed: ${(e as Error)?.message ?? e}`));
        // `seq` stayed where the last good batch left it: ask the server for everything after it.
        this.restart();
      });
    }
  }

  /** Handles one server event, its data as JSON text or parsed (exposed for custom transports and tests). */
  handleEvent(event: string, data: unknown): Promise<void> | void {
    return this.handle(this.gen, event, data);
  }

  private handle(gen: number, event: string, data: unknown): Promise<void> | void {
    let v: any = data;
    if (typeof data === 'string') {
      try {
        v = JSON.parse(data);
      } catch (e) {
        this.emit('error', e);
        return;
      }
    }
    if (event === 'error') {
      this.emit('error', new Error(`sync server: ${v?.error ?? 'error'}`));
      return;
    }
    if (event === 'changes') return this.applyFor(v as SyncChangeSet, gen);
    if (event === 'presence') {
      this.peers = ((v.peers ?? []) as SyncPeer[]).filter((p) => p.client !== this.clientId);
      this.emit('presence', this.peers);
    } else if (event === 'reload') {
      this.seq = Math.max(this.seq, Number(v.seq) || 0);
      this.emit('reload', this.seq);
    } else if (event === 'hello' && typeof v.seq === 'number' && v.seq < this.seq) {
      // The server lost changes we saw (restored without its log): take everything again.
      this.seq = 0;
    }
  }

  /** Applies a batch from the server (skipping our own echoes) and advances `seq`. Rejects when the engine
   *  refuses the batch (the connection's own events then raise `error` and reconnect). */
  applyRemote(set: SyncChangeSet): Promise<void> {
    return this.applyFor(set, this.gen);
  }

  private applyFor(set: SyncChangeSet, gen: number): Promise<void> {
    return this.serial(() => {
      // Queued by a connection that was closed or restarted meanwhile: the server sends it again from `seq`.
      if (gen !== this.gen) return;
      const changes = (set.changes ?? []).filter((c) => c.version?.client !== this.clientId);
      if (changes.length) {
        const report = JSON.parse(this.engine.syncApplyJson(JSON.stringify({ ...set, changes }))) as SyncApplyReport;
        if (report.conflicts?.length) this.emit('conflict', report.conflicts);
        this.emit('remote', report, { ...set, changes });
      }
      if (typeof set.seq === 'number') this.seq = Math.max(this.seq, set.seq);
      this.poisoned = false;
    });
  }

  /** Pushes local changes made since the last push. Resolves to `null` when there were none. A flush that is
   *  still waiting its turn is shared with later calls (it exports everything pending when it starts). */
  flush(): Promise<SyncPushResult | null> {
    if (this.pendingFlush) return this.pendingFlush;
    const p = this.serial(() => {
      this.pendingFlush = null;
      return this.pushPending();
    });
    this.pendingFlush = p;
    return p;
  }

  private async pushPending(): Promise<SyncPushResult | null> {
    const set = JSON.parse(this.engine.syncExportLocalJson(this.pushedClock)) as SyncChangeSet;
    if (!set.changes?.length) {
      if (typeof set.clock === 'number') this.pushedClock = Math.max(this.pushedClock, set.clock);
      return null;
    }
    let status: number;
    let result: SyncPushResult;
    const ws = this.socket;
    if (ws && ws.readyState === 1 && this.transport === 'websocket') {
      const id = this.nextRequest++;
      const reply = new Promise<any>((resolve, reject) => {
        const timer = this.requestMs > 0 ? setTimeout(() => {
          this.requests.delete(id);
          reject(new Error(`sync push: no answer within ${this.requestMs / 1000} s`));
          if (this.socket === ws) this.restart(); // nothing came back: the link is dead
        }, this.requestMs) : null;
        this.requests.set(id, {
          resolve: (v) => {
            if (timer) clearTimeout(timer);
            resolve(v);
          },
          reject: (e) => {
            if (timer) clearTimeout(timer);
            reject(e);
          },
        });
      });
      try {
        ws.send(JSON.stringify({ type: 'push', id, changes: set }));
      } catch (e) {
        this.requests.get(id)?.reject(e);
        this.requests.delete(id);
      }
      result = (await reply) as SyncPushResult;
      status = result.status ?? 200;
    } else {
      const r = await this.http('sync push', `${this.base}/api/sync/push`, { method: 'POST', headers: this.headers(true), body: JSON.stringify(set) }, async (res) => {
        const text = await res.text();
        try {
          return { status: res.status, body: JSON.parse(text) as SyncPushResult };
        } catch {
          throw new Error(`sync push: HTTP ${res.status}`);
        }
      });
      result = r.body;
      status = r.status;
    }
    if (status !== 200 || !result.ok) throw new Error(`sync push: HTTP ${status} ${(result as { error?: string }).error ?? ''}`.trim());
    // Only now are these changes safe on the server.
    this.pushedClock = Math.max(this.pushedClock, set.clock ?? 0);
    if (result.conflicts?.length) this.emit('conflict', result.conflicts);
    this.emit('pushed', result);
    return result;
  }

  /** One HTTP request with `requestTimeout` over the whole exchange (headers and body), cancelled by `close()`. */
  private async http<T>(what: string, url: string, init: RequestInit, read: (res: Response) => Promise<T>): Promise<T> {
    const ctl = new AbortController();
    this.inflight.add(ctl);
    let timedOut = false;
    const timer = this.requestMs > 0 ? setTimeout(() => {
      timedOut = true;
      ctl.abort();
    }, this.requestMs) : null;
    try {
      const res = await this.doFetch(url, this.init({ ...init, signal: ctl.signal }));
      return await read(res);
    } catch (e) {
      if (timedOut) throw new Error(`${what}: no answer within ${this.requestMs / 1000} s`);
      throw e;
    } finally {
      if (timer) clearTimeout(timer);
      this.inflight.delete(ctl);
    }
  }

  /** Shares where this person is (page, and a cursor in PDF points or null). */
  async setPresence(p: { page?: number; cursor?: { x: number; y: number } | null }): Promise<void> {
    this.presenceState = { page: p.page ?? this.presenceState.page, cursor: p.cursor === undefined ? this.presenceState.cursor : p.cursor };
    const body = JSON.stringify({ client: this.clientId, name: this.opts.name ?? '', color: this.opts.color ?? '', ...this.presenceState });
    const ws = this.socket;
    if (ws && ws.readyState === 1 && this.transport === 'websocket') {
      ws.send(JSON.stringify({ type: 'presence', ...JSON.parse(body) }));
      return;
    }
    await this.http('sync presence', `${this.base}/api/sync/presence`, { method: 'POST', headers: this.headers(true), body }, async (res) => {
      if (!res.ok) throw new Error(`sync presence: HTTP ${res.status}`);
    });
  }

  /** The server's current document (start point for a new copy, or after `reload`). */
  async downloadDocument(): Promise<Uint8Array> {
    return this.http('sync document', `${this.base}/api/sync/document`, { headers: this.headers() }, async (res) => {
      if (!res.ok) throw new Error(`sync document: HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const seq = Number(res.headers.get('X-Sync-Seq'));
      if (Number.isFinite(seq)) this.seq = seq;
      return bytes;
    });
  }

  /** Switches to another engine document (e.g. reopened after `reload`). */
  attach(doc: SyncEngine | { raw: SyncEngine }): void {
    this.engine = engineOf(doc);
    this.engine.syncSetClientId(this.clientId);
    this.pushedClock = 0;
  }

  /** Stops syncing (pending local edits stay in the document; call `flush()` first to send them). */
  close(): void {
    this.closed = true;
    this.gen++; // every callback of the connection that is going away is ignored from here on
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.online = null;
    this.teardown();
    for (const ctl of this.inflight) ctl.abort();
    this.inflight.clear();
    this.setStatus('closed');
  }
}
