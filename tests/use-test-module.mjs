// Loads the test build of the engine (`npm run build:wasm:test` -> wasm-test/, with the test-only
// activateTestLicense) in place of wasm/, which only ever holds the module that is published.
//   node --import ./tests/use-test-module.mjs --test tests/signing.test.mjs   (npm run test:with-test-module)
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';

const prod = new URL('../wasm/', import.meta.url).href;
const test = new URL('../wasm-test/', import.meta.url);
if (!existsSync(new URL('nexpdf.js', test))) {
  throw new Error('wasm-test/ has no module: run `npm run build:wasm:test` first');
}
registerHooks({
  resolve(specifier, context, nextResolve) {
    const r = nextResolve(specifier, context);
    return r.url.startsWith(prod) ? { ...r, url: test.href + r.url.slice(prod.length) } : r;
  },
});
