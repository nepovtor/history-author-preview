// Transforms locally; only the explicitly saved 3:4 WebP crop is uploaded.
const WIDTH=1086,HEIGHT=1448;
const el=(tag,props={},children=[])=>{
  const node=document.createElement(tag);
  for(const [k,v] of Object.entries(props)){
    if(k==='text')node.textContent=v;
    else if(k==='class')node.className=v;
    else node.setAttribute(k,v);
  }
  node.append(...children);return node;
};
function field(caption,input){
  return el('label',{class:'image-field'},[el('span',{text:caption}),input]);
}
async function canvasBlob(canvas){
  const blob=await new Promise((resolve,reject)=>canvas.toBlob(value=>value?.type==='image/webp'?resolve(value):reject(Error('Этот браузер не сохранил кадр в WebP. Открой редактор в другом браузере.')),'image/webp',0.92));
  // Chromium writes a default ICC profile even for an sRGB canvas. Keep only the static
  // pixel chunks; the same decoder rules also remove any EXIF/XMP/FourCC metadata.
  const bytes=new Uint8Array(await blob.arrayBuffer()),input=new DataView(bytes.buffer);
  const code=at=>String.fromCharCode(...bytes.subarray(at,at+4));
  if(bytes.length<24||code(0)!=='RIFF'||code(8)!=='WEBP'||input.getUint32(4,true)!==bytes.length-8)
    throw Error('Браузер не вернул читаемый кадр.');
  const out=new Uint8Array(bytes.length);out.set(bytes.subarray(0,12));let at=12,to=12;
  while(at+8<=bytes.length){
    const chunk=code(at),size=input.getUint32(at+4,true),end=at+8+size+(size%2);
    if(!size||end>bytes.length)throw Error('Браузер не вернул читаемый кадр.');
    if(['VP8X','VP8 ','VP8L','ALPH'].includes(chunk)){
      out.set(bytes.subarray(at,end),to);
      if(chunk==='VP8X'&&size===10)out[to+8]&=0x10;
      to+=end-at;
    }else if(!['ICCP','EXIF','XMP '].includes(chunk))throw Error('Нужен статичный кадр WebP.');
    at=end;
  }
  if(at!==bytes.length||to===12)throw Error('Браузер не вернул читаемый кадр.');
  new DataView(out.buffer).setUint32(4,to-8,true);
  return new Blob([out.subarray(0,to)],{type:'image/webp'});
}
export function mountImageEditor(container,{src='',alt='',title='',csrf,onApply=()=>{}}={}){
  const section=el('section',{class:'history-image-tool','aria-label':'Редактор кадра'});
  const file=el('input',{type:'file',accept:'image/jpeg,image/png,image/webp','data-image-file':''});
  const canvas=el('canvas',{width:WIDTH,height:HEIGHT,'aria-label':'Предпросмотр обрезки'});
  const empty=el('span',{class:'image-empty',text:'Загрузи фотографию, чтобы увидеть кадр'});
  const viewport=el('div',{class:'image-viewport'},[canvas,empty]);
  const slider=(value,max=100,min=0)=>el('input',{type:'range',min,max,value});
  const x=slider(50),y=slider(50),zoom=slider(100,250,100);
  const altInput=el('input',{type:'text',maxlength:220,value:alt,placeholder:'Например: матросы у двухъярусных кроватей'});
  const titleInput=el('input',{type:'text',maxlength:120,value:title,placeholder:'Короткий заголовок сцены'});
  const reset=el('button',{type:'button',class:'image-secondary',text:'Сбросить кадрирование'});
  const save=el('button',{type:'button',class:'image-primary',text:'Применить кадр','data-image-apply':''});
  const metadata=el('button',{type:'button',class:'image-secondary',text:'Сохранить подпись без обрезки'});
  const status=el('p',{class:'image-status',role:'status','aria-live':'polite'});
  const controls=el('div',{class:'image-controls'},[
    field('Заменить фото',file),field('Приближение',zoom),
    field('Сдвиг по горизонтали',x),field('Сдвиг по вертикали',y),
    field('Подпись кадра',titleInput),field('Описание изображения',altInput),
    el('div',{class:'image-actions'},[reset,metadata,save]),status
  ]);
  section.append(el('div',{class:'image-tool-heading'},[el('h3',{text:'Кадр и подпись'}),el('span',{text:'3:4 · WebP'})]),
    el('div',{class:'image-tool-content'},[viewport,controls]));
  container.replaceChildren(section);
  const ctx=canvas.getContext('2d',{alpha:false,colorSpace:'srgb'});
  let current=null,loadVersion=0,busy=false,loading=false,temporary=null,loadedFromFile=false;
  function state(){
    save.disabled=!current||busy||loading;metadata.disabled=!src||busy||loading||loadedFromFile;
    reset.disabled=!current||busy||loading;file.disabled=busy;
    for(const input of [x,y,zoom])input.disabled=busy||loading||!current;
    canvas.hidden=!current;
    empty.hidden=!!current;
  }
  function paint(){
    if(!ctx||!current)return;
    const {naturalWidth:w,naturalHeight:h}=current;
    const scale=Math.max(WIDTH/w,HEIGHT/h)*Number(zoom.value)/100;
    const sw=WIDTH/scale,sh=HEIGHT/scale;
    ctx.fillStyle='#181d18';ctx.fillRect(0,0,WIDTH,HEIGHT);
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(current,(w-sw)*Number(x.value)/100,(h-sh)*Number(y.value)/100,sw,sh,0,0,WIDTH,HEIGHT);
  }
  async function load(url,fromFile=false){
    const version=++loadVersion,img=new Image();
    if(!ctx){status.textContent='Редактор изображений недоступен в этом браузере.';return;}
    loading=true;status.textContent='Читаю изображение…';state();
    try{
      img.src=url;
      await img.decode();
      if(version!==loadVersion)return;
      if(img.naturalWidth<1||img.naturalHeight<1||img.naturalWidth*img.naturalHeight>45e6)throw Error('Изображение слишком большое.');
      current=img;loadedFromFile=fromFile;
      for(const [input,value] of [[x,50],[y,50],[zoom,100]])input.value=value;
      status.textContent='В читалку попадёт только то, что видно внутри рамки.';
      paint();state();
    }catch(error){if(version===loadVersion)status.textContent=error.message||'Не удалось открыть изображение.';}
    finally{if(version===loadVersion){loading=false;state();}}
  }
  file.addEventListener('change',()=>{
    const image=file.files?.[0];if(!image)return;
    if(!['image/jpeg','image/png','image/webp',''].includes(image.type)||image.size>32*1024*1024){
      status.textContent='Выбери JPG, PNG или WebP до 32 МБ.';file.value='';return;
    }
    if(temporary)URL.revokeObjectURL(temporary);
    temporary=URL.createObjectURL(image);
    const pending=temporary;
    load(pending,true).finally(()=>{URL.revokeObjectURL(pending);if(temporary===pending)temporary=null;});
  });
  for(const input of [x,y,zoom])input.addEventListener('input',paint);
  reset.addEventListener('click',()=>{x.value=y.value=50;zoom.value=100;paint();});
  function details(){
    const description=altInput.value.trim();
    if(!description){altInput.focus();status.textContent='Добавь короткое описание кадра для тех, кто читает без картинки.';return null;}
    return {alt:description,title:titleInput.value.trim(),mobilePosition:[Number(x.value),Number(y.value)]};
  }
  metadata.addEventListener('click',()=>{
    const info=details();if(info){onApply(info);status.textContent='Подпись обновлена в черновике.';}
  });
  save.addEventListener('click',async()=>{
    if(!current||busy||loading)return;
    const info=details();if(!info)return;
    busy=true;state();status.textContent='Сохраняю только выбранный кадр…';
    try{
      const blob=await canvasBlob(canvas);
      const body=new FormData();
      body.append('action','upload');body.append('csrf',csrf);body.append('image',blob,'crop.webp');
      const response=await fetch(location.pathname,{method:'POST',body,credentials:'same-origin',cache:'no-store'});
      const json=await response.json();
      if(!response.ok||typeof json.path!=='string'||typeof json.url!=='string')throw Error(json.message||'Кадр не сохранён.');
      src=json.url;loadedFromFile=false;onApply({...json,...info});
      status.textContent='Кадр сохранён в закрытом черновике. Сам сайт не изменился.';
    }catch(error){status.textContent=error.message||'Кадр не сохранён.';}
    finally{busy=false;state();}
  });
  state();
  if(src)load(src);
  return {destroy(){++loadVersion;if(temporary)URL.revokeObjectURL(temporary);}};
}
