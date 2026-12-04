'use strict';
window.historyOffline=(()=>{
  let registration,assets=[],cacheName='',controller,installPrompt,updateWaiting=false;
  let status='Проверяю доступность чтения без интернета…',busy=false,done=0;
  const secure=location.protocol==='https:'||['localhost','127.0.0.1'].includes(location.hostname);
  function refresh(){
    const root=document.querySelector('#screen .offline-settings');if(!root)return;
    root.querySelector('#offline-status').textContent=updateWaiting?'Доступно обновление. Обновите приложение перед скачиванием главы.':status;
    const progress=root.querySelector('progress');progress.hidden=!busy;progress.max=assets.length||1;progress.value=done;
    root.querySelector('[data-offline-download]').disabled=!registration||busy||updateWaiting;
    root.querySelector('[data-offline-cancel]').hidden=!busy;
    root.querySelector('[data-offline-clear]').disabled=!registration||busy||updateWaiting;
    root.querySelector('[data-install]').textContent=installPrompt?'Установить HIStory':'Как установить приложение';
    root.querySelector('[data-update-app]').hidden=!updateWaiting;
  }
  function showInstallHelp(){
    const help=document.querySelector('#screen #install-help');if(!help)return;
    help.hidden=false;help.textContent=matchMedia('(display-mode:standalone)').matches?'Приложение уже открыто в отдельном окне.':'На iPhone: откройте ссылку в Safari → «Поделиться» → «На экран Домой». На Mac в Safari: «Файл» → «Добавить в Dock». В Chrome и Edge воспользуйтесь установкой приложения в меню браузера, если этот пункт доступен.';
  }
  async function inspect(){
    if(!cacheName)return;
    const cache=await caches.open(cacheName),found=await Promise.all(assets.map(url=>cache.match(url)));
    const count=found.filter(Boolean).length;
    status=count===assets.length?'Первая глава сохранена. Можно читать без интернета.':count?`Сохранено ${count} из ${assets.length} файлов. Продолжите загрузку.`:'Первая глава ещё не скачана.';
    refresh();
  }
  async function download(){
    if(!registration||busy)return;
    busy=true;done=0;controller=new AbortController();refresh();
    try{
      const cache=await caches.open(cacheName);
      for(const url of assets){
        controller.signal.throwIfAborted();
        if(!await cache.match(url)){
          const response=await fetch(url,{signal:controller.signal,cache:'reload'});
          if(!response.ok||response.type==='opaque')throw Error('download');
          await cache.put(url,response);
        }
        done++;status=`Сохраняю главу: ${done} из ${assets.length} файлов…`;refresh();
      }
      await inspect();
    }catch(error){status=error.name==='AbortError'?'Загрузка остановлена. Уже сохранённые файлы доступны; загрузку можно продолжить.':'Не удалось скачать всю главу. Проверьте интернет и свободное место, затем повторите.';}
    finally{busy=false;controller=null;refresh();}
  }
  if(secure&&'serviceWorker' in navigator){
    Promise.all([navigator.serviceWorker.register('./sw.js'),fetch('./offline-assets.json').then(r=>{if(!r.ok)throw Error('manifest');return r.json();})]).then(async([reg,data])=>{
      registration=reg;assets=data.assets.map(url=>new URL(url,location.href).href);cacheName=data.cache;
      updateWaiting=!!reg.waiting;
      reg.addEventListener('updatefound',()=>{const worker=reg.installing;worker?.addEventListener('statechange',()=>{if(worker.state==='installed'&&navigator.serviceWorker.controller){updateWaiting=true;refresh();}});});
      await inspect();
    }).catch(()=>{status='В этой версии офлайн-загрузка недоступна. Откройте опубликованное приложение.';refresh();});
  }else status='Офлайн-загрузка доступна по защищённой публичной ссылке. Локальный HTML можно сохранить вместе с фотографиями.';
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;refresh();});
  window.addEventListener('appinstalled',()=>{installPrompt=null;refresh();});
  document.addEventListener('click',async e=>{
    const button=e.target.closest('button');if(!button)return;
    if(button.matches('[data-offline-download]'))download();
    if(button.matches('[data-offline-cancel]'))controller?.abort();
    if(button.matches('[data-offline-clear]')&&registration&&!busy){for(const name of await caches.keys())if(name.startsWith('history-chapter-'))await caches.delete(name);status='Скачанная глава удалена. Заметки и прогресс сохранены.';refresh();}
    if(button.matches('[data-install]')){
      if(installPrompt){const prompt=installPrompt;installPrompt=null;try{await prompt.prompt();await prompt.userChoice;}catch{showInstallHelp();}finally{refresh();}}
      else showInstallHelp();
    }
    if(button.matches('[data-update-app]')&&registration?.waiting){
      button.disabled=true;if(await window.historySaveBeforeUpdate?.()===false){button.disabled=false;return;}
      navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});registration.waiting.postMessage({type:'ACTIVATE'});
    }
  });
  return {refresh,inspect};
})();
