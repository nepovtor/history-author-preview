'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const os=require('node:os');
const {spawn,execFileSync}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const {randomBytes}=require('node:crypto');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const php=process.env.HISTORY_PHP||'php';
const denied='proc_open,proc_get_status,proc_close,proc_terminate,symlink,putenv';
const excerpt='Новая проверочная строка, опубликованная серверной задачей.';
async function listen(server){
 await new Promise((ok,bad)=>server.listen(0,'127.0.0.1',ok).once('error',bad));
 return '127.0.0.1:'+server.address().port;
}
async function main(){
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'history-worker-fixture-'));
 const config=path.join(tmp,'admin.json');
 const target=path.join(tmp,'reader');
 const roleDB=path.join(tmp,'editorial.sqlite3');
 const env={...process.env,HISTORY_ADMIN_CONFIG:config,HISTORY_WORKER_FIXTURE:tmp};
 const exec=(...args)=>execFileSync(php,args,{encoding:'utf8',env,cwd:root});
 const password='fixture-not-a-real-password-2026';
 const opts={
  enabled:true,password_hash:exec('-r','echo password_hash($argv[1],PASSWORD_DEFAULT);',password),
  private_root:tmp,allow_loopback_http:true,node:process.execPath,
  telegram_login:{enabled:true,owner_id:101,author_enabled:true,key:randomBytes(32).toString('hex'),editorial_db:roleDB},
  publication:{enabled:true,mode:'cli',owner_id:'101',private_root:path.join(tmp,'publication'),target_root:target,node:process.execPath},
 };
 const worker=()=>execFileSync(php,[path.join(root,'ops/admin-publication-worker.php')],{encoding:'utf8',env,cwd:tmp});
 let browser,web;
 try{
  await fs.mkdir(target,{mode:0o755});await fs.mkdir(opts.publication.private_root,{mode:0o700});
  exec('-r','umask(0077); require $argv[1]; $r=new HistoryEditorialRepository(HistoryEditorialRepository::connect($argv[2])); $r->addRole("owner",101); $r->addRole("author",103);',path.join(root,'editorial-repository.php'),roleDB);
  await fs.writeFile(config,JSON.stringify(opts),{mode:0o600});
  const port=http.createServer();const address=await listen(port);await new Promise(ok=>port.close(ok));
  web=spawn(php,['-d','disable_functions='+denied,'-S',address,'-t',root,path.join(__dirname,'admin-publication-router.php')],{env,stdio:'ignore'});
  const url='http://'+address+'/history-admin.php';
  for(let i=0;;i++){try{assert.equal((await fetch(url)).status,200);break;}catch(e){if(i>=70)throw e;await delay(60);}}
  const publicUrl='http://'+address+'/content/chapter-2.json';
  const publicPage='http://'+address+'/#chapter/12';
  const openOptions={headless:true};if(process.env.HISTORY_CHROMIUM)openOptions.executablePath=process.env.HISTORY_CHROMIUM;
  browser=await chromium.launch(openOptions);
  const open=async()=>{const c=await browser.newContext({viewport:{width:390,height:844}});const p=await c.newPage();await p.goto(url);return p;};
  const owner=await open();
  await owner.locator('input[name=password]').fill(password);
  await owner.getByRole('button',{name:'Войти',exact:true}).click();
  const get=async(p,name)=>{const r=await p.request.get(url+'?api='+name);assert(r.ok());return r.json();};
  const status=async()=>get(owner,'releases');
  const job=async(p,id)=>get(p,'release_job&job='+id);
  const post=async(p,action,data={})=>p.request.post(url,{data:{action,csrf:(await get(p,'state')).csrf,...data}});
  const publicText=async()=>{const r=await owner.request.get(publicUrl);assert.equal(r.status(),200);return (await r.json()).parts.at(-1).text[0];};
  const row=async(name)=>(await status()).versions.find(r=>r.version===name);
  assert.equal((await get(owner,'state')).publicationEnabled,false,'no fresh worker means off');
  assert.equal((await post(owner,'baseline',{confirm:true})).status(),503,'never silently fall back to direct execution');
  worker();await owner.reload();
  assert.equal((await get(owner,'state')).publicationEnabled,true);
  const openRelease=async p=>{
   await p.getByRole('link',{name:'Публикация',exact:true}).click();
   await p.getByRole('heading',{name:'Выпуск в читалку',exact:true}).waitFor();
  };
  const indexed=(p,v,history=false)=>p.locator((history?'.adm-release-history ':'.adm-release-main ')+'.adm-release-item[data-release="'+v+'"]');
  const openHistory=p=>p.locator('.adm-release-history > summary').click();
  const layoutProblems=[];
  async function fit(p,label,selector='.adm-release-page,.adm-release-status,.adm-dialog[open]'){
   const issues=await p.evaluate(selector=>{
    const view=document.documentElement.clientWidth,problems=[];
    if(document.documentElement.scrollWidth>view+1)problems.push({node:'document',scroll:document.documentElement.scrollWidth,view});
    const selected=[...document.querySelectorAll(selector)];
    for(const el of selected.flatMap(r=>[r,...r.querySelectorAll('button,a,summary,article,section,li,.adm-release-meta,.adm-release-ident,.adm-release-actions,code')])) {
     if(!el.getClientRects().length)continue;
     const r=el.getBoundingClientRect(),cs=getComputedStyle(el);
     if(cs.visibility==='hidden'||r.width<1||r.height<1)continue;
     let reason='';
     if(r.left< -1||r.right>view+1)reason='viewport';
     if(el.clientWidth>0&&el.scrollWidth>el.clientWidth+1&&cs.display!=='inline')reason=(reason||'')+' contents';
     if(reason)problems.push({reason,node:el.tagName+'.'+[...el.classList].join('.'),txt:el.textContent.trim().slice(0,55),
       x:[Math.round(r.left),Math.round(r.right)],scroll:el.scrollWidth,client:el.clientWidth,view});
    }
    return problems;
   },selector);
   if(issues.length)layoutProblems.push({label,issues});
  }
  async function appearance(p,w,theme){
   await p.setViewportSize({width:w,height:700});
   await p.locator('history-display-settings .adm-display-toggle').click();
   await p.getByLabel('Тема',{exact:true}).selectOption(theme);
   await p.getByLabel('Размер текста',{exact:true}).selectOption('largest');
   await p.getByLabel('Шрифт рукописи',{exact:true}).selectOption('sans');
   assert.deepEqual(await p.evaluate(()=>[document.documentElement.dataset.adminTheme,
     document.documentElement.dataset.adminSize,getComputedStyle(document.documentElement).fontSize]),
     [theme,'largest','20px']);
   await fit(p,'appearance '+w+' '+theme,'.adm-display-panel');
   await p.keyboard.press('Escape');
  }
  const clicked=async(p,click,expected,reload=false)=>{
   let submitted=0;
   const count=req=>{if(req.url()===url&&req.method()==='POST')submitted++;};
   p.on('request',count);
   const reply=p.waitForResponse(async r=>r.url()===url&&r.request().method()==='POST'&&r.status()===202);
   await click();const j=await (await reply).json();
   assert.equal((await job(p,j.job)).status,'queued','browser request must not execute release itself');
   if(reload){
    await p.reload();
    await p.getByRole('heading',{name:'Выпуск в читалку',exact:true}).waitFor();
    await p.locator('.adm-release-status').getByText(/ждём сервер/).waitFor();
    assert(!await p.locator('.adm-release-status').getByText(expected,{exact:true}).count(),'Pending reload must not claim success');
    assert.equal((await job(p,j.job)).status,'queued');
    await fit(p,'queued reload status');
   }
   worker();
   assert.equal((await job(p,j.job)).status,'done');
   await p.getByText(expected,{exact:true}).waitFor();
   assert.equal(submitted,1,'Reload, polling and completion never repeat a publication POST');
   p.off('request',count);
  };
  const confirm=async(p,trigger,confirmName)=>{
   await trigger.click();await p.getByRole('dialog').getByRole('button',{name:confirmName,exact:true}).click();
  };
  await openRelease(owner);
  await owner.getByRole('button',{name:'Зафиксировать исходную версию',exact:true}).click();
  assert.equal(await owner.evaluate(()=>document.activeElement.textContent),'Отмена','dialog focuses safe action');
  await owner.keyboard.press('Escape');
  assert.equal(await owner.getByRole('dialog').count(),0);
  assert.equal((await status()).active,null,'Cancel changed the live release');
  await clicked(owner,()=>confirm(owner,owner.getByRole('button',{name:'Зафиксировать исходную версию',exact:true}),'Зафиксировать'),'Исходная версия зафиксирована.',true);
  await clicked(owner,()=>owner.getByRole('button',{name:'Проверить исходную версию',exact:true}).click(),'Исходная версия проверена. Теперь её можно утвердить.');
  await clicked(owner,()=>confirm(owner,indexed(owner,'baseline').getByRole('button',{name:'Утвердить',exact:true}),'Утвердить'),'Выпуск утверждён. Он ещё не опубликован.');
  assert.equal((await owner.request.get(publicUrl)).status(),503);
  for(const w of [320,390])for(const theme of ['light','dark']){
   await appearance(owner,w,theme);
   await fit(owner,'baseline approved '+w+' '+theme);
   await indexed(owner,'baseline').getByRole('button',{name:'Опубликовать',exact:true}).click();
   await fit(owner,'publish confirmation '+w+' '+theme);
   assert(await owner.getByRole('dialog').getByRole('button',{name:'Опубликовать',exact:true}).isVisible());
   assert(await owner.getByRole('dialog').getByRole('button',{name:'Отмена',exact:true}).isVisible());
   await owner.keyboard.press('Escape');
  }
  await clicked(owner,()=>confirm(owner,indexed(owner,'baseline').getByRole('button',{name:'Опубликовать',exact:true}),'Опубликовать'),'Выпуск опубликован.');
  const original=await publicText();assert.notEqual(original,excerpt);
  const author=await open();
  await author.getByRole('button',{name:'Войти через Telegram',exact:true}).click();
  const challenge=new URL(await author.locator('a.admin-telegram-link').getAttribute('href')).searchParams.get('start').slice(6);
  const code=exec(path.join(__dirname,'telegram-login-fixture.php'),'103','private',challenge,'user');
  await author.getByLabel('Код из Telegram').fill(code);
  await author.getByRole('button',{name:'Подтвердить вход',exact:true}).click();
  const state=await get(author,'state');
  assert.equal(state.role,'author');assert.equal(state.grants.publish,true);assert.equal(state.grants.rollback,false);
  const pack=state.pack;pack.editions['chapter-2.json'].parts.at(-1).text[0]=excerpt;
  assert((await post(author,'save',{pack,version:state.version})).ok());
  await author.reload();await openRelease(author);
  await author.getByText('Исходная версия',{exact:true}).first().waitFor();
  await author.getByText('Параметры выпуска',{exact:true}).click();
  await author.getByLabel('Имя выпуска').fill('fixture-long-edition-no-spaces-0123456789abcdef');
  await clicked(author,()=>author.getByRole('button',{name:'Проверить сохранённый черновик',exact:true}).click(),'Проверка прошла. Выпуск подготовлен, но ещё не утверждён.');
  const release=await row('fixture-long-edition-no-spaces-0123456789abcdef');
  assert(release,'exact named edition was queued and reviewed');
  assert.equal((await post(author,'publish',{...release,release:release.version,confirm:false})).status(),422);
  assert.equal(await publicText(),original);
  for(const w of [320,390])for(const theme of ['light','dark']){
   await appearance(author,w,theme);
   await indexed(author,'fixture-long-edition-no-spaces-0123456789abcdef').locator('.adm-release-advanced summary').click();
   await fit(author,'long release with metadata '+w+' '+theme);
   await indexed(author,'fixture-long-edition-no-spaces-0123456789abcdef').locator('.adm-release-advanced summary').click();
  }
  await clicked(author,()=>confirm(author,indexed(author,'fixture-long-edition-no-spaces-0123456789abcdef').getByRole('button',{name:'Утвердить',exact:true}),'Утвердить'),'Выпуск утверждён. Он ещё не опубликован.');
  const pending=await post(author,'publish',{release:release.version,digest:release.digest,confirm:true});
  assert.equal(pending.status(),202);
  const deniedJob=(await pending.json()).job;
  assert.equal((await post(author,'publish',{release:release.version,digest:release.digest,confirm:true})).status(),409);
  assert.equal((await owner.request.get(url+'?api=release_job&job='+deniedJob)).status(),404,'results are bound to actor');
  let perms=await get(owner,'permissions');
  assert((await post(owner,'permissions_save',{version:perms.version,grants:{...perms.grants,publish:false}})).ok());
  await author.getByRole('button',{name:'Обновить статус',exact:true}).click();
  await author.getByRole('heading',{name:'Главы и части',exact:true}).waitFor();
  assert.equal(await author.getByRole('link',{name:'Публикация',exact:true}).count(),0);
  perms=await get(owner,'permissions');
  assert((await post(owner,'permissions_save',{version:perms.version,grants:{...perms.grants,publish:true}})).ok());
  worker();assert.equal(await publicText(),original,'revoked queued publication must not be revived');
  assert.equal((await status()).active.version,'baseline','revocation leaves the public edition unchanged');
  await author.reload();await openRelease(author);
  await clicked(author,()=>confirm(author,indexed(author,'fixture-long-edition-no-spaces-0123456789abcdef').getByRole('button',{name:'Опубликовать',exact:true}),'Опубликовать'),'Выпуск опубликован.');
  assert.equal(await publicText(),excerpt);
  const live=await owner.context().newPage();await live.goto(publicPage);
  await live.locator('.reader-article .prose').getByText(excerpt,{exact:true}).waitFor();
  await live.close();
  await openHistory(author);
  assert.equal(await indexed(author,'baseline',true).getByRole('button',{name:'Вернуть этот выпуск',exact:true}).count(),0);
  const baseline=await row('baseline');
  assert.equal((await post(author,'rollback',{release:'baseline',digest:baseline.digest,confirm:true})).status(),403);
  await owner.reload();await openRelease(owner);
  await owner.locator('.adm-release-meta').getByText('fixture-long-edition-no-spaces-0123456789abcdef',{exact:true}).first().waitFor();
  await openHistory(owner);
  await clicked(owner,()=>confirm(owner,indexed(owner,'baseline',true).getByRole('button',{name:'Вернуть этот выпуск',exact:true}),'Вернуть выпуск'),'Версия читалки восстановлена.');
  assert.equal(await publicText(),original);
  const queuePath=path.join(tmp,'publication-queue.json');
  const queued=await post(owner,'rollback',{release:release.version,digest:release.digest,confirm:true});
  const crashJob=(await queued.json()).job;
  const q=JSON.parse(await fs.readFile(queuePath,'utf8'));q.job.status='running';
  await fs.writeFile(queuePath,JSON.stringify(q));worker();
  assert.deepEqual(await job(owner,crashJob),{status:'failed',error:'worker_interrupted'});
  assert.equal(await publicText(),original,'interrupted request is never replayed');
  await fs.writeFile(queuePath,'{not valid json');
  assert.equal((await get(owner,'state')).publicationEnabled,false,'bad queue metadata does not disable editing');
  assert.deepEqual(layoutProblems,[],'release/status/actions and appearance popover must fit 320 and 390px in both themes, including at 125 percent text');
  console.log('PASS restricted-web Chromium + CLI: dedicated publication UI, safe dialog focus, queued reload without repeat, real release/rollback, live author revocation and crash no replay');
 }finally{
  if(browser)await browser.close();
  if(web&&!web.killed)web.kill();
  await fs.rm(tmp,{recursive:true,force:true});
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
