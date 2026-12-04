/* HIStory controls use the pinned MIT simple-liquid-glass optical layer. */
(()=>{
  const reduced=matchMedia('(prefers-reduced-transparency: reduce)'),motion=matchMedia('(prefers-reduced-motion: reduce)');
  const selectors='.primary,.icon-button,.film-exit,.film-arrow,.film-next,.setting-buttons button,.interest-link,.map-pin,.diary-selector,.bottom-nav,.app-header,.continue-card,dialog,.menu-action,.chapter-item,.bonus-item';
  const mounted=new Map();let frame=0;
  function sourceFor(host){
    if(host.closest('.film'))return document.querySelector('.film-picture img')?'.film-picture':null;
    if(host.matches('.bottom-nav,.app-header,dialog'))return '#screen';
    if(host.matches('.home-copy .primary,.continue-card'))return '.home-art';
    if(host.matches('.interest-link'))return '.interest-art';
    if(host.matches('.map-pin'))return '.map-sheet>img';
    return null;
  }
  function refresh(){
    cancelAnimationFrame(frame);
    document.querySelectorAll(selectors).forEach(host=>host.classList.add('liquid-surface'));
    for(const [host,glass] of mounted){
      if(!host.isConnected||!glass.isConnected||!host.getClientRects().length||host.closest('dialog:not([open])')||reduced.matches){glass.remove();host.classList.remove('has-liquid-optics');mounted.delete(host);}
    }
    if(reduced.matches||!customElements.get('liquid-glass'))return;
    document.querySelectorAll('.liquid-surface').forEach(host=>{
      if(mounted.has(host)||host.closest('.route-snapshot')||!host.getClientRects().length||host.closest('dialog:not([open])'))return;
      const source=sourceFor(host),backdrop=source&&document.querySelector(source);
      if(!backdrop||backdrop.contains(host))return;
      const glass=document.createElement('liquid-glass'),style=getComputedStyle(host),radius=Math.min(48,parseFloat(style.borderRadius)||20);
      glass.className='liquid-optics';glass.setAttribute('aria-hidden','true');glass.inert=true;
      for(const [name,value] of Object.entries({'backdrop-selector':source,'radius':radius,'strength':'.12','blur':'2','frost':'.08','saturation':'135','border-color':'rgba(255,255,255,.34)','lens-profile':'material','reveal':'immediate'}))glass.setAttribute(name,String(value));
      host.classList.add('has-liquid-optics');host.prepend(glass);mounted.set(host,glass);
    });
  }
  function schedule(){cancelAnimationFrame(frame);frame=requestAnimationFrame(refresh);}
  function freezeSnapshot(source,copy){
    const originals=source.querySelectorAll('liquid-glass'),clones=copy.querySelectorAll('liquid-glass');
    clones.forEach((clone,i)=>{
      const still=document.createElement('span');still.className='liquid-still';still.setAttribute('aria-hidden','true');
      const canvas=originals[i]?.shadowRoot?.querySelector('canvas');
      if(canvas?.width&&canvas.height){const bitmap=document.createElement('canvas');bitmap.width=canvas.width;bitmap.height=canvas.height;try{bitmap.getContext('2d').drawImage(canvas,0,0);still.append(bitmap);}catch{/* The static material remains when a renderer cannot be copied. */}}
      clone.replaceWith(still);
    });
  }
  reduced.addEventListener('change',schedule);motion.addEventListener('change',schedule);
  document.addEventListener('click',()=>queueMicrotask(schedule));
  document.addEventListener('close',schedule,true);document.addEventListener('toggle',schedule,true);
  window.addEventListener('resize',schedule);window.addEventListener('pageshow',schedule);
  window.historyGlass={refresh,schedule,freezeSnapshot,count:()=>mounted.size};
})();
