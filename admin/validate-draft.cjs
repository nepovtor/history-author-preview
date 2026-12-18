'use strict';
// Validates the exact JSON common to the reader and release builder. No state or network writes.
const fs=require('node:fs');
const {normalized,requireCompatible}=require('../ops/publication-bridge.cjs');
const {readPack}=require('../ops/refresh-reader.cjs');
// A blank, structurally sound working draft may be saved. Review still calls the
// unmodified, strict release builder on the original text, not these sentinels.
function checkDraft(raw){
  const checked=structuredClone(raw);
  const blank=(record,keys)=>{
    for(const key of keys){
      if(typeof record[key]==='string'&&!record[key].trim())record[key]='Незаполненный черновик';
    }
  };
  for(const chapter of checked.index.chapters){
    blank(chapter,['title','range']);
    if(typeof chapter.cover==='string'&&!chapter.cover.trim())chapter.cover='ui/cover-compact-a8e4d2c0c0.webp';
    for(const part of chapter.parts)blank(part,['title','date']);
    if(chapter.ending)blank(chapter.ending,['title','quote']);
  }
  for(const edition of Object.values(checked.editions)){
    for(const part of edition.parts){
      blank(part,['title','date','place','clarification','diaryText']);
      for(const field of ['image','thumbnail'])if(typeof part[field]==='string'&&!part[field].trim())delete part[field];
      part.text=part.text.map(text=>typeof text==='string'&&!text.trim()?'Незаполненный черновик':text);
      for(const frame of Object.values(part.frames))blank(frame,['alt','title']);
    }
  }
  return normalized(checked);
}

try{
  const args=process.argv.slice(2);
  if(![0,2].includes(args.length))throw Error('Arguments');
  const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
  const baseline=normalized(readPack());
  const raw=args.length?read(args[0]):baseline.pack;
  const draft=args.length?checkDraft(raw):baseline;
  requireCompatible(baseline.slots,draft.slots);
  if(args.length)requireCompatible(checkDraft(read(args[1])).slots,draft.slots);
  for(const old of baseline.content.chapters){
    const c=draft.content.chapterByKey.get(old.id);
    for(const key of ['legacyOffline','legacyFilmMigration','profile','teaser']){
      if(c[key]!==old[key])throw Error('Reader compatibility settings');
    }
    if(c.ending?.bareAlias!==old.ending?.bareAlias)throw Error('Reader ending links');
  }
  for(const [name,old] of baseline.content.choices){
    if(draft.content.choices.get(name)?.part!==old.part)throw Error('Reader chooser links');
  }
  const bytes=JSON.stringify(raw);
  if(Buffer.byteLength(bytes)>524288)throw Error('Pack too large');
  process.stdout.write(bytes);
}catch{process.exitCode=1;}
