// The in-browser engine API (src/engine.ts) run under Node.js, which strips the TypeScript.
//   npm run build:wasm   (or wasm-pack … --dev --target web)
//   node --experimental-transform-types tests/engine.test.mjs
// The engine's license check binds keys to web host names; without a key only viewing is tested.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import init from '../wasm/nexpdf.js';
import { loadNexPdf } from '../src/engine.ts';

const fixture = (name) => new Uint8Array(readFileSync(new URL(`../../nodejs/test/fixtures/${name}`, import.meta.url)));

// Browsers fetch the module; here it is handed over as bytes, then loadNexPdf reuses it.
await init({ module_or_path: readFileSync(new URL('nexpdf_bg.wasm', import.meta.resolve('../wasm/nexpdf.js'))) });
const nex = await loadNexPdf();
console.log('NexPDF', nex.version(), nex.licenseStatus().state);

const doc = nex.PdfDocument.fromBytes(fixture('contrato.pdf'));
assert.equal(doc.pageCount, 3);
assert.ok(doc.render(0, { dpi: 30 }).length > 100);
assert.ok(Array.isArray(doc.pageLabels().labels));
assert.ok(doc.trimMemory() >= 0);
assert.ok(doc.memoryUsage() > 0);

const locked = fixture('locked.pdf');
assert.throws(() => nex.PdfDocument.fromBytes(locked), (e) => e.passwordRequired && !e.wrongPassword);
assert.throws(() => nex.PdfDocument.fromBytes(locked, { password: 'errada' }), (e) => e.wrongPassword);
assert.equal(nex.PdfDocument.fromBytes(locked, { password: 'segredo' }).pageCount, 3);

assert.equal(nex.detectKind(fixture('book.epub')), 'ebook');
assert.equal(nex.detectKind(fixture('comic.cbz')), 'ebook');
assert.equal(nex.detectKind(fixture('office.docx')), 'office');
// Converting needs the conversion module: without a key it fails with a license error, not an Office one.
if (nex.licenseStatus().state === 'unlicensed') {
  assert.throws(() => nex.PdfDocument.fromBytes(fixture('book.epub')), /license/);
} else {
  assert.ok(nex.PdfDocument.fromBytes(fixture('book.epub')).pageCount >= 1);
  assert.equal(nex.PdfDocument.fromEbook(fixture('comic.cbz')).pageCount, 2);
  assert.match(new TextDecoder('latin1').decode(doc.toLinearizedBytes().subarray(0, 1024)), /\/Linearized/);
}
console.log('ok');
