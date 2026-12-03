// Every C function of nexpdf.h is reachable from @nexdevit/nexpdf-web/engine, run under Node.js.
//   npm run build:wasm   then   node --experimental-transform-types --test tests/api.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

import init from '../wasm/nexpdf.js';
import * as engine from '../src/engine.ts';

const require = createRequire(import.meta.url);
const { apiProblems } = require('../../nodejs/test/helpers.cjs');

await init({ module_or_path: readFileSync(new URL('nexpdf_bg.wasm', import.meta.resolve('../wasm/nexpdf.js'))) });
const nex = await engine.loadNexPdf();

test('every header function is a named export of the engine module', () => {
  assert.deepEqual(apiProblems(engine, engine.C_FUNCTIONS), []);
});

test('the loaded engine exposes the same through nex.wasm and nex.WasmDocument', () => {
  assert.deepEqual(apiProblems({ ...nex.wasm, WasmDocument: nex.WasmDocument }, engine.C_FUNCTIONS), []);
  assert.equal(nex.WasmDocument, engine.WasmDocument);
});

test('Word / HTML templates, barcodes, OCR models and time-stamps can be reached', () => {
  for (const name of ['templateDocxFill', 'readBarcodesImageJson', 'ocrLoadModel', 'ocrModelsJson', 'ocrUnloadModels', 'addDocumentTimestampBytes', 'documentTimestampRequest', 'completeDocumentTimestamp']) {
    assert.equal(typeof engine[name], 'function', name);
  }
  assert.equal(typeof engine.WasmDocument.templateHtmlToPdf, 'function');
  assert.equal(typeof engine.WasmDocument.templateDocxToPdf, 'function');
  for (const name of ['timestampSignature', 'addLtvOnline', 'timestampDocument', 'upgradeSignature', 'signPkcs12Online', 'completeExternalSignatureOnline']) {
    assert.equal(typeof nex[name], 'function', name);
  }
});
