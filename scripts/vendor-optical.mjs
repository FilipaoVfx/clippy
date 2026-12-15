// Commit these assets because Cloudflare Pages serves public/ without a build.
import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const vendor = new URL('../public/vendor/', import.meta.url);
const require = createRequire(import.meta.url);

await mkdir(vendor, { recursive: true });
await build({
  absWorkingDir: root,
  stdin: {
    contents: [
      "export { prepareZXingModule, writeBarcode, readBarcodes } from 'zxing-wasm';",
      "export { default as initRaptorQ, Encoder, Decoder } from 'raptorq';",
    ].join('\n'),
    resolveDir: root,
  },
  outfile: fileURLToPath(new URL('optical.min.js', vendor)),
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2020',
  banner: { js: '/* zxing-wasm and RaptorQ · license information in optical-LICENSE.txt */' },
});
await Promise.all([
  copyFile(require.resolve('zxing-wasm/full/zxing_full.wasm'), new URL('zxing_full.wasm', vendor)),
  copyFile(new URL('../node_modules/raptorq/raptorq_bg.wasm', import.meta.url), new URL('raptorq_bg.wasm', vendor)),
]);
