async function json(url){
  const response=await fetch(url,{cache:'no-cache'});
  if(!response.ok)throw new Error(`${response.status}: ${url.pathname}`);
  return response.json();
}
async function cache(action,key,value){
  if(!globalThis.indexedDB)return null;
  const db=await new Promise((resolve,reject)=>{const request=indexedDB.open('fontlab-static',1);request.onupgradeneeded=()=>request.result.createObjectStore('exports');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
  try{return await new Promise((resolve,reject)=>{
    const tx=db.transaction('exports',action==='get'?'readonly':'readwrite');
    const request=action==='get'?tx.objectStore('exports').get(key):tx.objectStore('exports').put(value,key);
    tx.oncomplete=()=>resolve(request.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });}finally{db.close();}
}
export async function loadExport(url,onProgress=()=>{}){
  const manifest=await json(url);
  if(manifest.format!==1||!Array.isArray(manifest.shards)||!manifest.orama_schema)throw new Error('Unsupported Font Lab manifest');
  let cached;try{cached=await cache('get',url.href);}catch{}
  if(cached?.version===manifest.version&&Array.isArray(cached.documents)&&cached.documents.length===manifest.n_fonts&&Array.isArray(cached.taxonomy?.attributes)){
    onProgress('Restoring cached database…');return {manifest,...cached};
  }
  const taxonomy=await json(new URL(manifest.taxonomy,url));
  const pieces=new Array(manifest.shards.length);let cursor=0,complete=0;
  await Promise.all(Array.from({length:Math.min(4,manifest.shards.length)},async()=>{
    while(cursor<manifest.shards.length){const index=cursor++;const shard=manifest.shards[index];pieces[index]=await json(new URL(shard.file,url));
      if(!Array.isArray(pieces[index])||pieces[index].length!==shard.count)throw new Error('Invalid export shard');
      complete+=shard.count;onProgress(`Loading ${complete.toLocaleString()} / ${manifest.n_fonts.toLocaleString()} fonts…`);
    }
  }));
  const documents=pieces.flat();if(documents.length!==manifest.n_fonts)throw new Error('Incomplete font export');
  const entry={version:manifest.version,documents,taxonomy};
  try{await cache('put',url.href,entry);}catch{/* Storage denial/quota never blocks search. */}
  return {manifest,...entry};
}
