'use strict';
const VERSION="46b8a45aa4d1";
const SHELL='history-shell-'+VERSION,CHAPTER='history-chapter-48793586d514';
const CORE=["index.html","chapter-2.html","manifest.webmanifest","offline-assets.json","styles.css?v=7f59a3f64934","story.js?v=782f37a6c3c4","chapter2.js?v=fa31618d30d5","app.js?v=ac20110f3036","storage.js?v=7ae57cab11fa","offline.js?v=afda2c7f7bfe","icons/history-icon-v1-192.png","icons/history-icon-v1-512.png","icons/history-icon-v1-180.png","icons/history-icon-v1-32.png"];
const UI_ART=["ui/cover-compact-a8e4d2c0c0.webp","ui/episode-1-thumb-19b8a5c26e.webp","ui/episode-2-thumb-9bfd8bc82c.webp","ui/episode-3-thumb-772b3ac758.webp","ui/episode-4-thumb-67d5eb5684.webp"];
CORE.push(...UI_ART);
const CHAPTER_ASSETS=["assets/scene-01-eede2942e0.webp","assets/scene-02-4239395245.webp","assets/scene-03-5733dda75a.webp","assets/scene-04-416dfa76c7.webp","assets/scene-05-b0b81c550a.webp","assets/scene-06-109b9a2766.webp","assets/scene-07-849ed176e6.webp","assets/scene-08-5c9cd25779.webp","assets/scene-09-58c9550c00.webp","assets/scene-10-bf313e9893.webp","assets/scene-11-b7597059dd.webp","assets/scene-12-57b6f1d3e2.webp","assets/scene-13-a61ff26f38.webp","assets/scene-14-7f1db92953.webp","assets/scene-15-03067b2ee9.webp","assets/scene-16-bcd9f55a3c.webp","assets/scene-17-c6bbbb8308.webp","assets/scene-18-76d254a50b.webp","assets/scene-19-2287efdbfc.webp","assets/scene-20-51902d5e55.webp","assets/scene-21-12c2c1b3a5.webp","assets/scene-22-91c9ce47ea.webp","assets/scene-23-8054d8d1c5.webp","assets/scene-24-c15928424d.webp","assets/scene-25-47e1417a54.webp","assets/scene-26-908ddd9c1e.webp","assets/scene-27-655b3cff98.webp","assets/scene-28-bce83da698.webp","assets/scene-29-1714d3dbc8.webp","assets/scene-30-e708d29654.webp","assets/three-years-v1-f935f026a7.webp","assets/portrait-4fc27f88b9.webp","assets/naval-81dcb9891a.webp","assets/submarine-d60793c680.webp","assets/cover-v1-737935930f.webp","assets/map-v1-4d37c1c241.webp","assets/uniform-e956d925dc.webp"];
const chapterPrefix='history-chapter-';
const scoped=path=>new URL(path,self.registration.scope).href;
const chapterFile=path=>typeof path==='string'&&/^assets\/[a-z0-9-]+-[a-f0-9]{10}\.webp$/i.test(path);
const chapterURLs=new Set(CHAPTER_ASSETS.map(scoped));

// A saved chapter is a complete set of artwork, not just an old cache name.
async function savedArtwork(cache){
  const response=await cache.match(scoped('offline-assets.json'));
  if(!response)return [];
  try{
    const {assets}=await response.json();
    return Array.isArray(assets)?assets.filter(chapterFile).map(scoped):[];
  }catch{return [];}
}
async function stageChapterUpdate(){
  const names=(await caches.keys()).filter(name=>name.startsWith(chapterPrefix));
  if(!names.length)return;
  const sources=await Promise.all(names.map(name=>caches.open(name)));
  const available=new Map();
  let hadCompleteEdition=false;
  for(const cache of sources){
    const urls=new Set((await cache.keys()).map(request=>request.url));
    const artwork=await savedArtwork(cache);
    if(artwork.length&&artwork.every(url=>urls.has(url)))hadCompleteEdition=true;
    for(const url of chapterURLs)if(urls.has(url)&&!available.has(url))available.set(url,cache);
  }
  const current=await caches.open(CHAPTER);
  for(const url of chapterURLs){
    if(await current.match(url))continue;
    const source=available.get(url);
    const saved=source&&await source.match(url);
    if(saved){await current.put(url,saved);continue;}
    if(hadCompleteEdition){
      // Do not install a worker that makes a complete offline edition unreadable.
      // Keep old caches untouched; a failed network or quota check leaves the old worker active.
      const response=await fetch(url,{cache:'reload'});
      if(!response.ok||response.type==='opaque')throw Error('offline chapter update incomplete');
      await current.put(url,response);
    }
  }
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const shell=await caches.open(SHELL);
  // UI artwork URLs include content hashes. Reuse an image just fetched by
  // the page, even on hosts that mark otherwise cacheable images max-age=0.
  await shell.addAll(CORE.map(path=>new Request(scoped(path),{cache:UI_ART.includes(path)?'force-cache':'reload'})));
  const manifest=await shell.match(scoped('offline-assets.json'));
  const {cache,assets}=await manifest.json();
  if(cache!==CHAPTER||!Array.isArray(assets)||![...CORE,...CHAPTER_ASSETS].every(path=>assets.includes(path)))throw Error('incomplete application release');
  await stageChapterUpdate();
})()));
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
  const isChapter=chapterURLs.has(url.href);
  if(url.pathname.endsWith('/offline-assets.json')){event.respondWith(fetch(request).catch(async()=>await (await caches.open(SHELL)).match(request)||Response.error()));return;}
  if(request.mode==='navigate'){
    event.respondWith(fetch(request).catch(async()=>await (await caches.open(SHELL)).match(url.pathname===new URL('chapter-2.html',self.registration.scope).pathname?scoped('chapter-2.html'):scoped('index.html'))||Response.error()));return;
  }
  event.respondWith((async()=>{
    const cache=await caches.open(isChapter?CHAPTER:SHELL),cached=await cache.match(request);
    if(cached)return cached;
    const chapterCopy=await (await caches.open(CHAPTER)).match(request);if(chapterCopy)return chapterCopy;
    try{return await fetch(request);}catch{return Response.error();}
  })());
});
