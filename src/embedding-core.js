// Shared inference contract for Node (Flask worker) and browser Web Worker.
import { pipeline, env } from '@huggingface/transformers';
export async function createEmbedder(settings,{cacheDir,wasmPaths,progress}={}){
  env.allowLocalModels=false;
  if(settings.model_base_url){env.remoteHost=settings.model_base_url;env.remotePathTemplate='{model}/{revision}/';}
  if(cacheDir)env.cacheDir=cacheDir;
  if(wasmPaths)env.backends.onnx.wasm.wasmPaths=wasmPaths;
  env.backends.onnx.wasm.numThreads=1;
  env.backends.onnx.wasm.proxy=false;
  const extractor=await pipeline('feature-extraction',settings.model,{
    revision:settings.revision,dtype:settings.dtype,device:typeof window==='undefined'&&typeof process!=='undefined'?'cpu':'wasm',
    session_options:{intraOpNumThreads:2,interOpNumThreads:1},progress_callback:progress,
  });
  extractor.tokenizer.model_max_length=512;
  return async text=>{
    const output=await extractor(text,{pooling:'mean',normalize:true,truncation:true,max_length:512});
    const vector=Array.from(output.data);
    const dim=Number(settings.dimensions)||1024;
    if(vector.length!==dim||vector.some(v=>!Number.isFinite(v)))throw new Error(`Expected a finite ${dim}-dimensional embedding vector`);
    return vector;
  };
}
