// Convert terrarium altitude data to whole-metre samples for the outer map.
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import path from 'node:path';
const sharp=createRequire(path.join(process.cwd(),'encode.js'))('sharp');
const root=fileURLToPath(new URL('../../public/atlas/terrain/',import.meta.url));
await fs.mkdir(root,{recursive:true});
const index=[];
for(const name of (await fs.readdir('dem')).sort()) {
  if(!name.match(/^\d+-\d+\.png$/))continue;
  const raw=await sharp('dem/'+name).removeAlpha().raw().toBuffer();
  let peak=0;
  for(let i=0;i<raw.length;i+=3){
    const y=Math.max(0,raw[i]*256+raw[i+1]-32768+Math.round(raw[i+2]/256));
    raw[i]=128+(y>>8);raw[i+1]=y&255;raw[i+2]=0;
    peak=Math.max(peak,y);
  }
  if(peak>1){
    index.push(name.slice(0,-4));
    await sharp(raw,{raw:{width:256,height:256,channels:3}}).png({compressionLevel:9}).toFile(root+name);
  }
}
await sharp({create:{width:256,height:256,channels:3,background:{r:128,g:0,b:0}}}).png().toFile(root+'sea.png');
await fs.writeFile(new URL('../../src/visuals/terrainFiles.json',import.meta.url),JSON.stringify((await fs.readdir(root)).filter(n=>/^[0-9]+-[0-9]+[.]png$/.test(n)).map(n=>n.slice(0,-4)).sort())+'\n');
console.log(index.length,'elevation tiles');
