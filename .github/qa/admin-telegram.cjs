'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {execFileSync,spawn}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const php=process.env.HISTORY_PHP||'php';
async function main(){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'history-telegram-fixture-'));
 const config=path.join(temp,'config.json');
 const password='local-fixture-fallback-2026';
 const env={...process.env,HISTORY_ADMIN_CONFIG:config};
 const exec=(...args)=>execFileSync(php,args,{env,encoding:'utf8'});
 const settings={enabled:true,owner_id:101,key:randomBytes(32).toString('hex')};
 const write=async telegram_login=>fs.writeFile(config,JSON.stringify({
  enabled:true,private_root:temp,allow_loopback_http:true,telegram_login,
  password_hash:hash
 }),{mode:0o600});
 const hash=exec('-r','echo password_hash($argv[1],PASSWORD_DEFAULT);',password);
 let browser,server;
 try{
  await write(settings);
  const sock=http.createServer();
  await new Promise(resolve=>sock.listen(0,'127.0.0.1',resolve));
  const address='127.0.0.1:'+sock.address().port;
  await new Promise(resolve=>sock.close(resolve));
  server=spawn(php,['-d','disable_functions=proc_open,proc_close,proc_terminate,symlink,putenv','-S',address,'-t',root],{env,stdio:'ignore'});
  const url='http://'+address+'/history-admin.php';
  for(let i=0;;i++){try{assert.equal((await fetch(url)).status,200);break;}catch(e){if(i>=70)throw e;await delay(60);}}
  const options={headless:true};if(process.env.HISTORY_CHROMIUM)options.executablePath=process.env.HISTORY_CHROMIUM;
  browser=await chromium.launch(options);
  const open=async()=>{
   const context=await browser.newContext({viewport:{width:390,height:844}});
   const p=await context.newPage();await p.goto(url);return p;
  };
  const button=p=>p.getByRole('button',{name:'Войти через Telegram',exact:true});
  const readCSRF=p=>p.locator('input[name=csrf]').first().inputValue();
  const post=(p,action,csrf,extra={})=>p.request.post(url,{form:{action,csrf,...extra},maxRedirects:0});
  const login=await open();
  assert.equal((await post(login,'telegram_begin','bad')).status(),403);
  const csrf=await readCSRF(login);
  await button(login).click();
  const target=await login.getByRole('link',{name:/Открыть редакционного бота/}).getAttribute('href');
  const match=target.match(/^https:\/\/t\.me\/history_editorial_bot\?start=admin_([a-f0-9]{48})$/);
  assert(match,'opens the existing private editorial bot');
  const nonce=match[1];
  const issue=(id,type,extra='user',challenge=nonce)=>exec(path.join(__dirname,'telegram-login-fixture.php'),String(id),type,challenge,extra);
  assert.equal(issue(103,'private'),'','author cannot issue a code');
  assert.equal(issue(999,'private'),'','outsider cannot issue a code');
  assert.equal(issue(101,'group'),'','group cannot issue a code');
  assert.equal(issue(101,'private','bot'),'','bot sender cannot issue a code');
  await write({...settings,owner_id:999});
  assert.equal(issue(101,'private'),'','editorial owner must match the configured owner');
  await write(settings);
  assert.equal(issue(101,'private','user','4'.repeat(48)),'','no code without a matching browser request');
  assert.equal((await post(login,'telegram_finish',csrf,{code:'01234567'})).status(),401,'Telegram approval required');
  const code=issue(101,'private');
  assert.match(code,/^\d{8}$/);
  assert.equal(issue(101,'private'),code,'webhook retries do not reset the code');
  assert(!(await login.content()).includes('value="'+code+'"'),'code never prefilled by website');
  const other=await open();
  assert.equal((await post(other,'telegram_finish',await readCSRF(other),{code})).status(),410,'code not usable in another session');
  const before=(await login.context().cookies()).find(c=>c.name==='HIStoryAdminFixture').value;
  const wrong=code==='00000000'?'11111111':'00000000';
  assert.equal((await post(login,'telegram_finish',csrf,{code:wrong})).status(),401);
  assert(await login.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'mobile login fits viewport');
  await login.getByLabel('Код из Telegram').fill(code);
  await login.getByRole('button',{name:'Подтвердить вход',exact:true}).click();
  const state=await login.request.get(url+'?api=state');
  assert(state.ok(),'correct code opens the actual editor');
  const after=(await login.context().cookies()).find(c=>c.name==='HIStoryAdminFixture').value;
  assert.notEqual(after,before,'rotate session ID at successful Telegram login');
  assert.notEqual((await state.json()).csrf,csrf,'rotate CSRF token at successful Telegram login');
  assert.equal(issue(101,'private'),'','consumed request cannot issue a new code');
  await write({...settings,enabled:false});
  assert.equal((await login.request.get(url+'?api=state')).status(),401,'revoking Telegram closes Telegram sessions');
  await login.goto(url);
  assert.equal(await button(login).count(),0,'feature disabled in login UI');
  await login.locator('input[name=password]').fill(password);
  await login.getByRole('button',{name:'Войти',exact:true}).click();
  assert((await login.request.get(url+'?api=state')).ok(),'password recovery path remains available');
  await write(settings);
  const repeat=await open();await button(repeat).click();
  const challenge=new URL(await repeat.locator('a.admin-telegram-link').getAttribute('href')).searchParams.get('start').slice(6);
  const repeatCode=issue(101,'private','user',challenge);
  assert.match(repeatCode,/^\d{8}$/);
  const bad=repeatCode==='00000000'?'11111111':'00000000';
  const token=await readCSRF(repeat);
  for(let i=0;i<5;i++)assert.equal((await post(repeat,'telegram_finish',token,{code:bad})).status(),i===4?410:401);
  assert.equal((await post(repeat,'telegram_finish',token,{code:repeatCode})).status(),410,'five incorrect guesses close the challenge');
  const expired=await open();await button(expired).click();
  const old=new URL(await expired.locator('a.admin-telegram-link').getAttribute('href')).searchParams.get('start').slice(6);
  assert.match(issue(101,'private','user',old),/^\d{8}$/);
  exec('-r','(new PDO("sqlite:".$argv[1]))->exec("UPDATE challenges SET expires=0");',path.join(temp,'telegram-login.sqlite3'));
  assert.equal(issue(101,'private','user',old),'','expired request cannot issue code');
  assert.equal((await post(expired,'telegram_finish',await readCSRF(expired),{code:'00000000'})).status(),410);
  console.log('PASS editor Telegram login, roles, same-browser code, replay, expiry, retry cap, session rotation/revocation, password fallback (restricted PHP)');
 }finally{
  await browser?.close();
  if(server&&server.exitCode===null)await new Promise(resolve=>{server.once('close',resolve);server.kill();});
  await fs.rm(temp,{recursive:true,force:true});
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
