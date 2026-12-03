// NexPdfViewer's lifecycle without a browser (MOB-17): a command waiting for a viewer that never gets ready
// fails after readyTimeout, destroy() rejects what waits, and applyLiveProps applies only what changed.
//   node --experimental-transform-types --test tests/viewer-lifecycle.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

const posted = [];
let listener = null;
globalThis.location = { href: 'http://app.test/' };
globalThis.window = { addEventListener: (_t, fn) => { listener = fn; }, removeEventListener: () => { listener = null; } };
const iframe = () => ({ style: {}, setAttribute() {}, remove() {}, contentWindow: { postMessage: (m) => posted.push(m) } });
globalThis.document = { createElement: iframe, querySelector: () => null };
const { NexPdfViewer, applyLiveProps } = await import('../src/index.ts');
const container = () => ({ innerHTML: '', appendChild() {} });

test('a command on a viewer that never becomes ready times out', async () => {
  const v = new NexPdfViewer({ container: container(), serverUrl: 'http://127.0.0.1:1', readyTimeout: 40 });
  await assert.rejects(v.setMode('reader'), /not ready within/);
  v.destroy();
});

test('destroy() rejects commands waiting for the viewer, and later ones', async () => {
  const v = new NexPdfViewer({ container: container(), serverUrl: 'http://127.0.0.1:1', readyTimeout: 0 });
  const waiting = v.goToPage(2);
  const ready = v.ready();
  v.destroy();
  await assert.rejects(waiting, /destroyed/);
  await assert.rejects(ready, /destroyed/);
  await assert.rejects(v.getState(), /destroyed/);
  v.destroy(); // twice is fine
});

test('applyLiveProps applies only the props that changed', async () => {
  const calls = [];
  const viewer = {
    setTheme: async (x) => calls.push(['theme', x]),
    setLanguage: async (x) => calls.push(['language', x]),
    setMode: async (x) => calls.push(['mode', x]),
    activateLicense: async (x) => calls.push(['license', x]),
  };
  await applyLiveProps(viewer, { theme: 'light', language: 'en' }, { theme: 'dark', language: 'en', initialMode: 'reader', licenseKey: 'k' });
  assert.deepEqual(calls.sort(), [['license', 'k'], ['mode', 'reader'], ['theme', 'dark']]);
  calls.length = 0;
  await applyLiveProps(viewer, { theme: 'dark' }, { theme: undefined });
  assert.deepEqual(calls, [], 'a prop that became undefined keeps its value');
});
