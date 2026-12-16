import * as THREE from 'three';
import type { BeachProfile } from '../../types/waves';
import { terrainDirectory } from './sectors';
import { RAD } from './waveTrain';
import surfaces from './surfaces.json';

let library: Promise<Record<string,THREE.Texture>> | undefined;
export function getSurfaces(progressive=false) {
  if (library) return library;
  library = loadSurfaces(progressive).catch(e=>{library=undefined;throw e;});
  return library;
}

// The interactive viewer can start with one small atlas. A recording or
// numeric test waits for every full-size texture before advancing its clock.
async function loadSurfaces(progressive:boolean) {
  const root=import.meta.env.BASE_URL+'surface/';
  const loader=new THREE.ImageLoader();
  const atlas=progressive?await loader.loadAsync(root+'preview.webp').catch(()=>null):null;
  const pairs=await Promise.all(Object.entries(surfaces).map(async ([id,tile])=>{
    const url=root+tile.file;
    const texture=new THREE.Texture();
    if(atlas){
      const step=atlas.width/4;
      const canvas=document.createElement('canvas');
      canvas.width=tile.w*step;
      canvas.height=tile.h*step;
      canvas.getContext('2d')!.drawImage(atlas,tile.x*step,tile.y*step,canvas.width,canvas.height,
        0,0,canvas.width,canvas.height);
      texture.image=canvas;
      // Changing dimensions requires fresh GPU storage. Keep the texture
      // object itself so a sector switch cannot retain an obsolete uniform.
      void loader.loadAsync(url).then(image=>{
        texture.dispose();
        texture.image=image;
        texture.needsUpdate=true;
      }).catch(()=>{ /* Keep the mip if this individual request failed. */ });
    }else texture.image=await loader.loadAsync(url);
    texture.needsUpdate=true;
    texture.wrapS=texture.wrapT=id==='uBranch'?THREE.ClampToEdgeWrapping:
      id==='uLace'?THREE.MirroredRepeatWrapping:THREE.RepeatWrapping;
    texture.anisotropy=id==='uSky' ? 1 : 4;
    return [id,texture] as const;
  }));
  return Object.fromEntries(pairs);
}

// Buildings, roads, turbines, optional paved areas and shared shore anchors.
export type Sites = [number[][],number[][],number[][],number[][]?,number[][]?];
const sites=new Map<string,Promise<Sites>>();
export function getSites(id:string) {
  let job=sites.get(id);
  if(!job)job=fetch(`${import.meta.env.BASE_URL}${terrainDirectory(id)}/${id}.sites?v=shore2`).then(async r=>{
    if(!r.ok||!r.body)throw new Error('No footprints');
    return await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json() as Sites;
  }).catch(()=>[[],[],[]] as Sites);
  sites.delete(id);
  sites.set(id,job);
  if(sites.size>4)sites.delete(sites.keys().next().value!);
  return job;
}

export const ESRI_TILE = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile';
export function satelliteSpec(beach: BeachProfile, zoom = 16) {
  const n=2**zoom;
  const latitude=beach.lat*RAD;
  const x=(beach.lon+180)/360*n, y=(1-Math.asinh(Math.tan(latitude))/Math.PI)/2*n;
  const x0=Math.round(x)-2, y0=Math.round(y)-2;
  const extent=40075016.686*Math.cos(latitude)*4/n;
  return {x0,y0,zoom,rect:new THREE.Vector4((x-x0)/4,1-(y-y0)/4,1/extent,1/extent)};
}

// Draw a geographic mosaic once, off the animation path. Never expose an
// incomplete checkerboard; failures leave the local terrain material in place.
const imagery=new Map<string,Promise<HTMLCanvasElement|null>>();
export function satellite(beach: BeachProfile) {
  const spec=satelliteSpec(beach);
  const key=`${spec.x0}/${spec.y0}/${spec.zoom}`;
  if(imagery.has(key))return imagery.get(key)!;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=1024;
  const ctx=canvas.getContext('2d',{alpha:false})!;
  const job=Promise.all(Array.from({length:16},async(_,i)=>{
    const x=i%4,y=Math.floor(i/4);
    const img=new Image();
    img.crossOrigin='anonymous';
    img.decoding='async';
    img.src=`${ESRI_TILE}/${spec.zoom}/${spec.y0+y}/${spec.x0+x}`;
    await img.decode();
    ctx.drawImage(img,x*256,y*256,256,256);
  })).then(()=>canvas).catch(()=>{imagery.delete(key);return null;});
  imagery.set(key,job);
  if (imagery.size>3)imagery.delete(imagery.keys().next().value!);
  return job;
}

export interface LocalAtlas {
  canvas: HTMLCanvasElement;
  pixels: Uint8ClampedArray;
  span: THREE.Vector2;
}
const localImages=new Map<string,Promise<LocalAtlas>>();
export function localAtlas(beach:BeachProfile){
  let job=localImages.get(beach.id);
  if(!job)job=(async()=>{
    const img=new Image();
    const sector=beach.id.startsWith('pk');
    img.src=`${import.meta.env.BASE_URL}${sector?'phuket':'atlas'}/${beach.id}.webp`;
    await img.decode();
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=840;
    const g=canvas.getContext('2d',{willReadFrequently:true})!;
    g.drawImage(img,0,0);
    const pixels=g.getImageData(0,0,840,840).data;
    const metres=111319.49*(sector?.054:.07);
    const span=new THREE.Vector2(metres*Math.cos(beach.lat*RAD),metres);
    return {canvas,pixels,span};
  })().catch(e=>{localImages.delete(beach.id);throw e;});
  localImages.delete(beach.id);
  localImages.set(beach.id,job);
  if(localImages.size>3)localImages.delete(localImages.keys().next().value!);
  return job;
}
