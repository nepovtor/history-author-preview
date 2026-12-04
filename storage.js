'use strict';
// One read/write transaction merges changes against the latest committed record.
window.createHistoryStore=function({initial,getState,apply,onChange,onError}){
  const writer=crypto.randomUUID?.()||String(Math.random()),key='history-reader-v1';
  const clone=v=>JSON.parse(JSON.stringify(v)),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const initialState=clone(initial);
  let baseline=clone(initial),db,doc,queue=Promise.resolve(),pending=0,failedPatches=[],replacement=null;
  const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('history-reader-v2'):null;
  const mapFields=['notes','offsets','filmSteps','resumeSteps'],sets=['bookmarks','completed'];
  function changes(a,b){
    const result=[];
    for(const field of Object.keys(b)){
      if(mapFields.includes(field))for(const id of new Set([...Object.keys(a[field]||{}),...Object.keys(b[field]||{})])){
        if(!same(a[field]?.[id],b[field]?.[id]))result.push({field,id,value:b[field]?.[id],base:a[field]?.[id]});
      }else if(sets.includes(field)){
        for(const id of new Set([...(a[field]||[]),...b[field]]))if(a[field].includes(id)!==b[field].includes(id))result.push({field,id,value:b[field].includes(id),set:true});
      }else if(!same(a[field],b[field]))result.push({field,value:b[field]});
    }
    return result;
  }
  function put(state,p){
    if(p.set){const items=new Set(state[p.field]);p.value?items.add(p.id):items.delete(p.id);state[p.field]=[...items];}
    else if(p.id!==undefined){if(p.value===undefined)delete state[p.field][p.id];else state[p.field][p.id]=p.value;}
    else state[p.field]=p.value;
  }
  function receive(next){
    if(doc&&next.revision<doc.revision)return;
    const unsent=changes(baseline,getState());doc=next;
    const display=clone(replacement?.state||doc.state);
    for(const [id,variants] of Object.entries(doc.conflicts||{})){
      const mine=variants.find(v=>v.writer===writer);if(mine)display.notes[id]=mine.text;
    }
    // Queued edits may not be in this transaction yet.
    for(const p of [...failedPatches,...queuedPatches.flat()])put(display,p);
    for(const p of unsent)put(display,p);
    apply(display);baseline=clone(display);onChange(doc.conflicts||{});
  }
  const queuedPatches=[];
  function transaction(update){return new Promise((resolve,reject)=>{
    const tx=db.transaction('reader','readwrite'),store=tx.objectStore('reader');let next;
    const req=store.get('current');
    req.onsuccess=()=>{try{next=req.result||{state:clone(initialState),conflicts:{},owners:{},revision:0};update(next);next.revision++;store.put(next,'current');}catch(error){tx.abort();reject(error);}};
    tx.oncomplete=()=>resolve(next);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Сохранение прервано'));
  });}
  const ready=new Promise((resolve,reject)=>{
    const request=indexedDB.open('history-reader-v2',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('reader');
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>onError(Error('Закройте старые вкладки приложения, чтобы открыть сохранения.'));
    request.onsuccess=()=>{db=request.result;db.onversionchange=()=>db.close();resolve();};
  }).then(()=>transaction(()=>{})).then(receive).catch(error=>{onError(error);throw error;});
  // A handled rejection keeps reading/export available when browser storage is disabled.
  ready.catch(()=>{});
  function enqueue(patches,replace){
    queuedPatches.push(patches);pending++;
    const work=queue.catch(()=>{}).then(()=>ready).then(()=>transaction(next=>{
      if(replace){next.state=clone(replace.state);next.conflicts=clone(replace.conflicts);next.owners={};return;}
      for(const p of patches){
        if(p.field==='notes'){
          const current=next.state.notes[p.id],owner=next.owners[p.id],noteWriter=p.legacy?'legacy-'+writer:writer;
          if(!same(current??'',p.base??'')&&!same(current??'',p.value??'')&&(owner!==noteWriter||p.legacy)){
            const variants=next.conflicts[p.id]||[];
            next.conflicts[p.id]=[...variants.filter(v=>v.writer!==noteWriter),{writer:noteWriter,text:p.value??''}];
          }else{put(next.state,p);next.owners[p.id]=noteWriter;}
        }else if(p.field==='filmSteps'&&p.id!==undefined&&p.value!==undefined)put(next.state,{...p,value:Math.max(next.state.filmSteps[p.id]||0,p.value)});else put(next.state,p);
      }
    })).then(next=>{
      queuedPatches.shift();if(replacement===replace)replacement=null;receive(next);
      try{localStorage.setItem(key,JSON.stringify({...next.state,_storeVersion:2,_revision:next.revision}));}catch{/* The authoritative IndexedDB transaction already committed. */}
      channel?.postMessage(next.revision);return true;
    }).catch(error=>{queuedPatches.shift();failedPatches.push(...patches);onError(error);return false;}).finally(()=>pending--);
    queue=work;return work;
  }
  async function refresh(){try{await ready;const tx=db.transaction('reader');const req=tx.objectStore('reader').get('current');req.onsuccess=()=>{if(req.result)receive(req.result);};}catch{}}
  channel?.addEventListener('message',refresh);
  window.addEventListener('focus',refresh);
  window.addEventListener('storage',e=>{
    if(e.key!==key||!e.newValue)return;
    try{
      const legacy=JSON.parse(e.newValue);if(legacy._storeVersion===2){refresh();return;}
      // Old open versions cannot erase newer data; recover their distinct notes.
      const patches=Object.entries(legacy.notes||{}).filter(([id,text])=>/^[0-7]$/.test(id)&&typeof text==='string'&&text&&text!==getState().notes[id]).map(([id,text])=>({field:'notes',id,value:text.slice(0,10000),base:undefined,legacy:true}));
      if(patches.length)enqueue(patches);
    }catch{}
  });
  return {
    ready,flush:()=>ready.then(()=>queue).catch(()=>queue),get pending(){return pending;},get unsaved(){return pending>0||failedPatches.length>0||!!replacement;},get conflicts(){return replacement?.conflicts||doc?.conflicts||{};},storedNote:id=>doc?.state.notes[id]||'',
    save(noteBase){if(replacement){replacement={state:clone(getState()),conflicts:replacement.conflicts};baseline=clone(getState());return enqueue([],replacement);}const snapshot=clone(getState()),patches=[...failedPatches,...changes(baseline,snapshot)];failedPatches=[];if(noteBase)for(const p of patches)if(p.field==='notes'&&p.id===noteBase.id)p.base=noteBase.text;baseline=snapshot;return patches.length?enqueue(patches):ready.then(()=>queue).then(value=>value!==false).catch(()=>false);},
    resetReading(){
      const cleared={current:0,completed:[],filmSteps:{},resumeSteps:{},lastRead:null,offsets:{}};
      const patches=Object.entries(cleared).map(([field,value])=>({field,value}));
      Object.assign(getState(),clone(cleared));baseline=clone(getState());return enqueue(patches);
    },
    replace(value,conflicts={}){baseline=clone(value);failedPatches=[];replacement={state:clone(value),conflicts:clone(conflicts)};apply(clone(value));return enqueue([],replacement);},
    resolve(id,text){
      const known=clone(doc?.conflicts[id]||[]),previous=doc?.state.notes[id];
      queue=queue.catch(()=>{}).then(()=>ready).then(()=>transaction(next=>{
        const remaining=(next.conflicts[id]||[]).filter(v=>!known.some(k=>k.writer===v.writer&&k.text===v.text));
        if(next.state.notes[id]!==previous&&next.state.notes[id]!==text)remaining.push({writer:'concurrent-'+next.revision,text:next.state.notes[id]||''});
        next.state.notes[id]=text;next.owners[id]=writer;
        if(remaining.length)next.conflicts[id]=remaining;else delete next.conflicts[id];
      })).then(next=>{receive(next);try{localStorage.setItem(key,JSON.stringify({...next.state,_storeVersion:2,_revision:next.revision}));}catch{/* The authoritative IndexedDB transaction already committed. */}channel?.postMessage(next.revision);return true;}).catch(error=>{onError(error);return false;});return queue;
    }
  };
};
