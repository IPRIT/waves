/**
 * Generate local satellite textures used while navigating. No Esri tiles are
 * distributed. Run from the reflectance.py cache with sharp installed.
 */
import fs from 'node:fs/promises';
import {existsSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const sharp=createRequire(path.join(process.cwd(),'encode.js'))('sharp');
const root=fileURLToPath(new URL('../../public/atlas/', import.meta.url));
await fs.mkdir(root,{recursive:true});
const {locations}=JSON.parse(await fs.readFile('spectral.json'));
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
const latitude=y=>Math.atan(Math.sinh(Math.PI*(1-2*y)))*180/Math.PI;
const mercator=lat=>(1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2;
const save=(rgb,width,height,key,q=84)=>sharp(Buffer.from(rgb.buffer),{raw:{width,height,channels:3}})
  .webp({quality:q,effort:5}).toFile(root+key+'.webp');

if(process.argv.includes('planet')){
 const img=await sharp('world.jpg').removeAlpha().raw().toBuffer({resolveWithObject:true});
 for(let z=0;z<=2;z++){
   const n=2**z,side=z===2?1024:512,dim=n*side;
   for(let j=0;j<n;j++)for(let i=0;i<n;i++){
     const out=new Uint8ClampedArray(side*side*3);
     for(let v=0;v<side;v++){
       const y=clamp(Math.round((.5-latitude((j*side+v+.5)/dim)/180)*img.info.height),0,img.info.height-1);
       for(let u=0;u<side;u++){
         const x=Math.floor((i*side+u+.5)/dim*img.info.width);
         const k=(y*img.info.width+x)*3;
         const o=(v*side+u)*3;
         out[o]=img.data[k];out[o+1]=img.data[k+1];out[o+2]=img.data[k+2];
       }
     }
     await save(out,side,side,'planet-'+z+'-'+i+'-'+j,78);
   }
 }
 const tiles=[];
 for(let i=195;i<203;i++)for(let j=116;j<126;j++)tiles.push({
  input:'gibs/'+i+'-'+j+'.jpeg',left:(i-195)*256,top:(j-116)*256});
 await sharp({create:{width:2048,height:2560,channels:3,background:'black'}})
   .composite(tiles).webp({quality:86}).toFile(root+'andaman.webp');
}
const bands=new Map();
function readGrid(x,y,stride){
 const lon=Math.floor(x/12000),lat=Math.floor(y/12000);
 const side=stride===16?750:1000;
 const i=Math.floor((x%12000)/stride/side);
 const j=Math.floor((11999-(y%12000+12000)%12000)/stride/side);
 const key='s2/'+(lat<0?'S':'N')+String(Math.abs(lat)).padStart(2,'0')+'E'+String(lon).padStart(3,'0')+'-'+stride+'-'+i+'-'+j+'.raw';
 if(bands.has(key))return bands.get(key);
 const samples=existsSync(key)?readFileSync(key):null;
 if(bands.size>48)bands.delete(bands.keys().next().value);
 const data=samples?new Uint16Array(samples.buffer,samples.byteOffset,samples.length/2):null;
 bands.set(key,data);
 return data;
}

function patch(lon,lat,radius,width,height,stride){
 const out=new Uint8ClampedArray(width*height*3);
 const validity=new Float32Array(width*height);
 const north=mercator(lat+radius),south=mercator(lat-radius);
 const size=stride===16?750:1000;
 const count=size*size;
 const getX=u=>Math.floor(12000*(lon-radius+(u+.5)/width*2*radius));
 const getY=v=>Math.floor(12000*latitude(north+(south-north)*(v+.5)/height));
 for(let v=0;v<height;v++){
   const y=getY(v),row=Math.floor((11999-(y%12000+12000)%12000)/stride)%size;
   let xs=-1, data=null;
   for(let u=0;u<width;u++){
     const x=getX(u),tile=Math.floor(x/stride/size);
     if(xs!==tile){data=readGrid(x,y,stride);xs=tile;}
     const k=row*size+Math.floor(x/stride)%size;
     const r=data?.[k]||0,g=data?.[k+count]||0,b=data?.[k+2*count]||0,nir=data?.[k+3*count]||0;
     const o=(v*width+u)*3;
     // False atmospheric colour casts are strongest over water. Use the
     // green/NIR water index to bring out reflection over shallow shoals.
     const water=clamp((g-.82*nir-68)/248,0,1)*clamp((1750-nir)/680,0,1)*clamp((1590-r)/570,0,1);
     const blue=clamp((g-r-175)/1030,0,1);
     validity[v*width+u]=r||g||b?500:0;
     const R=clamp((r-125)*.080+23,12,245);
     const G=clamp((g-105)*.094+29,20,243);
     const B=clamp((b-135)*.086+26,16,238);
     if(!r&&!g&&!b){
       out[o]=17;out[o+1]=65;out[o+2]=96;
     }else{
       out[o]=R*(1-water)+water*(16+blue*17);
       out[o+1]=G*(1-water)+water*(65+blue*104);
       out[o+2]=B*(1-water)+water*(94+blue*58);
     }
   }
 }
 // S2 composites are masked in open water. Fade the reflectance into
 // the ocean colour near no-data pixels rather than drawing scene borders.
 for(let i=0;i<validity.length;i++){
   const a=i%width;
   if(a)validity[i]=Math.min(validity[i],validity[i-1]+1);
   if(i>=width)validity[i]=Math.min(validity[i],validity[i-width]+1);
 }
 for(let i=validity.length-1;i>=0;i--){
   const a=i%width;
   if(a<width-1)validity[i]=Math.min(validity[i],validity[i+1]+1);
   if(i<validity.length-width)validity[i]=Math.min(validity[i],validity[i+width]+1);
   const v=clamp(validity[i]/(stride===16?23:57),0,1);
   const f=v*v*(3-2*v);
   const k=i*3;
   out[k]=17+f*(out[k]-17);
   out[k+1]=65+f*(out[k+1]-65);
   out[k+2]=96+f*(out[k+2]-96);
 }
 return out;
}
if(process.argv.includes('bali')){
 const data=patch(115,-8,1,1500,1500,16);
 await save(data,1500,1500,'bali',85);
}
if(process.argv.includes('regions')){
 for(const lat of [8,12]){
   for(const lon of [99,101,103]){
     const w=1250,h=2500;

     const pixels=patch(lon,lat,2,2*w,h,16);
     const alpha=new Uint8Array(w*h);
     for(let j=0;j<h;j++)for(let i=0;i<w;i++){
       let distance=Math.min(lat===8?h-j:2500,lat===12?j:2500,lon===99?i:1200,lon===103?w-i:1200);
       alpha[j*w+i]=clamp(distance*255/121,0,255);
     }
     const extract=sharp(Buffer.from(pixels.buffer),{raw:{width:2*w,height:h,channels:3}})
       .extract({left:Math.floor(w/2),top:0,width:w,height:h});
     await extract.joinChannel(Buffer.from(alpha.buffer),{raw:{width:w,height:h,channels:1}}).webp({quality:83}).toFile(root+'coast-'+lon+'-'+lat+'.webp');
   }
 }
}
for(const [id,[lon,lat]] of Object.entries(locations)){
 if(!process.argv.includes('all')&&!process.argv.includes(id))continue;
 for(const [suffix,reach,side,stride] of [['-region',.091,546,4],['',.035,840,1]]){
   const data=patch(lon,lat,reach,side,side,stride);
   const name=id+suffix;
   const alpha=new Uint8Array(side*side);
   for(let j=0;j<side;j++)for(let i=0;i<side;i++)alpha[j*side+i]=clamp(Math.min(i,j,side-1-i,side-1-j)*255/(side*.1),0,255);
   await sharp(Buffer.from(data.buffer),{raw:{width:side,height:side,channels:3}})
     .joinChannel(Buffer.from(alpha.buffer),{raw:{width:side,height:side,channels:1}})
     .webp({quality:87}).toFile(root+name+'.webp');
   console.log(name,Math.round((await fs.stat(root+name+'.webp')).size/1024),'KiB');
 }
}
if(process.argv.includes('phuket')){
  const windows=JSON.parse(await fs.readFile(new URL('../../src/visuals/phuketSectors.json',import.meta.url)));
  for(const [id,[lon,lat]] of Object.entries(windows)){
    const side=512,radius=.027;
    const pixels=patch(lon,lat,radius,side,side,1);
    await sharp(Buffer.from(pixels.buffer),{raw:{width:side,height:side,channels:3}})
      .webp({quality:79,effort:3}).toFile(root+'../phuket/'+id+'.webp');
  }
  console.log(Object.keys(windows).length,'local Phuket patches');
}
