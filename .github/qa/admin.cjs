'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const php=process.env.HISTORY_PHP||'php';
const entry='/history-admin.php';
async function localPhp(config){
 const sock=http.createServer();
 await new Promise(ok=>sock.listen(0,'127.0.0.1',ok));
 const addr='127.0.0.1:'+sock.address().port;
 await new Promise(ok=>sock.close(ok));
 const env={...process.env,HISTORY_ADMIN_CONFIG:config||''};
 const proc=spawn(php,['-d','upload_max_filesize=6M','-d','post_max_size=7M','-S',addr,'-t',root],{env,stdio:['ignore','ignore','ignore']});
 const base='http://'+addr;
 let up=false;
 for(let i=0;i<80;i++){
  try{await fetch(base+'/index.html');up=true;break;}catch{if(proc.exitCode!==null)break;await delay(50);}
 }
 if(!up){proc.kill();throw Error('Local PHP fixture unavailable');}
 return {url:base+entry,close:()=>new Promise(ok=>{if(proc.exitCode!==null)return ok();proc.once('close',ok);proc.kill();})};
}
async function main(){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'history-admin-fixture-'));
 const activeDir=path.join(temp,'state');await fs.mkdir(activeDir,{mode:0o700});
 const publicationDir=path.join(temp,'publication');await fs.mkdir(publicationDir,{mode:0o700});
 const target=path.join(temp,'published');await fs.mkdir(target,{mode:0o755});
 const password='only-for-local-admin-test';
 const hash=execFileSync(php,['-r','echo password_hash($argv[1],PASSWORD_DEFAULT);',password],{encoding:'utf8'});
 const config=path.join(temp,'config.json');
 const stars=path.join(temp,'stars.sqlite3');
 execFileSync(php,['-r',`$db=new PDO('sqlite:'.$argv[1]);$db->exec("CREATE TABLE donations(id TEXT PRIMARY KEY,uid INTEGER,amount INTEGER,created INTEGER,checkout TEXT,charge TEXT,paid INTEGER,update_id INTEGER); INSERT INTO donations VALUES('paid-invoice',999999,100,1000000,'checkout-example','sensitive-charge-id',1000010,1),('open-invoice',888888,200,1000001,NULL,NULL,NULL,2)");`,stars]);
 await fs.chmod(stars,0o600);
 await fs.writeFile(config,JSON.stringify({enabled:true,password_hash:hash,private_root:activeDir,node:process.execPath,stars_db:stars,
  allow_loopback_http:true,publication:{enabled:false,owner_id:'101',private_root:publicationDir,target_root:target,node:process.execPath}}),{mode:0o600});
 const off=await localPhp(null),run=await localPhp(config);
 const opts={headless:true};if(process.env.HISTORY_CHROMIUM)opts.executablePath=process.env.HISTORY_CHROMIUM;
 let browser;
 try{
  assert.equal((await fetch(off.url)).status,404,'admin disabled by default');
  assert.equal((await fetch(run.url+'?api=state')).status,401,'reading requires login');
  assert.equal((await fetch(run.url+'?api=reporting')).status,401,'reporting requires login');
  browser=await chromium.launch(opts);
  const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const page=await context.newPage();
  await page.goto(run.url);
  await page.locator('input[name=password]').fill(password);
  await Promise.all([page.waitForNavigation(),page.getByRole('button',{name:'Войти',exact:true}).click()]);
  const state=await (await page.request.get(run.url+'?api=state')).json();
  assert.equal(state.publicationEnabled,false);
  assert.equal(state.pack.index.chapters.length,2);
  assert.equal(state.pack.editions['chapter-2.json'].parts.length,4);
  assert.equal(typeof state.version,'string');
  const post=data=>page.request.post(run.url,{data});
  assert.equal((await post({action:'save',csrf:'incorrect',version:state.version,pack:state.pack})).status(),403,'CSRF');
  assert.equal((await post({action:'publish',csrf:state.csrf,release:'test',digest:'a'.repeat(64),confirm:true})).status(),403,'release disabled');
  const bad=structuredClone(state.pack);
  bad.index.chapters[0].parts[0].alias=80;
  assert.equal((await post({action:'save',csrf:state.csrf,version:state.version,pack:bad})).status(),422,'existing legacy links protected');
  const approvedArt='assets/ch2-29-02.webp';
  const bytes=await fs.readFile(path.join(root,approvedArt));
  const badImage=await page.request.post(run.url,{multipart:{action:'upload',csrf:state.csrf,image:{name:'bad.webp',mimeType:'image/webp',buffer:Buffer.from('not an image')}}});
  assert.equal(badImage.status(),422,'reject invalid image data');
  const upload=await page.request.post(run.url,{multipart:{action:'upload',csrf:state.csrf,image:{name:'crop.webp',mimeType:'image/webp',buffer:bytes}}});
  assert(upload.ok(),await upload.text());
  const art=await upload.json();
  assert.match(art.path,/^assets\/history-admin-[a-f0-9]{32}\.webp$/);
  const photo=await page.request.get(new URL(art.url,run.url).href);
  assert.equal(photo.headers()['content-type'],'image/webp');
  assert.deepEqual(await photo.body(),bytes);
  assert.equal((await fetch(new URL(art.url,run.url))).status,404,'draft art not public');
  assert.equal((await fetch(new URL(art.path,run.url))).status,404,'draft art not in reader assets');
  const pack=structuredClone(state.pack);
  const title='Локальная проверка редактора';
  const imagePart=pack.editions['chapter-2.json'].parts[1];
  imagePart.title=title;
  imagePart.frames[0].src=art.path;
  pack.index.chapters[1].parts[1].title=title;
  const saved=await post({action:'save',csrf:state.csrf,version:state.version,pack});
  assert(saved.ok(),await saved.text());
  assert.equal((await post({action:'save',csrf:state.csrf,version:state.version,pack})).status(),409,'no overwrite by older tab');
  const after=await (await page.request.get(run.url+'?api=state')).json();
  assert.equal(after.pack.editions['chapter-2.json'].parts[1].title,title);
  assert.equal(after.pack.editions['chapter-2.json'].parts[1].frames[0].src,art.path);
  const report=await page.request.get(run.url+'?api=reporting');
  assert(report.ok(),await report.text());
  const data=await report.json();
  assert.equal(data.donations.totalStars,100);
  assert.equal(data.donations.totalDonations,1);
  const json=JSON.stringify(data);
  assert(!json.includes('sensitive-charge-id')&&!json.includes('999999')&&!json.includes('open-invoice'),'donation records exclude payment/customer identifiers');
  assert.equal(data.visits.enabled,false);
  const publicPack=await (await page.request.get(new URL('content/chapter-2.json',run.url).href)).json();
  assert.notEqual(publicPack.parts[1].title,title,'private save does not publish');
  await page.reload();
  await page.getByRole('heading',{name:'Главы и части',exact:true}).waitFor();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'mobile admin has no horizontal overflow');
  assert((await page.locator('.adm-text-editor').first().boundingBox())?.width>=250,'narrative text editor has usable width on mobile');
  await page.getByRole('link',{name:'Донаты',exact:true}).click();
  await page.locator('.adm-metric').filter({hasText:'Получено Stars'}).getByText('100',{exact:true}).waitFor();
  await page.getByRole('link',{name:'Идеи',exact:true}).click();
  await page.getByRole('heading',{name:'Идеи',exact:true}).waitFor();
  await page.getByRole('link',{name:'Главы и части',exact:true}).click();
  await page.getByRole('button',{name:'Выбрать заставку'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.locator('[data-image-file]').setInputFiles(path.join(root,approvedArt));
  await dialog.getByText(/попадёт только то/).waitFor();
  await dialog.getByLabel('Описание изображения').fill('Матрос на дневальной тумбочке');
  const sent=page.waitForResponse(r=>r.url()===run.url&&r.request().method()==='POST');
  await dialog.locator('[data-image-apply]').click();
  const uploadedCrop=await sent;
  assert(uploadedCrop.ok(),'browser canvas upload accepted: '+await uploadedCrop.text());
  await dialog.waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Сохранить черновик',exact:true}).click();
  await page.getByText(/Черновик сохранён/).waitFor();
  await page.getByRole('button',{name:'Новая глава',exact:true}).click();
  await page.getByLabel('Название главы',{exact:true}).fill('Черновая глава для проверки');
  if(await page.getByRole('button',{name:'Добавить часть',exact:true}).count()&&
      !(await page.getByText('Новая часть',{exact:true}).count())){
    await page.getByRole('button',{name:'Добавить часть',exact:true}).click();
  }
  await page.getByRole('button',{name:'Сохранить черновик',exact:true}).click();
  await page.getByText(/Черновик сохранён/).waitFor();
  const draft=await (await page.request.get(run.url+'?api=state')).json();
  assert.equal(draft.pack.index.chapters.at(-1).title,'Черновая глава для проверки');
  assert.equal(draft.pack.index.chapters.at(-1).parts[0].alias,13);
  assert.equal(draft.pack.index.chapters.at(-1).range,'','incomplete work can be saved privately');
  console.log('PASS admin HTTP and mobile UI: login, CSRF, safe draft editing, canvas crop, private images, read-only Stars, no public writes');
 }finally{if(browser)await browser.close();await run.close();await off.close();await fs.rm(temp,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
