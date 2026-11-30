import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

// --release (used when packing for npm) minifies and drops sourcemaps.
const release = process.argv.includes('--release');
const out = 'dist/www';
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

await build({
  entryPoints: { runtime: 'src/page-runtime/index.ts' },
  bundle: true,
  format: 'esm',
  splitting: true,
  platform: 'browser',
  target: 'es2022',
  outdir: out,
  chunkNames: 'chunks/[name]-[hash]',
  sourcemap: !release,
  minify: release || process.env.MINIFY === '1',
  logLevel: 'warning',
});

await cp('src/page-runtime/index.html', `${out}/index.html`);

// Ship ONNX Runtime Web's Wasm so Transformers.js does not fetch it from a CDN.
const require = createRequire(import.meta.url);
const transformersDir = path.dirname(require.resolve('@huggingface/transformers'));
const ortDist = path.join(path.dirname(createRequire(transformersDir + '/').resolve('onnxruntime-web')), '');
await mkdir(`${out}/ort`, { recursive: true });
for (const f of ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']) {
  await cp(path.join(ortDist, f), `${out}/ort/${f}`);
}
console.log('page runtime built into', out);

// Ship the example suites' data next to dist/suites/index.js (CC0-1.0).
const suitesOut = 'dist/suites/data';
await rm(suitesOut, { recursive: true, force: true });
for (const name of ['sentiment', 'summarization', 'extraction', 'translation', 'triage']) {
  await mkdir(`${suitesOut}/${name}`, { recursive: true });
  for (const f of ['data.jsonl', 'schema.json']) {
    await cp(`../../suites/${name}/${f}`, `${suitesOut}/${name}/${f}`).catch((err) => {
      if (err.code !== 'ENOENT') throw err;
    });
  }
}
await cp('../../suites/LICENSE', `${suitesOut}/LICENSE`);
console.log('example suites copied into', suitesOut);
