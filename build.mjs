import { build } from 'esbuild';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
await mkdir('assets',{recursive:true});
await build({entryPoints:['src/app.js','src/embedding-worker.js'],outdir:'assets',bundle:true,format:'esm',minify:true,legalComments:'eof',platform:'browser'});
// WASM stays beside the worker, so static hosts need no inference CDN or API key.
for(const name of ['ort-wasm-simd-threaded.jsep.mjs','ort-wasm-simd-threaded.jsep.wasm']){
  await copyFile('node_modules/onnxruntime-web/dist/'+name,'assets/'+name);
}

for(const name of ['app.js','embedding-worker.js','ort-wasm-simd-threaded.jsep.mjs']){
  const file='assets/'+name;
  await writeFile(file,(await readFile(file,'utf8')).replace(/[ \t]+$/gm,''));
}
