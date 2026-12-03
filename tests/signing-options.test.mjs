// MOB-10: the signature's own options must not reach the document time-stamp of a B-LTA signature.
// A stand-in engine records what the time-stamp is configured with; no WebAssembly, no network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSigning } from '../src/signing.js';

function fakeWasm(seen) {
  const same = (b) => b;
  return {
    signatureTimestampRequest: () => new Uint8Array([1]),
    addSignatureTimestamp: same,
    ltvRequestsJson: () => '[]',
    addLtvWithResponses: same,
    documentTimestampRequest: () => new Uint8Array([2]),
    completeDocumentTimestamp: same,
    WasmDocument: {
      fromBytes: () => ({ prepareDocumentTimestamp: (cfg) => { seen.config = JSON.parse(cfg); return new Uint8Array([3]); }, free() {} }),
    },
  };
}

test('B-LTA: the document time-stamp gets its own field / reserved, not the signature\'s', async () => {
  const seen = {};
  const { upgradeSignature } = createSigning(fakeWasm(seen));
  const tsa = async () => new Uint8Array([9]);
  await upgradeSignature(new Uint8Array([0]), 'B-LTA', { tsa, field: 'Signature1', reserved: 20000, hash: 'sha512', timestamp: { field: 'DocTS', hash: 'sha384', reserved: 8000 } });
  assert.deepEqual(seen.config, { hash: 'sha384', field: 'DocTS', reserved: 8000 });

  const bare = {};
  await createSigning(fakeWasm(bare)).upgradeSignature(new Uint8Array([0]), 'B-LTA', { tsa, field: 'Signature1', reserved: 20000 });
  assert.deepEqual(bare.config, {}, 'with no `timestamp` setting the engine picks its defaults (no field named like the signature)');
});

test('B-LTA: the transport (fetch, headers) still reaches the time-stamp', async () => {
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url, headers: init.headers }); return new Response(new Uint8Array([7])); };
  const { upgradeSignature } = createSigning(fakeWasm({}));
  await upgradeSignature(new Uint8Array([0]), 'B-LTA', { tsaUrl: 'https://tsa.example/ts', fetch, headers: { Authorization: 'Bearer x' }, field: 'Signature1' });
  assert.ok(calls.length >= 2, 'signature and document time-stamps both POSTed');
  for (const c of calls) {
    assert.equal(c.url, 'https://tsa.example/ts');
    assert.equal(c.headers.Authorization, 'Bearer x');
  }
});
