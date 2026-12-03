/**
 * Online signing levels for the WebAssembly engine: PAdES B-T, B-LT and B-LTA.
 *
 * WebAssembly has no network, so the engine signs at B-B and this module does the network part
 * with `fetch`, around the engine's step functions:
 *   B-T    signatureTimestampRequest → POST to the time-stamp authority → addSignatureTimestamp
 *   B-LT   ltvRequestsJson → fetch each OCSP / CRL / issuer request (repeat until none is
 *          missing) → addLtvWithResponses
 *   B-LTA  /DSS as for B-LT, then prepareDocumentTimestamp → documentTimestampRequest → POST →
 *          completeDocumentTimestamp
 *
 * This file is the source for every JavaScript SDK: scripts/gen_wasm_bindings.py copies it to
 * sdks/nodejs/signing.cjs (the Node.js SDK and the Electron main process). Plain JavaScript,
 * types in signing.d.ts.
 *
 * Browsers only reach authorities that allow cross-origin requests (CORS); most public TSA and
 * OCSP servers do not, so pages usually pass `fetch` that goes through their own server.
 *
 * Instead of `tsaUrl`, `tsa` is a function that gets the time-stamps itself (the JavaScript form
 * of the native SDKs' nexpdf_set_tsa_callback): it receives the RFC 3161 request (DER bytes) and
 * returns the time-stamp response (the body a TSA answers, DER) or a Promise of it:
 *   await nex.timestampSignature(pdf, { tsa: async (request) => myTsa.stamp(request) });
 */

const NETWORK_OPTIONS = ['level', 'tsa_url', 'tsa', 'ltv', 'timestamp'];
/** Bytes reserved for the signature when it gets a time-stamp afterwards (token and TSA chain). */
const DEFAULT_RESERVED = 32768;

const toBase64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const u8 = (b) => (b instanceof Uint8Array ? b : b instanceof ArrayBuffer ? new Uint8Array(b) : Uint8Array.from(b));

function normalizeLevel(level) {
  const l = String(level ?? 'B-B').toUpperCase().replace(/[_ ]/g, '-');
  const known = { 'B-B': 'B-B', BB: 'B-B', 'B-T': 'B-T', BT: 'B-T', 'B-LT': 'B-LT', BLT: 'B-LT', 'B-LTA': 'B-LTA', BLTA: 'B-LTA' };
  if (!known[l]) throw new Error(`unknown level ${JSON.stringify(level)} (B-B, B-T, B-LT or B-LTA)`);
  return known[l];
}

/**
 * The online signing calls bound to a WebAssembly module (the object with `WasmDocument`,
 * `signatureTimestampRequest`, … that the SDK loads).
 */
