'use strict';
const $ = (s) => document.querySelector(s);
const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const KEY = 'history-reader-v1';
function legacyFilmParts(text) {
  const parts=[];
  let rest=text.trim();
  while(rest.length>80) {
    let cut=0;
    for(let i=80;i>=45;i--) {
      if(/[.!?…,:;—]/.test(rest[i-1])&&/\s/.test(rest[i])) {cut=i;break;}
    }
    if(!cut) for(let i=80;i>=45;i--) if(/\s/.test(rest[i])) {cut=i;break;}
    if(!cut) cut=80;
    parts.push(rest.slice(0,cut).trim());
    rest=rest.slice(cut).trim();
  }
  if(rest) parts.push(rest);
  return parts;
}
// Stable, global part offsets preserve old links, notes and reader backups.
// The second chapter can be previewed a part at a time, never renumbering part 1.
const secondParts=typeof CHAPTER_TWO!=='undefined'&&Array.isArray(CHAPTER_TWO)?CHAPTER_TWO:[];
const plannedTitles=['Сорок пять секунд','Картошка','Время','Дневальный'];
const PARTS=[...STORY,...secondParts];
const CHAPTERS=[
  {
    number:1,title:'Первые дни службы',range:'Минск · Симферополь · Севастополь',
    cover:'ui/cover-compact-a8e4d2c0c0.webp',start:0,length:STORY.length,total:STORY.length
  },
  {
    number:2,title:'Сорок пять секунд',range:'Севастополь · 26–29 ноября 1990',
    cover:secondParts[0]?.cover||secondParts[0]?.image||'ui/episode-3-thumb-772b3ac758.webp',
    planned:plannedTitles,start:STORY.length,length:secondParts.length,total:Math.max(plannedTitles.length,secondParts.length)
  }
];
function chapterOf(i){return i<STORY.length?CHAPTERS[0]:CHAPTERS[1];}
function localNumber(i){return i-chapterOf(i).start+1;}
function partLabel(i){return `Глава ${chapterOf(i).number} · Часть ${localNumber(i)}`;}
function completedIn(chapter){
  return state.completed.filter(i=>i>=chapter.start&&i<chapter.start+chapter.length).length;
}
function afterPart(i,fullText=false){
  if(i===3)return '#interest';
  const chapter=chapterOf(i);
  if(localNumber(i)<chapter.length)return fullText?chapterLink(i+1):filmLink(i+1,0);
  if(chapter.length<chapter.total)return '#chapters/'+chapter.number;
  return chapter.number===1?'#ending':'#ending/'+chapter.number;
}
function advanceLabel(i){
  if(i===3)return 'Выбрать интересующую тему';
  const chapter=chapterOf(i);
  if(localNumber(i)<chapter.length)return 'Следующая часть';
  return chapter.length===chapter.total?'Завершить главу':'К оглавлению';
}
const FILM_STARTS=[
  [0,1,2,3,4],
  [0,1],
  [0,1,2,4,6],
  [0,2,4,6],
  [0,1,3,4,5],
  [0],
  [0,1,2,3,4],
  [0,1,2],
  ...secondParts.map(part=>part.text.map((_,n)=>n))
];
const FILM_SCENES=PARTS.map((s,i)=>FILM_STARTS[i].map((paragraph,n)=>{
  const endParagraph=FILM_STARTS[i][n+1]??s.text.length;
  return {paragraph,endParagraph,text:s.text.slice(paragraph,endParagraph).join('\n\n')};
}));
let storageOK = true,loadWarning='';
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch(error) {if(error instanceof SyntaxError)loadWarning='Сохранение повреждено. Восстановите резервную копию в настройках.';else storageOK=false;}
const validIndex = n => Number.isInteger(n) && n >= 0 && n < PARTS.length;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
function validReadingRoute(value) {
  if(typeof value !== 'string')return false;
  const match=value.match(/^#(film|chapter)\/(\d+)(?:\/(\d+))?$/);
  if(!match)return false;
  const i=Number(match[2])-1;
  return validIndex(i)&&(match[1]==='chapter'?!match[3]:Number(match[3])>=1&&Number(match[3])<=FILM_SCENES[i].length);
}
function cleanState(data) {
  data=record(data)?data:{};
  const indices=value=>Array.isArray(value)?[...new Set(value.filter(validIndex))]:[];
  const entries=(value,accept,convert=x=>x)=>Object.fromEntries(record(value)?Object.entries(value).filter(([key,v])=>validIndex(Number(key))&&String(Number(key))===key&&accept(v,Number(key))).map(([key,v])=>[key,convert(v,Number(key))]):[]);
  return {
    current:validIndex(data.current)?data.current:0,
    completed:indices(data.completed),bookmarks:indices(data.bookmarks),
    offsets:entries(data.offsets,v=>record(v)&&Number.isFinite(v.y)&&v.y>=0,v=>({y:Math.min(v.y,1e7),ratio:Number.isFinite(v.ratio)?Math.max(0,Math.min(1,v.ratio)):0})),
    notes:entries(data.notes,v=>typeof v==='string',v=>v.slice(0,10000)),
    filmSteps:entries(data.filmSteps,v=>Number.isInteger(v)&&v>=0,(v,i)=>data.filmVersion===3?Math.min(v,FILM_SCENES[i].length-1):v),
    resumeSteps:entries(data.resumeSteps,v=>Number.isInteger(v)&&v>=0,(v,i)=>Math.min(v,FILM_SCENES[i].length-1)),
    lastRead:validReadingRoute(data.lastRead)?data.lastRead:null,
    filmVersion:3,fontSize:[16,18,20,22,24].includes(data.fontSize)?data.fontSize:18,
    theme:data.theme==='light'?'light':'dark'
  };
}
const state=cleanState(saved);
if(Object.keys(saved).length&&saved.filmVersion!==3) {
  // Earlier saves counted either original paragraphs or 80-character chunks.
  const oldParagraphs=saved.filmVersion===2?PARTS.map(s=>s.text.flatMap((text,paragraph)=>legacyFilmParts(text).map(()=>paragraph))):null;
  const sceneForOldStep=(i,step)=>{
    const paragraph=oldParagraphs?oldParagraphs[i][step]:step;
    return Math.max(0,FILM_SCENES[i].findIndex(scene=>paragraph>=scene.paragraph&&paragraph<scene.endParagraph));
  };
  for(const [key,step] of Object.entries(state.filmSteps)) {
    const i=Number(key);
    if(validIndex(i)&&Number.isInteger(step)) state.filmSteps[i]=sceneForOldStep(i,step);
  }
  const match=location.hash.match(/^#film\/(\d+)\/(\d+)$/);
  if(match&&validIndex(Number(match[1])-1)&&Number(match[1])<=STORY.length) {
    const i=Number(match[1])-1;
    history.replaceState(null,'',location.pathname+location.search+`#film/${i+1}/${sceneForOldStep(i,Number(match[2])-1)+1}`);
  }
}
function readingLink() {return state.lastRead||filmLink(state.current);}
let route = '', readerIndex = null, scrollFrame = 0, toastTimer, restoring = false, renderVersion = 0;
function toast(message) { $('#toast').textContent = message; $('#toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3000); }
const store=createHistoryStore({initial:state,getState:()=>state,apply:value=>Object.assign(state,cleanState(value)),onChange:()=>{storageOK=true;applySettings();updateConflicts();if(['home','chapters','bookmarks'].includes(route))requestAnimationFrame(()=>{if(['home','chapters','bookmarks'].includes(route))render();});},onError:()=>{storageOK=false;toast('Не удалось сохранить. Скачайте резервную копию перед закрытием.');const status=$('#note-status');if(status)status.textContent='Не сохранено. Скачайте заметки перед закрытием.';}});
function persist(noteBase){return store.save(noteBase);}
function updateConflicts(){
  const box=$('#note-conflicts'),note=$('[data-note]');if(!box||!note)return;
  const variants=store.conflicts[note.dataset.note]||[];
  box.hidden=!variants.length;
  box.innerHTML=variants.length?'<h2>Заметка изменена в другой вкладке</h2><p>Оба варианта сохранены. Выберите текст, который оставить, или объедините его в поле заметки.</p>'+[store.storedNote(note.dataset.note),...variants.map(v=>v.text)].filter((v,i,a)=>a.indexOf(v)===i).map((text,n)=>'<pre>'+esc(text)+'</pre><button class="primary" data-resolve-note="'+n+'">Оставить этот вариант</button>').join('')+'<button class="primary" data-resolve-draft>Сохранить текст из поля заметки</button>':'';
  if(document.activeElement!==note){note.value=state.notes[note.dataset.note]||'';note.historyBase=note.value;}
}

function restartStory() { cancelAnimationFrame(scrollFrame); readerIndex=null; store.resetReading(); if(location.hash==='#home')render(); else location.hash='home'; }
function applySettings() { document.documentElement.style.setProperty('--reader-size',state.fontSize+'px'); document.body.classList.toggle('light-reading',state.theme==='light'); }
function chapterLink(i) { return '#chapter/'+(i+1); }
function filmLink(i, step) { const remembered=state.resumeSteps[i]??state.filmSteps[i]; const scene=step ?? (Number.isInteger(remembered) ? Math.min(FILM_SCENES[i].length-1,Math.max(0,remembered)) : 0); return '#film/'+(i+1)+'/'+(scene+1); }
function updateFilmAdvance() {
  const caption=$('.film-caption'),next=$('.film-next');
  if(!caption||!next)return;
  const more=caption.scrollHeight-caption.clientHeight-caption.scrollTop>2;
  next.classList.toggle('film-read-more',more);
  next.setAttribute('aria-label',more?'Прочитать дальше':next.dataset.nextLabel);
}
function header(title, sub='') { $('#header-title').textContent=title; $('#header-subtitle').textContent=sub; $('#header-subtitle').hidden=!sub; $('#header-back').innerHTML=icon(route==='home'?'anchor':'back'); $('#header-back').setAttribute('aria-label',route==='home'?'О приложении':['settings','diary'].includes(route)?'Вернуться к чтению':'На главный экран'); }
const tabs=[['home','История','home'],['map','Карта','map'],['diary','Дневник','book'],['archive','Архив','archive'],['bonus','Бонусы','star']];
let pendingTabRoute=null;
function nav(active) {
  for(const [selector,style] of [['.phone > .bottom-nav',''],['#desktop-nav','menu-action']]){
    const bar=$(selector);
    if(!bar.firstElementChild)bar.innerHTML=tabs.map(([id,label,ic])=>`<a class="${style}" href="#${id}">${icon(ic)}<span>${label}</span></a>`).join('');
    for(const link of bar.children){
      if(link.getAttribute('href')==='#'+active)link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
  }
}
function progress(i) { if(state.completed.includes(i)) return 100; return Math.max(Math.round((state.offsets[i]?.ratio||0)*100),Number.isInteger(state.filmSteps[i])?Math.round(state.filmSteps[i]/FILM_SCENES[i].length*100):0); }
const homeThumbnails={"assets/scene-03-5733dda75a.webp":"ui/episode-1-thumb-19b8a5c26e.webp","assets/scene-06-109b9a2766.webp":"ui/episode-2-thumb-9bfd8bc82c.webp","assets/scene-08-5c9cd25779.webp":"ui/episode-3-thumb-772b3ac758.webp","assets/scene-15-03067b2ee9.webp":"ui/episode-4-thumb-67d5eb5684.webp"};
function home() { const i=state.current,s=PARTS[i];return `<section class="home"><div class="home-art" aria-hidden="true"><picture><source media="(max-width: 899px)" srcset="ui/cover-compact-a8e4d2c0c0.webp"><img fetchpriority="high" src="assets/cover-v1-737935930f.webp" width="1086" height="1448" alt=""></picture></div><div class="home-copy"><h1 class="wordmark">HIStory<span class="red-star" aria-hidden="true">★</span></h1><p class="home-subtitle">Реальная история<br>службы на флоте</p><a class="primary" href="${readingLink()}"><span class="play-triangle" aria-hidden="true"></span>${state.lastRead?'Продолжить чтение':'Начать читать'}</a></div><a class="continue-card" href="${readingLink()}">${s.image?`<img loading="lazy" decoding="async" fetchpriority="low" src="${homeThumbnails[s.image]||s.image}" alt="">`:`<span class="continue-placeholder" aria-hidden="true">${localNumber(i)}</span>`}<div><small>${partLabel(i)} из ${chapterOf(i).total}</small><strong>${s.title}</strong><div class="progress-row"><div class="progress"><span style="width:${progress(i)}%"></span></div><em>${progress(i)}%</em></div></div>${icon('next')}</a><a class="home-chapters-link" href="#chapters">Главы и части</a></section>`; }
function chapterRows(indices,bookmarks=false){
  return indices.map(i=>{
    const current=state.current===i&&state.lastRead;
    const prefix=bookmarks?`Глава ${chapterOf(i).number} · `:'';
    const done=state.completed.includes(i);
    return `<a class="chapter-item${current?' current':''}" href="${filmLink(i)}" ${current?'aria-current="location"':''}>
      <span class="chapter-number"><span class="sr-only">Часть </span>${String(localNumber(i)).padStart(2,'0')}</span>
      <div><strong>${esc(PARTS[i].title)}</strong><small>${prefix}${esc(PARTS[i].date)}</small></div>
      ${done?'<span class="sr-only">Прочитано</span>':''}${icon(done?'check':'next')}
    </a>`;
  }).join('');
}
function chapters(requested){
  const selected=CHAPTERS.find(c=>String(c.number)===requested)?.number;
  return `<section class="page contents"><h1 class="page-heading">Главы и части</h1>
    ${CHAPTERS.map(c=>{
      const open=selected===c.number, id='parts-'+c.number;
      const available=Array.from({length:c.length},(_,n)=>c.start+n);
      const pending=(c.planned||[]).slice(c.length,c.total).map((title,index)=>{
        const n=c.length+index+1;
        return `<div class="chapter-item upcoming"><span class="chapter-number">${String(n).padStart(2,'0')}</span>
          <div><strong>${esc(title)}</strong><small>${25+n} ноября 1990 · В работе</small></div></div>`;
      }).join('');
      return `<section class="volume">
        <h2><button class="volume-toggle" id="heading-${c.number}" aria-controls="${id}" aria-expanded="${open}" data-volume="${c.number}">
          <img class="volume-cover" src="${esc(c.cover)}" alt="" width="54" height="72" decoding="async">
          <span><span class="volume-kicker">Глава ${c.number}</span><strong>${esc(c.title)}</strong></span>${icon('next')}
        </button></h2>
        <div id="${id}" role="region" aria-labelledby="heading-${c.number}" ${open?'':'hidden'}>
          <p class="volume-meta">${esc(c.range)}${c.length?`<span>Прочитано: ${completedIn(c)} из ${c.total}</span>`:''}</p>
          <div class="chapter-list">${chapterRows(available)}${pending}</div>
        </div>
        ${c.number===2&&!c.length?'<a class="volume-teaser" href="chapter-2.html" aria-label="Глава 2 · Смотреть анонс">Смотреть анонс →</a>':''}
      </section>`;
    }).join('')}
  </section>`;
}
function toggleVolume(button){
  const next=button.getAttribute('aria-expanded')==='true'?'0':button.dataset.volume;
  for(const toggle of document.querySelectorAll('.volume-toggle')){
    const open=toggle.dataset.volume===next;
    toggle.setAttribute('aria-expanded',String(open));
    document.getElementById(toggle.getAttribute('aria-controls')).hidden=!open;
  }
  // Update the shareable link without adding a Back step or re-rendering the focused control.
  try{history.replaceState(history.state,'',next==='0'?'#chapters':'#chapters/'+next);}catch{/* Still works locally when URL edits are blocked. */}
  button.focus({preventScroll:true});
  button.scrollIntoView({block:'nearest'});
}
function ending(chapter){
  const first=chapter.number===1;
  const more=first&&CHAPTERS[1].length>0;
  return `<section class="page"><h1 class="page-heading">${first?'Первые дни позади':esc(chapter.title)}</h1>
    ${first?'<div class="prose"><p>«Жизнь полна приключений. Главное, чтобы приключения хорошо заканчивались».</p></div>':''}
    <p class="intro">Глава ${chapter.number} · Прочитано: ${completedIn(chapter)} из ${chapter.total}</p>
    ${more?`<a class="primary" href="${filmLink(CHAPTERS[1].start)}">Глава 2 · ${CHAPTERS[1].title}</a>`:''}
    <a class="${more?'text-link':'primary'}" href="#diary/${chapter.start+chapter.length}">Записать впечатления</a>
    <a class="text-link" href="#chapters/${chapter.number}">К оглавлению</a>
  </section>`;
}
// Vertical focal positions keep the protagonist visible when portrait stills fill a wide screen.
const CINEMA_Y=[[8,42,10,30,18],[20,23],[18,10,12,12,10],[20,12,14,6],[18,15,22,12,10],[12],[10,16,10,24,6],[8,6,20]];
function filmArtwork(i, scene) {
  return PARTS[i].frames?.[scene.paragraph]?.src
    ?? (i===3&&scene.paragraph>=4?'assets/scene-15-03067b2ee9.webp':i===0&&scene.paragraph>=2?'assets/scene-03-5733dda75a.webp':i===7?'assets/map-v1-4d37c1c241.webp':null);
}
function film(i, step) {
  const s=PARTS[i], scenes=FILM_SCENES[i], scene=scenes[step], count=scenes.length, next=step+1<count?filmLink(i,step+1):afterPart(i);
  const showSparring=i===3&&scene.paragraph>=4;
  const approved=s.frames?.[scene.paragraph];
  const artwork=filmArtwork(i,scene);
  const artLabel=approved?.alt??(showSparring?'Автор в защите во втором раунде':i===0&&step>=2?'Герой в поезде':i===7?'Иллюстрация маршрута к Севастополю':'');
  const fromChoice=step===0&&history.state?.historyChoiceEntry===filmLink(i,0);
  const back=fromChoice?'#interest':step>0?filmLink(i,step-1):i>0?filmLink(i-1,FILM_SCENES[i-1].length-1):'#chapters';
  const nextLabel=step+1===count?advanceLabel(i):'Следующий фрагмент';
  return `<section class="film ${i>=CHAPTERS[1].start?'chapter-two-film':''} ${artwork?'':'film-text-only'}" aria-label="${partLabel(i)}: ${esc(approved?.title||s.title)}" style="--cinema-position:50% ${s.cinemaY?.[step]??approved?.focalY??CINEMA_Y[i]?.[step]??30}%">
    <div class="film-picture ${artwork?'':'film-no-picture'} ${showSparring?'film-sparring':''}" ${artwork?'':'role="img" aria-label="Место для кадра эпизода"'}>${artwork?`<img fetchpriority="high" src="${artwork}" alt="${esc(artLabel)}" decoding="async"><span class="image-loading" role="status" hidden>Загружается иллюстрация…</span><div class="image-error" role="status" hidden><p>Кадр не загрузился. Текст можно читать дальше.</p><button class="primary" data-retry-image>Загрузить кадр</button></div>`:'<span>Место для кадра</span>'}</div>
    ${artwork?`<button class="icon-button film-original" data-scene-photo aria-controls="photo-dialog" aria-haspopup="dialog" aria-label="Показать кадр целиком">${icon('expand')}<span>Кадр целиком</span></button>`:''}
    <div class="film-overlay">
      <a class="film-exit" href="#chapters/${chapterOf(i).number}">${icon('back')} Главы и части</a>
      <button class="icon-button film-menu" data-open-menu aria-controls="menu-dialog" aria-label="Меню чтения" aria-haspopup="dialog">${icon('menu')}</button>
      <h1>${esc(approved?.title||s.title)}</h1>
      <p class="film-caption" tabindex="0" aria-label="Текст фрагмента">${esc(scene.text)}</p>
      <div class="film-track" role="progressbar" aria-valuemin="0" aria-valuemax="${count}" aria-valuenow="${step+1}" aria-label="Фрагмент ${step+1} из ${count}"><span style="width:${(step+1)/count*100}%"></span></div>
      <div class="film-controls"><a href="${back}" class="film-arrow" aria-label="Предыдущий фрагмент">${icon('back')}</a><span>${step+1} / ${count}</span><a href="${next}" class="film-next" aria-label="${nextLabel}" data-next-label="${nextLabel}" ${step+1===count?'data-complete="'+i+'"':''}>${icon('next')}</a></div>
    </div>
  </section>`;
}
function reader(i) { const s=PARTS[i];return `<section class="reader"><div class="reader-top"><span>${partLabel(i)} · Текст истории</span><div><button class="icon-button ${state.bookmarks.includes(i)?'is-bookmarked':''}" data-bookmark="${i}" aria-label="${state.bookmarks.includes(i)?'Убрать закладку':'Добавить закладку'}" aria-pressed="${state.bookmarks.includes(i)}">${icon('mark')}</button><a class="icon-button" href="#settings" aria-label="Размер текста">${icon('type')}</a></div></div>${s.image&&i!==3?`<img class="reader-image ${i===3?'sparring':''}" src="${s.image}" alt="${i===3?'Иллюстрация второго раунда: автор в глухой защите':esc(s.frames?.[0]?.alt||('Иллюстрация к эпизоду «'+s.title+'»'))}">`:''}<article class="reader-article"><h1>${s.title}</h1><p class="reader-meta">${s.date} · ${s.place}</p><div class="prose">${s.text.map((p,n)=>`<p>${esc(p).replaceAll('\n\n','</p><p>')}</p>${i===3&&n===4?'<figure class="reader-figure"><img class="reader-image sparring" src="'+s.image+'" alt="Автор в защите во втором раунде"><figcaption>Иллюстрация второго раунда</figcaption></figure>':''}`).join('')}</div>${s.clarification?`<details class="source-note"><summary>Уточнение автора ${icon('next')}</summary><p>${esc(s.clarification)}</p></details>`:''}<footer class="chapter-footer"><a class="primary" data-complete="${i}" href="${afterPart(i,true)}">${advanceLabel(i)} ${icon('next')}</a><a class="text-link" href="#diary/${i+1}">Записать мысль в дневник</a></footer></article></section>`; }
function map() {return `<section class="page map-page"><h1 class="sr-only">Карта маршрута</h1><div class="map-sheet illustrated-map"><img src="assets/map-v1-4d37c1c241.webp" alt="Художественная карта Крыма и поезд"><svg class="route-overlay" viewBox="0 0 1086 1448" aria-hidden="true"><path d="M488 470C454 501 429 536 403 572S350 620 317 659" fill="none" stroke="#70402b" stroke-width="19"/><path d="M488 470C454 501 429 536 403 572S350 620 317 659" fill="none" stroke="#edaa62" stroke-width="7"/><g fill="#d37146" stroke="#ffe1a3" stroke-width="5"><circle cx="488" cy="470" r="12"/><circle cx="403" cy="572" r="9"/><circle cx="317" cy="659" r="12"/></g></svg><a class="map-pin simferopol" href="${filmLink(1)}">Симферополь</a><a class="map-pin sevastopol" href="${filmLink(7)}">Севастополь</a><div class="map-ticket">${icon('book')}<div><strong>19–25 ноября 1990</strong><span>Призыв · Симферополь · Севастополь</span></div></div><span class="map-caption">Художественная схема пути</span></div><div class="route-stops"><a class="route-stop" href="${filmLink(0)}"><strong>Минск</strong><small>19 ноября · отправление</small><p>Областной военкомат. Вечером — поезд.</p></a><a class="route-stop" href="${filmLink(1)}"><strong>Симферополь</strong><small>20 ноября · прибытие ночью</small><p>Распределительный пункт, казарма, испытание и новое назначение.</p></a><a class="route-stop" href="${filmLink(7)}"><strong>Севастополь</strong><small>23 ноября · прибытие ночью</small><p>Поезд, грузовики и учебная часть.</p></a></div><p class="hint">25 ноября — подведение итогов первых дней службы.</p></section>`; }
function interest() { return `<section class="page interest-page"><div class="interest-art"><img src="assets/scene-15-03067b2ee9.webp" alt="Автор в глухой защите во втором раунде"></div><h1 class="page-heading">Что интересно дальше?</h1><p class="interest-copy">Выбери, о каком событии узнать сейчас. Все эпизоды первой главы остаются доступны.</p><nav class="interest-options" aria-label="Темы первой главы"><a class="interest-link" href="${filmLink(4,0)}"><span>Что произошло после испытания?</span>${icon('next')}</a><a class="interest-link" href="${filmLink(5,0)}"><span>История с обменом одежды</span>${icon('next')}</a><a class="interest-link" href="${filmLink(6,0)}"><span>Куда направили служить?</span>${icon('next')}</a></nav><a class="text-link" href="#chapters/1">Все эпизоды первой главы</a></section>`; }
function diary(i) {const s=PARTS[i];return `<section class="paper-wrap"><select class="diary-selector" aria-label="Эпизод дневника" id="diary-chapter">${PARTS.map((s,n)=>`<option value="${n}" ${n===i?'selected':''}>${partLabel(n)} · ${esc(s.title)}</option>`).join('')}</select><article class="paper"><h1>${s.date}</h1><p class="diary-text">${esc(i===7?'Жизнь полна приключений. Главное, чтобы приключения хорошо заканчивались.':s.text[0])}</p><p class="source-caption">Из воспоминаний автора · ${s.title}</p><figure class="diary-photo"><img src="${s.image||'assets/naval-81dcb9891a.webp'}" alt="${s.image?'Иллюстрация к истории':'Архивная фотография автора'}"><figcaption>${s.image?'Иллюстрация к истории':'Из личного архива'}</figcaption></figure><label for="personal-note">Мои заметки к эпизоду</label><textarea id="personal-note" data-note="${i}" maxlength="10000" placeholder="Что запомнилось? О чём хочется спросить автора?">${esc(typeof state.notes[i]==='string'?state.notes[i]:'')}</textarea><p class="note-state" id="note-status">${storageOK?'Сохраняются автоматически в этом браузере.':'Сохранение недоступно. Экспортируйте заметки перед закрытием.'}</p><section id="note-conflicts" class="note-conflicts" hidden></section><button class="primary" data-export>${icon('download')}Скачать мои заметки</button></article><a class="text-link" href="${filmLink(i)}">Вернуться к фильму</a></section>`; }
function archive() {return `<section class="page"><h1 class="page-heading">Личный архив</h1><p class="intro">Фотографии, которые сохранил автор.</p><div class="archive-list">${ARCHIVE.map((a,i)=>`<button class="archive-item" data-photo="${i}"><img src="${a.src}" alt="${esc(a.title)}"><h2>${a.title}</h2><p>${a.caption}</p></button>`).join('')}</div></section>`; }
function bonus() {return `<section class="page"><h1 class="page-heading">Бонусы</h1><p class="intro">Детали, которые остаются за кадром.</p><a class="bonus-item" href="#uniform">${icon('anchor')}<h2>Из гражданской одежды — в форму</h2><p>Стрижка, тельняшки, бескозырка и зимний комплект.</p></a><a class="bonus-item" href="#bookmarks">${icon('mark')}<h2>Мои закладки</h2><p>Вернуться к сохранённым эпизодам.</p></a><a class="bonus-item" href="#about">${icon('book')}<h2>Об этой истории</h2><p>Личный рассказ, фотографии и уточнения автора.</p></a></section>`; }
function uniform() {return `<section class="page"><h1 class="page-heading">Морская форма</h1><p class="intro">Комплект, который выдали после назначения.</p><img src="assets/uniform-e956d925dc.webp" alt="Лист героя после стрижки: рабочая, парадная и зимняя форма" style="width:100%;border-radius:6px"><p class="hint" style="margin-top:12px">Иллюстрация по фотографиям автора.</p><div class="prose"><p>Три тельняшки, тёмно-синие роба и брюки, ремень с морской пряжкой, чёрная морская пилотка, четыре пары носков и ботинки.</p><p>Также — парадная форма с бескозыркой, бушлат и гюйс. На ленте бескозырки: «Черноморский флот».</p><p>В Севастополь отправились в парадной форме моряка.</p></div><a class="primary" href="${filmLink(6)}">Смотреть эпизод «Новое назначение»</a></section>`; }
function settings() {return `<section class="page"><h1 class="page-heading">Настройки чтения</h1><div class="settings-row"><label for="font-range">Размер текста: <span id="font-value">${state.fontSize}</span> px</label><input id="font-range" type="range" min="16" max="24" step="2" value="${state.fontSize}"></div><div class="settings-row"><label>Фон полного текста</label><div class="setting-buttons"><button data-theme="dark" aria-pressed="${state.theme==='dark'}">Тёмная</button><button data-theme="light" aria-pressed="${state.theme==='light'}">Бумажная</button></div></div><p class="hint">Размер текста меняется и на кадрах, и в полном тексте истории.</p><section class="backup-settings" aria-labelledby="backup-heading"><h2 id="backup-heading" class="section-heading">Мои данные</h2><p class="hint">Прогресс, закладки и заметки хранятся в этом браузере. Скачайте копию, чтобы перенести их на другое устройство.</p><button class="primary" data-backup-export>${icon('download')}Скачать резервную копию</button><button class="text-link" data-backup-import>Восстановить из файла</button><input id="backup-file" type="file" accept="application/json,.json" hidden><p id="backup-status" role="status" class="hint"></p></section><section class="offline-settings" aria-labelledby="offline-heading"><h2 id="offline-heading" class="section-heading">Читать без интернета</h2><p class="hint">Сохраните первую главу с фотографиями на этом устройстве. Заметки и резервные копии хранятся отдельно.</p><p id="offline-status" role="status" class="hint"></p><progress id="offline-progress" aria-label="Загрузка первой главы" max="1" value="0" hidden></progress><button class="primary" data-offline-download>Скачать первую главу</button><button class="text-link" data-offline-cancel hidden>Остановить загрузку</button><button class="text-link" data-offline-clear>Удалить скачанную главу</button><button class="primary" data-install>Как установить приложение</button><button class="primary" data-update-app hidden>Обновить приложение</button><p id="install-help" class="hint" hidden></p></section><a class="primary" data-reading-return href="${readingLink()}">Вернуться к чтению</a></section>`; }
function about() {return `<section class="page"><h1 class="page-heading">Об этой истории</h1><div class="prose"><p>HIStory — личные воспоминания о первых днях службы в Военно-морском флоте СССР.</p><p>Первая глава разделена на восемь эпизодов. Пунктуация исправлена для удобства чтения. Дополнения и даты сверены с уточнениями автора; дополнительные пояснения доступны внутри эпизодов.</p><p>Сейчас фильм представлен последовательностью экранов с текстом рассказчика и утверждёнными иллюстрациями. Голос автора и анимированные сцены будут отдельным этапом.</p></div><p class="hint">Обложка воспроизводит художественный макет. В части эпизодов используются утверждённые иллюстрации; архивные фотографии вынесены в «Архив». Подводная служба в этой главе ещё не началась.</p><a class="primary" href="#chapters">Открыть историю</a></section>`; }
function capturePosition() { if(readerIndex===null||restoring)return;const el=$('#screen'),max=el.scrollHeight-el.clientHeight; state.offsets[readerIndex]={y:el.scrollTop,ratio:max>0?el.scrollTop/max:0};persist(); }
function readerFragment() {
  const hash=location.hash.slice(1);
  // A Mini App launch can put Telegram transport fields in the reader's hash.
  // Ignore their values entirely; only the first parameter boundary matters.
  const launch=/(^|[&?])tgWebApp(?:Data|Version|Platform|ThemeParams|StartParam|ShowSettings|BotInline|Fullscreen|DefaultColors)=/.exec(hash);
  if(!launch)return hash;
  const readerHash=hash.slice(0,launch.index)||'home';
  try{history.replaceState(history.state,'','#'+readerHash);}catch{/* The route still works if rewriting the URL is unavailable. */}
  return readerHash;
}
function render() {
  capturePosition();cancelAnimationFrame(scrollFrame);restoring=true;const version=++renderVersion;
  const parts=readerFragment().split('/');route=parts[0]||'home';readerIndex=null;let html,active=route;
  if(route==='chapter') {const i=Number(parts[1])-1;if(validIndex(i)){readerIndex=i;state.current=i;state.lastRead=chapterLink(i);persist();html=reader(i);header('Глава '+chapterOf(i).number,PARTS[i].title);active='home';}else{route='chapters';}}
  if(route==='film') {const i=Number(parts[1])-1, step=Number(parts[2])-1;if(validIndex(i)&&Number.isInteger(step)&&step>=0&&step<FILM_SCENES[i].length){state.current=i;state.lastRead=filmLink(i,step);state.resumeSteps[i]=step;state.filmSteps[i]=Math.max(Number.isInteger(state.filmSteps[i])?state.filmSteps[i]:0,step);persist();html=film(i,step);header(partLabel(i),PARTS[i].title);active='home';}else{route='chapters';}}
  if(!html)switch(route){
    case 'home':html=home();header('HIStory','Личная история службы');break;
    case 'chapters':html=chapters(parts[1]);header('Оглавление');active='home';break;
    case 'map':html=map();header('Карта маршрута');break;
    case 'decision':
    case 'interest':html=interest();header('Что интересно дальше?');active='home';break;
    case 'diary':{const n=Number(parts[1])-1;const i=validIndex(n)?n:state.current;html=diary(i);header('Личный дневник',partLabel(i)+' · '+PARTS[i].title);break;}
    case 'archive':html=archive();header('Архив');break;
    case 'bonus':html=bonus();header('Бонусы');break;
    case 'uniform':html=uniform();header('Морская форма');active='bonus';break;
    case 'bookmarks':html=`<section class="page"><h1 class="page-heading">Мои закладки</h1>${state.bookmarks.length?`<div class="chapter-list">${chapterRows([...state.bookmarks].sort((a,b)=>a-b),true)}</div>`:'<p class="empty">Закладок пока нет. Нажмите на значок закладки в открытом эпизоде, чтобы сохранить его здесь.</p><a class="primary" href="#chapters">Выбрать эпизод</a>'}</section>`;header('Мои закладки');active='bonus';break;
    case 'settings':html=settings();header('Настройки чтения');active='settings';break;
    case 'about':html=about();header('О проекте');active='bonus';break;
    case 'ending':{
      const chapter=parts[1]==='2'?CHAPTERS[1]:CHAPTERS[0];
      html=chapter.length===chapter.total?ending(chapter):chapters('2');
      header('HIStory');active='home';break;
    }
    default:html=`<section class="page"><h1 class="page-heading">Страница не найдена</h1><p class="intro">Откройте оглавление и выберите часть.</p><a class="primary" href="#chapters">К оглавлению</a></section>`;header('HIStory');active='home';
  }
  const targetY=readerIndex===null?0:Number(state.offsets[readerIndex]?.y||0);
  $('#screen').innerHTML=html;stopFramePrefetch();document.body.classList.toggle('film-mode',route==='film');nav(active);applySettings();$('#screen').scrollTop=0;$('#screen').focus({preventScroll:true});updateFilmAdvance();showTapHint();updateConflicts();watchFilmImage();window.historyOffline?.refresh();
  const restore=()=>{if(renderVersion!==version)return;$('#screen').scrollTop=Number.isFinite(targetY)?Math.max(0,targetY):0;requestAnimationFrame(()=>requestAnimationFrame(()=>{if(renderVersion===version)restoring=false;}));};
  const img=$('.reader-image');if(img&&!img.complete){img.addEventListener('load',restore,{once:true});img.addEventListener('error',restore,{once:true});}else restore();
  document.title=(route==='film'?PARTS[state.current].title+' — ':readerIndex!==null?PARTS[readerIndex].title+' — ':'')+'HIStory';
}
let screenMotion=null;
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const FRAME_READY_LIMIT=140;
function stopScreenMotion(){
  const motion=screenMotion;if(!motion)return;
  screenMotion=null;clearTimeout(motion.timer);motion.animation?.cancel();motion.layer?.remove();
}
function snapshotFilm(film){
  const layer=document.createElement('div'),copy=film.cloneNode(true);
  layer.className='route-snapshot';layer.setAttribute('aria-hidden','true');layer.inert=true;
  copy.querySelector('.film-tap-hint')?.remove();
  layer.append(copy);
  return {layer,captionTop:film.querySelector('.film-caption').scrollTop};
}
function runScreenMotion(motion,target,frames,duration){
  if(screenMotion!==motion||motion.animation)return;
  clearTimeout(motion.timer);
  motion.animation=target.animate(frames,{duration,easing:'cubic-bezier(.22,.61,.36,1)'});
  const done=()=>{if(screenMotion===motion)stopScreenMotion();};
  motion.animation.finished.then(done,done);
}
function navigate() {
  const screen=$('#screen'),fromTab=pendingTabRoute===location.hash;
  pendingTabRoute=null;
  const animate=!fromTab&&!reducedMotion.matches&&typeof screen.animate==='function';
  const current=animate&&route==='film'&&location.hash.startsWith('#film/')?screen.querySelector(':scope > .film'):null;
  // When several frames arrive before an image, keep the last visible frame.
  const snapshot=current?(screenMotion?.layer&&!screenMotion.animation?screenMotion:snapshotFilm(current)):null;
  stopScreenMotion();render();
  if(!animate)return;
  const motion={layer:snapshot?.layer,captionTop:snapshot?.captionTop,animation:null,timer:null};
  screenMotion=motion;
  if(!motion.layer||route!=='film'){
    runScreenMotion(motion,screen,[{opacity:.93},{opacity:1}],160);return;
  }
  screen.append(motion.layer);
  motion.layer.querySelector('.film-caption').scrollTop=motion.captionTop;
  const reveal=()=>runScreenMotion(motion,motion.layer,[{opacity:1},{opacity:0}],220);
  const img=screen.querySelector(':scope > .film .film-picture img');
  if(!img||typeof img.decode!=='function'||(img.complete&&!img.naturalWidth)){
    reveal();return;
  }
  motion.timer=setTimeout(reveal,FRAME_READY_LIMIT);
  img.decode().then(reveal,reveal);
}
reducedMotion.addEventListener('change',()=>{if(reducedMotion.matches)stopScreenMotion();});
function updateReadingMenu() {
  const i=state.current,context=route==='film'||route==='chapter';
  $('#menu-dialog > a[href^="#chapters"]').href=context?'#chapters/'+chapterOf(i).number:'#chapters';
  $('#menu-dialog > a[href="#settings"]').hidden=context;
  $('#reading-actions').innerHTML=context?`<button class="menu-action" data-bookmark="${i}" aria-pressed="${state.bookmarks.includes(i)}">${state.bookmarks.includes(i)?'Убрать закладку':'Добавить закладку'} ${icon('mark')}</button><a class="menu-action" data-full-text href="${route==='film'?chapterLink(i):filmLink(i)}">${route==='film'?'Полный текст эпизода':'Читать с иллюстрациями'} ${icon('book')}</a><a class="menu-action" href="#diary/${i+1}">Заметка к эпизоду ${icon('book')}</a><a class="menu-action" href="#settings">Настройки чтения ${icon('type')}</a>`:`<a class="menu-action" href="${readingLink()}">Продолжить чтение ${icon('next')}</a>`;
}
function openReadingMenu() {updateReadingMenu();$('#menu-dialog').showModal();}
function toggleBookmark(i) {
  if(!validIndex(i))return;
  const n=state.bookmarks.indexOf(i);
  if(n<0)state.bookmarks.push(i);else state.bookmarks.splice(n,1);
  persist();
  document.querySelectorAll(`[data-bookmark="${i}"]`).forEach(button=>{
    button.classList.toggle('is-bookmarked',n<0);button.setAttribute('aria-pressed',String(n<0));
    button.setAttribute('aria-label',n<0?'Убрать закладку':'Добавить закладку');
    if(button.classList.contains('menu-action'))button.innerHTML=(n<0?'Убрать закладку':'Добавить закладку')+' '+icon('mark');
  });
  toast(n<0?'Эпизод добавлен в закладки':'Закладка убрана');
}
function downloadText(text,name,type='text/plain;charset=utf-8') {
  const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');
  a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function exportBackup() {
  capturePosition();await store.flush();
  downloadText(JSON.stringify({app:'HIStory',version:1,exportedAt:new Date().toISOString(),state,conflicts:Object.fromEntries(Object.entries(store.conflicts).map(([id,variants])=>[id,[{writer:'saved',text:store.storedNote(id)},...variants]]))},null,2),'HIStory-резервная-копия.json','application/json');
}
function validateBackup(data) {
  if(!record(data)||data.app!=='HIStory'||data.version!==1||!record(data.state))throw Error('Это не резервная копия HIStory поддерживаемой версии.');
  const d=data.state, indexEntries=(v,test)=>record(v)&&Object.entries(v).every(([key,value])=>validIndex(Number(key))&&String(Number(key))===key&&test(value,Number(key)));
  const indices=v=>Array.isArray(v)&&v.length<=PARTS.length&&v.every(validIndex);
  if(!validIndex(d.current)||d.filmVersion!==3||!indices(d.completed)||!indices(d.bookmarks)||
    !indexEntries(d.notes,v=>typeof v==='string'&&v.length<=10000)||
    !indexEntries(d.filmSteps,(v,i)=>Number.isInteger(v)&&v>=0&&v<FILM_SCENES[i].length)||
    !indexEntries(d.resumeSteps,(v,i)=>Number.isInteger(v)&&v>=0&&v<FILM_SCENES[i].length)||
    !indexEntries(d.offsets,v=>record(v)&&Number.isFinite(v.y)&&v.y>=0&&v.y<=1e7&&Number.isFinite(v.ratio)&&v.ratio>=0&&v.ratio<=1)||
    !(d.lastRead===null||(validReadingRoute(d.lastRead)&&Number(d.lastRead.split('/')[1])-1===d.current))||![16,18,20,22,24].includes(d.fontSize)||!['dark','light'].includes(d.theme))throw Error('В файле есть некорректные данные чтения.');
  return cleanState(d);
}
let pendingRestore=null,pendingConflicts={},backupReadVersion=0;
async function readBackup(file) {
  const version=++backupReadVersion,status=$('#backup-status');status.textContent='';pendingRestore=null;
  if(!file)return;
  try {
    if(file.size>16*1024*1024)throw Error('Файл больше 16 МБ. Выберите резервную копию HIStory.');
    const payload=JSON.parse(await file.text()),candidate=validateBackup(payload);
    const conflicts=payload.conflicts||{};
    if(!record(conflicts)||!Object.entries(conflicts).every(([id,variants])=>validIndex(Number(id))&&String(Number(id))===id&&Array.isArray(variants)&&variants.every(v=>record(v)&&typeof v.text==='string'&&v.text.length<=10000)))throw Error('Некорректные варианты заметок.');
    const importedConflicts=Object.fromEntries(Object.entries(conflicts).map(([id,variants])=>[id,variants.map((v,n)=>({writer:'import-'+n,text:v.text}))]));
    if(version!==backupReadVersion||!status.isConnected)return;
    pendingRestore=candidate;pendingConflicts=importedConflicts;
    $('#restore-summary').textContent=`Эпизодов просмотрено: ${candidate.completed.length}. Закладок: ${candidate.bookmarks.length}. Заметок: ${Object.values(candidate.notes).filter(n=>n.trim()).length}.`;
    $('#restore-dialog').showModal();
  } catch(error) {if(version===backupReadVersion&&status.isConnected)status.textContent='Не удалось восстановить: '+(error instanceof SyntaxError?'файл не содержит корректный JSON.':error.message);}
}
async function restoreBackup() {
  if(!pendingRestore)return;
  cancelAnimationFrame(scrollFrame);readerIndex=null;
  Object.assign(state,pendingRestore);pendingRestore=null;
  const ok=await store.replace(state,pendingConflicts);pendingConflicts={};$('#restore-dialog').close();
  if(location.hash==='#home')navigate();else location.hash='home';
  toast(ok?'Прогресс, закладки и заметки восстановлены.':'Копия открыта. Сохранение в этом браузере недоступно.');
}
function downloadNotes(){
  const notes=PARTS.map((s,i)=>{
    const variants=store.conflicts[i]||[],texts=[state.notes[i],...(variants.length?[store.storedNote(i),...variants.map(v=>v.text)]:[])].filter((text,n,all)=>typeof text==='string'&&text.trim()&&all.indexOf(text)===n);
    return texts.length?s.title+'\n'+s.date+'\n\n'+texts.map((text,n)=>(texts.length>1?'Вариант '+(n+1)+'\n':'')+text).join('\n\n'):'';
  }).filter(Boolean);
  if(!notes.length){toast('Сначала добавьте заметку в дневник.');return;}
  downloadText('Мои заметки — HIStory\n\n'+notes.join('\n\n————\n\n'),'HIStory-мои-заметки.txt');
}

document.addEventListener('click',e=>{
  const target=e.target.closest('button,a');if(!target)return;
  if(target.matches('[data-volume]')){toggleVolume(target);return;}
  if(target.matches('.phone > .bottom-nav > a')&&!e.defaultPrevented&&e.button===0&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey&&target.hash!==location.hash)pendingTabRoute=target.hash;
  // Record only explicit choices, not direct links or ordinary sequential reading.
  // Entry-local state survives reload and browser Back/Forward without changing shared links.
  if((route==='interest'||route==='decision')&&target.matches('.interest-options .interest-link')&&
     !e.defaultPrevented&&e.button===0&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey){
    e.preventDefault();
    history.pushState({historyChoiceEntry:target.hash},'',target.hash);
    navigate();
    return;
  }
  if(target.matches('[data-scene-photo]')){const img=$('.film-picture img');if(!img?.naturalWidth){toast('Кадр пока не загрузился. Повторите загрузку.');return;}$('#photo-title').textContent='Кадр — '+PARTS[state.current].title;$('#large-photo').src=img.currentSrc||img.src;$('#large-photo').alt=img.alt;$('#photo-caption').textContent=img.alt;$('#photo-dialog').showModal();return;}
  if(target.matches('[data-retry-image]')){const img=$('.film-picture img');target.closest('.image-error').hidden=true;img.src=img.getAttribute('src');return;}
  if(target.matches('[data-resolve-note],[data-resolve-draft]')){const note=$('[data-note]'),id=note.dataset.note,variants=[store.storedNote(id),...(store.conflicts[id]||[]).map(v=>v.text)].filter((v,i,a)=>a.indexOf(v)===i);store.resolve(id,target.hasAttribute('data-resolve-draft')?note.value:variants[Number(target.dataset.resolveNote)]);return;}
  if(target.matches('[data-close-dialog]')){target.closest('dialog').close();return;}
  if(target.matches('[data-restart]')){e.preventDefault();target.closest('dialog')?.close();restartStory();return;}
  if(target.matches('.film-next')){
    const caption=$('.film-caption');
    if(caption.scrollHeight-caption.clientHeight-caption.scrollTop>2){
      e.preventDefault();
      caption.scrollBy({top:Math.max(1,caption.clientHeight-32),behavior:reducedMotion.matches?'instant':'smooth'});
      updateFilmAdvance();
      return;
    }
  }
  const choiceEntry=history.state?.historyChoiceEntry;
  // Keep the chooser context while moving within the selected episode, but not into the next one.
  if(route==='film'&&choiceEntry&&target.matches('.film-arrow,.film-next')&&
     !e.defaultPrevented&&e.button===0&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey&&
     target.hash.startsWith(choiceEntry.slice(0,-1))){
    e.preventDefault();
    history.pushState({historyChoiceEntry:choiceEntry},'',target.hash);
    navigate();
    return;
  }
  if(target.closest('#menu-dialog')&&target.tagName==='A')$('#menu-dialog').close();
  if(target.matches('[data-complete]')){const i=Number(target.dataset.complete);if(!state.completed.includes(i))state.completed.push(i);persist();}
  if(target.matches('[data-bookmark]'))toggleBookmark(Number(target.dataset.bookmark));
  if(target.matches('[data-open-menu]'))openReadingMenu();
  if(target.matches('[data-backup-export]'))exportBackup();
  if(target.matches('[data-backup-import]'))$('#backup-file').click();
  if(target.matches('[data-restore-confirm]'))restoreBackup();
  if(target.matches('[data-export]'))downloadNotes();
  if(target.matches('[data-photo]')){const a=ARCHIVE[Number(target.dataset.photo)];$('#photo-title').textContent=a.title;$('#large-photo').src=a.src;$('#large-photo').alt=a.title;$('#photo-caption').textContent=a.caption;$('#photo-dialog').showModal();}
  if(target.matches('[data-theme]')){state.theme=target.dataset.theme;persist();applySettings();document.querySelectorAll('[data-theme]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.theme===state.theme)));}
});
document.addEventListener('input',e=>{if(e.target.matches('[data-note]')){state.notes[e.target.dataset.note]=e.target.value;const note=e.target,status=$('#note-status'),base={id:note.dataset.note,text:note.historyBase},submitted=note.value;status.textContent='Сохраняется…';persist(base).then(ok=>{if(status.isConnected&&note.value===submitted&&!store.pending)status.textContent=ok?'Сохранено в этом браузере.':'Не сохранено. Скачайте заметки перед закрытием.';});}if(e.target.id==='font-range'){state.fontSize=Number(e.target.value);$('#font-value').textContent=state.fontSize;applySettings();persist();}});
document.addEventListener('change',e=>{if(e.target.id==='backup-file'){const file=e.target.files[0];e.target.value='';readBackup(file);}if(e.target.id==='diary-chapter')location.hash='diary/'+(Number(e.target.value)+1);});
$('#menu-button').innerHTML=icon('menu');$('#menu-button').addEventListener('click',openReadingMenu);
$('#header-back').addEventListener('click',()=>{location.hash=route==='home'?'about':['settings','diary'].includes(route)?readingLink():'home';});
$('#screen').addEventListener('scroll',()=>{cancelAnimationFrame(scrollFrame);scrollFrame=requestAnimationFrame(capturePosition);},{passive:true});
document.addEventListener('scroll',e=>{if(e.target.matches?.('.film-caption'))updateFilmAdvance();},{capture:true,passive:true});
function stepFilm(forward) {
  if(route!=='film'||document.querySelector('dialog[open]')||getSelection()?.toString())return;
  $(forward?'.film-next':'.film-arrow')?.click();
}
document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||e.repeat||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.target.closest('input,textarea,select,[contenteditable="true"]')||document.querySelector('dialog[open]'))return;
  if(e.target.matches('[data-volume]')&&['ArrowUp','ArrowDown','Home','End'].includes(e.key)){
    e.preventDefault();
    const buttons=[...document.querySelectorAll('.volume-toggle')],n=buttons.indexOf(e.target);
    const index={Home:0,End:buttons.length-1,ArrowUp:(n+buttons.length-1)%buttons.length,ArrowDown:(n+1)%buttons.length};
    buttons[index[e.key]].focus();return;
  }
  if(route==='film'&&(e.key==='ArrowRight'||e.key==='ArrowLeft')){e.preventDefault();stepFilm(e.key==='ArrowRight');}
});
let tapStart=null,lastFilmTap=-Infinity,tapHintShown=false;
function showTapHint(){
  if(route!=='film'||tapHintShown||matchMedia('(min-width:900px)').matches)return;
  tapHintShown=true;
  const hint=document.createElement('span');hint.className='film-tap-hint';hint.textContent='Нажмите справа, чтобы продолжить';hint.setAttribute('aria-hidden','true');$('.film').append(hint);
  setTimeout(()=>hint.remove(),4500);
}
const blockedTapTarget=target=>target.closest('a,button,input,textarea,select,dialog,.film-caption,.film-controls,h1');
$('#screen').addEventListener('pointerdown',e=>{
  tapStart=null;
  if(route!=='film'||!e.isPrimary||(e.pointerType==='mouse'&&e.button!==0)||blockedTapTarget(e.target)||document.querySelector('dialog[open]')||getSelection()?.toString())return;
  const r=$('#screen').getBoundingClientRect();
  if(e.clientX<r.left+r.width/2||e.clientX>r.right-12)return;
  tapStart={x:e.clientX,y:e.clientY,id:e.pointerId,time:performance.now(),hash:location.hash,moved:false};
},{passive:true});
$('#screen').addEventListener('pointermove',e=>{
  if(tapStart?.id===e.pointerId&&Math.hypot(e.clientX-tapStart.x,e.clientY-tapStart.y)>12)tapStart.moved=true;
},{passive:true});
$('#screen').addEventListener('pointerup',e=>{
  const start=tapStart;tapStart=null;const now=performance.now();
  if(!start||start.id!==e.pointerId||start.hash!==location.hash||start.moved||now-start.time>450||now-lastFilmTap<350||Math.hypot(e.clientX-start.x,e.clientY-start.y)>12||blockedTapTarget(e.target))return;
  lastFilmTap=now;$('.film-tap-hint')?.remove();stepFilm(true);
},{passive:true});
$('#screen').addEventListener('pointercancel',()=>tapStart=null,{passive:true});
$('#restore-dialog').addEventListener('close',()=>{pendingRestore=null;backupReadVersion++;});
window.addEventListener('resize',updateFilmAdvance);
window.addEventListener('hashchange',navigate);window.addEventListener('pagehide',capturePosition);
// Speculative loads never replace the visible image or change the offline download.
const frameConnection=navigator.connection;
let nextFrameImage=null;
function canPrefetchFrame(){
  // If the browser does not report network quality, err against extra traffic.
  return navigator.onLine&&document.visibilityState==='visible'&&frameConnection?.effectiveType==='4g'
    &&!frameConnection.saveData&&!(frameConnection.downlink<1.5)&&!(frameConnection.rtt>350);
}
function stopFramePrefetch(){
  const speculative=nextFrameImage;
  nextFrameImage=null;
  if(speculative&&!speculative.complete)speculative.removeAttribute('src');
}
function watchFilmImage(){
  const img=$('.film-picture img');if(!img)return;
  const hash=location.hash;
  const isCurrent=()=>img.isConnected&&location.hash===hash&&$('.film-picture img')===img;
  const indicator=img.parentElement.querySelector('.image-loading');
  const stopLoading=()=>{clearTimeout(timer);if(indicator)indicator.hidden=true;};
  const timer=setTimeout(()=>{if(isCurrent()&&!img.complete&&indicator)indicator.hidden=false;},300);
  const failed=()=>{
    stopLoading();if(!isCurrent())return;
    img.parentElement.querySelector('.image-error').hidden=false;
    img.classList.add('image-failed');
  };
  const loaded=()=>{
    stopLoading();if(!isCurrent())return;
    img.parentElement.querySelector('.image-error').hidden=true;
    img.classList.remove('image-failed');
    if(nextFrameImage||!canPrefetchFrame())return;
    const next=$('.film-next')?.getAttribute('href')?.match(/^#film\/(\d+)\/(\d+)$/);
    if(!next)return;
    const i=+next[1]-1,scene=FILM_SCENES[i]?.[+next[2]-1];
    const src=scene&&filmArtwork(i,scene);
    if(!src||src===img.getAttribute('src'))return;
    nextFrameImage=new Image();
    nextFrameImage.setAttribute('fetchpriority','low');
    nextFrameImage.src=src;
  };
  img.addEventListener('error',failed);img.addEventListener('load',loaded);if(img.complete)img.naturalWidth?loaded():failed();
}
frameConnection?.addEventListener?.('change',()=>{if(!canPrefetchFrame())stopFramePrefetch();});
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopFramePrefetch();});
window.addEventListener('offline',stopFramePrefetch);
window.addEventListener('pagehide',stopFramePrefetch);

function updateClock(){$('#clock').textContent=new Date().toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'});}updateClock();setInterval(updateClock,60000);
if(new URLSearchParams(location.search).get('restart')==='1'){
  history.replaceState(null,'',location.pathname+'#home');
  restartStory();
}else render();
store.ready.then(()=>{if(!store.pending&&route!=='film'&&route!=='chapter')render();}).catch(()=>{});
if(loadWarning)toast(loadWarning);else if(!storageOK)toast('Сохранение недоступно. Заметки можно скачать из дневника.');


window.historySaveBeforeUpdate=async()=>{capturePosition();return await store.flush();};

document.addEventListener('focusin',event=>{if(event.target.matches('[data-note]'))event.target.historyBase=state.notes[event.target.dataset.note]||'';});
window.addEventListener('beforeunload',event=>{if(store.unsaved){event.preventDefault();event.returnValue='';}});
