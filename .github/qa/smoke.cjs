'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {chromium}=require('playwright');

const repo=path.resolve(__dirname,'../..');
const newest=JSON.parse(require('node:fs').readFileSync(path.join(repo,'offline-assets.json')));
const sources=[
  ['December 10 release','5e7da523340cdf1c2d293e611842b047a4558085'],
  ['early offline release','1dcaa5ca5715600923db10315ac88ddad3a5c845']
];
const mime={'.html':'text/html;charset=utf-8','.js':'application/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml'};
const safePath=(root,request)=>{
  const raw=new URL(request,'http://127.0.0.1').pathname;
  const file=path.resolve(root,'.'+(raw==='/'?'/index.html':decodeURIComponent(raw)));
  return file.startsWith(root+path.sep)?file:null;
};

async function server(initial){
  let root=initial, failPath, artworks=[];
  const listener=http.createServer(async(req,res)=>{
    try{
      const p=safePath(root,req.url);
      if(!p)throw Error('not found');
      const relative=path.relative(root,p).split(path.sep).join('/');
      if(relative.startsWith('assets/'))artworks.push(relative);
      if(relative===failPath){res.writeHead(503).end();return;}
      const bytes=await fs.readFile(p);
      res.writeHead(200,{'content-type':mime[path.extname(p)]||'application/octet-stream','cache-control':'no-store'});
      res.end(bytes);
    }catch{res.writeHead(404).end();}
  });
  await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
  return {url:'http://127.0.0.1:'+listener.address().port+'/', use(dir,fail){root=dir;failPath=fail;artworks=[];},requests(){return artworks.slice();},close:()=>new Promise(resolve=>listener.close(resolve))};
}

function archive(sha,dir){
  execFileSync('tar',['-xf','-','-C',dir],{input:execFileSync('git',['archive',sha],{cwd:repo,maxBuffer:120*1024*1024})});
}
const visibleArt=p=>p.waitForFunction(()=>document.querySelector('.film-picture img')?.naturalWidth>0);
const ready=p=>p.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),null,{timeout:15000});
const saved=p=>p.waitForFunction(()=>document.querySelector('#offline-status')?.textContent.includes('Первая глава сохранена'),null,{timeout:30000});

async function download(p,url){
  await p.goto(url+'#settings');
  await ready(p);
  await p.locator('[data-offline-download]').click();
  await saved(p);
}

async function update(p){
  await p.evaluate(async()=>{(await navigator.serviceWorker.getRegistration()).update().catch(()=>{});});
  await p.locator('[data-update-app]').click({timeout:20000});
  await saved(p);
}

async function telegramLaunchRoutes(browser){
  const srv=await server(repo);
  const c=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  const data='tgWebAppData=query_id%3Ddemo%26user%3Dfixture%26hash%3Dmock&tgWebAppVersion=10.4&tgWebAppPlatform=ios';
  try{
    const p=await c.newPage();
    await p.goto(srv.url+'?launch=telegram#'+data);
    await p.locator('.home-copy h1').waitFor();
    assert.equal(new URL(p.url()).hash,'#home');
    assert.equal(new URL(p.url()).search,'?launch=telegram');
    assert.equal(await p.evaluate(()=>history.length),2,'launch replaces the existing entry rather than adding one');
    await ready(p);

    await p.goto(srv.url+'#film/1/1&'+data);
    await p.locator('.film-caption').waitFor();
    assert.equal(new URL(p.url()).hash,'#film/1/1');
    await p.goto(srv.url+'#chapter/2?'+data);
    await p.locator('.reader-article h1').waitFor();
    assert.equal(new URL(p.url()).hash,'#chapter/2');

    for(const bad of ['#missing-route','#missing-route&'+data,'#lookalike-tgWebAppData=fixture']){
      await p.goto(srv.url+bad);
      await p.getByRole('heading',{name:'Страница не найдена',exact:true}).waitFor();
      assert.equal(new URL(p.url()).hash,bad.split('&')[0]);
    }

    await c.setOffline(true);
    const off=await c.newPage();
    await off.goto(srv.url+'#tgWebAppVersion=10.4&tgWebAppPlatform=ios');
    await off.locator('.home-copy h1').waitFor();
    assert.equal(new URL(off.url()).hash,'#home');
    console.log('PASS Telegram launch opens home online/offline, preserves real reader routes and keeps unknown links as 404');
  }finally{await c.close();await srv.close();}
}

