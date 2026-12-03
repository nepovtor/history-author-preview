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
const FILM_STARTS=[
  [0,1,2,3,4],
  [0,1],
  [0,1,2,4,6],
  [0,2,4,6],
  [0,1,3,4,5],
  [0],
  [0,1,2,3,4],
  [0,1,2]
];
const FILM_SCENES=STORY.map((s,i)=>FILM_STARTS[i].map((paragraph,n)=>{
  const endParagraph=FILM_STARTS[i][n+1]??s.text.length;
  return {paragraph,endParagraph,text:s.text.slice(paragraph,endParagraph).join('\n\n')};
}));
let storageOK = true;
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { storageOK = false; }
const validIndex = n => Number.isInteger(n) && n >= 0 && n < STORY.length;
const state = {
  current: validIndex(saved.current) ? saved.current : 0,
  completed: Array.isArray(saved.completed) ? [...new Set(saved.completed.filter(validIndex))] : [],
  bookmarks: Array.isArray(saved.bookmarks) ? [...new Set(saved.bookmarks.filter(validIndex))] : [],
  offsets: saved.offsets && typeof saved.offsets === 'object' ? saved.offsets : {},
  notes: saved.notes && typeof saved.notes === 'object' ? saved.notes : {},
  filmSteps: saved.filmSteps && typeof saved.filmSteps === 'object' ? saved.filmSteps : {},
  filmVersion: 3,
  fontSize: [16,18,20,22,24].includes(saved.fontSize) ? saved.fontSize : 18,
  theme: saved.theme === 'light' ? 'light' : 'dark'
};
if(Object.keys(saved).length&&saved.filmVersion!==3) {
  // Earlier saves counted either original paragraphs or 80-character chunks.
  const oldParagraphs=saved.filmVersion===2?STORY.map(s=>s.text.flatMap((text,paragraph)=>legacyFilmParts(text).map(()=>paragraph))):null;
  const sceneForOldStep=(i,step)=>{
    const paragraph=oldParagraphs?oldParagraphs[i][step]:step;
    return Math.max(0,FILM_SCENES[i].findIndex(scene=>paragraph>=scene.paragraph&&paragraph<scene.endParagraph));
  };
  for(const [key,step] of Object.entries(state.filmSteps)) {
    const i=Number(key);
    if(validIndex(i)&&Number.isInteger(step)) state.filmSteps[i]=sceneForOldStep(i,step);
  }
  const match=location.hash.match(/^#film\/(\d+)\/(\d+)$/);
  if(match&&validIndex(Number(match[1])-1)) {
    const i=Number(match[1])-1;
    history.replaceState(null,'',location.pathname+location.search+`#film/${i+1}/${sceneForOldStep(i,Number(match[2])-1)+1}`);
  }
}
let route = '', readerIndex = null, scrollFrame = 0, toastTimer, restoring = false, renderVersion = 0;
function toast(message) { $('#toast').textContent = message; $('#toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3000); }
function persist() { try { localStorage.setItem(KEY, JSON.stringify(state)); return true; } catch { if(storageOK) toast('Браузер не разрешил сохранение. Данные доступны до закрытия страницы.'); storageOK=false; return false; } }
function restartStory() { cancelAnimationFrame(scrollFrame); readerIndex=null; state.current=0; state.completed=[]; state.filmSteps={}; state.offsets={}; persist(); if(location.hash==='#home')render(); else location.hash='home'; }
function applySettings() { document.documentElement.style.setProperty('--reader-size',state.fontSize+'px'); document.body.classList.toggle('light-reading',state.theme==='light'); }
function chapterLink(i) { return '#chapter/'+(i+1); }
function filmLink(i, step) { const scene=step ?? (Number.isInteger(state.filmSteps[i]) ? Math.min(FILM_SCENES[i].length-1,Math.max(0,state.filmSteps[i])) : 0); return '#film/'+(i+1)+'/'+(scene+1); }
function updateFilmAdvance() {
  const caption=$('.film-caption'),next=$('.film-next');
  if(!caption||!next)return;
  const more=caption.scrollHeight-caption.clientHeight-caption.scrollTop>2;
  next.classList.toggle('film-read-more',more);
  next.setAttribute('aria-label',more?'Прочитать дальше':next.dataset.nextLabel);
}
function header(title, sub='') { $('#header-title').textContent=title; $('#header-subtitle').textContent=sub; $('#header-subtitle').hidden=!sub; $('#header-back').innerHTML=icon(route==='home'?'anchor':'back'); $('#header-back').setAttribute('aria-label',route==='home'?'О приложении':'На главный экран'); }
function nav(active) { const links=[['home','История','home'],['map','Карта','map'],['diary','Дневник','book'],['archive','Архив','archive'],['bonus','Бонусы','star']]; $('.bottom-nav').innerHTML=links.map(([id,label,ic])=>`<a href="#${id}" ${active===id?'aria-current="page"':''}>${icon(ic)}<span>${label}</span></a>`).join(''); $('#desktop-chapters').innerHTML=STORY.map((s,i)=>`<a href="${filmLink(i)}" ${(route==='film'&&state.current===i)||readerIndex===i?'aria-current="page"':''}><span>${String(i+1).padStart(2,'0')}</span>${s.title}</a>`).join(''); }
function progress(i) { if(state.completed.includes(i)) return 100; if(Number.isInteger(state.filmSteps[i])) return Math.round(state.filmSteps[i]/FILM_SCENES[i].length*100);return 0; }
function home() { const i=state.current,s=STORY[i];return `<section class="home"><div class="home-art" aria-hidden="true"><img src="assets/cover-v1-737935930f.webp" alt=""></div><div class="home-copy"><h1 class="wordmark">HIStory<span class="red-star" aria-hidden="true">★</span></h1><p class="home-subtitle">Реальная история<br>службы на флоте</p><a class="primary" href="${filmLink(i)}"><span class="play-triangle" aria-hidden="true"></span>Начать читать</a></div><a class="continue-card" href="${filmLink(i)}">${s.image?`<img src="${s.image}" alt="">`:`<span class="continue-placeholder" aria-hidden="true">${i+1}</span>`}<div><small>Глава 1 · эпизод ${i+1} из 8</small><strong>${s.title}</strong><div class="progress-row"><div class="progress"><span style="width:${progress(i)}%"></span></div><em>${progress(i)}%</em></div></div>${icon('next')}</a><a class="home-chapters-link" href="#chapters">Глава 1 · Все эпизоды</a></section>`; }
function chapterRows(indices) { return indices.map(i=>`<a class="chapter-item ${state.current===i?'current':''}" href="${filmLink(i)}"><span class="chapter-number">${String(i+1).padStart(2,'0')}</span><div><strong>${STORY[i].title}</strong><small>${STORY[i].date}</small></div>${icon(state.completed.includes(i)?'check':'next')}</a>`).join(''); }
function chapters() { return `<section class="page"><h1 class="page-heading">Главы истории</h1><div class="chapter-open"><span>Глава 1 · доступна</span><h2>Первые дни службы</h2><p>Минск · Симферополь · Севастополь</p><small>Просмотрено ${state.completed.length} из 8 эпизодов</small></div><div class="chapter-locked" aria-label="Следующие главы закрыты"><strong>Следующие главы</strong><span>Пока закрыты</span></div><h2 class="section-heading">Эпизоды первой главы</h2><div class="chapter-list">${chapterRows(STORY.map((_,i)=>i))}</div></section>`; }
function film(i, step) {
  const s=STORY[i], scenes=FILM_SCENES[i], scene=scenes[step], count=scenes.length, next=step+1<count?filmLink(i,step+1):i===3?'#interest':i===7?'#ending':filmLink(i+1,0);
  const showSparring=i===3&&scene.paragraph>=4;
  const approved=s.frames?.[scene.paragraph];
  const artwork=approved?.src??(showSparring?'assets/sparring-03067b2ee9.webp':i===0&&scene.paragraph>=2?'assets/train-5733dda75a.webp':i===7?'assets/map-v1-4d37c1c241.webp':null);
  const artLabel=approved?.alt??(showSparring?'Автор в защите во втором раунде':i===0&&step>=2?'Герой в поезде':i===7?'Иллюстрация маршрута к Севастополю':'');
  const back=step>0?filmLink(i,step-1):'#chapters';
  const nextLabel=step+1===count?(i===3?'Выбрать интересующую тему':i===7?'Завершить эпизод':'Следующий эпизод'):'Следующий фрагмент';
  return `<section class="film ${artwork?'':'film-text-only'}" aria-label="Эпизод ${i+1}: ${s.title}">
    <div class="film-picture ${artwork?'':'film-no-picture'} ${showSparring?'film-sparring':''}" ${artwork?'':'role="img" aria-label="Место для кадра эпизода"'}>${artwork?`<img src="${artwork}" alt="${artLabel}">`:'<span>Место для кадра</span>'}</div>
    <div class="film-overlay">
      <a class="film-exit" href="#chapters">${icon('back')} Все эпизоды</a>
      <h1>${s.title}</h1>
      <p class="film-caption" tabindex="0" aria-label="Текст фрагмента">${esc(scene.text)}</p>
      <div class="film-track" role="progressbar" aria-valuemin="0" aria-valuemax="${count}" aria-valuenow="${step+1}" aria-label="Фрагмент ${step+1} из ${count}"><span style="width:${(step+1)/count*100}%"></span></div>
      <div class="film-controls"><a href="${back}" class="film-arrow" aria-label="Предыдущий фрагмент">${icon('back')}</a><span>${step+1} / ${count}</span><a href="${next}" class="film-next" aria-label="${nextLabel}" data-next-label="${nextLabel}" ${step+1===count?'data-complete="'+i+'"':''}>${icon('next')}</a></div>
    </div>
  </section>`;
}
function reader(i) { const s=STORY[i];return `<section class="reader"><div class="reader-top"><span>Глава 1 · Эпизод ${i+1} · Текст истории</span><div><button class="icon-button ${state.bookmarks.includes(i)?'is-bookmarked':''}" data-bookmark="${i}" aria-label="${state.bookmarks.includes(i)?'Убрать закладку':'Добавить закладку'}" aria-pressed="${state.bookmarks.includes(i)}">${icon('mark')}</button><a class="icon-button" href="#settings" aria-label="Размер текста">${icon('type')}</a></div></div>${s.image&&i!==3?`<img class="reader-image ${i===3?'sparring':''}" src="${s.image}" alt="${i===3?'Иллюстрация второго раунда: автор в глухой защите':'Иллюстрация героя в поезде'}">`:''}<article class="reader-article"><h1>${s.title}</h1><p class="reader-meta">${s.date} · ${s.place}</p><div class="prose">${s.text.map((p,n)=>`<p>${esc(p)}</p>${i===3&&n===4?'<figure class="reader-figure"><img class="reader-image sparring" src="'+s.image+'" alt="Автор в защите во втором раунде"><figcaption>Иллюстрация второго раунда</figcaption></figure>':''}`).join('')}</div>${s.clarification?`<details class="source-note"><summary>Уточнение автора ${icon('next')}</summary><p>${esc(s.clarification)}</p></details>`:''}<footer class="chapter-footer"><a class="primary" data-complete="${i}" href="${i===3?'#interest':i===7?'#ending':chapterLink(i+1)}">${i===3?'Что интересно дальше':i===7?'Завершить главу':'Следующий эпизод'} ${icon('next')}</a><a class="text-link" href="#diary/${i+1}">Записать мысль в дневник</a></footer></article></section>`; }
function map() {return `<section class="page map-page"><h1 class="sr-only">Карта маршрута</h1><div class="map-sheet illustrated-map"><img src="assets/map-v1-4d37c1c241.webp" alt="Художественная карта Крыма и поезд"><svg class="route-overlay" viewBox="0 0 1086 1448" aria-hidden="true"><path d="M488 470C454 501 429 536 403 572S350 620 317 659" fill="none" stroke="#70402b" stroke-width="19"/><path d="M488 470C454 501 429 536 403 572S350 620 317 659" fill="none" stroke="#edaa62" stroke-width="7"/><g fill="#d37146" stroke="#ffe1a3" stroke-width="5"><circle cx="488" cy="470" r="12"/><circle cx="403" cy="572" r="9"/><circle cx="317" cy="659" r="12"/></g></svg><a class="map-pin simferopol" href="${filmLink(1)}">Симферополь</a><a class="map-pin sevastopol" href="${filmLink(7)}">Севастополь</a><div class="map-ticket">${icon('book')}<div><strong>19–25 ноября 1990</strong><span>Призыв · Симферополь · Севастополь</span></div></div><span class="map-caption">Художественная схема пути</span></div><div class="route-stops"><a class="route-stop" href="${filmLink(0)}"><strong>Минск</strong><small>19 ноября · отправление</small><p>Областной военкомат. Вечером — поезд.</p></a><a class="route-stop" href="${filmLink(1)}"><strong>Симферополь</strong><small>20 ноября · прибытие ночью</small><p>Распределительный пункт, казарма, испытание и новое назначение.</p></a><a class="route-stop" href="${filmLink(7)}"><strong>Севастополь</strong><small>23 ноября · прибытие ночью</small><p>Поезд, грузовики и учебная часть.</p></a></div><p class="hint">25 ноября — подведение итогов первых дней службы.</p></section>`; }
function interest() { return `<section class="page interest-page"><div class="interest-art"><img src="assets/sparring-03067b2ee9.webp" alt="Автор в глухой защите во втором раунде"></div><h1 class="page-heading">Что интересно дальше?</h1><p class="interest-copy">Выбери, о каком событии узнать сейчас. Все эпизоды первой главы остаются доступны.</p><nav class="interest-options" aria-label="Темы первой главы"><a class="interest-link" href="${filmLink(4,0)}"><span>Что произошло после испытания?</span>${icon('next')}</a><a class="interest-link" href="${filmLink(5,0)}"><span>История с обменом одежды</span>${icon('next')}</a><a class="interest-link" href="${filmLink(6,0)}"><span>Куда направили служить?</span>${icon('next')}</a></nav><a class="text-link" href="#chapters">Все эпизоды первой главы</a></section>`; }
function diary(i) {const s=STORY[i];return `<section class="paper-wrap"><select class="diary-selector" aria-label="Эпизод дневника" id="diary-chapter">${STORY.map((s,n)=>`<option value="${n}" ${n===i?'selected':''}>Эпизод ${n+1} · ${s.title}</option>`).join('')}</select><article class="paper"><h1>${s.date}</h1><p class="diary-text">${esc(i===7?'Жизнь полна приключений. Главное, чтобы приключения хорошо заканчивались.':s.text[0])}</p><p class="source-caption">Из воспоминаний автора · ${s.title}</p><figure class="diary-photo"><img src="${s.image||'assets/naval-81dcb9891a.webp'}" alt="${s.image?'Иллюстрация к истории':'Архивная фотография автора'}"><figcaption>${s.image?'Иллюстрация к истории':'Из личного архива'}</figcaption></figure><label for="personal-note">Мои заметки к эпизоду</label><textarea id="personal-note" data-note="${i}" maxlength="10000" placeholder="Что запомнилось? О чём хочется спросить автора?">${esc(typeof state.notes[i]==='string'?state.notes[i]:'')}</textarea><p class="note-state" id="note-status">${storageOK?'Сохраняются автоматически в этом браузере.':'Сохранение недоступно. Экспортируйте заметки перед закрытием.'}</p><button class="primary" data-export>${icon('download')}Скачать мои заметки</button></article><a class="text-link" href="${filmLink(i)}">Вернуться к фильму</a></section>`; }
function archive() {return `<section class="page"><h1 class="page-heading">Личный архив</h1><p class="intro">Фотографии, которые сохранил автор.</p><div class="archive-list">${ARCHIVE.map((a,i)=>`<button class="archive-item" data-photo="${i}"><img src="${a.src}" alt="${esc(a.title)}"><h2>${a.title}</h2><p>${a.caption}</p></button>`).join('')}</div></section>`; }
function bonus() {return `<section class="page"><h1 class="page-heading">Бонусы</h1><p class="intro">Детали, которые остаются за кадром.</p><a class="bonus-item" href="#uniform">${icon('anchor')}<h2>Из гражданской одежды — в форму</h2><p>Стрижка, тельняшки, бескозырка и зимний комплект.</p></a><a class="bonus-item" href="#bookmarks">${icon('mark')}<h2>Мои закладки</h2><p>Вернуться к сохранённым эпизодам.</p></a><a class="bonus-item" href="#about">${icon('book')}<h2>Об этой истории</h2><p>Личный рассказ, фотографии и уточнения автора.</p></a></section>`; }
function uniform() {return `<section class="page"><h1 class="page-heading">Морская форма</h1><p class="intro">Комплект, который выдали после назначения.</p><img src="assets/uniform-e956d925dc.webp" alt="Лист героя после стрижки: рабочая, парадная и зимняя форма" style="width:100%;border-radius:6px"><p class="hint" style="margin-top:12px">Иллюстрация по фотографиям автора.</p><div class="prose"><p>Три тельняшки, тёмно-синие роба и брюки, ремень с морской пряжкой, чёрная морская пилотка, четыре пары носков и ботинки.</p><p>Также — парадная форма с бескозыркой, бушлат и гюйс. На ленте бескозырки: «Балтийский флот».</p><p>В Севастополь отправились в парадной форме моряка.</p></div><a class="primary" href="${filmLink(6)}">Смотреть эпизод «Новое назначение»</a></section>`; }
function settings() {return `<section class="page"><h1 class="page-heading">Настройки чтения</h1><div class="settings-row"><label for="font-range">Размер текста: <span id="font-value">${state.fontSize}</span> px</label><input id="font-range" type="range" min="16" max="24" step="2" value="${state.fontSize}"></div><div class="settings-row"><label>Страница истории</label><div class="setting-buttons"><button data-theme="dark" aria-pressed="${state.theme==='dark'}">Тёмная</button><button data-theme="light" aria-pressed="${state.theme==='light'}">Бумажная</button></div></div><p class="prose">Жизнь полна приключений. Главное, чтобы приключения хорошо заканчивались.</p><a class="primary" href="${chapterLink(state.current)}">Вернуться к чтению</a></section>`; }
function about() {return `<section class="page"><h1 class="page-heading">Об этой истории</h1><div class="prose"><p>HIStory — личные воспоминания о первых днях службы в Военно-морском флоте СССР.</p><p>Первая глава разделена на восемь эпизодов. Пунктуация исправлена для удобства чтения. Дополнения и даты сверены с уточнениями автора; дополнительные пояснения доступны внутри эпизодов.</p><p>Сейчас фильм представлен последовательностью экранов с текстом рассказчика и утверждёнными иллюстрациями. Голос автора и анимированные сцены будут отдельным этапом.</p></div><p class="hint">Обложка воспроизводит художественный макет. В части эпизодов используются утверждённые иллюстрации; архивные фотографии вынесены в «Архив». Подводная служба в этой главе ещё не началась.</p><a class="primary" href="#chapters">Открыть историю</a></section>`; }
function capturePosition() { if(readerIndex===null||restoring)return;const el=$('#screen'),max=el.scrollHeight-el.clientHeight; state.offsets[readerIndex]={y:el.scrollTop,ratio:max>0?el.scrollTop/max:0};persist(); }
function render() {
  capturePosition();cancelAnimationFrame(scrollFrame);restoring=true;const version=++renderVersion;
  const parts=location.hash.slice(1).split('/');route=parts[0]||'home';readerIndex=null;let html,active=route;
  if(route==='chapter') {const i=Number(parts[1])-1;if(validIndex(i)){readerIndex=i;state.current=i;persist();html=reader(i);header('Глава 1',STORY[i].title);active='home';}else{route='chapters';}}
  if(route==='film') {const i=Number(parts[1])-1, step=Number(parts[2])-1;if(validIndex(i)&&Number.isInteger(step)&&step>=0&&step<FILM_SCENES[i].length){state.current=i;state.filmSteps[i]=Math.max(Number.isInteger(state.filmSteps[i])?state.filmSteps[i]:0,step);persist();html=film(i,step);header('Эпизод '+(i+1),STORY[i].title);active='home';}else{route='chapters';}}
  if(!html)switch(route){
    case 'home':html=home();header('HIStory','Личная история службы');break;
    case 'chapters':html=chapters();header('Главы истории');active='home';break;
    case 'map':html=map();header('Карта маршрута');break;
    case 'decision':
    case 'interest':html=interest();header('Что интересно дальше?');active='home';break;
    case 'diary':{const n=Number(parts[1])-1;const i=validIndex(n)?n:state.current;html=diary(i);header('Личный дневник');break;}
    case 'archive':html=archive();header('Архив');break;
    case 'bonus':html=bonus();header('Бонусы');break;
    case 'uniform':html=uniform();header('Морская форма');active='bonus';break;
    case 'bookmarks':html=`<section class="page"><h1 class="page-heading">Мои закладки</h1>${state.bookmarks.length?`<div class="chapter-list">${chapterRows([...state.bookmarks].sort((a,b)=>a-b))}</div>`:'<p class="empty">Закладок пока нет. Нажмите на значок закладки в открытом эпизоде, чтобы сохранить его здесь.</p><a class="primary" href="#chapters">Выбрать эпизод</a>'}</section>`;header('Мои закладки');active='bonus';break;
    case 'settings':html=settings();header('Настройки чтения');active='home';break;
    case 'about':html=about();header('О проекте');active='bonus';break;
    case 'ending':html=`<section class="page"><h1 class="page-heading">Первые дни позади</h1><div class="prose"><p>«Жизнь полна приключений. Главное, чтобы приключения хорошо заканчивались».</p></div><p class="intro">Просмотрено ${state.completed.length} из 8 эпизодов первой главы.</p><div class="chapter-locked"><span>Пока закрыто</span><strong>Продолжение истории</strong><p>Следующие главы пока закрыты.</p></div><a class="primary" href="#diary/8">Записать впечатления</a><a class="text-link" href="#chapters">Вернуться к первой главе</a></section>`;header('HIStory');active='home';break;
    default:html=`<section class="page"><h1 class="page-heading">Страница не найдена</h1><p class="intro">Откройте первую главу и выберите эпизод.</p><a class="primary" href="#chapters">К первой главе</a></section>`;header('HIStory');active='home';
  }
  const targetY=readerIndex===null?0:Number(state.offsets[readerIndex]?.y||0);
  $('#screen').innerHTML=html;document.body.classList.toggle('film-mode',route==='film');nav(active);applySettings();$('#screen').scrollTop=0;$('#screen').focus({preventScroll:true});updateFilmAdvance();
  const restore=()=>{if(renderVersion!==version)return;$('#screen').scrollTop=Number.isFinite(targetY)?Math.max(0,targetY):0;requestAnimationFrame(()=>requestAnimationFrame(()=>{if(renderVersion===version)restoring=false;}));};
  const img=$('.reader-image');if(img&&!img.complete){img.addEventListener('load',restore,{once:true});img.addEventListener('error',restore,{once:true});}else restore();
  document.title=(route==='film'?STORY[state.current].title+' — ':readerIndex!==null?STORY[readerIndex].title+' — ':'')+'HIStory';
}
let navigationVersion=0, screenMotion=null;
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
function snapshotPhone() {
  const phone=$('.phone'), layer=phone.cloneNode(true);
  layer.className='route-snapshot';
  layer.setAttribute('aria-hidden','true');
  layer.inert=true;
  // Freeze the old shell layout before film mode changes the header and navigation.
  [...phone.children].forEach((child,i)=>{
    const style=getComputedStyle(child);
    for(const property of style)layer.children[i].style.setProperty(property,style.getPropertyValue(property));
  });
  layer.querySelectorAll('[id]').forEach(node=>node.removeAttribute('id'));
  const sourceNodes=[...phone.querySelectorAll('*')], copiedNodes=[...layer.querySelectorAll('*')];
  phone.append(layer);
  sourceNodes.forEach((node,i)=>{copiedNodes[i].scrollTop=node.scrollTop;copiedNodes[i].scrollLeft=node.scrollLeft;});
  return layer;
}
function navigate() {
  const version=++navigationVersion, previous=screenMotion;
  previous?.animation?.cancel();
  if(reducedMotion.matches||!$('.phone').animate){
    previous?.layer.remove();screenMotion=null;render();return;
  }
  const layer=previous?.layer.isConnected?previous.layer:snapshotPhone();
  layer.style.opacity='1';
  const motion={layer,animation:null,ready:null,finished:null};
  screenMotion=motion;
  render();
  motion.ready=Promise.allSettled([...$('#screen').querySelectorAll('img')].map(img=>img.decode()));
  motion.finished=motion.ready.then(()=>{
    if(version!==navigationVersion)return;
    motion.animation=layer.animate([{opacity:1},{opacity:0}],{duration:460,easing:'cubic-bezier(.4,0,.2,1)'});
    return motion.animation.finished.then(()=>{
      if(screenMotion===motion){layer.remove();screenMotion=null;}
    },()=>{});
  });
}
reducedMotion.addEventListener('change',()=>{
  if(reducedMotion.matches)navigate();
});
function downloadNotes(){const notes=STORY.map((s,i)=>({s,n:state.notes[i]})).filter(x=>typeof x.n==='string'&&x.n.trim());if(!notes.length){toast('Сначала добавьте заметку в дневник.');return;}const text='Мои заметки — HIStory\n\n'+notes.map(({s,n})=>s.title+'\n'+s.date+'\n\n'+n).join('\n\n————\n\n');const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='HIStory-мои-заметки.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
document.addEventListener('click',e=>{
  const target=e.target.closest('button,a');if(!target)return;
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
  if(target.closest('#menu-dialog')&&target.tagName==='A')$('#menu-dialog').close();
  if(target.matches('[data-complete]')){const i=Number(target.dataset.complete);if(!state.completed.includes(i))state.completed.push(i);persist();}
  if(target.matches('[data-bookmark]')){const i=Number(target.dataset.bookmark);const n=state.bookmarks.indexOf(i);if(n<0)state.bookmarks.push(i);else state.bookmarks.splice(n,1);persist();target.classList.toggle('is-bookmarked',n<0);target.setAttribute('aria-pressed',String(n<0));target.setAttribute('aria-label',n<0?'Убрать закладку':'Добавить закладку');toast(n<0?'Эпизод добавлен в закладки':'Закладка убрана');}
  if(target.matches('[data-export]'))downloadNotes();
  if(target.matches('[data-photo]')){const a=ARCHIVE[Number(target.dataset.photo)];$('#large-photo').src=a.src;$('#large-photo').alt=a.title;$('#photo-caption').textContent=a.caption;$('#photo-dialog').showModal();}
  if(target.matches('[data-theme]')){state.theme=target.dataset.theme;persist();applySettings();document.querySelectorAll('[data-theme]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.theme===state.theme)));}
});
document.addEventListener('input',e=>{if(e.target.matches('[data-note]')){state.notes[e.target.dataset.note]=e.target.value;const ok=persist();$('#note-status').textContent=ok?'Сохранено в этом браузере.':'Сохранение недоступно. Скачайте заметки перед закрытием.';}if(e.target.id==='font-range'){state.fontSize=Number(e.target.value);$('#font-value').textContent=state.fontSize;applySettings();persist();}});
document.addEventListener('change',e=>{if(e.target.id==='diary-chapter')location.hash='diary/'+(Number(e.target.value)+1);});
$('#menu-button').innerHTML=icon('menu');$('#menu-button').addEventListener('click',()=>$('#menu-dialog').showModal());
$('#header-back').addEventListener('click',()=>{location.hash=route==='home'?'about':'home';});
$('#screen').addEventListener('scroll',()=>{cancelAnimationFrame(scrollFrame);scrollFrame=requestAnimationFrame(capturePosition);},{passive:true});
document.addEventListener('scroll',e=>{if(e.target.matches?.('.film-caption'))updateFilmAdvance();},{capture:true,passive:true});
window.addEventListener('resize',updateFilmAdvance);
window.addEventListener('hashchange',navigate);window.addEventListener('pagehide',capturePosition);
function updateClock(){$('#clock').textContent=new Date().toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'});}updateClock();setInterval(updateClock,60000);
if(new URLSearchParams(location.search).get('restart')==='1'){
  history.replaceState(null,'',location.pathname+'#home');
  restartStory();
}else render();
if(!storageOK)toast('Сохранение недоступно. Заметки можно скачать из дневника.');
