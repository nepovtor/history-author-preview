'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {execFileSync,spawn}=require('node:child_process');
const net=require('node:net');
const delivery=process.env.HISTORY_TEST_READER_DELIVERY==='1';
const {chromium}=require('playwright');
const {readPack}=require('../../ops/refresh-reader.cjs');
const php=process.env.HISTORY_PHP||'php';
const types={'.html':'text/html;charset=utf-8','.js':'application/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml'};
const excerpt='Проверочная строка: новая прошедшая редактуру версия.';
async function serve(target){
  const server=http.createServer(async(req,res)=>{
    try{
      const current=await fs.realpath(target);
      const url=new URL(req.url,'http://127.0.0.1');
      if(!url.pathname.startsWith('/reader/'))throw Error('not found');
      const name=url.pathname.slice('/reader/'.length)||'index.html';
      const file=await fs.realpath(path.join(current,name));
      if(!file.startsWith(current+path.sep))throw Error('outside reader');
      const bytes=await fs.readFile(file);
      res.writeHead(200,{'content-type':types[path.extname(file)]||'application/octet-stream','cache-control':'no-store'}).end(bytes);
    }catch{if(!res.headersSent)res.writeHead(404);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return {url:'http://127.0.0.1:'+server.address().port+'/reader/',close(){server.closeAllConnections();return new Promise(ok=>server.close(ok));}};
}
async function serveDelivery(tmp){
  await fs.mkdir(path.join(tmp,'web'),{mode:0o755});
  await fs.writeFile(path.join(tmp,'web','history-admin.php'),'<?php echo "synthetic separate endpoint";');
  const lease=net.createServer();
  await new Promise((resolve,reject)=>lease.listen(0,'127.0.0.1',resolve).once('error',reject));
  const port=lease.address().port;
  await new Promise(done=>lease.close(done));
  const child=spawn(php,['-d','disable_functions=proc_open,proc_close,proc_terminate,proc_get_status,symlink,putenv',
    '-S','127.0.0.1:'+port,'-t',path.join(tmp,'web'),path.join(__dirname,'reader-delivery-fixture.php')],
    {env:{...process.env,HISTORY_READER_FIXTURE:tmp},stdio:['ignore','ignore','pipe']});
  let diagnostics='';
  child.stderr.on('data',bytes=>{diagnostics+=bytes;if(diagnostics.length>8000)diagnostics=diagnostics.slice(-8000);});
  const url='http://127.0.0.1:'+port+'/';
  try{
    for(let attempt=0;attempt<35;attempt++){
      try{
        const response=await fetch(url+'history-admin.php',{signal:AbortSignal.timeout(500)});
        if(response.status===200&&await response.text()==='synthetic separate endpoint')break;
      }catch{}
      if(child.exitCode!==null||attempt===34)throw Error('PHP fixture failed to start: '+diagnostics);
      await new Promise(done=>setTimeout(done,100));
    }
  }catch(error){child.kill('SIGTERM');throw error;}
  return {url,close:()=>child.exitCode!==null?Promise.resolve():
    new Promise(done=>{child.once('exit',done);child.kill('SIGTERM');})};
}
async function checkAdapter(request, url, tmp) {
  const requestGet=(name,options)=>request.get(url+name,options);
  for(const [name, type] of [['','text/html'],['index.html','text/html'],
    ['sw.js','application/javascript'],['offline-assets.json','application/json'],
    ['manifest.webmanifest','application/manifest+json'],['assets/ch2-02.webp','image/webp']]){
    const response=await requestGet(name);
    assert.equal(response.status(),200,name);
    assert.equal(response.headers()['content-type'].split(';',1)[0],type);
    assert.match(response.headers()['cache-control'],/no-cache/);
    const head=await request.head(url+name);
    assert.equal(head.status(),200);
    assert.equal((await head.body()).length,0);
    assert.equal(head.headers()['etag'],response.headers()['etag']);
    assert.equal((await requestGet(name,{headers:{'If-None-Match':response.headers()['etag']}})).status(),304);
  }
  for(const name of ['assets/synthetic-unlisted.webp','private/config.json','hashes.json','admin/server.php','content/config.json','releases/current/index.html','index.php']){
    assert.equal((await requestGet(name)).status(),404,name);
  }
  assert.equal(await (await requestGet('history-admin.php')).text(),'synthetic separate endpoint');
  assert.equal((await request.post(url+'index.html',{data:{label:'synthetic'}})).status(),405);
  const script=await requestGet('app.js');
  const version=script.headers().etag.slice(1,13);
  assert.equal((await requestGet('app.js?v='+version)).status(),200);
  assert.equal((await requestGet('app.js?v='+'0'.repeat(12))).status(),404);
  const release=await fs.realpath(path.join(tmp,'site','current'));
  const decoy=path.join(release,'assets','synthetic-unlisted.webp');
  await fs.writeFile(decoy,'synthetic private marker');
  try{assert.equal((await requestGet('assets/synthetic-unlisted.webp')).status(),404);}
  finally{await fs.rm(decoy);}
  const asset=path.join(release,'content','chapter-2.json');
  const old=await fs.readFile(asset);
  await fs.writeFile(asset,'synthetic tamper marker');
  try{
    const rejected=await requestGet('content/chapter-2.json');
    assert.equal(rejected.status(),503);
    assert.equal(await rejected.text(),'','failed integrity leaks no file contents');
  }finally{await fs.writeFile(asset,old);}
}
function digest(body){
  const v=body.match(/SHA256 ([a-f0-9]{64})/)?.[1];
  assert(v,'expected exact release digest in '+body);
  return v;
}
async function main(){
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'history-editorial-e2e-'));
  const server=delivery ? await serveDelivery(tmp) : await serve(path.join(tmp,'site','current'));
  const launch={headless:true};
  if(process.env.HISTORY_CHROMIUM)launch.executablePath=process.env.HISTORY_CHROMIUM;
  const browser=await chromium.launch(launch);
  const c=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const p=await c.newPage();
  const cmd=(...args)=>{
    const [method,data]=JSON.parse(execFileSync(php,[path.join(__dirname,'editorial-release-fixture.php'),tmp,process.execPath,...args],{encoding:'utf8'}));
    assert.equal(data.chat_id,101);
    assert.equal(data.protect_content,true);
    return {method,...data};
  };
  const publish=async(version,sha)=>{
    cmd('/approve '+version+' '+sha);
    const result=cmd('/publish '+version+' '+sha);
    assert.match(result.text,/Версия опубликована/);
  };
  try{
    await fs.mkdir(path.join(tmp,'private'),{mode:0o700});
    await fs.mkdir(path.join(tmp,'site'),{mode:0o755});
    await fs.writeFile(path.join(tmp,'sequence'),'0');
    assert.equal((await p.request.get(server.url)).status(),delivery ? 503 : 404);
    assert.match(cmd('/baseline').text,/исходная версия подготовлена/);
    const first=cmd('/review baseline');
    assert.equal(first.method,'sendDocument');
    const baseline=digest(first.caption);
    await publish('baseline',baseline);
    if(delivery)await checkAdapter(p.request,server.url,tmp);
    await p.goto(server.url+'#chapter/12');
    const original=await p.locator('.reader-article .prose').innerText();
    if(delivery){
      await p.goto(server.url+'#chapters/2');
      assert.match(p.url(), /#chapters\/2$/);
    }
    assert(!original.includes(excerpt));
    await p.goto(server.url+'#diary/12');
    await p.locator('[data-note]').fill('Моя личная заметка');
    await p.locator('[data-note]').blur();
    await p.waitForFunction(()=>JSON.parse(localStorage.getItem('history-reader-v1')||'{}').notes?.[11]==='Моя личная заметка');
    await p.goto(server.url+'#settings');
    await p.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),null,{timeout:15000});
    const second='[data-offline-chapter="2"]';
    const saved=()=>p.waitForFunction(sel=>/сохранена/i.test(document.querySelector(sel)?.textContent||''),second+' [data-offline-status]',{timeout:30000});
    await p.locator(second+' [data-offline-download]').click();
    await saved();
    const pack=readPack();
    pack.editions['chapter-2.json'].parts[3].text[0]=excerpt;
    const draft=path.join(tmp,'draft.json');
    await fs.writeFile(draft,JSON.stringify(pack));
    assert.match(cmd('/draft revised',draft).text,/Черновик сохранён/);
    assert(!JSON.stringify(await (await p.request.get(server.url+'content/chapter-2.json')).json()).includes(excerpt));
    const review=cmd('/review revised');
    assert.equal(review.method,'sendDocument');
    const sh=digest(review.caption);
    assert(JSON.parse(review.publication_document.bytes).editions['chapter-2.json'].parts[3].text[0]===excerpt);
    assert(!review.publication_document.bytes.includes('PRIVATE FIXTURE ANSWER'));
    assert.doesNotMatch(cmd('/publish revised '+sh).text,/Версия опубликована/);
    assert.match(cmd('/approve revised '+sh).text,/Версия подтверждена/);
    assert(!JSON.stringify(await (await p.request.get(server.url+'content/chapter-2.json')).json()).includes(excerpt),'approval is not publication');
    assert.doesNotMatch(cmd('/publish revised '+('0'.repeat(64))).text,/Версия опубликована/);
    assert.match(cmd('/publish revised '+sh).text,/Версия опубликована/);
    await p.evaluate(async()=>{(await navigator.serviceWorker.getRegistration()).update().catch(()=>{});});
    await Promise.all([p.waitForNavigation({waitUntil:'domcontentloaded',timeout:20000}),p.locator('[data-update-app]').click({timeout:20000})]);
    await saved();
    await c.setOffline(true);
    await p.goto(server.url+'#film/12/1');
    await p.waitForFunction(()=>document.querySelector('.film-picture img')?.naturalWidth>0);
    assert.match(await p.locator('.film-caption').innerText(),/Проверочная строка/);
    await c.setOffline(false);
    await p.goto(server.url+'?check=release#chapter/12');
    assert.match(await p.locator('.reader-article .prose').innerText(),/Проверочная строка/);
    assert.match((await p.request.get(server.url+'content/chapter-2.json')).status().toString(),/^200$/);
    for(const name of ['responses-test.sqlite','preview.json','slots.json','hashes.json','editorial-core.php','ops/publication-bridge.cjs']){
      assert.equal((await p.request.get(server.url+name)).status(),404,name+' must not be in reader root');
    }
    assert.match(cmd('/rollback baseline '+baseline).text,/Предыдущая версия восстановлена/);
    // A real navigation should resolve the switched reader at the same origin.
    await p.goto(server.url+'?check=rollback#chapter/12');
    assert.equal(await p.locator('.reader-article .prose').innerText(),original);
    await p.goto(server.url+'#diary/12');
    assert.equal(await p.locator('[data-note]').inputValue(),'Моя личная заметка');
    const privateFields=readPack();
    privateFields.index.answers=['RAW PRIVATE INTERVIEW'];
    await fs.writeFile(draft,JSON.stringify(privateFields));
    assert.doesNotMatch(cmd('/draft raw-interview',draft).text,/Черновик сохранён/);
    const renumber=readPack(), barracks=renumber.editions['chapter-1.json'].parts[2];
    barracks.filmStarts[2]=3;
    barracks.frames[3]=barracks.frames[2];delete barracks.frames[2];
    await fs.writeFile(draft,JSON.stringify(renumber));
    assert.doesNotMatch(cmd('/draft shifted-frame',draft).text,/Черновик сохранён/);
    const addition=readPack();
    const added={id:'extra-stable-part',title:'Проверочная часть',place:'Севастополь',date:'30 ноября',text:['Дополнение.'],frames:{}};
    addition.editions['chapter-2.json'].parts.push(added);
    addition.index.chapters[1].parts.push({id:added.id,alias:13,title:added.title,date:added.date,available:true});
    addition.compatibility.chapters[1].parts.push({id:added.id,alias:13});
    await fs.writeFile(draft,JSON.stringify(addition));
    assert.match(cmd('/draft added-part',draft).text,/Черновик сохранён/);
    const addedReview=cmd('/review added-part');
    assert.equal(addedReview.method,'sendDocument');
    await publish('added-part',digest(addedReview.caption));
    await p.goto(server.url+'?check=added#chapter/13');
    assert.equal(await p.locator('.reader-article h1').innerText(),'Проверочная часть');
    assert.doesNotMatch(cmd('/rollback baseline '+baseline).text,/Предыдущая версия восстановлена/);
    await p.goto(server.url+'?check=blocked-rollback#chapter/13');
    assert.equal(await p.locator('.reader-article h1').innerText(),'Проверочная часть');
    if(delivery)console.log('PASS exact root URLs, MIME, SW scope, draft isolation, integrity, stale fingerprint and separate PHP route');
    console.log('PASS private draft, approval, offline release and compatible rollback; raw fields, shifted frames and incompatible rollback refused');
  }finally{await c.close();await browser.close();await server.close();await fs.rm(tmp,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