async function responsiveHomeCover(browser){
  const srv=await server(repo);
  const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  const desktop=await browser.newContext({viewport:{width:1440,height:900}});
  const compact=newest.assets.find(url=>url.startsWith('ui/cover-compact-'));
  const original=newest.assets.find(url=>url.startsWith('assets/cover-v1-'));
  const coverInfo=page=>page.locator('.home-art img').evaluate(async img=>{
    await img.decode();
    return {src:new URL(img.currentSrc).pathname,loaded:performance.getEntriesByType('resource')
      .map(entry=>new URL(entry.name).pathname).filter(url=>url.includes('/cover-')||url.includes('/cover-v1-'))};
  });
  try {
    assert(compact&&original,'both cover files are registered');
    const p=await mobile.newPage();await p.goto(srv.url+'#home');
    const phone=await coverInfo(p);
    assert.equal(phone.src,'/'+compact);
    await p.locator('.continue-card img').evaluate(async img=>{await img.decode();});
    assert.match(await p.locator('.continue-card img').getAttribute('src'),/^ui\/episode-1-thumb-[a-f0-9]{10}\.webp$/);
    assert.equal(await p.evaluate(()=>performance.getEntriesByType('resource').some(e=>new URL(e.name).pathname.startsWith('/assets/scene-'))),false,'the card must not download original episode art');
    // The local fixture sets no-store. Worker installation can fetch the same URL
    // again to make it available offline; it must never request the desktop cover.
    assert.deepEqual([...new Set(phone.loaded)],['/'+compact],'first screen does not fetch the desktop cover');
    await ready(p);await mobile.setOffline(true);
    const offline=await mobile.newPage();await offline.goto(srv.url+'#home');
    assert.equal((await coverInfo(offline)).src,'/'+compact);
    const d=await desktop.newPage();await d.goto(srv.url+'#home');
    assert.equal((await coverInfo(d)).src,'/'+original);
    console.log('PASS mobile first screen uses one compact cover, also offline; desktop keeps original');
  } finally {await mobile.close();await desktop.close();await srv.close();}
}

