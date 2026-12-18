'use strict';
// Same schema/registration is used in the packer, CI fixtures and browser.
const HistoryContent=(()=>{
  const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  const object=(v,k)=>{if(!record(v))throw Error(k+': expected object');return v;};
  const array=(v,k)=>{if(!Array.isArray(v))throw Error(k+': expected array');return v;};
  function requireValue(ok,k){if(!ok)throw Error('Invalid reader content: '+k);}
  const string=v=>typeof v==='string'&&v.trim().length>0;
  const slug=v=>typeof v==='string'&&/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(v);
  const natural=v=>Number.isSafeInteger(v)&&v>0;
  const percent=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=100;
  const image=v=>typeof v==='string'&&/^(assets|ui)\/[a-zA-Z0-9][a-zA-Z0-9_-]*\.(webp|png|jpe?g)$/.test(v);
  const optional=(v,valid)=>v===undefined||valid(v);
  const routeName=v=>slug(v)&&!['home','chapters','chapter','film','map','diary','archive','bonus','uniform','bookmarks','settings','about','ending'].includes(v);
  function register(pack){
    object(pack,'pack');
    const manifest=object(pack.index,'index'), editions=object(pack.editions,'editions');
    requireValue(manifest.version===1,'manifest version');
    const chapterByKey=new Map(), partByKey=new Map(), choices=new Map(), nextChoices=new Map(), fromChoices=new Map();
    const chapters=[], parts=[], catalog=[], assets=new Set();
    function art(v,k){requireValue(image(v),k);assets.add(v);}
    const addKey=(map,key,v,k)=>{requireValue(!map.has(key),k+' '+key);map.set(key,v);};
    let hasBareEnding=false, lastAlias=0;
    for(const entry of array(manifest.chapters,'chapters')){
      const data=object(entry,'chapter');
      const {id,number,title,range,cover,file,profile,teaser,ending,legacyFilmMigration,legacyOffline}=data;
      requireValue(slug(id)&&natural(number)&&string(title)&&string(range)
        &&typeof file==='string'&&/^[a-z0-9-]+\.json$/.test(file)
        &&optional(profile,v=>v==='portrait')&&optional(teaser,v=>typeof v==='string'&&/^[a-z0-9-]+\.html$/.test(v))
        &&optional(legacyFilmMigration,v=>typeof v==='boolean')&&optional(legacyOffline,v=>typeof v==='boolean'),'chapter '+id);
      if(ending!==undefined){
        object(ending,'ending');
        requireValue(optional(ending.title,string)&&optional(ending.quote,string)&&optional(ending.bareAlias,v=>typeof v==='boolean'),'ending '+id);
        requireValue(!ending.bareAlias||!hasBareEnding,'duplicate bare ending alias');
        hasBareEnding||=ending.bareAlias===true;
      }
      const edition=object(editions[file],file), entries=array(data.parts,'catalog '+id);
      const declaredParts=array(edition.parts,file+' parts');
      requireValue(entries.length>0&&edition.id===id,'chapter catalog '+id);
      const chapter={id,number,title,range,cover,profile,teaser,ending,legacyFilmMigration,entries,start:entries[0]?.alias-1,total:entries.length,indices:[],legacyOffline,offlineAssets:new Set()};
      const offlineArt=(path,label)=>{
        art(path,label);
        chapter.offlineAssets.add(path);
      };
      offlineArt(cover,'chapter cover '+id);
      for(const path of data.offlineExtras===undefined?[]:array(data.offlineExtras,'offline extras'))offlineArt(path,'offline extra '+id);
      requireValue(!chapter.legacyOffline||!chapters.some(c=>c.legacyOffline),'multiple legacy offline chapters');
      chapters.push(chapter);
      addKey(chapterByKey,id,chapter,'chapter id');
      addKey(chapterByKey,String(number),chapter,'chapter number');
      const declared=new Map();
      for(const value of declaredParts){
        const part=object(value,'part');
        requireValue(slug(part.id),'part id');
        addKey(declared,part.id,part,'duplicate chapter part');
      }
      for(const [local,item] of entries.entries()){
        const {id:partId,alias,title,date,available}=object(item,'catalog part');
        requireValue(slug(partId)&&natural(alias)&&alias===lastAlias+1&&string(title)&&string(date)&&typeof available==='boolean','catalog '+partId);
        lastAlias=alias;
        const i=alias-1, part=declared.get(partId);
        requireValue(available===Boolean(part),'manifest mismatch '+partId);
        const info={chapter,local:local+1,index:i};
        addKey(partByKey,partId,info,'part id');
        addKey(partByKey,String(alias),info,'part alias');
        catalog[i]=info;
        if(!available)continue;
        declared.delete(partId);
        requireValue(string(part.title)&&string(part.date)&&string(part.place)&&optional(part.clarification,string)&&optional(part.diaryText,string),partId);
        if(part.image!==undefined)offlineArt(part.image,'image '+partId);
        if(part.thumbnail!==undefined)offlineArt(part.thumbnail,'thumbnail '+partId);
        const paragraphs=array(part.text,partId+' text');
        requireValue(paragraphs.length>0&&paragraphs.every(string),partId+' text');
        const starts=part.filmStarts===undefined?paragraphs.map((_,n)=>n):array(part.filmStarts,partId+' filmStarts');
        requireValue(starts.length>0&&starts[0]===0&&starts.every((v,n)=>Number.isInteger(v)&&v<paragraphs.length&&(!n||v>starts[n-1])),partId+' filmStarts');
        requireValue(optional(part.cinemaY,v=>Array.isArray(v)&&v.length===starts.length&&v.every(percent)),partId+' cinemaY');
        for(const [key,frame] of Object.entries(object(part.frames,partId+' frames'))){
          object(frame,partId+' frame '+key);
          requireValue(starts.some(n=>String(n)===key)&&string(frame.alt)&&optional(frame.title,string)&&optional(frame.focalY,percent)&&optional(frame.mobilePosition,v=>Array.isArray(v)&&v.length===2&&v.every(percent)),partId+' frame '+key);
          offlineArt(frame.src,partId+' frame source');
        }
        for(const rule of part.filmArt===undefined?[]:array(part.filmArt,partId+' filmArt')){
          object(rule,partId+' filmArt');
          requireValue(starts.includes(rule.from)&&string(rule.alt)&&optional(rule.style,v=>v==='sparring'),partId+' art rule');
          offlineArt(rule.src,partId+' fallback image');
        }
        if(part.readerFigure!==undefined){
          const {after,alt,caption,style}=object(part.readerFigure,partId+' readerFigure');
          requireValue(part.image!==undefined&&Number.isInteger(after)&&after>=0&&after<paragraphs.length&&string(alt)&&string(caption)&&optional(style,v=>v==='sparring'),partId+' reader figure fields');
        }
        parts[i]={...part,filmStarts:starts};
        chapter.indices.push(i);
      }
      requireValue(!declared.size,'parts not in catalog '+id);
      chapter.length=chapter.indices.length;
    }
    requireValue(Boolean(parts[0]),'no first part');
    // Previously shipped indices are permanent, with no silent fallback to a smaller reader.
    const compatibility=object(pack.compatibility,'compatibility');
    requireValue(compatibility.version===1,'compatibility version');
    const locked=array(compatibility.chapters,'published chapters');
    requireValue(locked.length>0&&locked[0]?.parts?.length>0,'missing compatibility floor');
    for(const entry of locked){
      const lock=object(entry,'published chapter'), chapter=chapterByKey.get(lock.id);
      requireValue(chapter&&chapter.number===lock.number,'published chapter '+lock.id);
      for(const protectedPart of array(lock.parts,'published chapter parts')){
        const item=object(protectedPart,'published part'), info=partByKey.get(item.id);
        requireValue(info&&info.chapter===chapter&&info.index+1===item.alias&&Boolean(parts[info.index]),'published part '+item.id);
      }
    }

    for(const entry of array(manifest.choices,'choices')){
      const choice=object(entry,'choice'), owner=partByKey.get(choice.part);
      requireValue(Boolean(owner&&parts[owner.index])&&routeName(choice.route)&&['nextLabel','title','alt','copy','label','returnLabel'].every(k=>string(choice[k])),'choice '+choice.route);
      art(choice.image,'choice image');
      owner.chapter.offlineAssets.add(choice.image);
      addKey(nextChoices,owner.index,choice,'multiple choices for part');
      for(const alias of [choice.route,...array(choice.aliases,'choice aliases')]){
        requireValue(routeName(alias),'choice alias');
        addKey(choices,alias,choice,'duplicate choice route');
      }
      const options=array(choice.options,'choice options');
      requireValue(options.length>0,'missing choice destinations');
      for(const option of options){
        const target=partByKey.get(object(option,'choice option').part);
        requireValue(Boolean(target&&parts[target.index])&&string(option.label),'choice destination');
        addKey(fromChoices,target.index,choice,'ambiguous choice destination');
      }
    }
    const archive=array(manifest.archive,'archive');
    for(const item of archive){
      object(item,'archive item');
      requireValue(string(item.title)&&string(item.caption),'archive metadata');
      art(item.src,'archive image');
    }
    const shellArt=manifest.offlineShellArt===undefined?[]:array(manifest.offlineShellArt,'offline shell art');
    for(const entry of shellArt){
      requireValue(typeof entry==='string'&&/^ui\/[a-z0-9-]+-[a-f0-9]{10}\.webp$/.test(entry),'invalid shared offline thumbnail');
      art(entry,'offline shell art');
    }
    return {chapters,chapterByKey,parts,catalog,partByKey,choices,nextChoices,fromChoices,archive,assets,shellArt};
  }
  return {register};
})();
if(typeof module!=='undefined')module.exports=HistoryContent;
