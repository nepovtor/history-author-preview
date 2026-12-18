import {mountImageEditor} from './image-editor.js';

const root = document.querySelector('#admin-app');
const owner = root?.dataset.adminRole === 'owner';
function tabs(){
  return [
    ['chapters','Главы и части','book'],
    ...(state.grants.visits?[['traffic','Посещаемость','graph']]:[]),
    ...(state.grants.donations?[['donations','Донаты','heart']]:[]),
    ['ideas','Идеи','spark'],
    ...(owner?[['permissions','Доступ автора','lock']]:[]),
  ];
}
const svgPaths = {
  book:'M3 4h5a4 4 0 0 1 4 4v12a4 4 0 0 0-4-4H3z M21 4h-5a4 4 0 0 0-4 4v12a4 4 0 0 1 4-4h5z',
  graph:'M3 3v18h18 M6 15l5-5 4 3 5-8', heart:'M20 5a4.7 4.7 0 0 0-7 0l-1 1-1-1a4.7 4.7 0 0 0-7 7l8 8 8-8a4.7 4.7 0 0 0 0-7Z',
  spark:'M12 2v20 M2 12h20 M5 5l14 14 M5 19 19 5', plus:'M12 5v14 M5 12h14', save:'M5 3h13l3 3v15H3V3z M7 3v6h10V3 M7 21v-8h10v8',
  lock:'M6 10h12v10H6z M8 10V6a4 4 0 0 1 8 0v4', chevron:'M6 9l6 6 6-6', right:'M9 5l7 7-7 7', left:'M15 5l-7 7 7 7', image:'M3 4h18v16H3z M3 16l6-6 5 5 3-3 4 4 M16 8h.01',
  close:'M6 6l12 12 M18 6 6 18',
};
function node(tag, className, value) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (value !== undefined) n.textContent = String(value);
  return n;
}
function icon(name) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  n.setAttribute('viewBox','0 0 24 24'); n.setAttribute('aria-hidden','true'); n.classList.add('adm-icon');
  const p=document.createElementNS(n.namespaceURI,'path');p.setAttribute('d',svgPaths[name] || svgPaths.right);n.append(p);
  return n;
}
function btn(text, fn, opts={}) {
  const n = node('button', opts.className || 'adm-button adm-quiet');
  n.type='button'; n.disabled=Boolean(opts.disabled);
  if(opts.icon)n.append(icon(opts.icon));
  if(text)n.append(document.createTextNode(text));
  if(opts.label)n.setAttribute('aria-label',opts.label);
  n.addEventListener('click',fn);
  return n;
}
function append(parent,...items) {parent.append(...items);return parent;}
function number(y) {return String(y).padStart(2,'0');}
const fmt = new Intl.NumberFormat('ru-RU');
const routeUrl = new URL(location.href); routeUrl.search=''; routeUrl.hash='';
const state = {
  pack:null, grants:{}, csrf:'', version:null, module:null, tab:'chapters', chapterId:null, partId:null, view:'edit', mode:'part', scene:0,
  changed:false, changeCount:0, busy:false, enabled:false, published:new Set(), open:new Set(), notice:null, renderVersion:0, report:null, releases:null,
};
let page, nav, notice, save, signal, editor, preview;
const pathPattern=/^(assets|ui)\/[a-zA-Z0-9][a-zA-Z0-9_-]*\.(webp|png|jpe?g)$/;
const idPattern=/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const releasePattern=/^[a-z0-9][a-z0-9-]{0,47}$/;
function assetUrl(src) {
  if (typeof src !== 'string' || !pathPattern.test(src)) return null;
  if (/^assets\/history-admin-[a-f0-9]{32}\.webp$/.test(src)) {
    const url = new URL(routeUrl);url.searchParams.set('image',src.slice(7));return url.href;
  }
  return new URL(src,routeUrl).href;
}
async function request(api, payload) {
  const url=new URL(routeUrl); const options={cache:'no-store',credentials:'same-origin',headers:{Accept:'application/json'}};
  if(payload!==undefined) {
    options.method='POST';options.headers['Content-Type']='application/json';
    options.body=JSON.stringify({csrf:state.csrf,...payload,action:api});
  } else url.searchParams.set('api',api);
  const response=await fetch(url,options);
  let body;
  try { body=await response.json(); } catch { body=null; }
  if(!response.ok || !body || body.ok===false) {
    const text=typeof body?.error==='string'?body.error:typeof body?.message==='string'?body.message:'';
    const error=new Error(text || ({401:'Сеанс закончился. Войдите заново.',403:'Доступ не подтверждён. Обновите страницу и войдите заново.',409:'Черновик изменился в другом окне. Ваши правки здесь не потеряны; не закрывайте эту вкладку.'})[response.status] || 'Редакционный сервер не отвечает. Попробуйте ещё раз.');
    error.status=response.status;throw error;
  }
  return body;
}
function setNotice(text, error=false) {
  state.notice={text,error};if(!notice)return;
  notice.textContent=text;notice.hidden=!text;notice.dataset.error=String(error);
  notice.setAttribute('role',error?'alert':'status');
}
function refreshSave() {
  save.disabled=!state.grants.edit||!state.changed||state.busy||!state.pack;
  signal.textContent=state.busy?'Сохраняем…':state.changed?'Есть несохранённые правки':owner?'Владелец':'Автор';
  signal.dataset.pending=String(state.changed);
}
function didChange(render=true) {
  if(!state.grants.edit)return;
  state.changed=true;state.changeCount++;refreshSave();
  if(render && state.tab==='chapters')refreshPreview();
}
function selected() {
  if(!state.pack)return {};
  const chapter=state.pack.index.chapters.find(c=>c.id===state.chapterId);
  const catalog=chapter?.parts.find(p=>p.id===state.partId);
  const part=chapter?state.pack.editions[chapter.file]?.parts.find(p=>p.id===state.partId):null;
  return {chapter,catalog,part};
}
function selectChapter(chapter, mode='part') {
  state.chapterId=chapter?.id??null;state.partId=chapter?.parts[0]?.id??null;
  state.view='edit';state.mode=mode;state.scene=0;
  if(chapter)state.open.add(chapter.id);
}
function showTab(tab, hash=true) {
  if(!tabs().some(t=>t[0]===tab))return;
  state.tab=tab;state.notice=null;
  if(hash)history.replaceState(null,'','#'+tab);
  renderPage();
}
function shell() {
  root.replaceChildren();
  const brand=append(node('div','adm-brand'),append(node('div','adm-emblem'),icon('spark')),append(node('div','adm-brand-type'),node('strong','adm-wordmark','HIStory'),node('span','adm-brand-label','Редакция')));
  save=btn('Сохранить черновик',saveDraft,{className:'adm-button adm-primary',icon:'save',disabled:true});
  signal=node('span','adm-signal',owner?'Владелец':'Автор');
  const oldHead=document.querySelector('.admin-topbar');
  const logout=oldHead?.querySelector('form');
  const actions=append(node('div','adm-header-actions'),signal,save);
  if(logout){logout.classList.add('adm-logout');const b=logout.querySelector('button');if(b)b.className='adm-button adm-logout-button';actions.append(logout);oldHead.remove();}
  root.removeAttribute('aria-live');
  const head=append(node('header','adm-masthead'),append(node('div','adm-header-inner'),brand,actions));
  nav=node('nav','adm-nav');nav.setAttribute('aria-label','Разделы редакции');
  fillNav();
  notice=node('div','adm-notice');notice.hidden=true;notice.setAttribute('aria-live','polite');
  page=node('div','adm-page');
  root.append(head,append(node('div','adm-nav-band'),nav),notice,page);
}
function fillNav(){
  nav.replaceChildren();
  for(const [id,label,pict] of tabs()){
    const a=append(node('a','adm-nav-link'),icon(pict),node('span','',label));a.href='#'+id;
    a.dataset.tab=id;a.addEventListener('click',e=>{e.preventDefault();showTab(id);page.querySelector('h1')?.focus();});
    nav.append(a);
  }
}
function heading(kicker, title, desc) {
  const h=node('h1','adm-heading',title);h.tabIndex=-1;
  return append(node('header','adm-page-heading'),node('div','adm-kicker',kicker),h,node('p','adm-intro',desc));
}
function renderPage() {
  const mark=++state.renderVersion;
  for(const a of nav.children){
    if(a.dataset.tab===state.tab)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  }
  setNotice(state.notice?.text||'',state.notice?.error||false);
  page.replaceChildren();
  if(!state.pack){
    page.append(heading('Частная рабочая область','Редакция HIStory','Загружаем черновик истории.'));
    return;
  }
  if(state.tab==='chapters'){renderChapters();return;}
  if(state.tab==='ideas'){renderIdeas();return;}
  if(state.tab==='permissions'&&owner){renderPermissions(mark);return;}
  renderReports(mark);
}
function inputField(label,value,change,options={}) {
  const l=node('label','adm-field'+(options.wide?' adm-field-wide':''));
  const input=node(options.multiline?'textarea':'input',options.editor?'adm-text-editor':'');
  if(!options.multiline)input.type=options.type||'text';
  if(options.multiline)input.rows=options.rows||4;
  if(options.max)input.maxLength=options.max;
  if(options.placeholder)input.placeholder=options.placeholder;
  if(options.readOnly)input.readOnly=true;
  if(options.min!==undefined)input.min=options.min;
  if(options.maxValue!==undefined)input.max=options.maxValue;
  input.value=value??'';
  if(change)input.addEventListener('input',()=>change(input.value));
  l.append(node('span','adm-field-label',label),input);
  if(options.hint)l.append(node('small','adm-help',options.hint));
  return l;
}
function syncText(chapter,catalog,part,key,value) {
  part[key]=value;
  if(key==='date'||key==='title')catalog[key]=value;
  didChange();
  if(key==='title'||key==='date') {
    const row=[...root.querySelectorAll('[data-part]')].find(e=>e.dataset.part===catalog.id);
    if(row)row.querySelector(key==='title'?'.adm-part-title':'.adm-part-date').textContent=value || 'Без названия';
    if(key==='title')editor?.querySelector('.adm-editor-title')?.replaceChildren(value||'Без названия');
  }
}
function insertChapter() {
  const chapters=state.pack.index.chapters;
  const next=Math.max(0,...chapters.map(c=>c.number))+1;
  const id='chapter-'+next;
  const chapter={id,number:next,title:'Новая глава',range:'',cover:chapters.at(-1)?.cover||'ui/cover-compact-a8e4d2c0c0.webp',file:id+'.json',profile:'portrait',parts:[]};
  chapters.push(chapter);state.pack.editions[chapter.file]={id,parts:[]};
  makePart(chapter);selectChapter(chapter,'chapter');didChange(false);renderChapters(true);
  editor.querySelector('input')?.focus();
}
function makePart(chapter){
  const chapters=state.pack.index.chapters;
  const alias=Math.max(0,...chapters.flatMap(c=>c.parts.map(p=>p.alias)))+1;
  const id='part-'+alias;
  const part={id,title:'Новая часть',date:'',place:'',text:[''],frames:{},filmStarts:[0]};
  chapter.parts.push({id,alias,title:part.title,date:part.date,available:true});
  state.pack.editions[chapter.file].parts.push(part);
  return part;
}
function insertPart(chapter) {
  if(state.pack.index.chapters.at(-1)!==chapter)return;
  state.partId=makePart(chapter).id;state.mode='part';state.scene=0;state.view='edit';didChange(false);renderChapters(true);
  editor.querySelector('input')?.focus();
}
function partChoice(chapter,c,picker) {
  const b=btn('',()=>{state.chapterId=chapter.id;state.partId=c.id;state.mode='part';state.view='edit';state.scene=0;renderChapters(true);if(innerWidth<800)editor?.querySelector('.adm-editor-title')?.scrollIntoView({block:'start'});},{className:'adm-part-choice'});
  b.dataset.part=c.id;
  const selectedPart=state.mode==='part'&&state.partId===c.id;
  if(selectedPart)b.setAttribute('aria-current','true');
  b.append(node('span','adm-part-num',number(c.alias)),append(node('span','adm-part-copy'),node('strong','adm-part-title',c.title||'Без названия'),node('small','adm-part-date',c.date||'Дата не задана')));
  if(!state.published.has(c.id))b.append(node('span','adm-dot'));else b.append(icon('right'));
  return b;
}
function buildCatalog() {
  const side=node('aside','adm-catalog');side.setAttribute('aria-label','Оглавление');
  const chapters=state.pack.index.chapters;
  side.append(append(node('div','adm-catalog-title'),node('h2','','Рукопись'),node('span','adm-count',chapters.length)));
  for(const ch of chapters) {
    const group=node('details','adm-chapter-group');
    group.open=state.open.has(ch.id);
    group.addEventListener('toggle',()=>group.open?state.open.add(ch.id):state.open.delete(ch.id));
    group.append(append(node('summary','adm-chapter-name'),node('span','adm-chapter-index',number(ch.number)),node('span','adm-chapter-title',ch.title||'Без названия'),icon('chevron')));
    group.append(btn('О главе',()=>{state.chapterId=ch.id;state.partId=ch.parts[0]?.id||null;state.mode='chapter';state.scene=0;state.view='edit';renderChapters(true);},{className:'adm-chapter-settings'}));
    for(const c of ch.parts)group.append(partChoice(ch,c));
    if(state.grants.edit&&ch===chapters.at(-1))group.append(btn('Добавить часть',()=>insertPart(ch),{className:'adm-button adm-minimal adm-chapter-add',icon:'plus'}));
    side.append(group);
  }
  if(state.grants.edit)side.append(btn('Новая глава',insertChapter,{className:'adm-button adm-quiet adm-new-chapter',icon:'plus'}),node('p','adm-help adm-catalog-note','Новые части добавляются в последнюю главу. Ссылки на уже опубликованные части не меняются.'));
  return side;
}
function sectionTitle(n,title,note) {
  const row=append(node('header','adm-section-head'),node('div','adm-section-no',n),append(node('div',''),node('h3','',title),node('p','adm-help',note)));
  return row;
}
function mediaThumb(path, alt='') {
  const url=assetUrl(path);
  if(!url)return append(node('div','adm-no-image'),icon('image'));
  const img=node('img','adm-thumb');img.src=url;img.alt=alt;img.loading='lazy';img.decoding='async';
  img.addEventListener('error',()=>{
    if(img.src===url&&typeof path==='string'&&/^assets\/history-admin-/.test(path)){img.src=new URL(path,routeUrl).href;return;}
    img.replaceWith(append(node('div','adm-no-image'),icon('image')));
  });
  return img;
}
function showImageDialog(options) {
  const dialog=node('dialog','adm-dialog adm-image-dialog');
  const inner=node('div','adm-image-editor');
  const h=node('h2','','Работа с изображением');h.id='adm-image-title';
  dialog.setAttribute('aria-labelledby',h.id);
  const close=btn('',()=>dialog.close(),{className:'adm-button adm-icon-button',icon:'close',label:'Закрыть редактор изображения'});
  dialog.append(append(node('div','adm-dialog-head'),h,close),inner);document.body.append(dialog);dialog.showModal();
  let cleanup;
  dialog.addEventListener('close',()=>{cleanup?.destroy?.();dialog.remove();},{once:true});
  const {src,alt,title,onApply}=options;
  cleanup=mountImageEditor(inner,{
    src:assetUrl(src)||'',alt:alt||'',title:title||'',csrf:state.csrf,
    onApply:({path,url,alt,title,mobilePosition})=>{
      const cropped=Boolean(path);path=path||src;
      if(!pathPattern.test(path||'')) {inner.prepend(node('p','adm-help','Для начала выберите изображение.'));return;}
      onApply({path,alt,title,mobilePosition:cropped?mobilePosition:undefined});dialog.close();didChange(false);renderChapters(true);
    },
  });
}
function artRow(path,alt,buttonText,onClick) {
  return append(node('div','adm-art-row'),mediaThumb(path,alt),append(node('div',''),node('strong','',path?'Изображение выбрано':'Изображение не выбрано'),path?node('small','adm-help adm-art-path',path):node('small','adm-help','Его можно добавить позже.'),btn(buttonText,onClick,{icon:'image'})));
}
function editChapter(chapter) {
  const sync=(key,value)=>{chapter[key]=value;didChange();
    if(key==='title'){
      const i=state.pack.index.chapters.indexOf(chapter);
      root.querySelectorAll('.adm-chapter-title')[i]?.replaceChildren(value||'Без названия');
      editor.querySelector('.adm-editor-title')?.replaceChildren(value||'Без названия');
    }
  };
  const info=append(node('section','adm-sheet'),
    sectionTitle('01','Сведения о главе','Порядковый номер и постоянная ссылка не редактируются.'),
    append(node('div','adm-fields'),
      inputField('Название главы',chapter.title,v=>sync('title',v),{max:128,wide:true}),
      inputField('Место и период',chapter.range,v=>sync('range',v),{max:160,wide:true,placeholder:'Севастополь · ноябрь 1990'}),
      inputField('Постоянный идентификатор',chapter.id,null,{readOnly:true}),
      inputField('Порядковый номер',chapter.number,null,{readOnly:true})));
  const art=append(node('section','adm-sheet'),
    sectionTitle('02','Обложка','На обложке главы лучше оставить пространство для заголовка.'),
    artRow(chapter.cover,'Обложка главы','Заменить обложку',()=>showImageDialog({src:chapter.cover,title:chapter.title,onApply:e=>{chapter.cover=e.path;}})));
  editor.append(info,art);
}
function editPart(chapter,catalog,part) {
  const show=(key,b)=>inputField(b,part[key],v=>syncText(chapter,catalog,part,key,v),{max:160,wide:key==='title'});
  editor.append(append(node('section','adm-sheet'),
    sectionTitle('01','Детали части','Название, время и место появляются в читалке.'),
    append(node('div','adm-fields'),show('title','Название'),show('date','Дата'),show('place','Место')),
    node('p','adm-help adm-stable','Постоянная ссылка: '+catalog.id+' · № '+catalog.alias)));
  editor.append(append(node('section','adm-sheet'),
    sectionTitle('02','Текст и кадры','Абзацы внутри фрагмента разделяются пустой строкой.'),
    ...part.text.map((text,i)=>editParagraph(part,i)),
    btn('Добавить фрагмент',()=>addParagraph(part),{icon:'plus'}),
  ));
  editor.append(append(node('section','adm-sheet'),
    sectionTitle('03','Заставка части','Если не выбрана, часть откроется в текстовом виде.'),
    artRow(part.image,'Заставка части','Выбрать заставку',()=>showImageDialog({src:part.image,title:part.title,onApply:e=>{part.image=e.path;}}))));
}
function starts(part) { return part.filmStarts || part.text.map((_,i)=>i); }
function addParagraph(part) {
  const positions=starts(part);
  const i=part.text.length;part.text.push('');part.filmStarts=[...positions,i];
  if(part.cinemaY)part.cinemaY.push(50);
  state.scene=part.filmStarts.length-1;didChange(false);renderChapters(true);
  const fields=editor.querySelectorAll('textarea');fields[fields.length-1]?.focus();
}
function editParagraph(part,i) {
  const section=node('fieldset','adm-fragment');
  section.append(node('legend','adm-fragment-title','Фрагмент '+number(i+1)));
  section.append(inputField('Текст фрагмента '+(i+1),part.text[i],v=>{part.text[i]=v;didChange();},{multiline:true,editor:true,rows:4,max:16000}));
  const pos=starts(part).indexOf(i);
  if(pos<0)return section;
  const frame=part.frames[i];
  const d=node('details','adm-frame');
  d.append(append(node('summary',''),icon('image'),node('span','',frame?'Кадр · '+(frame.title||'подпись и кадрирование'):'Добавить изображение кадра'),icon('chevron')));
  d.append(artRow(frame?.src,frame?.alt,'Редактировать изображение',()=>showImageDialog({src:frame?.src,alt:frame?.alt,title:frame?.title,onApply:e=>{
    const next={...frame,src:e.path,alt:e.alt||''};
    if(e.title?.trim())next.title=e.title;else delete next.title;
    if(Array.isArray(e.mobilePosition)&&e.mobilePosition.length===2&&e.mobilePosition.every(n=>Number.isFinite(n)&&n>=0&&n<=100)) next.mobilePosition=e.mobilePosition;
    part.frames[i]=next;
  }})));
  if(frame){
    d.append(append(node('div','adm-fields'),
      inputField('Заголовок кадра',frame.title,v=>{if(v.trim())frame.title=v;else delete frame.title;didChange();},{max:128}),
      inputField('Описание для незрячих',frame.alt,v=>{frame.alt=v;didChange();},{max:250}),
      inputField('Фокус по вертикали, %',part.cinemaY?.[pos]??frame.focalY??50,v=>{
        const y=Number(v);if(v!==''&&Number.isFinite(y)&&y>=0&&y<=100){frame.focalY=y;if(part.cinemaY)part.cinemaY[pos]=y;didChange();}
      },{type:'number',min:0,maxValue:100})));
  }
  section.append(d);return section;
}
function renderChapters(refresh=false) {
  let oldIndex=0;const old=page.querySelector('.adm-workspace');
  if(refresh&&old)oldIndex=old.getBoundingClientRect().top;
  page.replaceChildren();
  page.append(heading('Редакционный стол','Главы и части','Работайте с рукописью и сразу смотрите, как она выглядит для читателя.'));
  const grid=node('div','adm-workspace');
  const {chapter,part,catalog}=selected();
  editor=node('section','adm-editor');
  preview=node('aside','adm-preview');preview.setAttribute('aria-label','Предпросмотр читалки');
  grid.append(buildCatalog(),editor,preview);page.append(grid);if(state.grants.publish)page.append(publication());
  if(chapter) {
    const label=state.mode==='chapter'?'Глава '+chapter.number:catalog?'Глава '+chapter.number+' · Часть '+(chapter.parts.indexOf(catalog)+1):'Глава '+chapter.number;
    const title=state.mode==='chapter'?chapter.title:part?.title;
    const editorTop=append(node('header','adm-editor-top'),append(node('div',''),node('div','adm-kicker',label),node('h2','adm-editor-title',title||'Без названия')));
    if(part&&state.mode!=='chapter')editorTop.append(node('span','adm-status-badge',state.published.has(part.id)?'Сохранённая часть':'Черновик'));
    editor.append(editorTop);
    if(state.mode==='chapter')editChapter(chapter);
    else if(part)editPart(chapter,catalog,part);
    else editor.append(node('p','adm-empty','У этой главы пока нет части. Добавьте её в оглавлении.'));
  } else editor.append(node('p','adm-empty','Создайте главу, чтобы начать редактирование.'));
  if(!state.grants.edit){
    editor.prepend(node('p','adm-help adm-readonly','Только просмотр. Владелец может включить редактирование.'));
    for(const control of editor.querySelectorAll('input,textarea'))control.readOnly=true;
    for(const button of editor.querySelectorAll('button'))button.disabled=true;
  }
  const mode=node('div','adm-mobile-switch');mode.setAttribute('aria-label','Режим просмотра');
  for(const [id,t] of [['edit',state.grants.edit?'Редактор':'Текст'],['preview','Как в читалке']]) {
    const b=btn(t,()=>{state.view=id;renderChapters(true);},{className:'adm-button adm-toggle'});
    b.setAttribute('aria-pressed',String(state.view===id));mode.append(b);
  }
  grid.dataset.mobile=state.view;grid.prepend(mode);
  refreshPreview();
  if(refresh&&oldIndex && innerWidth>900) {
    const dy=grid.getBoundingClientRect().top-oldIndex;
    if(Math.abs(dy)>1)scrollBy(0,dy);
  }
}
function refreshPreview(){
  if(!preview?.isConnected)return;
  preview.replaceChildren();
  const {chapter,part}=selected();
  const previewPart=state.mode==='part'?part:null;
  const pos=previewPart?starts(previewPart):[];
  const n=pos.length?Math.min(state.scene,pos.length-1):0;
  const i=pos[n]??0;
  const frame=previewPart?.frames?.[i];
  const end=pos[n+1]??previewPart?.text?.length??0;
  const title=frame?.title||previewPart?.title||chapter?.title||'Без названия';
  const src=frame?.src||previewPart?.image||(previewPart?null:chapter?.cover);
  const metadata=previewPart?[previewPart.date,previewPart.place].filter(Boolean).join(' · '):chapter?.range;
  const contents=previewPart?.text.slice(i,end).join('\n\n').trim()||'Текст появится здесь.';
  const label=append(node('div','adm-preview-label'),node('span','adm-kicker','Живой предпросмотр'),node('span','adm-head-dot'));
  const wrap=node('article','adm-reader');
  const art=node('div','adm-reader-art');
  const img=mediaThumb(src,frame?.alt||''); img.loading='eager';
  if(img.tagName==='IMG'){
    const y=previewPart?.cinemaY?.[n]??frame?.focalY??50;
    img.style.objectPosition='50% '+Math.max(0,Math.min(100,Number(y)||0))+'%';
  }
  art.append(img);
  const prose=append(node('div','adm-reader-page'),node('p','adm-reader-meta',metadata||'Частный черновик'),node('h3','adm-reader-title',title));
  if(previewPart) for(const paragraph of contents.split(/\n\s*\n/))prose.append(node('p','adm-reader-copy',paragraph));
  wrap.append(art,prose);
  preview.append(label,wrap);
  if(pos.length){
    const controls=node('div','adm-scene-controls');
    const move=d=>{state.scene=n+d;refreshPreview();const target=preview.querySelector(d>0?'.adm-scene-next':'.adm-scene-prev');if(target.disabled)preview.querySelector('.adm-reader-title')?.focus();else target.focus();};
    prose.querySelector('h3').tabIndex=-1;
    const prev=btn('',()=>move(-1),{className:'adm-button adm-icon-button adm-scene-prev',icon:'left',label:'Предыдущий кадр',disabled:n===0});
    const next=btn('',()=>move(1),{className:'adm-button adm-icon-button adm-scene-next',icon:'right',label:'Следующий кадр',disabled:n===pos.length-1});
    const count=node('span','adm-help','Кадр '+(n+1)+' из '+pos.length);count.setAttribute('aria-live','polite');
    controls.append(prev,count,next);preview.append(controls);
  }
  preview.append(node('p','adm-help adm-preview-foot','Изменения здесь видны сразу. В читалке они появятся только после отдельной публикации.'));
}
function validPack(strict=false){
  const pack=JSON.parse(JSON.stringify(state.pack));
  if(strict)for(const c of pack.index.chapters){
    const where='Глава '+c.number;
    if(!c.title.trim())return {problem:where+': добавьте название.'};
    if(!c.range.trim())return {problem:where+': укажите место и период.'};
    if(!c.parts.length)return {problem:where+': добавьте хотя бы одну часть.'};
    if(!pathPattern.test(c.cover))return {problem:where+': выберите обложку.'};
    for(const info of c.parts){
      const part=pack.editions[c.file].parts.find(p=>p.id===info.id);
      const label=where+', часть '+(c.parts.indexOf(info)+1);
      if(!part?.title.trim())return {problem:label+': добавьте название.'};
      if(!part.date.trim())return {problem:label+': укажите дату.'};
      if(!part.place.trim())return {problem:label+': укажите место.'};
      if(part.text.some(p=>!p.trim()))return {problem:label+': заполните все фрагменты.'};
      for(const [i,frame] of Object.entries(part.frames)){
        if(!frame.alt?.trim())return {problem:label+', фрагмент '+(Number(i)+1)+': заполните описание изображения.'};
      }
    }
  }
  pack.compatibility.chapters=pack.index.chapters.map(({id,number,parts})=>({id,number,parts:parts.map(({id,alias})=>({id,alias}))}));
  return {pack};
}
const errors={
  conflict:'Черновик изменился в другом окне. Ваши правки здесь не потеряны; не закрывайте эту вкладку.',
  csrf:'Сеанс закончился. Не закрывайте эту вкладку, пока не скопируете несохранённые правки.',
  invalid_pack:'Черновик не прошёл проверку формата. Опубликованная история не изменилась.',
  pack_too_large:'Черновик слишком большой для одного сохранения.',
  publication_disabled:'Публикация не настроена на сервере.',
  forbidden:'Доступ к этому действию закрыт. Обновите страницу, чтобы увидеть текущие права.',
  invalid_permissions:'Не удалось прочитать выбранные права. Обновите страницу и повторите.',
  permissions_changed:'Права уже изменили в другом окне. Обновите список перед сохранением.',
  unauthorized:'Сеанс закончился. Войдите заново.',
  invalid_draft:'Проверка черновика не прошла. Убедитесь, что заполнены данные и все изображения доступны.',
  operation_failed:'Сервер не смог выполнить действие. Проверьте, доступны ли все кадры и настроен ли выпуск.',
  login_required:'Сеанс закончился. Войдите заново.',
  server_error:'Сервер не смог выполнить действие. Попробуйте ещё раз.',
};
function errorText(e) {return errors[e.message] || (/^[a-z_]+$/.test(e.message)?'Сервер не смог выполнить действие. Опубликованная история не изменилась.':e.message);}
async function saveDraft(){
  if(!state.grants.edit||!state.changed||state.busy)return;
  const {pack,problem}=validPack();if(problem){setNotice(problem,true);notice.scrollIntoView({block:'nearest'});return;}
  const counter=state.changeCount;state.busy=true;refreshSave();
  try{
    const r=await request('save',{version:state.version,pack});
    state.version=r.version;state.pack.compatibility=pack.compatibility;
    if(counter===state.changeCount)state.changed=false;
    setNotice('Черновик сохранён. Читалка не изменилась.');
  } catch(e){setNotice(errorText(e),true);}
  finally {
    state.busy=false;refreshSave();
    if(state.tab==='chapters'){
      const previous=page.querySelector('.adm-publication');
      if(previous)previous.replaceWith(publication(previous.open));
    }
  }
}
function confirmAction(title, body, actionLabel) {
  return new Promise(resolve=>{
    const d=node('dialog','adm-dialog');let accepted=false;
    const h=node('h2','',title);h.id='adm-confirm-title';d.setAttribute('aria-labelledby',h.id);
    const cancel=btn('Отмена',()=>d.close());cancel.autofocus=true;
    const accept=btn(actionLabel,()=>{accepted=true;d.close();},{className:'adm-button adm-primary'});
    d.append(h,node('p','adm-intro',body),append(node('div','adm-actions'),cancel,accept));
    d.addEventListener('close',()=>{d.remove();resolve(accepted);},{once:true});
    document.body.append(d);d.showModal();
  });
}
function publication(isOpen=false){
  const d=node('details','adm-publication');d.open=isOpen;
  d.append(append(node('summary','adm-publication-head'),icon('lock'),append(node('span',''),node('strong','','Выпуск'),node('small','',state.enabled?'Проверка, утверждение и публикация отдельно':'Выключен до настройки на сервере')),icon('chevron')));
  const panel=node('div','adm-release-body');d.append(panel);
  if(!state.enabled){
    panel.append(node('p','adm-help','Пока можно редактировать, сохранять и смотреть черновики. Опубликованный текст остаётся прежним.'));
    for(const label of ['Проверить','Утвердить','Опубликовать'])panel.append(btn(label,()=>{},{disabled:true}));
    return d;
  }
  function draw(){
    panel.replaceChildren();
    const releases=state.releases;
    panel.append(node('p','adm-help','Проверка создаёт отдельный выпуск из сохранённой версии. Последующие правки не изменят этот выпуск.'));
    const now=new Date().toISOString().replace(/[^\d]/g,'').slice(0,14);
    const release=inputField('Имя выпуска','v-'+now,null,{max:48,hint:'Латинские буквы в нижнем регистре, цифры и дефис.'});
    const input=release.querySelector('input');
    panel.append(release);
    panel.append(btn('Проверить сохранённый черновик',async()=>{
      const value=input.value.trim();
      if(!releasePattern.test(value) || value==='baseline'){setNotice('Введите другое имя выпуска: от 1 до 48 латинских букв, цифр и дефисов.',true);input.focus();return;}
      if(state.changed){setNotice('Сначала сохраните черновик.',true);return;}
      const {problem}=validPack(true);if(problem){setNotice(problem,true);notice.scrollIntoView({block:'nearest'});return;}
      await execute('review',{release:value,version:state.version},'Проверка прошла. Выпуск подготовлен, но ещё не утверждён.');
    },{disabled:state.changed||Boolean(state.releasing)}));
    if(state.changed)panel.append(node('p','adm-help','Чтобы проверить изменения, сначала сохраните черновик.'));
    if(!releases) {panel.append(node('p','adm-help','Загружаем список выпусков…'));return;}
    const known=Array.isArray(releases.versions)?releases.versions:[];
    if(owner&&!known.some(v=>v.version==='baseline')){
      panel.append(btn('Зафиксировать исходную версию',async()=>{
        if(await confirmAction('Сохранить исходную версию?','Текущая исходная версия будет доступна как отдельный выпуск. Это действие не публикует черновик.','Зафиксировать'))
          await execute('baseline',{confirm:true},'Исходная версия зафиксирована.');
      },{disabled:Boolean(state.releasing)}));
    }
    const releaseLabel={'draft':'Не проверен','previewed':'Проверен','approved':'Утверждён','published':'Опубликован'};
    for(const row of known){
      const active=releases.active?.version===row.version && releases.active?.digest===row.digest;
      const digest=typeof row.digest==='string'?row.digest:'';
      const item=append(node('div','adm-release-item'),append(node('div',''),node('strong','',row.version),node('span','adm-help',active?'Сейчас в читалке':releaseLabel[row.state]||'Состояние не указано'),node('code','adm-digest',digest)));
      if(!state.releasing && row.version==='baseline' && row.state==='draft')item.append(btn('Проверить исходную версию',()=>execute('review',{release:'baseline',version:state.version},'Исходная версия проверена. Теперь её можно утвердить.')));
      if(!state.releasing && row.state==='previewed')item.append(btn('Утвердить',async()=>{
        if(await confirmAction('Утвердить выпуск «'+row.version+'»?','Утверждается именно этот проверенный выпуск. Читалка пока не изменится.','Утвердить'))
          await execute('approve',{release:row.version,digest,confirm:true},'Выпуск утверждён. Он ещё не опубликован.');
      }));
      if(!state.releasing&&!active&&row.state==='approved')item.append(btn('Опубликовать',async()=>{
        if(await confirmAction('Заменить текущую версию читалки?','Выпуск «'+row.version+'» станет доступен читателям. Несохранённые и более поздние правки в него не войдут.','Опубликовать'))
          await execute('publish',{release:row.version,digest,confirm:true},'Выпуск опубликован.');
      },{className:'adm-button adm-primary'}));
      if(state.grants.rollback&&!state.releasing&&!active&&row.state==='published')item.append(btn('Вернуть этот выпуск',async()=>{
        if(await confirmAction('Вернуть выпуск «'+row.version+'»?','Он станет текущей версией для читателей. Черновик не изменится.','Вернуть выпуск'))
          await execute('rollback',{release:row.version,digest,confirm:true},'Версия читалки восстановлена.');
      }));
      panel.append(item);
    }
  }
  async function load(){
    if(state.loadingReleases)return;
    state.loadingReleases=true;
    try{state.releases=await request('releases');draw();}
    catch(e){panel.replaceChildren(node('p','adm-help',errorText(e)),btn('Повторить',load));}
    finally{state.loadingReleases=false;}
  }
  async function execute(action,payload,message){
    if(state.releasing)return;
    state.releasing=true;draw();
    try{await request(action,payload);setNotice(message);await load();}
    catch(e){setNotice(errorText(e),true);}
    finally{state.releasing=false;draw();}
  }
  d.addEventListener('toggle',()=>{if(d.open&&!state.releases)load();});
  draw();if(isOpen&&!state.releases)load();
  return d;
}
function localSuggestions() {
  const results=[];
  for(const chapter of state.pack.index.chapters){
    for(const option of chapter.parts){
      const part=state.pack.editions[chapter.file]?.parts.find(p=>p.id===option.id);
      if(!part)continue;
      const title=part.title||'Без названия';
      const uncaptioned=Object.values(part.frames).filter(f=>!f.alt?.trim());
      const missing=starts(part).filter(i=>!part.frames[i]?.src);
      const long=starts(part).map((i,n)=>part.text.slice(i,starts(part)[n+1]).join(' ')).filter(t=>t.length>650);
      if(uncaptioned.length)results.push({chapter,option,title:'Добавить описание кадра',copy:'«'+title+'»: проверьте, понятно ли действие тем, кто не видит изображение.'});
      if(long.length)results.push({chapter,option,title:'Проверить длинную подпись',copy:'«'+title+'»: прочитайте длинный фрагмент на телефоне. Если он закрывает важную деталь кадра, уплотните подпись, сохранив смысл.'});
      if(missing.length)results.push({chapter,option,title:'Проверить ритм изображений',copy:'«'+title+'»: есть фрагмент без отдельного кадра. Оставьте текстовую паузу или подберите изображение, которое добавит новую деталь.'});
    }
  }
  return results;
}
function renderIdeas(){
  page.append(heading('Редакторский блокнот','Идеи','Подсказки из текущего текста. Они не отправляются наружу и не меняют рукопись.'));
  const layout=node('div','adm-ideas-layout');
  const notes=node('section','adm-idea-sheet');notes.append(node('h2','','Что проверить сейчас'));
  const ideas=localSuggestions();
  if(!ideas.length)notes.append(node('p','adm-intro','Сейчас нет подсказок по длине текста и кадрам. Ниже вопросы для авторской сверки.'));
  for(const [i,idea] of ideas.entries()){
    const item=append(node('article','adm-idea'),node('span','adm-section-no',number(i+1)),append(node('div',''),node('h3','',idea.title),node('p','',idea.copy)));
    item.append(btn('Открыть часть',()=>{state.chapterId=idea.chapter.id;state.partId=idea.option.id;state.mode='part';state.view='edit';state.scene=0;state.open.add(idea.chapter.id);showTab('chapters');}));
    notes.append(item);
  }
  const prompts=append(node('aside','adm-idea-paper'),node('div','adm-kicker','Перед выпуском'),node('h2','','Авторская сверка'));
  for(const [a,b] of [
    ['Что сразу притягивает взгляд?','Один жест или предмет в первом кадре обычно работает лучше общего плана.'],
    ['Где заканчивается воспоминание?','Не додумывайте реплики, лицо героя или детали формы. Реконструкцию не выдавайте за архивный кадр.'],
    ['Почему хочется открыть следующую часть?','Попробуйте закончить эпизод незавершённым действием или короткой паузой, которая меняет темп.'],
  ])prompts.append(append(node('div','adm-prompt'),node('h3','',a),node('p','',b)));
  layout.append(notes,prompts);page.append(layout);
}
const authorGrantLabels=[
  ['access','Вход через редакционного бота','Если выключить, автор потеряет доступ ко всей админке.'],
  ['edit','Главы, части и изображения','Создавать и редактировать черновики, загружать кадры.'],
  ['publish','Публикация','Проверять, утверждать и выпускать сохранённые версии.'],
  ['rollback','Возврат к прошлому выпуску','Работает только вместе с правом публикации.'],
  ['visits','Посещаемость','Просматривать обезличенную сводку визитов и просмотров.'],
  ['donations','Донаты','Просматривать сводку и последние поступления Telegram Stars.'],
];
async function renderPermissions(mark){
  page.append(heading('Только для владельца','Доступ автора','Права действуют для автора, подключённого в редакционном боте.'));
  const panel=append(node('section','adm-report adm-permissions'),node('p','adm-help','Загружаем права…'));
  page.append(panel);
  let policy;
  try{policy=await request('permissions');}
  catch(e){if(mark===state.renderVersion)panel.replaceChildren(node('p','adm-help',errorText(e)),btn('Повторить',renderPage));return;}
  if(mark!==state.renderVersion)return;
  const form=node('form','adm-permissions-form');
  const inputs=new Map();
  for(const [key,label,detail] of authorGrantLabels){
    const input=node('input','');input.type='checkbox';input.checked=policy.grants[key]===true;inputs.set(key,input);
    form.append(append(node('label','adm-permission-row'),input,append(node('span',''),node('strong','',label),node('small','adm-help',detail))));
  }
  const submit=node('button','adm-button adm-primary','Сохранить права');submit.type='submit';form.append(submit);
  form.addEventListener('submit',async event=>{
    event.preventDefault();submit.disabled=true;
    const grants=Object.fromEntries(Array.from(inputs,([key,input])=>[key,input.checked]));
    try{
      policy=await request('permissions_save',{version:policy.version,grants});
      if(mark===state.renderVersion)setNotice('Права сохранены. Сервер применит их при следующем действии автора.');
    }catch(e){if(mark===state.renderVersion)setNotice(errorText(e),true);}
    finally{submit.disabled=false;}
  });
  panel.replaceChildren(form);
}
async function renderReports(mark){
  const isVisits=state.tab==='traffic';
  page.append(heading('Сводка редакции',isVisits?'Посещаемость':'Донаты',isVisits?'Анонимные визиты и просмотры только в тех вкладках, где читатели согласились на аналитику.':'Сводка по полученным Telegram Stars. Без имён и платёжных сведений.'));
  const surface=node('section','adm-report');page.append(surface);
  surface.append(node('p','adm-empty','Загружаем сводку…'));
  let result;
  try{result=await request(isVisits?'visits':'donations');}
  catch(e){if(mark===state.renderVersion)surface.replaceChildren(node('p','adm-empty',errorText(e)),btn('Повторить',renderPage));return;}
  if(mark!==state.renderVersion)return;
  const data=isVisits?result.visits:result.donations;
  if(data?.enabled!==true){
    surface.replaceChildren(append(node('div','adm-report-empty'),icon(isVisits?'graph':'heart'),node('h2','',isVisits?'Посещаемость не подключена':'Данные о донатах недоступны'),node('p','adm-intro','Когда источник будет настроен на сервере, здесь появится сводка. Это не означает, что записей нет.')));
    return;
  }
  function metric(name,value){return append(node('div','adm-metric'),node('span','adm-kicker',name),node('strong','',fmt.format(value??0)));}
  surface.replaceChildren(append(node('div','adm-metrics'),
    metric(isVisits?'Посещения':'Получено Stars',isVisits?data.totalVisits:data.totalStars),
    metric(isVisits?'Просмотры':'Донаты',isVisits?data.totalViews:data.totalDonations)));
  const rows=Array.isArray(data.rows)?[...data.rows]:[];
  rows.sort((a,b)=>String(a.date).localeCompare(String(b.date)));
  if(!rows.length){surface.append(node('p','adm-empty','Записей за выбранный период пока нет.'));return;}
  const chart=append(node('div','adm-chart'),node('h2','','Последние '+Math.min(14,rows.length)+' дн.'));
  const max=Math.max(1,...rows.slice(-14).map(r=>Number(isVisits?r.views:r.amount)||0));
  for(const r of rows.slice(-14)){
    const v=Math.max(0,Number(isVisits?r.views:r.amount)||0);
    const bar=node('span','adm-chart-bar');bar.style.width=(v/max*100)+'%';
    chart.append(append(node('div','adm-chart-row'),node('time','',r.date),append(node('div','adm-chart-track'),bar),node('span','',fmt.format(v))));
  }
  const table=node('table','adm-table');
  const captions=isVisits?['Дата','Посещения','Просмотры']:['Дата','Stars'];
  const tr=append(node('tr',''),...captions.map(c=>{const h=node('th','',c);h.scope='col';return h;}));
  table.append(node('caption','adm-sr-only','Сводка по датам'),append(node('thead',''),tr));
  const body=node('tbody','');
  for(const r of rows.reverse())body.append(append(node('tr',''),node('td','',r.date),...((isVisits?[r.visits,r.views]:[r.amount]).map(v=>node('td','',fmt.format(v??0))))));
  table.append(body);surface.append(chart,table);
  const recent=!isVisits&&Array.isArray(data.recent)?data.recent.slice(0,30):[];
  if(recent.length){
    const latest=append(node('section','adm-receipts'),node('h2','','Последние поступления'));
    const dateFmt=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short'});
    for(const item of recent){
      const date=new Date(item.date);
      if(!Number.isFinite(date.getTime())||!Number.isFinite(item.amount))continue;
      const time=node('time','',dateFmt.format(date));time.dateTime=date.toISOString();
      latest.append(append(node('div','adm-receipt'),time,node('strong','',fmt.format(item.amount)+' Stars')));
    }
    surface.append(latest);
  }
}
async function start(){
  if(!root)return;
  const chosen=location.hash.slice(1);
  shell();renderPage();
  window.addEventListener('beforeunload',e=>{if(state.changed){e.preventDefault();e.returnValue='';}});
  try{
    const initial=await request('state');
    const pack=initial.pack;
    if(!pack?.index?.chapters||!pack.editions||!pack.compatibility||typeof initial.csrf!=='string')throw Error('Сервер не отдал черновик.');
    state.pack=pack;state.version=initial.version;state.csrf=initial.csrf;state.enabled=initial.publicationEnabled===true;
    state.grants=initial.grants||{};
    if(tabs().some(t=>t[0]===chosen))state.tab=chosen;
    else if(chosen)history.replaceState(null,'','#chapters');
    fillNav();
    for(const chapter of pack.index.chapters){
      for(const c of chapter.parts)state.published.add(c.id);
      for(const p of pack.editions[chapter.file]?.parts||[])p.frames={...(p.frames||{})};
    }
    selectChapter(pack.index.chapters.at(-1));renderPage();refreshSave();
  } catch(e){page.replaceChildren(heading('Частная рабочая область','Редакция HIStory',errorText(e)),btn('Обновить страницу',()=>location.reload()));}
}
start();
