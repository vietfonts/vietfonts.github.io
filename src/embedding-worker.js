import { createEmbedder } from './embedding-core.js';
let embedder,key;
self.onmessage=async({data})=>{
  try{
    const next=JSON.stringify(data.settings);
    if(key!==next){
      key=next;
      embedder=createEmbedder(data.settings,{
        wasmPaths:new URL('./',self.location.href).href,
        progress:event=>{if(event.status==='progress')self.postMessage({progress:Math.round(event.progress??0),file:event.file});},
      }).catch(error=>{key=null;throw error;});
    }
    const vector=await (await embedder)(data.text);
    self.postMessage({id:data.id,vector});
  }catch(error){self.postMessage({id:data.id,error:error.message});}
};