export function createSigning(wasm) {
  const fetchOf = (options) => {
    const f = options.fetch ?? globalThis.fetch;
    if (typeof f !== 'function') throw new Error('NexPDF: no fetch available; pass options.fetch');
    return f;
  };

  async function post(options, url, contentType, body) {
    const res = await fetchOf(options)(url, { method: 'POST', headers: { 'Content-Type': contentType, ...options.headers }, body });
    if (!res.ok) throw new Error(`NexPDF: ${url} answered HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  const hasTsa = (options) => options.tsa != null || Boolean(options.tsaUrl ?? options.tsa_url);

  /**
   * The time-stamp authority of `options`: request bytes in, response bytes out. `tsa` (a
   * function) when given, else a POST to `tsaUrl`.
   */
  const tsaOf = (options) => {
    const fn = options.tsa;
    if (fn != null) {
      if (typeof fn !== 'function') throw new Error('NexPDF: tsa must be a function (request bytes) => response bytes');
      return async (request) => {
        let answer;
        try {
          answer = await fn(request);
        } catch (e) {
          throw new Error(`NexPDF: TSA callback failed: ${(e && e.message) || e}`, { cause: e });
        }
        if (!(answer instanceof Uint8Array || answer instanceof ArrayBuffer || Array.isArray(answer)) || !(answer.length ?? answer.byteLength)) {
          throw new Error('NexPDF: TSA callback failed: it must return the time-stamp response bytes');
        }
        return u8(answer);
      };
    }
    const url = options.tsaUrl ?? options.tsa_url;
    if (!url) throw new Error('NexPDF: a time-stamp needs tsaUrl (or a tsa function)');
    return (request) => post(options, url, 'application/timestamp-query', request);
  };

  /** B-T: adds a signature time-stamp from `tsa` / `tsaUrl` to the last signature of a signed PDF. */
  async function timestampSignature(pdf, options = {}) {
    const ask = tsaOf(options);
    const request = wasm.signatureTimestampRequest(u8(pdf), options.hash);
    const answer = await ask(request);
    return wasm.addSignatureTimestamp(u8(pdf), answer);
  }

  /**
   * B-LT: fetches the OCSP responses, CRLs and issuer certificates the engine asks for and
   * stores them in /DSS. OCSP requests go out together; a CRL is only fetched when the OCSP
   * answer for its certificate is missing.
   */
  async function addLtvOnline(pdf, options = {}) {
    const bytes = u8(pdf);
    const known = [];
    const maxRounds = options.maxRounds ?? 16;
    for (let round = 0; round < maxRounds; round++) {
      const missing = JSON.parse(wasm.ltvRequestsJson(bytes, JSON.stringify(known)));
      if (!missing.length) break;
      const batch = missing.filter((r, i) => i === 0 || r.method === 'POST');
      const answers = await Promise.all(
        batch.map(async (r) => {
          try {
            const init = r.method === 'POST' ? { method: 'POST', headers: { 'Content-Type': r.content_type }, body: fromBase64(r.body) } : { method: 'GET' };
            const res = await fetchOf(options)(r.url, init);
            if (!res.ok) return { ...r, error: `HTTP ${res.status}` };
            return { ...r, response: toBase64(new Uint8Array(await res.arrayBuffer())) };
          } catch (e) {
            return { ...r, error: String((e && e.message) || e) };
          }
        }),
      );
      known.push(...answers);
    }
    return wasm.addLtvWithResponses(bytes, JSON.stringify(known));
  }

  /**
   * Document time-stamp (`/DocTimeStamp`) from `tsa` / `tsaUrl`; with `ltv` the validation data
   * of every earlier signature goes into /DSS first (B-LTA, or renewing an archive).
   */
  async function timestampDocument(pdf, options = {}) {
    const ask = tsaOf(options);
    let bytes = u8(pdf);
    if (options.ltv) bytes = await addLtvOnline(bytes, options);
    const config = {};
    if (options.hash) config.hash = options.hash;
    if (options.field) config.field = options.field;
    if (options.reserved) config.reserved = options.reserved;
    const doc = wasm.WasmDocument.fromBytes(bytes);
    let prepared;
    try {
      prepared = doc.prepareDocumentTimestamp(JSON.stringify(config));
    } finally {
      doc.free();
    }
    const request = wasm.documentTimestampRequest(prepared, options.hash);
    const answer = await ask(request);
    return wasm.completeDocumentTimestamp(prepared, answer);
  }

  /**
   * Raises a freshly signed (B-B) PDF to `level`, as the native SDKs do inside one call: a
   * signature time-stamp when `tsa` or `tsaUrl` is given (required for B-T and B-LTA), /DSS for B-LT and
   * B-LTA (or `ltv: true`), and a document time-stamp for B-LTA (`timestamp`: its hash, field
   * and reserved size).
   */
  async function upgradeSignature(pdf, level, options = {}) {
    const lvl = normalizeLevel(level);
    const tsaUrl = options.tsaUrl ?? options.tsa_url;
    const tsa = options.tsa;
    if ((lvl === 'B-T' || lvl === 'B-LTA') && !hasTsa(options)) throw new Error(`NexPDF: level ${lvl} needs tsaUrl (or a tsa function)`);
    let bytes = u8(pdf);
    if (hasTsa(options)) bytes = await timestampSignature(bytes, { ...options, tsaUrl, tsa });
    if (lvl === 'B-LT' || lvl === 'B-LTA' || options.ltv) bytes = await addLtvOnline(bytes, options);
    if (lvl === 'B-LTA') {
      // The document time-stamp takes its own settings (`timestamp`: hash, field, reserved) and only the
      // transport of the call: the signature's `field` and `reserved` must not reach it, or a DocTimeStamp
      // field would be created with the signature field's name.
      bytes = await timestampDocument(bytes, { ...options.timestamp, tsaUrl, tsa, fetch: options.fetch, headers: options.headers, ltv: false });
    }
    return bytes;
  }

  /** Engine options without the ones done here, with room for a later time-stamp. */
  function engineOptions(options, timestamped) {
    const rest = { ...options };
    for (const k of [...NETWORK_OPTIONS, 'tsaUrl', 'fetch', 'headers', 'maxRounds', 'hash']) delete rest[k];
    if (timestamped && rest.reserved == null) rest.reserved = DEFAULT_RESERVED;
    return Object.keys(rest).length ? JSON.stringify(rest) : undefined;
  }

  /**
   * Signs `doc` (a WasmDocument) with a PKCS#12 identity at `options.level` (default B-B):
   * the `nexpdf_sign_pkcs12` options, with the network part done by `fetch`.
   */
  async function signPkcs12Online(doc, p12, password, options = {}) {
    const timestamped = hasTsa(options);
    const signed = doc.signPkcs12(u8(p12), password, engineOptions(options, timestamped));
    return upgradeSignature(signed, options.level, options);
  }

  /**
   * External signing, step 3, at `options.level`: `algorithm` 'rsa' (default) or 'ecdsa'.
   * Prepared documents already have room for the time-stamp.
   */
  async function completeExternalSignatureOnline(prepared, cert, signature, options = {}) {
    const { algorithm = 'rsa', ...rest } = options;
    const alg = algorithm === 'ecdsa' || algorithm === 1 ? 1 : 0;
    const signed = wasm.completeExternalSignature(u8(prepared), u8(cert), u8(signature), alg, engineOptions(rest, false));
    return upgradeSignature(signed, rest.level, rest);
  }

  return { timestampSignature, addLtvOnline, timestampDocument, upgradeSignature, signPkcs12Online, completeExternalSignatureOnline };
}
