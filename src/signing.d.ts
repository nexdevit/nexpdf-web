// Types of signing.js (the online signing levels shared by the web, Node.js and Electron SDKs).

export type PadesLevel = 'B-B' | 'B-T' | 'B-LT' | 'B-LTA';
type Bytes = Uint8Array | ArrayBuffer;
type FetchLike = (url: string, init: { method: string; headers?: Record<string, string>; body?: Uint8Array }) => Promise<{
  ok: boolean;
  status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export interface NetworkOptions {
  /** Used for every request (default `globalThis.fetch`): a proxy, authentication, timeouts. */
  fetch?: FetchLike;
  /** Extra headers for the time-stamp authority (e.g. `Authorization`). */
  headers?: Record<string, string>;
  /** Rounds of OCSP / CRL / issuer requests for /DSS (default 16). */
  maxRounds?: number;
}

/**
 * Gets a time-stamp: receives the RFC 3161 TimeStampReq (DER) and returns the TSA's
 * TimeStampResp (DER, the HTTP body a TSA answers), or a Promise of it. Throwing (or rejecting)
 * fails the call with "TSA callback failed".
 */
export type TsaFunction = (request: Uint8Array) => Uint8Array | ArrayBuffer | Promise<Uint8Array | ArrayBuffer>;

export interface TimestampOptions extends NetworkOptions {
  /** RFC 3161 time-stamp authority, e.g. `http://timestamp.digicert.com`. */
  tsaUrl?: string;
  /** Gets the time-stamps itself instead of a POST to `tsaUrl` (used when both are given). */
  tsa?: TsaFunction;
  /** Same as `tsaUrl` (the C SDK's option name). */
  tsa_url?: string;
  hash?: 'SHA-256' | 'SHA-384' | 'SHA-512';
}

export interface DocumentTimestampOptions extends TimestampOptions {
  /** Field name (default `Timestamp<n>`). */
  field?: string;
  /** Bytes reserved for the token (default 16384). */
  reserved?: number;
  /** Add /DSS for every earlier signature first (B-LTA, archive renewal). */
  ltv?: boolean;
}

export interface LevelOptions extends TimestampOptions {
  /** Also add /DSS at B-B / B-T. */
  ltv?: boolean;
  /** The B-LTA document time-stamp. */
  timestamp?: { hash?: 'SHA-256' | 'SHA-384' | 'SHA-512'; field?: string; reserved?: number };
}

export interface SignOnlineOptions extends LevelOptions {
  /** Default `B-B`; B-T and B-LTA need `tsaUrl` or `tsa`. */
  level?: PadesLevel | 'B_B' | 'B_T' | 'B_LT' | 'B_LTA';
  name?: string;
  reason?: string;
  location?: string;
  contact?: string;
  field?: string;
  /** Bytes reserved for the signature (default 32768 when it gets a time-stamp). */
  reserved?: number;
  appearance?: { page?: number; rect?: [number, number, number, number]; ink?: string; text?: string };
}

export interface CompleteOnlineOptions extends LevelOptions {
  level?: SignOnlineOptions['level'];
  /** 'rsa' (PKCS#1 v1.5 SHA-256, default) or 'ecdsa' (SHA-256, DER or raw r||s). */
  algorithm?: 'rsa' | 'ecdsa' | 0 | 1;
}

/** Anything with `signPkcs12` (a `WasmDocument`). */
export interface Pkcs12Signer {
  signPkcs12(p12: Uint8Array, password?: string | null, options?: string | null): Uint8Array;
}

export interface OnlineSigning {
  /** B-T: signature time-stamp for the last signature of a signed PDF (before any other change). */
  timestampSignature(pdf: Bytes, options: TimestampOptions): Promise<Uint8Array>;
  /** B-LT: OCSP responses / CRLs / certificates of every signature into /DSS. */
  addLtvOnline(pdf: Bytes, options?: NetworkOptions): Promise<Uint8Array>;
  /** Document time-stamp (with `ltv`: /DSS first, i.e. B-LTA). */
  timestampDocument(pdf: Bytes, options: DocumentTimestampOptions): Promise<Uint8Array>;
  /** Raises a freshly signed B-B PDF to `level`. */
  upgradeSignature(pdf: Bytes, level: PadesLevel | string, options?: LevelOptions): Promise<Uint8Array>;
  /** `nexpdf_sign_pkcs12` at any level. */
  signPkcs12Online(doc: Pkcs12Signer, p12: Bytes, password: string, options?: SignOnlineOptions): Promise<Uint8Array>;
  /** External signing, step 3, at any level. */
  completeExternalSignatureOnline(prepared: Bytes, cert: Bytes, signature: Bytes, options?: CompleteOnlineOptions): Promise<Uint8Array>;
}

/** Binds the online calls to a loaded WebAssembly module. */
export function createSigning(wasm: unknown): OnlineSigning;
