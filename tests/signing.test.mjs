// Online signing levels (PAdES B-T, B-LT, B-LTA) of the in-browser engine, run under Node.js
// against the mock PKI of nexpdf-crypto on 127.0.0.1 (it allows CORS, as a page would need).
// Needs a licensed engine: NEXPDF_LICENSE (a `web` key for host `localhost`) or a module built
// with `npm run build:wasm:test` and run through `npm run test:with-test-module`.
//   node --experimental-transform-types --test tests/signing.test.mjs
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';

import init from '../wasm/nexpdf.js';
import { loadNexPdf } from '../src/engine.ts';

const require = createRequire(import.meta.url);
const { licenseForTests, startMockPki } = require('../../nodejs/test/helpers.cjs');
const { signingSuite } = require('../../nodejs/test/signing-suite.cjs');

await init({ module_or_path: readFileSync(new URL('nexpdf_bg.wasm', import.meta.resolve('../wasm/nexpdf.js'))) });
const nex = await loadNexPdf();
let pki;

if (!licenseForTests(nex.wasm, (key) => nex.activateLicense(key, 'localhost'), 'localhost')) {
  test('online signing', { skip: 'unlicensed: set NEXPDF_LICENSE or build with `npm run build:wasm:test` and use `npm run test:with-test-module`' }, () => {});
} else {
  before(async () => { pki = await startMockPki(); });
  after(() => pki?.close());
  signingSuite(test, () => nex, () => pki);
}