async function readAndResume(browser){
  const srv=await server(repo);
  const c=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  try{
    let p=await c.newPage();
    let releaseArt;
    const slowArt=new Promise(resolve=>{releaseArt=resolve;});
    await p.route('**/assets/scene-01-*.webp',async route=>{
      await slowArt;
      await route.continue();
    });
    try{
      await p.goto(srv.url+'#film/1/1',{waitUntil:'domcontentloaded'});
      await p.locator('.image-loading').waitFor({state:'visible',timeout:5000});
      assert.ok(await p.locator('.film-caption').isVisible(),'text stays readable during image loading');
    }finally{releaseArt();}
    await visibleArt(p);
    await p.locator('.image-loading').waitFor({state:'hidden'});
    assert.equal(await p.locator('liquid-glass').count(),0);
    assert.deepEqual(await p.locator('.film-arrow').evaluate(button=>{
      const css=getComputedStyle(button);
      return [css.backgroundColor,css.backdropFilter];
    }),['rgb(38, 52, 45)','none']);
    await p.locator('.film-next').click();
    await p.waitForURL(/#film\/1\/2$/);
    // Playwright's default close skips beforeunload; wait for the real save to commit.
    await p.waitForFunction(()=>JSON.parse(localStorage.getItem('history-reader-v1')||'{}').lastRead==='#film/1/2');
    await p.close();
    p=await c.newPage();
    await p.goto(srv.url+'#home');
    await p.waitForFunction(()=>document.querySelector('.home-copy a')?.getAttribute('href')==='#film/1/2');
    await p.goto(srv.url+'#interest');
    const choices=p.locator('.interest-link');
    assert.equal(await choices.count(),3);
    const dock=await p.locator('.bottom-nav').boundingBox();
    const last=await choices.nth(2).boundingBox();
    assert.ok(last.y+last.height<dock.y,'all choices fit above the bottom dock');
    await choices.nth(1).click();
    await p.waitForURL(/#film\/6\/1$/);
    await p.locator('.film-arrow').click();
    await p.waitForURL(/#interest$/);
    await choices.nth(2).click();
    await p.waitForURL(/#film\/7\/1$/);
    await p.locator('.film-next').click();
    await p.waitForURL(/#film\/7\/2$/);
    await p.locator('.film-arrow').click();
    await p.waitForURL(/#film\/7\/1$/);
    await p.locator('.film-arrow').click();
    await p.waitForURL(/#interest$/);
    console.log('PASS stories: matte opaque controls, slow-image indicator, iPhone-sized layout, both branches, and resume after closing');
  }finally{await c.close();await srv.close();}
}

async function upgradeSaved(browser,tmp,label,sha){
  const baseline=await fs.mkdtemp(path.join(tmp,'base-'));archive(sha,baseline);
  const srv=await server(baseline);
  const c=await browser.newContext({viewport:{width:390,height:844}});
  try{
    const p=await c.newPage();
    await p.goto(srv.url+'#chapter/1');
    await p.locator('.reader-top [data-bookmark]').click();
    await p.waitForFunction(()=>document.querySelector('.reader-top [data-bookmark]')?.getAttribute('aria-pressed')==='true');
    await p.goto(srv.url+'#diary/1');
    await p.locator('[data-note]').fill('Smoke test: сохранить заметку');
    await p.locator('[data-note]').blur();
    await download(p,srv.url);
    srv.use(repo);
    await update(p);
    assert.deepEqual(srv.requests(),[],'an interface-only update must not download artwork again');
    assert.equal(await p.evaluate(async name=>{const cache=await caches.open(name);const keys=await cache.keys();return keys.filter(x=>new URL(x.url).pathname.startsWith('/assets/')).length;},newest.cache),37);
    await c.setOffline(true);
    const off=await c.newPage();
    await off.goto(srv.url+'#film/1/1');
    await visibleArt(off);
    await off.goto(srv.url+'#diary/1');
    await off.waitForFunction(()=>document.querySelector('[data-note]')?.value==='Smoke test: сохранить заметку');
    await off.goto(srv.url+'#chapter/1');
    await off.waitForFunction(()=>document.querySelector('.reader-top [data-bookmark]')?.getAttribute('aria-pressed')==='true');
    console.log('PASS offline upgrade from '+label+': 37 illustrations, note, bookmark; no artwork downloaded again');
  }finally{await c.close();await srv.close();}
}

async function failedArtworkUpgrade(browser,tmp){
  const changed=await fs.mkdtemp(path.join(tmp,'changed-'));
  for(const name of ['app.js','glass.js','index.html','chapter-2.html','manifest.webmanifest','offline-assets.json','offline.js','storage.js','story.js','styles.css','sw.js','vendor','icons','assets','ui']){
    await fs.cp(path.join(repo,name),path.join(changed,name),{recursive:true});
  }
  const original=newest.assets.find(x=>x.startsWith('assets/scene-01-'));
  const replacement='assets/scene-01-0123456789.webp';
  const nextCache='history-chapter-0123456789ab';
  for(const file of ['offline-assets.json','sw.js','story.js']){
    const f=path.join(changed,file);
    let code=(await fs.readFile(f,'utf8')).replaceAll(original,replacement).replaceAll(newest.cache,nextCache);
    if(file==='sw.js')code=code.replace(/const VERSION="[a-f0-9]+"/,'const VERSION="0123456789ab"');
    await fs.writeFile(f,code);
  }
  await fs.copyFile(path.join(repo,original),path.join(changed,replacement));
  const srv=await server(repo);
  const c=await browser.newContext();
  try{
    const p=await c.newPage();await download(p,srv.url);
    srv.use(changed,replacement);
    await p.evaluate(async()=>{
      const reg=await navigator.serviceWorker.getRegistration();
      window.nextWorkerResult=new Promise(resolve=>{
        reg.addEventListener('updatefound',()=>{
          const w=reg.installing;
          w.addEventListener('statechange',()=>{if(w.state==='redundant'||w.state==='installed')resolve(w.state);});
        },{once:true});
      });
      reg.update().catch(()=>{});
    });
    assert.equal(await p.evaluate(()=>window.nextWorkerResult),'redundant','an incomplete worker must not be installable');
    assert.deepEqual(srv.requests(),[replacement],'only the changed art may be requested');
    await c.setOffline(true);
    const off=await c.newPage();await off.goto(srv.url+'#film/1/1');
    await visibleArt(off);
    assert.match(await off.locator('.film-picture img').getAttribute('src'),new RegExp(original.replaceAll('.','\\.')));
    await c.setOffline(false);
    await p.goto(srv.url+'#settings');
    srv.use(changed);
    await update(p);
    await c.setOffline(true);
    const after=await c.newPage();await after.goto(srv.url+'#film/1/1');
    await visibleArt(after);
    assert.equal(await after.locator('.film-picture img').getAttribute('src'),replacement);
    console.log('PASS failed update retains old offline edition; successful retry replaces only the changed image');
  }finally{await c.close();await srv.close();}
}

async function showChapters(page,viewport){
  if(viewport.width>=900){
    await page.locator('.desktop-bar [data-open-menu]').click();
    await page.locator('#menu-dialog > a[href="#chapters"]').click();
  }else{
    await page.locator('.home-chapters-link').click();
  }
}

async function chapterTwoTeaser(browser){
  const srv=await server(repo);
  try{
    for(const viewport of [{width:390,height:844},{width:1440,height:900}]){
      const ctx=await browser.newContext({viewport});
      try{
        const page=await ctx.newPage();
        await page.goto(srv.url+'#home');
        await ready(page);
        await showChapters(page,viewport);
        await page.getByRole('link',{name:/Глава 2/}).click();
        await page.waitForURL('**/chapter-2.html');
        assert.equal((await page.locator('h1').innerText()).replace(/\s+/g,' '),'Глава вторая');
        assert.equal(await page.locator('.caption').innerText(),'Вторая глава готовится.');
        assert(await page.locator('footer .back').isVisible());
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        const support=page.getByRole('button',{name:'Поддержать проект'});
        await support.click();
        const dialog=page.getByRole('dialog',{name:'Поддержать HIStory'});
        assert(await dialog.isVisible());
        const input=dialog.getByRole('textbox');
        const submit=dialog.getByRole('button',{name:/Проверить/});
        const custom=dialog.getByRole('button',{name:'Своя сумма'});
        const total=dialog.locator('#support-total');
        assert.equal(await total.innerText(),'100 ⭐');
        assert.equal(await submit.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(219, 195, 144)');
        await dialog.getByText('Вопрос по оплате?').click();
        assert(await dialog.getByText('/paysupport',{exact:true}).isVisible());
        await dialog.getByText('Вопрос по оплате?').click();
        assert(!(await input.isVisible()));
        await dialog.locator('[data-stars="250"]').click();
        assert.match(await submit.innerText(),/250 ⭐/);
        assert.equal(await total.innerText(),'250 ⭐');
        await custom.click();
        assert(await input.isVisible());
        assert(await input.evaluate(el=>document.activeElement===el));
        for(const [amount,allowed] of [['0',false],['1',true],['6',true],['7',true],['137',true],['99 000',true],['9223372036854775808',false],['1.5',false],['',false]]){
          await input.fill(amount);
          assert.equal(await submit.isEnabled(),allowed,amount);
          if (amount==='6'||amount==='7') assert.equal(await total.innerText(),amount+' ⭐');
        }
        await dialog.locator('[data-stars="1000"]').click();
        assert(!(await input.isVisible()));
        await custom.click();
        await input.fill('99 000');
        assert.match(await total.innerText(),/99\s000 ⭐/);
        assert(await submit.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}));
        const outgoing=[];
        page.on('request',req=>outgoing.push(req.url()));
        await submit.click();
        assert.match(await dialog.locator('#support-status').innerText(),/Выбрано 99\s000 ⭐.*звёзды не списаны/);
        assert.equal(outgoing.length,0);
        await page.keyboard.press('Escape');
        assert.equal(await dialog.isVisible(),false);
        assert(await support.evaluate(el=>document.activeElement===el));
        await page.getByRole('link',{name:'К первой главе'}).click();
        await page.waitForURL('**/#home');
        await showChapters(page,viewport);
        await ctx.setOffline(true);
        await page.getByRole('link',{name:/Глава 2/}).click();
        await page.waitForURL('**/chapter-2.html');
        assert.equal((await page.locator('h1').innerText()).replace(/\s+/g,' '),'Глава вторая');
      }finally{await ctx.close();}
    }
    console.log('PASS chapter 2 announcement is reachable and readable on mobile and desktop, online and offline');
  }finally{await srv.close();}
}

async function main(){
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'history-qa-'));
  const launch={headless:true};
  if(process.env.HISTORY_CHROMIUM)launch.executablePath=process.env.HISTORY_CHROMIUM;
  const browser=await chromium.launch(launch);
  try{
    await telegramLaunchRoutes(browser);
    await responsiveHomeCover(browser);
    await chapterTwoTeaser(browser);
    await readAndResume(browser);
    for(const [label,sha] of sources)await upgradeSaved(browser,tmp,label,sha);
    await failedArtworkUpgrade(browser,tmp);
  }finally{await browser.close();await fs.rm(tmp,{recursive:true,force:true});}
}

main().catch(error=>{console.error(error);process.exitCode=1;});
