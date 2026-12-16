/** Pack the first visible mip levels. Re-run after changing the surface textures. */
import { chromium } from 'playwright-core';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root=resolve('public/surface');
const tiles=Object.values(JSON.parse(await readFile('src/visuals/ocean/surfaces.json','utf8')));
const urls=await Promise.all(tiles.map(async tile=>{
  const bytes=await readFile(resolve(root,tile.file));
  const type=tile.file.endsWith('webp')?'webp':'jpeg';
  return {...tile,src:'data:image/'+type+';base64,'+bytes.toString('base64')};
}));
const browser=await chromium.launch({channel:'chromium',headless:true});
try {
  const page=await browser.newPage();
  const result=await page.evaluate(async entries=>{
    const canvas=document.createElement('canvas');
    const size=256;
    canvas.width=canvas.height=4*size;
    const ctx=canvas.getContext('2d');
    ctx.imageSmoothingQuality='high';
    const used=new Set();
    for(const {src,x,y,w,h} of entries){
      for(let i=x;i<x+w;i++)for(let j=y;j<y+h;j++){
        if(i>=4||j>=4||used.has(i+j*4))throw Error('Invalid surface layout');
        used.add(i+j*4);
      }
      const img=new Image();
      img.src=src;
      await img.decode();
      ctx.drawImage(img,x*size,y*size,w*size,h*size);
    }
    return canvas.toDataURL('image/webp',.88);
  },urls);
  if(!result.startsWith('data:image/webp;'))throw Error('WebP encoder unavailable');
  await writeFile(resolve(root,'preview.webp'),Buffer.from(result.split(',')[1],'base64'));
} finally {
  await browser.close();
}
