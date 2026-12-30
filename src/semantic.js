export function browserEmbedder(settings,onProgress=()=>{}){
  let worker,counter=0,active=null,queued=null;const cache=new Map();
  const dispatch=()=>{
    if(active||!queued)return;
    active=queued;queued=null;
    worker.postMessage({id:active.id,text:(settings.query_prefix??'')+active.text,settings});
  };
  return text=>{
    if(cache.has(text))return cache.get(text);
    if(!worker){
      worker=new Worker(new URL('../assets/embedding-worker.js',import.meta.url),{type:'module'});
      worker.onmessage=({data})=>{
        if(data.progress!==undefined){onProgress(data);return;}
        if(!active||active.id!==data.id)return;
        data.error?active.reject(new Error(data.error)):active.resolve(data.vector);
        active=null;dispatch();
      };
      worker.onerror=()=>{
        const error=new Error('Could not load the AI search worker');active?.reject(error);queued?.reject(error);
        active=queued=null;worker.terminate();worker=null;cache.clear();
      };
    }
    const id=++counter;
    const result=new Promise((resolve,reject)=>{
      if(queued)queued.reject(new Error('Superseded AI query'));
      queued={id,text,resolve,reject};dispatch();
    });
    cache.set(text,result);result.catch(()=>cache.delete(text));
    if(cache.size>100)cache.delete(cache.keys().next().value);
    return result;
  };
}
