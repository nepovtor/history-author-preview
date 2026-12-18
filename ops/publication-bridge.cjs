'use strict';
// Trusted local builder: no editorial DB, no Telegram and no network.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {register}=require('../content.js');
const {readPack,refresh}=require('./refresh-reader.cjs');
const source=path.resolve(__dirname,'..');
const baseFiles=['index.html','chapter-2.html','manifest.webmanifest','offline-assets.json','app.js','content.js','offline.js','reader-analytics.js','storage.js','styles.css','sw.js'];
const maxPack=512*1024;
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const isObject=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const allowed=(value,keys,label)=>{
  if(!isObject(value)||Object.keys(value).some(key=>!keys.includes(key)))throw Error('Unexpected '+label+' fields');
  return value;
};
const each=(list,fn)=>{
  if(!Array.isArray(list))throw Error('Expected reader list');
  list.forEach(fn);
};
function normalized(pack){
  allowed(pack,['index','editions','compatibility'],'pack');
  allowed(pack.index,['version','chapters','choices','archive','offlineShellArt'],'index');
  each(pack.index.chapters,c=>{
    allowed(c,['id','number','title','range','cover','file','profile','teaser','ending','legacyFilmMigration','legacyOffline','offlineExtras','parts'],'chapter');
    if(c.teaser!==undefined&&c.teaser!=='chapter-2.html')throw Error('Unapproved teaser pathname');
    if(c.ending!==undefined)allowed(c.ending,['title','quote','bareAlias'],'chapter ending');
    each(c.parts,e=>{
      allowed(e,['id','alias','title','date','available'],'part catalog');
      if(e.available!==true)throw Error('Publication requires a complete edition');
    });
  });
  allowed(pack.editions,pack.index.chapters.map(c=>c.file),'edition files');
  for(const edition of Object.values(pack.editions)){
    allowed(edition,['id','parts'],'edition');
    each(edition.parts,p=>{
      allowed(p,['id','title','date','place','image','frames','text','filmStarts','cinemaY','filmArt','thumbnail','clarification','readerFigure','diaryText'],'part');
      // PHP associative decoding turns sequential object keys into arrays.
      if(Array.isArray(p.frames))p.frames=Object.fromEntries(p.frames.entries());
      if(!isObject(p.frames))throw Error('Missing frame index');
      for(const f of Object.values(p.frames))allowed(f,['src','alt','mobilePosition','title','focalY'],'frame');
      if(p.filmArt!==undefined)each(p.filmArt,a=>allowed(a,['from','src','alt','style'],'fallback art'));
      if(p.readerFigure!==undefined)allowed(p.readerFigure,['after','alt','caption','style'],'reader figure');
    });
  }
  each(pack.index.choices,c=>{
    allowed(c,['part','route','aliases','nextLabel','title','image','alt','copy','label','returnLabel','options'],'choice');
    each(c.options,o=>allowed(o,['part','label'],'choice option'));
  });
  each(pack.index.archive,i=>allowed(i,['src','title','caption'],'archive entry'));
  allowed(pack.compatibility,['version','chapters'],'compatibility');
  each(pack.compatibility.chapters,c=>{
    allowed(c,['id','number','parts'],'compatibility chapter');
    each(c.parts,p=>allowed(p,['id','alias'],'compatibility alias'));
  });
  const content=register(pack);
  const floor=content.chapters.map(c=>({id:c.id,number:c.number,parts:c.entries.map(({id,alias})=>({id,alias}))}));
  if(JSON.stringify(pack.compatibility.chapters.map(c=>({id:c.id,number:c.number,parts:c.parts.map(({id,alias})=>({id,alias}))})))!==JSON.stringify(floor)){
    throw Error('Compatibility must list all published chapter and part aliases');
  }
  const slots=content.parts.map((p,i)=>({
    id:p.id,alias:i+1,chapter:content.catalog[i].chapter.id,number:content.catalog[i].chapter.number,starts:p.filmStarts
  }));
  return {pack,content,slots};
}
function requireCompatible(previous,candidate){
  for(const known of previous){
    const value=candidate[known.alias-1];
    if(!value||value.id!==known.id||value.chapter!==known.chapter||value.number!==known.number||known.starts.some((start,n)=>value.starts[n]!==start)){
      throw Error('Cannot remove or renumber previously published reading slots');
    }
  }
}
function enclosedFile(dir,relative){
  const full=path.join(dir,relative);
  if(!full.startsWith(dir+path.sep)||fs.realpathSync(full)!==full||!fs.lstatSync(full).isFile())throw Error('Unsafe release input file');
  return full;
}
function stagedWebP(filename){
  const bytes=fs.readFileSync(filename);
  if(bytes.length<20||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP'||bytes.readUInt32LE(4)!==bytes.length-8)
    throw Error('Approved staging images must be valid static WebP');
  let offset=12,picture=0;
  while(offset+8<=bytes.length){
    const type=bytes.toString('ascii',offset,offset+4),length=bytes.readUInt32LE(offset+4);
    if(!['VP8 ','VP8L','VP8X','ALPH','ICCP'].includes(type))throw Error('Remove metadata and animation from staged WebP');
    if(type==='VP8 '||type==='VP8L')picture++;
    offset+=8+length+(length%2);
  }
  if(offset!==bytes.length||picture!==1)throw Error('Invalid approved WebP frame');
}
const JSONFile=(name,value)=>fs.writeFileSync(name,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
function build(input,out,approved){
  const inputStat=fs.lstatSync(input);
  if(!inputStat.isFile()||inputStat.size>maxPack)throw Error('Invalid pack size');
  const {pack,content,slots}=normalized(JSON.parse(fs.readFileSync(input,'utf8')));
  const baseline=normalized(readPack());
  requireCompatible(baseline.slots,slots);
  for(const old of baseline.content.chapters){
    const c=content.chapterByKey.get(old.id);
    for(const key of ['legacyOffline','legacyFilmMigration','profile','teaser']){
      if(c[key]!==old[key])throw Error('Reader compatibility settings cannot change through publication');
    }
    if(c.ending?.bareAlias!==old.ending?.bareAlias)throw Error('Existing ending links must remain available');
  }
  for(const [name,old] of baseline.content.choices){
    if(content.choices.get(name)?.part!==old.part)throw Error('Existing chooser links must remain available');
  }
  if(!fs.lstatSync(out).isDirectory()||fs.realpathSync(out)!==out||fs.readdirSync(out).length)throw Error('Invalid draft directory');
  const reader=path.join(out,'reader');fs.mkdirSync(reader,{mode:0o700});
  const files=new Map();
  for(const name of baseFiles)files.set(name,enclosedFile(source,name));
  const runtimeArt=new Set();
  for(const name of baseFiles.filter(x=>['index.html','chapter-2.html','app.js','styles.css','manifest.webmanifest'].includes(x))){
    // The existing generated block is from a previous edition, not the current source.
    const text=fs.readFileSync(files.get(name),'utf8').replace(/<script type="application\/json" id="history-content">[^<]*<\/script>/,'');
    for(const found of text.matchAll(/\b((?:assets|ui|icons)\/[a-zA-Z0-9][a-zA-Z0-9_-]*\.(?:webp|png|jpe?g))\b/g))runtimeArt.add(found[1]);
  }
  for(const name of fs.readdirSync(path.join(source,'icons'))){
    if(/^history-icon-v1-[0-9]+\.png$/.test(name))runtimeArt.add('icons/'+name);
  }
  let total=0;
  for(const name of new Set([...runtimeArt,...content.assets])){
    const {dir,base}=path.parse(name);
    // The optional staging dir contains only artwork cleared by the operator.
    const useStaged=approved&&dir==='assets'&&fs.existsSync(path.join(approved,base));
    if(!useStaged&&!runtimeArt.has(name)&&!baseline.content.assets.has(name))throw Error('Image is not in the published reader or approved art folder');
    const filename=useStaged?enclosedFile(approved,base):enclosedFile(source,name);
    const size=fs.statSync(filename).size;
    total+=size;
    if(size>16*1024*1024||total>256*1024*1024||files.size>=950)throw Error('Artwork exceeds release limit');
    if(useStaged){
      if(!base.endsWith('.webp'))throw Error('Approved staging images must use WebP');
      stagedWebP(filename);
    }
    files.set(name,filename);
  }
  for(const [name,from] of files){
    const dest=path.join(reader,name);
    fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});fs.copyFileSync(from,dest,fs.constants.COPYFILE_EXCL);
  }
  const data=path.join(reader,'content');fs.mkdirSync(data,{mode:0o700});
  JSONFile(path.join(data,'index.json'),pack.index);
  JSONFile(path.join(data,'compatibility.json'),pack.compatibility);
  for(const [name,file] of Object.entries(pack.editions))JSONFile(path.join(data,name),file);
  refresh(false,reader);refresh(true,reader);
  JSONFile(path.join(out,'preview.json'),readPack(reader));
  JSONFile(path.join(out,'slots.json'),slots);
  const hashes={};
  for(const name of [...files.keys(),...fs.readdirSync(data).map(name=>'content/'+name)].sort()){
    hashes[name]=sha(fs.readFileSync(path.join(reader,name)));
  }
  JSONFile(path.join(out,'hashes.json'),hashes);
}
if(require.main===module){
  try{
    if(process.argv.length===4&&process.argv[2]==='baseline'){
      JSONFile(process.argv[3],readPack());
    }else if(process.argv.length===5||process.argv.length===6){
      const [, ,action,input,out,approved]=process.argv;
      if(action!=='build'||![input,out,...(approved?[approved]:[])].every(item=>path.isAbsolute(item)))throw Error('Invalid build invocation');
      build(input,out,approved);
    }else throw Error('Expected baseline or build');
  }catch(error){process.stderr.write(error.message+'\n');process.exitCode=1;}
}
module.exports={normalized,requireCompatible,build};
