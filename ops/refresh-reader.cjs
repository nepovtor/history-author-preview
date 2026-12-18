'use strict';
// Generate one edition for HTTP, offline app shell and static file:// previews.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {register}=require('../content.js');
const root=path.join(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const readJSON=name=>JSON.parse(read(name));
const digest=text=>crypto.createHash('sha256').update(text).digest('hex').slice(0,12);
const tag=/<script type="application\/json" id="history-content">[^<]*<\/script>/;
const encode=pack=>JSON.stringify(pack).replace(/</g,'\\u003c');
function embed(html,pack){
  if(!tag.test(html))throw Error('Missing inline reader data element');
  return html.replace(tag,()=>`<script type="application/json" id="history-content">${encode(pack)}</script>`);
}
function readPack(){
  const index=readJSON('content/index.json');
  const editions=Object.fromEntries(index.chapters.map(c=>{
    if(typeof c.file!=='string'||!/^[a-z0-9-]+\.json$/.test(c.file))throw Error('Invalid chapter filename');
    return [c.file,readJSON('content/'+c.file)];
  }));
  return {index,editions,compatibility:readJSON('content/compatibility.json')};
}
function refresh(check){
  const pack=readPack(), registered=register(pack);
  for(const name of registered.assets)if(!fs.statSync(path.join(root,name),{throwIfNoEntry:false})?.isFile())throw Error('Missing reader art: '+name);
  const versions=html=>html.replace(/([a-z0-9-]+\.(?:css|js))\?v=[0-9a-f]{12}/g,(_,name)=>name+'?v='+digest(read(name)));
  const files=['index.html','offline-assets.json','sw.js'], originals=files.map(read);
  // Version the resource references outside the data block; prose is never rewritten.
  const html=embed(versions(originals[0].replace(tag,'<script type="application/json" id="history-content">{}</script>')),pack);
  const manifest=versions(originals[1]);
  const worker=versions(originals[2]).replace(/const VERSION="[a-f0-9]+"/,`const VERSION="${digest(html+manifest)}"`);
  for(const [n,revised] of [html,manifest,worker].entries()){
    if(revised===originals[n])continue;
    if(check)throw Error(files[n]+' is stale; run node ops/refresh-reader.cjs');
    fs.writeFileSync(path.join(root,files[n]),revised);
  }
}
if(require.main===module)refresh(process.argv.includes('--check'));
module.exports={embed,readPack};
