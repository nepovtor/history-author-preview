'use strict';
window.historyOffline=(()=>{
  let registration,worker,installPrompt,updateWaiting=false,banner='',inspection=0;
  let chapters=new Map();
  const ongoing=new Map(), terminal=new Map();
  const secure=location.protocol==='https:'||['localhost','127.0.0.1'].includes(location.hostname);
  const title=n=>n===1?'Первая глава':n===2?'Вторая глава':'Глава '+n;
  function refresh(){
    const root=document.querySelector('#screen .offline-settings');if(!root)return;
    for(const box of root.querySelectorAll('[data-offline-chapter]')){
      const id=box.dataset.offlineId, n=Number(box.dataset.offlineChapter), data=chapters.get(id);
      const active=ongoing.get(id), busy=!!active||!!data?.busy;
      const done=active?.done??data?.done??0,total=active?.total??data?.total??1;
      const status=box.querySelector('[data-offline-status]');
      status.textContent=busy
        ?active?.deleting?'Удаляю скачанные файлы…':`Проверяю и сохраняю файлы: ${done} из ${total}…`
        :updateWaiting?'Доступно обновление. Обновите приложение перед скачиванием главы.'
        :terminal.get(id)||banner||(data?.complete
          ?`${title(n)} сохранена. Можно читать без интернета.`
          :done?`Сохранено ${done} из ${total} файлов. Продолжите загрузку.`
          :data?`${title(n)} ещё не скачана.`:'Проверяю доступность чтения без интернета…');
      const size=box.querySelector('[data-offline-size]');
      size.hidden=!Number.isFinite(data?.bytes);
      if(!size.hidden)size.textContent='Иллюстрации: ≈ '+(data.bytes/1024/1024).toLocaleString('ru',{maximumFractionDigits:1})+' МБ';
      const progress=box.querySelector('progress');progress.hidden=!busy||!!active?.deleting;progress.max=total;progress.value=done;
      const download=box.querySelector('[data-offline-download]');
      download.disabled=!data||busy||updateWaiting||data.complete;
      download.textContent=data?.complete?'Глава скачана':done?'Продолжить загрузку':'Скачать главу';
      const cancel=box.querySelector('[data-offline-cancel]');
      cancel.hidden=!busy||!!active?.deleting;
      const clear=box.querySelector('[data-offline-delete]');
      clear.disabled=!data||busy||updateWaiting||done===0;
    }
    root.querySelector('[data-install]').textContent=installPrompt?'Установить HIStory':'Как установить приложение';
    root.querySelector('[data-update-app]').hidden=!updateWaiting;
  }
  function showInstallHelp(){
    const help=document.querySelector('#screen #install-help');if(!help)return;
    help.hidden=false;help.textContent=matchMedia('(display-mode:standalone)').matches?'Приложение уже открыто в отдельном окне.':'На iPhone: откройте ссылку в Safari → «Поделиться» → «На экран Домой». На Mac в Safari: «Файл» → «Добавить в Dock». В Chrome и Edge воспользуйтесь установкой приложения в меню браузера, если этот пункт доступен.';
  }
  function command(target,type,id,onProgress){
    return new Promise((resolve,reject)=>{
      if(!target){reject(Error('No matching offline worker'));return;}
      const {port1,port2}=new MessageChannel();
      const close=()=>{clearTimeout(timer);port1.close();};
      const fail=()=>{close();reject(Error('Offline worker did not answer'));};
      const timer=type==='DOWNLOAD'?undefined:setTimeout(fail,type==='DELETE'?120000:2500);
      port1.onmessage=({data})=>{
        if(data.type==='PROGRESS'){onProgress?.(data);return;}
        close();
        if(data.type==='RESULT')resolve(data.chapters);
        else reject(Object.assign(Error('Offline operation failed'),{cancelled:data.cancelled}));
      };
      port1.onmessageerror=fail;
      try{target.postMessage({type,id},[port2]);}catch{fail();}
    });
  }
  function setChapters(data){
    chapters=new Map(data.map(chapter=>[chapter.id,chapter]));
    banner='';
  }
  async function inspect(){
    const now=++inspection, target=navigator.serviceWorker?.controller;
    if(!target||target!==registration?.active)return;
    try{
      const data=await command(target,'STATUS');
      if(now!==inspection||target!==navigator.serviceWorker.controller)return;
      if(!Array.isArray(data))throw Error('Old offline worker');
      worker=target;setChapters(data);
    }catch{
      if(now!==inspection)return;
      worker=null;chapters.clear();banner='Офлайн-загрузки появятся после обновления приложения.';
    }
    refresh();
  }
  async function change(type,id){
    const data=chapters.get(id);
    if(type==='CANCEL'){
      await command(worker,type,id).catch(()=>{});
      return;
    }
    if(!worker||worker!==navigator.serviceWorker.controller||!data||updateWaiting||ongoing.has(id)||data.busy)return;
    terminal.delete(id);
    ongoing.set(id,{done:data.done,total:data.total,deleting:type==='DELETE'});refresh();
    try{
      const result=await command(worker,type,id,value=>{
        if(ongoing.has(id)){ongoing.set(id,value);refresh();}
      });
      if(result)setChapters(result);
      if(type==='DELETE')terminal.set(id,'Скачанная глава удалена. Заметки и прогресс сохранены.');
    }catch(error){
      terminal.set(id,error.cancelled?'Загрузка остановлена. Проверенные файлы можно использовать при продолжении загрузки.':
        type==='DELETE'?'Не удалось удалить скачанные файлы. Попробуйте ещё раз.':
        'Не удалось скачать всю главу. Проверьте интернет и свободное место, затем продолжите.');
    }finally{
      ongoing.delete(id);refresh();void inspect();
    }
  }
  if(secure&&'serviceWorker' in navigator){
    navigator.serviceWorker.register('./sw.js').then(reg=>{
      registration=reg;
      const checkUpdate=()=>{updateWaiting=!!reg.waiting;refresh();};
      function watchInstall(){
        const installing=reg.installing;
        installing?.addEventListener('statechange',()=>{checkUpdate();if(installing.state==='activated')void inspect();});
      }
      checkUpdate();watchInstall();
      reg.addEventListener('updatefound',watchInstall);
      navigator.serviceWorker.addEventListener('controllerchange',()=>{checkUpdate();void inspect();});
      navigator.serviceWorker.addEventListener('message',event=>{
        if(event.source===navigator.serviceWorker.controller&&event.data?.type==='OFFLINE_STATE')void inspect();
      });
      void inspect();
    }).catch(()=>{banner='В этой версии офлайн-загрузка недоступна. Откройте опубликованное приложение.';refresh();});
  }else banner='Офлайн-загрузка доступна по защищённой публичной ссылке. Локальный HTML можно сохранить вместе с фотографиями.';
  window.addEventListener('focus',()=>void inspect());
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;refresh();});
  window.addEventListener('appinstalled',()=>{installPrompt=null;refresh();});
  document.addEventListener('click',async e=>{
    const button=e.target.closest('button');if(!button)return;
    const id=button.closest('[data-offline-id]')?.dataset.offlineId;
    if(id){
      if(button.matches('[data-offline-download]'))void change('DOWNLOAD',id);
      if(button.matches('[data-offline-cancel]'))void change('CANCEL',id);
      if(button.matches('[data-offline-delete]'))void change('DELETE',id);
    }
    if(button.matches('[data-install]')){
      if(installPrompt){const prompt=installPrompt;installPrompt=null;try{await prompt.prompt();await prompt.userChoice;}catch{showInstallHelp();}finally{refresh();}}
      else showInstallHelp();
    }
    if(button.matches('[data-update-app]')&&registration?.waiting){
      button.disabled=true;
      if(await window.historySaveBeforeUpdate?.()===false){button.disabled=false;return;}
      navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});
      registration.waiting.postMessage({type:'ACTIVATE'});
    }
  });
  return {refresh,inspect};
})();
