'use strict';
const VERSION="8f66a0a7c17b";
const SHELL='history-shell-'+VERSION,CHAPTER='history-chapter-48793586d514';
const CORE=["index.html","manifest.webmanifest","offline-assets.json","styles.css?v=c792d4d0cf7d","glass.js?v=4d2a96934260","story.js?v=782f37a6c3c4","app.js?v=4f813c54a9d3","storage.js?v=7ae57cab11fa","offline.js?v=afda2c7f7bfe","vendor/simple-liquid-glass/liquid-glass-6.0.0.js","icons/history-icon-v1-192.png","icons/history-icon-v1-512.png","icons/history-icon-v1-180.png","icons/history-icon-v1-32.png"];
const CHAPTER_ASSETS=["assets/scene-01-eede2942e0.webp","assets/scene-02-4239395245.webp","assets/scene-03-5733dda75a.webp","assets/scene-04-416dfa76c7.webp","assets/scene-05-b0b81c550a.webp","assets/scene-06-109b9a2766.webp","assets/scene-07-849ed176e6.webp","assets/scene-08-5c9cd25779.webp","assets/scene-09-58c9550c00.webp","assets/scene-10-bf313e9893.webp","assets/scene-11-b7597059dd.webp","assets/scene-12-57b6f1d3e2.webp","assets/scene-13-a61ff26f38.webp","assets/scene-14-7f1db92953.webp","assets/scene-15-03067b2ee9.webp","assets/scene-16-bcd9f55a3c.webp","assets/scene-17-c6bbbb8308.webp","assets/scene-18-76d254a50b.webp","assets/scene-19-2287efdbfc.webp","assets/scene-20-51902d5e55.webp","assets/scene-21-12c2c1b3a5.webp","assets/scene-22-91c9ce47ea.webp","assets/scene-23-8054d8d1c5.webp","assets/scene-24-c15928424d.webp","assets/scene-25-47e1417a54.webp","assets/scene-26-908ddd9c1e.webp","assets/scene-27-655b3cff98.webp","assets/scene-28-bce83da698.webp","assets/scene-29-1714d3dbc8.webp","assets/scene-30-e708d29654.webp","assets/three-years-v1-f935f026a7.webp","assets/portrait-4fc27f88b9.webp","assets/naval-81dcb9891a.webp","assets/submarine-d60793c680.webp","assets/cover-v1-737935930f.webp","assets/map-v1-4d37c1c241.webp","assets/uniform-e956d925dc.webp"];
self.addEventListener('install',event=>event.waitUntil(caches.open(SHELL).then(cache=>cache.addAll(CORE))));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  // The chapter artwork did not change; reuse its existing download and current shell resources.
  try{
    if(await caches.has(CHAPTER)){
      const chapter=await caches.open(CHAPTER),scope=self.registration.scope;
      const saved=await Promise.all(CHAPTER_ASSETS.map(path=>chapter.match(new URL(path,scope))));
      if(saved.some(Boolean)){
        const shell=await caches.open(SHELL);
        for(const path of CORE){
          const url=new URL(path,scope),response=await shell.match(url);
          if(response)await chapter.put(url,response);
        }
      }
    }
  }catch{/* Existing artwork remains readable if the optional shell copy fails. */}
  await self.clients.claim();
})()));
self.addEventListener('message',event=>{if(event.data?.type==='ACTIVATE')self.skipWaiting();});
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==self.location.origin||!url.href.startsWith(self.registration.scope))return;
  const isChapter=CHAPTER_ASSETS.some(path=>new URL(path,self.registration.scope).href===url.href);
  if(url.pathname.endsWith('/offline-assets.json')){event.respondWith(fetch(request).catch(async()=>await (await caches.open(SHELL)).match(request)||Response.error()));return;}
  if(request.mode==='navigate'){
    event.respondWith(fetch(request).catch(async()=>await (await caches.open(SHELL)).match(new URL('index.html',self.registration.scope))||Response.error()));return;
  }
  event.respondWith((async()=>{
    const cache=await caches.open(isChapter?CHAPTER:SHELL),cached=await cache.match(request);
    if(cached)return cached;
    const chapterCopy=await (await caches.open(CHAPTER)).match(request);if(chapterCopy)return chapterCopy;
    try{return await fetch(request);}catch{return Response.error();}
  })());
});
