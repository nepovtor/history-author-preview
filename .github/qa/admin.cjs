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
async function checkDisplayPreferences(browser, run, password) {
 const context=await browser.newContext({viewport:{width:1440,height:1000},colorScheme:'dark',reducedMotion:'reduce'});
 context.setDefaultTimeout(7000);
 const page=await context.newPage();
 const errors=[];
 page.on('pageerror',error=>errors.push(String(error)));
 const dir=process.env.HISTORY_ADMIN_SCREENSHOTS;
 if(dir){
   const image='assets/qa-illustration.webp';
   const artwork='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 450 500"><path fill="#293b35" d="M0 0h450v500H0z"/><circle cx="308" cy="168" r="58" fill="#d2b37d"/><path d="M0 306 90 248l54 23 47-38 108 67 77-30 74 38v192H0Z" fill="#48554b"/><path d="M0 342h450v158H0z" fill="#142d2b"/><path d="M49 382h125m57 12h162M122 410h142m-21-38h70" stroke="#96a691" opacity=".38" stroke-width="2"/></svg>';
   await page.route('**/'+image, route=>route.fulfill({contentType:'image/svg+xml',body:artwork}));
   await page.route('**/history-admin.php?api=state',async route=>{
     const response=await route.fetch(),result=await response.json(),pack=result.pack;
     pack.index.chapters.forEach((chapter,i)=>{
       chapter.id='qa-chapter-'+(i+1);
       chapter.title=['Дорога к маяку','Станция у воды'][i]||'Записи наблюдателя';
       chapter.range='Пробная рукопись · май 2001';chapter.cover=image;
       chapter.parts.forEach((part,j)=>{
         part.id='qa-part-'+(i+1)+'-'+(j+1);
         part.title=['Утро на берегу','Первый огонь','Тихая гавань','Журнал смены'][j%4];
         part.date=(14+j)+' мая 2001';
       });
       pack.editions[chapter.file].id=chapter.id;
       pack.editions[chapter.file].parts.forEach((part,j)=>{
         part.id=chapter.parts[j].id;part.title=chapter.parts[j].title;part.date=chapter.parts[j].date;part.place='Тихая бухта (вымышленное место)';part.image=image;
         part.text=part.text.map((_,i)=>[
           'Утром берег был почти пуст. Сквозь туман проступала старая сигнальная башня, а у причала тихо качалась лодка.',
           'На столе в сторожке лежал чистый журнал. Мы записали время и погоду, потом поднялись к маяку по мокрой каменной лестнице.',
           'К вечеру ветер стих. В окнах загорелся свет, и с воды стало видно, где кончается волнорез.'
         ][i%3]);
         for(const frame of Object.values(part.frames??{})){frame.title='Синтетический кадр';frame.alt='Вымышленный берег на рассвете';frame.src=image;}
       });
     });
     pack.index.choices=[];
     await route.fulfill({response,json:result});
   });
 }
 const shot=async name=>{if(dir)await page.screenshot({path:path.join(dir,name+'.png'),animations:'disabled'});};
 const style=()=>page.evaluate(()=>{
   const root=document.documentElement, vars=getComputedStyle(root), muted=vars.getPropertyValue('--adm-muted').trim(), background=vars.getPropertyValue('--adm-paper').trim();
   const field=document.querySelector('.adm-text-editor');
   return {
     scheme:vars.colorScheme,size:parseFloat(vars.fontSize),
     manuscript:field?getComputedStyle(field).fontFamily:'',
     theme:root.dataset.adminTheme,scrollWidth:root.scrollWidth,innerWidth,
     bg:background,muted,
   };
 });
 const luminance=value=>{
   const h=value.replace('#','');
   assert.equal(h.length,6,'expected accessible palette token');
   const c=[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
   return .2126*c[0]+.7152*c[1]+.0722*c[2];
 };
 const check=async({scheme,size})=>{
   const s=await style();
   assert.equal(s.scheme,scheme);
   assert.equal(s.size,size);
   assert(s.scrollWidth<=s.innerWidth+1,JSON.stringify({s,overflow:await page.evaluate(()=>[...document.querySelectorAll('*')].filter(el=>el.getBoundingClientRect().right>innerWidth+1).slice(0,12).map(el=>[el.tagName,el.className?.baseVal??el.className,Math.round(el.getBoundingClientRect().right)]))}));
   const a=luminance(s.bg),b=luminance(s.muted);
   assert((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,'helper text contrast');
 };
 try{
   await page.goto(run.url);
   await check({scheme:'dark',size:16});
   await page.locator('input[name=password]').fill(password);
   await Promise.all([page.waitForNavigation(),page.getByRole('button',{name:'Войти',exact:true}).click()]);
   const heading=page.getByRole('heading',{name:'Главы и части',exact:true});
   await heading.waitFor();
   await page.keyboard.press('Tab');
   assert.equal(await page.locator(':focus').innerText(),'Перейти к рабочей области');
   await page.keyboard.press('Enter');
   assert.equal(await page.locator(':focus').getAttribute('id'),'adm-work-area');
   const toggle=page.getByLabel('Настройки вида',{exact:true});
   await toggle.focus();
   await page.keyboard.press('Enter');
   await page.getByLabel('Тема',{exact:true}).selectOption('light');
   await page.getByLabel('Размер текста',{exact:true}).selectOption('large');
   await page.getByLabel('Шрифт рукописи',{exact:true}).selectOption('sans');
   await check({scheme:'light',size:18});
   assert.match((await style()).manuscript,/system-ui/);
   await page.keyboard.press('Escape');
   assert.equal(await toggle.evaluate(e=>e.parentElement.open),false);
   assert.equal(await toggle.evaluate(e=>document.activeElement===e),true);
   await page.evaluate(()=>scrollTo(0,0));
   await shot('history-admin-desktop-light');
   await page.reload();
   await heading.waitFor();
   await check({scheme:'light',size:18});
   await toggle.click();
   await page.getByLabel('Тема',{exact:true}).selectOption('system');
   await page.getByLabel('Размер текста',{exact:true}).selectOption('normal');
   await page.getByLabel('Шрифт рукописи',{exact:true}).selectOption('book');
   await toggle.click();
   await check({scheme:'dark',size:16});
   assert.match((await style()).manuscript,/Georgia/);
   await page.emulateMedia({colorScheme:'light'});
   await check({scheme:'light',size:16});
   await page.emulateMedia({colorScheme:'dark'});
   await check({scheme:'dark',size:16});
   await shot('history-admin-desktop-dark');
   await page.setViewportSize({width:390,height:844});
   await toggle.click();
   const panel=await page.locator('.adm-display-panel').boundingBox();
   assert(panel.x>=0&&panel.width+panel.x<=391,'display controls contained at 390');
   await page.getByLabel('Тема',{exact:true}).selectOption('dark');
   await page.getByLabel('Размер текста',{exact:true}).selectOption('largest');
   await toggle.click();
   await check({scheme:'dark',size:20});
   await shot('history-admin-mobile-dark');
   await page.setViewportSize({width:320,height:740});
   await toggle.click();
   const smallest=await page.locator('.adm-display-panel').boundingBox();
   assert(smallest.x>=0&&smallest.width+smallest.x<=321,'display controls contained at 320');
   await shot('history-admin-mobile-320-settings');
   await toggle.click();
   await check({scheme:'dark',size:20});
   await page.getByRole('button',{name:'Как в читалке',exact:true}).click();
   assert.equal(await page.getByRole('button',{name:'Как в читалке',exact:true}).getAttribute('aria-pressed'),'true');
   await page.getByLabel('Предпросмотр читалки',{exact:true}).waitFor();
   await page.getByRole('button',{name:'Редактор',exact:true}).click();
   await page.locator('.adm-text-editor').first().waitFor();
   await page.getByRole('link',{name:'Идеи',exact:true}).click();
   assert.equal(await page.getByRole('link',{name:'Идеи',exact:true}).getAttribute('aria-current'),'page');
   assert.deepEqual(errors,[]);
   console.log('PASS actual admin layout 1440/390/320, accessible display controls, dark/system/light, persistence and keyboard');
 }finally{await context.close();}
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
  if(process.env.HISTORY_TEST_ADMIN_DISPLAY==='1') await checkDisplayPreferences(browser,run,password);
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
  await page.getByRole("status").filter({hasText:"Черновик сохранён. Читалка не изменилась."}).waitFor();
  await page.getByRole('button',{name:'Выбрать главу или часть',exact:true}).click();
  await page.getByRole('button',{name:'Новая глава',exact:true}).click();
  await page.getByLabel('Название главы',{exact:true}).fill('Черновая глава для проверки');
  if(await page.getByRole('button',{name:'Добавить часть',exact:true}).count()&&
      !(await page.getByText('Новая часть',{exact:true}).count())){
    await page.getByRole('button',{name:'Добавить часть',exact:true}).click();
  }
  await page.getByRole('button',{name:'Сохранить черновик',exact:true}).click();
  await page.getByRole("status").filter({hasText:"Черновик сохранён. Читалка не изменилась."}).waitFor();
  const draft=await (await page.request.get(run.url+'?api=state')).json();
  assert.equal(draft.pack.index.chapters.at(-1).title,'Черновая глава для проверки');
  assert.equal(draft.pack.index.chapters.at(-1).parts[0].alias,13);
  assert.equal(draft.pack.index.chapters.at(-1).range,'','incomplete work can be saved privately');
  console.log('PASS admin HTTP and mobile UI: login, CSRF, safe draft editing, canvas crop, private images, read-only Stars, no public writes');
 }finally{if(browser)await browser.close();await run.close();await off.close();await fs.rm(temp,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
