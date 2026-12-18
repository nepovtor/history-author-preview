'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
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
function digest(body){
  const v=body.match(/SHA256 ([a-f0-9]{64})/)?.[1];
  assert(v,'expected exact release digest in '+body);
  return v;
}
async function main(){
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'history-editorial-e2e-'));
  const server=await serve(path.join(tmp,'site','current'));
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
    assert.equal((await p.request.get(server.url)).status(),404);
    assert.match(cmd('/baseline').text,/исходная версия подготовлена/);
    const first=cmd('/review baseline');
    assert.equal(first.method,'sendDocument');
    const baseline=digest(first.caption);
    await publish('baseline',baseline);
    await p.goto(server.url+'#chapter/12');
    const original=await p.locator('.reader-article .prose').innerText();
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
    console.log('PASS private draft, approval, offline release and compatible rollback; raw fields, shifted frames and incompatible rollback refused');
  }finally{await c.close();await browser.close();await server.close();await fs.rm(tmp,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
