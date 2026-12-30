/* Generated configuration is prepended at build time. No external requests/data. */
const scope = self.registration.scope;
const prefix = 'more-food:' + scope + ':';
const coreCache = prefix + BUILD.version + ':core';
const optionalCache = prefix + BUILD.version + ':optional';
const absolute = path => new URL(path, scope).href;
const coreURLs = new Map(Object.entries(BUILD.core).map(([path, hash]) => [absolute(path), hash]));
const optionalURLs = new Map(Object.entries(BUILD.lazy).map(([path, hashes]) => [absolute(path), hashes]));
const indexURL = absolute('index.html');
async function responseHash(response) {
  const digest=await crypto.subtle.digest('SHA-256',await response.clone().arrayBuffer());
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
async function verifiedCore(url) {
  const response = await fetch(new Request(url,{cache:'reload',redirect:'error'}));
  if (!response.ok || response.status !== 200 || response.type !== 'basic' || response.redirected) throw new Error('Invalid core response');
  const actual=await responseHash(response);
  if(actual!==coreURLs.get(url)) throw new Error('Core digest mismatch: '+url);
  return response;
}
async function coreResponse(url) {
  const cache=await caches.open(coreCache);
  const stored=await cache.match(url);
  if(stored) return stored;
  try {
    const response=await verifiedCore(url);
    try {await cache.put(url,response.clone());}catch{/* quota */}
    return response;
  } catch {return new Response('Ресурс офлайн-версии недоступен. Откройте приложение после восстановления сети.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});}
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(coreCache);
    try {
      // Cache the complete shell or refuse to install. Force fresh HTTP responses.
      const urls=[...coreURLs.keys()];
      for(let i=0;i<urls.length;i+=6){
        const results=await Promise.allSettled(urls.slice(i,i+6).map(async url=>cache.put(url,await verifiedCore(url))));
        const failed=results.find(result=>result.status==='rejected');
        if(failed)throw failed.reason;
      }
    } catch (error) {
      await caches.delete(coreCache);
      throw error;
    }
    // No automatic skipWaiting. A verified release waits for ordinary closure
    // or an explicit single-client update request (below).
  })());
});

// A waiting worker cannot infer whether another window has an unsaved draft.
// Refuse even clean-looking peers, including older/nonresponsive application UI.
// Count the exact entry routes, not the independent nested/root installation.
function appWindow(client) {
  if (client?.type !== 'window') return false;
  const url = new URL(client.url);
  return url.origin === self.location.origin &&
    (url.pathname === new URL(scope).pathname || url.pathname === new URL(indexURL).pathname);
}
self.addEventListener('message', event => {
  if(event.data?.type==='MORE_FOOD_DIAGNOSTIC_BUILD_V2'&&event.ports.length===1){event.ports[0].postMessage({version:BUILD.version,appVersion:BUILD.appVersion,gitCommitSha:BUILD.gitCommitSha});return;}
  if (event.data?.type !== 'MORE_FOOD_ACTIVATE_SINGLE_CLIENT_V1' || event.ports.length !== 1) return;
  const reply = result => event.ports[0].postMessage(result);
  event.waitUntil((async () => {
    try {
      if (!appWindow(event.source) || self.registration.waiting?.state !== 'installed') {
        reply({status:'unavailable'}); return;
      }
      const windows = (await self.clients.matchAll({type:'window',includeUncontrolled:true})).filter(appWindow);
      if (!windows.some(client => client.id === event.source.id)) {
        reply({status:'unavailable'}); return;
      }
      if (windows.length !== 1) {
        reply({status:'blocked',count:windows.length}); return;
      }
      await self.skipWaiting();
      reply({status:'accepted'});
    } catch { reply({status:'unavailable'}); }
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== coreCache && name !== optionalCache) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(scope)) return;
  // Only the app entry point gets the SPA shell; other navigation, e.g. legal
  // documents or unrelated sites, is not rewritten into the app.
  if (request.mode === 'navigate' && (url.pathname === new URL(scope).pathname || url.pathname === new URL(indexURL).pathname)) {
    event.respondWith(coreResponse(indexURL));
    return;
  }
  if (coreURLs.has(url.href)) {
    event.respondWith(coreResponse(url.href));
    return;
  }
  if (!optionalURLs.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(optionalCache);
    const modelBase=absolute('ocr/lang/');
    // Only an exact allowlisted OCR model or the starter dataset may ask
    // for fresh bytes after its independent hash verifier rejects cache.
    const paddleAsset=url.href.startsWith(absolute('ocr/paddle/'))||url.href.startsWith(absolute('food-vision/'));
    const reloadModel=request.cache==='reload'&&(paddleAsset||(url.href.startsWith(modelBase)&&
      /^[a-z0-9_]+\.traineddata\.gz$/.test(url.href.slice(modelBase.length)))||url.href===absolute('data/unitools-recipes-v2.json'));
    if(!reloadModel){
      const stored = await cache.match(request);
      if (stored){
        // Paddle code/imports bypass its fetch wrapper during module loading.
        // Verify executable and cached model bytes at point of use.
        if(!paddleAsset||optionalURLs.get(url.href).includes(await responseHash(stored)))return stored;
        await cache.delete(request);
      }
    }
    try {
      const response = await fetch(new Request(request,{redirect:'error',...(reloadModel?{cache:'reload'}:{})}));
      // Match the exact expected distribution. Gzip models may arrive raw or
      // already decoded by HTTP Content-Encoding; both digests are build-pinned.
      if (!response.ok || response.status !== 200 || response.type !== 'basic' || response.redirected ||
          response.headers.get('content-type')?.toLowerCase().includes('text/html') ||
          !optionalURLs.get(url.href).includes(await responseHash(response))) {
        throw new Error('Invalid optional resource');
      }
      try { await cache.put(request, response.clone()); } catch { /* quota: online use still works */ }
      return response;
    } catch { return new Response('Локальный модуль не загружен. Подключитесь к сети или используйте ручной ввод.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}}); }
  })());
});

// Stage A: presentation only. No persistent worker timer or remote sender.
self.addEventListener('notificationclick', event=>{
  event.notification.close()
  const route=event.notification.data
  if(!route||!['shopping_needed','expiring_today','calorie_deficit','backup_reminder'].includes(route.type)||
     typeof route.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(route.date)||route.date.startsWith('0000-')||
     (route.id!==route.type+':'+route.date&&!(route.type==='backup_reminder'&&route.id==='backup_reminder:first')))return
  const date=new Date(route.date+'T00:00:00Z')
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==route.date)return
  event.waitUntil((async()=>{
    const root=new URL(scope),index=new URL('index.html',scope)
    const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true})
    const existing=clients.find(client=>{
      const url=new URL(client.url)
      return url.origin===root.origin&&(url.pathname===root.pathname||url.pathname===index.pathname)
    })
    if(existing){
      try{await existing.focus();existing.postMessage({kind:'more-food-notification',route:{type:route.type,date:route.date,id:route.id}});return}catch{/* open a local window if focus fails */}
    }
    const target=new URL(scope)
    target.searchParams.set('notificationType',route.type);target.searchParams.set('notificationDate',route.date);target.searchParams.set('notificationId',route.id)
    await self.clients.openWindow(target.href)
  })())
})
