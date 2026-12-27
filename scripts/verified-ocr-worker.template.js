/* Classic worker adapter around the unchanged pinned Tesseract.js vendor
 * worker. OCR_MODELS is generated from the reviewed build manifest. */
(() => {
  'use strict';
  const base=new URL('./',self.location.href);
  const langBase=new URL('lang/',base);
  const modelURLs=new Map(Object.entries(OCR_MODELS.models).map(([id,model])=>[new URL(id+'.traineddata.gz',langBase).href,model]));
  // Separate namespace from the application's versioned service-worker
  // caches. Each app subpath and actual model version is independent.
  const cacheName='more-food-verified-ocr:'+base.href+':'+OCR_MODELS.version;
  const originFetch=self.fetch.bind(self);
  const originImport=self.importScripts.bind(self);
  const inflight=new Map();

  async function readBounded(stream,limit){
    if(!stream)throw new Error('Missing OCR model body');
    const reader=stream.getReader(),chunks=[];
    let total=0;
    try{
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        total+=value.byteLength;
        if(total>limit)throw new Error('OCR model exceeds pinned size');
        chunks.push(value);
      }
      const bytes=new Uint8Array(total);let offset=0;
      for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
      return bytes;
    }finally{
      await reader.cancel().catch(()=>undefined);
      reader.releaseLock();
    }
  }
  async function verifyBody(response,model,url){
    if(!response.ok||response.status!==200||response.redirected||
      (response.url&&response.url!==url)||['opaque','opaqueredirect'].includes(response.type)||
      /text\/html/i.test(response.headers.get('Content-Type')||''))throw new Error('Invalid OCR model response');
    const limit=model.rawBytes+65536;
    if(Number(response.headers.get('Content-Length'))>limit)throw new Error('OCR model exceeds pinned size');
    const wire=await readBounded(response.body,limit);
    // Some HTTP servers decode Content-Encoding gzip before JavaScript sees
    // the response. The pinned digest is of the actual raw model in either case.
    const raw=wire[0]===0x1f&&wire[1]===0x8b
      ?await readBounded(new Blob([wire]).stream().pipeThrough(new DecompressionStream('gzip')),model.rawBytes)
      :wire;
    if(raw.byteLength!==model.rawBytes)throw new Error('OCR model raw size mismatch');
    const digest=Array.from(new Uint8Array(await self.crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');
    if(digest!==model.sha256)throw new Error('OCR model SHA256 mismatch');
    return {wire,raw};
  }
  async function verifiedModel(url,model,signal){
    if(signal?.aborted)throw new Error('OCR model request cancelled');
    let cache;
    try{cache=await self.caches?.open(cacheName);}catch{/* Cache unavailable: online OCR still works. */}
    if(cache){
      try{
        const stored=await cache.match(url);
        if(stored){
          const {raw}=await verifyBody(stored,model,url);
          if(!signal?.aborted)return raw;
        }
      }catch{
        // Never use corrupt cached bytes. Request this selected model once.
        try{await cache.delete(url);}catch{/* Avoid blocking online fallback. */}
      }
    }
    if(signal?.aborted)throw new Error('OCR model request cancelled');
    const controller=new AbortController(),abort=()=>controller.abort();
    if(signal?.aborted)abort();
    signal?.addEventListener('abort',abort,{once:true});
    const timeout=setTimeout(abort,90000);
    try{
      const request=cache=>originFetch(url,{method:'GET',mode:'same-origin',credentials:'omit',referrerPolicy:'no-referrer',
        redirect:'error',cache,signal:controller.signal});
      const first=await request('no-store');
      let verified;
      try{verified=await verifyBody(first,model,url);}
      catch(error){
        // The service worker may return a corrupt optional-cache entry on
        // the first read. Retry exactly this pinned URL once, with explicit
        // reload. Network errors, redirects and cancellation never retry.
        if(controller.signal.aborted||!first.ok||first.status!==200||first.redirected||
          (first.url&&first.url!==url)||['opaque','opaqueredirect'].includes(first.type))throw error;
        verified=await verifyBody(await request('reload'),model,url);
      }
      const {wire,raw}=verified;
      if(controller.signal.aborted)throw new Error('OCR model request cancelled');
      if(cache){
        // Cache only the downloaded verified model bytes, not photos or text.
        try{await cache.put(url,new Response(wire,{headers:{'Content-Type':'application/octet-stream'}}));}catch{/* Storage quota: use this verified model online. */}
      }
      return raw;
    }finally{
      clearTimeout(timeout);signal?.removeEventListener('abort',abort);controller.abort();
    }
  }
  self.fetch=async(input,init)=>{
    const request=new Request(input,init);
    const url=new URL(request.url);
    if(url.origin!==base.origin||request.method!=='GET')throw new Error('OCR requires same-origin read-only assets');
    const model=modelURLs.get(url.href);
    if(model){
      if(request.method!=='GET')throw new Error('Invalid OCR model request');
      let pending=inflight.get(url.href);
      if(!pending){
        pending=verifiedModel(url.href,model,request.signal).finally(()=>inflight.delete(url.href));
        inflight.set(url.href,pending);
      }
      // Vendor supports raw traineddata as well as gzip (checks its magic).
      return new Response(await pending,{headers:{'Content-Type':'application/octet-stream'}});
    }
    if(url.href.startsWith(langBase.href))throw new Error('Unknown OCR model');
    if(!url.href.startsWith(base.href)&&url.protocol!=='blob:')throw new Error('OCR asset outside approved scope');
    return originFetch(request);
  };
  self.importScripts=(...paths)=>{
    for(const path of paths){
      const url=new URL(path,base);
      if(url.origin!==base.origin||!url.href.startsWith(base.href))throw new Error('OCR script outside approved scope');
    }
    return originImport(...paths);
  };
  self.importScripts(new URL('worker.min.js',base).href);
})();
