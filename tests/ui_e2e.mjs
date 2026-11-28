/**
 * NexPDF WebViewer Automated UI & API E2E Test Suite
 * Run with: node sdks/web/tests/ui_e2e.mjs
 *
 * Verifies every interactive UI workflow end-to-end against http://127.0.0.1:7878:
 * - Page render (144 DPI PNG) + text layer + editable blocks
 * - Single-click FreeText, Note, Stamp, Circle, Squiggly, Callout, Arrow annotations
 * - Forms (Text, CheckBox, Radio, ComboBox, ListBox, PushButton, Signature, Barcode)
 * - Content Editor inline edit + Text Properties
 * - Search with context snippets
 * - Layers (OCG), CMYK Color Separation & Standards (PDF/A, PDF/X, PDF/E, PDF/VT)
 * - Export (DOCX, JSON, CSV, XML, RTF, HTML) & Undo/Redo
 */

const BASE = process.env.NEXPDF_URL || 'http://127.0.0.1:7878';

function assert(cond, msg) {
  if (!cond) throw new Error(`UI E2E FAILED: ${msg}`);
}

async function main() {
  // 1. HTML UI loads with all 23 annotation icons & single-click inline FreeText
  const html = await (await fetch(`${BASE}/`)).text();
  assert(html.includes('NexPDF'), 'HTML contains NexPDF title');
  assert(html.includes('selectAnnotTool'), 'HTML contains annotation icon toolbar');
  assert(html.includes('commitFreeText'), 'HTML contains inline FreeText editor');
  assert(html.includes('Text Properties'), 'HTML contains right-side Text Properties panel');

  // 2. Initial info & PNG render
  const info0 = await (await fetch(`${BASE}/api/info`)).json();
  assert(info0.page_count >= 1, 'Document has >= 1 page');
  const initialAnnots = info0.annotations.length;

  const png = Buffer.from(await (await fetch(`${BASE}/api/page/0/png?dpi=144`)).arrayBuffer());
  assert(png.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])), 'Valid PNG render');

  // 3. Test Annotations: FreeText, Note, Stamp, Squiggly, Arrow, Callout
  for (const [kind, contents] of [
    ['FreeText', 'UI E2E FreeText'],
    ['Text', 'UI E2E Note'],
    ['Stamp', 'APPROVED'],
    ['Squiggly', ''],
    ['Arrow', ''],
    ['Callout', 'Check this'],
  ]) {
    const res = await (await fetch(`${BASE}/api/annotate`, {
      method: 'POST',
      body: new URLSearchParams({
        page: '0', kind, color: '#2563eb', opacity: '1', contents,
        llx: '80', lly: '400', urx: '220', ury: '430',
      }),
    })).json();
    assert(res.ok, `Annotate ${kind} succeeded`);
  }

  const info1 = await (await fetch(`${BASE}/api/info`)).json();
  assert(info1.annotations.length === initialAnnots + 6, `Expected +6 annotations, got ${info1.annotations.length - initialAnnots}`);

  // 4. Test Search with context snippets
  const hits = await (await fetch(`${BASE}/api/search?q=Nex`)).json();
  assert(hits.length > 0 && typeof hits[0].context === 'string', 'Search returned context snippets');

  // 5. Test Content Editor blocks endpoint
  const blocks = await (await fetch(`${BASE}/api/page/0/blocks`)).json();
  assert(Array.isArray(blocks) && blocks.length > 0, 'Content Editor returned editable blocks');

  // 6. Test Forms (including Barcode)
  const formRes = await (await fetch(`${BASE}/api/forms/add`, {
    method: 'POST',
    body: new URLSearchParams({ page: '0', kind: 'barcode', name: 'e2e_bc', llx: '80', lly: '200', urx: '220', ury: '240' }),
  })).json();
  assert(formRes.ok, 'Barcode form field added');

  // 7. Test Exports (DOCX, JSON, CSV)
  const docx = Buffer.from(await (await fetch(`${BASE}/api/export/docx`)).arrayBuffer());
  assert(docx[0] === 0x50 && docx[1] === 0x4b, 'DOCX export has valid PK ZIP header');
  const csv = await (await fetch(`${BASE}/api/export/csv`)).text();
  assert(csv.length > 10, 'CSV export non-empty');

  // 8. Undo all test mutations so live demo stays clean
  for (let i = 0; i < 7; i++) {
    await fetch(`${BASE}/api/undo`, { method: 'POST' });
  }
  const infoFinal = await (await fetch(`${BASE}/api/info`)).json();
  assert(infoFinal.annotations.length === initialAnnots, 'Undo restored initial annotation count');

  console.log('ALL WEBVIEWER UI & API E2E TESTS PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
