'use strict';
// Run after changing scripts, styles or the local Chapter 2 manifest.
// Artwork for the first chapter has its own cache, which must not change.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const root=path.join(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const digest=text=>crypto.createHash('sha256').update(text).digest('hex').slice(0,12);
const files=['index.html','offline-assets.json','sw.js'];
const out=files.map(name=>read(name).replace(/([a-z0-9-]+\.(?:css|js))\?v=[0-9a-f]{12}/g,(_,file)=>file+'?v='+digest(read(file))));
const version=digest(out[0]+out[1]);
out[2]=out[2].replace(/const VERSION="[a-f0-9]+"/,`const VERSION="${version}"`);
files.forEach((name,n)=>fs.writeFileSync(path.join(root,name),out[n]));
