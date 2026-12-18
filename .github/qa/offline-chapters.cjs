'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {chromium}=require('playwright');
const repo=path.resolve(__dirname,'../..');
const ch2frames=[5,2,2,4];
const prefix='/history-preview/';
const art='assets/ch2-29-02.webp';
async function within(work,ms,label){
 let timer;
 try{return await Promise.race([work,new Promise((_,no)=>{timer=setTimeout(()=>no(Error(label)),ms);})]);}
 finally{clearTimeout(timer);}
}
const types={'.html':'text/html;charset=utf-8','.js':'application/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml'};
function sha(bytes){return createHash('sha256').update(bytes).digest('hex');}
async function serve(initial){
 let root=initial, failPath, gate, requests=[];
 const server=http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://127.0.0.1');
   if(!url.pathname.startsWith(prefix)){res.writeHead(404).end();return;}
   const name=url.pathname.slice(prefix.length)||'index.html';
   requests.push(name);
   const p=path.resolve(root,name);
   assert.ok(p.startsWith(root+'/'));
   if(gate?.path===name){gate.seen();await gate.wait;}
   if(failPath===name){res.writeHead(503).end();return;}
   const b=await fs.readFile(p);
   res.writeHead(200,{'content-type':types[path.extname(p)]||'application/octet-stream','cache-control':'no-store'}).end(b);
  }catch{if(!res.headersSent)res.writeHead(404);res.end();}
 });
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 return {
  url:'http://127.0.0.1:'+server.address().port+prefix,
  use(dir,fail){root=dir;failPath=fail;requests=[];},
  gate(asset){
   let seen,release;
   const hit=new Promise(resolve=>{seen=resolve;});
   const wait=new Promise(resolve=>{release=resolve;});
   gate={path:asset,seen,wait};
   return {hit,release(){gate=null;release();}};
  },
  requests:()=>requests.slice(),
  close(){server.closeAllConnections();return new Promise(ok=>server.close(ok));}
 };
}
const visibleArt=p=>p.waitForFunction(()=>document.querySelector('.film-picture img')?.naturalWidth>0,null,{timeout:10000});
const ready=p=>p.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),null,{timeout:15000});
const selector=(n,attr)=>'[data-offline-chapter="'+n+'"] [data-offline-'+attr+']';
const saved=(p,n)=>p.waitForFunction(sel=>/сохранена/i.test(document.querySelector(sel)?.textContent||''),selector(n,'status'),{timeout:30000});
const downloadButton=(p,n)=>p.locator(selector(n,'download'));
const clearButton=(p,n)=>p.locator(selector(n,'delete'));
async function save(p,n){await downloadButton(p,n).click();await saved(p,n);}
async function digestOnPage(p,route){
 return p.evaluate(async route=>{
  const r=await fetch(route);if(!r.ok)throw Error('response '+r.status);
  const bytes=await crypto.subtle.digest('SHA-256',await r.arrayBuffer());
  return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');
 },route);
}
async function verifyFlow(browser,tmp){
 const srv=await serve(repo);
 const ctx=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
 try{
  const p=await ctx.newPage();await p.goto(srv.url+'#settings');await ready(p);
  for(const n of [1,2]){
   const box=await downloadButton(p,n).boundingBox();
   assert.ok(box&&box.x>=0&&box.x+box.width<=390,'download button fits phone width');
  }
  assert.deepEqual(srv.requests().filter(s=>s.startsWith('assets/ch2-')),[],'install shell should not request chapter 2 illustrations');
  await save(p,1);
  assert.deepEqual(srv.requests().filter(s=>s.startsWith('assets/ch2-')),[],'download 1 should not request chapter 2 illustrations');
  const held=srv.gate(art);
  try{
   await downloadButton(p,2).click();
   await within(held.hit,10000,'download did not reach '+art);
   await p.locator(selector(2,'cancel')).click();
  }finally{held.release();}
  await save(p,2);
  await p.goto(srv.url+'#diary/12');
  await p.locator('[data-note]').fill('Проверка офлайна');
  await p.locator('[data-note]').blur();
  await p.waitForFunction(()=>JSON.parse(localStorage.getItem('history-reader-v1')||'{}').notes?.[11]==='Проверка офлайна');
  await ctx.setOffline(true);
  for(const [index,count] of ch2frames.entries()){
   for(let frame=1;frame<=count;frame++){
    await p.goto(srv.url+'#film/'+(index+9)+'/'+frame);
    await visibleArt(p);
   }
  }
  await p.goto(srv.url+'#film/12/2'); await visibleArt(p);
  const productionBytes=sha(await fs.readFile(path.join(repo,art)));
  assert.equal(await digestOnPage(p,art),productionBytes);
  await ctx.setOffline(false);
  await p.goto(srv.url+'#settings');

  const updated=path.join(tmp,'updated');
  await fs.cp(repo,updated,{recursive:true,filter:src=>!['.git','node_modules'].includes(path.basename(src))});
  await fs.copyFile(path.join(updated,'assets/ch2-29-03.webp'),path.join(updated,art));
  const updatedBytes=sha(await fs.readFile(path.join(updated,art)));
  assert.notEqual(productionBytes,updatedBytes);
  execFileSync(process.execPath,['ops/refresh-reader.cjs'],{cwd:updated});

  srv.use(updated,art);
  await p.evaluate(async()=>{
    const reg=await navigator.serviceWorker.getRegistration();
    window.nextWorkerResult=new Promise(resolve=>{reg.addEventListener('updatefound',()=>{
      const worker=reg.installing;
      worker.addEventListener('statechange',()=>{if(['redundant','installed'].includes(worker.state))resolve(worker.state);});
    },{once:true});});
    reg.update().catch(()=>{});
  });
  const result=await within(p.evaluate(()=>window.nextWorkerResult),12000,'no updated worker result');
  assert.equal(result,'redundant','failed chapter 2 refresh must not replace worker');
  await ctx.setOffline(true);
  await p.goto(srv.url+'#film/12/2');await visibleArt(p);
  assert.equal(await digestOnPage(p,art),productionBytes,'old illustration remains byte-for-byte unchanged');
  await ctx.setOffline(false);
  await p.goto(srv.url+'#settings');
  srv.use(updated);
  await p.evaluate(async()=>{(await navigator.serviceWorker.getRegistration()).update().catch(()=>{});});
  await Promise.all([p.waitForNavigation({waitUntil:'domcontentloaded',timeout:15000}),p.locator('[data-update-app]').click({timeout:15000})]);
  await saved(p,2);
  const fetched=srv.requests().filter(x=>x.startsWith('assets/'));
  assert.ok(fetched.includes(art));
  assert.deepEqual([...new Set(fetched)],[art],'changed bytes trigger just the changed artwork download');
  await ctx.setOffline(true);
  await p.goto(srv.url+'#film/12/2');await visibleArt(p);
  assert.equal(await digestOnPage(p,art),updatedBytes);
  await p.goto(srv.url+'#settings');await saved(p,1);await saved(p,2);
  await clearButton(p,2).click();
  // Wait for the worker's completed DELETE, not the earlier busy label.
  await p.waitForFunction(sel=>/Скачанная глава удалена/.test(document.querySelector(sel)?.textContent||''),selector(2,'status'));
  const cachesByChapter=await p.evaluate(async()=>{
    const registration=await navigator.serviceWorker.getRegistration();
    const {chapters}=await (await fetch('./offline-assets.json')).json();
    const keys=new Set(await caches.keys());
    return chapters.map(({cache})=>keys.has(cache+'@'+encodeURIComponent(registration.scope)));
  });
  assert.deepEqual(cachesByChapter,[true,false],'only the selected chapter cache was removed');
  await p.goto(srv.url+'#film/1/1');await visibleArt(p);
  await p.goto(srv.url+'#diary/12');assert.equal(await p.locator('[data-note]').inputValue(),'Проверка офлайна');
  // Use an explicit 503 to test the cache miss consistently across browser versions:
  // network emulation does not always propagate to a newly controlled worker client.
  await ctx.setOffline(false);
  srv.use(updated,art);
  const afterDelete=await ctx.newPage();
  await afterDelete.goto(srv.url+'#film/12/2');
  await afterDelete.locator('.image-error').waitFor();
  assert.ok(srv.requests().includes(art),'deleted artwork was requested rather than served by the cache');
  console.log('PASS stage 2: nested path, isolated downloads, cancel/resume, 13 illustrations & notes offline, failed-update rollback, same-name image refresh, chapter-specific delete');
 }finally{await ctx.close();await srv.close();}
}
(async()=>{
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'history-stage2-qa-'));
 const options={headless:true};
 if(process.env.HISTORY_CHROMIUM)options.executablePath=process.env.HISTORY_CHROMIUM;
 const browser=await chromium.launch(options);
 try{await verifyFlow(browser,tmp);}finally{await browser.close();await fs.rm(tmp,{recursive:true,force:true});}
})().catch(err=>{console.error(err);process.exitCode=1;});
