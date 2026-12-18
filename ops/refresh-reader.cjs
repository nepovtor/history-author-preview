'use strict';
// Generate one edition for HTTP, offline app shell and static file:// previews.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {register}=require('../content.js');
const root=path.join(__dirname,'..');
const sha256=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const short=bytes=>sha256(bytes).slice(0,16);
const tag=/<script type="application\/json" id="history-content">[^<]*<\/script>/;
const encode=pack=>JSON.stringify(pack).replace(/</g,'\\u003c');
function embed(html,pack){
  if(!tag.test(html))throw Error('Missing inline reader data element');
  return html.replace(tag,()=>`<script type="application/json" id="history-content">${encode(pack)}</script>`);
}
function readPack(workspace=root){
  const readJSON=name=>JSON.parse(fs.readFileSync(path.join(workspace,name),'utf8'));
  const index=readJSON('content/index.json');
  const editions=Object.fromEntries(index.chapters.map(c=>{
    if(typeof c.file!=='string'||!/^[a-z0-9-]+\.json$/.test(c.file))throw Error('Invalid chapter filename');
    return [c.file,readJSON('content/'+c.file)];
  }));
  return {index,editions,compatibility:readJSON('content/compatibility.json')};
}
function refresh(check,workspace=root){
  const read=name=>fs.readFileSync(path.join(workspace,name),'utf8');
  const pack=readPack(workspace), registered=register(pack);
  for(const name of registered.assets)if(!fs.statSync(path.join(workspace,name),{throwIfNoEntry:false})?.isFile())throw Error('Missing reader art: '+name);
  const files=['index.html','offline-assets.json','sw.js'], originals=files.map(read);
  // Version the resource references outside the data block; prose is never rewritten.
  const template=originals[0].replace(tag,'<script type="application/json" id="history-content">{}</script>');
  const versioned=template.replace(/([a-z0-9-]+\.(?:css|js))\?v=[0-9a-f]{12}/g,(_,name)=>name+'?v='+short(read(name)).slice(0,12));
  const html=embed(versioned,pack);
  const resources=[...versioned.matchAll(/(?:src|href)="([a-z0-9-]+\.(?:css|js)\?v=[0-9a-f]{12})"/g)].map(m=>m[1]);
  const shell=[
    'index.html','chapter-2.html','manifest.webmanifest','offline-assets.json',...resources,
    ...fs.readdirSync(path.join(workspace,'icons')).filter(name=>/^history-icon-v1-[0-9]+\.png$/.test(name)).sort().map(name=>'icons/'+name),
    // Small immutable covers and thumbnails keep the reader chrome usable without bulk art.
    ...registered.shellArt
  ];
  const chapters=registered.chapters.flatMap(chapter=>{
    if(!chapter.length)return [];
    let bytes=0;
    const assets=[...chapter.offlineAssets].filter(name=>!shell.includes(name)).sort().map(pathname=>{
      const content=fs.readFileSync(path.join(workspace,pathname));
      bytes+=content.length;
      return {path:pathname,sha256:sha256(content)};
    });
    if(!assets.length)return [];
    const cache='history-offline-'+chapter.id+'-'+short(JSON.stringify(assets));
    return [{id:chapter.id,number:chapter.number,cache,assets,bytes,...(chapter.legacyOffline?{legacy:true}:{})}];
  });
  const release={version:2,shell,chapters};
  const manifest=JSON.stringify(release,null,2)+'\n';
  const worker=originals[2]
    .replace(/const VERSION="[a-f0-9]+"/,`const VERSION="${short(html+manifest+originals[2].replace(/const VERSION="[a-f0-9]+"/,'const VERSION=""').replace(/^const RELEASE=.*;$/m,'const RELEASE={};'))}"`)
    .replace(/^const RELEASE=.*;$/m,()=>`const RELEASE=${JSON.stringify(release)};`);
  for(const [n,revised] of [html,manifest,worker].entries()){
    if(revised===originals[n])continue;
    if(check)throw Error(files[n]+' is stale; run node ops/refresh-reader.cjs');
    fs.writeFileSync(path.join(workspace,files[n]),revised);
  }
}
if(require.main===module)refresh(process.argv.includes('--check'));
module.exports={embed,readPack,refresh};
